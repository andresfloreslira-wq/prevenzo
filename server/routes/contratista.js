// Módulo "contrato" (contratos eléctricos en vía pública): plazos en horas, cierre de zona, equipos y pre-uso,
// requisitos por cargo, credencial con QR, turnos y fatiga, e informe mensual.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { bool, int, isoDate, list, oneOf, str, uuid } from '../lib/validate.js';
import { IMAGE_TYPES, DOCUMENT_TYPES, decodeDataUrl, prepareUploads, storeUpload } from '../lib/uploads.js';
import { requireOrgUser, requireSite, scopeClause } from '../lib/queries.js';
import { readGps } from '../lib/gps-block.js';
import { insertFinding } from '../lib/findings.js';
import { formatRut } from '../lib/rut.js';
import { docLight } from '../lib/rules.js';
import { loadStored } from '../lib/archive.js';
import { permitTypesFor, saveCustom } from '../lib/form-custom.js';
import { listCargos } from '../lib/cargos.js';
import {
  COURSE_DAYS, EQUIPMENT_DOCS, EQUIPMENT_KINDS, EVENT_KINDS, EVENT_STATUS, FATIGUE_QUESTIONS, MODULE, PREUSE_ITEMS, SHIFT_LIMITS, SUGGESTED_RULES, ZONE_ITEMS,
  attachMedia, contractSettings, decorateEvent, ensureContract, eventCode, eventDeadlines, hoursBetween, mediaOf, newToken, norm, saveContractSettings, shiftWarnings,
  weekOf, workerRequirements, zoneItems, checklistsFor, zoneItemsFor, preuseItemsFor, canDoCheck, cleanCheck,
} from '../lib/contratista.js';

const M = { module: MODULE };
const RESULTS = ['si', 'no', 'na'];
const DAY = 86400000;

const nowIso = (ctx) => ctx.now().toISOString();
function optSite(ctx, id) { return id ? requireSite(ctx, uuid(id, 'La obra o sector')) : null; }
function instantIn(v, ctx, label, { maxPastDays = 7 } = {}) {
  if (v === undefined || v === null || v === '') return nowIso(ctx);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new HttpError(400, `${label} no es válida.`);
  const now = ctx.now().getTime();
  if (d.getTime() > now + 5 * 60000) throw new HttpError(400, `${label} no puede estar en el futuro.`);
  if (d.getTime() < now - maxPastDays * DAY) throw new HttpError(400, `${label} tiene más de ${maxPastDays} días.`);
  return d.toISOString();
}
function photos(ctx, raw, { min = 0, label = 'La foto' } = {}) {
  const list = prepareUploads(raw, IMAGE_TYPES, label, ctx.now());
  if (list.length < min) throw new HttpError(400, min === 1 ? 'Agrega al menos una foto de evidencia.' : `Agrega al menos ${min} fotos.`);
  return list;
}
// Respuestas de un checklist (si / no / na) contra una lista de ítems.
function answersFor(items, raw, label) {
  const given = new Map(list(raw, label, { max: 60 }).map((a) => [a?.id, a?.result]));
  return items.map((it) => {
    const result = given.get(it.id);
    if (!RESULTS.includes(result)) throw new HttpError(400, `Responde todas las preguntas de ${label.toLowerCase()}.`);
    return { id: it.id, text: it.text, result, ...(it.critical !== undefined ? { critical: it.critical } : {}) };
  });
}

// Cierre de zona (se usa solo o como parte del control de un evento). Debe correr en una transacción.
function insertZone(ctx, b, { eventId = null, siteId = null, place = null, gps = null } = {}) {
  const night = b.night === true;
  const def = checklistsFor(ctx.db, ctx.user.org_id).zona;
  if (!canDoCheck(ctx.user, def)) throw new HttpError(403, `Tu cargo no está habilitado para el checklist «${def.name}».`);
  const answers = answersFor(def.items.filter((i) => night || !i.night), b.answers, 'El cierre de zona');
  const ok = answers.every((a) => a.result !== 'no');
  const note = str(b.note, 'La observación', { max: 1000, optional: true });
  if (!ok && !note) throw new HttpError(400, 'Hay puntos del cierre de zona que no cumplen: explica qué falta y qué se hizo en la observación.');
  const id = randomUUID();
  const pos = gps ?? readGps(b, ctx.now());
  ctx.db.prepare('INSERT INTO ct_zones (id, org_id, site_id, event_id, place, night, answers_json, ok, note, performed_by, performed_at, lat, lon, gps_accuracy) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, ctx.user.org_id, siteId, eventId, place, night ? 1 : 0, JSON.stringify(answers), ok ? 1 : 0, note, ctx.user.id, nowIso(ctx), pos.lat, pos.lon, pos.accuracy);
  // Cada punto que no cumple queda como hallazgo (si hay obra o sector), para seguirlo hasta su cierre.
  if (!ok && siteId) {
    for (const a of answers.filter((x) => x.result === 'no')) {
      insertFinding(ctx, { id: randomUUID(), siteId, origin: 'contrato', description: `Cierre de zona${place ? ` (${place})` : ''}: ${a.text}${note ? `. ${note}` : ''}`.slice(0, 1000), area: place, severity: 'grave', lat: pos.lat, lon: pos.lon, gpsAccuracy: pos.accuracy, gpsAt: pos.at });
    }
  }
  return { id, ok };
}
const zoneRow = (db, id) => {
  const z = db.prepare(`SELECT z.*, u.full_name AS performed_by_name, s.name AS site_name FROM ct_zones z JOIN users u ON u.id = z.performed_by LEFT JOIN sites s ON s.id = z.site_id WHERE z.id = ?`).get(id);
  return z ? { ...z, night: Boolean(z.night), ok: Boolean(z.ok), answers: JSON.parse(z.answers_json), answers_json: undefined, media: mediaOf(db, 'zona', z.id) } : null;
};

function loadEvent(ctx, id) {
  const scope = scopeClause(ctx, 'e.site_id');
  const e = ctx.db.prepare(`SELECT e.*, s.name AS site_name, a.full_name AS assignee_name, r.full_name AS reported_by_name, c.full_name AS controlled_by_name, p.full_name AS repaired_by_name
    FROM ct_events e LEFT JOIN sites s ON s.id = e.site_id LEFT JOIN users a ON a.id = e.assignee_id JOIN users r ON r.id = e.reported_by
    LEFT JOIN users c ON c.id = e.controlled_by LEFT JOIN users p ON p.id = e.repaired_by
    WHERE e.id = ? AND e.org_id = ?${scope.sql}`).get(id, ctx.user.org_id, ...scope.params);
  if (!e) throw new HttpError(404, 'El evento no existe.');
  return e;
}

function equipmentRow(ctx, id) {
  const e = ctx.db.prepare('SELECT * FROM ct_equipment WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!e) throw new HttpError(404, 'El equipo no existe.');
  return e;
}
function equipmentDocs(db, equipmentId, today) {
  return db.prepare('SELECT d.*, u.full_name AS uploaded_by_name FROM ct_equipment_docs d LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.equipment_id = ? AND d.superseded = 0 ORDER BY d.name').all(equipmentId)
    .map((d) => ({ ...d, light: docLight(d, { expires: 1, warn_days: 15 }, today), url: d.file_id ? `/api/files/${d.file_id}` : null }));
}

export default function register(router) {
  // ───────────── Resumen y ajustes ─────────────
  router.add('GET', '/api/contrato/resumen', { ...M, perm: 'dashboard.read' }, (ctx) => {
    ensureContract(ctx.db, ctx.user.org_id, ctx.user.id);
    const org = ctx.user.org_id;
    const now = ctx.now();
    const open = ctx.db.prepare("SELECT * FROM ct_events WHERE org_id = ? AND status IN ('abierto','controlado')").all(org).map((e) => decorateEvent(e, now));
    const today = ctx.today;
    const eqDocs = ctx.db.prepare(`SELECT COUNT(*) AS n FROM ct_equipment_docs d JOIN ct_equipment e ON e.id = d.equipment_id WHERE d.org_id = ? AND d.superseded = 0 AND e.active = 1 AND d.expires_on IS NOT NULL AND d.expires_on < ?`).get(org, today).n;
    const out = ctx.db.prepare("SELECT COUNT(*) AS n FROM ct_equipment WHERE org_id = ? AND active = 1 AND status = 'fuera_servicio'").get(org).n;
    const workers = ctx.db.prepare('SELECT id FROM workers WHERE org_id = ? AND active = 1').all(org).map((w) => w.id);
    const reqs = [...workerRequirements(ctx.db, org, workers, today).values()].filter((r) => r.items.length);
    return {
      settings: contractSettings(ctx.db, org),
      kinds: Object.entries(EVENT_KINDS).map(([key, k]) => ({ key, ...k })),
      zone_items: zoneItemsFor(ctx.db, org, true), equipment_kinds: EQUIPMENT_KINDS, equipment_docs: EQUIPMENT_DOCS, preuse_items: PREUSE_ITEMS,
      fatigue_questions: FATIGUE_QUESTIONS, limits: SHIFT_LIMITS,
      counts: {
        open: open.length, overdue: open.filter((e) => e.overdue).length, soon: open.filter((e) => !e.overdue && e.minutes_left !== null && e.minutes_left <= 60).length,
        equipment_out: out, equipment_docs_expired: eqDocs,
        workers_missing: reqs.filter((r) => r.missing.length).length, workers_with_reqs: reqs.length,
      },
    };
  });
  router.add('PUT', '/api/contrato/ajustes', { ...M, perm: 'config.write' }, (ctx) => {
    saveContractSettings(ctx.db, ctx.user.org_id, ctx.body ?? {});
    return { settings: contractSettings(ctx.db, ctx.user.org_id) };
  });

  // ───────────── Checklist en terreno: definiciones editables y cargos ─────────────
  router.add('GET', '/api/contrato/checklists', { ...M, perm: 'findings.read' }, (ctx) => {
    const defs = Object.values(checklistsFor(ctx.db, ctx.user.org_id)).map((d) => ({ ...d, allowed: canDoCheck(ctx.user, d) }));
    const cargos = listCargos(ctx.db, ctx.user.org_id).map((c) => ({ id: c.id, name: c.name }));
    return { checklists: defs, cargos };
  });
  router.add('PUT', '/api/contrato/checklists/:key', { ...M, perm: 'config.write' }, (ctx) => {
    const data = cleanCheck(ctx.db, ctx.user.org_id, ctx.params.key, ctx.body ?? {});
    saveCustom(ctx.db, ctx.user.org_id, 'ct_check', ctx.params.key, data, ctx.user.id, nowIso(ctx));
    return { ok: true };
  });
  router.add('DELETE', '/api/contrato/checklists/:key', { ...M, perm: 'config.write' }, (ctx) => {
    saveCustom(ctx.db, ctx.user.org_id, 'ct_check', ctx.params.key, null, ctx.user.id, nowIso(ctx));
    return { ok: true };
  });

  // ───────────── 1. Plazos de respuesta en horas ─────────────
  router.add('GET', '/api/contrato/eventos', { ...M, perm: 'findings.read' }, (ctx) => {
    const where = ['e.org_id = ?'];
    const params = [ctx.user.org_id];
    const st = ctx.query.status;
    if (st === 'abiertos') where.push("e.status IN ('abierto','controlado')");
    else if (st && EVENT_STATUS[st]) { where.push('e.status = ?'); params.push(st); }
    if (ctx.query.site) { where.push('e.site_id = ?'); params.push(ctx.query.site); }
    if (ctx.query.month && /^\d{4}-\d{2}$/.test(ctx.query.month)) { where.push("strftime('%Y-%m', e.notified_at, 'localtime') = ?"); params.push(ctx.query.month); }
    const scope = scopeClause(ctx, 'e.site_id');
    const rows = ctx.db.prepare(`SELECT e.*, s.name AS site_name, a.full_name AS assignee_name FROM ct_events e LEFT JOIN sites s ON s.id = e.site_id LEFT JOIN users a ON a.id = e.assignee_id
      WHERE ${where.join(' AND ')}${scope.sql} ORDER BY CASE WHEN e.status IN ('abierto','controlado') THEN 0 ELSE 1 END, e.notified_at DESC LIMIT 300`).all(...params, ...scope.params);
    const now = ctx.now();
    const events = rows.map((e) => decorateEvent(e, now));
    events.sort((a, b) => (a.step && b.step ? (a.due_at ?? 'z').localeCompare(b.due_at ?? 'z') : 0));
    return { events };
  });

  router.add('GET', '/api/contrato/eventos/:id', { ...M, perm: 'findings.read' }, (ctx) => {
    const e = decorateEvent(loadEvent(ctx, ctx.params.id), ctx.now());
    return { ...e, media: mediaOf(ctx.db, 'evento', e.id), zone: e.zone_id ? zoneRow(ctx.db, e.zone_id) : null };
  });

  router.add('POST', '/api/contrato/eventos', { ...M, perm: 'findings.create' }, (ctx) => {
    const b = ctx.body;
    const kind = oneOf(b.kind, Object.keys(EVENT_KINDS), 'El tipo de evento');
    const site = optSite(ctx, b.site_id);
    const place = str(b.place, 'La dirección o ubicación', { max: 200 });
    const title = str(b.title, 'La descripción', { max: 300, optional: true }) ?? EVENT_KINDS[kind].label;
    const notifiedAt = instantIn(b.notified_at, ctx, 'La hora del aviso');
    let controlHours; let repairHours;
    if (EVENT_KINDS[kind].custom) {
      controlHours = b.control_hours ? int(b.control_hours, 'Las horas para controlar el riesgo', { min: 1, max: 240 }) : null;
      repairHours = b.repair_hours ? int(b.repair_hours, 'Las horas para reparar', { min: 1, max: 720 }) : null;
      if (!controlHours && !repairHours) throw new HttpError(400, 'Indica al menos un plazo en horas.');
    }
    const assignee = b.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(b.assignee_id, 'El responsable'), 'El responsable').id : null;
    const gps = readGps(b, ctx.now());
    const pics = photos(ctx, b.photos);
    const note = str(b.note, 'La observación', { max: 1000, optional: true });
    const due = eventDeadlines(kind, notifiedAt, { controlHours, repairHours });
    const created = tx(ctx.db, () => {
      const id = randomUUID();
      const number = ctx.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM ct_events WHERE org_id = ?').get(ctx.user.org_id).n;
      ctx.db.prepare(`INSERT INTO ct_events (id, org_id, number, site_id, kind, title, place, lat, lon, gps_accuracy, notified_at, reported_by, assignee_id, control_due_at, repair_due_at, note)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ctx.user.org_id, number, site?.id ?? null, kind, title, place, gps.lat, gps.lon, gps.accuracy, notifiedAt, ctx.user.id, assignee, due.control_due_at, due.repair_due_at, note);
      for (const p of pics) attachMedia(ctx, 'evento', id, p, 'aviso');
      return { id, number };
    });
    return new Reply(201, { id: created.id, code: eventCode(created.number), ...due });
  });

  router.add('POST', '/api/contrato/eventos/:id/control', { ...M, perm: 'findings.create' }, (ctx) => {
    const e = loadEvent(ctx, ctx.params.id);
    if (!e.control_due_at) throw new HttpError(400, 'Este tipo de evento no tiene paso de control de riesgo.');
    if (e.controlled_at || e.status !== 'abierto') throw new HttpError(409, 'El riesgo de este evento ya fue controlado.');
    const b = ctx.body;
    const pics = photos(ctx, b.photos, { min: 1 });
    const note = str(b.note, 'La acción realizada', { max: 1000 });
    const gps = readGps(b, ctx.now());
    const at = nowIso(ctx);
    if (at > e.control_due_at && !str(b.late_reason, 'El motivo del atraso', { max: 500, optional: true })) throw new HttpError(400, 'El plazo ya venció: indica el motivo del atraso.');
    const zone = tx(ctx.db, () => {
      const z = insertZone(ctx, b.zone ?? {}, { eventId: e.id, siteId: e.site_id, place: e.place, gps });
      for (const p of pics) attachMedia(ctx, 'evento', e.id, p, 'control');
      for (const p of pics.slice(0, 1)) attachMedia(ctx, 'zona', z.id, p, 'zona');
      ctx.db.prepare("UPDATE ct_events SET status = ?, controlled_at = ?, controlled_by = ?, control_note = ?, zone_id = ? WHERE id = ?")
        .run(e.repair_due_at ? 'controlado' : 'reparado', at, ctx.user.id, `${note}${b.late_reason ? ` · Motivo del atraso: ${String(b.late_reason).slice(0, 500)}` : ''}`, z.id, e.id);
      // Sin plazo de reparación (p. ej. emergencia): controlar el riesgo cierra el evento.
      if (!e.repair_due_at) ctx.db.prepare('UPDATE ct_events SET repaired_at = ?, repaired_by = ? WHERE id = ?').run(at, ctx.user.id, e.id);
      return z;
    });
    return { ok: true, zone_ok: zone.ok, late: at > e.control_due_at };
  });

  router.add('POST', '/api/contrato/eventos/:id/reparar', { ...M, perm: 'findings.create' }, (ctx) => {
    const e = loadEvent(ctx, ctx.params.id);
    if (e.status === 'reparado' || e.status === 'anulado') throw new HttpError(409, 'El evento ya está cerrado.');
    if (e.control_due_at && !e.controlled_at) throw new HttpError(409, 'Primero registra el control del riesgo (zona segura).');
    const b = ctx.body;
    const pics = photos(ctx, b.photos, { min: 1 });
    const note = str(b.note, 'El trabajo realizado', { max: 1000 });
    const at = nowIso(ctx);
    const late = Boolean(e.repair_due_at && at > e.repair_due_at);
    const reason = str(b.late_reason, 'El motivo del atraso', { max: 500, optional: true });
    if (late && !reason) throw new HttpError(400, 'El plazo ya venció: indica el motivo del atraso.');
    tx(ctx.db, () => {
      for (const p of pics) attachMedia(ctx, 'evento', e.id, p, 'reparacion');
      ctx.db.prepare("UPDATE ct_events SET status = 'reparado', repaired_at = ?, repaired_by = ?, repair_note = ? WHERE id = ?").run(at, ctx.user.id, `${note}${reason ? ` · Motivo del atraso: ${reason}` : ''}`, e.id);
    });
    return { ok: true, late };
  });

  router.add('POST', '/api/contrato/eventos/:id/anular', { ...M, perm: 'findings.verify' }, (ctx) => {
    const e = loadEvent(ctx, ctx.params.id);
    if (e.status === 'anulado') return { ok: true };
    const note = str(ctx.body.note, 'El motivo', { max: 500 });
    ctx.db.prepare("UPDATE ct_events SET status = 'anulado', cancel_note = ? WHERE id = ?").run(`${note} (${ctx.user.full_name})`, e.id);
    return { ok: true };
  });

  router.add('PUT', '/api/contrato/eventos/:id', { ...M, perm: 'findings.verify' }, (ctx) => {
    const e = loadEvent(ctx, ctx.params.id);
    const assignee = ctx.body.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(ctx.body.assignee_id, 'El responsable'), 'El responsable').id : null;
    ctx.db.prepare('UPDATE ct_events SET assignee_id = ? WHERE id = ?').run(assignee, e.id);
    return { ok: true };
  });

  // ───────────── 2. Cierre de zona de trabajo ─────────────
  router.add('GET', '/api/contrato/zonas', { ...M, perm: 'findings.read' }, (ctx) => {
    const params = [ctx.user.org_id];
    let extra = '';
    if (ctx.query.site) { extra += ' AND z.site_id = ?'; params.push(ctx.query.site); }
    const scope = scopeClause(ctx, 'z.site_id');
    const zones = ctx.db.prepare(`SELECT z.id, z.place, z.night, z.ok, z.note, z.performed_at, z.event_id, z.lat, z.lon, u.full_name AS performed_by_name, s.name AS site_name,
        (SELECT COUNT(*) FROM ct_media m WHERE m.ref_kind = 'zona' AND m.ref_id = z.id) AS photos
      FROM ct_zones z JOIN users u ON u.id = z.performed_by LEFT JOIN sites s ON s.id = z.site_id
      WHERE z.org_id = ?${extra}${scope.sql} ORDER BY z.performed_at DESC LIMIT 200`).all(...params, ...scope.params);
    return { zones: zones.map((z) => ({ ...z, night: Boolean(z.night), ok: Boolean(z.ok) })) };
  });
  router.add('GET', '/api/contrato/zonas/:id', { ...M, perm: 'findings.read' }, (ctx) => {
    const z = zoneRow(ctx.db, ctx.params.id);
    if (!z || z.org_id !== ctx.user.org_id) throw new HttpError(404, 'El registro no existe.');
    return z;
  });
  router.add('POST', '/api/contrato/zonas', { ...M, perm: 'findings.create' }, (ctx) => {
    const b = ctx.body;
    const site = optSite(ctx, b.site_id);
    const place = str(b.place, 'La dirección o ubicación', { max: 200 });
    const pics = photos(ctx, b.photos, { min: 1 });
    const z = tx(ctx.db, () => {
      const r = insertZone(ctx, b, { siteId: site?.id ?? null, place });
      for (const p of pics) attachMedia(ctx, 'zona', r.id, p, 'zona');
      return r;
    });
    return new Reply(201, z);
  });

  // ───────────── 4. Equipos, documentos y pre-uso ─────────────
  router.add('GET', '/api/contrato/equipos', { ...M, perm: 'inspections.read' }, (ctx) => {
    const today = ctx.today;
    const rows = ctx.db.prepare(`SELECT e.*, s.name AS site_name FROM ct_equipment e LEFT JOIN sites s ON s.id = e.site_id WHERE e.org_id = ? ORDER BY e.active DESC, e.name`).all(ctx.user.org_id);
    const last = ctx.db.prepare(`SELECT p.id, p.ok, p.performed_at, u.full_name AS performed_by_name FROM ct_preuse p JOIN users u ON u.id = p.performed_by WHERE p.equipment_id = ? ORDER BY p.performed_at DESC LIMIT 1`);
    const equipment = rows.map((e) => {
      const docs = equipmentDocs(ctx.db, e.id, today);
      const lp = last.get(e.id);
      const worst = docs.some((d) => d.light === 'rojo') ? 'rojo' : docs.some((d) => d.light === 'amarillo') ? 'amarillo' : 'verde';
      return { ...e, active: Boolean(e.active), kind_label: EQUIPMENT_KINDS[e.kind] ?? e.kind, docs, docs_light: worst, last_preuse: lp ? { ...lp, ok: Boolean(lp.ok) } : null, preuse_today: Boolean(lp && localDay(lp.performed_at) === today) };
    });
    return { equipment };
  });
  router.add('POST', '/api/contrato/equipos', { ...M, perm: 'inspections.write' }, (ctx) => {
    const b = ctx.body;
    const kind = oneOf(b.kind, Object.keys(EQUIPMENT_KINDS), 'El tipo de equipo');
    const name = str(b.name, 'El nombre', { max: 120 });
    const plate = str(b.plate, 'La patente', { max: 20, optional: true });
    const site = optSite(ctx, b.site_id);
    if (ctx.db.prepare('SELECT 1 FROM ct_equipment WHERE org_id = ? AND name = ?').get(ctx.user.org_id, name)) throw new HttpError(409, 'Ya existe un equipo con ese nombre.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO ct_equipment (id, org_id, kind, name, plate, site_id) VALUES (?,?,?,?,?,?)').run(id, ctx.user.org_id, kind, name, plate ? plate.toUpperCase() : null, site?.id ?? null);
    return new Reply(201, { id });
  });
  router.add('PUT', '/api/contrato/equipos/:id', { ...M, perm: 'inspections.write' }, (ctx) => {
    const e = equipmentRow(ctx, ctx.params.id);
    const b = ctx.body;
    const kind = b.kind !== undefined ? oneOf(b.kind, Object.keys(EQUIPMENT_KINDS), 'El tipo de equipo') : e.kind;
    const name = b.name !== undefined ? str(b.name, 'El nombre', { max: 120 }) : e.name;
    if (name !== e.name && ctx.db.prepare('SELECT 1 FROM ct_equipment WHERE org_id = ? AND name = ? AND id <> ?').get(ctx.user.org_id, name, e.id)) throw new HttpError(409, 'Ya existe un equipo con ese nombre.');
    const plate = b.plate !== undefined ? (str(b.plate, 'La patente', { max: 20, optional: true })?.toUpperCase() ?? null) : e.plate;
    const site = b.site_id !== undefined ? (optSite(ctx, b.site_id)?.id ?? null) : e.site_id;
    const active = b.active !== undefined ? (bool(b.active, 'Activo') ? 1 : 0) : e.active;
    let status = e.status; let statusNote = e.status_note;
    if (b.status !== undefined) {
      status = oneOf(b.status, ['operativo', 'fuera_servicio'], 'El estado');
      statusNote = str(b.status_note, 'El motivo', { max: 300, optional: status === 'operativo' });
    }
    ctx.db.prepare('UPDATE ct_equipment SET kind = ?, name = ?, plate = ?, site_id = ?, active = ?, status = ?, status_note = ? WHERE id = ?').run(kind, name, plate, site, active, status, statusNote, e.id);
    return { ok: true };
  });
  router.add('GET', '/api/contrato/equipos/:id', { ...M, perm: 'inspections.read' }, (ctx) => {
    const e = equipmentRow(ctx, ctx.params.id);
    const preuse = ctx.db.prepare(`SELECT p.id, p.ok, p.note, p.odometer, p.performed_at, p.answers_json, u.full_name AS performed_by_name, w.full_name AS operator_name
      FROM ct_preuse p JOIN users u ON u.id = p.performed_by LEFT JOIN workers w ON w.id = p.operator_worker_id WHERE p.equipment_id = ? ORDER BY p.performed_at DESC LIMIT 30`).all(e.id)
      .map((p) => ({ ...p, ok: Boolean(p.ok), failed: JSON.parse(p.answers_json).filter((a) => a.result === 'no').map((a) => a.text), answers_json: undefined }));
    return { ...e, active: Boolean(e.active), kind_label: EQUIPMENT_KINDS[e.kind], docs: equipmentDocs(ctx.db, e.id, ctx.today), preuse, items: preuseItemsFor(ctx.db, ctx.user.org_id, e.kind), check: (({ name, cargos }) => ({ name, cargos, allowed: canDoCheck(ctx.user, checklistsFor(ctx.db, ctx.user.org_id)[`preuso_${e.kind}`] ?? { cargos: [] }) }))(checklistsFor(ctx.db, ctx.user.org_id)[`preuso_${e.kind}`] ?? { name: '', cargos: [] }) };
  });
  router.add('POST', '/api/contrato/equipos/:id/docs', { ...M, perm: 'inspections.write' }, (ctx) => {
    const e = equipmentRow(ctx, ctx.params.id);
    const b = ctx.body;
    const name = str(b.name, 'El documento', { max: 80 });
    const expires = isoDate(b.expires_on, 'La fecha de vencimiento', { optional: true }) ?? null;
    const file = b.file ? decodeDataUrl(b.file, DOCUMENT_TYPES, 'El archivo') : null;
    tx(ctx.db, () => {
      const fileId = file ? storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, file, `${e.name}-${name}`) : null;
      ctx.db.prepare('UPDATE ct_equipment_docs SET superseded = 1 WHERE equipment_id = ? AND name = ? AND superseded = 0').run(e.id, name);
      ctx.db.prepare('INSERT INTO ct_equipment_docs (id, org_id, equipment_id, name, expires_on, file_id, uploaded_by) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), ctx.user.org_id, e.id, name, expires, fileId, ctx.user.id);
    });
    return new Reply(201, { ok: true });
  });
  router.add('POST', '/api/contrato/equipos/:id/preuso', { ...M, perm: 'inspections.write' }, (ctx) => {
    const e = equipmentRow(ctx, ctx.params.id);
    if (!e.active) throw new HttpError(400, 'El equipo está dado de baja.');
    const b = ctx.body;
    const def = checklistsFor(ctx.db, ctx.user.org_id)[`preuso_${e.kind}`] ?? checklistsFor(ctx.db, ctx.user.org_id).preuso_otro;
    if (!canDoCheck(ctx.user, def)) throw new HttpError(403, `Tu cargo no está habilitado para el checklist «${def.name}».`);
    const items = def.items;
    const answers = answersFor(items, b.answers, 'El pre-uso');
    const failed = answers.filter((a) => a.result === 'no');
    const ok = !failed.some((a) => a.critical);
    const note = str(b.note, 'La observación', { max: 1000, optional: true });
    if (failed.length && !note) throw new HttpError(400, 'Hay puntos que no cumplen: describe el problema en la observación.');
    const operator = b.operator_worker_id ? uuid(b.operator_worker_id, 'El operador') : null;
    if (operator && !ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ?').get(operator, ctx.user.org_id)) throw new HttpError(400, 'El operador no existe.');
    const odometer = b.odometer === undefined || b.odometer === '' || b.odometer === null ? null : int(b.odometer, 'El kilometraje u horómetro', { max: 9_999_999 });
    const gps = readGps(b, ctx.now());
    const pics = photos(ctx, b.photos);
    const id = randomUUID();
    tx(ctx.db, () => {
      ctx.db.prepare('INSERT INTO ct_preuse (id, org_id, equipment_id, performed_by, operator_worker_id, answers_json, ok, note, odometer, performed_at, lat, lon) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, ctx.user.org_id, e.id, ctx.user.id, operator, JSON.stringify(answers), ok ? 1 : 0, note, odometer, nowIso(ctx), gps.lat, gps.lon);
      for (const p of pics) attachMedia(ctx, 'preuso', id, p, 'preuso');
      if (!ok) {
        ctx.db.prepare("UPDATE ct_equipment SET status = 'fuera_servicio', status_note = ? WHERE id = ?").run(`Pre-uso: ${failed.filter((a) => a.critical).map((a) => a.text).join('; ')}`.slice(0, 300), e.id);
        if (e.site_id) insertFinding(ctx, { id: randomUUID(), siteId: e.site_id, origin: 'contrato', description: `Equipo ${e.name}${e.plate ? ` (${e.plate})` : ''} fuera de servicio: ${failed.map((a) => a.text).join('; ')}. ${note ?? ''}`.slice(0, 1000), severity: 'critico', lat: gps.lat, lon: gps.lon, gpsAccuracy: gps.accuracy, gpsAt: gps.at });
      } else if (e.status === 'fuera_servicio' && b.release === true) {
        ctx.db.prepare("UPDATE ct_equipment SET status = 'operativo', status_note = NULL WHERE id = ?").run(e.id);
      }
    });
    return new Reply(201, { id, ok, status: ok ? (e.status === 'fuera_servicio' && b.release !== true ? 'fuera_servicio' : 'operativo') : 'fuera_servicio' });
  });

  // ───────────── 5. Requisitos por cargo ─────────────
  router.add('GET', '/api/contrato/requisitos', { ...M, perm: 'people.read' }, (ctx) => {
    ensureContract(ctx.db, ctx.user.org_id, ctx.user.id);
    const org = ctx.user.org_id;
    const types = ctx.db.prepare('SELECT id, name, expires FROM document_types WHERE org_id = ? AND COALESCE(archived,0) = 0 ORDER BY name').all(org);
    const reqRows = ctx.db.prepare('SELECT job_title, type_id FROM ct_requirements WHERE org_id = ?').all(org);
    const workers = ctx.db.prepare('SELECT id, full_name, rut, job_title, site_id, created_at FROM workers WHERE org_id = ? AND active = 1 ORDER BY full_name').all(org);
    const titles = new Map();
    for (const w of workers) if (w.job_title?.trim()) titles.set(norm(w.job_title), titles.get(norm(w.job_title)) ?? w.job_title.trim());
    for (const r of reqRows) if (!titles.has(norm(r.job_title))) titles.set(norm(r.job_title), r.job_title);
    const requirements = {};
    for (const r of reqRows) (requirements[norm(r.job_title)] ??= []).push(r.type_id);
    const status = workerRequirements(ctx.db, org, workers.map((w) => w.id), ctx.today);
    const settings = contractSettings(ctx.db, org);
    const deadline = settings.start_on ? new Date(new Date(`${settings.start_on}T12:00:00Z`).getTime() + COURSE_DAYS * DAY).toISOString().slice(0, 10) : null;
    const creds = new Map(ctx.db.prepare('SELECT worker_id, token, photo_file_id FROM ct_credentials WHERE org_id = ?').all(org).map((c) => [c.worker_id, c]));
    return {
      types, deadline, start_on: settings.start_on,
      titles: [...titles.entries()].map(([key, label]) => ({ key, label, type_ids: requirements[key] ?? [], workers: workers.filter((w) => norm(w.job_title) === key).length })).sort((a, b) => a.label.localeCompare(b.label, 'es')),
      workers: workers.map((w) => {
        const r = status.get(w.id);
        const c = creds.get(w.id);
        return { id: w.id, full_name: w.full_name, rut_fmt: formatRut(w.rut), job_title: w.job_title, items: r?.items ?? [], missing: r?.missing ?? [], credential: c ? { token: c.token, has_photo: Boolean(c.photo_file_id) } : null };
      }),
    };
  });
  router.add('PUT', '/api/contrato/requisitos', { ...M, perm: 'config.write' }, (ctx) => {
    const title = str(ctx.body.job_title, 'El cargo', { max: 120 });
    const ids = [...new Set(list(ctx.body.type_ids, 'Los documentos', { max: 40 }))];
    const valid = new Set(ctx.db.prepare('SELECT id FROM document_types WHERE org_id = ?').all(ctx.user.org_id).map((t) => t.id));
    for (const id of ids) if (!valid.has(id)) throw new HttpError(400, 'Un documento no existe.');
    tx(ctx.db, () => {
      const rows = ctx.db.prepare('SELECT job_title FROM ct_requirements WHERE org_id = ?').all(ctx.user.org_id).filter((r) => norm(r.job_title) === norm(title));
      for (const r of rows) ctx.db.prepare('DELETE FROM ct_requirements WHERE org_id = ? AND job_title = ?').run(ctx.user.org_id, r.job_title);
      for (const id of ids) ctx.db.prepare('INSERT OR IGNORE INTO ct_requirements (org_id, job_title, type_id) VALUES (?,?,?)').run(ctx.user.org_id, title, id);
    });
    return { ok: true };
  });
  router.add('POST', '/api/contrato/requisitos/sugeridos', { ...M, perm: 'config.write' }, (ctx) => {
    const org = ctx.user.org_id;
    ensureContract(ctx.db, org, ctx.user.id);
    const byName = new Map(ctx.db.prepare('SELECT id, name FROM document_types WHERE org_id = ? AND COALESCE(archived,0) = 0').all(org).map((t) => [t.name, t.id]));
    const has = new Set(ctx.db.prepare('SELECT job_title FROM ct_requirements WHERE org_id = ?').all(org).map((r) => norm(r.job_title)));
    const titles = [...new Set(ctx.db.prepare("SELECT job_title FROM workers WHERE org_id = ? AND active = 1 AND TRIM(COALESCE(job_title,'')) <> ''").all(org).map((w) => w.job_title.trim()))];
    let applied = 0;
    tx(ctx.db, () => {
      for (const t of titles) {
        if (has.has(norm(t))) continue;
        const rule = SUGGESTED_RULES.find((r) => r.re.test(t));
        if (!rule) continue;
        for (const d of rule.docs) if (byName.has(d)) ctx.db.prepare('INSERT OR IGNORE INTO ct_requirements (org_id, job_title, type_id) VALUES (?,?,?)').run(org, t, byName.get(d));
        has.add(norm(t));
        applied += 1;
      }
    });
    return { applied };
  });

  // ───────────── 6. Credencial con QR ─────────────
  router.add('POST', '/api/contrato/credenciales/:workerId', { ...M, perm: 'people.write' }, (ctx) => {
    const w = ctx.db.prepare('SELECT id FROM workers WHERE id = ? AND org_id = ?').get(ctx.params.workerId, ctx.user.org_id);
    if (!w) throw new HttpError(404, 'El trabajador no existe.');
    const photo = ctx.body.photo ? decodeDataUrl(ctx.body.photo, IMAGE_TYPES, 'La foto') : null;
    const cur = ctx.db.prepare('SELECT * FROM ct_credentials WHERE worker_id = ?').get(w.id);
    const fileId = photo ? storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, photo, 'credencial') : (cur?.photo_file_id ?? null);
    const token = cur && ctx.body.renew !== true ? cur.token : newToken();
    ctx.db.prepare(`INSERT INTO ct_credentials (worker_id, org_id, token, photo_file_id) VALUES (?,?,?,?)
      ON CONFLICT (worker_id) DO UPDATE SET token = excluded.token, photo_file_id = excluded.photo_file_id`).run(w.id, ctx.user.org_id, token, fileId);
    return { token, photo_url: fileId ? `/api/files/${fileId}` : null };
  });
  router.add('DELETE', '/api/contrato/credenciales/:workerId', { ...M, perm: 'people.write' }, (ctx) => {
    ctx.db.prepare('DELETE FROM ct_credentials WHERE worker_id = ? AND org_id = ?').run(ctx.params.workerId, ctx.user.org_id);
    return { ok: true };
  });
  // Página pública que abre el QR: nombre, cargo, empresa y si sus requisitos están al día. Sin datos de salud.
  const credential = (ctx) => {
    const c = ctx.db.prepare(`SELECT c.*, o.name AS org_name, o.modules, o.active AS org_active, w.full_name, w.rut, w.job_title, w.active FROM ct_credentials c
      JOIN organizations o ON o.id = c.org_id JOIN workers w ON w.id = c.worker_id WHERE c.token = ?`).get(String(ctx.params.token ?? '').slice(0, 64));
    if (!c || !c.org_active || !String(c.modules ?? '').includes('"contrato"')) throw new HttpError(404, 'La credencial no existe o fue anulada.');
    return c;
  };
  router.add('GET', '/api/public/credencial/:token', { auth: false }, async (ctx) => {
    const c = credential(ctx);
    const req = workerRequirements(ctx.db, c.org_id, [c.worker_id], ctx.today).get(c.worker_id);
    const { workerDayStatus } = await import('../lib/ast.js');
    const day = workerDayStatus(ctx.db, c.org_id, c.worker_id, ctx.today, { now: ctx.now() });
    const rut = formatRut(c.rut);
    return {
      org_name: c.org_name, full_name: c.full_name, job_title: c.job_title, active: Boolean(c.active),
      rut_masked: rut.replace(/^(\d{1,2})\.(\d{3})\.(\d{3})/, (m, a, b, c) => `${a}.***.${c}`),
      has_photo: Boolean(c.photo_file_id), checked_at: nowIso(ctx),
      requirements: (req?.items ?? []).map((i) => ({ name: i.name, light: i.light, expires_on: i.expires_on })),
      ok: Boolean(c.active) && !(req?.missing.length),
      today: day ? { charla: day.charla_today, ast: Boolean(day.ast_today?.ok), permit: day.permit_active ? (permitTypesFor(ctx.db, c.org_id)[day.permit_active.type]?.name ?? day.permit_active.type) : null } : null,
    };
  });
  router.add('GET', '/api/public/credencial/:token/foto', { auth: false }, async (ctx) => {
    const c = credential(ctx);
    if (!c.photo_file_id) throw new HttpError(404, 'Sin foto.');
    const file = ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(c.photo_file_id);
    const body = await loadStored(ctx.dataDir, file, ctx.db);
    return new Reply(200, body, { 'Content-Type': file.mime, 'Cache-Control': 'private, max-age=600' });
  });

  // ───────────── 7. Turnos y fatiga ─────────────
  router.add('GET', '/api/contrato/turnos', { ...M, perm: 'people.read' }, (ctx) => {
    const week = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.week ?? '') ? ctx.query.week : weekOf(nowIso(ctx));
    const from = new Date(`${week}T00:00:00-04:00`);
    const start = new Date(from.getTime() - DAY).toISOString(); // un día antes, para ver el descanso entre turnos
    const end = new Date(from.getTime() + 8 * DAY).toISOString();
    const settings = contractSettings(ctx.db, ctx.user.org_id);
    const shifts = ctx.db.prepare(`SELECT t.*, w.full_name, w.rut, w.job_title, s.name AS site_name FROM ct_shifts t JOIN workers w ON w.id = t.worker_id LEFT JOIN sites s ON s.id = t.site_id
      WHERE t.org_id = ? AND t.starts_at >= ? AND t.starts_at < ? ORDER BY t.starts_at`).all(ctx.user.org_id, start, end)
      .map((t) => ({ ...t, rut_fmt: formatRut(t.rut), fit: Boolean(t.fit), fatigue: t.fatigue_json ? JSON.parse(t.fatigue_json) : null, fatigue_json: undefined, hours: Math.round(hoursBetween(t.starts_at, t.ends_at) * 10) / 10 }));
    const inWeek = shifts.filter((s) => weekOf(s.starts_at) === week);
    const ids = new Set(inWeek.map((s) => s.id));
    const warnings = shiftWarnings(shifts, settings.week_hours).filter((w) => (w.week ? w.week === week : ids.has(w.shift_id)));
    const totals = {};
    for (const s of inWeek) totals[s.worker_id] = Math.round(((totals[s.worker_id] ?? 0) + s.hours) * 10) / 10;
    return { week, shifts: inWeek, warnings, totals, mutual: settings.mutual, week_hours: settings.week_hours };
  });
  router.add('POST', '/api/contrato/turnos', { ...M, perm: 'people.write' }, (ctx) => {
    const b = ctx.body;
    const workerId = uuid(b.worker_id, 'El trabajador');
    if (!ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ? AND active = 1').get(workerId, ctx.user.org_id)) throw new HttpError(400, 'El trabajador no existe o está inactivo.');
    const site = optSite(ctx, b.site_id);
    const s = new Date(b.starts_at); const e = new Date(b.ends_at);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) throw new HttpError(400, 'Indica el inicio y el término del turno.');
    if (e <= s) throw new HttpError(400, 'El término debe ser posterior al inicio.');
    if ((e - s) / 3600000 > 24) throw new HttpError(400, 'Un turno no puede durar más de 24 horas.');
    if (ctx.db.prepare('SELECT 1 FROM ct_shifts WHERE worker_id = ? AND starts_at < ? AND ends_at > ?').get(workerId, e.toISOString(), s.toISOString())) throw new HttpError(409, 'El trabajador ya tiene un turno que se cruza con ese horario.');
    let fatigue = null; let fit = 1;
    if (b.fatigue && typeof b.fatigue === 'object') {
      fatigue = {};
      for (const q of FATIGUE_QUESTIONS) {
        const v = b.fatigue[q.id];
        if (v !== 'si' && v !== 'no') throw new HttpError(400, 'Responde las preguntas de fatiga.');
        fatigue[q.id] = v;
        if (v !== q.ok) fit = 0;
      }
    }
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO ct_shifts (id, org_id, worker_id, site_id, starts_at, ends_at, fatigue_json, fit, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, workerId, site?.id ?? null, s.toISOString(), e.toISOString(), fatigue ? JSON.stringify(fatigue) : null, fit, ctx.user.id);
    // Avisos de jornada para ese trabajador (turno largo, descanso corto, semana excedida o fatiga).
    const around = ctx.db.prepare('SELECT id, worker_id, starts_at, ends_at, fit FROM ct_shifts WHERE worker_id = ? AND starts_at >= ? AND starts_at < ? ORDER BY starts_at')
      .all(workerId, new Date(s.getTime() - 8 * DAY).toISOString(), new Date(s.getTime() + 8 * DAY).toISOString());
    const warnings = shiftWarnings(around, contractSettings(ctx.db, ctx.user.org_id).week_hours).filter((w) => w.shift_id === id || w.week === weekOf(s.toISOString()));
    return new Reply(201, { id, fit: Boolean(fit), warnings });
  });
  router.add('DELETE', '/api/contrato/turnos/:id', { ...M, perm: 'people.write' }, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM ct_shifts WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'El turno no existe.');
    return { ok: true };
  });

  // ───────────── 9. Informe mensual del contrato ─────────────
  router.add('GET', '/api/contrato/informe', { ...M, perm: 'reports.read' }, (ctx) => {
    const month = /^\d{4}-\d{2}$/.test(ctx.query.month ?? '') ? ctx.query.month : ctx.today.slice(0, 7);
    const org = ctx.user.org_id;
    const site = ctx.query.site || null;
    const inMonth = (col) => `strftime('%Y-%m', ${col}, 'localtime') = ?`;
    const siteSql = (col) => (site ? ` AND ${col} = ?` : '');
    const p = (...extra) => [org, month, ...(site ? [site] : []), ...extra];
    const now = ctx.now();
    const events = ctx.db.prepare(`SELECT * FROM ct_events WHERE org_id = ? AND ${inMonth('notified_at')}${siteSql('site_id')}`).all(...p()).map((e) => decorateEvent(e, now));
    const byKind = {};
    for (const e of events) {
      const k = (byKind[e.kind] ??= { kind: e.kind, label: e.kind_label, total: 0, control_ok: 0, control_total: 0, repair_ok: 0, repair_total: 0 });
      k.total += 1;
      if (e.control_due_at && e.controlled_at) { k.control_total += 1; if (!e.control_late) k.control_ok += 1; }
      if (e.repair_due_at && e.repaired_at) { k.repair_total += 1; if (!e.repair_late) k.repair_ok += 1; }
    }
    const controlMins = events.filter((e) => e.controlled_at).map((e) => (new Date(e.controlled_at) - new Date(e.notified_at)) / 60000);
    const zones = ctx.db.prepare(`SELECT ok, night FROM ct_zones WHERE org_id = ? AND ${inMonth('performed_at')}${siteSql('site_id')}`).all(...p());
    const charlas = ctx.db.prepare(`SELECT c.kind, COUNT(DISTINCT c.id) AS n, COUNT(a.worker_id) AS people FROM charlas c LEFT JOIN charla_attendees a ON a.charla_id = c.id
      WHERE c.org_id = ? AND ${inMonth('c.performed_at')}${siteSql('c.site_id')} GROUP BY c.kind`).all(...p());
    const permits = ctx.db.prepare(`SELECT type, status, COUNT(*) AS n FROM permits WHERE org_id = ? AND ${inMonth('starts_at')}${siteSql('site_id')} GROUP BY type, status`).all(...p());
    const ptypes = permitTypesFor(ctx.db, org);
    const findingsOpened = ctx.db.prepare(`SELECT COUNT(*) AS n FROM findings WHERE org_id = ? AND ${inMonth('created_at')}${siteSql('site_id')}`).get(...p()).n;
    const findingsClosed = ctx.db.prepare(`SELECT COUNT(*) AS n FROM findings WHERE org_id = ? AND status = 'cerrado' AND ${inMonth('closed_at')}${siteSql('site_id')}`).get(...p()).n;
    const findingsOpenNow = ctx.db.prepare(`SELECT COUNT(*) AS n FROM findings WHERE org_id = ? AND status <> 'cerrado'${site ? ' AND site_id = ?' : ''}`).get(org, ...(site ? [site] : [])).n;
    const accidents = ctx.db.prepare(`SELECT kind, classification, lost_days FROM accidents WHERE org_id = ? AND ${inMonth('occurred_at')}${siteSql('site_id')}`).all(...p());
    const preuse = ctx.db.prepare(`SELECT p.ok FROM ct_preuse p JOIN ct_equipment e ON e.id = p.equipment_id WHERE p.org_id = ? AND ${inMonth('p.performed_at')}${siteSql('e.site_id')}`).all(...p());
    const shifts = ctx.db.prepare(`SELECT id, worker_id, starts_at, ends_at, fit FROM ct_shifts WHERE org_id = ? AND ${inMonth('starts_at')}${siteSql('site_id')} ORDER BY starts_at`).all(...p());
    const settings = contractSettings(ctx.db, org);
    const shiftWarn = shiftWarnings(shifts, settings.week_hours);
    const workers = ctx.db.prepare(`SELECT id FROM workers WHERE org_id = ? AND active = 1${site ? ' AND site_id = ?' : ''}`).all(org, ...(site ? [site] : [])).map((w) => w.id);
    const reqs = [...workerRequirements(ctx.db, org, workers, ctx.today).values()].filter((r) => r.items.length);
    const eqDocs = ctx.db.prepare(`SELECT e.name AS equipment, d.name, d.expires_on FROM ct_equipment_docs d JOIN ct_equipment e ON e.id = d.equipment_id WHERE d.org_id = ? AND d.superseded = 0 AND e.active = 1 AND d.expires_on IS NOT NULL AND d.expires_on <= ? ORDER BY d.expires_on`).all(org, new Date(now.getTime() + 30 * DAY).toISOString().slice(0, 10));
    const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
    const ctrlTot = Object.values(byKind).reduce((s, k) => s + k.control_total, 0);
    const ctrlOk = Object.values(byKind).reduce((s, k) => s + k.control_ok, 0);
    const repTot = Object.values(byKind).reduce((s, k) => s + k.repair_total, 0);
    const repOk = Object.values(byKind).reduce((s, k) => s + k.repair_ok, 0);
    const siteName = site ? ctx.db.prepare('SELECT name FROM sites WHERE id = ? AND org_id = ?').get(site, org)?.name ?? null : null;
    return {
      month, site_name: siteName, contract: settings, generated_at: nowIso(ctx),
      events: { total: events.length, open: events.filter((e) => e.step).length, overdue_open: events.filter((e) => e.step && e.overdue).length, by_kind: Object.values(byKind),
        control_on_time_pct: pct(ctrlOk, ctrlTot), repair_on_time_pct: pct(repOk, repTot), control_avg_min: controlMins.length ? Math.round(controlMins.reduce((a, b) => a + b, 0) / controlMins.length) : null },
      zones: { total: zones.length, ok_pct: pct(zones.filter((z) => z.ok).length, zones.length), night: zones.filter((z) => z.night).length },
      charlas: { charla5: charlas.find((c) => c.kind === 'charla5') ?? { n: 0, people: 0 }, ast: charlas.find((c) => c.kind === 'ast') ?? { n: 0, people: 0 } },
      permits: permits.map((x) => ({ ...x, type_name: ptypes[x.type]?.name ?? x.type })),
      findings: { opened: findingsOpened, closed: findingsClosed, open_now: findingsOpenNow },
      accidents: { total: accidents.length, with_lost_time: accidents.filter((a) => a.lost_days > 0).length, lost_days: accidents.reduce((s, a) => s + a.lost_days, 0), incidents: accidents.filter((a) => a.kind === 'incidente').length },
      preuse: { total: preuse.length, fail: preuse.filter((x) => !x.ok).length },
      shifts: { total: shifts.length, warnings: shiftWarn.length, unfit: shifts.filter((s) => !s.fit).length },
      requirements: { workers: reqs.length, ok: reqs.filter((r) => !r.missing.length).length, pct: pct(reqs.filter((r) => !r.missing.length).length, reqs.length), missing: reqs.filter((r) => r.missing.length).map((r) => ({ name: r.full_name, job_title: r.job_title, missing: r.missing })) },
      equipment_docs: eqDocs,
    };
  });
}

const localDay = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
