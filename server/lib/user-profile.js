// Perfil de un usuario del sistema (prevencionista, supervisor, gerencia…): datos, obras, lo que tiene pendiente
// y lo que ha hecho (hallazgos, charlas y AST, inspecciones, permisos, entregas de EPP), mes a mes.
const has = (db, table, col = null) => {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) return false;
  return !col || db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
};
const n = (db, sql, ...p) => db.prepare(sql).get(...p)?.n ?? 0;

export function userProfile(db, orgId, userId, { today }) {
  const u = db.prepare(`SELECT id, org_id, email, full_name, role, active, phone, created_at, last_login_at, totp_enabled, notify_email, notify_whatsapp, worker_id,
    (SELECT j.name FROM job_profiles j WHERE j.id = users.cargo_id AND j.org_id = users.org_id) AS cargo_name
    FROM users WHERE id = ? AND org_id = ?`).get(userId, orgId);
  if (!u) return null;
  const sites = u.role === 'mandante'
    ? db.prepare('SELECT s.id, s.name FROM site_access a JOIN sites s ON s.id = a.site_id WHERE a.user_id = ? ORDER BY s.name').all(u.id)
    : null; // null = todas las obras de la empresa
  const worker = u.worker_id ? db.prepare('SELECT id, full_name, rut, job_title FROM workers WHERE id = ? AND org_id = ?').get(u.worker_id, orgId) ?? null : null;

  const pending = db.prepare(`SELECT f.id, f.number, f.description, f.severity, f.status, f.due_on, s.name AS site_name FROM findings f JOIN sites s ON s.id = f.site_id
    WHERE f.org_id = ? AND f.assignee_id = ? AND f.status <> 'cerrado' ORDER BY f.due_on LIMIT 50`).all(orgId, u.id)
    .map((f) => ({ ...f, code: `H-${String(f.number).padStart(4, '0')}`, overdue: f.due_on < today, description: String(f.description).slice(0, 140) }));
  const scheduled = db.prepare(`SELECT i.id, i.scheduled_for, s.name AS site_name, t.name AS template_name FROM inspections i JOIN sites s ON s.id = i.site_id JOIN templates t ON t.id = i.template_id
    WHERE i.org_id = ? AND i.inspector_id = ? AND i.status = 'programada' ORDER BY i.scheduled_for LIMIT 20`).all(orgId, u.id);
  const toApprove = has(db, 'permits') && ['admin_org', 'prevencionista'].includes(u.role)
    ? n(db, "SELECT COUNT(*) n FROM permits WHERE org_id = ? AND status = 'solicitado'", orgId) : 0;

  const closedAssigned = db.prepare(`SELECT due_on, closed_at FROM findings WHERE org_id = ? AND assignee_id = ? AND status = 'cerrado' AND closed_at IS NOT NULL`).all(orgId, u.id);
  const onTime = closedAssigned.filter((f) => f.closed_at.slice(0, 10) <= f.due_on).length;
  const totals = {
    findings_reported: n(db, 'SELECT COUNT(*) n FROM findings WHERE org_id = ? AND reported_by = ?', orgId, u.id),
    findings_assigned_open: pending.length,
    findings_overdue: pending.filter((f) => f.overdue).length,
    findings_closed: closedAssigned.length,
    on_time_pct: closedAssigned.length ? Math.round((onTime / closedAssigned.length) * 100) : null,
    charlas: n(db, "SELECT COUNT(*) n FROM charlas WHERE org_id = ? AND conducted_by = ? AND kind = 'charla5'", orgId, u.id),
    ast: n(db, "SELECT COUNT(*) n FROM charlas WHERE org_id = ? AND conducted_by = ? AND kind = 'ast'", orgId, u.id),
    inspections: n(db, "SELECT COUNT(*) n FROM inspections WHERE org_id = ? AND inspector_id = ? AND status = 'realizada'", orgId, u.id),
    inspections_scheduled: scheduled.length,
    permits_requested: has(db, 'permits') ? n(db, 'SELECT COUNT(*) n FROM permits WHERE org_id = ? AND requested_by = ?', orgId, u.id) : 0,
    permits_approved: has(db, 'permits') ? n(db, 'SELECT COUNT(*) n FROM permits WHERE org_id = ? AND approved_by = ?', orgId, u.id) : 0,
    permits_to_approve: toApprove,
    epp_delivered: n(db, 'SELECT COUNT(*) n FROM epp_deliveries WHERE org_id = ? AND delivered_by = ?', orgId, u.id),
  };

  // Actividad reciente (lo último que hizo, de todo tipo) y por mes (últimos 6 meses).
  const parts = [
    ["SELECT 'hallazgo' AS kind, id, created_at AS at, 'H-' || substr('0000' || number, -4) || ' · ' || substr(description, 1, 90) AS text FROM findings WHERE org_id = ? AND reported_by = ?", true],
    ["SELECT CASE kind WHEN 'ast' THEN 'ast' ELSE 'charla' END AS kind, id, performed_at AS at, topic AS text FROM charlas WHERE org_id = ? AND conducted_by = ?", true],
    ["SELECT 'inspeccion' AS kind, i.id, i.performed_at AS at, t.name AS text FROM inspections i JOIN templates t ON t.id = i.template_id WHERE i.org_id = ? AND i.inspector_id = ? AND i.status = 'realizada'", true],
    ["SELECT 'permiso' AS kind, id, created_at AS at, 'PT-' || substr('0000' || number, -4) || ' · ' || type AS text FROM permits WHERE org_id = ? AND requested_by = ?", has(db, 'permits')],
    ["SELECT 'epp' AS kind, e.id, e.created_at AS at, i.name || ' ×' || e.quantity || ' a ' || w.full_name AS text FROM epp_deliveries e JOIN epp_items i ON i.id = e.item_id JOIN workers w ON w.id = e.worker_id WHERE e.org_id = ? AND e.delivered_by = ?", true],
  ].filter(([, ok]) => ok).map(([sql]) => sql);
  const union = parts.join(' UNION ALL ');
  const args = parts.flatMap(() => [orgId, u.id]);
  const recent = db.prepare(`SELECT * FROM (${union}) WHERE at IS NOT NULL ORDER BY at DESC LIMIT 40`).all(...args);
  const since = new Date(Date.parse(`${today}T12:00:00Z`)); since.setUTCMonth(since.getUTCMonth() - 5); since.setUTCDate(1);
  const monthsRaw = db.prepare(`SELECT substr(at, 1, 7) AS month, kind, COUNT(*) AS c FROM (${union}) WHERE at >= ? GROUP BY 1, 2`).all(...args, since.toISOString().slice(0, 10));
  const months = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(since); d.setUTCMonth(since.getUTCMonth() + i);
    const key = d.toISOString().slice(0, 7);
    const row = { month: key, total: 0 };
    for (const r of monthsRaw.filter((x) => x.month === key)) { row[r.kind] = r.c; row.total += r.c; }
    months.push(row);
  }
  return {
    user: { ...u, active: Boolean(u.active), totp_enabled: Boolean(u.totp_enabled), notify_email: Boolean(u.notify_email), notify_whatsapp: Boolean(u.notify_whatsapp) },
    sites, worker, totals, pending, scheduled, recent, months,
  };
}
