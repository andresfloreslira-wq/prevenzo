// Repositorio de documentos terminados (AST, charlas y permisos): al completarse, autorizarse o cerrarse
// se guarda una copia inmutable de su informe (HTML autocontenido: firmas y logos van incrustados) como
// archivo normal (tabla files). El ciclo de server/lib/archive.js la copia al repositorio S3/R2 configurado
// y verifica su huella; la huella SHA-256 queda además registrada aquí para auditar la copia.
import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import { storeUpload } from './uploads.js';

export const ARCHIVE_ENTITIES = { ast: 'AST/ART', charla: 'Charla de 5 minutos', permit: 'Permiso de trabajo' };
export const ARCHIVE_EVENTS = { emitida: 'Emitida', autorizada: 'Autorizada', cerrada: 'Cerrada', registrada: 'Registrada', aprobado: 'Aprobado', cerrado: 'Cerrado' };

const safeName = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 70) || 'documento';

/**
 * Archiva una copia del documento. Idempotente por (entity, entity_id, event): si ya existe, no hace nada.
 * @param {{ db, dataDir, orgId, userId, entity: 'ast'|'charla'|'permit', entityId, event, label, siteId?, html: string|() => string }} p
 * @returns {{ id, file_id, sha256, duplicate?: boolean }}
 */
export function archiveDocument({ db, dataDir, orgId, userId, entity, entityId, event, label, siteId = null, html }) {
  const existing = db.prepare('SELECT id, file_id, sha256 FROM doc_archive WHERE entity = ? AND entity_id = ? AND event = ?').get(entity, entityId, event);
  if (existing) return { ...existing, duplicate: true };
  const body = typeof html === 'function' ? html() : html;
  const buf = Buffer.from(body, 'utf8');
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const filename = `${safeName(`${ARCHIVE_ENTITIES[entity] ?? entity} ${label}`)}-${event}.html`;
  const fileId = storeUpload(db, dataDir, { orgId, userId }, { mime: 'text/html', ext: 'html', buf }, filename);
  const id = randomUUID();
  db.prepare('INSERT INTO doc_archive (id, org_id, entity, entity_id, site_id, event, label, file_id, sha256, size, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, orgId, entity, entityId, siteId, event, String(label).slice(0, 200), fileId, sha256, buf.length, userId ?? null);
  return { id, file_id: fileId, sha256 };
}

// Versión que nunca hace fallar la acción del usuario (si no se pudo archivar, queda en el registro del servidor).
export function tryArchive(p) {
  try { return archiveDocument(p); } catch (err) { console.error('No se pudo archivar el documento:', err); return null; }
}

export function listArchive(db, orgId, { entities, siteId = null, month = null, entityId = null, limit = 300 } = {}) {
  const where = ['d.org_id = ?'];
  const params = [orgId];
  if (entities?.length) { where.push(`d.entity IN (${entities.map(() => '?').join(',')})`); params.push(...entities); }
  if (siteId) { where.push('d.site_id = ?'); params.push(siteId); }
  if (entityId) { where.push('d.entity_id = ?'); params.push(entityId); }
  if (month) { where.push("substr(date(d.created_at, 'localtime'), 1, 7) = ?"); params.push(month); }
  return db.prepare(`SELECT d.id, d.entity, d.entity_id, d.site_id, s.name AS site_name, d.event, d.label, d.file_id, d.sha256, d.size, d.created_at,
      u.full_name AS created_by_name, f.remote_at, f.remote_sha, f.local_freed_at, f.filename
    FROM doc_archive d JOIN files f ON f.id = d.file_id LEFT JOIN sites s ON s.id = d.site_id LEFT JOIN users u ON u.id = d.created_by
    WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC LIMIT ?`).all(...params, limit)
    .map((r) => ({ ...r, entity_label: ARCHIVE_ENTITIES[r.entity] ?? r.entity, event_label: ARCHIVE_EVENTS[r.event] ?? r.event, in_repository: Boolean(r.remote_at), verified: Boolean(r.remote_at) && (!r.remote_sha || r.remote_sha === r.sha256) }));
}
