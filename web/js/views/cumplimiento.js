// Matriz legal, EPP e inventario, y ausentismo laboral.
import { $, html, mount, fmtDate, todayISO } from '../util.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask } from '../delete.js';
import { pageHead, siteOptions } from './shared.js';
import { openEppDelivery } from '../epp-delivery.js';
import { ring } from './programas.js';

const clp = (n) => `$${Math.round(n ?? 0).toLocaleString('es-CL')}`;
const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mlab = (ym) => `${MON[Number(ym.slice(5)) - 1]} ${ym.slice(2, 4)}`;

// ───────── Matriz legal ─────────
// Matriz de Requisitos Legales y otros requisitos: ~170 requisitos por artículo, agrupados por norma.
// Para que la página sea liviana, cada norma se dibuja recién al abrirla y el texto del requisito va plegado.
const LST = { sin_evaluar: ['Sin evaluar', 'info'], en_proceso: ['En proceso', 'warn'], cumple: ['Cumple', 'ok'], no_cumple: ['No cumple', 'crit'], no_aplica: ['No aplica', 'mute'] };
const lg = { raw: '', q: '', norma: '', estado: '', ambito: '', aplica: 'si', open: new Set(), all: false };
const LEGAL_CSS = `
.lg-filters{display:grid;grid-template-columns:2fr repeat(4,1fr);gap:8px;margin:0 0 12px}
.lg-filters input,.lg-filters select{width:100%;min-width:0}
@media (max-width:760px){.lg-filters{grid-template-columns:1fr 1fr}.lg-filters .lg-q{grid-column:1/-1}}
.lg-norma{border:1px solid var(--line);border-radius:8px;background:var(--surface);margin-bottom:8px}
.lg-norma>summary{list-style:none;cursor:pointer;display:flex;gap:10px;align-items:center;padding:10px 14px;flex-wrap:wrap}
.lg-norma>summary::-webkit-details-marker{display:none}
.lg-norma>summary::before{content:'▸';color:var(--muted);transition:transform .15s}
.lg-norma[open]>summary::before{transform:rotate(90deg)}
.lg-norma>summary b{font:700 15px var(--f-display);flex:1;min-width:160px}
.lg-bar{width:90px;height:6px;border-radius:3px;background:var(--surface-2);overflow:hidden}.lg-bar i{display:block;height:100%;background:var(--ok)}
.lg-rows{border-top:1px solid var(--line)}
.lg-row{display:grid;grid-template-columns:34px 1fr auto;gap:10px;padding:9px 14px;border-bottom:1px solid var(--line);align-items:start}
.lg-row:last-child{border-bottom:0}.lg-row.off{opacity:.62}
.lg-n{font:500 11px var(--f-mono);color:var(--muted);padding-top:3px}
.lg-t{font-size:13.5px}.lg-t b{font-weight:600}
.lg-tags{display:inline-flex;gap:4px;flex-wrap:wrap;vertical-align:middle;margin-left:4px}
.lg-req{margin-top:3px}.lg-req>summary{cursor:pointer;font-size:12px;color:var(--accent);width:max-content}
.lg-req p{margin:6px 0 2px;font-size:13px;line-height:1.45}
.lg-meta{font-size:12px;color:var(--muted);margin-top:3px}
.lg-act{display:flex;flex-direction:column;gap:6px;align-items:flex-end;min-width:130px}
.lg-act select{font-size:12.5px;padding:4px 6px;max-width:150px}
.lg-act .lg-btns{display:flex;gap:6px}
@media (max-width:640px){.lg-row{grid-template-columns:1fr}.lg-n{display:none}.lg-act{flex-direction:row;align-items:center;flex-wrap:wrap;min-width:0}}
.lg-sub{margin-left:26px}
`;
function legalCss() {
  if (document.getElementById('legal-css')) return;
  const st = document.createElement('style'); st.id = 'legal-css'; st.textContent = LEGAL_CSS; document.head.appendChild(st);
}

const matches = (i) => {
  if (lg.norma && i.norma !== lg.norma) return false;
  if (lg.ambito && i.ambito !== lg.ambito) return false;
  if (lg.aplica === 'si' && !i.applies) return false;
  if (lg.aplica === 'no' && i.applies) return false;
  if (lg.estado === 'vencido' ? !i.overdue : lg.estado === 'auto' ? !i.auto_status : lg.estado && i.status !== lg.estado) return false;
  if (lg.q) {
    const hay = `${i.norma} ${i.articulo} ${i.titulo} ${i.requisito} ${i.grupo} ${i.owner ?? ''} ${i.plan ?? ''}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!lg.q.split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
};

function rowTpl(i, write) {
  const [lbl, cls] = LST[i.status];
  return html`<div class="lg-row ${i.applies ? '' : 'off'}" data-key="${i.key}">
    <span class="lg-n">${i.n}</span>
    <div><div class="lg-t"><b>${i.articulo}</b> · ${i.titulo}<span class="lg-tags">${i.ambito === 'MA' ? html`<span class="pill info">MA</span>` : ''}${i.auto_status ? html`<span class="pill ok" title="${i.auto.evidence}">✓ verificado en Prevenzo</span>` : ''}${i.overdue ? html`<span class="pill crit">vencido</span>` : ''}${i.applies ? '' : html`<span class="pill mute">no aplica al perfil</span>`}</span></div>
      <details class="lg-req"><summary>ver requisito</summary><p>${i.requisito}</p><p class="hint">Evidencia esperada: ${i.expected}${i.auto ? ` · En Prevenzo: ${i.auto.evidence}` : ''}</p></details>
      ${i.owner || i.due_on || i.plan || i.evidence ? html`<div class="lg-meta">${[i.plan ? `Plan: ${i.plan}` : '', i.owner ? `Responsable: ${i.owner}` : '', i.due_on ? `Término: ${fmtDate(i.due_on)}` : '', i.evidence ? `Evidencia: ${i.evidence}` : ''].filter(Boolean).join(' · ')}</div>` : ''}</div>
    <div class="lg-act">${write ? html`<select data-st aria-label="Estado de ${i.articulo} ${i.titulo}">${Object.entries(LST).map(([k, [l]]) => html`<option value="${k}" ${i.status === k ? 'selected' : ''}>${k === 'sin_evaluar' ? 'Sin evaluar' : l}${k === 'cumple' && i.auto_status ? ' (auto)' : ''}</option>`)}</select>` : html`<span class="pill ${cls}">${lbl}</span>`}
      <span class="lg-btns">${write ? html`<button class="btn small" type="button" data-edit>Detalle</button>` : ''}${i.link ? html`<a class="btn small" href="${i.link}" title="${i.link_label}">Ir →</a>` : ''}</span></div>
  </div>`;
}

export const legal = {
  async render(el, keep = null) {
    legalCss();
    const v = keep ?? await api.get('/api/legal');
    const write = can('config.write');
    const s = v.summary;
    const color = s.pct >= 85 ? 'var(--ok)' : s.pct >= 60 ? 'var(--warn)' : 'var(--crit)';
    const exp = lg.all ? '?todos=1' : '';
    mount(el, html`
      ${pageHead('Matriz legal', 'Matriz de Requisitos Legales y otros requisitos: lo que exige cada artículo, si aplica a tu empresa y cómo vas', html`
        ${write ? html`<button class="btn" type="button" id="lg-prof">⚙️ Perfil de la empresa</button><button class="btn" type="button" id="lg-meta">Código ${v.meta.code} · v${v.meta.version}</button>` : ''}
        <a class="btn" href="/api/legal/report${exp}" target="_blank" rel="noopener">Imprimir / PDF</a><a class="btn primary" href="/api/legal/excel${exp}">Descargar Excel</a>`)}
      <section class="panel kp-hero">${ring(s.pct, color, 120, 'cumplimiento')}
        <div><h2 style="margin:0 0 6px">${s.applicable} de ${s.total} requisitos te aplican</h2>
          <div class="kp-strip"><div><b>${s.cumple}</b><span>cumplen${s.auto ? ` (${s.auto} verificados solos)` : ''}</span></div><div><b>${s.en_proceso}</b><span>en proceso</span></div><div><b style="color:${s.no_cumple ? 'var(--crit)' : 'inherit'}">${s.no_cumple}</b><span>no cumplen</span></div><div><b>${s.sin_evaluar}</b><span>sin evaluar</span></div><div><b style="color:${s.vencidos ? 'var(--crit)' : 'inherit'}">${s.vencidos}</b><span>vencidos (fecha de término)</span></div></div>
          <p class="hint" style="margin-top:8px">Dotación considerada: ${v.profile.workers} personas${v.profile.mineria ? ' · faena minera' : ''}. Lo que aplica sale del perfil de la empresa (se comparte con el filtro del DS 44). Matriz referencial: verifica la vigencia en bcn.cl/leychile.
          <label style="display:inline-flex;gap:6px;align-items:center;margin-left:6px"><input type="checkbox" id="lg-all" ${lg.all ? 'checked' : ''}> exportar también lo que no aplica</label></p></div></section>
      <div class="lg-filters" role="search">
        <input class="lg-q" type="search" id="lg-q" placeholder="Buscar: artículo, palabra, responsable…" value="${lg.raw}" aria-label="Buscar requisito">
        <select id="lg-norma" aria-label="Norma"><option value="">Todas las normas</option>${v.normas.filter((n) => n.total).map((n) => html`<option value="${n.name}" ${lg.norma === n.name ? 'selected' : ''}>${n.name}</option>`)}</select>
        <select id="lg-estado" aria-label="Estado"><option value="">Todos los estados</option>${Object.entries(LST).map(([k, [l]]) => html`<option value="${k}" ${lg.estado === k ? 'selected' : ''}>${l}</option>`)}<option value="vencido" ${lg.estado === 'vencido' ? 'selected' : ''}>Vencidos</option><option value="auto" ${lg.estado === 'auto' ? 'selected' : ''}>Verificados en Prevenzo</option></select>
        <select id="lg-ambito" aria-label="Ámbito"><option value="">SST y MA</option><option value="SST" ${lg.ambito === 'SST' ? 'selected' : ''}>Solo SST</option><option value="MA" ${lg.ambito === 'MA' ? 'selected' : ''}>Solo medio ambiente</option></select>
        <select id="lg-aplica" aria-label="Aplica"><option value="si" ${lg.aplica === 'si' ? 'selected' : ''}>Me aplican</option><option value="no" ${lg.aplica === 'no' ? 'selected' : ''}>No me aplican</option><option value="" ${lg.aplica === '' ? 'selected' : ''}>Todas</option></select>
      </div>
      <div id="lg-list"></div>`);
    paintList(el, v, write);
    const refilter = () => {
      lg.raw = $('#lg-q', el).value;
      lg.q = lg.raw.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
      lg.norma = $('#lg-norma', el).value; lg.estado = $('#lg-estado', el).value; lg.ambito = $('#lg-ambito', el).value; lg.aplica = $('#lg-aplica', el).value;
      paintList(el, v, write);
    };
    let t = null;
    $('#lg-q', el).addEventListener('input', () => { clearTimeout(t); t = setTimeout(refilter, 180); });
    for (const id of ['#lg-norma', '#lg-estado', '#lg-ambito', '#lg-aplica']) $(id, el).addEventListener('change', refilter);
    $('#lg-all', el).addEventListener('change', (e) => { lg.all = e.target.checked; legal.render(el, v); });
    $('#lg-prof', el)?.addEventListener('click', () => openLegalProfile(v, () => legal.render(el)));
    $('#lg-meta', el)?.addEventListener('click', () => openLegalMeta(v, () => legal.render(el)));
    const reload = async () => { const y = window.scrollY; await legal.render(el); window.scrollTo(0, y); };
    el.onchange = async (e) => {
      const sel = e.target.closest('[data-st]');
      if (!sel) return;
      const key = sel.closest('[data-key]').dataset.key;
      sel.disabled = true;
      try { await api.put(`/api/legal/items/${key}`, { status: sel.value }); toast('Estado guardado.'); await reload(); } catch (err) { sel.disabled = false; showError(err); }
    };
    el.onclick = (e) => {
      const b = e.target.closest('[data-edit]');
      if (b) openLegalItem(v.items.find((i) => i.key === b.closest('[data-key]').dataset.key), reload);
    };
  },
};

// Dibuja las normas plegadas; las filas de cada norma se crean al abrirla.
function paintList(el, v, write) {
  const list = $('#lg-list', el);
  const shown = v.items.filter(matches);
  const filtered = Boolean(lg.q || lg.estado || lg.norma || lg.ambito);
  const groups = v.normas.map((n) => ({ ...n, rows: shown.filter((i) => i.norma === n.name) })).filter((g) => g.rows.length);
  const autoOpen = filtered && shown.length <= 40;
  mount(list, html`${groups.map((g) => html`<details class="lg-norma" data-norma="${g.name}" ${autoOpen || lg.open.has(g.name) ? 'open' : ''}>
      <summary><b>${g.name}</b><span class="hint">${g.rows.length} requisito(s)${g.applicable ? ` · ${g.cumple} de ${g.applicable} cumplen` : ' · no aplica'}</span>${g.applicable ? html`<span class="lg-bar" aria-hidden="true"><i style="width:${Math.round((100 * g.cumple) / g.applicable)}%"></i></span>` : ''}</summary>
      <div class="lg-rows"></div></details>`)}
    ${groups.length ? '' : html`<div class="panel empty"><p>Ningún requisito coincide con los filtros.</p></div>`}`);
  const fill = (d) => { const box = $('.lg-rows', d); if (!box.childElementCount) mount(box, html`${groups.find((g) => g.name === d.dataset.norma).rows.map((i) => rowTpl(i, write))}`); };
  for (const d of list.querySelectorAll('details.lg-norma')) {
    if (d.open) fill(d);
    d.addEventListener('toggle', () => { if (d.open) { lg.open.add(d.dataset.norma); fill(d); } else lg.open.delete(d.dataset.norma); });
  }
}

function openLegalProfile(v, onDone) {
  const p = v.profile;
  const main = v.questions.filter((q) => !q.dep);
  const subs = v.questions.filter((q) => q.dep);
  const drawer = openDrawer(html`${closeButton}<h3>Perfil de la empresa</h3>
    <p class="hint">Con estas respuestas se decide qué requisitos aplican. Las marcadas con <b>DS 44</b> se comparten con el filtro del DS 44: respóndelas en cualquiera de los dos lados. Trabajadores activos registrados: ${p.workers_counted}.</p>
    <form class="form" id="pf">${main.map((q) => html`<label class="check"><input type="checkbox" name="${q.key}" ${p[q.key] ? 'checked' : ''}> ${q.text}${q.shared ? html` <span class="pill info">DS 44</span>` : ''}</label>
      ${q.key === 'mineria' ? html`<div id="pf-mina" class="lg-sub" ${p.mineria ? '' : 'hidden'}><p class="hint" style="margin:0 0 4px">Tipo de faena minera (DS 132):</p>${subs.map((x) => html`<label class="check"><input type="checkbox" name="${x.key}" ${p[x.key] ? 'checked' : ''}> ${x.text}</label>`)}</div>` : ''}`)}
      <label>Dotación real total (si no están todos registrados)<input name="workers_override" type="number" min="1" value="${p.workers_override ?? ''}" placeholder="${p.workers_counted}"></label>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  const f = $('#pf', drawer);
  f.elements.mineria?.addEventListener('change', (e) => { $('#pf-mina', drawer).hidden = !e.target.checked; });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries(v.questions.map((q) => [q.key, Boolean(f.elements[q.key]?.checked)]));
    body.workers_override = f.elements.workers_override.value || null;
    busy($('button[type=submit]', f), async () => { try { await api.put('/api/legal/profile', body); toast('Perfil guardado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}

function openLegalMeta(v, onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>Encabezado de la matriz</h3><p class="hint">Aparece en el Excel y en el PDF, junto al nombre y logo de la empresa y la fecha de emisión.</p>
    <form class="form" id="mf"><div class="row2"><label>Código del documento<input name="code" maxlength="30" value="${v.meta.code}"></label><label>Versión<input name="version" maxlength="12" value="${v.meta.version}"></label></div>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#mf', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    busy($('button', e.target), async () => { try { await api.put('/api/legal/meta', { code: f.code.value, version: f.version.value }); toast('Encabezado guardado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}

function openLegalItem(i, onDone) {
  const drawer = openDrawer(html`${closeButton}<span class="pill info">${i.grupo}</span> <span class="pill mute">${i.ambito}</span>
    <h3>${i.norma} · ${i.articulo}</h3><p><b>${i.titulo}.</b> ${i.requisito}</p>
    <p class="hint">Evidencia esperada: ${i.expected}${i.nota ? ` · Nota interna: ${i.nota}` : ''}</p>
    ${i.auto ? html`<p class="hint">${i.auto.done ? '✓' : '•'} En Prevenzo: ${i.auto.evidence}${i.auto_status ? ' (se marca Cumple automáticamente mientras no elijas otro estado)' : ''}</p>` : ''}
    <form class="form" id="it"><label>Estado de cumplimiento<select name="status">${Object.entries(LST).map(([k, [l]]) => html`<option value="${k}" ${(i.manual ? i.status : 'sin_evaluar') === k ? 'selected' : ''}>${k === 'sin_evaluar' && i.auto_status ? 'Automático (Cumple)' : l}</option>`)}</select></label>
      <label>Evidencia (documento, registro o enlace)<input name="evidence" maxlength="500" value="${i.evidence ?? ''}" placeholder="${i.expected}"></label>
      <label>Plan de acción (actividades para asegurar el cumplimiento)<textarea name="plan" rows="2" maxlength="1000">${i.plan ?? ''}</textarea></label>
      <label>Responsable de las actividades<input name="owner" maxlength="160" value="${i.owner ?? ''}"></label>
      <div class="row2"><label>Inicio<input name="start_on" type="date" value="${i.start_on ?? ''}"></label><label>Término<input name="due_on" type="date" value="${i.due_on ?? ''}"></label></div>
      <label>Recursos que se requieren<input name="resources" maxlength="500" value="${i.resources ?? ''}"></label>
      <label>Observación<textarea name="notes" rows="2" maxlength="1000">${i.notes ?? ''}</textarea></label>
      <button class="btn primary" type="submit">Guardar</button>${i.link ? html` <a class="btn" href="${i.link}">Ir a ${i.link_label}</a>` : ''}</form>`);
  $('#it', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const body = { status: f.status.value, evidence: f.evidence.value, plan: f.plan.value, owner: f.owner.value, start_on: f.start_on.value || null, due_on: f.due_on.value || null, resources: f.resources.value, notes: f.notes.value };
    busy($('button', e.target), async () => { try { await api.put(`/api/legal/items/${i.key}`, body); toast('Guardado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}

// ───────── EPP e inventario ─────────
export const epp = {
  async render(el) {
    const v = await api.get('/api/epp');
    const low = v.items.filter((i) => i.low);
    const maxCost = Math.max(1, ...v.months.map((m) => m.cost || m.units));
    mount(el, html`
      ${pageHead('EPP e inventario', 'Stock, compras, entregas firmadas y recambios por vida útil', html`${can('people.write') ? html`<button class="btn primary" type="button" id="ep-give">🦺 + Entregar EPP</button><button class="btn" type="button" id="ep-buy">+ Registrar compra o ajuste</button>` : ''}`)}
      ${low.length ? html`<div class="banner" role="alert"><span>⚠️ Stock bajo: ${low.map((i) => `${i.name} (${i.stock})`).join(', ')}.</span></div>` : ''}
      <section class="panel" style="margin-bottom:12px" id="ep-trace"><h2>🔎 Trazabilidad de entregas por técnico</h2>
        <form class="filters" id="tr-f" style="flex-wrap:wrap">
          <input id="tr-q" type="search" placeholder="Nombre o RUT del técnico" aria-label="Buscar técnico" style="min-width:200px">
          <select id="tr-item" aria-label="Elemento"><option value="">Todos los elementos</option>${v.items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select>
          <select id="tr-site" aria-label="Obra"><option value="">Todas las obras</option>${siteOptions()}</select>
          <label class="hint">Desde <input id="tr-from" type="date"></label><label class="hint">Hasta <input id="tr-to" type="date"></label>
          <button class="btn primary" type="submit">Buscar</button>
        </form>
        <div id="tr-out"><p class="hint">Cargando…</p></div>
      </section>
      <div style="display:flex;flex-direction:column;gap:12px">
        <section class="panel"><h2>Inventario</h2><div class="tw"><table><thead><tr><th>Elemento</th><th class="num">Stock</th><th class="num">Entregado este mes</th><th class="num">Vida útil</th><th class="num">Costo unit.</th><th></th></tr></thead><tbody>
          ${v.items.map((i) => html`<tr><td>${i.name}</td><td class="num">${i.tracked ? html`<b style="color:${i.low ? 'var(--crit)' : 'inherit'}">${i.stock}</b>${i.min_stock !== null ? html`<div class="hint">mín. ${i.min_stock}</div>` : ''}` : html`<span class="hint">sin control</span>`}</td>
            <td class="num">${i.delivered_month}</td><td class="num">${i.life_days ? `${i.life_days} días` : '—'}</td><td class="num">${i.unit_cost ? clp(i.unit_cost) : '—'}</td>
            <td>${can('config.write') ? html`<button class="btn small" type="button" data-cfg="${i.id}">Ajustes</button>` : ''}</td></tr>`)}
        </tbody></table></div><p class="hint">El stock empieza a controlarse con la primera compra registrada; cada entrega firmada (en Personas) lo descuenta. Los elementos se agregan en Configuración → Documentos y EPP.</p></section>
        <section class="panel"><h2>Recambios por vencer <b>${v.due.length}</b></h2><div class="list">
          ${v.due.map((d) => html`<div class="item" style="cursor:default"><span><span class="t">${d.full_name}</span><br><span class="m">${d.item} · entregado ${fmtDate(d.last)}${d.site_name ? ` · ${d.site_name}` : ''}</span></span><span class="r"><span class="pill ${d.due_on < todayISO() ? 'crit' : 'warn'}">${d.due_on < todayISO() ? 'vencido' : 'vence'} ${fmtDate(d.due_on)}</span></span></div>`)}
          ${v.due.length ? '' : html`<p class="empty">Sin recambios pendientes. Define la vida útil de cada elemento para calcularlos.</p>`}</div></section>
      </div>
      <section class="panel" style="margin-top:12px"><h2>Entregas por mes</h2>
        ${v.months.length ? html`<div class="kp-bars" style="max-width:${Math.max(200, v.months.length * 90)}px">${v.months.map((m) => html`<div class="kp-col" title="${m.month}: ${m.units} unidades${m.cost ? `, ${clp(m.cost)}` : ''}"><span class="kp-v">${m.cost ? clp(m.cost) : m.units}</span><i style="height:${Math.round(((m.cost || m.units) / maxCost) * 100)}%;background:var(--accent)"></i><span class="kp-m">${mlab(m.month)}</span></div>`)}</div>` : html`<p class="empty">Aún no hay entregas registradas.</p>`}
      </section>
`);
    $('#ep-buy', el)?.addEventListener('click', () => openMove(v, () => epp.render(el)));
    $('#ep-give', el)?.addEventListener('click', () => openEppDelivery({ onDone: () => epp.render(el) }));
    const trace = async () => {
      const out = $('#tr-out', el);
      const qs = new URLSearchParams(Object.entries({ q: $('#tr-q', el).value.trim(), item: $('#tr-item', el).value, site: $('#tr-site', el).value, from: $('#tr-from', el).value, to: $('#tr-to', el).value }).filter(([, x]) => x)).toString();
      let t;
      try { t = await api.get(`/api/epp/trace${qs ? `?${qs}` : ''}`); } catch (err) { showError(err); return; }
      mount(out, html`<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:8px 0;text-align:center">${[['Entregas', t.totals.deliveries], ['Unidades', t.totals.units], ['Técnicos', t.totals.workers], ['Sin firma', t.totals.unsigned]].map(([l, n]) => html`<div style="border:1px solid var(--line);border-radius:10px;padding:6px"><span class="hint" style="display:block;font-size:11px">${l}</span><b style="font-size:18px">${n}</b></div>`)}</div>
        <div class="actions" style="flex-wrap:wrap;margin-bottom:8px"><a class="btn small" href="/api/reports/epp-bitacora${qs ? `?${qs}` : ''}" target="_blank" rel="noopener">📄 Bitácora firmada (PDF)</a><a class="btn small" href="/api/reports/epp-bitacora?${qs ? `${qs}&` : ''}format=xlsx">⬇️ Excel</a></div>
        <div class="tw"><table><thead><tr><th>Fecha</th><th>Técnico</th><th>Elemento</th><th class="num">Cant.</th><th>Motivo</th><th>Entregó</th><th>Firma</th></tr></thead><tbody>
          ${t.rows.map((r) => html`<tr><td class="mono">${fmtDate(r.delivered_on)}</td><td><a href="#/perfil?id=${r.worker_id}">${r.worker_name}</a><div class="hint">${r.site_name ?? ''}</div></td><td>${r.item_name}${r.talla ? ` · T. ${r.talla}` : ''}</td>
            <td class="num">${r.quantity}</td><td>${r.motivo ?? '—'}</td><td>${r.delivered_by_name ?? '—'}</td><td>${r.signed ? html`<span class="pill ok">✍️ firmada</span>` : html`<span class="pill crit">sin firma</span>`}</td></tr>`)}
          ${t.rows.length ? '' : html`<tr><td colspan="7" class="empty">Sin entregas para esta búsqueda. Las entregas se registran con firma desde la ficha de cada trabajador (Personas).</td></tr>`}</tbody></table></div>`);
    };
    $('#tr-f', el).addEventListener('submit', (e) => { e.preventDefault(); trace(); });
    trace();
    el.onclick = (e) => { const id = e.target.dataset.cfg; if (id) openEppItem(v.items.find((i) => i.id === id), () => epp.render(el)); };
  },
};
function openMove(v, onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>Compra o ajuste de stock</h3>
    <form class="form" id="mv"><label>Elemento<select name="item">${v.items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select></label>
      <div class="row2"><label>Tipo<select name="kind"><option value="compra">Compra / entrada</option><option value="ajuste">Ajuste (inventario físico, pérdida)</option></select></label><label>Cantidad<input name="qty" type="number" required></label></div>
      <div class="row2"><label>Costo unitario $ (opcional)<input name="cost" type="number" min="0"></label><label>Fecha<input name="date" type="date" value="${todayISO()}"></label></div>
      <label>Nota<input name="note" placeholder="Ej.: Factura 1234 proveedor X"></label><p class="hint">En un ajuste usa un número negativo para descontar.</p>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#mv', drawer).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target.elements;
    busy($('button', e.target), async () => { try { await api.post('/api/epp/moves', { item_id: f.item.value, kind: f.kind.value, quantity: f.qty.value, unit_cost: f.cost.value, moved_on: f.date.value, note: f.note.value }); toast('Stock actualizado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}
function openEppItem(i, onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>${i.name}</h3><form class="form" id="ei">
    <label>Stock mínimo (alerta)<input name="min" type="number" min="0" value="${i.min_stock ?? ''}"></label>
    <label>Vida útil en días (para recambio)<input name="life" type="number" min="1" value="${i.life_days ?? ''}" placeholder="Ej.: 180 para guantes, 365 para casco"></label>
    <label>Costo unitario $<input name="cost" type="number" min="0" value="${i.unit_cost ?? ''}"></label>
    <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#ei', drawer).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target.elements;
    busy($('button', e.target), async () => { try { await api.put(`/api/epp/items/${i.id}`, { min_stock: f.min.value, life_days: f.life.value, unit_cost: f.cost.value }); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}

// ───────── Ausentismo ─────────
export const ausentismo = {
  async render(el) {
    const v = await api.get(`/api/absences${state.siteFilter ? `?site=${encodeURIComponent(state.siteFilter)}` : ''}`);
    const max = Math.max(1, ...v.by_month.map((m) => m.lost));
    const COL = { licencia_comun: '#3d5a73', accidente_trabajo: '#b3261e', accidente_trayecto: '#e8590c', enfermedad_profesional: '#9a5b00', permiso: '#2c6b3a', injustificada: '#6b4fa0', otro: '#888' };
    mount(el, html`
      ${pageHead('Ausentismo laboral', `Últimos 12 meses · dotación ${v.headcount}`, html`<a class="btn" href="/api/absences/excel">Excel</a>${can('people.write') ? html`<button class="btn primary" type="button" id="ab-new">+ Registrar ausencia</button>` : ''}`)}
      <div class="kp-strip" style="margin-bottom:12px"><div><b>${v.lost}</b><span>días perdidos</span></div><div><b>${v.avg_rate}%</b><span>tasa de ausentismo promedio</span></div>
        <div><b>${v.totals.licencia_comun}</b><span>días por licencia común</span></div><div><b>${v.totals.accidente_trabajo + v.totals.enfermedad_profesional}</b><span>días por accidentes y enf. profesionales</span></div></div>
      <section class="panel"><h2>Días perdidos por mes y causa</h2>
        <div class="kp-bars" style="height:180px">${v.by_month.map((m) => html`<div class="kp-col" title="${m.month}: ${m.lost} días · ${m.rate}%"><span class="kp-v">${m.lost || ''}</span>
          <div style="display:flex;flex-direction:column-reverse;width:70%;height:${Math.round((m.lost / max) * 100)}%">${Object.entries(m.by_cause).map(([k, n]) => html`<i style="display:block;height:${Math.round((n / m.lost) * 100)}%;background:${COL[k]}"></i>`)}</div><span class="kp-m">${mlab(m.month)}</span></div>`)}</div>
        <p class="hint">${Object.entries(v.causes).map(([k, l]) => html`<span style="white-space:nowrap;margin-right:10px"><i style="display:inline-block;width:10px;height:10px;background:${COL[k]};border-radius:2px"></i> ${l}</span>`)}</p>
        <p class="hint">Tasa de ausentismo = días perdidos ÷ (dotación × días del mes) × 100.</p></section>
      <div class="grid g2e" style="margin-top:12px">
        <section class="panel"><h2>Registros</h2><div class="list">${v.rows.map((a) => html`<div class="item" style="cursor:default"><span><span class="t">${a.full_name}</span><br><span class="m">${v.causes[a.cause]} · ${fmtDate(a.start_date)} al ${fmtDate(a.end_date)} · ${a.days} día(s)${a.license_number ? ` · licencia ${a.license_number}` : ''}</span></span>
          ${can('people.write') ? html`<span class="actions"><button class="btn small" type="button" data-del="${a.id}">Borrar</button></span>` : ''}</div>`)}${v.rows.length ? '' : html`<p class="empty">Sin ausencias registradas.</p>`}</div></section>
        <section class="panel"><h2>Mayor ausentismo</h2><div class="list">${v.top.map((t) => html`<div class="item" style="cursor:default"><span><span class="t">${t.name}</span><br><span class="m">${t.n} registro(s)</span></span><span class="r"><b>${t.days}</b> días</span></div>`)}${v.top.length ? '' : html`<p class="empty">—</p>`}</div></section>
      </div>`);
    $('#ab-new', el)?.addEventListener('click', () => openAbsence(v, () => ausentismo.render(el)));
    el.onclick = async (e) => { const id = e.target.dataset.del; if (id && await ask('Esta acción no se puede deshacer.', { title: '¿Borrar este registro?', confirmLabel: 'Borrar', danger: true })) busy(e.target, async () => { try { await api.del(`/api/absences/${id}`); ausentismo.render(el); } catch (err) { showError(err); } }); };
  },
};
async function openAbsence(v, onDone) {
  const { workers } = await api.get('/api/workers');
  const drawer = openDrawer(html`${closeButton}<h3>Registrar ausencia</h3>
    <form class="form" id="ab"><label>Trabajador<input name="q" list="ab-w" placeholder="Escribe nombre o RUT" required><datalist id="ab-w">${workers.map((w) => html`<option value="${w.full_name} · ${w.rut_fmt ?? w.rut}"></option>`)}</datalist></label>
      <label>Causa<select name="cause">${Object.entries(v.causes).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></label>
      <div class="row2"><label>Desde<input name="start" type="date" required value="${todayISO()}"></label><label>Hasta<input name="end" type="date" required value="${todayISO()}"></label></div>
      <label>N° de licencia médica (opcional)<input name="lic"></label><label>Observaciones<input name="notes"></label>
      <p class="form-error" id="ab-e"></p><button class="btn primary" type="submit">Guardar</button></form>`);
  $('#ab', drawer).addEventListener('submit', (e) => {
    e.preventDefault(); const f = e.target.elements;
    const w = workers.find((x) => `${x.full_name} · ${x.rut_fmt ?? x.rut}` === f.q.value);
    if (!w) { $('#ab-e', drawer).textContent = 'Elige un trabajador de la lista.'; return; }
    busy($('button', e.target), async () => { try { const r = await api.post('/api/absences', { worker_id: w.id, cause: f.cause.value, start_date: f.start.value, end_date: f.end.value, license_number: f.lic.value, notes: f.notes.value }); toast(`Registrado: ${r.days} día(s).`); closeDrawer(); onDone(); } catch (err) { $('#ab-e', drawer).textContent = err.message; } });
  });
}
