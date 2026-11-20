import { diffDays, localDate } from './rules.js';
import { decorateFinding, getSettings, scopeClause } from './queries.js';
import { listWorkers } from './people.js';

const byDue = (a, b) => a.due_on.localeCompare(b.due_on);

function countByMonth(ctx, siteId, table, condition, month) {
  const scope = scopeClause(ctx, 'site_id');
  const siteSql = siteId ? ' AND site_id = ?' : '';
  const params = [ctx.user.org_id, ...scope.params, ...(siteId ? [siteId] : []), month];
  return ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE org_id = ?${scope.sql}${siteSql} AND ${condition}`).get(...params).n;
}

export function computeKpis(ctx, siteId = null) {
  const { db, today } = ctx;
  const orgId = ctx.user.org_id;
  const scope = scopeClause(ctx, 'f.site_id');

  const rows = db
    .prepare(`SELECT f.id, f.number, f.description, f.area, f.severity, f.status, f.due_on, f.created_at, f.closed_at,
                     f.site_id, s.name AS site_name, u.full_name AS assignee_name
              FROM findings f JOIN sites s ON s.id = f.site_id LEFT JOIN users u ON u.id = f.assignee_id
              WHERE f.org_id = ?${scope.sql}${siteId ? ' AND f.site_id = ?' : ''}`)
    .all(orgId, ...scope.params, ...(siteId ? [siteId] : []))
    .map((r) => decorateFinding(r, today));

  const open = rows.filter((r) => r.status !== 'cerrado');
  const overdue = open.filter((r) => r.overdue).sort(byDue);
  const soon = open.filter((r) => !r.overdue && r.days_left <= 7).sort(byDue);
  const toVerify = rows.filter((r) => r.status === 'por_verificar').sort(byDue);
  const closed = rows.filter((r) => r.status === 'cerrado' && r.closed_at);
  const onTime = closed.filter((r) => localDate(r.closed_at) <= r.due_on).length;
  const avgCloseDays = closed.length
    ? Math.round((10 * closed.reduce((sum, r) => sum + diffDays(localDate(r.closed_at), localDate(r.created_at)), 0)) / closed.length) / 10
    : null;

  const areaCounts = new Map();
  for (const r of rows) areaCounts.set(r.area || 'Sin área', (areaCounts.get(r.area || 'Sin área') ?? 0) + 1);
  const topAreas = [...areaCounts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([area, count]) => ({ area, count }));

  const workers = listWorkers(db, orgId, { today, scope: scopeClause(ctx, 'w.site_id'), siteId });
  const allDocs = workers.flatMap((w) => w.docs);
  const workersAtRisk = workers
    .filter((w) => w.worst !== 'verde')
    .sort((a, b) => (a.worst === b.worst ? 0 : a.worst === 'rojo' ? -1 : 1))
    .slice(0, 8)
    .map((w) => ({ id: w.id, full_name: w.full_name, worst: w.worst, problems: w.docs.filter((d) => d.light !== 'verde').map((d) => ({ name: d.name, light: d.light, expires_on: d.expires_on })) }));

  const month = today.slice(0, 7);
  const settings = getSettings(db, orgId);
  const toStrip = (r) => ({ id: r.id, code: r.code, description: r.description, area: r.area, severity: r.severity, status: r.status, due_on: r.due_on, days_left: r.days_left, site_name: r.site_name, assignee_name: r.assignee_name });

  return {
    today,
    counts: { open: open.length, overdue: overdue.length, soon: soon.length, to_verify: toVerify.length, closed: closed.length, total: rows.length },
    overdue: overdue.slice(0, 20).map(toStrip),
    soon: soon.slice(0, 20).map(toStrip),
    to_verify: toVerify.slice(0, 20).map(toStrip),
    indicators: {
      compliance_pct: closed.length ? Math.round((100 * onTime) / closed.length) : null,
      avg_close_days: avgCloseDays,
      open_by_severity: { critico: open.filter((r) => r.severity === 'critico').length, grave: open.filter((r) => r.severity === 'grave').length, leve: open.filter((r) => r.severity === 'leve').length },
      top_areas: topAreas,
    },
    people: {
      workers: workers.length,
      with_issues: workers.filter((w) => w.worst !== 'verde').length,
      red: allDocs.filter((d) => d.light === 'rojo').length,
      yellow: allDocs.filter((d) => d.light === 'amarillo').length,
      at_risk: workersAtRisk,
    },
    program: {
      month,
      inspections_done: countByMonth(ctx, siteId, 'inspections', "status = 'realizada' AND substr(date(performed_at, 'localtime'), 1, 7) = ?", month),
      inspections_pending: countByMonth(ctx, siteId, 'inspections', "status = 'programada' AND substr(scheduled_for, 1, 7) = ?", month),
      inspections_target: settings.target_inspections,
      charlas_done: countByMonth(ctx, siteId, 'charlas', "substr(date(performed_at, 'localtime'), 1, 7) = ?", month),
      charlas_target: settings.target_charlas,
    },
  };
}
