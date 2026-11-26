import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { isoDate, list, oneOf, str, uuid } from '../lib/validate.js';
import { SEVERITIES, can } from '../lib/rules.js';
import { IMAGE_TYPES, prepareUploads } from '../lib/uploads.js';
import { canDoTemplate, findExisting, requireOrgUser, requireSite, scopeClause, templateCargos } from '../lib/queries.js';
import { insertFinding } from '../lib/findings.js';
import { readGps } from '../lib/gps-block.js';
import { checkExtra, cleanTemplateFields } from '../lib/form-fields.js';

const RESULTS = ['cumple', 'no_cumple', 'na'];

function loadTemplate(ctx, id) {
  const t = ctx.db.prepare('SELECT * FROM templates WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!t) throw new HttpError(400, 'La plantilla no existe.');
  if (!canDoTemplate(ctx.user, templateCargos(t.cargos))) throw new HttpError(403, `Tu cargo no está asignado al checklist «${t.name}».`);
  return { ...t, items: JSON.parse(t.items_json), fields: JSON.parse(t.fields_json || '[]') };
}

// Valida las respuestas y las deja listas para guardar (fotos ya decodificadas).
function checkAnswers(ctx, template, raw) {
  const answers = list(raw, 'Las respuestas', { max: 200 });
  const byId = new Map(template.items.map((i) => [i.id, i]));
  if (answers.length !== template.items.length) throw new HttpError(400, 'Responde todas las preguntas del checklist.');
  const seen = new Set();
  return answers.map((a) => {
    const item = byId.get(a?.item_id);
    if (!item || seen.has(item.id)) throw new HttpError(400, 'Una respuesta no corresponde al checklist.');
    seen.add(item.id);
    const result = oneOf(a.result, RESULTS, 'El resultado');
    return {
      item, result,
      note: str(a.note, 'La observación', { max: 1000, optional: true }),
      severity: oneOf(a.severity, SEVERITIES, 'La criticidad', { optional: true }) ?? item.severity,
      assigneeId: a.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(a.assignee_id, 'El responsable'), 'El responsable').id : null,
      area: str(a.area, 'El área', { max: 200, optional: true }),
      photos: prepareUploads(a.photos, IMAGE_TYPES, 'La foto', ctx.now()),
    };
  });
}

// Guarda las respuestas y crea un hallazgo por cada "no cumple". Debe correr dentro de una transacción.
// position (readGps): ubicación donde se realizó la inspección; queda en ella y la heredan sus hallazgos.
function applyAnswers(ctx, inspection, checked, position = readGps(null), extra = {}) {
  const stored = checked.map((a) => {
    let findingId = null;
    if (a.result === 'no_cumple') {
      findingId = randomUUID();
      const description = a.note ? `${a.item.text}: ${a.note}` : a.item.text;
      insertFinding(ctx, { id: findingId, siteId: inspection.site_id, inspectionId: inspection.id, description, area: a.area, severity: a.severity, assigneeId: a.assigneeId, lat: position.lat, lon: position.lon, gpsAccuracy: position.accuracy, gpsAt: position.at }, a.photos);
    }
    return { item_id: a.item.id, result: a.result, note: a.note, finding_id: findingId };
  });
  ctx.db.prepare("UPDATE inspections SET status = 'realizada', performed_at = ?, answers_json = ?, extra_json = ?, lat = ?, lon = ?, gps_accuracy = ?, gps_at = ? WHERE id = ?")
    .run(ctx.now().toISOString(), JSON.stringify(stored), Object.keys(extra).length ? JSON.stringify(extra) : null, position.lat, position.lon, position.accuracy, position.at, inspection.id);
  return stored;
}

export default function register(router) {
  router.add('GET', '/api/templates', { perm: 'inspections.read' }, (ctx) => {
    const templates = ctx.db.prepare('SELECT id, name, items_json, fields_json, cargos FROM templates WHERE org_id = ? AND COALESCE(archived, 0) = 0 ORDER BY name').all(ctx.user.org_id)
      .map((t) => { const cargos = templateCargos(t.cargos); return { id: t.id, name: t.name, items: JSON.parse(t.items_json), fields: JSON.parse(t.fields_json || '[]'), cargos, allowed: canDoTemplate(ctx.user, cargos) }; });
    return { templates };
  });

  router.add('POST', '/api/templates', { perm: 'config.write' }, (ctx) => {
    const name = str(ctx.body.name, 'El nombre', { max: 120 });
    const rawItems = list(ctx.body.items, 'Las preguntas', { max: 100, optional: false });
    if (rawItems.length === 0) throw new HttpError(400, 'Agrega al menos una pregunta.');
    const items = rawItems.map((it, i) => ({
      id: `q${i + 1}`,
      text: str(it?.text, 'La pregunta', { max: 300 }),
      severity: oneOf(it?.severity ?? 'grave', SEVERITIES, 'La criticidad'),
    }));
    if (ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ?').get(ctx.user.org_id, name)) {
      throw new HttpError(409, 'Ya existe una plantilla con ese nombre.');
    }
    const id = randomUUID();
    const valid = new Set(ctx.db.prepare('SELECT id FROM job_profiles WHERE org_id = ?').all(ctx.user.org_id).map((r) => r.id));
    const cargos = Array.isArray(ctx.body.cargos) ? [...new Set(ctx.body.cargos.filter((c) => valid.has(c)))] : [];
    const fields = cleanTemplateFields(ctx.body.fields);
    ctx.db.prepare('INSERT INTO templates (id, org_id, name, items_json, cargos, fields_json) VALUES (?,?,?,?,?,?)').run(id, ctx.user.org_id, name, JSON.stringify(items), cargos.length ? JSON.stringify(cargos) : null, fields.length ? JSON.stringify(fields) : null);
    return new Reply(201, { id });
  });

  router.add('GET', '/api/inspections', { perm: 'inspections.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'i.site_id');
    const where = ['i.org_id = ?'];
    const params = [ctx.user.org_id];
    if (ctx.query.status) { where.push('i.status = ?'); params.push(oneOf(ctx.query.status, ['programada', 'realizada'], 'El estado')); }
    if (ctx.query.site) { where.push('i.site_id = ?'); params.push(ctx.query.site); }
    const rows = ctx.db
      .prepare(`SELECT i.id, i.status, i.scheduled_for, i.performed_at, i.site_id, i.template_id, s.name AS site_name, t.name AS template_name,
                       u.full_name AS inspector_name, i.answers_json, i.lat, i.lon
                FROM inspections i JOIN sites s ON s.id = i.site_id JOIN templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
                WHERE ${where.join(' AND ')}${scope.sql} ORDER BY COALESCE(i.performed_at, i.scheduled_for) DESC LIMIT 200`)
      .all(...params, ...scope.params);
    return {
      inspections: rows.map(({ answers_json: answers, ...r }) => ({
        ...r,
        overdue: r.status === 'programada' && r.scheduled_for < ctx.today,
        non_compliant: answers ? JSON.parse(answers).filter((a) => a.result === 'no_cumple').length : 0,
      })),
    };
  });

  router.add('GET', '/api/inspections/:id', { perm: 'inspections.read' }, (ctx) => {
    const row = ctx.db
      .prepare(`SELECT i.*, s.name AS site_name, t.name AS template_name, t.items_json, t.fields_json, u.full_name AS inspector_name
                FROM inspections i JOIN sites s ON s.id = i.site_id JOIN templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
                WHERE i.id = ? AND i.org_id = ?`)
      .get(ctx.params.id, ctx.user.org_id);
    if (!row) throw new HttpError(404, 'La inspección no existe.');
    const { items_json: items, answers_json: answers, fields_json: fields, extra_json: extra, ...rest } = row;
    return { ...rest, items: JSON.parse(items), fields: JSON.parse(fields || '[]'), answers: answers ? JSON.parse(answers) : null, extra: JSON.parse(extra || '{}') };
  });

  router.add('POST', '/api/inspections', { perm: 'inspections.write' }, (ctx) => {
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = findExisting(ctx.db, 'inspections', id, ctx.user.org_id);
    if (existing) return { id, status: existing.status, duplicate: true };

    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const template = loadTemplate(ctx, uuid(b.template_id, 'La plantilla'));
    const performing = Array.isArray(b.answers);
    const scheduledFor = isoDate(b.scheduled_for ?? (performing ? ctx.today : undefined), 'La fecha programada');
    const checked = performing ? checkAnswers(ctx, template, b.answers) : null;
    const extra = performing ? checkExtra(template.fields, b.extra) : {};
    const gps = readGps(performing ? b : null, ctx.now());

    const created = tx(ctx.db, () => {
      ctx.db.prepare("INSERT INTO inspections (id, org_id, site_id, template_id, inspector_id, status, scheduled_for) VALUES (?,?,?,?,?,'programada',?)")
        .run(id, ctx.user.org_id, site.id, template.id, ctx.user.id, scheduledFor);
      if (!checked) return { id, status: 'programada', findings: 0 };
      const stored = applyAnswers(ctx, { id, site_id: site.id }, checked, gps, extra);
      return { id, status: 'realizada', findings: stored.filter((a) => a.finding_id).length };
    });
    return new Reply(201, created);
  });

  router.add('POST', '/api/inspections/:id/complete', { perm: 'inspections.write' }, (ctx) => {
    const inspection = ctx.db.prepare('SELECT * FROM inspections WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!inspection) throw new HttpError(404, 'La inspección no existe.');
    if (inspection.status === 'realizada') throw new HttpError(409, 'La inspección ya fue realizada.');
    if (inspection.inspector_id !== ctx.user.id && !can(ctx.user, 'findings.verify')) {
      throw new HttpError(403, 'Solo el inspector asignado o el prevencionista puede completarla.');
    }
    const template = loadTemplate(ctx, inspection.template_id);
    const checked = checkAnswers(ctx, template, ctx.body.answers);
    const extra = checkExtra(template.fields, ctx.body.extra);
    const gps = readGps(ctx.body, ctx.now());
    const stored = tx(ctx.db, () => applyAnswers(ctx, inspection, checked, gps, extra));
    return { id: inspection.id, status: 'realizada', findings: stored.filter((a) => a.finding_id).length };
  });
}
