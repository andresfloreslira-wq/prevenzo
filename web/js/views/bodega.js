// Bodega de EPP y ropa de trabajo: stock por talla, entregas firmadas (trazabilidad), compras con monto,
// ajustes, necesidad de compra automática, tallas del personal e informe en su propia pestaña.
import { $, html, mount, fmtDate, todayISO } from '../util.js';
import { api } from '../api.js';
import { can } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { pageHead, siteOptions } from './shared.js';
import { openEppDelivery } from '../epp-delivery.js';

const clp = (n) => (n === null || n === undefined ? '—' : `$${Math.round(n).toLocaleString('es-CL')}`);
const TABS = [['stock', '📦 Stock'], ['entregas', '🦺 Entregas'], ['compras', '🛒 Compras'], ['ajustes', '⚖️ Ajustes'], ['necesidad', '🧮 Necesidad de compra'], ['tallas', '👕 Tallas del personal'], ['informe', '📊 Informe']];
let tab = 'stock';
const pill = (cls, t) => html`<span class="pill ${cls}">${t}</span>`;
const kpis = (list) => html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0 12px">${list.map(([l, v, c]) => html`<div style="border:1px solid var(--line);border-radius:12px;padding:8px 12px;background:var(--card)"><span class="hint" style="display:block;font-size:12px">${l}</span><b style="font-size:20px;${c ? `color:${c}` : ''}">${v}</b></div>`)}</div>`;

export async function render(el) {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (q.get('tab') && TABS.some(([k]) => k === q.get('tab'))) tab = q.get('tab');
  let v;
  try { v = await api.get('/api/bodega'); } catch (err) { showError(err); return; }
  const W = v.can_write;
  mount(el, html`
    ${pageHead('Bodega · EPP y ropa de trabajo', 'Stock por talla, compras, ajustes, entregas firmadas y lo que hay que comprar',
      html`${v.can_deliver ? html`<button class="btn primary" type="button" id="bg-give">🦺 + Entregar</button>` : ''}${W ? html`<button class="btn" type="button" id="bg-buy">🛒 + Registrar compra</button>` : ''}`)}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
    <div id="bg-body"></div>`);
  const body = $('#bg-body', el);
  const reload = () => render(el);
  $('#bg-give', el)?.addEventListener('click', () => openEppDelivery({ onDone: reload }));
  $('#bg-buy', el)?.addEventListener('click', () => openPurchase(v, [], reload));
  el.onclick = (e) => { const b = e.target.closest('[role=tab][data-tab]'); if (b) { tab = b.dataset.tab; for (const x of el.querySelectorAll('[role=tab]')) x.setAttribute('aria-selected', String(x.dataset.tab === tab)); paint(); } };
  const paint = () => ({ stock, entregas, compras, ajustes, necesidad, tallas, informe })[tab](body, v, reload);
  paint();
}

// ───── Stock ─────
function stock(body, v, reload) {
  const W = v.can_write;
  const tracked = v.items.filter((i) => i.tracked);
  const low = tracked.filter((i) => i.low);
  const groups = Object.entries(v.categories).map(([k, l]) => [l, v.items.filter((i) => i.category === k)]);
  mount(body, html`
    ${kpis([['Artículos', v.items.length], ['Unidades en bodega', tracked.reduce((n, i) => n + i.stock, 0)], ['Valor del stock', clp(tracked.reduce((n, i) => n + (i.value ?? 0), 0))], ['Bajo el mínimo', low.length, low.length ? 'var(--crit)' : '']])}
    ${low.length ? html`<div class="banner" role="alert"><span>⚠️ Stock bajo: ${low.map((i) => `${i.name} (${i.stock})`).join(', ')}.</span></div>` : ''}
    ${groups.map(([label, items]) => html`<section class="panel" style="margin-bottom:12px"><h2>${label} <b>${items.length}</b></h2>
      <div class="tw"><table><thead><tr><th>Artículo</th><th>Stock por talla</th><th class="num">Total</th><th class="num">Valor</th><th>Vida útil</th><th></th></tr></thead><tbody>
      ${items.map((i) => html`<tr><td><b>${i.name}</b><div class="hint">${v.size_kinds[i.size_kind]}${i.required_all ? ' · para todo el personal' : ''}</div></td>
        <td>${i.tracked ? (i.sizes.length ? i.sizes.map((z) => html`<span class="pill ${z.qty <= 0 ? 'crit' : 'mute'}" style="margin:2px">${z.talla}: ${z.qty}</span>`) : html`<span class="hint">0</span>`) : html`<span class="hint">Sin control (registra una compra)</span>`}</td>
        <td class="num"><b style="color:${i.low ? 'var(--crit)' : 'inherit'}">${i.tracked ? i.stock : '—'}</b>${i.min_stock !== null ? html`<div class="hint">mín. ${i.min_stock}</div>` : ''}</td>
        <td class="num">${i.value !== null ? clp(i.value) : '—'}${i.unit_cost ? html`<div class="hint">${clp(i.unit_cost)} c/u</div>` : ''}</td>
        <td>${i.life_days ? `${i.life_days} días` : '—'}</td>
        <td style="white-space:nowrap">${W ? html`<button class="btn small" type="button" data-item="${i.id}" title="Editar artículo">✏️ Editar</button> <button class="btn small" type="button" data-rm="${i.id}" title="Eliminar artículo" aria-label="Eliminar ${i.name}">🗑️</button>` : ''}</td></tr>`)}
      ${items.length ? '' : html`<tr><td colspan="6" class="empty">Sin artículos en esta categoría.</td></tr>`}</tbody></table></div></section>`)}
    ${W && v.archived?.length ? html`<details class="panel" style="margin-bottom:12px"><summary><b>Dados de baja (${v.archived.length})</b> <span class="hint">· no aparecen en entregas ni compras; su historial se conserva</span></summary>
      <div class="tw"><table><tbody>${v.archived.map((a) => html`<tr><td>${a.name}<div class="hint">${v.categories[a.category] ?? 'EPP'}</div></td><td style="text-align:right"><button class="btn small" type="button" data-restore="${a.id}">↩️ Reactivar</button></td></tr>`)}</tbody></table></div></details>` : ''}
    ${W ? html`<div class="actions" style="flex-wrap:wrap"><button class="btn" type="button" id="bg-new">+ Nuevo artículo</button><button class="btn" type="button" id="bg-sug">👕 Agregar ropa de trabajo sugerida</button></div>` : ''}`);
  body.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', () => openItem(v, v.items.find((i) => i.id === b.dataset.item), reload)));
  body.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => askRemove(v.items.find((i) => i.id === b.dataset.rm), reload)));
  body.querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => busy(b, async () => { try { await api.post(`/api/bodega/items/${b.dataset.restore}/restore`, {}); toast('Artículo reactivado.'); reload(); } catch (err) { showError(err); } })));
  $('#bg-new', body)?.addEventListener('click', () => openItem(v, null, reload));
  $('#bg-sug', body)?.addEventListener('click', (e) => busy(e.target, async () => { try { const r = await api.post('/api/bodega/items/suggested', {}); toast(r.created ? `Se agregaron ${r.created} prendas de ropa de trabajo.` : 'Ya tenías toda la ropa sugerida.'); reload(); } catch (err) { showError(err); } }));
}

function openItem(v, it, reload) {
  const i = it ?? { name: '', category: 'epp', size_kind: 'unica', min_stock: null, life_days: null, unit_cost: null, required_all: false };
  const d = openDrawer(html`${closeButton}<h3>${it ? `Artículo: ${it.name}` : 'Nuevo artículo'}</h3>
    <form class="form" id="it-f">
      <label>Nombre<input id="it-name" value="${i.name}" required maxlength="120"></label>
      <div class="row2"><label>Tipo<select id="it-cat">${Object.entries(v.categories).map(([k, l]) => html`<option value="${k}" ${i.category === k ? 'selected' : ''}>${l}</option>`)}</select></label>
        <label>Talla según<select id="it-size">${Object.entries(v.size_kinds).map(([k, l]) => html`<option value="${k}" ${i.size_kind === k ? 'selected' : ''}>${l}</option>`)}</select></label></div>
      <div class="row2"><label>Stock mínimo<input id="it-min" type="number" min="0" value="${i.min_stock ?? ''}"></label><label>Vida útil (días)<input id="it-life" type="number" min="1" value="${i.life_days ?? ''}"></label></div>
      <label>Costo unitario ($)<input id="it-cost" type="number" min="0" value="${i.unit_cost ?? ''}"></label>
      <label class="check"><input type="checkbox" id="it-all" ${i.required_all ? 'checked' : ''}> <span>Se entrega a todo el personal (cuenta en la necesidad de compra a quien aún no lo tenga)</span></label>
      <p class="hint">La "talla según" toma la talla de la ficha de cada trabajador: así la entrega y la necesidad de compra salen por talla.</p>
      <div class="actions" style="justify-content:space-between;flex-wrap:wrap">${it ? html`<button class="btn" type="button" id="it-rm" style="color:var(--crit)">🗑️ Eliminar artículo</button>` : html`<span></span>`}<button class="btn primary" type="submit">Guardar</button></div></form>`);
  $('#it-rm', d)?.addEventListener('click', () => askRemove(it, reload));
  $('#it-f', d).addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.submitter && e.submitter.id === 'it-rm') return;
    const b = { name: $('#it-name', d).value.trim(), category: $('#it-cat', d).value, size_kind: $('#it-size', d).value, min_stock: $('#it-min', d).value, life_days: $('#it-life', d).value, unit_cost: $('#it-cost', d).value, required_all: $('#it-all', d).checked };
    busy(e.target.querySelector('button[type="submit"]'), async () => { try { if (it) await api.put(`/api/bodega/items/${it.id}`, b); else await api.post('/api/bodega/items', b); toast('Artículo guardado.'); closeDrawer(); reload(); } catch (err) { showError(err); } });
  });
}

// Confirmación de eliminar: si tiene historial se da de baja (el servidor decide y avisa).
function askRemove(it, reload) {
  if (!it) return;
  const d = openDrawer(html`${closeButton}<h3>🗑️ Eliminar "${it.name}"</h3>
    <p>Dejará de aparecer en el stock, en las entregas y en la necesidad de compra.</p>
    <p class="hint">Si ya tiene entregas firmadas o compras registradas, no se borra: queda <b>dado de baja</b> y su historial (firmas, compras, informes) se conserva. Lo puedes reactivar cuando quieras.</p>
    <div class="actions"><button class="btn" type="button" id="rm-no">Cancelar</button><button class="btn primary" type="button" id="rm-yes" style="background:var(--crit);border-color:var(--crit)">Sí, eliminar</button></div>`);
  $('#rm-no', d).addEventListener('click', () => closeDrawer());
  $('#rm-yes', d).addEventListener('click', (e) => busy(e.target, async () => {
    try {
      const r = await api.del(`/api/bodega/items/${it.id}`);
      toast(r.archived ? `"${it.name}" quedó dado de baja (tiene historial, se conserva).` : `"${it.name}" eliminado.`);
      closeDrawer(); reload();
    } catch (err) { showError(err); }
  }));
}

// ───── Entregas (trazabilidad) ─────
function entregas(body, v, reload) {
  mount(body, html`<section class="panel"><h2>🔎 Trazabilidad de entregas por técnico</h2>
    <form class="filters" id="tr-f" style="flex-wrap:wrap">
      <input id="tr-q" type="search" placeholder="Nombre o RUT del técnico" aria-label="Buscar técnico" style="min-width:200px">
      <select id="tr-item" aria-label="Artículo"><option value="">Todos los artículos</option>${v.items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select>
      <select id="tr-site" aria-label="Obra"><option value="">Todas las obras</option>${siteOptions()}</select>
      <label class="hint">Desde <input id="tr-from" type="date"></label><label class="hint">Hasta <input id="tr-to" type="date"></label>
      <button class="btn primary" type="submit">Buscar</button></form>
    <div id="tr-out"><p class="hint">Cargando…</p></div></section>`);
  const run = async () => {
    const qs = new URLSearchParams(Object.entries({ q: $('#tr-q', body).value.trim(), item: $('#tr-item', body).value, site: $('#tr-site', body).value, from: $('#tr-from', body).value, to: $('#tr-to', body).value }).filter(([, x]) => x)).toString();
    let t; try { t = await api.get(`/api/epp/trace${qs ? `?${qs}` : ''}`); } catch (err) { showError(err); return; }
    mount($('#tr-out', body), html`${kpis([['Entregas', t.totals.deliveries], ['Unidades', t.totals.units], ['Técnicos', t.totals.workers], ['Sin firma', t.totals.unsigned, t.totals.unsigned ? 'var(--crit)' : '']])}
      <div class="actions" style="flex-wrap:wrap;margin-bottom:8px"><a class="btn small" href="/api/reports/epp-bitacora${qs ? `?${qs}` : ''}" target="_blank" rel="noopener">📄 Bitácora firmada (PDF)</a><a class="btn small" href="/api/reports/epp-bitacora?${qs ? `${qs}&` : ''}format=xlsx">⬇️ Excel</a></div>
      <div class="tw"><table><thead><tr><th>Fecha</th><th>Técnico</th><th>Artículo</th><th class="num">Cant.</th><th>Motivo</th><th>Entregó</th><th>Firma</th></tr></thead><tbody>
      ${t.rows.map((r) => html`<tr><td class="mono">${fmtDate(r.delivered_on)}</td><td>${can('people.read') ? html`<a href="#/perfil?id=${r.worker_id}">${r.worker_name}</a>` : r.worker_name}<div class="hint">${r.site_name ?? ''}</div></td><td>${r.item_name}${r.talla ? ` · T. ${r.talla}` : ''}</td>
        <td class="num">${r.quantity}</td><td>${r.motivo ?? '—'}</td><td>${r.delivered_by_name ?? '—'}</td><td>${r.signed ? pill('ok', '✍️ firmada') : pill('crit', 'sin firma')}</td></tr>`)}
      ${t.rows.length ? '' : html`<tr><td colspan="7" class="empty">Sin entregas para esta búsqueda.</td></tr>`}</tbody></table></div>`);
  };
  $('#tr-f', body).addEventListener('submit', (e) => { e.preventDefault(); run(); });
  run();
}

// ───── Compras ─────
async function compras(body, v, reload) {
  let m; try { m = (await api.get('/api/bodega/moves?kind=compra')).moves; } catch (err) { showError(err); return; }
  const month = m.filter((x) => x.moved_on.slice(0, 7) === todayISO().slice(0, 7));
  mount(body, html`${kpis([['Compras registradas', m.length], ['Gastado este mes', clp(month.reduce((n, x) => n + (x.total ?? 0), 0))], ['Unidades este mes', month.reduce((n, x) => n + x.quantity, 0)]])}
    ${v.can_write ? html`<div class="actions" style="margin-bottom:10px"><button class="btn primary" type="button" id="cp-new">🛒 + Registrar compra</button></div>` : ''}
    <section class="panel"><h2>Historial de compras</h2><div class="tw"><table><thead><tr><th>Fecha</th><th>Artículo</th><th>Talla</th><th class="num">Cant.</th><th class="num">Costo unit.</th><th class="num">Total</th><th>Proveedor · Doc.</th><th>Registró</th></tr></thead><tbody>
    ${m.map((x) => html`<tr><td class="mono">${fmtDate(x.moved_on)}</td><td>${x.item}</td><td>${x.talla ?? 'Única'}</td><td class="num">${x.quantity}</td><td class="num">${clp(x.unit_cost)}</td><td class="num"><b>${clp(x.total)}</b></td><td>${x.supplier ?? '—'}${x.doc_number ? html`<div class="hint">${x.doc_number}</div>` : ''}</td><td>${x.by_name ?? ''}</td></tr>`)}
    ${m.length ? '' : html`<tr><td colspan="8" class="empty">Aún no hay compras. Cada compra suma al stock de su talla.</td></tr>`}</tbody></table></div></section>`);
  $('#cp-new', body)?.addEventListener('click', () => openPurchase(v, [], reload));
}

export function openPurchase(v, prefill, reload) {
  const lines = prefill.length ? prefill : [{ item_id: v.items[0]?.id ?? '', talla: '', quantity: 1, unit_cost: '' }];
  const d = openDrawer(html`${closeButton}<h3>🛒 Registrar compra</h3>
    <form class="form" id="pu-f">
      <div class="row2"><label>Proveedor<input id="pu-sup" maxlength="120" placeholder="Ej: Comercial Seguridad SpA"></label><label>N° factura o guía<input id="pu-doc" maxlength="60"></label></div>
      <label>Fecha<input id="pu-date" type="date" value="${todayISO()}"></label>
      <div id="pu-lines"></div>
      <button class="btn small" type="button" id="pu-add">+ Otra línea</button>
      <p style="font-size:18px;margin:10px 0">Total: <b id="pu-total">$0</b></p>
      <button class="btn primary" type="submit">Guardar compra</button></form>`);
  const box = $('#pu-lines', d);
  const row = (l) => { const r = document.createElement('div'); r.className = 'row2'; r.style.cssText = 'grid-template-columns:2fr 1fr 1fr 1.3fr auto;align-items:end;border-bottom:1px dashed var(--line);padding-bottom:8px;margin-bottom:8px';
    mount(r, html`<label>Artículo<select data-k="item_id">${v.items.map((i) => html`<option value="${i.id}" ${i.id === l.item_id ? 'selected' : ''}>${i.name}</option>`)}</select></label>
      <label>Talla<input data-k="talla" value="${l.talla ?? ''}" maxlength="20" placeholder="Única"></label>
      <label>Cantidad<input data-k="quantity" type="number" min="1" value="${l.quantity ?? 1}"></label>
      <label>Costo unit. ($)<input data-k="unit_cost" type="number" min="0" value="${l.unit_cost ?? ''}"></label>
      <button class="btn small" type="button" data-del aria-label="Quitar línea">✕</button>`);
    box.append(r); };
  lines.forEach(row);
  const read = () => [...box.children].map((r) => Object.fromEntries([...r.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x.value])));
  const total = () => { $('#pu-total', d).textContent = clp(read().reduce((n, l) => n + (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0), 0)); };
  box.addEventListener('input', total); total();
  box.addEventListener('click', (e) => { if (e.target.closest('[data-del]') && box.children.length > 1) { e.target.closest('.row2').remove(); total(); } });
  $('#pu-add', d).addEventListener('click', () => row({ item_id: v.items[0]?.id }));
  $('#pu-f', d).addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button[type=submit]'), async () => {
      try {
        const r = await api.post('/api/bodega/purchases', { supplier: $('#pu-sup', d).value.trim() || undefined, doc_number: $('#pu-doc', d).value.trim() || undefined, moved_on: $('#pu-date', d).value, lines: read().map((l) => ({ ...l, talla: l.talla.trim() || undefined, unit_cost: l.unit_cost === '' ? undefined : l.unit_cost })) });
        toast(`Compra registrada: ${r.lines} línea(s), ${clp(r.total)}.`); closeDrawer(); reload();
      } catch (err) { showError(err); }
    });
  });
}

// ───── Ajustes ─────
async function ajustes(body, v, reload) {
  let m; try { m = (await api.get('/api/bodega/moves?kind=ajuste')).moves; } catch (err) { showError(err); return; }
  mount(body, html`${v.can_write ? html`<section class="panel" style="margin-bottom:12px"><h2>Nuevo ajuste de stock</h2>
      <form class="form" id="aj-f"><div class="row2" style="grid-template-columns:2fr 1fr 1fr"><label>Artículo<select id="aj-item">${v.items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select></label>
        <label>Talla<input id="aj-talla" maxlength="20" placeholder="Única"></label><label>Cantidad (+ entra / − sale)<input id="aj-qty" type="number" required placeholder="-2"></label></div>
        <div class="row2"><label>Motivo<select id="aj-reason">${v.adjust_reasons.map((r) => html`<option>${r}</option>`)}</select></label><label>Detalle (opcional)<input id="aj-note" maxlength="200"></label></div>
        <button class="btn primary" type="submit">Registrar ajuste</button></form></section>` : ''}
    <section class="panel"><h2>Historial de ajustes</h2><div class="tw"><table><thead><tr><th>Fecha</th><th>Artículo</th><th>Talla</th><th class="num">Cant.</th><th>Motivo</th><th>Registró</th></tr></thead><tbody>
    ${m.map((x) => html`<tr><td class="mono">${fmtDate(x.moved_on)}</td><td>${x.item}</td><td>${x.talla ?? 'Única'}</td><td class="num"><b style="color:${x.quantity < 0 ? 'var(--crit)' : '#2fbf8f'}">${x.quantity > 0 ? '+' : ''}${x.quantity}</b></td><td>${x.note ?? ''}</td><td>${x.by_name ?? ''}</td></tr>`)}
    ${m.length ? '' : html`<tr><td colspan="6" class="empty">Sin ajustes. Úsalos para conteos de inventario, mermas o pérdidas.</td></tr>`}</tbody></table></div></section>`);
  $('#aj-f', body)?.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => { try { await api.post('/api/bodega/adjustments', { item_id: $('#aj-item', body).value, talla: $('#aj-talla', body).value.trim() || undefined, quantity: $('#aj-qty', body).value, reason: $('#aj-reason', body).value, note: $('#aj-note', body).value.trim() || undefined }); toast('Ajuste registrado.'); reload(); } catch (err) { showError(err); } });
  });
}

// ───── Necesidad de compra ─────
async function necesidad(body, v, reload, days = 30) {
  let n; try { n = (await api.get(`/api/bodega/needs?days=${days}`)).needs; } catch (err) { showError(err); return; }
  const buy = n.filter((x) => x.buy > 0);
  const missing = [...new Set(n.flatMap((x) => x.missing_size))];
  mount(body, html`<section class="panel"><h2>🧮 ¿Qué hay que comprar?</h2>
    <p class="hint">Calculado solo: recambios que vencen en los próximos días (según la vida útil) y artículos "para todo el personal" que alguien aún no recibe, por la talla de cada trabajador, menos lo que ya hay en bodega.</p>
    <div class="actions" style="margin:6px 0 10px">${[15, 30, 60, 90].map((d) => html`<button class="btn small ${d === days ? 'primary' : ''}" type="button" data-days="${d}">Próximos ${d} días</button>`)}</div>
    ${kpis([['Artículos a comprar', buy.length], ['Unidades', buy.reduce((s, x) => s + x.buy, 0)], ['Costo estimado', clp(buy.reduce((s, x) => s + (x.est_cost ?? 0), 0))], ['Sin talla en la ficha', missing.length, missing.length ? '#c96f0c' : '']])}
    ${missing.length ? html`<div class="banner" role="note"><span>👕 ${missing.length} trabajador(es) sin talla registrada para lo que necesitan: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? '…' : ''}. Complétalas en la pestaña "Tallas del personal".</span></div>` : ''}
    <div class="tw"><table><thead><tr><th>Artículo</th><th>Por talla (necesita / hay / comprar)</th><th class="num">Comprar</th><th class="num">Estimado</th><th>Motivo</th></tr></thead><tbody>
    ${n.map((x) => html`<tr><td><b>${x.item}</b><div class="hint">${v.categories[x.category]}</div></td><td>${x.rows.map((r) => html`<span class="pill ${r.buy ? 'warn' : 'ok'}" style="margin:2px">${r.talla}: ${r.need} / ${r.stock} / <b>${r.buy}</b></span>`)}</td>
      <td class="num"><b>${x.buy}</b></td><td class="num">${clp(x.est_cost)}</td><td class="hint">${x.reasons.recambio ? `${x.reasons.recambio} recambio(s)` : ''}${x.reasons.recambio && x.reasons.nuevo ? ' · ' : ''}${x.reasons.nuevo ? `${x.reasons.nuevo} sin entrega` : ''}</td></tr>`)}
    ${n.length ? '' : html`<tr><td colspan="5" class="empty">Nada pendiente para este periodo. Define la vida útil de cada artículo o márcalo "para todo el personal" para que se calcule.</td></tr>`}</tbody></table></div>
    ${buy.length && v.can_write ? html`<div class="actions" style="margin-top:10px"><button class="btn primary" type="button" id="nd-buy">🛒 Crear compra con esto</button></div>` : ''}</section>`);
  body.querySelectorAll('[data-days]').forEach((b) => b.addEventListener('click', () => necesidad(body, v, reload, Number(b.dataset.days))));
  $('#nd-buy', body)?.addEventListener('click', () => {
    const items = new Map(v.items.map((i) => [i.id, i]));
    openPurchase(v, buy.flatMap((x) => x.rows.filter((r) => r.buy > 0).map((r) => ({ item_id: x.item_id, talla: r.talla === 'ÚNICA' ? '' : r.talla, quantity: r.buy, unit_cost: items.get(x.item_id)?.unit_cost ?? '' }))), reload);
  });
}

// ───── Tallas del personal ─────
async function tallas(body, v, reload) {
  let s; try { s = await api.get('/api/bodega/sizes'); } catch (err) { showError(err); return; }
  const keys = Object.entries(s.kinds);
  const done = s.workers.filter((w) => keys.every(([k]) => w.sizes[k])).length;
  const write = v.can_write || can('people.write');
  mount(body, html`<section class="panel"><h2>👕 Tallas del personal <b>${done}/${s.workers.length} completas</b></h2>
    <p class="hint">Con las tallas registradas, cada entrega toma la talla sola y la necesidad de compra sale por talla.</p>
    <div class="tw"><table><thead><tr><th>Trabajador</th>${keys.map(([, l]) => html`<th>${l}</th>`)}<th></th></tr></thead><tbody>
    ${s.workers.map((w) => html`<tr data-w="${w.id}"><td><b>${w.full_name}</b><div class="hint">${w.job_title ?? ''}${w.site_name ? ` · ${w.site_name}` : ''}</div></td>
      ${keys.map(([k]) => html`<td><input data-k="${k}" value="${w.sizes[k] ?? ''}" maxlength="12" style="width:64px;text-transform:uppercase" ${write ? '' : 'disabled'} aria-label="${k} de ${w.full_name}"></td>`)}
      <td>${write ? html`<button class="btn small" type="button" data-save="${w.id}">Guardar</button>` : ''}</td></tr>`)}
    ${s.workers.length ? '' : html`<tr><td colspan="${keys.length + 2}" class="empty">Sin trabajadores activos.</td></tr>`}</tbody></table></div></section>`);
  body.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', () => {
    const tr = b.closest('tr');
    const data = Object.fromEntries([...tr.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x.value.trim()]));
    busy(b, async () => { try { await api.put(`/api/workers/${b.dataset.save}/sizes`, data); toast('Tallas guardadas.'); } catch (err) { showError(err); } });
  }));
}

// ───── Informe ─────
async function informe(body, v, reload, range = null) {
  const today = todayISO();
  const r0 = range ?? { from: `${today.slice(0, 7)}-01`, to: today };
  let r; try { r = await api.get(`/api/bodega/report?from=${r0.from}&to=${r0.to}`); } catch (err) { showError(err); return; }
  const t = r.totals; const qs = `from=${r.from}&to=${r.to}`;
  const max = Math.max(1, ...r.months.map((m) => m.spent));
  mount(body, html`<section class="panel"><h2>📊 Informe de bodega</h2>
    <form class="filters" id="in-f" style="flex-wrap:wrap"><label class="hint">Desde <input id="in-from" type="date" value="${r.from}"></label><label class="hint">Hasta <input id="in-to" type="date" value="${r.to}"></label><button class="btn primary" type="submit">Ver</button>
      <a class="btn" href="/api/reports/bodega?${qs}" target="_blank" rel="noopener">📄 PDF</a><a class="btn" href="/api/reports/bodega?${qs}&format=xlsx">⬇️ Excel</a></form>
    ${kpis([['Comprado', clp(t.spent)], ['Unidades compradas', t.bought_units], ['Entregado (salidas)', `${t.delivered_units} u.`], ['Costo entregado', clp(t.delivered_cost)], ['Ajustes', t.adjust_units], ['Stock valorizado', clp(t.stock_value)]])}
    ${r.months.length ? html`<h3>Gasto en compras por mes</h3><div class="kp-bars" style="max-width:${Math.max(220, r.months.length * 90)}px">${r.months.map((m) => html`<div class="kp-col" title="${m.month}: ${clp(m.spent)}"><span class="kp-v">${clp(m.spent)}</span><i style="height:${Math.round((m.spent / max) * 100)}%;background:var(--accent)"></i><span class="kp-m">${m.month.slice(5)}/${m.month.slice(2, 4)}</span></div>`)}</div>` : ''}
    <h3>Salidas por artículo</h3><div class="tw"><table><thead><tr><th>Artículo</th><th class="num">Unidades</th><th class="num">Trabajadores</th><th class="num">Costo</th></tr></thead><tbody>
      ${r.outs.map((o) => html`<tr><td>${o.item}</td><td class="num">${o.units}</td><td class="num">${o.workers}</td><td class="num">${clp(o.cost)}</td></tr>`)}${r.outs.length ? '' : html`<tr><td colspan="4" class="empty">Sin entregas en el periodo.</td></tr>`}</tbody></table></div>
    <h3>Salidas por trabajador</h3><div class="tw"><table><thead><tr><th>Trabajador</th><th class="num">Unidades</th><th class="num">Costo</th></tr></thead><tbody>
      ${r.by_worker.slice(0, 30).map((w) => html`<tr><td>${w.full_name}</td><td class="num">${w.units}</td><td class="num">${clp(w.cost)}</td></tr>`)}${r.by_worker.length ? '' : html`<tr><td colspan="3" class="empty">Sin entregas en el periodo.</td></tr>`}</tbody></table></div>
    </section>`);
  $('#in-f', body).addEventListener('submit', (e) => { e.preventDefault(); informe(body, v, reload, { from: $('#in-from', body).value, to: $('#in-to', body).value }); });
}
