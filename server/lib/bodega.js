// Bodega de EPP y ropa de trabajo: artículos con categoría y tipo de talla, stock por talla,
// compras con monto, ajustes, salidas (entregas firmadas), necesidad de compra automática e informe.
export const CATEGORIES = { epp: 'EPP', ropa: 'Ropa de trabajo' };
export const SIZE_KINDS = {
  unica: 'Talla única', polera: 'Polera / camisa', pantalon: 'Pantalón', chaqueta: 'Chaqueta / parka', overol: 'Overol',
  calzado: 'Calzado (N°)', guante: 'Guantes', casco: 'Casco',
};
// Tallas del trabajador que se piden en la ficha (sin "única").
// Tallas de la ficha: solo ropa y calzado (guantes y casco son EPP, se eligen al entregar).
export const WORKER_SIZES = Object.fromEntries(Object.entries(SIZE_KINDS).filter(([k]) => !['unica', 'guante', 'casco'].includes(k)));
export const ADJUST_REASONS = ['Conteo de inventario', 'Merma o daño', 'Pérdida', 'Devolución del trabajador', 'Traspaso a otra bodega', 'Otro'];
export const SUGGESTED_CLOTHES = [
  ['Polera manga larga', 'polera', 180], ['Camisa de trabajo', 'polera', 365], ['Pantalón cargo', 'pantalon', 180],
  ['Chaqueta / parka', 'chaqueta', 730], ['Overol', 'overol', 365], ['Chaleco geólogo', 'chaqueta', 365],
];

export const sizeKey = (t) => { const v = String(t ?? '').trim().toUpperCase(); return v || 'ÚNICA'; };

// Tipo de talla sugerido para artículos que aún no lo tienen (por el nombre).
export function guessSizeKind(name) {
  const n = String(name).toLowerCase();
  if (/zapat|bota|calzado/.test(n)) return 'calzado';
  if (/guante/.test(n)) return 'guante';
  if (/overol/.test(n)) return 'overol';
  if (/pantal/.test(n)) return 'pantalon';
  if (/parka|chaqueta|geólogo|geologo|chaleco/.test(n)) return 'chaqueta';
  if (/polera|camisa/.test(n)) return 'polera';
  return 'unica';
}

export function workerSizes(w) {
  try { return JSON.parse(w?.sizes_json || '{}') ?? {}; } catch { return {}; }
}

export function listItems(db, orgId, { archived = false } = {}) {
  return db.prepare(`SELECT id, name, category, size_kind, min_stock, life_days, unit_cost, required_all FROM epp_items WHERE org_id = ? AND COALESCE(archived, 0) = ? ORDER BY COALESCE(category, 'epp'), name`).all(orgId, archived ? 1 : 0)
    .map((i) => ({ ...i, category: i.category || 'epp', size_kind: i.size_kind || guessSizeKind(i.name), required_all: Boolean(i.required_all) }));
}

// Stock por artículo y talla. El control parte con el primer movimiento (compra o ajuste) del artículo;
// las entregas firmadas desde ese momento descuentan.
export function stockBySize(db, orgId) {
  const first = new Map(db.prepare('SELECT item_id, MIN(created_at) AS f FROM epp_stock_moves WHERE org_id = ? GROUP BY item_id').all(orgId).map((r) => [r.item_id, r.f]));
  const map = new Map(); // item -> Map(talla -> qty)
  const add = (item, t, q) => { if (!map.has(item)) map.set(item, new Map()); const m = map.get(item); m.set(t, (m.get(t) ?? 0) + q); };
  for (const r of db.prepare('SELECT item_id, talla, quantity FROM epp_stock_moves WHERE org_id = ?').all(orgId)) add(r.item_id, sizeKey(r.talla), r.quantity);
  for (const r of db.prepare('SELECT item_id, talla, quantity, created_at FROM epp_deliveries WHERE org_id = ?').all(orgId)) {
    const f = first.get(r.item_id);
    if (f && r.created_at >= f) add(r.item_id, sizeKey(r.talla), -r.quantity);
  }
  return { map, tracked: first };
}

export function stockView(db, orgId) {
  const items = listItems(db, orgId);
  const { map, tracked } = stockBySize(db, orgId);
  return items.map((i) => {
    const sizes = [...(map.get(i.id) ?? new Map()).entries()].map(([talla, qty]) => ({ talla, qty })).sort((a, b) => a.talla.localeCompare(b.talla, 'es', { numeric: true }));
    const total = sizes.reduce((n, s) => n + s.qty, 0);
    return { ...i, tracked: tracked.has(i.id), sizes, stock: total, value: i.unit_cost ? total * i.unit_cost : null, low: tracked.has(i.id) && i.min_stock !== null && total <= i.min_stock };
  });
}

// Necesidad de compra: recambios que vencen en los próximos N días + quienes nunca recibieron un artículo
// "para todo el personal", por talla del trabajador; se resta el stock de esa talla.
export function purchaseNeeds(db, orgId, today, { days = 30 } = {}) {
  const items = listItems(db, orgId);
  const { map } = stockBySize(db, orgId);
  const workers = db.prepare('SELECT id, full_name, sizes_json FROM workers WHERE org_id = ? AND active = 1').all(orgId);
  const last = new Map(db.prepare('SELECT worker_id, item_id, MAX(delivered_on) AS last FROM epp_deliveries WHERE org_id = ? GROUP BY worker_id, item_id').all(orgId).map((r) => [`${r.worker_id}|${r.item_id}`, r.last]));
  const horizon = new Date(Date.parse(`${today}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const out = [];
  for (const it of items) {
    const need = new Map(); const missingSize = []; const reasons = { recambio: 0, nuevo: 0 };
    for (const w of workers) {
      const l = last.get(`${w.id}|${it.id}`);
      let why = null;
      if (l && it.life_days) { const due = new Date(Date.parse(`${l}T12:00:00Z`) + it.life_days * 86400000).toISOString().slice(0, 10); if (due <= horizon) why = 'recambio'; }
      if (!l && it.required_all) why = 'nuevo';
      if (!why) continue;
      reasons[why] += 1;
      let t = 'ÚNICA';
      if (it.size_kind !== 'unica') {
        const s = workerSizes(w)[it.size_kind];
        if (!s) { missingSize.push(w.full_name); continue; }
        t = sizeKey(s);
      }
      need.set(t, (need.get(t) ?? 0) + 1);
    }
    if (!need.size && !missingSize.length) continue;
    const stock = map.get(it.id) ?? new Map();
    const rows = [...need.entries()].map(([talla, n]) => { const s = Math.max(0, stock.get(talla) ?? 0); return { talla, need: n, stock: s, buy: Math.max(0, n - s) }; })
      .sort((a, b) => a.talla.localeCompare(b.talla, 'es', { numeric: true }));
    const buy = rows.reduce((n, r) => n + r.buy, 0);
    out.push({ item_id: it.id, item: it.name, category: it.category, size_kind: it.size_kind, rows, buy, est_cost: it.unit_cost ? buy * it.unit_cost : null, reasons, missing_size: missingSize });
  }
  return out.sort((a, b) => b.buy - a.buy);
}

export function movesList(db, orgId, { kind = null, from = null, to = null, limit = 300 } = {}) {
  const w = ['m.org_id = ?']; const p = [orgId];
  if (kind) { w.push('m.kind = ?'); p.push(kind); }
  if (from) { w.push('m.moved_on >= ?'); p.push(from); }
  if (to) { w.push('m.moved_on <= ?'); p.push(to); }
  return db.prepare(`SELECT m.id, m.kind, m.quantity, m.talla, m.unit_cost, m.total_cost, m.supplier, m.doc_number, m.note, m.moved_on, m.created_at, i.name AS item, i.category, u.full_name AS by_name
    FROM epp_stock_moves m JOIN epp_items i ON i.id = m.item_id LEFT JOIN users u ON u.id = m.created_by WHERE ${w.join(' AND ')} ORDER BY m.moved_on DESC, m.created_at DESC LIMIT ${Math.min(Number(limit) || 300, 3000)}`).all(...p)
    .map((m) => ({ ...m, total: m.total_cost ?? (m.unit_cost !== null ? m.unit_cost * m.quantity : null) }));
}

// Informe del periodo: compras (monto), salidas (entregas firmadas), ajustes y stock valorizado.
export function bodegaReport(db, orgId, { from, to }) {
  const purchases = movesList(db, orgId, { kind: 'compra', from, to, limit: 3000 });
  const adjustments = movesList(db, orgId, { kind: 'ajuste', from, to, limit: 3000 });
  const outs = db.prepare(`SELECT i.name AS item, COALESCE(i.category, 'epp') AS category, SUM(d.quantity) AS units, COUNT(*) AS deliveries, COUNT(DISTINCT d.worker_id) AS workers,
      SUM(d.quantity * COALESCE(i.unit_cost, 0)) AS cost FROM epp_deliveries d JOIN epp_items i ON i.id = d.item_id
      WHERE d.org_id = ? AND d.delivered_on BETWEEN ? AND ? GROUP BY i.id ORDER BY units DESC`).all(orgId, from, to);
  const byWorker = db.prepare(`SELECT w.full_name, w.rut, SUM(d.quantity) AS units, SUM(d.quantity * COALESCE(i.unit_cost, 0)) AS cost FROM epp_deliveries d JOIN workers w ON w.id = d.worker_id JOIN epp_items i ON i.id = d.item_id
      WHERE d.org_id = ? AND d.delivered_on BETWEEN ? AND ? GROUP BY w.id ORDER BY cost DESC, units DESC LIMIT 100`).all(orgId, from, to);
  const months = db.prepare(`SELECT substr(moved_on, 1, 7) AS month, SUM(COALESCE(total_cost, unit_cost * quantity, 0)) AS spent, SUM(quantity) AS units FROM epp_stock_moves
      WHERE org_id = ? AND kind = 'compra' AND moved_on BETWEEN ? AND ? GROUP BY month ORDER BY month`).all(orgId, from, to);
  const stock = stockView(db, orgId);
  const sum = (a, k) => a.reduce((n, x) => n + (x[k] ?? 0), 0);
  return {
    from, to, purchases, adjustments, outs, by_worker: byWorker, months, stock,
    totals: {
      spent: sum(purchases, 'total'), bought_units: sum(purchases, 'quantity'), delivered_units: sum(outs, 'units'), delivered_cost: sum(outs, 'cost'),
      adjust_units: sum(adjustments, 'quantity'), stock_units: sum(stock, 'stock'), stock_value: sum(stock, 'value'),
    },
  };
}

// Uso de un artículo: si tiene entregas, compras/ajustes o una entrega en la papelera, no se borra: se da de baja.
export function itemUsage(db, orgId, itemId) {
  const n = (sql) => db.prepare(sql).get(itemId, orgId)?.n ?? 0;
  return {
    deliveries: n('SELECT COUNT(*) AS n FROM epp_deliveries WHERE item_id = ? AND org_id = ?'),
    moves: n('SELECT COUNT(*) AS n FROM epp_stock_moves WHERE item_id = ? AND org_id = ?'),
    trash: (() => { try { return db.prepare("SELECT COUNT(*) AS n FROM trash WHERE org_id = ? AND entity = 'entrega_epp' AND snapshot_json LIKE ?").get(orgId, `%${itemId}%`).n; } catch { return 0; } })(),
  };
}
