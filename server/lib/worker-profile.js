// Perfil del trabajador (técnico): todo lo suyo en un solo lugar, y la trazabilidad de EPP de la empresa.
import { listWorkers } from './people.js';
import { workerDayStatus } from './ast.js';
import { ensureAlertSchema } from './alerts.js';
import { workerHealth } from './worker-health.js';
import { WORKER_SIZES, workerSizes } from './bodega.js';
export { BLOOD_TYPES, HEALTH_SYSTEMS, healthLine, workerHealth } from './worker-health.js';

export const EPP_MOTIVOS = ['Entrega inicial', 'Reposición por desgaste', 'Cambio por daño', 'Pérdida', 'Cambio de talla', 'Otro'];

const has = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));

export function workerProfile(db, orgId, workerId, { today, scope }) {
  const w = listWorkers(db, orgId, { today, scope, includeInactive: true }).find((x) => x.id === workerId);
  if (!w) return null;
  const raw = db.prepare('SELECT emergency_contacts, blood_type, allergies, health_system, isapre, medical_notes, emergency_center, sizes_json FROM workers WHERE id = ?').get(w.id);
  const site = w.site_id ? db.prepare('SELECT name, client_name FROM sites WHERE id = ?').get(w.site_id) : null;
  const documents = db.prepare(`SELECT d.id, t.id AS type_id, t.name AS type_name, t.required, t.expires, d.issued_on, d.expires_on, d.file_id, d.superseded, d.created_at, d.signed, d.note, u.full_name AS uploaded_by_name
      FROM worker_documents d JOIN document_types t ON t.id = d.type_id LEFT JOIN users u ON u.id = d.uploaded_by WHERE d.worker_id = ? AND d.org_id = ? ORDER BY d.superseded, t.name, d.created_at DESC`)
    .all(w.id, orgId).map((d) => ({
      ...d, required: Boolean(d.required), superseded: Boolean(d.superseded), signed: Boolean(d.signed), url: d.file_id ? `/api/files/${d.file_id}` : null,
      pdf_url: d.file_id ? `/api/worker-documents/${d.id}/pdf` : null,
      days_left: d.expires_on ? Math.round((Date.parse(`${d.expires_on}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000) : null,
      state: d.superseded ? 'reemplazado' : d.expires_on && d.expires_on < today ? 'vencido' : 'vigente',
    }));
  const epp = db.prepare(`SELECT e.id, i.name AS item_name, e.quantity, e.talla, e.motivo, e.delivered_on, e.created_at, u.full_name AS delivered_by_name,
      e.lat, e.lon, e.gps_accuracy, (e.signature_png IS NOT NULL AND length(e.signature_png) > 50) AS signed
      FROM epp_deliveries e JOIN epp_items i ON i.id = e.item_id LEFT JOIN users u ON u.id = e.delivered_by
      WHERE e.worker_id = ? AND e.org_id = ? ORDER BY e.delivered_on DESC, e.created_at DESC`).all(w.id, orgId)
    .map((e) => ({ ...e, signed: Boolean(e.signed) }));
  const eppByItem = Object.values(epp.reduce((acc, e) => {
    const k = e.item_name;
    acc[k] ??= { item_name: k, total: 0, deliveries: 0, last: e.delivered_on };
    acc[k].total += e.quantity; acc[k].deliveries += 1;
    if (e.delivered_on > acc[k].last) acc[k].last = e.delivered_on;
    return acc;
  }, {})).sort((a, b) => a.item_name.localeCompare(b.item_name));
  const charlas = db.prepare(`SELECT c.id, c.kind, c.topic, c.performed_at, a.signed_at, s.name AS site_name
      FROM charla_attendees a JOIN charlas c ON c.id = a.charla_id LEFT JOIN sites s ON s.id = c.site_id
      WHERE a.worker_id = ? AND c.org_id = ? ORDER BY c.performed_at DESC LIMIT 200`).all(w.id, orgId);
  const permits = db.prepare(`SELECT p.id, p.number, p.type, p.status, p.starts_at, p.ends_at, s.name AS site_name
      FROM permit_workers pw JOIN permits p ON p.id = pw.permit_id LEFT JOIN sites s ON s.id = p.site_id
      WHERE pw.worker_id = ? AND p.org_id = ? ORDER BY p.starts_at DESC LIMIT 100`).all(w.id, orgId)
    .map((p) => ({ ...p, code: `PT-${String(p.number).padStart(4, '0')}` }));
  const accidents = db.prepare(`SELECT id, number, kind, occurred_at, status, description FROM accidents WHERE worker_id = ? AND org_id = ? ORDER BY occurred_at DESC`).all(w.id, orgId)
    .map((a) => ({ ...a, description: String(a.description ?? '').slice(0, 160) }));
  const absences = has(db, 'absences')
    ? db.prepare('SELECT id, cause, start_date, end_date, days FROM absences WHERE worker_id = ? AND org_id = ? ORDER BY start_date DESC').all(w.id, orgId) : [];
  let alerts = [];
  try {
    ensureAlertSchema(db);
    alerts = db.prepare('SELECT id, type, severity, status, created_at FROM alerts WHERE worker_id = ? AND org_id = ? ORDER BY created_at DESC LIMIT 50').all(w.id, orgId);
  } catch { alerts = []; }
  const status = workerDayStatus(db, orgId, w.id, today);
  return {
    worker: { ...w, site_name: site?.name ?? null, client_name: site?.client_name ?? null, sizes: workerSizes(raw) },
    size_kinds: WORKER_SIZES,
    health: workerHealth(raw),
    today: status,
    documents, epp, epp_by_item: eppByItem, charlas, permits, accidents, absences, alerts,
    totals: {
      documents: documents.filter((d) => !d.superseded).length,
      epp: epp.length, epp_unsigned: epp.filter((e) => !e.signed).length,
      charlas: charlas.filter((c) => c.kind === 'charla5').length, ast: charlas.filter((c) => c.kind === 'ast').length,
      permits: permits.length, accidents: accidents.length, absence_days: absences.reduce((n, a) => n + (a.days ?? 0), 0), alerts: alerts.length,
    },
  };
}

// Trazabilidad de EPP de toda la empresa: búsqueda por técnico (nombre o RUT), elemento, obra y fechas.
export function eppTrace(db, orgId, { q = '', item = null, site = null, from = null, to = null, scope, limit = 500 }) {
  const where = ['e.org_id = ?'];
  const params = [orgId];
  const text = String(q ?? '').trim().toLowerCase();
  if (text) {
    const rutDigits = text.replace(/[^0-9k]/g, '');
    where.push(`(lower(w.full_name) LIKE ?${rutDigits.length >= 4 ? ' OR lower(replace(replace(w.rut, \'.\', \'\'), \'-\', \'\')) LIKE ?' : ''})`);
    params.push(`%${text}%`);
    if (rutDigits.length >= 4) params.push(`%${rutDigits}%`);
  }
  if (item) { where.push('e.item_id = ?'); params.push(item); }
  if (site) { where.push('w.site_id = ?'); params.push(site); }
  if (from) { where.push('e.delivered_on >= ?'); params.push(from); }
  if (to) { where.push('e.delivered_on <= ?'); params.push(to); }
  const rows = db.prepare(`SELECT e.id, e.delivered_on, e.created_at, e.quantity, e.talla, e.motivo, e.lat, e.lon, e.gps_accuracy,
      (e.signature_png IS NOT NULL AND length(e.signature_png) > 50) AS signed,
      w.id AS worker_id, w.full_name AS worker_name, w.rut, w.job_title, s.name AS site_name, i.id AS item_id, i.name AS item_name, u.full_name AS delivered_by_name
      FROM epp_deliveries e JOIN workers w ON w.id = e.worker_id JOIN epp_items i ON i.id = e.item_id
      LEFT JOIN sites s ON s.id = w.site_id LEFT JOIN users u ON u.id = e.delivered_by
      WHERE ${where.join(' AND ')}${scope?.sql ?? ''} ORDER BY e.delivered_on DESC, e.created_at DESC LIMIT ${Math.min(Math.max(Number(limit) || 500, 1), 5000)}`)
    .all(...params, ...(scope?.params ?? [])).map((r) => ({ ...r, signed: Boolean(r.signed) }));
  const workers = new Set(rows.map((r) => r.worker_id));
  return {
    rows,
    totals: { deliveries: rows.length, units: rows.reduce((n, r) => n + r.quantity, 0), workers: workers.size, unsigned: rows.filter((r) => !r.signed).length },
  };
}
