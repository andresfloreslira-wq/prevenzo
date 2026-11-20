// Bodega de EPP y ropa de trabajo: artículos, stock por talla, compras, ajustes, necesidad de compra,
// tallas del personal e informe (PDF, Excel o CSV).
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { isoDate, int, str, uuid } from '../lib/validate.js';
import { can } from '../lib/rules.js';
import { formatRut } from '../lib/rut.js';
import { toCsv } from '../lib/csv.js';
import { XLSX_MIME, toXlsx } from '../lib/xlsx.js';
import { esc, fmtDate, reportPage } from '../lib/report-html.js';
import { ADJUST_REASONS, CATEGORIES, SIZE_KINDS, SUGGESTED_CLOTHES, WORKER_SIZES, bodegaReport, guessSizeKind, itemUsage, listItems, movesList, purchaseNeeds, stockView, workerSizes } from '../lib/bodega.js';

const R = { perm: 'bodega.read' };
const W = { perm: 'bodega.write' };
// Permiso efectivo (cargo personalizado si existe, si no el del rol).
const has = (ctx, p) => (Array.isArray(ctx.user.perms) ? ctx.user.perms.includes(p) : can(ctx.user.role, p));
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? v : null);
const clp = (n) => (n === null || n === undefined ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`);
const optInt = (v, f, o) => (v === '' || v === null || v === undefined ? null : int(v, f, o));

function itemFields(b, cur = {}) {
  return {
    name: b.name !== undefined ? str(b.name, 'El nombre', { max: 120 }) : cur.name,
    category: b.category !== undefined ? (CATEGORIES[b.category] ? b.category : 'epp') : (cur.category ?? 'epp'),
    size_kind: b.size_kind !== undefined ? (SIZE_KINDS[b.size_kind] ? b.size_kind : 'unica') : (cur.size_kind ?? guessSizeKind(b.name ?? cur.name ?? '')),
    min_stock: b.min_stock !== undefined ? optInt(b.min_stock, 'El stock mínimo', { min: 0, max: 1000000 }) : cur.min_stock ?? null,
    life_days: b.life_days !== undefined ? optInt(b.life_days, 'La vida útil', { min: 1, max: 3650 }) : cur.life_days ?? null,
    unit_cost: b.unit_cost !== undefined ? optInt(b.unit_cost, 'El costo', { min: 0, max: 100000000 }) : cur.unit_cost ?? null,
    required_all: b.required_all !== undefined ? (b.required_all ? 1 : 0) : (cur.required_all ? 1 : 0),
  };
}

function reportBody(r) {
  const t = r.totals;
  const table = (head, rows, empty) => `<table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}">${empty}</td></tr>`}</tbody></table>`;
  return `<div class="meta"><div><b>Periodo</b>${fmtDate(r.from)} al ${fmtDate(r.to)}</div><div><b>Comprado</b>${clp(t.spent)} · ${t.bought_units} u.</div><div><b>Entregado</b>${t.delivered_units} u. · ${clp(t.delivered_cost)}</div><div><b>Ajustes</b>${t.adjust_units} u.</div><div><b>Stock actual</b>${t.stock_units} u. · ${clp(t.stock_value)}</div></div>
<h3>Compras</h3>${table(['Fecha', 'Artículo', 'Talla', 'Cant.', 'Costo unit.', 'Total', 'Proveedor', 'Documento'], r.purchases.map((m) => `<tr><td>${fmtDate(m.moved_on)}</td><td>${esc(m.item)}</td><td>${esc(m.talla ?? 'Única')}</td><td>${m.quantity}</td><td>${clp(m.unit_cost)}</td><td><b>${clp(m.total)}</b></td><td>${esc(m.supplier ?? '')}</td><td>${esc(m.doc_number ?? '')}</td></tr>`), 'Sin compras en el periodo.')}
<h3>Salidas (entregas firmadas) por artículo</h3>${table(['Artículo', 'Tipo', 'Unidades', 'Entregas', 'Trabajadores', 'Costo'], r.outs.map((o) => `<tr><td>${esc(o.item)}</td><td>${CATEGORIES[o.category] ?? 'EPP'}</td><td>${o.units}</td><td>${o.deliveries}</td><td>${o.workers}</td><td>${clp(o.cost)}</td></tr>`), 'Sin entregas en el periodo.')}
<h3>Salidas por trabajador</h3>${table(['Trabajador', 'RUT', 'Unidades', 'Costo'], r.by_worker.map((w) => `<tr><td>${esc(w.full_name)}</td><td>${esc(formatRut(w.rut))}</td><td>${w.units}</td><td>${clp(w.cost)}</td></tr>`), 'Sin entregas en el periodo.')}
<h3>Ajustes de stock</h3>${table(['Fecha', 'Artículo', 'Talla', 'Cant.', 'Motivo', 'Registró'], r.adjustments.map((m) => `<tr><td>${fmtDate(m.moved_on)}</td><td>${esc(m.item)}</td><td>${esc(m.talla ?? 'Única')}</td><td>${m.quantity > 0 ? '+' : ''}${m.quantity}</td><td>${esc(m.note ?? '')}</td><td>${esc(m.by_name ?? '')}</td></tr>`), 'Sin ajustes en el periodo.')}
<h3>Stock actual valorizado</h3>${table(['Artículo', 'Tipo', 'Por talla', 'Total', 'Valor'], r.stock.filter((s) => s.tracked).map((s) => `<tr><td>${esc(s.name)}</td><td>${CATEGORIES[s.category]}</td><td>${s.sizes.map((z) => `${esc(z.talla)}: ${z.qty}`).join(' · ')}</td><td><b>${s.stock}</b></td><td>${clp(s.value)}</td></tr>`), 'Aún no hay stock controlado.')}`;
}

export default function register(router) {
  router.add('GET', '/api/bodega', R, (ctx) => ({
    items: stockView(ctx.db, ctx.user.org_id), archived: listItems(ctx.db, ctx.user.org_id, { archived: true }), categories: CATEGORIES, size_kinds: SIZE_KINDS, worker_sizes: WORKER_SIZES,
    adjust_reasons: ADJUST_REASONS, suggested: SUGGESTED_CLOTHES.map(([name, size_kind, life_days]) => ({ name, size_kind, life_days })),
    can_write: has(ctx, 'bodega.write'), can_deliver: has(ctx, 'epp.deliver'),
  }));
  // Artículos livianos para el formulario de entrega (quien entrega puede no ver la bodega).
  router.add('GET', '/api/bodega/items', {}, (ctx) => {
    if (!has(ctx, 'epp.deliver') && !has(ctx, 'bodega.read')) throw new HttpError(403, 'No tienes permiso para esto.');
    return { items: listItems(ctx.db, ctx.user.org_id), size_kinds: SIZE_KINDS };
  });
  router.add('POST', '/api/bodega/items', W, (ctx) => {
    const f = itemFields(ctx.body ?? {});
    const dup = ctx.db.prepare('SELECT id, archived FROM epp_items WHERE org_id = ? AND lower(name) = lower(?)').get(ctx.user.org_id, f.name);
    if (dup && !dup.archived) throw new HttpError(409, 'Ya existe un artículo con ese nombre.');
    if (dup) { // estaba dado de baja: se reactiva con los datos nuevos y conserva su historial
      ctx.db.prepare('UPDATE epp_items SET archived = 0, name = ?, category = ?, size_kind = ?, min_stock = ?, life_days = ?, unit_cost = ?, required_all = ? WHERE id = ?')
        .run(f.name, f.category, f.size_kind, f.min_stock, f.life_days, f.unit_cost, f.required_all, dup.id);
      return { id: dup.id, restored: true };
    }
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO epp_items (id, org_id, name, category, size_kind, min_stock, life_days, unit_cost, required_all) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, f.name, f.category, f.size_kind, f.min_stock, f.life_days, f.unit_cost, f.required_all);
    return new Reply(201, { id });
  });
  router.add('POST', '/api/bodega/items/suggested', W, (ctx) => {
    let n = 0;
    for (const [name, size_kind, life_days] of SUGGESTED_CLOTHES) {
      if (ctx.db.prepare('SELECT 1 FROM epp_items WHERE org_id = ? AND lower(name) = lower(?) AND COALESCE(archived, 0) = 0').get(ctx.user.org_id, name)) continue;
      if (ctx.db.prepare("UPDATE epp_items SET archived = 0 WHERE org_id = ? AND lower(name) = lower(?) AND archived = 1").run(ctx.user.org_id, name).changes) { n += 1; continue; }
      ctx.db.prepare("INSERT INTO epp_items (id, org_id, name, category, size_kind, life_days) VALUES (?,?,?,'ropa',?,?)").run(randomUUID(), ctx.user.org_id, name, size_kind, life_days);
      n += 1;
    }
    return { created: n };
  });
  router.add('PUT', '/api/bodega/items/:id', W, (ctx) => {
    const cur = ctx.db.prepare('SELECT * FROM epp_items WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!cur) throw new HttpError(404, 'El artículo no existe.');
    const f = itemFields(ctx.body ?? {}, cur);
    if (ctx.db.prepare('SELECT 1 FROM epp_items WHERE org_id = ? AND lower(name) = lower(?) AND id <> ?').get(ctx.user.org_id, f.name, cur.id)) throw new HttpError(409, 'Ya existe otro artículo con ese nombre.');
    ctx.db.prepare('UPDATE epp_items SET name = ?, category = ?, size_kind = ?, min_stock = ?, life_days = ?, unit_cost = ?, required_all = ? WHERE id = ?')
      .run(f.name, f.category, f.size_kind, f.min_stock, f.life_days, f.unit_cost, f.required_all, cur.id);
    return { ok: true };
  });
  // Eliminar: sin historial se borra; con entregas o compras se da de baja (deja de aparecer, el historial queda).
  router.add('DELETE', '/api/bodega/items/:id', W, (ctx) => {
    const cur = ctx.db.prepare('SELECT id, name FROM epp_items WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!cur) throw new HttpError(404, 'El artículo no existe.');
    const u = itemUsage(ctx.db, ctx.user.org_id, cur.id);
    if (u.deliveries || u.moves || u.trash) {
      ctx.db.prepare('UPDATE epp_items SET archived = 1 WHERE id = ?').run(cur.id);
      return { archived: true, ...u };
    }
    ctx.db.prepare('DELETE FROM epp_items WHERE id = ?').run(cur.id);
    return { deleted: true };
  });
  router.add('POST', '/api/bodega/items/:id/restore', W, (ctx) => {
    const r = ctx.db.prepare('UPDATE epp_items SET archived = 0 WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'El artículo no existe.');
    return { ok: true };
  });

  router.add('GET', '/api/bodega/moves', R, (ctx) => ({ moves: movesList(ctx.db, ctx.user.org_id, { kind: ['compra', 'ajuste'].includes(ctx.query.kind) ? ctx.query.kind : null, from: day(ctx.query.from), to: day(ctx.query.to) }) }));
  // Compra con varias líneas (artículo, talla, cantidad, costo unitario) y un proveedor/documento.
  router.add('POST', '/api/bodega/purchases', W, (ctx) => {
    const b = ctx.body ?? {};
    const lines = Array.isArray(b.lines) ? b.lines.slice(0, 100) : [];
    if (!lines.length) throw new HttpError(400, 'Agrega al menos un artículo a la compra.');
    const movedOn = b.moved_on ? isoDate(b.moved_on, 'La fecha') : ctx.today;
    const supplier = str(b.supplier, 'El proveedor', { max: 120, optional: true }) ?? null;
    const doc = str(b.doc_number, 'El documento', { max: 60, optional: true }) ?? null;
    const rows = lines.map((l, i) => {
      const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(uuid(l.item_id, `El artículo de la línea ${i + 1}`), ctx.user.org_id);
      if (!it) throw new HttpError(400, `El artículo de la línea ${i + 1} no existe.`);
      const qty = int(l.quantity, `La cantidad de la línea ${i + 1}`, { min: 1, max: 100000 });
      const unit = optInt(l.unit_cost, `El costo de la línea ${i + 1}`, { min: 0, max: 100000000 });
      return { item: it.id, qty, unit, talla: str(l.talla, 'La talla', { max: 20, optional: true }) ?? null };
    });
    let total = 0;
    tx(ctx.db, () => {
      for (const r of rows) {
        const t = r.unit !== null ? r.unit * r.qty : null; total += t ?? 0;
        ctx.db.prepare("INSERT INTO epp_stock_moves (id, org_id, item_id, quantity, unit_cost, kind, note, moved_on, created_by, talla, total_cost, supplier, doc_number) VALUES (?,?,?,?,?,'compra',?,?,?,?,?,?,?)")
          .run(randomUUID(), ctx.user.org_id, r.item, r.qty, r.unit, b.note ? str(b.note, 'La nota', { max: 300 }) : null, movedOn, ctx.user.id, r.talla, t, supplier, doc);
        if (r.unit !== null) ctx.db.prepare('UPDATE epp_items SET unit_cost = ? WHERE id = ?').run(r.unit, r.item);
      }
    });
    return new Reply(201, { lines: rows.length, total });
  });
  router.add('POST', '/api/bodega/adjustments', W, (ctx) => {
    const b = ctx.body ?? {};
    const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(uuid(b.item_id, 'El artículo'), ctx.user.org_id);
    if (!it) throw new HttpError(404, 'El artículo no existe.');
    const qty = int(b.quantity, 'La cantidad', { min: -100000, max: 100000 });
    if (!qty) throw new HttpError(400, 'La cantidad no puede ser 0.');
    const reason = str(b.reason, 'El motivo', { max: 80 });
    const note = [reason, b.note ? str(b.note, 'El detalle', { max: 200 }) : null].filter(Boolean).join(': ');
    ctx.db.prepare("INSERT INTO epp_stock_moves (id, org_id, item_id, quantity, kind, note, moved_on, created_by, talla) VALUES (?,?,?,?,'ajuste',?,?,?,?)")
      .run(randomUUID(), ctx.user.org_id, it.id, qty, note, b.moved_on ? isoDate(b.moved_on, 'La fecha') : ctx.today, ctx.user.id, str(b.talla, 'La talla', { max: 20, optional: true }) ?? null);
    return new Reply(201, { ok: true });
  });

  router.add('GET', '/api/bodega/needs', R, (ctx) => ({ needs: purchaseNeeds(ctx.db, ctx.user.org_id, ctx.today, { days: Math.min(Math.max(Number(ctx.query.days) || 30, 7), 180) }) }));

  // Tallas del personal: lista para completar y editar.
  router.add('GET', '/api/bodega/sizes', R, (ctx) => ({
    kinds: WORKER_SIZES,
    workers: ctx.db.prepare('SELECT w.id, w.full_name, w.rut, w.job_title, w.sizes_json, s.name AS site_name FROM workers w LEFT JOIN sites s ON s.id = w.site_id WHERE w.org_id = ? AND w.active = 1 ORDER BY w.full_name').all(ctx.user.org_id)
      .map((w) => ({ id: w.id, full_name: w.full_name, rut_fmt: formatRut(w.rut), job_title: w.job_title, site_name: w.site_name, sizes: workerSizes(w) })),
  }));
  router.add('PUT', '/api/workers/:id/sizes', {}, (ctx) => {
    if (!has(ctx, 'people.write') && !has(ctx, 'bodega.write')) throw new HttpError(403, 'No tienes permiso para esto.');
    const w = ctx.db.prepare('SELECT id FROM workers WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!w) throw new HttpError(404, 'El trabajador no existe.');
    const sizes = {};
    for (const k of Object.keys(WORKER_SIZES)) {
      const v = ctx.body?.[k];
      if (v === undefined || v === null || String(v).trim() === '') continue;
      sizes[k] = str(String(v).toUpperCase(), `La talla de ${WORKER_SIZES[k]}`, { max: 12 });
    }
    ctx.db.prepare('UPDATE workers SET sizes_json = ? WHERE id = ?').run(JSON.stringify(sizes), w.id);
    return { sizes };
  });

  router.add('GET', '/api/bodega/report', R, (ctx) => {
    const to = day(ctx.query.to) ?? ctx.today; const from = day(ctx.query.from) ?? `${to.slice(0, 7)}-01`;
    return bodegaReport(ctx.db, ctx.user.org_id, { from, to });
  });
  router.add('GET', '/api/reports/bodega', R, (ctx) => {
    const to = day(ctx.query.to) ?? ctx.today; const from = day(ctx.query.from) ?? `${to.slice(0, 7)}-01`;
    const r = bodegaReport(ctx.db, ctx.user.org_id, { from, to });
    const org = ctx.db.prepare('SELECT id, name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    if (ctx.query.format === 'xlsx' || ctx.query.format === 'csv') {
      const sheets = [
        { name: 'Compras', title: `Compras ${from} a ${to}`, header: ['Fecha', 'Artículo', 'Talla', 'Cantidad', 'Costo unitario', 'Total', 'Proveedor', 'Documento'], rows: r.purchases.map((m) => [m.moved_on, m.item, m.talla ?? 'Única', m.quantity, m.unit_cost ?? '', m.total ?? '', m.supplier ?? '', m.doc_number ?? '']) },
        { name: 'Salidas', title: 'Salidas por artículo', header: ['Artículo', 'Tipo', 'Unidades', 'Entregas', 'Trabajadores', 'Costo'], rows: r.outs.map((o) => [o.item, CATEGORIES[o.category] ?? 'EPP', o.units, o.deliveries, o.workers, o.cost]) },
        { name: 'Por trabajador', title: 'Salidas por trabajador', header: ['Trabajador', 'RUT', 'Unidades', 'Costo'], rows: r.by_worker.map((w) => [w.full_name, formatRut(w.rut), w.units, w.cost]) },
        { name: 'Ajustes', title: 'Ajustes de stock', header: ['Fecha', 'Artículo', 'Talla', 'Cantidad', 'Motivo', 'Registró'], rows: r.adjustments.map((m) => [m.moved_on, m.item, m.talla ?? 'Única', m.quantity, m.note ?? '', m.by_name ?? '']) },
        { name: 'Stock', title: 'Stock actual', header: ['Artículo', 'Tipo', 'Talla', 'Cantidad', 'Valor'], rows: r.stock.filter((s) => s.tracked).flatMap((s) => s.sizes.map((z) => [s.name, CATEGORIES[s.category], z.talla, z.qty, s.unit_cost ? z.qty * s.unit_cost : ''])) },
      ];
      if (ctx.query.format === 'csv') return new Reply(200, toCsv([sheets[0].header, ...sheets[0].rows]), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="bodega-compras-${from}-${to}.csv"` });
      return new Reply(200, toXlsx(sheets), { 'Content-Type': XLSX_MIME, 'Content-Disposition': `attachment; filename="informe-bodega-${from}-${to}.xlsx"` });
    }
    return new Reply(200, reportPage({ org, title: 'Informe de bodega · EPP y ropa de trabajo', subtitle: `${fmtDate(from)} al ${fmtDate(to)}`, body: reportBody(r) }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });
}
