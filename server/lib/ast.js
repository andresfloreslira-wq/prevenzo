// AST/ART (análisis seguro / de riesgo del trabajo): plantilla editable por empresa, validación,
// autorización de trabajos no rutinarios, control diario de charlas y AST por obra, y estado del
// trabajador en un día (lo usan los permisos y el módulo de alertas).
//
// Una AST es un registro de `charlas` con kind = 'ast' (asistentes y firmas en charla_attendees) más su
// detalle en `ast_records` (misma clave). Las AST antiguas sin detalle se tratan como "vigente" (formato simple).
import { onShift } from './turnos.js';
import { HttpError } from './http.js';
import { docLight } from './rules.js';
import { docApplies, requiredDocTypes } from './people.js';
import { permitTypesFor, saveCustom } from './form-custom.js';
import { displayStatus as permitDisplay } from './permits.js';
import { getIntegrations, mailFor, undeliverable, whatsappReady } from './notify.js';
import { normalizePhone } from './whatsapp.js';
import { hasModule } from './modules.js';
import { appUrl, queueMail } from './accounts.js';
import { ACTIVITIES } from './ast-library.js';
import { GUIDES } from './ast-guide.js';

export const AST_STATUS = {
  vigente: 'Vigente',
  pendiente_autorizacion: 'Pendiente de autorización',
  autorizada: 'Autorizada',
  rechazada: 'Rechazada',
  cerrada: 'Cerrada',
};
// Estados con los que se puede trabajar (y que habilitan un permiso de trabajo).
export const AST_OK = ['vigente', 'autorizada'];
const RANK = { autorizada: 5, vigente: 5, pendiente_autorizacion: 3, cerrada: 2, rechazada: 1 };

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const pad = (n) => String(n).padStart(2, '0');
export const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// ───────────── Plantilla de la AST por empresa (form_custom kind 'ast', key 'template') ─────────────
export const DEFAULT_AST_TEMPLATE = {
  min_description: 30, // caracteres mínimos de la descripción del trabajo
  require_responsible: true, // cada medida de control con responsable
  require_area: false,
  routine_requires_auth: false, // true: también las rutinarias quedan pendientes de autorización
  default_steps: [], // pasos con que parte la AST (texto)
  epp_options: ['Casco', 'Zapatos de seguridad', 'Lentes de seguridad', 'Guantes', 'Protector auditivo', 'Arnés de cuerpo completo', 'Respirador', 'Chaleco reflectante', 'Careta facial', 'Bloqueador solar'],
  extra: [], // campos propios: [{ k, label, type: text|textarea|select, options, required }]
  hazards: [], // biblioteca propia: [{ activity, hazard, risk, controls: [] }]
  guide: null, // AST guiada (clave de ast-guide.js): el trabajador marca y el sistema propone riesgos, medidas y pasos
};

const loadCustom = (db, orgId, kind, key) => {
  const r = db.prepare('SELECT data_json FROM form_custom WHERE org_id = ? AND kind = ? AND key = ?').get(orgId, kind, key);
  try { return r ? JSON.parse(r.data_json) : null; } catch { return null; }
};

export function astTemplate(db, orgId) {
  const c = loadCustom(db, orgId, 'ast', 'template');
  return { ...DEFAULT_AST_TEMPLATE, ...(c ?? {}), customized: Boolean(c) };
}

export function cleanAstTemplate(b) {
  const n = Number(b.min_description);
  const out = {
    min_description: Number.isInteger(n) && n >= 10 && n <= 500 ? n : DEFAULT_AST_TEMPLATE.min_description,
    require_responsible: b.require_responsible !== false,
    require_area: b.require_area === true,
    routine_requires_auth: b.routine_requires_auth === true,
    default_steps: list(b.default_steps, 30).map((s) => text(typeof s === 'string' ? s : s?.text, 200)).filter(Boolean),
    epp_options: [...new Set(list(b.epp_options, 60).map((s) => text(s, 80)).filter(Boolean))],
    extra: [],
    hazards: [],
    guide: GUIDES[b.guide] ? b.guide : null,
  };
  const used = new Set();
  for (const x of list(b.extra, 15)) {
    const label = text(x?.label, 120);
    if (!label) continue;
    const type = ['text', 'textarea', 'select'].includes(x.type) ? x.type : 'text';
    let k = typeof x.k === 'string' && /^c_[a-z0-9_]{1,40}$/.test(x.k) ? x.k : `c_${text(label, 30).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'campo'}`;
    while (used.has(k)) k = `${k}_2`;
    used.add(k);
    const options = type === 'select' ? [...new Set(list(x.options, 40).map((o) => text(o, 120)).filter(Boolean))] : undefined;
    if (type === 'select' && !options.length) throw new HttpError(400, `${label}: agrega las opciones de la lista.`);
    out.extra.push({ k, label, type, ...(options ? { options } : {}), required: x.required === true });
  }
  for (const h of list(b.hazards, 200)) {
    const hazard = text(h?.hazard, 300);
    const risk = text(h?.risk, 300);
    if (!hazard || !risk) continue;
    const controls = (Array.isArray(h.controls) ? h.controls : String(h.controls ?? '').split(/[;\n]/)).map((c) => text(c, 300)).filter(Boolean).slice(0, 12);
    if (!controls.length) throw new HttpError(400, `"${hazard}": agrega al menos una medida de control.`);
    out.hazards.push({ activity: ACTIVITIES[h.activity] ? h.activity : null, hazard, risk, controls });
  }
  return out;
}
export const saveAstTemplate = (db, orgId, data, userId, now) => saveCustom(db, orgId, 'ast', 'template', data, userId, now);

// ───────────── Biblioteca de temas de charla por empresa (form_custom kind 'charla', key 'topics') ─────────────
export function charlaTopics(db, orgId) {
  const c = loadCustom(db, orgId, 'charla', 'topics');
  return { topics: c?.topics ?? [], hide_builtin: Boolean(c?.hide_builtin), customized: Boolean(c) };
}
export function cleanCharlaTopics(b) {
  const seen = new Set();
  const topics = [];
  for (const t of list(b.topics, 200)) {
    const topic = text(typeof t === 'string' ? t : t?.topic, 200);
    if (!topic || seen.has(topic.toLowerCase())) continue;
    seen.add(topic.toLowerCase());
    const points = (Array.isArray(t?.points) ? t.points : String(t?.points ?? '').split('\n')).map((p) => text(p, 300)).filter(Boolean).slice(0, 12);
    topics.push({ topic, points, category: text(t?.category, 80) || null });
  }
  return { topics, hide_builtin: b.hide_builtin === true };
}

// ───────────── Validación de la AST ─────────────
// steps: [{ text, rows: [{ hazard, risk, control, responsible }] }]
export function cleanSteps(raw, { requireResponsible = true } = {}) {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, 'Agrega al menos un paso del trabajo con sus peligros, riesgos y medidas de control.');
  if (raw.length > 40) throw new HttpError(400, 'La AST admite como máximo 40 pasos.');
  return raw.map((s, i) => {
    const stepText = text(s?.text, 300);
    if (stepText.length < 3) throw new HttpError(400, `Falta describir el paso ${i + 1}.`);
    const rows = list(s?.rows, 20);
    if (!rows.length) throw new HttpError(400, `El paso ${i + 1} ("${stepText}") no tiene peligros identificados.`);
    return {
      text: stepText,
      rows: rows.map((r, j) => {
        const row = { hazard: text(r?.hazard, 300), risk: text(r?.risk, 300), control: text(r?.control, 600), responsible: text(r?.responsible, 120) };
        const where = `Paso ${i + 1}, fila ${j + 1}`;
        if (!row.hazard) throw new HttpError(400, `${where}: falta el peligro.`);
        if (!row.risk) throw new HttpError(400, `${where}: falta el riesgo.`);
        if (!row.control) throw new HttpError(400, `${where}: falta la medida de control.`);
        if (requireResponsible && !row.responsible) throw new HttpError(400, `${where}: falta el responsable de la medida de control.`);
        return row;
      }),
    };
  });
}

export function cleanAstBody(b, template) {
  const description = text(b.description, 4000);
  if (description.length < template.min_description) throw new HttpError(400, `Describe en detalle el trabajo a realizar (mínimo ${template.min_description} caracteres).`);
  const area = text(b.area, 200) || null;
  if (template.require_area && !area) throw new HttpError(400, 'Falta el área o sector del trabajo.');
  if (typeof b.routine !== 'boolean') throw new HttpError(400, 'Indica si es un trabajo rutinario.');
  const extra = {};
  for (const f of template.extra) {
    const v = text(b.extra?.[f.k], f.type === 'textarea' ? 2000 : 300);
    if (f.required && !v) throw new HttpError(400, `Falta ${f.label}.`);
    if (v && f.type === 'select' && !f.options.includes(v)) throw new HttpError(400, `${f.label} no es válido.`);
    if (v) extra[f.k] = v;
  }
  return {
    description,
    area,
    routine: b.routine,
    activities: [...new Set(list(b.activities, 12).filter((a) => ACTIVITIES[a]))],
    steps: cleanSteps(b.steps, { requireResponsible: template.require_responsible }),
    epp: [...new Set(list(b.epp, 30).map((e) => text(e, 80)).filter(Boolean))],
    extra,
  };
}

// Respuesta de la IA → pasos validados (o null si no sirve). Nunca lanza.
export function parseAiSteps(answer) {
  if (typeof answer !== 'string') return null;
  try {
    const json = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
    const steps = cleanSteps(json.steps, { requireResponsible: false });
    return {
      steps,
      activities: list(json.activities, 12).filter((a) => ACTIVITIES[a]),
      epp: list(json.epp, 20).map((e) => text(e, 80)).filter(Boolean),
      notes: list(json.notes ?? json.warnings, 6).map((n) => text(n, 300)).filter(Boolean),
    };
  } catch {
    return null;
  }
}

// ───────────── Avisos a personas concretas (campana + correo/WhatsApp si la empresa lo usa) ─────────────
// n.critical: avisos de seguridad que no pueden depender del módulo de avisos (AST por autorizar, cambio de
// sector). Si la empresa no tiene el canal de correo de avisos, se envía igual con el correo de la plataforma
// (queueMail), una sola vez (solo cuando el aviso de la campana es nuevo).
// n.only: 'app'  → solo la campana de la app (sin correo ni WhatsApp): quienes revisan o autorizan.
//         'mail' → solo correo (sin campana ni WhatsApp): el respaldo para quien hizo el registro.
export function notifyUsers(db, orgId, users, n) {
  const cfg = getIntegrations(db, orgId);
  const external = hasModule(db.prepare('SELECT modules FROM organizations WHERE id = ?').get(orgId), 'avisos');
  const orgMail = external && Boolean(mailFor(cfg));
  let added = 0;
  const seen = new Set();
  for (const u of users) {
    if (!u || seen.has(u.id)) continue;
    seen.add(u.id);
    const wantsMail = Boolean(u.notify_email && u.email && !undeliverable(u.email));
    const channels = n.only === 'mail' ? [] : ['app'];
    if (n.only !== 'app') {
      if (orgMail && wantsMail) channels.push('email');
      if (n.only !== 'mail' && external && whatsappReady(cfg) && u.notify_whatsapp && normalizePhone(u.phone)) channels.push('whatsapp');
    }
    for (const channel of channels) {
      const ch = db.prepare(`INSERT OR IGNORE INTO notifications (org_id, user_id, channel, topic, ref_id, ref_key, title, body, link) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(orgId, u.id, channel, n.topic, n.refId, n.refKey ?? '', n.title.slice(0, 200), n.body.slice(0, 1000), n.link ?? null).changes;
      added += ch;
      if (channel === 'app' && ch && n.critical && n.only !== 'app' && !orgMail && wantsMail) {
        try { queueMail(db, { to: u.email, kind: 'aviso', subject: n.title.slice(0, 200), text: `${n.body}\n\n${appUrl()}/${n.link ?? ''}` }); } catch (err) { console.error('Aviso por correo:', err); }
      }
    }
    // Respaldo solo por correo y la empresa no tiene correo propio de avisos: sale con el correo de la plataforma.
    if (n.only === 'mail' && !orgMail && wantsMail) {
      try { if (queueMail(db, { to: u.email, kind: 'respaldo', subject: n.title.slice(0, 200), text: `${n.body}\n\n${appUrl()}/${n.link ?? ''}` })) added += 1; } catch (err) { console.error('Respaldo por correo:', err); }
    }
  }
  return added;
}

/**
 * Respaldo por correo para quien hizo el registro, y para nadie más.
 * Los correos de AST, permisos y cambios de sector ya no se reparten a prevención y supervisores:
 * ellos se enteran por la campana de la app (notifyUsers con only: 'app').
 */
export function notifyAuthor(db, orgId, userId, n) {
  const u = db.prepare('SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users WHERE id = ? AND org_id = ? AND active = 1').get(userId, orgId);
  return u ? notifyUsers(db, orgId, [u], { ...n, only: 'mail' }) : 0;
}

// Prevención (prevencionistas y administradores) y supervisores de la obra (con la obra asignada, o sin
// obras asignadas: ven todas). Se excluye a `exceptId` (quien hizo la acción).
export function fieldRecipients(db, orgId, siteId, { exceptId = null, supervisors = true } = {}) {
  const users = db.prepare(`SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users
    WHERE org_id = ? AND active = 1 AND role IN ('prevencionista','admin_org'${supervisors ? ",'supervisor'" : ''})`).all(orgId);
  const access = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?');
  return users.filter((u) => {
    if (u.id === exceptId) return false;
    if (u.role !== 'supervisor') return true;
    const sites = access.all(u.id).map((x) => x.site_id);
    return !sites.length || sites.includes(siteId);
  });
}

// Quién puede autorizar o rechazar una AST no rutinaria: prevención, o un supervisor de la obra que no sea quien la emitió.
export function canAuthorize(db, user, ast) {
  if (user.role === 'prevencionista' || user.role === 'admin_org') return true;
  if (user.role !== 'supervisor' || user.id === ast.conducted_by) return false;
  const sites = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?').all(user.id).map((x) => x.site_id);
  return !sites.length || sites.includes(ast.site_id);
}

// ───────────── Lectura ─────────────
export function decorateAst(r) {
  if (!r) return null;
  return {
    status: r.status, routine: Boolean(r.routine), work_date: r.work_date, area: r.area, description: r.description,
    activities: JSON.parse(r.activities_json || '[]'), steps: JSON.parse(r.steps_json || '[]'), epp: JSON.parse(r.epp_json || '[]'), extra: JSON.parse(r.extra_json || '{}'), guide: JSON.parse(r.guide_json || 'null'),
    ai_used: Boolean(r.ai_used), authorized_by: r.authorized_by, authorized_by_name: r.authorized_by_name ?? null, authorized_at: r.authorized_at,
    auth_signature: r.auth_signature, auth_note: r.auth_note, closed_at: r.closed_at, closed_by_name: r.closed_by_name ?? null,
  };
}

export function loadAstRecord(db, charlaId) {
  return decorateAst(db.prepare(`SELECT a.*, u.full_name AS authorized_by_name, c.full_name AS closed_by_name FROM ast_records a
    LEFT JOIN users u ON u.id = a.authorized_by LEFT JOIN users c ON c.id = a.closed_by WHERE a.charla_id = ?`).get(charlaId));
}

export function astEvents(db, charlaId) {
  return db.prepare(`SELECT e.from_status, e.to_status, e.note, e.at, u.full_name AS actor_name FROM ast_events e
    LEFT JOIN users u ON u.id = e.actor_id WHERE e.charla_id = ? ORDER BY e.id`).all(charlaId);
}
export const addAstEvent = (db, charlaId, actorId, from, to, note = null) => db.prepare('INSERT INTO ast_events (charla_id, actor_id, from_status, to_status, note) VALUES (?,?,?,?,?)').run(charlaId, actorId, from, to, note);

// Historial de cambios de sector de un registro.
export function locationHistory(db, entity, entityId) {
  return db.prepare(`SELECT l.id, l.sector, l.note, l.lat, l.lon, l.gps_accuracy, l.gps_at, l.at, u.full_name AS by_name FROM location_changes l
    LEFT JOIN users u ON u.id = l.by_user WHERE l.entity = ? AND l.entity_id = ? ORDER BY l.id`).all(entity, entityId);
}

// ASTs de una obra en un día (estado efectivo; las AST antiguas sin detalle cuentan como vigentes).
export function astsOfDay(db, orgId, siteId, dateISO) {
  return db.prepare(`SELECT c.id, c.topic, c.site_id, c.performed_at, c.conducted_by, u.full_name AS conducted_by_name, COALESCE(a.status, 'vigente') AS status,
      COALESCE(a.routine, 1) AS routine, a.area, COALESCE(a.work_date, date(c.performed_at, 'localtime')) AS work_date, (SELECT COUNT(*) FROM charla_attendees x WHERE x.charla_id = c.id) AS workers
    FROM charlas c JOIN users u ON u.id = c.conducted_by LEFT JOIN ast_records a ON a.charla_id = c.id
    WHERE c.org_id = ? AND c.kind = 'ast' AND (? IS NULL OR c.site_id = ?) AND COALESCE(a.work_date, date(c.performed_at, 'localtime')) = ?
    ORDER BY c.performed_at`).all(orgId, siteId, siteId, dateISO).map((r) => ({ ...r, routine: Boolean(r.routine) }));
}

// AST con la que se puede aprobar un permiso: la vinculada, o una vigente/autorizada de la obra ese día con alguno de sus ejecutantes.
export function astForPermit(db, orgId, { astId = null, siteId, dateISO, workerIds = [] }) {
  if (astId) {
    const a = db.prepare(`SELECT c.id, c.topic, c.site_id, COALESCE(a.status, 'vigente') AS status, COALESCE(a.work_date, date(c.performed_at, 'localtime')) AS work_date
      FROM charlas c LEFT JOIN ast_records a ON a.charla_id = c.id WHERE c.id = ? AND c.org_id = ? AND c.kind = 'ast'`).get(astId, orgId);
    return a ? { ...a, linked: true } : null;
  }
  const day = astsOfDay(db, orgId, siteId, dateISO).filter((a) => AST_OK.includes(a.status));
  if (!day.length) return null;
  if (workerIds.length) {
    const has = db.prepare(`SELECT 1 FROM charla_attendees WHERE charla_id = ? AND worker_id IN (${workerIds.map(() => '?').join(',')}) LIMIT 1`);
    const m = day.find((a) => has.get(a.id, ...workerIds));
    if (m) return { ...m, linked: false };
  }
  return null;
}

// Requisitos de terreno para solicitar un permiso: cada ejecutante debe estar en la AST del trabajo del día
// (no rechazada ni cerrada; si está por autorizar, la autoriza quien revisa el permiso) y haber firmado
// la charla de 5 minutos del día en esa obra.
export const AST_USABLE = ['vigente', 'autorizada', 'pendiente_autorizacion'];
export function permitPrereqs(db, orgId, { siteId, dateISO, workerIds = [], astId = null, requiresAst = true, requiresCharla = true }) {
  const names = new Map(workerIds.length ? db.prepare(`SELECT id, full_name FROM workers WHERE id IN (${workerIds.map(() => '?').join(',')})`).all(...workerIds).map((w) => [w.id, w.full_name]) : []);
  const att = db.prepare('SELECT worker_id FROM charla_attendees WHERE charla_id = ?');
  const asts = astsOfDay(db, orgId, siteId, dateISO).filter((a) => AST_USABLE.includes(a.status) && (!astId || a.id === astId));
  const astWorkers = new Set(asts.flatMap((a) => att.all(a.id).map((r) => r.worker_id)));
  const charlas = db.prepare(`SELECT c.id, c.topic FROM charlas c WHERE c.org_id = ? AND c.kind = 'charla5' AND c.site_id = ? AND date(c.performed_at, 'localtime') = ?`).all(orgId, siteId, dateISO);
  const charlaWorkers = new Set(charlas.flatMap((c) => att.all(c.id).map((r) => r.worker_id)));
  const noAst = requiresAst ? workerIds.filter((id) => !astWorkers.has(id)) : [];
  const noCharla = requiresCharla ? workerIds.filter((id) => !charlaWorkers.has(id)) : [];
  const lines = [
    ...(requiresAst && !asts.length ? [astId ? 'La AST elegida no es de esta obra y día, o está rechazada o cerrada.' : 'No hay AST/ART del trabajo hoy en esta obra.'] : noAst.map((id) => `${names.get(id) ?? 'Un ejecutante'}: no está en la AST/ART del día`)),
    ...(requiresCharla && !charlas.length ? ['No hay charla de 5 minutos registrada hoy en esta obra.'] : noCharla.map((id) => `${names.get(id) ?? 'Un ejecutante'}: no firmó la charla de 5 minutos del día`)),
  ];
  return { ok: !lines.length, lines, asts: asts.map((a) => ({ id: a.id, topic: a.topic, status: a.status })), charlas, ast_worker_ids: [...astWorkers], charla_worker_ids: [...charlaWorkers] };
}

// Checklists exigidos antes de solicitar un permiso: hechos (realizados) ese día en esa obra por quien solicita o
// por un usuario vinculado a alguno de los ejecutantes. Si ningún ejecutante tiene usuario, vale el de cualquiera.
export function permitChecklistPrereqs(db, orgId, { siteId, dateISO, requesterId, workerIds = [], templates = [] }) {
  if (!templates.length) return { ok: true, lines: [], done: [] };
  const linked = workerIds.length ? db.prepare(`SELECT id FROM users WHERE org_id = ? AND active = 1 AND worker_id IN (${workerIds.map(() => '?').join(',')})`).all(orgId, ...workerIds).map((u) => u.id) : [];
  const who = [...new Set([requesterId, ...linked].filter(Boolean))];
  const anyone = !linked.length && !requesterId;
  const lines = []; const done = [];
  for (const t of templates) {
    // Diario: hoy y en la misma obra. Con frecuencia (p. ej. semanal): en los últimos N días, en cualquier obra.
    const days = t.days > 1 ? t.days : 1;
    const row = db.prepare(`SELECT i.id, u.full_name, date(i.performed_at, 'localtime') AS day FROM inspections i JOIN users u ON u.id = i.inspector_id
      WHERE i.org_id = ? ${days === 1 ? 'AND i.site_id = ?' : ''} AND i.template_id = ? AND i.status = 'realizada'
      AND date(i.performed_at, 'localtime') BETWEEN date(?, ?) AND ?
      ${anyone || !who.length ? '' : `AND i.inspector_id IN (${who.map(() => '?').join(',')})`} ORDER BY i.performed_at DESC LIMIT 1`)
      .get(orgId, ...(days === 1 ? [siteId] : []), t.id, dateISO, `-${days - 1} days`, dateISO, ...(anyone || !who.length ? [] : who));
    if (row) done.push({ template: t.name, by: row.full_name, id: row.id, day: row.day });
    else lines.push(days === 1 ? `Falta el checklist de hoy: ${t.name}` : `Falta el checklist de ${days === 7 ? 'la semana' : `los últimos ${days} días`}: ${t.name}`);
  }
  return { ok: !lines.length, lines, done };
}

// ───────────── Estado de un trabajador en un día ─────────────
// Documentos obligatorios del trabajador: los vencidos o faltantes (rojo) y los por vencer (amarillo).
export function workerDocs(db, orgId, workerId, today) {
  const title = db.prepare('SELECT job_title FROM workers WHERE id = ? AND org_id = ?').get(workerId, orgId)?.job_title;
  const types = requiredDocTypes(db, orgId).filter((t) => docApplies(t, title));
  const docs = db.prepare('SELECT type_id, expires_on FROM worker_documents WHERE org_id = ? AND worker_id = ? AND superseded = 0').all(orgId, workerId);
  const byType = new Map(docs.map((d) => [d.type_id, d]));
  const missing = []; const expiring = [];
  for (const t of types) {
    const l = docLight(byType.get(t.id) ?? null, t, today);
    if (l === 'rojo') missing.push(t.name); else if (l === 'amarillo') expiring.push(t.name);
  }
  return { missing, expiring };
}

/**
 * Estado de terreno de un trabajador en un día (para alertas, permisos y el panel de control).
 * @param {DatabaseSync} db
 * @param {string} orgId
 * @param {string} workerId
 * @param {string} dateISO  día local AAAA-MM-DD
 * @param {{ now?: Date }} [opts]
 * @returns {{ worker_id, date, charla_today: boolean, charla: {id, topic, performed_at, site_id}|null,
 *   ast_today: {id, status, routine, topic, site_id, ok: boolean}|null,
 *   permit_active: {id, code, type, status, site_id}|null, docs_ok: boolean, docs_missing: string[], docs_expiring: string[] } | null}
 *   null si el trabajador no existe en la empresa.
 */
export function workerDayStatus(db, orgId, workerId, dateISO, { now = new Date() } = {}) {
  const w = db.prepare('SELECT id FROM workers WHERE id = ? AND org_id = ?').get(workerId, orgId);
  if (!w) return null;
  const charla = db.prepare(`SELECT c.id, c.topic, c.performed_at, c.site_id FROM charlas c JOIN charla_attendees x ON x.charla_id = c.id
    WHERE c.org_id = ? AND x.worker_id = ? AND c.kind = 'charla5' AND date(c.performed_at, 'localtime') = ? ORDER BY c.performed_at DESC LIMIT 1`).get(orgId, workerId, dateISO) ?? null;
  const asts = db.prepare(`SELECT c.id, c.topic, c.site_id, COALESCE(a.status, 'vigente') AS status, COALESCE(a.routine, 1) AS routine FROM charlas c
    JOIN charla_attendees x ON x.charla_id = c.id LEFT JOIN ast_records a ON a.charla_id = c.id
    WHERE c.org_id = ? AND x.worker_id = ? AND c.kind = 'ast' AND COALESCE(a.work_date, date(c.performed_at, 'localtime')) = ? ORDER BY c.performed_at DESC`).all(orgId, workerId, dateISO);
  const best = asts.sort((a, b) => RANK[b.status] - RANK[a.status])[0] ?? null;
  const dayStart = new Date(`${dateISO}T00:00:00`).toISOString();
  const dayEnd = new Date(`${dateISO}T23:59:59.999`).toISOString();
  const permit = db.prepare(`SELECT p.id, p.number, p.type, p.status, p.site_id, p.starts_at, p.ends_at FROM permits p JOIN permit_workers pw ON pw.permit_id = p.id
    WHERE p.org_id = ? AND pw.worker_id = ? AND p.status IN ('aprobado','solicitado') AND p.starts_at <= ? AND p.ends_at >= ?
    ORDER BY (p.status = 'aprobado') DESC, p.starts_at DESC LIMIT 1`).get(orgId, workerId, dayEnd, dayStart) ?? null;
  const t = now.toISOString();
  const permitStatus = (p) => (p.status !== 'aprobado' ? p.status : t > p.ends_at ? 'vencido' : t < p.starts_at ? 'aprobado' : 'vigente');
  const docs = workerDocs(db, orgId, workerId, dateISO);
  return {
    worker_id: workerId,
    date: dateISO,
    charla_today: Boolean(charla),
    charla,
    ast_today: best ? { id: best.id, status: best.status, routine: Boolean(best.routine), topic: best.topic, site_id: best.site_id, ok: AST_OK.includes(best.status) } : null,
    permit_active: permit ? { id: permit.id, code: `PT-${String(permit.number).padStart(4, '0')}`, type: permit.type, status: permitStatus(permit), site_id: permit.site_id } : null,
    docs_ok: docs.missing.length === 0,
    docs_missing: docs.missing,
    docs_expiring: docs.expiring,
  };
}

// ───────────── Control diario por obra ─────────────
// form_custom kind 'field_rules', key 'daily': { default: {charla, ast, cutoff, days}, sites: { [siteId]: {...} } }
export const DEFAULT_DAILY_RULE = { charla: true, ast: true, cutoff: '10:00', days: [1, 2, 3, 4, 5] };

export function dailyRules(db, orgId) {
  const c = loadCustom(db, orgId, 'field_rules', 'daily') ?? {};
  return { default: { ...DEFAULT_DAILY_RULE, ...(c.default ?? {}) }, sites: c.sites ?? {} };
}
export const siteRule = (rules, siteId) => ({ ...rules.default, ...(rules.sites[siteId] ?? {}) });

function cleanRule(r, base = DEFAULT_DAILY_RULE) {
  const cutoff = typeof r?.cutoff === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.cutoff) ? r.cutoff : base.cutoff;
  const days = Array.isArray(r?.days) ? [...new Set(r.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : base.days;
  return { charla: r?.charla === undefined ? base.charla : r.charla === true, ast: r?.ast === undefined ? base.ast : r.ast === true, cutoff, days };
}
export function cleanDailyRules(db, orgId, b) {
  const def = cleanRule(b.default ?? {});
  const sites = {};
  const valid = new Set(db.prepare('SELECT id FROM sites WHERE org_id = ?').all(orgId).map((s) => s.id));
  for (const [id, r] of Object.entries(b.sites ?? {})) {
    if (!valid.has(id) || r === null || r.inherit === true) continue;
    sites[id] = cleanRule(r, def);
  }
  return { default: def, sites };
}
export const saveDailyRules = (db, orgId, data, userId, now) => saveCustom(db, orgId, 'field_rules', 'daily', data, userId, now);

const minutesOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// Panel de control de un día: por obra, charlas, AST, permisos y trabajadores; alertas y KPI.
export function fieldControl(db, orgId, { dateISO, siteIds, now = new Date() }) {
  const rules = dailyRules(db, orgId);
  const isToday = localDay(now.toISOString()) === dateISO;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const weekday = new Date(`${dateISO}T12:00:00`).getDay();
  const types = requiredDocTypes(db, orgId);
  const docRows = db.prepare('SELECT worker_id, type_id, expires_on FROM worker_documents WHERE org_id = ? AND superseded = 0').all(orgId);
  const docsBy = new Map(docRows.map((d) => [`${d.worker_id}|${d.type_id}`, d]));
  const titles = new Map(db.prepare('SELECT id, job_title FROM workers WHERE org_id = ?').all(orgId).map((w) => [w.id, w.job_title]));
  const missingOf = (wid) => types.filter((t) => docApplies(t, titles.get(wid)) && docLight(docsBy.get(`${wid}|${t.id}`) ?? null, t, dateISO) === 'rojo').map((t) => t.name);
  const sites = db.prepare(`SELECT id, name FROM sites WHERE org_id = ? AND active = 1 ORDER BY name`).all(orgId).filter((s) => !siteIds || siteIds.includes(s.id));
  const dayStart = new Date(`${dateISO}T00:00:00`).toISOString();
  const dayEnd = new Date(`${dateISO}T23:59:59.999`).toISOString();
  const ptypes = permitTypesFor(db, orgId);
  const out = [];
  const totals = { sites: 0, sites_ok: 0, workers: 0, with_charla: 0, with_ast: 0, pending_auth: 0, non_routine: 0, alerts: 0, docs_blocked: 0 };
  for (const s of sites) {
    const rule = siteRule(rules, s.id);
    const applies = rule.days.includes(weekday);
    const charlas = db.prepare(`SELECT c.id, c.topic, c.performed_at, u.full_name AS conducted_by_name, (SELECT COUNT(*) FROM charla_attendees x WHERE x.charla_id = c.id) AS workers
      FROM charlas c JOIN users u ON u.id = c.conducted_by WHERE c.org_id = ? AND c.site_id = ? AND c.kind = 'charla5' AND date(c.performed_at, 'localtime') = ? ORDER BY c.performed_at`).all(orgId, s.id, dateISO);
    const asts = astsOfDay(db, orgId, s.id, dateISO);
    const permits = db.prepare(`SELECT p.id, p.number, p.type, p.status, p.starts_at, p.ends_at, p.ast_id FROM permits p WHERE p.org_id = ? AND p.site_id = ?
      AND p.status IN ('solicitado','aprobado','cerrado') AND p.starts_at <= ? AND p.ends_at >= ? ORDER BY p.starts_at`).all(orgId, s.id, dayEnd, dayStart)
      .map((p) => ({ ...p, code: `PT-${String(p.number).padStart(4, '0')}`, type_name: ptypes[p.type]?.name ?? p.type, display_status: permitDisplay(p, now) }));
    const inCharla = new Set(db.prepare(`SELECT x.worker_id FROM charla_attendees x JOIN charlas c ON c.id = x.charla_id WHERE c.org_id = ? AND c.site_id = ? AND c.kind = 'charla5' AND date(c.performed_at, 'localtime') = ?`).all(orgId, s.id, dateISO).map((r) => r.worker_id));
    const astOf = new Map();
    for (const a of asts) {
      for (const { worker_id: wid } of db.prepare('SELECT worker_id FROM charla_attendees WHERE charla_id = ?').all(a.id)) {
        const cur = astOf.get(wid);
        if (!cur || RANK[a.status] > RANK[cur.status]) astOf.set(wid, a);
      }
    }
    const inPermit = new Map();
    for (const p of permits) for (const { worker_id: wid } of db.prepare('SELECT worker_id FROM permit_workers WHERE permit_id = ?').all(p.id)) inPermit.set(wid, p);
    const assigned = db.prepare('SELECT id FROM workers WHERE org_id = ? AND site_id = ? AND active = 1').all(orgId, s.id).map((r) => r.id);
    // Turnos del día en esta obra: quien está en turno debe tener charla y AST.
    const shiftOf = new Map(onShift(db, orgId, s.id, dateISO).map((t) => [t.worker_id, t]));
    const ids = [...new Set([...assigned, ...shiftOf.keys(), ...inCharla, ...astOf.keys(), ...inPermit.keys()])];
    const names = ids.length ? db.prepare(`SELECT id, full_name, job_title FROM workers WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) : [];
    const workers = names.map((w) => {
      const a = astOf.get(w.id);
      const missing = missingOf(w.id);
      const sh = shiftOf.get(w.id);
      return { worker_id: w.id, full_name: w.full_name, job_title: w.job_title, assigned: assigned.includes(w.id), on_shift: Boolean(sh), shift: sh ? { starts_at: sh.starts_at, ends_at: sh.ends_at } : null, charla_today: inCharla.has(w.id),
        ast: a ? { id: a.id, status: a.status, ok: AST_OK.includes(a.status) } : null, permit: inPermit.get(w.id) ? { id: inPermit.get(w.id).id, code: inPermit.get(w.id).code } : null,
        docs_ok: missing.length === 0, docs_missing: missing };
    }).sort((a, b) => a.full_name.localeCompare(b.full_name));
    const past = !isToday || nowMin >= minutesOf(rule.cutoff);
    const alerts = [];
    if (applies && rule.charla && past && workers.length && !charlas.length) alerts.push({ kind: 'charla', text: `Sin charla de 5 minutos registrada (hora de corte ${rule.cutoff}).` });
    if (applies && rule.ast && past && workers.length && !asts.some((a) => a.status !== 'rechazada')) alerts.push({ kind: 'ast', text: `Sin AST/ART registrada (hora de corte ${rule.cutoff}).` });
    const pending = asts.filter((a) => a.status === 'pendiente_autorizacion');
    for (const a of pending) alerts.push({ kind: 'auth', text: `AST no rutinaria pendiente de autorización: ${a.topic}. El trabajo no está autorizado.`, ref: a.id });
    const noAst = workers.filter((w) => (w.charla_today || w.permit) && !w.ast?.ok);
    if (applies && rule.ast && past && noAst.length && asts.length) alerts.push({ kind: 'ast_workers', text: `${noAst.length} trabajador(es) en terreno sin AST vigente o autorizada: ${noAst.slice(0, 5).map((w) => w.full_name).join(', ')}${noAst.length > 5 ? '…' : ''}.` });
    // En turno y ya pasó su hora de inicio (más el margen hasta la hora de corte): sin charla o sin AST vigente.
    const started = (w) => w.shift && (!isToday || now.toISOString() >= w.shift.starts_at);
    const shiftGap = workers.filter((w) => w.on_shift && started(w) && ((rule.charla && !w.charla_today) || (rule.ast && !w.ast?.ok)));
    if (applies && past && shiftGap.length) alerts.push({ kind: 'turno', text: `${shiftGap.length} trabajador(es) en turno sin charla o sin AST vigente: ${shiftGap.slice(0, 5).map((w) => w.full_name).join(', ')}${shiftGap.length > 5 ? '…' : ''}.` });
    const blockedDocs = workers.filter((w) => !w.docs_ok && (w.ast || w.permit || w.on_shift));
    for (const w of blockedDocs) alerts.push({ kind: 'docs', text: `${w.full_name} trabaja hoy sin la documentación al día: ${w.docs_missing.join(', ')}.` });
    for (const p of permits) if (p.status === 'aprobado' && p.ends_at < now.toISOString()) alerts.push({ kind: 'permit', text: `Permiso ${p.code} vencido sin cerrar.`, ref: p.id });
    const ok = !alerts.length;
    totals.sites += 1; if (ok) totals.sites_ok += 1;
    totals.workers += workers.length; totals.with_charla += workers.filter((w) => w.charla_today).length; totals.with_ast += workers.filter((w) => w.ast?.ok).length;
    totals.pending_auth += pending.length; totals.non_routine += asts.filter((a) => !a.routine).length; totals.alerts += alerts.length; totals.docs_blocked += blockedDocs.length;
    out.push({ site_id: s.id, site_name: s.name, rule: { ...rule, applies }, cutoff_passed: past, charlas, asts, permits, workers, alerts, ok });
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
  return { date: dateISO, kpis: { ...totals, pct_charla: pct(totals.with_charla, totals.workers), pct_ast: pct(totals.with_ast, totals.workers) }, sites: out };
}

/**
 * Control diario (lo llama el ciclo del servidor cada 15 minutos). Después de la hora de corte de cada
 * obra avisa a prevención y a los supervisores de la obra si falta la charla de 5 minutos o la AST del
 * día, y si hay AST no rutinarias sin autorizar. Idempotente por día: no repite avisos.
 * @returns {{ orgs: number, alerts: number }}
 */
export function dailyFieldChecks(db, now = new Date()) {
  const dateISO = localDay(now.toISOString());
  let alerts = 0; let orgs = 0;
  for (const { id: orgId } of db.prepare('SELECT id FROM organizations WHERE active = 1 AND is_platform = 0').all()) {
    orgs += 1;
    let panel;
    try { panel = fieldControl(db, orgId, { dateISO, now }); } catch (err) { console.error('Control diario:', err); continue; }
    for (const s of panel.sites) {
      if (!s.cutoff_passed || !s.rule.applies) continue;
      const people = fieldRecipients(db, orgId, s.site_id);
      for (const a of s.alerts) {
        if (!['charla', 'ast', 'auth', 'turno'].includes(a.kind)) continue;
        const topic = { charla: 'daily_charla_missing', ast: 'daily_ast_missing', auth: 'ast_pending_auth_cutoff', turno: 'shift_missing_records' }[a.kind];
        alerts += notifyUsers(db, orgId, people, {
          topic, refId: a.ref ?? s.site_id, refKey: dateISO, link: `#/charlas?tab=panel&site=${s.site_id}`,
          title: a.kind === 'charla' ? `Falta la charla de 5 minutos: ${s.site_name}` : a.kind === 'ast' ? `Falta la AST/ART del día: ${s.site_name}` : a.kind === 'turno' ? `Personal en turno sin charla o AST: ${s.site_name}` : `AST sin autorizar: ${s.site_name}`,
          body: a.text,
        });
      }
    }
  }
  return { orgs, alerts };
}
