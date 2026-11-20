// Plan de emergencia por obra (DS 44 arts. 18-20, DS 594, DS 132, guía SENAPRED).
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { can } from '../lib/rules.js';
import { requireSite, scopeClause } from '../lib/queries.js';
import { isoDate, oneOf, str, uuid } from '../lib/validate.js';
import { reportPage } from '../lib/report-html.js';
import { readGps } from '../lib/gps-block.js';
import { aiEnabled, askClaude } from '../lib/sgi-ai.js';
import {
  ACCEDER, CHECKLIST, COORD_RELATIONS, DEFAULT_CONTACTS, DRILL_ITEMS, DRILL_RATINGS, EXT_AGENTS, EXT_TABLE, HEAT_LEVELS, PROCEDURES,
  RESOURCE_KINDS, REVISION_REASONS, ROLE_KINDS, THREATS, THREAT_GROUPS, VULNERABLE_CONDITIONS,
  addMonthsISO, addRevision, aiPrompt, defaultResponse, drillReportBody, emergencyBundle, emergencyStatus, ensureEmergencySchema,
  extinguisherCalc, getPlan, initPlan, listResources, parseAiResponse, planReportBody, posterBody,
} from '../lib/emergency.js';

const R = { perm: 'dashboard.read' };
const W = { perm: 'config.write' };
const bad = (m) => new HttpError(400, m);
const htmlReply = (s) => new Reply(200, s, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
const canEdit = (ctx) => can(ctx.user, 'config.write');
const canDrill = (ctx) => canEdit(ctx) || can(ctx.user, 'inspections.write');
const nowIso = () => new Date().toISOString();

// ───────────── Validadores de campo ─────────────
const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const text = (label, max = 300) => (v) => str(v, label, { max, optional: true });
const req = (label, max = 200) => (v) => str(v, label, { max });
const date = (label) => (v) => isoDate(v, label, { optional: true });
const pick = (list, label) => (v) => oneOf(v, Array.isArray(list) ? list : Object.keys(list), label, { optional: true });
const pickReq = (list, label) => (v) => oneOf(v, Array.isArray(list) ? list : Object.keys(list), label);
function num(label, { min = 0, max = 1e9, integer = false } = {}) {
  return (v) => {
    if (blank(v)) return null;
    const n = Number(typeof v === 'string' ? v.replace(',', '.') : v);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw bad(`${label} debe ser un número entre ${min} y ${max}.`);
    return n;
  };
}
const integer = (label, max = 1e6, min = 0) => num(label, { min, max, integer: true });
function flag(label) {
  return (v) => {
    if (blank(v)) return null;
    if (v === true || v === 1 || v === '1' || v === 'si' || v === 'true') return 1;
    if (v === false || v === 0 || v === '0' || v === 'no' || v === 'false') return 0;
    throw bad(`${label} no es válido.`);
  };
}
const flagDefault = (label, d) => (v) => flag(label)(v) ?? d;
const time = (label) => (v) => {
  if (blank(v)) return null;
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad(`${label} debe tener el formato HH:MM.`);
  return v;
};
const phone = (label) => (v) => {
  const s = str(v, label, { max: 40, optional: true });
  if (s && !/^[0-9+()\-\s./#*]{2,40}$/.test(s)) throw bad(`${label} solo puede tener números, espacios y los signos + - ( ).`);
  return s;
};
const obj = (v, label) => {
  if (blank(v)) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw bad(`${label} no es válido.`);
  return v;
};

// Aplica los validadores: al crear, todos; al actualizar, solo los campos enviados (el resto se mantiene).
function build(fields, body, existing) {
  const out = {};
  for (const [k, parse] of Object.entries(fields)) {
    if (!existing || k in body) out[k] = parse(body[k]);
    else out[k] = existing[k];
  }
  return out;
}

function siteOf(ctx, siteId) {
  ensureEmergencySchema(ctx.db);
  return requireSite(ctx, siteId);
}

function ownRow(ctx, table, id) {
  ensureEmergencySchema(ctx.db);
  const row = ctx.db.prepare(`SELECT * FROM ${table} WHERE id = ? AND org_id = ?`).get(id, ctx.user.org_id);
  if (!row) throw new HttpError(404, 'El registro no existe.');
  requireSite(ctx, row.site_id);
  return row;
}

function ensurePlan(ctx, siteId) {
  return getPlan(ctx.db, ctx.user.org_id, siteId) ?? initPlan(ctx.db, ctx.user.org_id, siteId, { userId: ctx.user.id, userName: ctx.user.full_name, today: ctx.today });
}

const threatKeyOf = (ctx, siteId) => (v) => {
  if (blank(v)) return null;
  const ok = ctx.db.prepare('SELECT 1 FROM emergency_threats WHERE org_id = ? AND site_id = ? AND threat_key = ?').get(ctx.user.org_id, siteId, v)
    || THREATS.some((t) => t.key === v);
  if (!ok) throw bad('La amenaza no es válida.');
  return v;
};

// ───────────── Entidades editables ─────────────
const ACTION_FIELDS = (ctx, siteId) => ({
  measure: req('La medida', 500), threat_key: threatKeyOf(ctx, siteId), priority: (v) => oneOf(blank(v) ? 'media' : v, ['alta', 'media', 'baja'], 'La prioridad'),
  owner: text('El responsable', 120), start_on: date('La fecha de inicio'), due_on: date('El plazo'), budget: flagDefault('El presupuesto', 0),
  status: (v) => oneOf(blank(v) ? 'pendiente' : v, ['pendiente', 'en_curso', 'terminada'], 'El estado'), verification: text('La verificación', 500),
});

const EXT_DETAILS = {
  agent: pick(EXT_AGENTS, 'El agente extintor'), potential: text('El potencial de extinción', 30), capacity_kg: num('La capacidad (kg)', { max: 200 }),
  service_company: text('La empresa de servicio técnico', 120), certification: text('La certificación', 80),
  height_ok: flag('La altura'), signage_ok: flag('La señalización'), accessible_ok: flag('El acceso'), notes: text('Las notas', 300),
};
const OTHER_DETAILS = { quantity: integer('La cantidad', 100000), capacity: text('La capacidad', 80), notes: text('Las notas', 500) };

const ENTITIES = {
  roles: {
    table: 'emergency_roles', perm: 'edit',
    fields: (ctx) => ({
      kind: pickReq(ROLE_KINDS, 'El rol'), name: req('El nombre', 120), role_title: text('El cargo o función', 120), area: text('El área', 120),
      phone: phone('El teléfono'), trained_on: date('La fecha de capacitación'), notes: text('Las notas', 500), sort: (v) => integer('El orden', 10000)(v) ?? 0,
      worker_id: (v) => {
        if (blank(v)) return null;
        const w = ctx.db.prepare('SELECT id FROM workers WHERE id = ? AND org_id = ?').get(String(v), ctx.user.org_id);
        if (!w) throw bad('El trabajador no existe.');
        return w.id;
      },
    }),
  },
  contacts: {
    table: 'emergency_contacts', perm: 'edit',
    fields: () => ({ scope: (v) => oneOf(blank(v) ? 'externo' : v, ['interno', 'externo'], 'El tipo de contacto'), name: req('El nombre', 150), organization: text('La institución', 150),
      phone: phone('El teléfono'), alt_phone: phone('El otro teléfono'), notes: text('Las notas', 500), sort: (v) => integer('El orden', 10000)(v) ?? 100 }),
  },
  resources: {
    table: 'emergency_resources', perm: 'edit',
    fields: () => ({ kind: pickReq(RESOURCE_KINDS, 'El tipo de recurso'), code: text('El código', 40), location: text('La ubicación', 200),
      last_service: date('La última mantención'), next_service: date('La próxima mantención'), active: flagDefault('Activo', 1),
      lat: num('La latitud', { min: -90, max: 90 }), lon: num('La longitud', { min: -180, max: 180 }) }),
    finish(row, body, existing) {
      const prev = existing ? JSON.parse(existing.details_json || '{}') : {};
      const spec = row.kind === 'extintor' ? EXT_DETAILS : OTHER_DETAILS;
      const d = obj(body.details, 'El detalle');
      const details = Object.fromEntries(Object.entries(spec).map(([k, p]) => [k, k in d ? p(d[k]) : (prev[k] ?? null)]));
      if (row.kind === 'extintor' && details.potential && !/^\s*\d+\s*A/i.test(details.potential) && !/B|C|K/i.test(details.potential)) throw bad('El potencial debe tener el formato del rótulo, por ejemplo 4A:20B:C o 10A.');
      row.details_json = JSON.stringify(details);
      const lastChanged = !existing || row.last_service !== existing.last_service;
      const nextSent = 'next_service' in body && !blank(body.next_service);
      if (row.kind === 'extintor' && row.last_service && lastChanged && !nextSent) row.next_service = addMonthsISO(row.last_service, 12);
      if (row.last_service && row.next_service && row.next_service < row.last_service) throw bad('La próxima mantención no puede ser anterior a la última.');
      row.updated_at = nowIso();
    },
  },
  actions: {
    table: 'emergency_actions', perm: 'edit', fields: ACTION_FIELDS,
    finish(row, body, existing, ctx) {
      if (row.due_on && row.start_on && row.due_on < row.start_on) throw bad('El plazo no puede ser anterior al inicio.');
      if (row.status === 'terminada') row.done_on = existing?.done_on ?? ctx.today;
      if (row.status !== 'terminada') row.done_on = null;
    },
  },
  coordination: {
    table: 'emergency_coordination', perm: 'edit',
    fields: () => ({ employer_name: req('El nombre de la empresa', 150), rut: text('El RUT', 20), relation: pick(COORD_RELATIONS, 'La relación'),
      contact_name: text('El contacto', 120), phone: phone('El teléfono'), plan_exchanged_on: date('La fecha de intercambio del plan'),
      joint_drill_on: date('La fecha del simulacro conjunto'), notes: text('Las notas', 1000) }),
  },
  vulnerable: {
    table: 'emergency_vulnerable', perm: 'edit',
    fields: () => ({ full_name: req('El nombre', 120), condition: pickReq(VULNERABLE_CONDITIONS, 'La condición'), needs: text('La necesidad de asistencia', 500),
      helper_name: text('El asistente asignado', 120), accessible_route: text('La ruta accesible', 300), area: text('El área', 120), notes: text('Las notas', 500) }),
  },
  drills: {
    table: 'emergency_drills', perm: 'drill',
    fields: (ctx, siteId) => ({
      status: (v) => oneOf(blank(v) ? 'programado' : v, ['programado', 'realizado'], 'El estado'), kind: (v) => oneOf(blank(v) ? 'terreno' : v, ['terreno', 'gabinete'], 'El tipo de ejercicio'),
      threat_key: threatKeyOf(ctx, siteId), scenario: text('El escenario', 3000), scheduled_on: date('La fecha programada'), held_on: date('La fecha de realización'),
      held_time: time('La hora'), scope: pick(['parcial', 'total'], 'El alcance'), announced: flag('El aviso previo'), participants: integer('Los participantes', 100000),
      externals: text('Los participantes externos', 300), observers: text('Los observadores', 300),
      alarm_to_evac_s: integer('El tiempo hasta el inicio de la evacuación (segundos)', 86400), total_evac_s: integer('El tiempo total de evacuación (segundos)', 86400),
      count_complete: flag('El conteo completo'), missing_people: integer('Las personas sin ubicar', 100000), findings: text('Los hallazgos', 5000), conclusions: text('Las conclusiones', 5000),
    }),
    finish(row, body, existing, ctx) {
      const prev = existing ? JSON.parse(existing.evaluation_json || '{}') : {};
      const ev = obj(body.evaluation, 'La evaluación');
      row.evaluation_json = JSON.stringify(Object.fromEntries(DRILL_ITEMS.map(([k]) => [k, k in ev ? oneOf(blank(ev[k]) ? null : ev[k], Object.keys(DRILL_RATINGS), 'La evaluación', { optional: true }) : (prev[k] ?? null)])));
      if (row.status === 'programado' && !row.scheduled_on) throw bad('Indica la fecha programada del simulacro.');
      if (row.status === 'realizado' && !row.held_on) throw bad('Indica la fecha en que se realizó el simulacro.');
      if (row.held_on && row.held_on > ctx.today) throw bad('Un simulacro realizado no puede tener fecha futura. Prográmalo en su lugar.');
      if (row.alarm_to_evac_s !== null && row.total_evac_s !== null && row.alarm_to_evac_s > row.total_evac_s) throw bad('El tiempo hasta iniciar la evacuación no puede ser mayor que el tiempo total.');
      // GPS del registro en terreno: solo si el teléfono lo envió (al editar sin ubicación se conserva la anterior).
      const gps = readGps(body, ctx.now());
      if (gps.lat !== null) Object.assign(row, { lat: gps.lat, lon: gps.lon, gps_accuracy: gps.accuracy, gps_at: gps.at });
      row.updated_at = nowIso();
    },
  },
  threats: {
    table: 'emergency_threats', perm: 'edit',
    fields: () => ({ name: req('El nombre de la amenaza', 120), selected: flagDefault('Seleccionada', 1), likelihood: integer('La probabilidad', 3, 1), impact: integer('El impacto', 3, 1),
      history: text('Los antecedentes', 1000), notes: text('Las observaciones', 1000) }),
    finish(row, body, existing) {
      if (existing && !existing.custom && 'name' in body && row.name !== existing.name) row.name = existing.name;
      if (existing?.mandatory && row.selected === 0) throw bad('Esta amenaza es obligatoria según la guía de SENAPRED: no se puede quitar.');
      const prev = existing ? JSON.parse(existing.response_json || '{}') : defaultResponse('');
      const r = obj(body.response, 'El plan de respuesta');
      row.response_json = JSON.stringify(Object.fromEntries(ACCEDER.map(([k, l]) => [k, k in r ? (str(r[k], l, { max: 6000, optional: true }) ?? '') : (prev[k] ?? '')])));
      row.updated_at = nowIso();
    },
    create(row) {
      Object.assign(row, { threat_key: `otra_${randomUUID().slice(0, 8)}`, grp: 'otra', mandatory: 0, custom: 1 });
    },
  },
};

function checkPerm(ctx, spec) {
  if (spec.perm === 'drill' ? !canDrill(ctx) : !canEdit(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
}

function insertRow(db, table, row) {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
}
function updateRow(db, table, id, row) {
  const keys = Object.keys(row);
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => row[k]), id);
}

// Mejoras de un simulacro: quedan en el plan de acción vinculadas al ejercicio.
function addImprovements(ctx, drill, list) {
  if (list === undefined || list === null) return 0;
  if (!Array.isArray(list) || list.length > 30) throw bad('Las mejoras no son válidas.');
  let n = 0;
  for (const it of list) {
    if (!it || typeof it !== 'object') throw bad('Las mejoras no son válidas.');
    const measure = str(it.measure, 'La mejora', { max: 500, optional: true });
    if (!measure) continue;
    insertRow(ctx.db, 'emergency_actions', {
      id: randomUUID(), org_id: ctx.user.org_id, site_id: drill.site_id, measure, threat_key: drill.threat_key, priority: oneOf(blank(it.priority) ? 'media' : it.priority, ['alta', 'media', 'baja'], 'La prioridad'),
      owner: str(it.owner, 'El responsable', { max: 120, optional: true }), due_on: isoDate(it.due_on, 'El plazo', { optional: true }), start_on: ctx.today,
      budget: 0, status: 'pendiente', source: 'simulacro', source_ref: drill.id,
    });
    n += 1;
  }
  return n;
}

function catalogs() {
  return {
    threats: THREATS, threat_groups: THREAT_GROUPS, acceder: ACCEDER, procedures: PROCEDURES, checklist: CHECKLIST,
    resource_kinds: RESOURCE_KINDS, ext_agents: EXT_AGENTS, ext_table: EXT_TABLE, role_kinds: ROLE_KINDS, revision_reasons: REVISION_REASONS,
    vulnerable_conditions: VULNERABLE_CONDITIONS, drill_items: DRILL_ITEMS, drill_ratings: DRILL_RATINGS, heat_levels: HEAT_LEVELS,
    coord_relations: COORD_RELATIONS, default_contacts: DEFAULT_CONTACTS.map(([key, name]) => ({ key, name })),
  };
}

const orgOf = (ctx) => ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);

export default function register(router) {
  router.add('GET', '/api/emergency', R, (ctx) => {
    ensureEmergencySchema(ctx.db);
    const scope = scopeClause(ctx, 's.id');
    const sites = ctx.db.prepare(`SELECT s.id, s.name, s.client_name, s.address FROM sites s WHERE s.org_id = ? AND s.active = 1${scope.sql} ORDER BY s.name`).all(ctx.user.org_id, ...scope.params);
    return {
      sites: sites.map((s) => {
        const st = emergencyStatus(ctx.db, ctx.user.org_id, s.id, ctx.today);
        return { ...s, has_plan: st.has_plan, score: st.score, version: st.version, plan_approved: st.plan_approved, reviewed_within_year: st.reviewed_within_year,
          drill_within_year: st.drill_within_year, extinguishers_ok: st.extinguishers_ok, extinguishers_overdue: st.extinguishers_overdue, extinguishers_due_soon: st.extinguishers_due_soon,
          last_drill: st.last_drill, next_review: st.next_review };
      }),
      can_edit: canEdit(ctx), can_drill: canDrill(ctx), ai: aiEnabled(), catalogs: catalogs(),
    };
  });

  // Para el checklist del DS 44 u otros módulos.
  router.add('GET', '/api/emergency/status', R, (ctx) => {
    const site = siteOf(ctx, str(ctx.query.site, 'La obra', { max: 64 }));
    return emergencyStatus(ctx.db, ctx.user.org_id, site.id, ctx.today);
  });

  router.add('GET', '/api/emergency/calc', R, (ctx) => {
    const surface = num('La superficie', { min: 1, max: 10_000_000 })(ctx.query.surface);
    if (!surface) throw bad('Indica la superficie en m².');
    let ext = [];
    if (ctx.query.site) {
      const site = siteOf(ctx, ctx.query.site);
      ext = listResources(ctx.db, ctx.user.org_id, site.id, ctx.today).filter((r) => r.kind === 'extintor' && r.active);
    }
    return extinguisherCalc(surface, ext);
  });

  // Recursos de emergencia de las obras visibles (lo usa el mapa de riesgos).
  router.add('GET', '/api/emergency/resources', R, (ctx) => {
    ensureEmergencySchema(ctx.db);
    const scope = scopeClause(ctx, 'r.site_id');
    const kind = oneOf(ctx.query.kind, Object.keys(RESOURCE_KINDS), 'El tipo', { optional: true });
    const rows = ctx.db.prepare(`SELECT r.site_id FROM emergency_resources r WHERE r.org_id = ?${ctx.query.site ? ' AND r.site_id = ?' : ''}${scope.sql} GROUP BY r.site_id`)
      .all(ctx.user.org_id, ...(ctx.query.site ? [String(ctx.query.site)] : []), ...scope.params);
    const resources = rows.flatMap((s) => listResources(ctx.db, ctx.user.org_id, s.site_id, ctx.today)).filter((r) => !kind || r.kind === kind);
    return { resources, kinds: RESOURCE_KINDS };
  });

  router.add('GET', '/api/emergency/sites/:siteId', R, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const b = emergencyBundle(ctx.db, ctx.user.org_id, site.id, { today: ctx.today, includeVulnerable: canEdit(ctx) });
    return { site: { id: site.id, name: site.name, address: site.address, client_name: site.client_name }, ...b, can_edit: canEdit(ctx), can_drill: canDrill(ctx), can_reserved: canEdit(ctx), ai: aiEnabled() };
  });

  router.add('GET', '/api/emergency/sites/:siteId/print', R, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const b = emergencyBundle(ctx.db, ctx.user.org_id, site.id, { today: ctx.today, includeVulnerable: canEdit(ctx) && ctx.query.reservado === '1' });
    if (!b.plan) throw new HttpError(404, 'Esta obra aún no tiene plan de emergencia.');
    return htmlReply(reportPage({ org: orgOf(ctx), title: 'Plan de emergencia', subtitle: `${site.name} · versión ${b.plan.version}`, body: planReportBody(b, site), client: site.logo_data ? { name: site.client_name || site.name, logo_data: site.logo_data } : null }));
  });

  router.add('GET', '/api/emergency/sites/:siteId/poster', R, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const b = emergencyBundle(ctx.db, ctx.user.org_id, site.id, { today: ctx.today });
    if (!b.plan) throw new HttpError(404, 'Esta obra aún no tiene plan de emergencia.');
    return htmlReply(reportPage({ org: orgOf(ctx), title: 'Ficha de emergencia', subtitle: site.name, body: posterBody(b, site) }));
  });

  router.add('GET', '/api/emergency/drills/:id/print', R, (ctx) => {
    const d = ownRow(ctx, 'emergency_drills', ctx.params.id);
    const site = requireSite(ctx, d.site_id);
    const b = emergencyBundle(ctx.db, ctx.user.org_id, site.id, { today: ctx.today });
    const drill = b.drills.find((x) => x.id === d.id);
    return htmlReply(reportPage({ org: orgOf(ctx), title: 'Registro de simulacro', subtitle: `${site.name} · ${drill.held_on ?? drill.scheduled_on}`, body: drillReportBody(drill, b, site) }));
  });

  // ───── Plan ─────
  router.add('POST', '/api/emergency/sites/:siteId/init', W, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const b = ctx.body;
    const header = {
      activity: text('La actividad', 300)(b.activity), headcount: integer('La dotación', 100000)(b.headcount), address: text('La dirección', 300)(b.address) ?? site.address ?? null,
      is_mining: flag('Minería')(b.is_mining) === 1, underground: flag('Subterránea')(b.underground) === 1, hazmat: flag('Sustancias peligrosas')(b.hazmat) === 1,
    };
    const existed = Boolean(getPlan(ctx.db, ctx.user.org_id, site.id));
    const plan = initPlan(ctx.db, ctx.user.org_id, site.id, { userId: ctx.user.id, userName: ctx.user.full_name, today: ctx.today, header });
    return new Reply(existed ? 200 : 201, { id: plan.id, version: plan.version, created: !existed });
  });

  router.add('PUT', '/api/emergency/sites/:siteId/plan', W, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const plan = ensurePlan(ctx, site.id);
    const b = ctx.body;
    const fields = {
      valid_from: date('La fecha de vigencia'), activity: text('La actividad', 300), headcount: integer('La dotación', 100000), shifts: text('Los turnos', 120),
      address: text('La dirección', 300), surface_m2: num('La superficie', { max: 10_000_000 }), meeting_point: text('El punto de encuentro', 300), alarm_signal: text('La señal de alarma', 200),
      is_mining: flagDefault('Minería', 0), underground: flagDefault('Subterránea', 0), hazmat: flagDefault('Sustancias peligrosas', 0),
      notes: text('Las notas', 3000), training_verified_on: date('La fecha de verificación de la capacitación'), training_note: text('La nota de capacitación', 300),
    };
    const current = { ...plan, is_mining: plan.is_mining ? 1 : 0, underground: plan.underground ? 1 : 0, hazmat: plan.hazmat ? 1 : 0 };
    const row = build(fields, b, current);
    if ('procedures' in b) {
      const p = obj(b.procedures, 'Los procedimientos');
      row.procedures_json = JSON.stringify(Object.fromEntries(PROCEDURES.map(([k, l]) => [k, k in p ? (str(p[k], l, { max: 8000, optional: true }) ?? '') : plan.procedures[k]])));
    }
    if ('checklist' in b) {
      const c = obj(b.checklist, 'La lista de verificación');
      row.checklist_json = JSON.stringify(Object.fromEntries(CHECKLIST.map(([k]) => [k, k in c ? oneOf(blank(c[k]) ? null : c[k], ['si', 'no', 'na'], 'La respuesta', { optional: true }) : (plan.checklist[k] ?? null)]).filter(([, v]) => v)));
    }
    row.updated_at = nowIso();
    updateRow(ctx.db, 'emergency_plans', plan.id, row);
    return { ok: true, status: emergencyStatus(ctx.db, ctx.user.org_id, site.id, ctx.today) };
  });

  router.add('POST', '/api/emergency/sites/:siteId/approve', W, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const plan = ensurePlan(ctx, site.id);
    const name = str(ctx.body.approved_by_name, 'El nombre del representante legal', { max: 120 });
    const role = str(ctx.body.approved_by_role, 'El cargo', { max: 120, optional: true });
    const on = isoDate(ctx.body.approved_on, 'La fecha de aprobación', { optional: true }) ?? ctx.today;
    if (on > ctx.today) throw bad('La fecha de aprobación no puede ser futura.');
    ctx.db.prepare('UPDATE emergency_plans SET approved_by_name = ?, approved_by_role = ?, approved_on = ?, valid_from = COALESCE(?, valid_from), updated_at = ? WHERE id = ?')
      .run(name, role, on, on, nowIso(), plan.id);
    return { ok: true, version: plan.version };
  });

  router.add('POST', '/api/emergency/sites/:siteId/revisions', R, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    // Quien registra simulacros también puede dejar constancia de la revisión "post simulacro".
    const reason = oneOf(ctx.body.reason, Object.keys(REVISION_REASONS).filter((k) => k !== 'inicial'), 'El motivo');
    if (!canEdit(ctx) && !(reason === 'post_simulacro' && canDrill(ctx))) throw new HttpError(403, 'No tienes permiso para esto.');
    ensurePlan(ctx, site.id);
    const drillId = uuid(ctx.body.drill_id, 'El simulacro', { optional: true });
    if (drillId && !ctx.db.prepare('SELECT 1 FROM emergency_drills WHERE id = ? AND org_id = ? AND site_id = ?').get(drillId, ctx.user.org_id, site.id)) throw bad('El simulacro no existe.');
    const revisedOn = isoDate(ctx.body.revised_on, 'La fecha de revisión', { optional: true }) ?? ctx.today;
    if (revisedOn > ctx.today) throw bad('La fecha de revisión no puede ser futura.');
    const r = addRevision(ctx.db, ctx.user.org_id, site.id, { reason, description: str(ctx.body.description, 'La descripción', { max: 1000, optional: true }), revised_on: revisedOn, drill_id: drillId, userId: ctx.user.id, userName: ctx.user.full_name });
    return new Reply(201, r);
  });

  router.add('POST', '/api/emergency/sites/:siteId/checklist/actions', W, (ctx) => {
    const site = siteOf(ctx, ctx.params.siteId);
    const plan = ensurePlan(ctx, site.id);
    const existing = new Set(ctx.db.prepare("SELECT source_ref FROM emergency_actions WHERE org_id = ? AND site_id = ? AND source = 'checklist'").all(ctx.user.org_id, site.id).map((r) => r.source_ref));
    let created = 0;
    for (const [k, q, threat] of CHECKLIST) {
      if (plan.checklist[k] !== 'no' || existing.has(k)) continue;
      insertRow(ctx.db, 'emergency_actions', { id: randomUUID(), org_id: ctx.user.org_id, site_id: site.id, measure: `Corregir: ${q}`, threat_key: threat, priority: 'media', start_on: ctx.today, budget: 0, status: 'pendiente', source: 'checklist', source_ref: k });
      created += 1;
    }
    return { created };
  });

  router.add('POST', '/api/emergency/sites/:siteId/heat', R, (ctx) => {
    if (!canDrill(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
    const site = siteOf(ctx, ctx.params.siteId);
    ensurePlan(ctx, site.id);
    const b = ctx.body;
    const logDate = isoDate(b.log_date, 'La fecha', { optional: true }) ?? ctx.today;
    if (logDate > ctx.today) throw bad('No se puede registrar un día futuro.');
    const level = oneOf(b.level, Object.keys(HEAT_LEVELS), 'El nivel de alerta');
    const temp = num('La temperatura máxima', { min: -30, max: 60 })(b.max_temp);
    const source = text('La fuente', 120)(b.source);
    const measures = text('Las medidas', 1500)(b.measures);
    if (level !== 'ninguna' && !measures) throw bad('Indica las medidas activadas para esta alerta.');
    ctx.db.prepare(`INSERT INTO emergency_heat_log (id, org_id, site_id, log_date, level, max_temp, source, measures, user_id, user_name) VALUES (?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (org_id, site_id, log_date) DO UPDATE SET level = excluded.level, max_temp = excluded.max_temp, source = excluded.source, measures = excluded.measures, user_id = excluded.user_id, user_name = excluded.user_name`)
      .run(randomUUID(), ctx.user.org_id, site.id, logDate, level, temp, source, measures, ctx.user.id, ctx.user.full_name);
    return new Reply(201, { ok: true, log_date: logDate });
  });

  // ───── Creación genérica ─────
  router.add('POST', '/api/emergency/sites/:siteId/:entity', R, (ctx) => {
    const spec = ENTITIES[ctx.params.entity];
    if (!spec) throw new HttpError(404, 'No encontrado.');
    checkPerm(ctx, spec);
    const site = siteOf(ctx, ctx.params.siteId);
    ensurePlan(ctx, site.id);
    const row = { id: randomUUID(), org_id: ctx.user.org_id, site_id: site.id, ...build(spec.fields(ctx, site.id), ctx.body, null) };
    spec.create?.(row);
    spec.finish?.(row, ctx.body, null, ctx);
    if (spec.table === 'emergency_drills' || spec.table === 'emergency_vulnerable') row.created_by = ctx.user.id;
    ctx.db.exec('BEGIN');
    try {
      insertRow(ctx.db, spec.table, row);
      const improvements = spec.table === 'emergency_drills' ? addImprovements(ctx, row, ctx.body.improvements) : 0;
      ctx.db.exec('COMMIT');
      return new Reply(201, { id: row.id, ...(spec.table === 'emergency_drills' ? { improvements, suggest_revision: row.status === 'realizado' } : {}), ...(row.next_service !== undefined ? { next_service: row.next_service } : {}) });
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
  });

  router.add('POST', '/api/emergency/resources/:id/service', W, (ctx) => {
    const r = ownRow(ctx, 'emergency_resources', ctx.params.id);
    const on = isoDate(ctx.body.service_on, 'La fecha de mantención', { optional: true }) ?? ctx.today;
    if (on > ctx.today) throw bad('La fecha de mantención no puede ser futura.');
    const next = isoDate(ctx.body.next_service, 'La próxima mantención', { optional: true }) ?? addMonthsISO(on, 12);
    if (next < on) throw bad('La próxima mantención no puede ser anterior a la realizada.');
    const details = JSON.parse(r.details_json || '{}');
    const company = str(ctx.body.service_company, 'La empresa de servicio técnico', { max: 120, optional: true });
    if (company) details.service_company = company;
    ctx.db.prepare('UPDATE emergency_resources SET last_service = ?, next_service = ?, details_json = ?, updated_at = ? WHERE id = ?').run(on, next, JSON.stringify(details), nowIso(), r.id);
    return { ok: true, last_service: on, next_service: next };
  });

  router.add('POST', '/api/emergency/threats/:id/reset', W, (ctx) => {
    const t = ownRow(ctx, 'emergency_threats', ctx.params.id);
    const response = defaultResponse(t.custom ? '' : t.threat_key);
    ctx.db.prepare('UPDATE emergency_threats SET response_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(response), nowIso(), t.id);
    return { ok: true, response };
  });

  router.add('POST', '/api/emergency/threats/:id/ai', W, async (ctx) => {
    const t = ownRow(ctx, 'emergency_threats', ctx.params.id);
    const site = requireSite(ctx, t.site_id);
    const fallback = { engine: 'guia', response: defaultResponse(t.custom ? '' : t.threat_key) };
    if (!aiEnabled()) return fallback;
    const { system, messages } = aiPrompt({ threat: t, site, plan: getPlan(ctx.db, ctx.user.org_id, site.id) });
    const response = parseAiResponse(await askClaude(system, messages, 2500));
    return response ? { engine: 'ia', response: { ...fallback.response, ...response } } : fallback;
  });

  // ───── Edición y eliminación genéricas ─────
  router.add('PUT', '/api/emergency/:entity/:id', R, (ctx) => {
    const spec = ENTITIES[ctx.params.entity];
    if (!spec) throw new HttpError(404, 'No encontrado.');
    checkPerm(ctx, spec);
    const existing = ownRow(ctx, spec.table, ctx.params.id);
    const row = build(spec.fields(ctx, existing.site_id), ctx.body, existing);
    spec.finish?.(row, ctx.body, existing, ctx);
    ctx.db.exec('BEGIN');
    try {
      updateRow(ctx.db, spec.table, existing.id, row);
      const improvements = spec.table === 'emergency_drills' ? addImprovements(ctx, { ...existing, ...row }, ctx.body.improvements) : 0;
      ctx.db.exec('COMMIT');
      const becameDone = spec.table === 'emergency_drills' && row.status === 'realizado' && existing.status !== 'realizado';
      return { ok: true, ...(spec.table === 'emergency_drills' ? { improvements, suggest_revision: becameDone } : {}), ...(row.next_service !== undefined ? { next_service: row.next_service } : {}) };
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
  });

  router.add('DELETE', '/api/emergency/:entity/:id', R, (ctx) => {
    const spec = ENTITIES[ctx.params.entity] ?? (ctx.params.entity === 'heat' ? { table: 'emergency_heat_log', perm: 'drill' } : null);
    if (!spec) throw new HttpError(404, 'No encontrado.');
    checkPerm(ctx, spec);
    const row = ownRow(ctx, spec.table, ctx.params.id);
    if (spec.table === 'emergency_threats' && !row.custom) throw bad('Las amenazas del catálogo no se eliminan: desmárcalas si no aplican.');
    ctx.db.prepare(`DELETE FROM ${spec.table} WHERE id = ? AND org_id = ?`).run(row.id, ctx.user.org_id);
    if (spec.table === 'emergency_drills') ctx.db.prepare("UPDATE emergency_actions SET source = 'manual', source_ref = NULL WHERE org_id = ? AND source = 'simulacro' AND source_ref = ?").run(ctx.user.org_id, row.id);
    return { ok: true };
  });
}
