import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { list, oneOf, str, uuid } from '../lib/validate.js';
import { can } from '../lib/rules.js';
import { checkSignature } from '../lib/uploads.js';
import { findExisting, requireSite, scopeClause } from '../lib/queries.js';
import { listWorkers } from '../lib/people.js';
import { formatRut } from '../lib/rut.js';
import { readGps } from '../lib/gps-block.js';
import { MAX_HOURS, displayStatus, fillItems, itemIssues, measurementOk, mergeSections, sectionIssues } from '../lib/permits.js';
import { activePermitTypes, permitChecklistsFor, permitDocRules, permitTypesFor } from '../lib/form-custom.js';
import { AST_OK, AST_STATUS, astForPermit, astsOfDay, fieldRecipients, localDay, locationHistory, notifyAuthor, notifyUsers, permitChecklistPrereqs, permitPrereqs } from '../lib/ast.js';
import { cargoPermsOf } from '../lib/cargos.js';
import { listArchive, tryArchive } from '../lib/doc-archive.js';
import { permitDocHtml } from '../lib/field-docs.js';

const M = { module: 'permisos' };
export const permitCode = (n) => `PT-${String(n).padStart(4, '0')}`;
const fail = (status, message) => { throw new HttpError(status, message); };

function instant(v, field) {
  const d = new Date(v);
  if (typeof v !== 'string' || Number.isNaN(d.getTime())) throw new HttpError(400, `${field} no es válida.`);
  return d.toISOString();
}

function loadPermit(ctx, id) {
  const scope = scopeClause(ctx, 'p.site_id');
  const p = ctx.db.prepare(`SELECT p.*, s.name AS site_name, r.full_name AS requested_by_name, a.full_name AS approved_by_name, c.full_name AS closed_by_name
    FROM permits p JOIN sites s ON s.id = p.site_id JOIN users r ON r.id = p.requested_by LEFT JOIN users a ON a.id = p.approved_by LEFT JOIN users c ON c.id = p.closed_by
    WHERE p.id = ? AND p.org_id = ?${scope.sql}`).get(id, ctx.user.org_id, ...scope.params);
  if (!p) throw new HttpError(404, 'El permiso no existe.');
  return p;
}

// Documentos de los ejecutantes: los vencidos o faltantes que exige todo permiso (documentos generales de la
// empresa) o el tipo de permiso bloquean la aprobación; el resto de los documentos obligatorios queda como advertencia.
function workerChecks(ctx, permit, workerIds) {
  const type = permitTypesFor(ctx.db, ctx.user.org_id)[permit.type] ?? { checklist: [], measurements: [], name: permit.type, requiredDocs: [] };
  const all = listWorkers(ctx.db, ctx.user.org_id, { today: ctx.today, includeInactive: true });
  const blocking = new Set([...permitDocRules(ctx.db, ctx.user.org_id).general_docs, ...(type.requiredDocs ?? [])]);
  return workerIds.map((id) => {
    const w = all.find((x) => x.id === id);
    const problems = (w?.docs ?? []).filter((d) => d.applies !== false && d.light !== 'verde');
    return {
      worker_id: id,
      blockers: problems.filter((d) => d.light === 'rojo' && blocking.has(d.name)).map((d) => d.name),
      warnings: problems.filter((d) => !(d.light === 'rojo' && blocking.has(d.name))).map((d) => `${d.name} (${d.light === 'rojo' ? 'vencido o falta' : 'por vencer'})`),
    };
  });
}

function addEvent(ctx, permitId, from, to, note = null) {
  ctx.db.prepare('INSERT INTO permit_events (permit_id, actor_id, from_status, to_status, note) VALUES (?,?,?,?,?)').run(permitId, ctx.user.id, from, to, note);
}

export function permitDetail(ctx, id) {
  const p = loadPermit(ctx, id);
  const workers = ctx.db.prepare(`SELECT pw.worker_id, w.full_name, w.rut, w.job_title, pw.signature_png, pw.signed_at FROM permit_workers pw
    JOIN workers w ON w.id = pw.worker_id WHERE pw.permit_id = ? ORDER BY w.full_name`).all(p.id).map((w) => ({ ...w, rut_fmt: formatRut(w.rut) }));
  const checks = workerChecks(ctx, p, workers.map((w) => w.worker_id));
  const events = ctx.db.prepare(`SELECT e.from_status, e.to_status, e.note, e.at, u.full_name AS actor_name FROM permit_events e JOIN users u ON u.id = e.actor_id
    WHERE e.permit_id = ? ORDER BY e.id`).all(p.id);
  const type = permitTypesFor(ctx.db, ctx.user.org_id)[p.type] ?? { checklist: [], sections: [], measurements: [], name: p.type, requiresAst: false };
  const display = displayStatus(p, ctx.now());
  // El texto y la clasificación de cada verificación vienen del tipo de permiso si no quedaron guardados.
  const checklist = JSON.parse(p.checklist_json).map((c) => {
    const def = type.checklist.find((d) => d.id === c.id);
    return { ...c, text: c.text ?? def?.text ?? c.id, required: c.required ?? def?.required ?? true, allow_na: c.allow_na ?? def?.allow_na ?? true, options: c.options ?? def?.options };
  });
  const sections = mergeSections(type.sections, p.sections_json ? JSON.parse(p.sections_json) : []);
  const fullWorkers = workers.map((w) => ({ ...w, ...checks.find((c) => c.worker_id === w.worker_id) }));
  // AST del trabajo: la vinculada o, si no hay, una vigente/autorizada de la obra ese día con alguno de los ejecutantes.
  const day = localDay(p.starts_at);
  const ast = astForPermit(ctx.db, ctx.user.org_id, { astId: p.ast_id, siteId: p.site_id, dateISO: day, workerIds: workers.map((w) => w.worker_id) });
  const requiresAst = type.requiresAst !== false;
  const ci = itemIssues(checklist);
  const si = sectionIssues(sections);
  const docBlocked = fullWorkers.filter((w) => w.blockers.length);
  const astDetails = [];
  let astOk = true;
  if (requiresAst) {
    if (!ast) { astOk = false; astDetails.push('No hay una AST/ART vigente o autorizada de este trabajo en la obra para el día. Regístrala en Charlas y AST con los mismos ejecutantes.'); }
    else if (!AST_OK.includes(ast.status)) { astOk = false; astDetails.push(`La AST "${ast.topic}" está ${(AST_STATUS[ast.status] ?? ast.status).toLowerCase()}: debe estar vigente o autorizada.`); }
    else if (ast.site_id !== p.site_id) { astOk = false; astDetails.push(`La AST "${ast.topic}" es de otra obra.`); }
    else if (ast.work_date !== day && ast.work_date !== ctx.today) { astOk = false; astDetails.push(`La AST "${ast.topic}" es de otro día (${ast.work_date}).`); }
    else astDetails.push(`${ast.linked ? 'Vinculada' : 'Encontrada'}: ${ast.topic} (${AST_STATUS[ast.status]}).`);
  } else astDetails.push('Este tipo de permiso no exige AST.');
  const requirements = [
    { key: 'checklist', label: 'Checklists obligatorios completos y conformes', ok: !ci.blockers.length && !si.blockers.length, details: [...ci.blockers, ...si.blockers], warnings: [...ci.warnings, ...si.warnings] },
    { key: 'docs', label: 'Documentación de los ejecutantes al día', ok: !docBlocked.length, details: docBlocked.map((w) => `${w.full_name}: sin documentación al día (${w.blockers.join(', ')} vencido o falta)`), warnings: [] },
    { key: 'ast', label: requiresAst ? 'AST/ART vigente o autorizada del trabajo' : 'AST/ART (no exigida)', ok: astOk, details: astDetails, warnings: [] },
  ];
  // Charla de 5 minutos del día firmada por todos los ejecutantes.
  const requiresCharla = type.requiresCharla !== false;
  const ch = permitPrereqs(ctx.db, ctx.user.org_id, { siteId: p.site_id, dateISO: day, workerIds: workers.map((w) => w.worker_id), requiresAst: false, requiresCharla });
  requirements.push({ key: 'charla', label: requiresCharla ? 'Charla de 5 minutos del día firmada por los ejecutantes' : 'Charla de 5 minutos (no exigida)', ok: ch.ok,
    details: ch.ok ? (requiresCharla ? ch.charlas.map((c) => `Charla: ${c.topic}`) : []) : ch.lines, warnings: [] });
  if (p.status === 'solicitado') requirements.push({ key: 'time', label: 'Horario del permiso aún vigente', ok: p.ends_at >= ctx.now().toISOString(), details: p.ends_at >= ctx.now().toISOString() ? [] : ['El horario del permiso ya terminó; solicita uno nuevo.'], warnings: [] });
  return {
    ...p,
    code: permitCode(p.number),
    type_name: type.name,
    display_status: display,
    checklist,
    checklist_json: undefined,
    sections,
    sections_json: undefined,
    measurements: p.measurements_json ? JSON.parse(p.measurements_json) : {},
    measurements_json: undefined,
    measurement_defs: type.measurements,
    workers: fullWorkers,
    events,
    requires_ast: requiresAst,
    requires_charla: requiresCharla,
    charlas: ch.charlas,
    ast: ast ? { id: ast.id, topic: ast.topic, status: ast.status, work_date: ast.work_date, linked: Boolean(ast.linked) } : null,
    locations: locationHistory(ctx.db, 'permit', p.id),
    requirements,
    can_approve: requirements.every((r) => r.ok),
  };
}

// Mensaje explícito con todo lo que impide aprobar.
const blockersMessage = (p) => `No se puede aprobar el permiso ${p.code}:\n${p.requirements.filter((r) => !r.ok).map((r) => `• ${r.label}: ${r.details.join(' · ')}`).join('\n')}`;

function archivePermit(ctx, id, event) {
  const p = loadPermit(ctx, id);
  return tryArchive({ db: ctx.db, dataDir: ctx.dataDir, orgId: ctx.user.org_id, userId: ctx.user.id, entity: 'permit', entityId: id, event, siteId: p.site_id,
    label: `${permitCode(p.number)} ${p.type}`, html: () => permitDocHtml(ctx, id, { tiles: false }) });
}

// Quién revisa y autoriza: todo usuario con permiso de aprobar (supervisor, coordinador, prevencionista o el cargo
// que la empresa defina) que tenga acceso a la obra. Prevención (prevencionistas) siempre recibe y ve todo.
export function permitReviewers(db, orgId, siteId, { exceptId = null } = {}) {
  const rows = db.prepare(`SELECT u.id, u.email, u.full_name, u.role, u.phone, u.notify_email, u.notify_whatsapp,
      CASE WHEN jp.std_perms = 1 THEN NULL ELSE jp.perms_json END AS cargo_perms
    FROM users u LEFT JOIN job_profiles jp ON jp.id = u.cargo_id AND jp.org_id = u.org_id
    WHERE u.org_id = ? AND u.active = 1 AND u.role <> 'mandante'`).all(orgId);
  const access = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?');
  return rows.filter((u) => {
    if (u.id === exceptId) return false;
    if (u.role === 'prevencionista') return true;
    if (!cargoPermsOf(u.cargo_perms, u.role).includes('permits.approve')) return false;
    if (u.role === 'admin_org') return true;
    const sites = access.all(u.id).map((x) => x.site_id);
    return !sites.length || sites.includes(siteId);
  });
}

// Ejecutantes y su firma (al solicitar).
function readWorkers(ctx, raw) {
  const people = list(raw, 'Los ejecutantes', { max: 50, optional: false });
  if (people.length === 0) throw new HttpError(400, 'Agrega al menos un ejecutante con su firma.');
  const seen = new Set();
  return people.map((w) => {
    const workerId = uuid(w?.worker_id, 'El trabajador');
    if (seen.has(workerId)) throw new HttpError(400, 'Hay un ejecutante repetido.');
    seen.add(workerId);
    if (!ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ? AND active = 1').get(workerId, ctx.user.org_id)) throw new HttpError(400, 'Un ejecutante no existe o está inactivo.');
    if (!w.signature) throw new HttpError(400, 'Falta la firma de un ejecutante.');
    return { workerId, signature: checkSignature(w.signature) };
  });
}

// Un "No" en una verificación obligatoria impide solicitar (hay que corregir antes).
function rejectFailed(items, prefix = '') {
  const failed = items.find((c) => c.answer === 'no' && c.required !== false);
  if (failed) throw new HttpError(409, `No se puede solicitar: falta cumplir "${prefix}${failed.text}".`);
}

function requireAst(ctx, astId, siteId) {
  const a = ctx.db.prepare(`SELECT c.id, c.site_id, COALESCE(r.status, 'vigente') AS status FROM charlas c LEFT JOIN ast_records r ON r.charla_id = c.id
    WHERE c.id = ? AND c.org_id = ? AND c.kind = 'ast'`).get(astId, ctx.user.org_id);
  if (!a) throw new HttpError(400, 'La AST indicada no existe.');
  if (a.site_id !== siteId) throw new HttpError(400, 'La AST indicada es de otra obra.');
  if (['rechazada', 'cerrada'].includes(a.status)) throw new HttpError(409, `La AST indicada está ${AST_STATUS[a.status].toLowerCase()}: no sirve para este permiso.`);
  return a;
}

// Decisión: le llega a quien solicitó (campana y correo) y a prevención, que siempre tiene visión de todo,
// solo en la campana de la app: el correo va únicamente a quien hizo el registro.
function notifyDecision(ctx, p, status, note = '') {
  const users = ctx.db.prepare(`SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users
    WHERE org_id = ? AND active = 1 AND (id = ? OR role = 'prevencionista') AND id <> ?`).all(ctx.user.org_id, p.requested_by, ctx.user.id);
  const n = {
    topic: `permit_${status}`, refId: p.id, link: `#/permisos?p=${p.id}`,
    title: `Permiso ${p.code} ${status}`, body: `${ctx.user.full_name} ${status === 'aprobado' ? 'autorizó' : 'rechazó'} el permiso ${p.code}.${note ? ` Motivo: ${note}` : ''}`,
  };
  notifyUsers(ctx.db, ctx.user.org_id, users.filter((u) => u.id === p.requested_by), n);
  notifyUsers(ctx.db, ctx.user.org_id, users.filter((u) => u.id !== p.requested_by), { ...n, only: 'app' });
}

export default function register(router) {
  router.add('GET', '/api/permit-types', { ...M, perm: 'permits.read' }, (ctx) => ({ types: activePermitTypes(ctx.db, ctx.user.org_id), max_hours: MAX_HOURS, doc_rules: permitDocRules(ctx.db, ctx.user.org_id) }));

  // AST del día en una obra, para vincularla al solicitar el permiso.
  router.add('GET', '/api/permits/ast-options', { ...M, perm: 'permits.read' }, (ctx) => {
    const site = requireSite(ctx, uuid(ctx.query.site, 'La obra'));
    const date = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.date ?? '') ? ctx.query.date : ctx.today;
    const asts = astsOfDay(ctx.db, ctx.user.org_id, site.id, date).map((a) => ({ ...a, status_label: AST_STATUS[a.status], usable: AST_OK.includes(a.status) || a.status === 'pendiente_autorizacion',
      worker_ids: ctx.db.prepare('SELECT worker_id FROM charla_attendees WHERE charla_id = ?').all(a.id).map((r) => r.worker_id) }));
    const pre = permitPrereqs(ctx.db, ctx.user.org_id, { siteId: site.id, dateISO: date });
    const qType = ctx.query.type ? permitTypesFor(ctx.db, ctx.user.org_id)[ctx.query.type] : null;
    const chk = permitChecklistPrereqs(ctx.db, ctx.user.org_id, { siteId: site.id, dateISO: date, requesterId: ctx.user.id, templates: permitChecklistsFor(ctx.db, ctx.user.org_id, qType) });
    return { asts, charlas: pre.charlas, ast_worker_ids: pre.ast_worker_ids, charla_worker_ids: pre.charla_worker_ids, checklists: { ok: chk.ok, missing: chk.lines, done: chk.done } };
  });

  router.add('GET', '/api/permits', { ...M, perm: 'permits.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'p.site_id');
    const types = permitTypesFor(ctx.db, ctx.user.org_id);
    const where = ['p.org_id = ?'];
    const params = [ctx.user.org_id];
    if (ctx.query.site) { where.push('p.site_id = ?'); params.push(ctx.query.site); }
    if (ctx.query.type) { where.push('p.type = ?'); params.push(oneOf(ctx.query.type, Object.keys(types), 'El tipo')); }
    const rows = ctx.db.prepare(`SELECT p.id, p.number, p.type, p.area, p.description, p.starts_at, p.ends_at, p.status, p.site_id, p.ast_id, s.name AS site_name,
        r.full_name AS requested_by_name, a.full_name AS approved_by_name, (SELECT COUNT(*) FROM permit_workers pw WHERE pw.permit_id = p.id) AS workers
      FROM permits p JOIN sites s ON s.id = p.site_id JOIN users r ON r.id = p.requested_by LEFT JOIN users a ON a.id = p.approved_by
      WHERE ${where.join(' AND ')}${scope.sql} ORDER BY p.starts_at DESC LIMIT 300`).all(...params, ...scope.params)
      .map((p) => ({ ...p, code: permitCode(p.number), type_name: types[p.type]?.name ?? p.type, display_status: displayStatus(p, ctx.now()) }));
    const status = ctx.query.status;
    return { permits: status ? rows.filter((p) => p.display_status === status) : rows };
  });

  router.add('GET', '/api/permits/:id', { ...M, perm: 'permits.read' }, (ctx) => ({ ...permitDetail(ctx, ctx.params.id), archive: listArchive(ctx.db, ctx.user.org_id, { entityId: ctx.params.id }) }));

  router.add('POST', '/api/permits', { ...M, perm: 'permits.request' }, (ctx) => {
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = findExisting(ctx.db, 'permits', id, ctx.user.org_id);
    if (existing) return { id, code: permitCode(existing.number), duplicate: true };

    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const types = activePermitTypes(ctx.db, ctx.user.org_id);
    const typeKey = oneOf(b.type, Object.keys(types), 'El tipo de permiso');
    const type = types[typeKey];
    const startsAt = instant(b.starts_at, 'La hora de inicio');
    const endsAt = instant(b.ends_at, 'La hora de término');
    const hours = (new Date(endsAt) - new Date(startsAt)) / 3600000;
    if (hours <= 0) throw new HttpError(400, 'La hora de término debe ser posterior al inicio.');
    if (hours > MAX_HOURS) throw new HttpError(400, `Un permiso dura como máximo ${MAX_HOURS} horas (un turno).`);
    if (new Date(endsAt) < ctx.now()) throw new HttpError(400, 'El permiso ya habría terminado.');

    // Verificaciones previas (obligatorias: todas respondidas y ninguna en "No").
    const checklist = fillItems(type.checklist, b.checklist ?? {}, { strict: true, fail });
    rejectFailed(checklist);
    // Checklists adicionales: se pueden llenar ahora o después (antes de aprobar).
    const sections = [];
    for (const sec of type.sections) {
      const answers = b.sections?.[sec.id];
      if (!answers || !Object.keys(answers).length) continue;
      const items = fillItems(sec.items, answers, { strict: false, fail });
      rejectFailed(sec.required ? items : [], `${sec.name} · `);
      sections.push({ id: sec.id, name: sec.name, items: items.map(({ id: iid, text: t, answer, choice, note }) => ({ id: iid, text: t, answer, choice, note })), filled_at: ctx.now().toISOString(), filled_by_name: ctx.user.full_name });
    }
    const measurements = {};
    for (const def of type.measurements) {
      const v = b.measurements?.[def.id];
      if (!measurementOk(def, v)) throw new HttpError(409, `${def.label} fuera de rango o sin medir. No se puede trabajar en esas condiciones.`);
      measurements[def.id] = v === undefined || v === null || v === '' ? null : Number(v);
    }
    const workers = readWorkers(ctx, b.workers);
    const astId = b.ast_id ? requireAst(ctx, uuid(b.ast_id, 'La AST'), site.id).id : null;

    const gps = readGps(b, ctx.now());
    // Sin AST del trabajo y charla de 5 minutos del día (firmadas por los ejecutantes) no se puede solicitar.
    const pre = permitPrereqs(ctx.db, ctx.user.org_id, { siteId: site.id, dateISO: localDay(startsAt), workerIds: workers.map((w) => w.workerId), astId, requiresAst: type.requiresAst !== false, requiresCharla: type.requiresCharla !== false });
    if (!pre.ok) throw new HttpError(409, `No se puede solicitar el permiso. Antes deben estar la AST y la charla de 5 minutos del día, firmadas por los ejecutantes:\n${pre.lines.map((l) => `• ${l}`).join('\n')}\nRegístralas en Charlas y AST.`);
    // Checklists del día exigidos por la empresa (herramientas, EPP, camión…).
    const chk = permitChecklistPrereqs(ctx.db, ctx.user.org_id, { siteId: site.id, dateISO: localDay(startsAt), requesterId: ctx.user.id, workerIds: workers.map((w) => w.workerId), templates: permitChecklistsFor(ctx.db, ctx.user.org_id, type) });
    if (!chk.ok) throw new HttpError(409, `No se puede solicitar el permiso. Antes deben estar hechos los checklists:\n${chk.lines.map((l) => `• ${l}`).join('\n')}\nHazlos en Checklist en terreno.`);
    const created = tx(ctx.db, () => {
      const number = ctx.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM permits WHERE org_id = ?').get(ctx.user.org_id).n;
      ctx.db.prepare(`INSERT INTO permits (id, org_id, number, site_id, type, area, description, starts_at, ends_at, status, checklist_json, measurements_json,
                      requested_by, lat, lon, gps_accuracy, gps_at, ast_id, sections_json) VALUES (?,?,?,?,?,?,?,?,?,'solicitado',?,?,?,?,?,?,?,?,?)`)
        .run(id, ctx.user.org_id, number, site.id, typeKey, str(b.area, 'El área', { max: 200, optional: true }), str(b.description, 'La descripción del trabajo', { max: 2000 }),
          startsAt, endsAt, JSON.stringify(checklist), JSON.stringify(measurements), ctx.user.id, gps.lat, gps.lon, gps.accuracy, gps.at, astId, sections.length ? JSON.stringify(sections) : null);
      const now = ctx.now().toISOString();
      for (const w of workers) ctx.db.prepare('INSERT INTO permit_workers (permit_id, worker_id, signature_png, signed_at) VALUES (?,?,?,?)').run(id, w.workerId, w.signature, now);
      addEvent(ctx, id, null, 'solicitado', 'Permiso solicitado');
      return { id, number, code: permitCode(number) };
    });
    // Le llega a quien revisa y autoriza (y siempre a prevención), con la AST y la charla del equipo: solo en la
    // campana de la app. El correo de respaldo va únicamente a quien solicitó el permiso.
    const ast = pre.asts[0];
    const charla = pre.charlas[0];
    const reviewers = permitReviewers(ctx.db, ctx.user.org_id, site.id, { exceptId: ctx.user.id });
    notifyAuthor(ctx.db, ctx.user.org_id, ctx.user.id, {
      topic: 'permit_copy', refId: id, link: `#/permisos?p=${id}`,
      title: `Respaldo de tu registro: permiso ${created.code} solicitado · ${type.name}`,
      body: `Solicitaste ${type.name} en ${site.name}${b.area ? ` (${String(b.area).slice(0, 80)})` : ''} para ${workers.length} ejecutante(s).${ast ? ` AST: ${ast.topic}.` : ''}${charla ? ` Charla 5 min: ${charla.topic}.` : ''} Quedó en revisión: el trabajo no parte hasta que lo autoricen.`,
    });
    notifyUsers(ctx.db, ctx.user.org_id, reviewers, {
      topic: 'permit_request', refId: id, link: `#/permisos?p=${id}`, only: 'app',
      title: `Permiso ${created.code} por revisar: ${type.name}`,
      body: `${ctx.user.full_name} solicitó ${type.name} en ${site.name}${b.area ? ` (${String(b.area).slice(0, 80)})` : ''} para ${workers.length} ejecutante(s).${ast ? ` AST: ${ast.topic}${ast.status === 'pendiente_autorizacion' ? ' (por autorizar)' : ''}.` : ''}${charla ? ` Charla 5 min: ${charla.topic}.` : ''} Revisa y autoriza.`,
    });
    return new Reply(201, { ...created, notified: reviewers.length });
  });

  // Llenar (o corregir) un checklist adicional mientras el permiso está por aprobar.
  router.add('PUT', '/api/permits/:id/sections/:sid', { ...M, perm: 'permits.request' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (p.status !== 'solicitado') throw new HttpError(409, 'Los checklists se llenan mientras el permiso está por aprobar.');
    if (p.requested_by !== ctx.user.id && !can(ctx.user, 'permits.approve')) throw new HttpError(403, 'Lo llena quien solicitó el permiso o prevención.');
    const type = permitTypesFor(ctx.db, ctx.user.org_id)[p.type];
    const sec = type?.sections.find((s) => s.id === ctx.params.sid);
    if (!sec) throw new HttpError(404, 'El checklist no existe en este tipo de permiso.');
    const items = fillItems(sec.items, ctx.body.answers ?? {}, { strict: sec.required, fail });
    const stored = (p.sections_json ? JSON.parse(p.sections_json) : []).filter((s) => s.id !== sec.id);
    stored.push({ id: sec.id, name: sec.name, items: items.map(({ id: iid, text: t, answer, choice, note }) => ({ id: iid, text: t, answer, choice, note })), filled_at: ctx.now().toISOString(), filled_by_name: ctx.user.full_name });
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE permits SET sections_json = ? WHERE id = ?').run(JSON.stringify(stored), p.id);
      addEvent(ctx, p.id, p.status, 'checklist', `Checklist "${sec.name}" llenado`);
    });
    const issues = itemIssues(sec.required ? items : items.map((i) => ({ ...i, required: false })));
    return { ok: true, blockers: issues.blockers, warnings: issues.warnings };
  });

  // Vincular la AST del trabajo (mientras está por aprobar).
  router.add('POST', '/api/permits/:id/ast', { ...M, perm: 'permits.request' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (p.status !== 'solicitado') throw new HttpError(409, 'La AST se vincula mientras el permiso está por aprobar.');
    const astId = ctx.body.ast_id ? requireAst(ctx, uuid(ctx.body.ast_id, 'La AST'), p.site_id).id : null;
    ctx.db.prepare('UPDATE permits SET ast_id = ? WHERE id = ?').run(astId, p.id);
    return { ok: true, ast_id: astId };
  });

  router.add('POST', '/api/permits/:id/approve', { ...M, perm: 'permits.approve' }, (ctx) => {
    const p = permitDetail(ctx, ctx.params.id);
    if (p.status !== 'solicitado') throw new HttpError(409, 'Solo se aprueba un permiso solicitado.');
    if (p.ends_at < ctx.now().toISOString()) throw new HttpError(409, 'El horario del permiso ya terminó; solicita uno nuevo.');
    if (!p.can_approve) throw new HttpError(409, blockersMessage(p));
    if (p.requested_by === ctx.user.id && !['prevencionista', 'admin_org'].includes(ctx.user.role)) throw new HttpError(403, 'No puedes autorizar un permiso que tú mismo solicitaste: lo revisa otro supervisor, coordinador o prevención.');
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE permits SET status = 'aprobado', approved_by = ?, approved_at = ?, ast_id = COALESCE(ast_id, ?) WHERE id = ?").run(ctx.user.id, ctx.now().toISOString(), p.requires_ast ? p.ast?.id ?? null : null, p.id);
      addEvent(ctx, p.id, 'solicitado', 'aprobado', str(ctx.body.note, 'La nota', { max: 1000, optional: true }));
    });
    const archived = archivePermit(ctx, p.id, 'aprobado');
    notifyDecision(ctx, p, 'aprobado');
    return { id: p.id, status: 'aprobado', archived: Boolean(archived) };
  });

  router.add('POST', '/api/permits/:id/reject', { ...M, perm: 'permits.approve' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (p.status !== 'solicitado') throw new HttpError(409, 'Solo se rechaza un permiso solicitado.');
    const note = str(ctx.body.note, 'El motivo', { max: 1000 });
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE permits SET status = 'rechazado', note = ? WHERE id = ?").run(note, p.id);
      addEvent(ctx, p.id, 'solicitado', 'rechazado', note);
    });
    notifyDecision(ctx, { ...p, code: permitCode(p.number) }, 'rechazado', note);
    return { id: p.id, status: 'rechazado' };
  });

  // Cierre: el trabajo terminó y el área quedó en condiciones. Lo hace quien lo solicitó o prevención.
  router.add('POST', '/api/permits/:id/close', { ...M, perm: 'permits.request' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (p.status !== 'aprobado') throw new HttpError(409, 'Solo se cierra un permiso aprobado.');
    if (p.requested_by !== ctx.user.id && !can(ctx.user, 'permits.approve')) throw new HttpError(403, 'Lo cierra quien lo solicitó o prevención.');
    const note = str(ctx.body.note, 'La observación de cierre', { max: 1000, optional: true });
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE permits SET status = 'cerrado', closed_by = ?, closed_at = ?, note = COALESCE(?, note) WHERE id = ?").run(ctx.user.id, ctx.now().toISOString(), note, p.id);
      addEvent(ctx, p.id, 'aprobado', 'cerrado', note ?? 'Trabajo terminado y área entregada');
    });
    const archived = archivePermit(ctx, p.id, 'cerrado');
    return { id: p.id, status: 'cerrado', archived: Boolean(archived) };
  });

  // Cambio de sector: el equipo se traslada a otro lugar; queda registrado con GPS y se avisa a prevención y supervisión.
  router.add('POST', '/api/permits/:id/location', { ...M, perm: 'permits.request' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (!['solicitado', 'aprobado'].includes(p.status)) throw new HttpError(409, 'El cambio de sector se informa en un permiso activo.');
    const sector = str(ctx.body.sector, 'El nuevo sector', { max: 200 });
    const note = str(ctx.body.note, 'La observación', { max: 500, optional: true });
    const gps = readGps(ctx.body, ctx.now());
    let changeId;
    tx(ctx.db, () => {
      changeId = ctx.db.prepare('INSERT INTO location_changes (org_id, entity, entity_id, sector, note, lat, lon, gps_accuracy, gps_at, by_user) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(ctx.user.org_id, 'permit', p.id, sector, note, gps.lat, gps.lon, gps.accuracy, gps.at, ctx.user.id).lastInsertRowid;
      addEvent(ctx, p.id, p.status, 'cambio_sector', `Nuevo sector: ${sector}${note ? ` · ${note}` : ''}`);
    });
    const code = permitCode(p.number);
    notifyAuthor(ctx.db, ctx.user.org_id, ctx.user.id, {
      topic: 'permit_location_copy', refId: p.id, refKey: String(changeId), link: `#/permisos?p=${p.id}`,
      title: `Respaldo de tu registro: cambio de sector · permiso ${code}`, body: `${p.site_name} · informaste el nuevo sector: ${sector}.${gps.lat !== null ? ' Con GPS.' : ''}`,
    });
    notifyUsers(ctx.db, ctx.user.org_id, fieldRecipients(ctx.db, ctx.user.org_id, p.site_id, { exceptId: ctx.user.id }), {
      topic: 'permit_location', refId: p.id, refKey: String(changeId), link: `#/permisos?p=${p.id}`, critical: true, only: 'app',
      title: `Cambio de sector: permiso ${code}`, body: `${p.site_name} · nuevo sector: ${sector}. Informó ${ctx.user.full_name}.${gps.lat !== null ? ' Con GPS.' : ''}`,
    });
    return new Reply(201, { ok: true, locations: locationHistory(ctx.db, 'permit', p.id) });
  });

  router.add('POST', '/api/permits/:id/cancel', { ...M, perm: 'permits.request' }, (ctx) => {
    const p = loadPermit(ctx, ctx.params.id);
    if (!['solicitado', 'aprobado'].includes(p.status)) throw new HttpError(409, 'Este permiso ya no se puede anular.');
    if (p.requested_by !== ctx.user.id && !can(ctx.user, 'permits.approve')) throw new HttpError(403, 'Lo anula quien lo solicitó o prevención.');
    const note = str(ctx.body.note, 'El motivo', { max: 1000 });
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE permits SET status = 'anulado', note = ? WHERE id = ?").run(note, p.id);
      addEvent(ctx, p.id, p.status, 'anulado', note);
    });
    return { id: p.id, status: 'anulado' };
  });
}
