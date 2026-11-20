import { $, html, mount, SEVERITY, fmtDateTime, sevClass, statusClass, statusLabel, todayISO } from '../util.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { getPosition, showError, toast } from '../ui.js';
import { TileMap, project } from '../map.js';
import { pageHead } from './shared.js';
import { openFinding } from './hallazgos.js';

// Mapa GPS con dos vistas:
//  · "Todo lo reportado" (#/mapa): hallazgos, charlas, AST, inspecciones, permisos, accidentes, alertas, EPP,
//    visitas y simulacros con GPS, por capas, con agrupación, lista y el modo "Hoy en terreno".
//  · "Riesgo de hallazgos" (#/mapa?v=riesgo, y #/mapa?f=<id> desde un hallazgo): calor, zonas y comparación mensual.

const DEFAULT_CENTER = { lat: -23.65, lon: -70.4 };
const hashParams = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
let riskMap = null;
let allMap = null;
let timer = null;

export async function render(el) {
  riskMap?.destroy(); riskMap = null;
  allMap?.destroy(); allMap = null;
  clearInterval(timer); timer = null;
  injectCss();
  const q = hashParams();
  const view = q.get('f') || q.get('v') === 'riesgo' ? 'riesgo' : 'todo';
  const tabs = html`<div class="tabs" role="tablist">${[['todo', 'Todo lo reportado'], ['riesgo', 'Riesgo de hallazgos']].map(([k, l]) => html`<button role="tab" type="button" data-view="${k}" aria-selected="${view === k}">${l}</button>`)}</div>`;
  if (view === 'riesgo') await renderRisk(el, tabs);
  else await renderAll(el, tabs);
  $('.tabs', el)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (b) location.hash = b.dataset.view === 'riesgo' ? '#/mapa?v=riesgo' : '#/mapa';
  });
}

// ═════════════════════ Todo lo reportado ═════════════════════
const LAYERS = {
  hallazgos: { label: 'Hallazgos', glyph: 'H', color: '#e07a12' },
  charlas: { label: 'Charlas', glyph: 'C', color: '#2f9e5b' },
  ast: { label: 'AST', glyph: 'A', color: '#0f8a8a' },
  inspecciones: { label: 'Inspecciones', glyph: 'I', color: '#6d4fc2' },
  permisos: { label: 'Permisos', glyph: 'P', color: '#2c7a4b' },
  accidentes: { label: 'Accidentes', glyph: '+', color: '#8b1a1a', shape: 'sq' },
  alertas: { label: 'Alertas', glyph: '!', color: '#d0021b', shape: 'sq' },
  epp: { label: 'EPP', glyph: 'E', color: '#b07d0b' },
  visitas: { label: 'Visitas', glyph: 'V', color: '#3d5a9e' },
  simulacros: { label: 'Simulacros', glyph: 'S', color: '#7a4b2a' },
};
const SEV_COLOR = { critico: '#c81e1e', grave: '#e07a12', leve: '#2f7fb5' };
const PERMIT_COLOR = { vigente: '#2c8a4b', vencido: '#c81e1e', solicitado: '#6b7f99', aprobado: '#6b7f99' };
const GRAY = '#8a8f8d';
const STATUS_TEXT = {
  abierto: 'Abierto', en_ejecucion: 'En ejecución', por_verificar: 'Por verificar', cerrado: 'Cerrado', investigado: 'Investigado',
  vigente: 'Vigente', vencido: 'Vencido', solicitado: 'Solicitado', aprobado: 'Aprobado (por iniciar)', rechazado: 'Rechazado', anulado: 'Anulado',
  activa: 'Activa', recibida: 'Recibida', en_atencion: 'En atención', cerrada: 'Cerrada',
  realizada: 'Realizada', realizado: 'Realizado', programado: 'Programado', programada: 'Programada', entregado: 'Entregado',
};
const PRESETS = [['hoy', 'Hoy'], ['7', '7 días'], ['30', '30 días'], ['rango', 'Rango']];
const SPIDER_ZOOM = 17; // desde este zoom, los puntos superpuestos se abren en abanico
const CELL = 46; // tamaño de la celda de agrupación, en px de pantalla

const ui = { preset: '30', from: '', to: '', site: '', layers: new Set(Object.keys(LAYERS)), mode: 'mapa', hoy: false, auto: false };
let all = null; // respuesta de /api/riskmap/all
let me = null; // ubicación propia
let allSeq = 0;
let lastZoom = null;

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoOf(d); };
function range() {
  const today = todayISO();
  if (ui.hoy || ui.preset === 'hoy') return { from: today, to: today };
  if (ui.preset === '7') return { from: addDays(today, -6), to: today };
  if (ui.preset === 'rango' && ui.from && ui.to) return { from: ui.from, to: ui.to };
  return { from: addDays(today, -29), to: today };
}

export function colorOf(f) {
  if (f.layer === 'hallazgos') return SEV_COLOR[f.severity] ?? LAYERS.hallazgos.color;
  if (f.layer === 'permisos') return PERMIT_COLOR[f.status] ?? GRAY;
  if (f.layer === 'alertas') return f.status === 'cerrada' ? GRAY : LAYERS.alertas.color;
  if (f.layer === 'accidentes') return ['grave', 'fatal'].includes(f.severity) ? '#5c0000' : LAYERS.accidentes.color;
  return LAYERS[f.layer]?.color ?? GRAY;
}
const isDim = (f) => (f.layer === 'hallazgos' && f.status === 'cerrado') || (f.layer === 'permisos' && ['cerrado', 'rechazado', 'anulado'].includes(f.status));
const isHot = (f) => f.layer === 'alertas' && f.status !== 'cerrada';
const icon = (key, color = LAYERS[key].color) => html`<i class="mg-ic mg-static${LAYERS[key].shape ? ` ${LAYERS[key].shape}` : ''}" style="background:${color}" aria-hidden="true">${LAYERS[key].glyph}</i>`;
const visible = () => (all ? all.features.filter((f) => ui.layers.has(f.layer)) : []);
const stText = (s) => STATUS_TEXT[s] ?? s ?? '';
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '');

async function renderAll(el, tabs) {
  ui.site = state.siteFilter || '';
  all = null;
  clusters = [];
  mount(el, html`
    ${pageHead('Mapa GPS', 'Todo lo registrado en terreno con ubicación: quién reportó qué, dónde y cuándo')}
    ${tabs}
    <div class="filters mg-bar">
      <span class="seg mg-seg" role="group" aria-label="Período">${PRESETS.map(([k, l]) => html`<label><input type="radio" name="mg-preset" value="${k}" ${!ui.hoy && ui.preset === k ? 'checked' : ''}>${l}</label>`)}</span>
      <span id="mg-range" class="mg-range" ${ui.preset === 'rango' && !ui.hoy ? '' : 'hidden'}>
        <input type="date" id="mg-from" aria-label="Desde" value="${ui.from}"> – <input type="date" id="mg-to" aria-label="Hasta" value="${ui.to}">
      </span>
      <select id="mg-site" aria-label="Obra"><option value="">Todas las obras</option></select>
      <button class="btn small${ui.hoy ? ' primary' : ''}" id="mg-hoy" type="button" aria-pressed="${ui.hoy}">👷 Hoy en terreno</button>
      <span class="seg mg-seg" role="group" aria-label="Vista">${[['mapa', '🗺 Mapa'], ['lista', '☰ Lista']].map(([k, l]) => html`<label><input type="radio" name="mg-mode" value="${k}" ${ui.mode === k ? 'checked' : ''}>${l}</label>`)}</span>
      <button class="btn small" id="mg-me" type="button">📍 Mi ubicación</button>
      <button class="btn small" id="mg-refresh" type="button">⟳ Actualizar</button>
      <label class="chk mg-auto"><input type="checkbox" id="mg-auto" ${ui.auto ? 'checked' : ''}> Auto (1 min)</label>
      <span class="hint" id="mg-updated" role="status"></span>
    </div>
    <div class="mg-layers" id="mg-layers" role="group" aria-label="Capas"></div>
    <div class="risk-grid">
      <section class="panel map-panel" id="mg-map-panel" ${ui.mode === 'mapa' ? '' : 'hidden'}>
        <div id="mg-map" class="riskmap" aria-label="Mapa de todo lo reportado"></div>
        <div id="mg-card" class="map-card mg-card tmap-ui" hidden></div>
        <div class="mg-legend" id="mg-legend"></div>
      </section>
      <section class="panel" id="mg-list-panel" ${ui.mode === 'lista' ? '' : 'hidden'}><h2>Registros con GPS <b id="mg-list-n"></b></h2><div id="mg-list" class="tw"></div></section>
      <section class="panel"><h2 id="mg-people-title">Actividad por persona</h2><p class="hint" id="mg-summary"></p><div id="mg-people" class="list"></div><p class="hint" id="mg-note"></p></section>
    </div>`);

  const reload = () => loadAll(el).catch(showError);
  el.querySelectorAll('input[name="mg-preset"]').forEach((r) => r.addEventListener('change', (e) => {
    ui.preset = e.target.value; ui.hoy = false;
    if (ui.preset === 'rango' && (!ui.from || !ui.to)) { const r0 = range(); ui.from = ui.from || addDays(todayISO(), -29); ui.to = ui.to || r0.to; $('#mg-from', el).value = ui.from; $('#mg-to', el).value = ui.to; }
    syncBar(el); reload();
  }));
  for (const id of ['#mg-from', '#mg-to']) {
    $(id, el).addEventListener('change', () => {
      ui.from = $('#mg-from', el).value; ui.to = $('#mg-to', el).value;
      if (ui.from && ui.to && ui.from > ui.to) { toast('La fecha de inicio es posterior a la de término.', 'err'); return; }
      if (ui.from && ui.to) reload();
    });
  }
  $('#mg-site', el).addEventListener('change', (e) => { ui.site = e.target.value; reload(); });
  $('#mg-hoy', el).addEventListener('click', () => { ui.hoy = !ui.hoy; if (!ui.hoy && ui.preset === 'hoy') ui.preset = '30'; syncBar(el); reload(); });
  el.querySelectorAll('input[name="mg-mode"]').forEach((r) => r.addEventListener('change', (e) => { ui.mode = e.target.value; syncMode(el); }));
  $('#mg-refresh', el).addEventListener('click', reload);
  $('#mg-auto', el).addEventListener('change', (e) => { ui.auto = e.target.checked; setAuto(el); });
  $('#mg-me', el).addEventListener('click', () => locateMe(el));
  $('#mg-layers', el).addEventListener('change', (e) => {
    const k = e.target.dataset.layer;
    if (!k) return;
    if (e.target.checked) ui.layers.add(k); else ui.layers.delete(k);
    paintAll(el);
  });
  $('#mg-layers', el).addEventListener('click', (e) => {
    const b = e.target.closest('[data-all-layers]');
    if (!b) return;
    const on = b.dataset.allLayers === '1';
    for (const l of all?.layers ?? []) if (l.allowed) { if (on) ui.layers.add(l.key); else ui.layers.delete(l.key); }
    renderLayerChips(el); paintAll(el);
  });
  setAuto(el);
  await loadAll(el);
}

function syncBar(el) {
  el.querySelectorAll('input[name="mg-preset"]').forEach((r) => { r.checked = !ui.hoy && r.value === ui.preset; });
  $('#mg-range', el).hidden = !(ui.preset === 'rango' && !ui.hoy);
  const b = $('#mg-hoy', el);
  b.classList.toggle('primary', ui.hoy);
  b.setAttribute('aria-pressed', String(ui.hoy));
}

function syncMode(el) {
  $('#mg-map-panel', el).hidden = ui.mode !== 'mapa';
  $('#mg-list-panel', el).hidden = ui.mode !== 'lista';
  if (ui.mode === 'mapa') allMap?.render();
}

function setAuto(el) {
  clearInterval(timer); timer = null;
  if (!ui.auto) return;
  timer = setInterval(() => {
    if (!el.isConnected) { clearInterval(timer); timer = null; return; }
    loadAll(el, { keepView: true }).catch(() => { /* sin señal: se reintenta en el próximo ciclo */ });
  }, 60000);
}

async function loadAll(el, { keepView = false } = {}) {
  const { from, to } = range();
  const params = new URLSearchParams({ from, to });
  if (ui.site) params.set('site', ui.site);
  const mine = ++allSeq;
  const btn = $('#mg-refresh', el);
  if (btn) btn.disabled = true;
  let result;
  try {
    result = await api.get(`/api/riskmap/all?${params}`);
  } finally { if (btn && el.isConnected) btn.disabled = false; }
  if (mine !== allSeq || !el.isConnected) return;
  const firstLoad = !all;
  all = result;
  // Las capas sin permiso no se ofrecen.
  for (const l of all.layers) if (!l.allowed) ui.layers.delete(l.key);
  if (firstLoad && !all.layers.some((l) => l.allowed && ui.layers.has(l.key))) for (const l of all.layers) if (l.allowed) ui.layers.add(l.key);

  const sel = $('#mg-site', el);
  mount(sel, html`<option value="">Todas las obras</option>${all.sites.map((s) => html`<option value="${s.id}" ${s.id === ui.site ? 'selected' : ''}>${s.name}</option>`)}`);
  $('#mg-updated', el).textContent = `Actualizado ${timeOf(all.generated_at)}`;

  const host = $('#mg-map', el);
  if (!allMap) {
    lastZoom = null;
    allMap = new TileMap(host, {
      center: all.center ?? DEFAULT_CENTER, zoom: all.center ? 14 : 5,
      onMove: (m) => { if (lastZoom !== null && m.zoom !== lastZoom) { lastZoom = m.zoom; drawMarkers(el); } else lastZoom = m.zoom; },
    });
    host.addEventListener('click', (e) => {
      const p = e.target.closest('[data-feat]');
      if (p) { showFeature(el, p.dataset.feat); return; }
      const c = e.target.closest('[data-cluster]');
      if (c) openCluster(el, Number(c.dataset.cluster));
    });
  }
  renderLayerChips(el);
  paintAll(el);
  if (!keepView) fitVisible();
}

function fitVisible() {
  const pts = visible();
  if (pts.length) allMap.fitPoints(pts.map((f) => ({ lat: f.lat, lon: f.lon })), { maxZoom: 17 });
  else if (all?.center) allMap.setView(all.center, 14);
}

function renderLayerChips(el) {
  const allowed = all.layers.filter((l) => l.allowed);
  mount($('#mg-layers', el), html`${allowed.map((l) => html`
    <label class="chk mg-chip${ui.layers.has(l.key) ? ' on' : ''}" title="${LAYERS[l.key].label}">
      <input type="checkbox" data-layer="${l.key}" ${ui.layers.has(l.key) ? 'checked' : ''}> ${icon(l.key)} ${LAYERS[l.key].label} <b class="mono">${l.count}</b>
    </label>`)}
    <span class="mg-all"><button class="linkbtn" type="button" data-all-layers="1">Todas</button> · <button class="linkbtn" type="button" data-all-layers="0">Ninguna</button></span>`);
}

function paintAll(el) {
  el.querySelectorAll('.mg-chip').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked));
  drawMarkers(el);
  renderLegend(el);
  renderList(el);
  renderPeople(el);
  const notes = [];
  if (all.truncated) notes.push(`Se muestran los ${all.features.length} registros más recientes de ${all.total}. Acota el período o la obra para ver el resto.`);
  if (!all.features.length) notes.push('No hay registros con GPS en el período elegido.');
  notes.push('Solo aparecen los registros que se guardaron con ubicación GPS.');
  $('#mg-note', el).textContent = notes.join(' ');
}

// ───── Marcadores: agrupación por celdas y abanico para puntos superpuestos ─────
let clusters = [];
function groupFeatures(list, zoom) {
  const cells = new Map();
  for (const f of list) {
    const p = project(f.lat, f.lon, zoom);
    const key = `${Math.floor(p.x / CELL)}:${Math.floor(p.y / CELL)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(f);
  }
  return [...cells.values()].map((items) => ({
    items,
    lat: items.reduce((s, f) => s + f.lat, 0) / items.length,
    lon: items.reduce((s, f) => s + f.lon, 0) / items.length,
  }));
}

function featureNode(f, dx = 0, dy = 0) {
  const wrap = document.createElement('div');
  wrap.className = 'mg-m';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `mg-ic tmap-ui${LAYERS[f.layer].shape ? ` ${LAYERS[f.layer].shape}` : ''}${isDim(f) ? ' dim' : ''}${isHot(f) ? ' hot' : ''}`;
  b.style.background = colorOf(f);
  if (dx || dy) b.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
  b.dataset.feat = `${f.layer}:${f.id}`;
  b.textContent = LAYERS[f.layer].glyph;
  b.setAttribute('aria-label', `${LAYERS[f.layer].label}: ${f.title}`);
  b.title = f.title;
  wrap.appendChild(b);
  return wrap;
}

function clusterNode(c, idx) {
  const counts = {};
  for (const f of c.items) counts[f.layer] = (counts[f.layer] ?? 0) + 1;
  let acc = 0;
  const stops = Object.entries(counts).map(([k, n]) => {
    const a = acc; acc += (n / c.items.length) * 360;
    return `${LAYERS[k].color} ${a.toFixed(1)}deg ${acc.toFixed(1)}deg`;
  });
  const wrap = document.createElement('div');
  wrap.className = 'mg-m';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `mg-cl tmap-ui${c.items.some(isHot) ? ' hot' : ''}`;
  b.style.background = `conic-gradient(${stops.join(',')})`;
  const size = Math.min(52, 26 + Math.log2(c.items.length) * 5);
  b.style.width = `${size}px`;
  b.style.height = `${size}px`;
  b.style.margin = `${-size / 2}px 0 0 ${-size / 2}px`;
  b.dataset.cluster = String(idx);
  b.innerHTML = `<span>${c.items.length}</span>`;
  b.setAttribute('aria-label', `${c.items.length} registros: ${Object.entries(counts).map(([k, n]) => `${n} ${LAYERS[k].label}`).join(', ')}`);
  b.title = b.getAttribute('aria-label');
  wrap.appendChild(b);
  return wrap;
}

function drawMarkers(el) {
  if (!allMap || !all) return;
  const zoom = allMap.zoom;
  clusters = groupFeatures(visible(), zoom);
  const markers = [];
  clusters.forEach((c, idx) => {
    if (c.items.length === 1) { markers.push({ lat: c.items[0].lat, lon: c.items[0].lon, el: featureNode(c.items[0]) }); return; }
    if (zoom >= SPIDER_ZOOM && c.items.length <= 14) {
      // Abanico: cada punto se separa del centro del grupo para poder tocarlo.
      const n = c.items.length;
      const hub = document.createElement('div');
      hub.className = 'mg-m';
      hub.innerHTML = `<i class="mg-hub" style="--r:${n <= 7 ? 26 : 40}px"></i>`;
      markers.push({ lat: c.lat, lon: c.lon, el: hub });
      c.items.forEach((f, i) => {
        const ring = n <= 7 ? 0 : i < 7 ? 0 : 1;
        const inRing = n <= 7 ? n : ring === 0 ? 7 : n - 7;
        const k = ring === 0 ? i : i - 7;
        const r = ring === 0 ? 26 : 44;
        const a = (2 * Math.PI * k) / inRing - Math.PI / 2 + ring * 0.4;
        markers.push({ lat: c.lat, lon: c.lon, el: featureNode(f, Math.cos(a) * r, Math.sin(a) * r) });
      });
      return;
    }
    markers.push({ lat: c.lat, lon: c.lon, el: clusterNode(c, idx) });
  });
  if (me) {
    const d = document.createElement('div');
    d.className = 'mg-m';
    d.innerHTML = '<i class="mg-me" title="Tu ubicación"></i>';
    markers.push({ lat: me.lat, lon: me.lon, el: d });
  }
  allMap.setMarkers(markers);
}

function openCluster(el, idx) {
  const c = clusters[idx];
  if (!c) return;
  const pts = c.items.map((f) => ({ lat: f.lat, lon: f.lon }));
  const spread = Math.max(...pts.map((p) => p.lat)) - Math.min(...pts.map((p) => p.lat)) + Math.max(...pts.map((p) => p.lon)) - Math.min(...pts.map((p) => p.lon));
  // Puntos repartidos: se acerca el mapa. En el mismo lugar o demasiados para el abanico: se listan.
  if (allMap.zoom < SPIDER_ZOOM && spread > 1e-6) { allMap.fitPoints(pts, { maxZoom: 19, padding: 70 }); return; }
  if (allMap.zoom < SPIDER_ZOOM && c.items.length <= 14) { allMap.setView({ lat: c.lat, lon: c.lon }, SPIDER_ZOOM); return; }
  const card = $('#mg-card', el);
  mount(card, html`<button class="linkbtn close-card" type="button" aria-label="Cerrar">✕</button>
    <div class="body"><b>${c.items.length} registros en este punto</b>
      <div class="mg-clist">${c.items.slice(0, 60).map((f) => html`<button class="item" type="button" data-pick="${f.layer}:${f.id}">${icon(f.layer, colorOf(f))}<span><span class="t">${f.title}</span><br><span class="m">${fmtDateTime(f.at)}${f.by ? ` · ${f.by}` : ''}</span></span></button>`)}</div>
      ${c.items.length > 60 ? html`<span class="hint">y ${c.items.length - 60} más: usa la vista de lista.</span>` : ''}</div>`);
  card.hidden = false;
  card.onclick = (e) => {
    if (e.target.closest('.close-card')) { card.hidden = true; return; }
    const p = e.target.closest('[data-pick]');
    if (p) showFeature(el, p.dataset.pick);
  };
}

const findFeature = (key) => { const i = key.indexOf(':'); const layer = key.slice(0, i); const id = key.slice(i + 1); return all?.features.find((f) => f.layer === layer && f.id === id); };

function showFeature(el, key) {
  const f = findFeature(key);
  if (!f) return;
  const card = $('#mg-card', el);
  const gm = `https://www.google.com/maps?q=${f.lat},${f.lon}`;
  mount(card, html`<button class="linkbtn close-card" type="button" aria-label="Cerrar">✕</button>
    <div class="body">
      <div>${icon(f.layer, colorOf(f))} <span class="pill mute">${LAYERS[f.layer].label}</span>
        ${f.layer === 'hallazgos' && f.severity ? html`<span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span>` : ''}
        ${f.status ? html`<span class="pill ${f.overdue || f.status === 'vencido' || isHot(f) ? 'crit' : f.status === 'vigente' ? 'ok' : 'mute'}">${f.overdue ? 'Vencido' : stText(f.status)}</span>` : ''}</div>
      <b>${f.title}</b>
      ${f.subtitle ? html`<div class="hint">${f.subtitle}</div>` : ''}
      <div class="hint">🕒 ${fmtDateTime(f.at)}${f.by ? html` · 👤 ${f.by}` : ''}</div>
      ${f.layer === 'permisos' && f.ends_at ? html`<div class="hint">Vigencia: ${fmtDateTime(f.starts_at)} → ${fmtDateTime(f.ends_at)}</div>` : ''}
      <div class="hint">${f.site_name ?? 'Sin obra'}</div>
      <div class="hint mono">GPS ${f.lat}, ${f.lon}${Number.isFinite(f.accuracy) ? ` (±${Math.round(f.accuracy)} m)` : ''} · <a href="${gm}" target="_blank" rel="noopener">Google Maps</a></div>
      <a class="btn small primary" href="${f.link}" data-open="${f.layer}:${f.id}">Abrir</a>
    </div>`);
  card.hidden = false;
  card.onclick = (e) => {
    if (e.target.closest('.close-card')) { card.hidden = true; return; }
    const open = e.target.closest('[data-open]');
    if (open && f.layer === 'hallazgos') { e.preventDefault(); openFinding(f.id, () => loadAll(el, { keepView: true }).catch(showError)); }
  };
}

function focusFeature(el, key) {
  const f = findFeature(key);
  if (!f) return;
  if (ui.mode !== 'mapa') { ui.mode = 'mapa'; el.querySelectorAll('input[name="mg-mode"]').forEach((r) => { r.checked = r.value === 'mapa'; }); syncMode(el); }
  allMap.setView({ lat: f.lat, lon: f.lon }, Math.max(allMap.zoom, 18));
  showFeature(el, key);
  $('#mg-map', el).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function renderLegend(el) {
  const on = Object.keys(LAYERS).filter((k) => ui.layers.has(k) && all.layers.find((l) => l.key === k)?.allowed);
  const sub = [];
  if (on.includes('hallazgos')) sub.push(html`<span>${icon('hallazgos', SEV_COLOR.critico)} Crítico</span><span>${icon('hallazgos', SEV_COLOR.grave)} Grave</span><span>${icon('hallazgos', SEV_COLOR.leve)} Leve</span>`);
  if (on.includes('permisos')) sub.push(html`<span>${icon('permisos', PERMIT_COLOR.vigente)} Permiso vigente</span><span>${icon('permisos', PERMIT_COLOR.vencido)} Vencido</span><span>${icon('permisos', PERMIT_COLOR.solicitado)} Solicitado / por iniciar</span>`);
  if (on.includes('alertas')) sub.push(html`<span>${icon('alertas')} Alerta activa</span><span>${icon('alertas', GRAY)} Cerrada</span>`);
  const rest = on.filter((k) => !['hallazgos', 'permisos', 'alertas'].includes(k));
  mount($('#mg-legend', el), html`${sub}${rest.map((k) => html`<span>${icon(k)} ${LAYERS[k].label}</span>`)}<span><i class="mg-cl mg-static" aria-hidden="true"><span>5</span></i> Grupo (toca para acercar)</span>`);
}

function renderList(el) {
  const list = visible();
  $('#mg-list-n', el).textContent = String(list.length);
  const rows = list.slice(0, 1500);
  mount($('#mg-list', el), list.length ? html`<table class="mg-table"><thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Registro</th><th>Quién</th><th>Dónde</th><th>Estado</th><th></th></tr></thead><tbody>
    ${rows.map((f) => html`<tr tabindex="0" data-focus="${f.layer}:${f.id}">
      <td class="mono">${fmtDateTime(f.at)}</td>
      <td>${icon(f.layer, colorOf(f))} ${LAYERS[f.layer].label}</td>
      <td>${f.title}${f.subtitle ? html`<div class="hint">${f.subtitle}</div>` : ''}</td>
      <td>${f.by ?? '—'}</td>
      <td>${f.site_name ?? '—'}<div class="hint mono">${f.lat}, ${f.lon}${Number.isFinite(f.accuracy) ? ` ±${Math.round(f.accuracy)} m` : ''}</div></td>
      <td>${f.status ? html`<span class="pill ${f.overdue || f.status === 'vencido' || isHot(f) ? 'crit' : f.status === 'vigente' ? 'ok' : 'mute'}">${f.overdue ? 'Vencido' : stText(f.status)}</span>` : ''}</td>
      <td><a class="linkbtn" href="${f.link}">Abrir</a></td></tr>`)}
  </tbody></table>${list.length > rows.length ? html`<p class="hint">Se listan los ${rows.length} más recientes.</p>` : ''}` : html`<p class="empty">Sin registros con GPS para los filtros elegidos.</p>`);
  const box = $('#mg-list', el);
  box.onclick = (e) => {
    if (e.target.closest('a')) return;
    const r = e.target.closest('[data-focus]');
    if (r) focusFeature(el, r.dataset.focus);
  };
  box.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-focus]')) e.target.click(); };
}

// Quién reportó qué y dónde (en modo "Hoy en terreno", solo lo de hoy).
function renderPeople(el) {
  const list = visible();
  const people = new Map();
  for (const f of list) {
    const k = f.by ?? 'Sin nombre';
    if (!people.has(k)) people.set(k, { name: k, items: [], sites: new Set() });
    const p = people.get(k);
    p.items.push(f);
    if (f.site_name) p.sites.add(f.site_name);
  }
  const ranked = [...people.values()].sort((a, b) => b.items.length - a.items.length || String(b.items[0].at).localeCompare(String(a.items[0].at)));
  const { from, to } = range();
  $('#mg-people-title', el).textContent = ui.hoy ? `Hoy en terreno · ${fmtDay(to)}` : 'Actividad por persona';
  const siteN = new Set(list.map((f) => f.site_name).filter(Boolean)).size;
  $('#mg-summary', el).textContent = `${list.length} registro(s) de ${ranked.length} persona(s) en ${siteN} obra(s)${ui.hoy ? '' : ` · ${fmtDay(from)} al ${fmtDay(to)}`}.`;
  const box = $('#mg-people', el);
  mount(box, ranked.length ? html`${ranked.map((p, i) => {
    const counts = {};
    for (const f of p.items) counts[f.layer] = (counts[f.layer] ?? 0) + 1;
    return html`<div class="mg-person">
      <button class="item" type="button" data-person="${i}"><span style="flex:1"><span class="t">${p.name}</span><br>
        <span class="m">${p.items.length} registro(s) · último ${ui.hoy ? timeOf(p.items[0].at) : fmtDateTime(p.items[0].at)}${p.sites.size ? ` · ${[...p.sites].slice(0, 2).join(', ')}${p.sites.size > 2 ? '…' : ''}` : ''}</span><br>
        <span class="mg-counts">${Object.entries(counts).map(([k, n]) => html`<span>${icon(k)} ${n}</span>`)}</span></span></button>
      ${ui.hoy ? html`<ul class="mg-today">${p.items.slice(0, 8).map((f) => html`<li><button class="linkbtn" type="button" data-focus="${f.layer}:${f.id}"><span class="mono">${timeOf(f.at)}</span> ${icon(f.layer, colorOf(f))} ${f.title}</button>${f.site_name ? html` <span class="hint">· ${f.site_name}</span>` : ''}</li>`)}${p.items.length > 8 ? html`<li class="hint">y ${p.items.length - 8} más</li>` : ''}</ul>` : ''}
    </div>`;
  })}` : html`<p class="empty">${ui.hoy ? 'Nadie ha reportado con GPS hoy.' : 'Sin registros en el período.'}</p>`);
  box.onclick = (e) => {
    const f = e.target.closest('[data-focus]');
    if (f) { focusFeature(el, f.dataset.focus); return; }
    const b = e.target.closest('[data-person]');
    if (!b) return;
    const p = ranked[Number(b.dataset.person)];
    if (ui.mode !== 'mapa') { ui.mode = 'mapa'; el.querySelectorAll('input[name="mg-mode"]').forEach((r) => { r.checked = r.value === 'mapa'; }); syncMode(el); }
    allMap.fitPoints(p.items.map((x) => ({ lat: x.lat, lon: x.lon })), { maxZoom: 18, padding: 60 });
  };
}

const fmtDay = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }).replace(/\./g, '');

async function locateMe(el) {
  const b = $('#mg-me', el);
  b.disabled = true;
  const p = await getPosition({ precise: true, timeout: 10000 });
  if (!el.isConnected) return;
  b.disabled = false;
  if (!p) { toast('No se pudo obtener tu ubicación. Revisa el permiso de ubicación del navegador.', 'err'); return; }
  me = p;
  if (ui.mode !== 'mapa') { ui.mode = 'mapa'; el.querySelectorAll('input[name="mg-mode"]').forEach((r) => { r.checked = r.value === 'mapa'; }); syncMode(el); }
  allMap.setView({ lat: p.lat, lon: p.lon }, 17);
  drawMarkers(el);
  toast(`Tu ubicación${p.accuracy ? ` (±${p.accuracy} m)` : ''}`);
}

let cssDone = false;
function injectCss() {
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement('style');
  s.textContent = `
.mg-bar{gap:8px}
.mg-seg{display:inline-flex}
.mg-seg label{padding:6px 10px;font-size:12px;white-space:nowrap}
.mg-range{display:inline-flex;align-items:center;gap:4px}
.mg-range[hidden],#mg-map-panel[hidden],#mg-list-panel[hidden]{display:none}
.mg-auto{font-size:12px;padding:5px 8px}
.mg-layers{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;align-items:center}
.mg-chip{font-size:12px;padding:4px 8px;gap:6px;opacity:.6}
.mg-chip.on{opacity:1;border-color:var(--fg)}
.mg-chip input{margin:0}
.mg-chip b{font-size:11px;color:var(--muted)}
.mg-all{font-size:12px;color:var(--muted);margin-left:4px}
.mg-m{position:absolute;left:0;top:0;width:0;height:0}
.mg-ic{all:unset;box-sizing:border-box;position:absolute;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid #fff;
  box-shadow:0 1px 4px rgba(0,0,0,.5);color:#fff;font:700 11px/18px var(--f-body);text-align:center;cursor:pointer;z-index:1}
.mg-ic.sq{border-radius:4px}
.mg-ic.dim{opacity:.55}
.mg-ic:hover,.mg-ic:focus-visible{outline:3px solid #fff;outline-offset:1px;z-index:5}
.mg-ic.mg-static{position:static;display:inline-block;margin:0;vertical-align:middle;width:18px;height:18px;font-size:10px;line-height:14px;cursor:inherit;font-style:normal;box-shadow:0 0 0 1px rgba(0,0,0,.15)}
.mg-cl{all:unset;box-sizing:border-box;position:absolute;left:0;top:0;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;cursor:pointer;z-index:2;
  box-shadow:0 1px 5px rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center}
.mg-cl span{background:rgba(23,33,30,.88);color:#fff;font:700 11px var(--f-mono);border-radius:50%;min-width:62%;height:62%;display:flex;align-items:center;justify-content:center;padding:0 2px;box-sizing:border-box}
.mg-cl:hover,.mg-cl:focus-visible{outline:3px solid #fff}
.mg-cl.mg-static{position:static;display:inline-flex;margin:0;width:20px;height:20px;vertical-align:middle;background:conic-gradient(#e07a12 0 120deg,#2f9e5b 0 240deg,#6d4fc2 0)}
.mg-cl.mg-static span{font-size:9px}
@media (prefers-reduced-motion:no-preference){.mg-ic.hot,.mg-cl.hot{animation:mgpulse 1.4s ease-out infinite}}
@keyframes mgpulse{0%{box-shadow:0 0 0 0 rgba(208,2,27,.7)}100%{box-shadow:0 0 0 14px rgba(208,2,27,0)}}
.mg-hub{position:absolute;left:calc(-1 * var(--r));top:calc(-1 * var(--r));width:calc(2 * var(--r));height:calc(2 * var(--r));border-radius:50%;
  border:1px dashed rgba(23,33,30,.6);background:rgba(255,255,255,.35);pointer-events:none}
.mg-hub::after{content:'';position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:#17211e}
.mg-me{position:absolute;left:-9px;top:-9px;width:18px;height:18px;border-radius:50%;background:#1a73e8;border:3px solid #fff;box-sizing:border-box;box-shadow:0 0 0 6px rgba(26,115,232,.25),0 1px 4px rgba(0,0,0,.4);pointer-events:none;z-index:6}
.mg-card .body{gap:6px}
.mg-card .body .pill{vertical-align:middle}
.mg-clist{display:flex;flex-direction:column;max-height:240px;overflow:auto;gap:2px}
.mg-clist .item{display:flex;gap:8px;align-items:flex-start;text-align:left;padding:6px 4px}
.mg-legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:11px;color:var(--muted);padding:8px 12px;border-top:1px solid var(--line)}
.mg-legend span{display:inline-flex;align-items:center;gap:5px}
.mg-counts{display:inline-flex;flex-wrap:wrap;gap:6px;margin-top:4px;font:500 11px var(--f-mono);color:var(--muted)}
.mg-counts span{display:inline-flex;align-items:center;gap:3px}
.mg-person{border-bottom:1px solid var(--line)}
.mg-person:last-child{border-bottom:0}
.mg-today{list-style:none;margin:0 0 8px;padding:0 0 0 8px;font-size:12px;display:flex;flex-direction:column;gap:3px}
.mg-today .linkbtn{text-align:left;text-decoration:none;color:var(--fg)}
.mg-today .linkbtn:hover{text-decoration:underline}
.mg-table td{vertical-align:top}
.mg-table td:last-child{white-space:nowrap}
.mg-table tr[data-focus]{cursor:pointer}
`;
  document.head.appendChild(s);
}

// ═════════════════════ Riesgo de hallazgos (mapa de calor y zonas) ═════════════════════
const WEIGHT = { critico: 3, grave: 2, leve: 1 };
const PERIODS = [[1, 'Último mes'], [3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Último año']];
const MONTH_NAMES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthLabel = (m) => `${MONTH_NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

const filters = { months: 6, severity: '', status: '', layers: { heat: true, pins: true, zones: true } };

const focusId = () => hashParams().get('f');

const trendText = (t) => (t === null ? '' : t < 0 ? `▼ baja ${-t}` : t > 0 ? `▲ sube ${t}` : '= igual');
const trendClass = (t) => (t === null || t === 0 ? 'mute' : t < 0 ? 'ok' : 'crit');

async function renderRisk(el, tabs) {
  mount(el, html`
    ${pageHead('Mapa GPS', 'Dónde se concentran los hallazgos de tu faena, para actuar primero donde hay más peligro')}
    ${tabs}
    <div class="filters">
      <select id="m-period" aria-label="Período">${PERIODS.map(([v, l]) => html`<option value="${v}" ${filters.months === v ? 'selected' : ''}>${l}</option>`)}</select>
      <select id="m-sev" aria-label="Criticidad"><option value="">Toda criticidad</option>${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${filters.severity === k ? 'selected' : ''}>${v}</option>`)}</select>
      <select id="m-status" aria-label="Estado"><option value="">Abiertos y cerrados</option><option value="abiertos" ${filters.status === 'abiertos' ? 'selected' : ''}>Solo abiertos</option></select>
      <span class="layer-toggles" role="group" aria-label="Capas">
        ${[['heat', 'Calor'], ['pins', 'Pines'], ['zones', 'Zonas']].map(([k, l]) => html`<label class="chk"><input type="checkbox" data-layer="${k}" ${filters.layers[k] ? 'checked' : ''}> ${l}</label>`)}
      </span>
    </div>
    <div class="risk-grid">
      <section class="panel map-panel">
        <div id="riskmap" class="riskmap" aria-label="Mapa de hallazgos"></div>
        <div id="map-card" class="map-card" hidden></div>
        <div class="legend"><span>Menos riesgo</span><i></i><span>Más riesgo</span></div>
      </section>
      <section class="panel"><h2>Zonas por riesgo</h2><div id="zone-list" class="list"><p class="empty">Cargando…</p></div><p class="hint" id="map-note"></p></section>
    </div>
    <section class="panel" style="margin-top:16px"><h2>Comparación por zona y mes</h2>
      <p class="hint">Hallazgos registrados en cada zona por mes. La última columna compara el mes actual con el anterior.</p>
      <div id="compare" class="tw"></div>
    </section>`);

  const reload = () => load(el).catch(showError);
  $('#m-period', el).addEventListener('change', (e) => { filters.months = Number(e.target.value); reload(); });
  $('#m-sev', el).addEventListener('change', (e) => { filters.severity = e.target.value; reload(); });
  $('#m-status', el).addEventListener('change', (e) => { filters.status = e.target.value; reload(); });
  el.querySelector('.layer-toggles').addEventListener('change', (e) => {
    const k = e.target.dataset.layer;
    if (k) { filters.layers[k] = e.target.checked; draw(el); }
  });
  await load(el);
}

let data = null;
let loadSeq = 0;

async function load(el) {
  const params = new URLSearchParams({ months: String(filters.months) });
  if (state.siteFilter) params.set('site', state.siteFilter);
  if (filters.severity) params.set('severity', filters.severity);
  if (filters.status) params.set('status', filters.status);
  const mine = ++loadSeq;
  const result = await api.get(`/api/riskmap?${params}`);
  if (mine !== loadSeq || !el.isConnected) return;
  data = result;

  const host = $('#riskmap', el);
  if (!riskMap) {
    let labelsShown = null;
    riskMap = new TileMap(host, {
      center: data.center ?? DEFAULT_CENTER, zoom: data.center ? 16 : 5,
      // Las etiquetas de zona solo se ven de cerca; al cruzar ese umbral se redibujan los marcadores.
      onMove: (m) => { const show = m.zoom >= 13; if (labelsShown !== null && show !== labelsShown) { labelsShown = show; draw(el, true); } else labelsShown = show; },
    });
    host.addEventListener('click', (e) => {
      const pin = e.target.closest('[data-pin]');
      if (pin) { showCard(el, pin.dataset.pin); return; }
      const zone = e.target.closest('[data-zone]');
      if (zone) focusZone(zone.dataset.zone);
    });
  }
  draw(el);
  const located = data.findings.filter((f) => f.located);
  const target = focusId() && data.findings.find((f) => f.id === focusId() && f.located);
  if (target) { riskMap.setView({ lat: target.lat, lon: target.lon }, 18); showCard(el, target.id); }
  else if (located.length) riskMap.fitPoints(located.map((f) => ({ lat: f.lat, lon: f.lon })), { maxZoom: 18 });
  else if (data.center) riskMap.setView(data.center, 15);

  renderZones(el);
  renderCompare(el);
  const notes = [];
  if (!data.findings.length) notes.push('No hay hallazgos en el período elegido.');
  if (data.unlocated) notes.push(`${data.unlocated} hallazgo(s) sin GPS ni zona ubicada no aparecen en el mapa.`);
  if (!data.center && !located.length) notes.push('Agrega la ubicación de tus obras en Configuración → Obras para centrar el mapa.');
  $('#map-note', el).textContent = notes.join(' ');
}

function draw(el, keepCard = false) {
  if (!riskMap || !data) return;
  const located = data.findings.filter((f) => f.located);
  riskMap.setHeat(filters.layers.heat ? located.map((f) => ({ lat: f.lat, lon: f.lon, w: WEIGHT[f.severity] })) : []);
  const markers = [];
  if (filters.layers.zones && riskMap.zoom >= 13) {
    for (const z of data.zones.filter((zz) => zz.lat !== null)) {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'tmap-zone';
      node.dataset.zone = z.key;
      node.textContent = `${z.area} · ${z.count}`;
      node.title = `${z.area}: ${z.count} hallazgo(s), ${z.open} abierto(s)`;
      markers.push({ lat: z.lat, lon: z.lon, el: node });
    }
  }
  if (filters.layers.pins) {
    for (const f of located) {
      const node = document.createElement('button');
      node.type = 'button';
      node.className = `tmap-pin ${sevClass(f.severity)}${f.status === 'cerrado' ? ' closed' : ''}${f.located === 'zona' ? ' approx' : ''}`;
      node.dataset.pin = f.id;
      node.setAttribute('aria-label', `${f.code}: ${f.description}`);
      markers.push({ lat: f.lat, lon: f.lon, el: node });
    }
  }
  riskMap.setMarkers(markers);
  if (!keepCard) $('#map-card', el).hidden = true;
}

function showCard(el, id) {
  const f = data.findings.find((x) => x.id === id);
  const card = $('#map-card', el);
  if (!f) return;
  const p = f.photo;
  mount(card, html`
    <button class="linkbtn close-card" type="button" aria-label="Cerrar">✕</button>
    ${p ? html`<a href="${p.url}" target="_blank" rel="noopener"><img src="${p.url}" alt="Foto del hallazgo ${f.code}"></a>` : html`<div class="nophoto">Sin foto</div>`}
    <div class="body">
      <div><span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span> <span class="pill ${statusClass(f)}">${statusLabel(f)}</span> <span class="mono hint">${f.code}</span></div>
      <b>${f.description}</b>
      <div class="hint">${f.area ?? 'Sin zona'} · ${f.site_name}</div>
      <div class="hint">${p ? html`Foto: ${fmtDateTime(p.taken_at)}${p.taken_by_name ? ` · ${p.taken_by_name}` : ''}` : html`Registrado: ${fmtDateTime(f.created_at)}`}</div>
      <div class="hint mono">${f.located === 'gps' ? `GPS ${f.lat}, ${f.lon}` : 'Ubicación aproximada (centro de su zona)'}</div>
      <button class="btn small primary" type="button" data-open-finding="${f.id}">Abrir hallazgo</button>
    </div>`);
  card.hidden = false;
  card.onclick = (e) => {
    if (e.target.closest('.close-card')) card.hidden = true;
    const open = e.target.closest('[data-open-finding]');
    if (open) openFinding(open.dataset.openFinding, () => load(el).catch(showError));
  };
}

function focusZone(key) {
  const pts = data.findings.filter((f) => f.located && f.zone === key).map((f) => ({ lat: f.lat, lon: f.lon }));
  if (pts.length) riskMap.fitPoints(pts, { maxZoom: 19, padding: 80 });
}

function renderZones(el) {
  const box = $('#zone-list', el);
  const max = Math.max(1, ...data.zones.map((z) => z.score));
  mount(box, data.zones.length ? html`${data.zones.map((z, i) => html`
    <button class="item" type="button" data-zone="${z.key}" ${z.lat === null ? 'disabled' : ''}>
      <span style="flex:1"><span class="t">${i === 0 ? '⚠ ' : ''}${z.area}</span>${z.site_name ? html` <span class="hint">· ${z.site_name}</span>` : ''}<br>
        <span class="m">${z.count} hallazgo(s) · ${z.open} abierto(s) · ${z.critical} crítico(s)${z.lat === null ? ' · sin GPS' : ''}</span>
        <span class="bar" style="margin-top:4px"><i style="width:${(z.score / max) * 100}%;background:${z.score / max > 0.66 ? 'var(--crit)' : z.score / max > 0.33 ? 'var(--warn)' : 'var(--ok)'}"></i></span></span>
      <span class="r"><span class="pill ${trendClass(z.trend)}">${trendText(z.trend) || '—'}</span></span>
    </button>`)}` : html`<div class="empty">Sin hallazgos en el período.</div>`);
  box.onclick = (e) => { const z = e.target.closest('[data-zone]'); if (z) focusZone(z.dataset.zone); };
}

function renderCompare(el) {
  const months = data.months;
  const max = Math.max(1, ...data.zones.flatMap((z) => months.map((m) => z.by_month[m])));
  const shade = (n) => (n ? `background:rgba(200,30,30,${(0.12 + (0.6 * n) / max).toFixed(2)})` : '');
  mount($('#compare', el), data.zones.length ? html`<table class="compare"><thead><tr><th>Zona</th>${months.map((m) => html`<th class="num">${monthLabel(m)}</th>`)}<th class="num">Total</th><th>Tendencia</th></tr></thead><tbody>
    ${data.zones.map((z) => html`<tr><td>${z.area}${z.site_name ? html`<br><span class="hint">${z.site_name}</span>` : ''}</td>${months.map((m) => html`<td class="num heatcell" style="${shade(z.by_month[m])}">${z.by_month[m] || ''}</td>`)}<td class="num"><b>${z.count}</b></td><td><span class="pill ${trendClass(z.trend)}">${trendText(z.trend) || '—'}</span></td></tr>`)}
    <tr class="total"><td><b>Total</b></td>${months.map((m) => html`<td class="num"><b>${data.zones.reduce((s, z) => s + z.by_month[m], 0)}</b></td>`)}<td class="num"><b>${data.findings.length}</b></td><td></td></tr>
  </tbody></table>` : html`<p class="empty">Sin datos para comparar.</p>`);
}
