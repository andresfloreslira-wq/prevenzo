import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { isoDate, list, oneOf, str, uuid } from '../lib/validate.js';
import { SEVERITIES, STATUSES, can, checkTransition } from '../lib/rules.js';
import { IMAGE_TYPES, prepareUploads } from '../lib/uploads.js';
import { decorateFinding, findExisting, findingCode, requireOrgUser, requireSite, scopeClause } from '../lib/queries.js';
import { attachPhoto, insertFinding } from '../lib/findings.js';
import { readGps } from '../lib/gps-block.js';

const BASE_SELECT = `SELECT f.id, f.number, f.description, f.area, f.severity, f.status, f.due_on, f.created_at, f.closed_at,
  f.site_id, s.name AS site_name, f.assignee_id, a.full_name AS assignee_name, r.full_name AS reported_by_name,
  (SELECT COUNT(*) FROM finding_media m WHERE m.finding_id = f.id) AS media_count
  FROM findings f JOIN sites s ON s.id = f.site_id
  LEFT JOIN users a ON a.id = f.assignee_id LEFT JOIN users r ON r.id = f.reported_by`;

function loadFinding(ctx, id) {
  const row = ctx.db.prepare('SELECT * FROM findings WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!row) throw new HttpError(404, 'El hallazgo no existe.');
  return row;
}

export default function register(router) {
  router.add('GET', '/api/findings', { perm: 'findings.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'f.site_id');
    const where = ['f.org_id = ?'];
    const params = [ctx.user.org_id];
    const { status, severity, site, q, assignee } = ctx.query;

    if (status === 'vencido') { where.push("f.status <> 'cerrado' AND f.due_on < ?"); params.push(ctx.today); }
    else if (status) { where.push('f.status = ?'); params.push(oneOf(status, STATUSES, 'El estado')); }
    if (severity) { where.push('f.severity = ?'); params.push(oneOf(severity, SEVERITIES, 'La criticidad')); }
    if (site) { where.push('f.site_id = ?'); params.push(site); }
    if (assignee) { where.push('f.assignee_id = ?'); params.push(assignee); }
    if (q) { where.push('(f.description LIKE ? OR f.area LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }

    const rows = ctx.db
      .prepare(`${BASE_SELECT} WHERE ${where.join(' AND ')}${scope.sql} ORDER BY (f.status = 'cerrado'), f.due_on, f.number DESC LIMIT 500`)
      .all(...params, ...scope.params)
      .map((r) => decorateFinding(r, ctx.today))
      .sort((a, b) => (a.status === 'cerrado') - (b.status === 'cerrado') || a.due_on.localeCompare(b.due_on));
    return { findings: rows };
  });

  router.add('GET', '/api/findings/:id', { perm: 'findings.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'f.site_id');
    const row = ctx.db.prepare(`${BASE_SELECT} WHERE f.id = ? AND f.org_id = ?${scope.sql}`).get(ctx.params.id, ctx.user.org_id, ...scope.params);
    if (!row) throw new HttpError(404, 'El hallazgo no existe.');
    const extra = ctx.db
      .prepare('SELECT f.origin, f.lat, f.lon, f.gps_accuracy, f.gps_at, f.inspection_id, v.full_name AS verified_by_name FROM findings f LEFT JOIN users v ON v.id = f.verified_by WHERE f.id = ?')
      .get(row.id);
    const media = ctx.db
      .prepare(`SELECT m.id, m.kind, m.file_id, m.created_at, m.lat, m.lon, m.taken_at, u.full_name AS taken_by_name
                FROM finding_media m JOIN files fl ON fl.id = m.file_id LEFT JOIN users u ON u.id = fl.created_by
                WHERE m.finding_id = ? ORDER BY m.created_at`)
      .all(row.id)
      .map((m) => ({ ...m, url: `/api/files/${m.file_id}` }));
    const events = ctx.db
      .prepare('SELECT e.id, e.from_status, e.to_status, e.note, e.at, u.full_name AS actor_name FROM finding_events e JOIN users u ON u.id = e.actor_id WHERE e.finding_id = ? ORDER BY e.id')
      .all(row.id);
    return { ...decorateFinding(row, ctx.today), ...extra, media, events };
  });

  router.add('POST', '/api/findings', { perm: 'findings.create' }, (ctx) => {
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = findExisting(ctx.db, 'findings', id, ctx.user.org_id);
    if (existing) return { id, number: existing.number, code: findingCode(existing.number), due_on: existing.due_on, duplicate: true };

    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const description = str(b.description, 'La descripción', { max: 2000 });
    const area = str(b.area, 'El área', { max: 200, optional: true });
    const severity = oneOf(b.severity, SEVERITIES, 'La criticidad');
    const assigneeId = b.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(b.assignee_id, 'El responsable'), 'El responsable').id : null;
    const gps = readGps(b, ctx.now());
    const photos = prepareUploads(b.photos, IMAGE_TYPES, 'La foto', ctx.now());

    const created = tx(ctx.db, () => insertFinding(ctx, { id, siteId: site.id, description, area, severity, assigneeId, lat: gps.lat, lon: gps.lon, gpsAccuracy: gps.accuracy, gpsAt: gps.at, origin: b.origin === 'near_miss' ? 'near_miss' : 'inspeccion' }, photos));
    return new Reply(201, created);
  });

  router.add('POST', '/api/findings/:id/transition', { perm: 'findings.advance' }, (ctx) => {
    const row = loadFinding(ctx, ctx.params.id);
    const to = oneOf(ctx.body.to, STATUSES, 'El estado');
    const note = str(ctx.body.note, 'La nota', { max: 1000, optional: true });
    const photos = prepareUploads(ctx.body.photos, IMAGE_TYPES, 'La foto', ctx.now());
    const stored = ctx.db.prepare("SELECT COUNT(*) AS n FROM finding_media WHERE finding_id = ? AND kind = 'cierre'").get(row.id).n;

    const verdict = checkTransition({
      from: row.status, to, role: ctx.user, isAssignee: row.assignee_id === ctx.user.id,
      hasEvidence: stored + photos.length > 0, note,
    });
    if (!verdict.ok) throw new HttpError(409, verdict.reason);

    tx(ctx.db, () => {
      for (const photo of photos) attachPhoto(ctx, row.id, photo, 'cierre');
      const closing = to === 'cerrado';
      ctx.db
        .prepare('UPDATE findings SET status = ?, closed_at = ?, verified_by = ? WHERE id = ?')
        .run(to, closing ? ctx.now().toISOString() : null, closing ? ctx.user.id : null, row.id);
      ctx.db
        .prepare('INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note) VALUES (?,?,?,?,?)')
        .run(row.id, ctx.user.id, row.status, to, note);
    });
    return { id: row.id, status: to };
  });

  router.add('POST', '/api/findings/:id/photos', { perm: 'findings.advance' }, (ctx) => {
    const row = loadFinding(ctx, ctx.params.id);
    if (row.status === 'cerrado') throw new HttpError(409, 'El hallazgo ya está cerrado; reábrelo para agregar fotos.');
    if (!can(ctx.user, 'findings.verify') && row.assignee_id !== ctx.user.id && row.reported_by !== ctx.user.id) {
      throw new HttpError(403, 'Solo el responsable, quien lo reportó o el prevencionista puede agregar fotos.');
    }
    const kind = oneOf(ctx.body.kind ?? 'hallazgo', ['hallazgo', 'cierre'], 'El tipo de foto');
    if (kind === 'cierre' && !can(ctx.user, 'findings.verify') && row.assignee_id !== ctx.user.id) {
      throw new HttpError(403, 'La evidencia de cierre la sube el responsable o el prevencionista.');
    }
    const photos = prepareUploads(list(ctx.body.photos, 'Las fotos', { optional: false, max: 10 }), IMAGE_TYPES, 'La foto', ctx.now());
    if (photos.length === 0) throw new HttpError(400, 'Falta al menos una foto.');
    tx(ctx.db, () => {
      for (const photo of photos) attachPhoto(ctx, row.id, photo, kind, { lat: row.lat, lon: row.lon });
    });
    return new Reply(201, { added: photos.length });
  });

  router.add('POST', '/api/findings/:id/reassign', { perm: 'findings.verify' }, (ctx) => {
    const row = loadFinding(ctx, ctx.params.id);
    if (row.status === 'cerrado') throw new HttpError(409, 'El hallazgo ya está cerrado.');
    const note = str(ctx.body.note, 'El motivo', { max: 1000 });
    const assigneeId = ctx.body.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(ctx.body.assignee_id, 'El responsable'), 'El responsable').id : row.assignee_id;
    const dueOn = isoDate(ctx.body.due_on, 'El plazo', { optional: true }) ?? row.due_on;
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE findings SET assignee_id = ?, due_on = ? WHERE id = ?').run(assigneeId, dueOn, row.id);
      ctx.db
        .prepare('INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note) VALUES (?,?,?,?,?)')
        .run(row.id, ctx.user.id, row.status, row.status, `Reasignado o cambio de plazo: ${note}`);
    });
    return { id: row.id, assignee_id: assigneeId, due_on: dueOn };
  });
}
