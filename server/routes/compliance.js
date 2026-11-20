// Matriz legal, inventario de EPP y ausentismo laboral.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { isoDate, int, str, uuid } from '../lib/validate.js';
import { toXlsx } from '../lib/xlsx.js';
import { PROFILE_KEYS, STATUS, ensureLegalColumns, legalMatrixHtml, legalMatrixXlsx, legalView, normalizeStatus, resolveKey } from '../lib/legal.js';
import { queueMail } from '../lib/accounts.js';

const R = { perm: 'dashboard.read' };
const W = { perm: 'config.write' };
const PW = { perm: 'people.write' };

const getSetting = (db, orgId, key) => db.prepare('SELECT value FROM settings WHERE org_id = ? AND key = ?').get(orgId, key)?.value ?? null;
const setSetting = (db, orgId, key, value) => db.prepare('INSERT INTO settings (org_id, key, value) VALUES (?,?,?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value').run(orgId, key, value);

// ───────── Matriz legal ─────────
// Catálogo, perfil, migración de claves antiguas y exportaciones en lib/legal.js.
const LEGAL_META_DEFAULT = { code: 'MRL-01', version: '1' };
function legalMeta(db, orgId) {
  try { return { ...LEGAL_META_DEFAULT, ...JSON.parse(getSetting(db, orgId, 'legal_matrix_meta') ?? '{}') }; } catch { return { ...LEGAL_META_DEFAULT }; }
}
const optDate = (v, f) => (v === undefined ? undefined : v === null || v === '' ? null : isoDate(v, f));
const optStr = (v, f, max) => (v === undefined ? undefined : str(v, f, { max, optional: true }) ?? null);
// ───────── EPP ─────────
function eppView(db, orgId, today) {
  const items = db.prepare(`SELECT i.id, i.name, i.min_stock, i.life_days, i.unit_cost,
      COALESCE((SELECT SUM(quantity) FROM epp_stock_moves m WHERE m.item_id = i.id), 0) - COALESCE((SELECT SUM(quantity) FROM epp_deliveries d WHERE d.item_id = i.id AND d.created_at >= COALESCE((SELECT MIN(created_at) FROM epp_stock_moves m2 WHERE m2.item_id = i.id), '9999')), 0) AS stock,
      (SELECT COUNT(*) FROM epp_stock_moves m WHERE m.item_id = i.id) AS tracked,
      (SELECT COALESCE(SUM(quantity), 0) FROM epp_deliveries d WHERE d.item_id = i.id AND d.delivered_on >= date(?, 'start of month')) AS delivered_month
    FROM epp_items i WHERE i.org_id = ? ORDER BY i.name`).all(today, orgId)
    .map((i) => ({ ...i, tracked: Boolean(i.tracked), low: Boolean(i.tracked && i.min_stock !== null && i.stock <= i.min_stock) }));
  // Recambios vencidos: última entrega de cada trabajador y elemento + vida útil < hoy.
  const due = db.prepare(`SELECT w.id AS worker_id, w.full_name, s.name AS site_name, i.name AS item, i.life_days, MAX(d.delivered_on) AS last
      FROM epp_deliveries d JOIN workers w ON w.id = d.worker_id JOIN epp_items i ON i.id = d.item_id LEFT JOIN sites s ON s.id = w.site_id
      WHERE d.org_id = ? AND w.active = 1 AND i.life_days IS NOT NULL GROUP BY w.id, i.id HAVING date(MAX(d.delivered_on), '+' || i.life_days || ' day') <= date(?, '+15 day')
      ORDER BY last LIMIT 200`).all(orgId, today).map((r) => ({ ...r, due_on: new Date(Date.parse(`${r.last}T12:00:00Z`) + r.life_days * 86400000).toISOString().slice(0, 10) }));
  const months = db.prepare(`SELECT substr(d.delivered_on, 1, 7) AS month, SUM(d.quantity) AS units, SUM(d.quantity * COALESCE(i.unit_cost, 0)) AS cost
      FROM epp_deliveries d JOIN epp_items i ON i.id = d.item_id WHERE d.org_id = ? AND d.delivered_on >= date(?, '-11 month', 'start of month') GROUP BY month ORDER BY month`).all(orgId, today);
  const recent = db.prepare(`SELECT d.delivered_on, d.quantity, i.name AS item, w.full_name, u.full_name AS by_name FROM epp_deliveries d JOIN epp_items i ON i.id = d.item_id JOIN workers w ON w.id = d.worker_id LEFT JOIN users u ON u.id = d.delivered_by
      WHERE d.org_id = ? ORDER BY d.delivered_on DESC, d.created_at DESC LIMIT 50`).all(orgId);
  return { items, due, months, recent, moves: db.prepare('SELECT m.*, i.name AS item FROM epp_stock_moves m JOIN epp_items i ON i.id = m.item_id WHERE m.org_id = ? ORDER BY m.created_at DESC LIMIT 30').all(orgId) };
}

// ───────── Ausentismo ─────────
export const CAUSES = { licencia_comun: 'Licencia médica común', accidente_trabajo: 'Accidente del trabajo', accidente_trayecto: 'Accidente de trayecto', enfermedad_profesional: 'Enfermedad profesional', permiso: 'Permiso', injustificada: 'Ausencia injustificada', otro: 'Otro' };
const businessDays = (from, to) => { let n = 0; for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86400000) { const d = new Date(t).getUTCDay(); if (d !== 0 && d !== 6) n += 1; } return n; };

function absenceView(db, orgId, today, months = 12, siteId = null) {
  const from = new Date(Date.parse(`${today.slice(0, 7)}-01T12:00:00Z`)); from.setUTCMonth(from.getUTCMonth() - (months - 1));
  const f = from.toISOString().slice(0, 10);
  const sq = siteId ? ' AND a.site_id = ?' : '';
  const args = siteId ? [orgId, f, siteId] : [orgId, f];
  const rows = db.prepare(`SELECT a.*, w.full_name, w.rut, s.name AS site_name FROM absences a JOIN workers w ON w.id = a.worker_id LEFT JOIN sites s ON s.id = a.site_id WHERE a.org_id = ? AND a.end_date >= ?${sq} ORDER BY a.start_date DESC`).all(...args);
  const headcount = db.prepare(`SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND active = 1${siteId ? ' AND site_id = ?' : ''}`).get(...(siteId ? [orgId, siteId] : [orgId])).n;
  const byMonth = [];
  for (let i = 0; i < months; i += 1) {
    const d = new Date(from); d.setUTCMonth(from.getUTCMonth() + i);
    const ym = d.toISOString().slice(0, 7);
    const start = `${ym}-01`; const endD = new Date(d); endD.setUTCMonth(d.getUTCMonth() + 1); endD.setUTCDate(0);
    const end = endD.toISOString().slice(0, 10) > today ? today : endD.toISOString().slice(0, 10);
    if (start > today) break;
    let lost = 0; const byCause = {};
    for (const a of rows) {
      const s = a.start_date > start ? a.start_date : start; const e = a.end_date < end ? a.end_date : end;
      if (s > e) continue;
      const n = Math.round((Date.parse(e) - Date.parse(s)) / 86400000) + 1;
      lost += n; byCause[a.cause] = (byCause[a.cause] ?? 0) + n;
    }
    const available = headcount * (Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1);
    byMonth.push({ month: ym, lost, rate: available ? Math.round((lost / available) * 1000) / 10 : 0, by_cause: byCause });
  }
  const totals = Object.fromEntries(Object.keys(CAUSES).map((k) => [k, byMonth.reduce((t, m) => t + (m.by_cause[k] ?? 0), 0)]));
  const lost = byMonth.reduce((t, m) => t + m.lost, 0);
  const top = Object.values(rows.reduce((acc, a) => { (acc[a.worker_id] ??= { name: a.full_name, rut: a.rut, days: 0, n: 0 }); acc[a.worker_id].days += a.days; acc[a.worker_id].n += 1; return acc; }, {})).sort((x, y) => y.days - x.days).slice(0, 8);
  return { causes: CAUSES, headcount, rows: rows.slice(0, 200), by_month: byMonth, totals, lost, avg_rate: byMonth.length ? Math.round((byMonth.reduce((t, m) => t + m.rate, 0) / byMonth.length) * 10) / 10 : 0, top };
}

export default function register(router) {
  registerFeedback(router);
  router.add('GET', '/api/legal', R, async (ctx) => ({ ...(await legalView(ctx.db, ctx.user.org_id, ctx.today)), meta: legalMeta(ctx.db, ctx.user.org_id) }));
  router.add('PUT', '/api/legal/profile', W, async (ctx) => {
    const out = Object.fromEntries(PROFILE_KEYS.map((k) => [k, Boolean(ctx.body[k])]));
    if (!out.mineria) for (const k of ['mina_subterranea', 'mina_rajo', 'mina_planta', 'pequena_mineria', 'explosivos']) out[k] = false;
    if (ctx.body.workers_override) out.workers_override = int(ctx.body.workers_override, 'La dotación', { min: 1, max: 1000000 });
    out._updated_at = ctx.now().toISOString();
    setSetting(ctx.db, ctx.user.org_id, 'legal_profile', JSON.stringify(out));
    return { ...(await legalView(ctx.db, ctx.user.org_id, ctx.today)), meta: legalMeta(ctx.db, ctx.user.org_id) };
  });
  router.add('PUT', '/api/legal/meta', W, (ctx) => {
    const meta = { code: str(ctx.body.code, 'El código', { max: 30, optional: true }) || LEGAL_META_DEFAULT.code, version: str(String(ctx.body.version ?? ''), 'La versión', { max: 12, optional: true }) || LEGAL_META_DEFAULT.version };
    setSetting(ctx.db, ctx.user.org_id, 'legal_matrix_meta', JSON.stringify(meta));
    return meta;
  });
  // Actualiza solo los campos enviados (el selector de estado manda solo el estado).
  router.add('PUT', '/api/legal/items/:key', W, (ctx) => {
    const key = resolveKey(ctx.params.key);
    if (!key) throw new HttpError(404, 'El requisito no existe.');
    const b = ctx.body;
    if (b.status !== undefined && b.status !== 'parcial' && !STATUS[b.status]) throw new HttpError(400, 'El estado no es válido.');
    ensureLegalColumns(ctx.db);
    const cur = ctx.db.prepare('SELECT * FROM legal_status WHERE org_id = ? AND key = ?').get(ctx.user.org_id, key) ?? {};
    const pick = (v, old) => (v === undefined ? old ?? null : v);
    const start = optDate(b.start_on, 'La fecha de inicio');
    const due = optDate(b.due_on !== undefined ? b.due_on : b.review_on, 'La fecha de término');
    const next = {
      status: b.status !== undefined ? normalizeStatus(b.status) : cur.status ?? 'sin_evaluar',
      evidence: pick(optStr(b.evidence, 'La evidencia', 500), cur.evidence),
      owner: pick(optStr(b.owner, 'El responsable', 160), cur.owner),
      review_on: pick(due, cur.review_on),
      notes: pick(optStr(b.notes, 'La observación', 1000), cur.notes),
      action_plan: pick(optStr(b.plan, 'El plan de acción', 1000), cur.action_plan),
      start_on: pick(start, cur.start_on),
      resources: pick(optStr(b.resources, 'Los recursos', 500), cur.resources),
    };
    if (next.start_on && next.review_on && next.review_on < next.start_on) throw new HttpError(400, 'La fecha de término es anterior al inicio.');
    ctx.db.prepare(`INSERT INTO legal_status (org_id, key, status, evidence, owner, review_on, notes, action_plan, start_on, resources, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT (org_id, key) DO UPDATE SET status = excluded.status, evidence = excluded.evidence, owner = excluded.owner, review_on = excluded.review_on, notes = excluded.notes,
        action_plan = excluded.action_plan, start_on = excluded.start_on, resources = excluded.resources, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, key, next.status, next.evidence, next.owner, next.review_on, next.notes, next.action_plan, next.start_on, next.resources, ctx.user.id, ctx.now().toISOString());
    return { ok: true, key, status: next.status };
  });
  const exportArgs = async (ctx) => ({
    view: await legalView(ctx.db, ctx.user.org_id, ctx.today),
    org: ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id),
    meta: legalMeta(ctx.db, ctx.user.org_id), today: ctx.today, all: ctx.query.todos === '1',
  });
  router.add('GET', '/api/legal/excel', R, async (ctx) => new Reply(200, legalMatrixXlsx(await exportArgs(ctx)), { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="matriz-requisitos-legales.xlsx"' }));
  router.add('GET', '/api/legal/report', R, async (ctx) => new Reply(200, legalMatrixHtml(await exportArgs(ctx)), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }));

  router.add('GET', '/api/epp', R, (ctx) => eppView(ctx.db, ctx.user.org_id, ctx.today));
  router.add('PUT', '/api/epp/items/:id', W, (ctx) => {
    const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!it) throw new HttpError(404, 'El elemento no existe.');
    const n = (v, f) => (v === '' || v === null || v === undefined ? null : int(v, f, { min: 0, max: 100000000 }));
    ctx.db.prepare('UPDATE epp_items SET min_stock = ?, life_days = ?, unit_cost = ? WHERE id = ?').run(n(ctx.body.min_stock, 'El stock mínimo'), n(ctx.body.life_days, 'La vida útil'), n(ctx.body.unit_cost, 'El costo'), it.id);
    return { ok: true };
  });
  router.add('POST', '/api/epp/moves', PW, (ctx) => {
    const b = ctx.body;
    const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(uuid(b.item_id, 'El elemento'), ctx.user.org_id);
    if (!it) throw new HttpError(404, 'El elemento no existe.');
    const kind = b.kind === 'ajuste' ? 'ajuste' : 'compra';
    const qty = int(b.quantity, 'La cantidad', { min: -100000, max: 100000 });
    if (!qty || (kind === 'compra' && qty < 0)) throw new HttpError(400, 'La cantidad no es válida.');
    const cost = b.unit_cost === '' || b.unit_cost === undefined ? null : int(b.unit_cost, 'El costo', { min: 0, max: 100000000 });
    tx(ctx.db, () => {
      ctx.db.prepare('INSERT INTO epp_stock_moves (id, org_id, item_id, quantity, unit_cost, kind, note, moved_on, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(randomUUID(), ctx.user.org_id, it.id, qty, cost, kind, str(b.note, 'La nota', { max: 300, optional: true }), b.moved_on ? isoDate(b.moved_on, 'La fecha') : ctx.today, ctx.user.id);
      if (cost !== null) ctx.db.prepare('UPDATE epp_items SET unit_cost = ? WHERE id = ?').run(cost, it.id);
    });
    return new Reply(201, { ok: true });
  });

  router.add('GET', '/api/absences', { perm: 'people.read' }, (ctx) => absenceView(ctx.db, ctx.user.org_id, ctx.today, Math.min(24, Math.max(3, Number(ctx.query.months) || 12)), ctx.query.site || null));
  router.add('POST', '/api/absences', PW, (ctx) => {
    const b = ctx.body;
    const w = ctx.db.prepare('SELECT id, site_id FROM workers WHERE id = ? AND org_id = ?').get(uuid(b.worker_id, 'El trabajador'), ctx.user.org_id);
    if (!w) throw new HttpError(404, 'El trabajador no existe.');
    if (!CAUSES[b.cause]) throw new HttpError(400, 'Elige la causa.');
    const start = isoDate(b.start_date, 'La fecha de inicio'); const end = isoDate(b.end_date ?? b.start_date, 'La fecha de término');
    if (end < start) throw new HttpError(400, 'La fecha de término es anterior al inicio.');
    const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
    if (days > 366) throw new HttpError(400, 'El período no puede superar un año.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO absences (id, org_id, worker_id, site_id, cause, start_date, end_date, days, license_number, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, w.id, w.site_id, b.cause, start, end, days, str(b.license_number, 'El N° de licencia', { max: 40, optional: true }), str(b.notes, 'Las observaciones', { max: 500, optional: true }), ctx.user.id);
    return new Reply(201, { id, days, business_days: businessDays(start, end) });
  });
  router.add('DELETE', '/api/absences/:id', PW, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM absences WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'El registro no existe.');
    return { ok: true };
  });
  router.add('GET', '/api/absences/excel', { perm: 'people.read' }, (ctx) => {
    const v = absenceView(ctx.db, ctx.user.org_id, ctx.today, 12);
    const buf = toXlsx([
      { name: 'Resumen', title: 'Ausentismo laboral · últimos 12 meses', header: ['Mes', 'Días perdidos', 'Tasa de ausentismo %', ...Object.values(CAUSES)], rows: v.by_month.map((m) => [m.month, m.lost, m.rate, ...Object.keys(CAUSES).map((k) => m.by_cause[k] ?? 0)]) },
      { name: 'Registros', title: 'Registros de ausencias', header: ['Trabajador', 'RUT', 'Obra', 'Causa', 'Desde', 'Hasta', 'Días', 'N° licencia', 'Observaciones'], rows: v.rows.map((a) => [a.full_name, a.rut, a.site_name ?? '', CAUSES[a.cause], a.start_date, a.end_date, a.days, a.license_number ?? '', a.notes ?? '']) },
    ]);
    return new Reply(200, buf, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': 'attachment; filename="ausentismo.xlsx"' });
  });
}

// ───────── Sugerencias ─────────
const fbLimit = new Map();
export function registerFeedback(router) {
  router.add('POST', '/api/feedback', {}, (ctx) => {
    const msg = str(ctx.body.message, 'La sugerencia', { min: 3, max: 2000 });
    const key = ctx.user.id; const now = Date.now();
    const recent = (fbLimit.get(key) ?? []).filter((t) => now - t < 3600000);
    if (recent.length >= 10) throw new HttpError(429, 'Gracias: recibimos muchas sugerencias tuyas en la última hora. Intenta más tarde.');
    fbLimit.set(key, [...recent, now]);
    ctx.db.prepare('INSERT INTO feedback (id, org_id, user_id, page, message) VALUES (?,?,?,?,?)').run(randomUUID(), ctx.user.org_id, ctx.user.id, String(ctx.body.page ?? '').slice(0, 60) || null, msg);
    const org = ctx.db.prepare('SELECT name, plan FROM organizations WHERE id = ?').get(ctx.user.org_id);
    for (const to of ctx.db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
      queueMail(ctx.db, { to, kind: 'sugerencia', subject: `💡 Sugerencia de ${org.name}`, text: `${ctx.user.full_name} (${ctx.user.email}) · ${org.name} · plan ${org.plan}${ctx.body.page ? ` · ${ctx.body.page}` : ''}\n\n${msg}` });
    }
    return new Reply(201, { ok: true });
  });
  router.add('GET', '/api/platform/feedback', { platform: true }, (ctx) => ({
    feedback: ctx.db.prepare('SELECT f.*, o.name AS org_name, o.plan, u.full_name, u.email FROM feedback f JOIN organizations o ON o.id = f.org_id LEFT JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 200').all(),
  }));
  router.add('PATCH', '/api/platform/feedback/:id', { platform: true }, (ctx) => {
    const st = ['nueva', 'revisada', 'planificada', 'hecha', 'descartada'].includes(ctx.body.status) ? ctx.body.status : 'revisada';
    ctx.db.prepare('UPDATE feedback SET status = ? WHERE id = ?').run(st, ctx.params.id);
    return { ok: true };
  });
}
