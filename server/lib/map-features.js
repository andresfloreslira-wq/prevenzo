// Mapa GPS unificado: todo lo registrado en terreno con coordenadas (hallazgos, charlas y AST, inspecciones,
// permisos, accidentes, alertas, entregas de EPP, visitas del asesor y simulacros) como una sola lista de puntos.
// Cada capa exige su propio permiso (y módulo cuando corresponde); el mandante solo ve sus obras.
import { HttpError } from './http.js';
import { addDaysISO, can, diffDays } from './rules.js';
import { hasModule } from './modules.js';
import { findingCode, scopeClause } from './queries.js';
import { PERMIT_TYPES, displayStatus } from './permits.js';
import { THREATS } from './emergency.js';
import { severityLabel, typeLabel } from '../../web/js/alert-guide.js';

export const MAP_LIMIT = 3000;
export const DEFAULT_DAYS = 30;
export const MAX_RANGE_DAYS = 400;

// key → etiqueta, permiso y módulo contratable que la habilitan.
export const MAP_LAYERS = {
  hallazgos: { label: 'Hallazgos', perm: 'findings.read' },
  charlas: { label: 'Charlas', perm: 'charlas.read' },
  ast: { label: 'AST', perm: 'charlas.read' },
  inspecciones: { label: 'Inspecciones', perm: 'inspections.read' },
  permisos: { label: 'Permisos de trabajo', perm: 'permits.read', module: 'permisos' },
  accidentes: { label: 'Accidentes', perm: 'accidents.read', module: 'accidentes' },
  alertas: { label: 'Alertas', perm: 'dashboard.read' },
  epp: { label: 'Entregas de EPP', perm: 'people.read' },
  visitas: { label: 'Visitas del asesor', perm: 'dashboard.read', module: 'asesor' },
  simulacros: { label: 'Simulacros', perm: 'dashboard.read' },
};
export const LAYER_KEYS = Object.keys(MAP_LAYERS);

const ACC_CLASS = { sin_lesion: 'Sin lesión', sin_tiempo_perdido: 'Sin tiempo perdido', con_tiempo_perdido: 'Con tiempo perdido', grave: 'Grave', fatal: 'Fatal' };
const ACC_KIND = { trabajo: 'Accidente del trabajo', trayecto: 'Accidente de trayecto', incidente: 'Incidente' };
const THREAT_NAME = Object.fromEntries(THREATS.map((t) => [t.key, t.name]));
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const cut = (s, n = 90) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const num = (v) => (v === null || v === undefined ? null : Number(v));

export function layerAllowed(user, key) {
  const def = MAP_LAYERS[key];
  if (!def || !can(user, def.perm)) return false;
  return !def.module || hasModule({ modules: user.org_modules }, def.module);
}

// Período: from/to en días calendario locales (por omisión, los últimos 30 días hasta hoy).
export function readRange(query, today) {
  const to = query.to || today;
  const from = query.from || addDaysISO(to, -(DEFAULT_DAYS - 1));
  if (!ISO_DATE.test(from) || !ISO_DATE.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) throw new HttpError(400, 'Las fechas no son válidas (usa AAAA-MM-DD).');
  if (from > to) throw new HttpError(400, 'La fecha de inicio es posterior a la de término.');
  if (diffDays(to, from) > MAX_RANGE_DAYS) throw new HttpError(400, `El período no puede superar ${MAX_RANGE_DAYS} días.`);
  return { from, to };
}

export function readLayers(query) {
  if (!query.layers) return [...LAYER_KEYS];
  const list = String(query.layers).split(',').map((s) => s.trim()).filter(Boolean);
  const bad = list.find((k) => !MAP_LAYERS[k]);
  if (bad) throw new HttpError(400, `La capa "${bad}" no existe.`);
  return [...new Set(list)];
}

// Una consulta por capa. Todas devuelven las mismas columnas base y se transforman con su función "map".
// where: condición extra; dateExpr: día local del registro para filtrar por período; site: columna de obra (alcance del mandante).
function layerQueries(ctx, nowIso) {
  return {
    hallazgos: {
      sql: `SELECT f.id, f.number, f.description, f.area, f.severity, f.status, f.due_on, f.lat, f.lon, f.gps_accuracy AS accuracy, f.gps_at,
                   f.created_at AS at, f.site_id, s.name AS site_name, u.full_name AS by_name, a.full_name AS assignee_name
            FROM findings f JOIN sites s ON s.id = f.site_id LEFT JOIN users u ON u.id = f.reported_by LEFT JOIN users a ON a.id = f.assignee_id
            WHERE f.org_id = ? AND f.lat IS NOT NULL AND f.lon IS NOT NULL AND date(f.created_at, 'localtime') BETWEEN ? AND ?`,
      site: 'f.site_id', order: 'f.created_at',
      map: (r) => ({
        title: `${findingCode(r.number)} · ${cut(r.description)}`,
        subtitle: [r.area, r.assignee_name ? `Responsable: ${r.assignee_name}` : null].filter(Boolean).join(' · '),
        status: r.status, severity: r.severity, overdue: r.status !== 'cerrado' && r.due_on < ctx.today,
        link: `#/hallazgos?f=${r.id}`,
      }),
    },
    charlas: {
      sql: `SELECT c.id, c.kind, c.topic, c.lat, c.lon, c.gps_accuracy AS accuracy, c.gps_at, c.performed_at AS at, c.site_id, s.name AS site_name,
                   u.full_name AS by_name, (SELECT COUNT(*) FROM charla_attendees ca WHERE ca.charla_id = c.id) AS attendees
            FROM charlas c JOIN sites s ON s.id = c.site_id LEFT JOIN users u ON u.id = c.conducted_by
            WHERE c.org_id = ? AND c.lat IS NOT NULL AND c.lon IS NOT NULL AND date(c.performed_at, 'localtime') BETWEEN ? AND ?`,
      site: 'c.site_id', order: 'c.performed_at',
      // charlas y AST comparten tabla: se separan después por kind.
      map: (r) => ({
        layer: r.kind === 'ast' ? 'ast' : 'charlas',
        title: `${r.kind === 'ast' ? 'AST' : 'Charla'} · ${cut(r.topic)}`,
        subtitle: `${r.attendees} asistente(s)`, status: 'realizada', severity: null,
        link: '#/charlas',
      }),
    },
    inspecciones: {
      sql: `SELECT i.id, i.status, i.lat, i.lon, i.gps_accuracy AS accuracy, i.gps_at, COALESCE(i.performed_at, i.created_at) AS at, i.site_id, s.name AS site_name,
                   u.full_name AS by_name, t.name AS template_name,
                   (SELECT COUNT(*) FROM findings ff WHERE ff.inspection_id = i.id) AS findings_n
            FROM inspections i JOIN sites s ON s.id = i.site_id LEFT JOIN users u ON u.id = i.inspector_id LEFT JOIN templates t ON t.id = i.template_id
            WHERE i.org_id = ? AND i.lat IS NOT NULL AND i.lon IS NOT NULL AND date(COALESCE(i.performed_at, i.created_at), 'localtime') BETWEEN ? AND ?`,
      site: 'i.site_id', order: 'COALESCE(i.performed_at, i.created_at)',
      map: (r) => ({
        title: `Inspección · ${cut(r.template_name ?? 'Sin plantilla')}`,
        subtitle: r.findings_n ? `${r.findings_n} hallazgo(s) levantado(s)` : 'Sin hallazgos', status: r.status, severity: r.findings_n ? 'grave' : null,
        link: '#/inspecciones',
      }),
    },
    permisos: {
      // Se muestran los permisos solicitados en el período o cuya vigencia se cruza con él.
      sql: `SELECT p.id, p.number, p.type, p.area, p.description, p.status, p.starts_at, p.ends_at, p.lat, p.lon, p.gps_accuracy AS accuracy, p.gps_at,
                   p.created_at AS at, p.site_id, s.name AS site_name, u.full_name AS by_name
            FROM permits p JOIN sites s ON s.id = p.site_id LEFT JOIN users u ON u.id = p.requested_by
            WHERE p.org_id = ? AND p.lat IS NOT NULL AND p.lon IS NOT NULL
              AND (date(p.created_at, 'localtime') BETWEEN ? AND ? OR (date(p.starts_at, 'localtime') <= ? AND date(p.ends_at, 'localtime') >= ?))`,
      args: (from, to) => [from, to, to, from],
      site: 'p.site_id', order: 'p.created_at',
      map: (r) => ({
        title: `PT-${String(r.number).padStart(4, '0')} · ${PERMIT_TYPES[r.type]?.name ?? r.type}`,
        subtitle: [r.area, cut(r.description, 70)].filter(Boolean).join(' · '),
        status: displayStatus(r, new Date(nowIso)), severity: null, starts_at: r.starts_at, ends_at: r.ends_at,
        link: `#/permisos?p=${r.id}`,
      }),
    },
    accidentes: {
      sql: `SELECT a.id, a.number, a.kind, a.classification, a.area, a.description, a.status, a.lat, a.lon, a.gps_accuracy AS accuracy, a.gps_at,
                   a.occurred_at AS at, a.site_id, s.name AS site_name, u.full_name AS by_name
            FROM accidents a JOIN sites s ON s.id = a.site_id LEFT JOIN users u ON u.id = a.reported_by
            WHERE a.org_id = ? AND a.lat IS NOT NULL AND a.lon IS NOT NULL AND date(a.occurred_at, 'localtime') BETWEEN ? AND ?`,
      site: 'a.site_id', order: 'a.occurred_at',
      map: (r) => ({
        title: `${ACC_KIND[r.kind] ?? 'Accidente'} · ${ACC_CLASS[r.classification] ?? r.classification}`,
        subtitle: [r.area, cut(r.description, 70)].filter(Boolean).join(' · '),
        status: r.status, severity: r.classification,
        link: '#/accidentes',
      }),
    },
    alertas: {
      table: 'alerts',
      sql: `SELECT al.id, al.type, al.severity, al.status, al.description, al.false_alarm, al.lat, al.lon, al.accuracy, NULL AS gps_at,
                   COALESCE(al.reported_at, al.created_at) AS at, al.site_id, s.name AS site_name,
                   COALESCE(u.full_name, al.reporter_name) AS by_name
            FROM alerts al LEFT JOIN sites s ON s.id = al.site_id LEFT JOIN users u ON u.id = al.reporter_user_id
            WHERE al.org_id = ? AND al.lat IS NOT NULL AND al.lon IS NOT NULL AND date(COALESCE(al.reported_at, al.created_at), 'localtime') BETWEEN ? AND ?`,
      site: 'al.site_id', order: 'COALESCE(al.reported_at, al.created_at)',
      map: (r) => ({
        title: `Alerta · ${typeLabel(r.type)}`,
        subtitle: [severityLabel(r.severity), r.false_alarm ? 'Falsa alarma' : null, cut(r.description, 70) || null].filter(Boolean).join(' · '),
        status: r.status, severity: r.severity,
        link: `#/alertas?id=${r.id}`,
      }),
    },
    epp: {
      sql: `SELECT e.id, e.quantity, e.delivered_on, e.lat, e.lon, e.gps_accuracy AS accuracy, e.gps_at, COALESCE(e.gps_at, e.created_at) AS at,
                   w.site_id, s.name AS site_name, u.full_name AS by_name, w.full_name AS worker_name, it.name AS item_name
            FROM epp_deliveries e JOIN workers w ON w.id = e.worker_id LEFT JOIN sites s ON s.id = w.site_id
              LEFT JOIN users u ON u.id = e.delivered_by LEFT JOIN epp_items it ON it.id = e.item_id
            WHERE e.org_id = ? AND e.lat IS NOT NULL AND e.lon IS NOT NULL AND e.delivered_on BETWEEN ? AND ?`,
      site: 'w.site_id', order: 'COALESCE(e.gps_at, e.created_at)',
      map: (r) => ({
        title: `EPP · ${r.item_name ?? 'Elemento'}${r.quantity > 1 ? ` ×${r.quantity}` : ''}`,
        subtitle: `Entregado a ${r.worker_name}`, status: 'entregado', severity: null,
        link: '#/epp',
      }),
    },
    visitas: {
      table: 'advisor_visits',
      sql: `SELECT v.id, v.visit_date, v.hours, v.activities, v.contact_name, v.lat, v.lon, v.gps_accuracy AS accuracy, v.gps_at, COALESCE(v.gps_at, v.created_at) AS at,
                   v.site_id, s.name AS site_name, s.client_name, u.full_name AS by_name
            FROM advisor_visits v JOIN sites s ON s.id = v.site_id LEFT JOIN users u ON u.id = v.created_by
            WHERE v.org_id = ? AND v.lat IS NOT NULL AND v.lon IS NOT NULL AND v.visit_date BETWEEN ? AND ?`,
      site: 'v.site_id', order: 'COALESCE(v.gps_at, v.created_at)',
      map: (r) => ({
        title: `Visita · ${r.client_name || r.site_name}`,
        subtitle: [r.hours ? `${r.hours} h` : null, cut(r.activities, 70), r.contact_name ? `Recibió: ${r.contact_name}` : null].filter(Boolean).join(' · '),
        status: 'realizada', severity: null,
        link: '#/clientes',
      }),
    },
    simulacros: {
      table: 'emergency_drills',
      sql: `SELECT d.id, d.status, d.kind, d.threat_key, d.scenario, d.held_on, d.participants, d.total_evac_s, d.lat, d.lon, d.gps_accuracy AS accuracy, d.gps_at,
                   COALESCE(d.gps_at, d.updated_at, d.created_at) AS at, d.site_id, s.name AS site_name, u.full_name AS by_name
            FROM emergency_drills d JOIN sites s ON s.id = d.site_id LEFT JOIN users u ON u.id = d.created_by
            WHERE d.org_id = ? AND d.lat IS NOT NULL AND d.lon IS NOT NULL AND COALESCE(d.held_on, date(d.created_at, 'localtime')) BETWEEN ? AND ?`,
      site: 'd.site_id', order: 'COALESCE(d.gps_at, d.updated_at, d.created_at)',
      map: (r) => ({
        title: `Simulacro · ${THREAT_NAME[r.threat_key] || cut(r.scenario, 60) || 'Emergencia'}`,
        subtitle: [r.participants ? `${r.participants} participante(s)` : null, r.total_evac_s ? `Evacuación ${Math.round(r.total_evac_s / 60)} min` : null].filter(Boolean).join(' · '),
        status: r.status, severity: null,
        link: `#/emergencia?site=${encodeURIComponent(r.site_id)}&t=simulacros`,
      }),
    },
  };
}

// Devuelve { from, to, layers: [{ key, label, allowed, count }], features, total, truncated }.
// layers: capas pedidas; las no permitidas se informan con allowed:false y no se consultan.
export function collectFeatures(ctx, { from, to, layers = LAYER_KEYS, siteId = null, limit = MAP_LIMIT } = {}) {
  const nowIso = ctx.now().toISOString();
  const queries = layerQueries(ctx, nowIso);
  const scopeFor = (col) => scopeClause(ctx, col);
  const wanted = new Set(layers);
  const counts = Object.fromEntries(LAYER_KEYS.map((k) => [k, 0]));
  const features = [];
  const ran = new Set();

  for (const key of LAYER_KEYS) {
    if (!wanted.has(key) || !layerAllowed(ctx.user, key)) continue;
    const qkey = key === 'ast' ? 'charlas' : key; // charlas y AST salen de la misma consulta
    if (ran.has(qkey)) continue;
    ran.add(qkey);
    const q = queries[qkey];
    const scope = scopeFor(q.site);
    let sql = q.sql;
    const params = [ctx.user.org_id, ...(q.args ? q.args(from, to) : [from, to])];
    if (siteId) { sql += ` AND ${q.site} = ?`; params.push(siteId); }
    sql += `${scope.sql} ORDER BY ${q.order} DESC LIMIT ${Number(limit) + 1}`;
    let rows;
    try {
      rows = ctx.db.prepare(sql).all(...params, ...scope.params);
    } catch (err) {
      // Tablas opcionales que se crean al primer uso de su módulo (alertas, simulacros, visitas).
      if (q.table && /no such (table|column)/i.test(err.message)) continue;
      throw err;
    }
    for (const r of rows) {
      const extra = q.map(r);
      const layer = extra.layer ?? key;
      if (!wanted.has(layer) || !layerAllowed(ctx.user, layer)) continue;
      const { layer: _l, ...rest } = extra;
      features.push({
        id: r.id, layer, lat: num(r.lat), lon: num(r.lon), accuracy: num(r.accuracy), at: r.at, gps_at: r.gps_at ?? null,
        site_id: r.site_id ?? null, site_name: r.site_name ?? null, by: r.by_name ?? null, ...rest,
      });
    }
  }

  features.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const total = features.length;
  const truncated = total > limit;
  const out = truncated ? features.slice(0, limit) : features;
  for (const f of out) counts[f.layer] += 1;
  return {
    from, to,
    layers: LAYER_KEYS.map((k) => ({ key: k, label: MAP_LAYERS[k].label, allowed: layerAllowed(ctx.user, k), requested: wanted.has(k), count: counts[k] })),
    features: out,
    total,
    truncated,
  };
}
