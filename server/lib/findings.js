import { randomUUID } from 'node:crypto';
import { dueOn } from './rules.js';
import { findingCode, getPolicies } from './queries.js';
import { storeUpload } from './uploads.js';

// Inserta un hallazgo con sus fotos y su primer evento. Debe llamarse dentro de una transacción.
export function insertFinding(ctx, data, photos = []) {
  const { db, dataDir, user, today } = ctx;
  const { id, siteId, inspectionId = null, accidentId = null, iperId = null, origin = 'inspeccion', description, area = null, severity, assigneeId = null, lat = null, lon = null, gpsAccuracy = null, gpsAt = null } = data;
  const number = db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM findings WHERE org_id = ?').get(user.org_id).n;
  const due = dueOn(severity, getPolicies(db, user.org_id), today);

  db.prepare(`INSERT INTO findings (id, org_id, number, site_id, inspection_id, accident_id, iper_id, origin, description, area, severity, status,
                                    reported_by, assignee_id, due_on, lat, lon, gps_accuracy, gps_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,'abierto',?,?,?,?,?,?,?)`)
    .run(id, user.org_id, number, siteId, inspectionId, accidentId, iperId, origin, description, area, severity, user.id, assigneeId, due, lat, lon,
      lat === null ? null : gpsAccuracy, lat === null ? null : gpsAt);

  for (const photo of photos) attachPhoto(ctx, id, photo, 'hallazgo', { lat, lon });
  db.prepare("INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note) VALUES (?,?,NULL,'abierto','Hallazgo creado')").run(id, user.id);
  return { id, number, code: findingCode(number), due_on: due };
}

// Guarda una foto del hallazgo con su ubicación y hora de toma. Quién la tomó queda en files.created_by.
// Si la foto no trae GPS propio, hereda la ubicación del hallazgo.
export function attachPhoto(ctx, findingId, photo, kind, fallback = {}) {
  const { db, dataDir, user } = ctx;
  const fileId = storeUpload(db, dataDir, { orgId: user.org_id, userId: user.id }, photo, kind);
  const meta = photo.meta ?? {};
  const hasOwn = meta.lat !== null && meta.lat !== undefined;
  db.prepare('INSERT INTO finding_media (id, finding_id, file_id, kind, lat, lon, taken_at) VALUES (?,?,?,?,?,?,?)')
    .run(randomUUID(), findingId, fileId, kind, hasOwn ? meta.lat : (fallback.lat ?? null), hasOwn ? meta.lon : (fallback.lon ?? null), meta.taken_at ?? ctx.now().toISOString());
  return fileId;
}
