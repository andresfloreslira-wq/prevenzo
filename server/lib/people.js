import { docLight } from './rules.js';
import { formatRut } from './rut.js';

const SEVERITY_ORDER = { verde: 0, amarillo: 1, rojo: 2 };

export function requiredDocTypes(db, orgId) {
  return db.prepare('SELECT * FROM document_types WHERE org_id = ? AND required = 1 AND COALESCE(archived, 0) = 0 ORDER BY rowid').all(orgId)
    .map((t) => ({ ...t, job_titles: parseTitles(t.job_titles) }));
}

// Cargos para los que se pide un documento (texto del cargo en la ficha del trabajador). Vacío = todos.
export const normTitle = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
export function parseTitles(v) {
  try { const a = JSON.parse(v ?? '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim()) : []; } catch { return []; }
}
export const docApplies = (type, jobTitle) => !type.job_titles?.length || type.job_titles.some((t) => normTitle(t) === normTitle(jobTitle));

// Trabajadores con el semáforo de cada documento obligatorio.
export function listWorkers(db, orgId, { today, scope = { sql: '', params: [] }, siteId = null, q = null, onlyAlerts = false, includeInactive = false }) {
  const where = ['w.org_id = ?'];
  const params = [orgId];
  if (!includeInactive) where.push('w.active = 1');
  if (siteId) { where.push('w.site_id = ?'); params.push(siteId); }
  if (q) { where.push('(w.full_name LIKE ? OR w.rut LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }

  const workers = db
    .prepare(`SELECT w.id, w.rut, w.full_name, w.job_title, w.site_id, w.active, s.name AS site_name
              FROM workers w LEFT JOIN sites s ON s.id = w.site_id
              WHERE ${where.join(' AND ')}${scope.sql} ORDER BY w.full_name`)
    .all(...params, ...scope.params);

  const types = requiredDocTypes(db, orgId);
  const docs = db
    .prepare('SELECT id, worker_id, type_id, expires_on, file_id FROM worker_documents WHERE org_id = ? AND superseded = 0')
    .all(orgId);
  const byKey = new Map(docs.map((d) => [`${d.worker_id}|${d.type_id}`, d]));

  const result = workers.map((w) => {
    // Un documento que se pide solo a otros cargos queda como "na" (no se le pide a este trabajador).
    const items = types.map((t) => {
      const doc = byKey.get(`${w.id}|${t.id}`) ?? null;
      const applies = docApplies(t, w.job_title);
      return { type_id: t.id, name: t.name, doc_id: doc?.id ?? null, file_id: doc?.file_id ?? null, expires_on: doc?.expires_on ?? null, light: applies ? docLight(doc, t, today) : 'na', applies };
    });
    const worst = items.filter((d) => d.applies).reduce((m, d) => (SEVERITY_ORDER[d.light] > SEVERITY_ORDER[m] ? d.light : m), 'verde');
    return { ...w, rut_fmt: formatRut(w.rut), docs: items, worst };
  });
  return onlyAlerts ? result.filter((w) => w.worst !== 'verde') : result;
}
