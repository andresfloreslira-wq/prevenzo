import { HttpError } from '../lib/http.js';
import { isOverdue } from '../lib/rules.js';
import { findingCode, requireSite, scopeClause } from '../lib/queries.js';
import { collectFeatures, readLayers, readRange } from '../lib/map-features.js';

// Peso de cada hallazgo en el mapa de calor: un crítico pesa el triple que uno leve.
export const SEVERITY_WEIGHT = { critico: 3, grave: 2, leve: 1 };
const PERIODS = [1, 3, 6, 12];
const NO_AREA = 'Sin zona';

const monthOf = (iso) => String(iso).slice(0, 7);

// Últimos n meses calendario terminando en el mes de "hoy", del más antiguo al más reciente.
export function lastMonths(today, n) {
  const [y, m] = today.split('-').map(Number);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

// Agrupa los hallazgos por zona: cantidad, peso, abiertos, centro de sus puntos GPS y evolución mensual.
// Clave de zona: el nombre del área; si hay varias obras, también la obra (dos "Bodega" en faenas distintas no son la misma zona).
export const zoneKey = (f, multiSite) => `${multiSite ? `${f.site_id}|` : ''}${f.area?.trim() || NO_AREA}`;

export function buildZones(findings, months) {
  const zones = new Map();
  const multiSite = new Set(findings.map((f) => f.site_id)).size > 1;
  for (const f of findings) {
    const key = zoneKey(f, multiSite);
    if (!zones.has(key)) zones.set(key, { key, area: f.area?.trim() || NO_AREA, site_id: f.site_id ?? null, site_name: multiSite ? (f.site_name ?? null) : null, count: 0, open: 0, critical: 0, score: 0, gps: [], by_month: Object.fromEntries(months.map((m) => [m, 0])) });
    const z = zones.get(key);
    z.count += 1;
    z.score += SEVERITY_WEIGHT[f.severity] ?? 1;
    if (f.status !== 'cerrado') z.open += 1;
    if (f.severity === 'critico') z.critical += 1;
    if (f.lat !== null && f.lon !== null) z.gps.push([f.lat, f.lon]);
    const month = monthOf(f.created_local);
    if (month in z.by_month) z.by_month[month] += 1;
  }
  const last = months.at(-1);
  const prev = months.at(-2);
  return [...zones.values()]
    .map(({ gps, ...z }) => ({
      ...z,
      lat: gps.length ? Math.round((gps.reduce((s, p) => s + p[0], 0) / gps.length) * 1e6) / 1e6 : null,
      lon: gps.length ? Math.round((gps.reduce((s, p) => s + p[1], 0) / gps.length) * 1e6) / 1e6 : null,
      // Tendencia: hallazgos del mes actual contra el anterior (negativo = el riesgo baja).
      trend: prev ? z.by_month[last] - z.by_month[prev] : null,
    }))
    .sort((a, b) => b.score - a.score || b.count - a.count);
}

export default function register(router) {
  // Mapa GPS unificado: todo lo registrado con coordenadas, por capas (cada una con su permiso).
  router.add('GET', '/api/riskmap/all', { module: 'mapa', perm: 'findings.read' }, (ctx) => {
    const { from, to } = readRange(ctx.query, ctx.today);
    const layers = readLayers(ctx.query);
    const site = ctx.query.site ? requireSite(ctx, ctx.query.site) : null;
    const siteScope = scopeClause(ctx, 's.id');
    const sites = ctx.db
      .prepare(`SELECT s.id, s.name, s.lat, s.lon FROM sites s WHERE s.org_id = ? AND s.active = 1${siteScope.sql} ORDER BY s.name`)
      .all(ctx.user.org_id, ...siteScope.params);
    const result = collectFeatures(ctx, { from, to, layers, siteId: site?.id ?? null });
    const anchor = site ?? (sites.length === 1 ? sites[0] : null) ?? sites.find((s) => s.lat !== null);
    return {
      today: ctx.today,
      generated_at: ctx.now().toISOString(),
      sites,
      site: site ? { id: site.id, name: site.name } : null,
      center: anchor && anchor.lat !== null ? { lat: anchor.lat, lon: anchor.lon } : null,
      ...result,
    };
  });

  router.add('GET', '/api/areas', { perm: 'findings.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'site_id');
    const areas = ctx.db
      .prepare(`SELECT area, COUNT(*) AS n FROM findings WHERE org_id = ? AND area IS NOT NULL AND trim(area) <> ''${scope.sql} GROUP BY area ORDER BY n DESC, area LIMIT 200`)
      .all(ctx.user.org_id, ...scope.params)
      .map((r) => r.area);
    return { areas };
  });

  router.add('GET', '/api/riskmap', { module: 'mapa', perm: 'findings.read' }, (ctx) => {
    const months = Number(ctx.query.months ?? 6);
    if (!PERIODS.includes(months)) throw new HttpError(400, 'El período no es válido.');
    const onlyOpen = ctx.query.status === 'abiertos';
    const severity = ctx.query.severity || null;
    if (severity && !(severity in SEVERITY_WEIGHT)) throw new HttpError(400, 'La criticidad no es válida.');

    const siteScope = scopeClause(ctx, 's.id');
    const sites = ctx.db
      .prepare(`SELECT s.id, s.name, s.address, s.lat, s.lon FROM sites s WHERE s.org_id = ? AND s.active = 1${siteScope.sql} ORDER BY s.name`)
      .all(ctx.user.org_id, ...siteScope.params);
    const site = ctx.query.site ? requireSite(ctx, ctx.query.site) : null;

    const monthList = lastMonths(ctx.today, months);
    const since = `${monthList[0]}-01`;
    const scope = scopeClause(ctx, 'f.site_id');
    const where = ['f.org_id = ?', "date(f.created_at, 'localtime') >= ?"];
    const params = [ctx.user.org_id, since];
    if (site) { where.push('f.site_id = ?'); params.push(site.id); }
    if (onlyOpen) where.push("f.status <> 'cerrado'");
    if (severity) { where.push('f.severity = ?'); params.push(severity); }

    const rows = ctx.db
      .prepare(`SELECT f.id, f.number, f.description, f.area, f.severity, f.status, f.due_on, f.created_at,
                       date(f.created_at, 'localtime') AS created_local, f.lat, f.lon, f.site_id, s.name AS site_name,
                       a.full_name AS assignee_name
                FROM findings f JOIN sites s ON s.id = f.site_id LEFT JOIN users a ON a.id = f.assignee_id
                WHERE ${where.join(' AND ')}${scope.sql} ORDER BY f.created_at DESC LIMIT 2000`)
      .all(...params, ...scope.params);

    const photoOf = ctx.db.prepare(`SELECT m.file_id, m.taken_at, m.lat, m.lon, u.full_name AS taken_by_name
      FROM finding_media m JOIN files fl ON fl.id = m.file_id LEFT JOIN users u ON u.id = fl.created_by
      WHERE m.finding_id = ? AND m.kind = 'hallazgo' ORDER BY m.created_at LIMIT 1`);

    const zones = buildZones(rows, monthList);
    const multiSite = new Set(rows.map((r) => r.site_id)).size > 1;
    const centroid = new Map(zones.filter((z) => z.lat !== null).map((z) => [z.key, [z.lat, z.lon]]));

    const findings = rows.map((r) => {
      const p = photoOf.get(r.id);
      let { lat, lon } = r;
      let located = lat !== null && lon !== null ? 'gps' : null;
      // Sin GPS propio pero con zona conocida: se ubica en el centro de su zona.
      const zone = zoneKey(r, multiSite);
      if (!located && centroid.has(zone)) { [lat, lon] = centroid.get(zone); located = 'zona'; }
      return {
        zone,
        id: r.id, code: findingCode(r.number), description: r.description, area: r.area, severity: r.severity, status: r.status,
        overdue: isOverdue(r, ctx.today), due_on: r.due_on, created_at: r.created_at, site_id: r.site_id, site_name: r.site_name,
        assignee_name: r.assignee_name, lat, lon, located,
        photo: p ? { url: `/api/files/${p.file_id}`, taken_at: p.taken_at, taken_by_name: p.taken_by_name, lat: p.lat, lon: p.lon } : null,
      };
    });

    const located = findings.filter((f) => f.located);
    const anchor = site ?? (sites.length === 1 ? sites[0] : null);
    let center = anchor && anchor.lat !== null ? { lat: anchor.lat, lon: anchor.lon } : null;
    if (!center && located.length) {
      center = { lat: located.reduce((s, f) => s + f.lat, 0) / located.length, lon: located.reduce((s, f) => s + f.lon, 0) / located.length };
    }
    if (!center) center = sites.find((s) => s.lat !== null) ?? null;

    return {
      today: ctx.today,
      period: { months, since, until: ctx.today },
      months: monthList,
      sites,
      center: center ? { lat: center.lat, lon: center.lon } : null,
      zones,
      findings,
      unlocated: findings.length - located.length,
    };
  });
}
