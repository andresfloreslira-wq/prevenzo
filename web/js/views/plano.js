// Mapa de riesgos (plano) — DS 44 art. 62: croquis del lugar con los riesgos de la MIPER, señalética y evacuación.
import { $, $$, html, mount, raw, fmtDate, fmtDateTime } from '../util.js';
import { ApiError, api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead } from './shared.js';
import {
  AREA_KINDS, AREA_KIND_KEYS, LEVEL_LABEL, LEVEL_STYLE, SIGNS, SIGN_CATS, TEMPLATES, areaLevel, autoLink, emptyDoc, freeSpots, isArea,
  linkScore, makeTemplate, mapSummary, norm, occupied, renderMapSvg, renderPoster, riskNumbers, signById, signSvg, syncRiskMarkers,
} from '../plano-signs.js';
import { createEditor, uid } from '../plano-editor.js';

const LVL_CLASS = { tolerable: 'ok', moderado: 'info', importante: 'warn', intolerable: 'crit' };
const AREA_NAMES = ['Bodega', 'Área de carga', 'Oficinas', 'Baños', 'Comedor', 'Producción', 'Estacionamiento', 'Taller', 'Sala eléctrica', 'Patio de maniobras', 'Zona de soldadura', 'Pañol', 'Bodega de sustancias peligrosas', 'Recepción', 'Vestidores', 'Zona de acopio', 'Punto de encuentro'];
const RES_LABEL = { extintor: 'Extintor', red_humeda: 'Red húmeda', alarma: 'Alarma', detector: 'Detector', luz_emergencia: 'Luz de emergencia', botiquin: 'Botiquín', camilla: 'Camilla', desfibrilador: 'DEA', ducha_emergencia: 'Ducha de emergencia', lavaojos: 'Lavaojos', salida: 'Salida', via_evacuacion: 'Vía de evacuación', zona_seguridad: 'Zona de seguridad', punto_encuentro: 'Punto de encuentro', kit_derrames: 'Kit de derrames', otro: 'Otro' };
const DRAFT_KEY = (siteId) => `hseq.plano.borrador.${siteId}`;

// Sesión de la pantalla (sobrevive a volver a dibujar la vista).
let S = { siteId: null };

// ───────────── Íconos de herramientas ─────────────
const ICON = {
  select: '<path d="M5 3l14 8-6 1.6L10 19z" fill="currentColor"/>',
  area: '<rect x="3.5" y="5.5" width="17" height="13" rx="1" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="1.8"/>',
  zone: '<path d="M4 8l7-4 9 5-2 10H6z" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  wall: '<path d="M3 18V6h18" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="square"/>',
  door: '<path d="M4 20h16" stroke="currentColor" stroke-width="3"/><path d="M6 20V6M6 6a14 14 0 0 1 14 14" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  route: '<path d="M3 19c4-1 6-4 8-8s5-6 8-6" fill="none" stroke="#00843d" stroke-width="2.6" stroke-dasharray="4 3"/><path d="M15 3l5 2-2 5" fill="none" stroke="#00843d" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  text: '<path d="M5 5h14M12 5v15M9 20h6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 5V4H4v12h1" fill="none" stroke="currentColor" stroke-width="1.8"/>',
  del: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
  undo: '<path d="M9 7H4V2M4 7a9 9 0 1 1-1 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  redo: '<path d="M15 7h5V2M20 7a9 9 0 1 0 1 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
};
const ico = (k) => raw(`<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`);
const TOOLS = [
  ['select', 'Seleccionar y mover (V)'], ['area', 'Área rectangular (A)'], ['zone', 'Área de forma libre (P)'], ['wall', 'Muro (M)'],
  ['door', 'Puerta (D)'], ['route', 'Vía de evacuación (E)'], ['text', 'Texto (T)'],
];

// ───────────── Estilos de la pantalla ─────────────
const CSS = `
.pl-head-site{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.pl-head-site select{padding:7px 8px;border:1px solid var(--line);background:var(--surface);border-radius:4px;max-width:260px;color:var(--fg)}
.pl-menu{position:relative}.pl-menu>summary{list-style:none}.pl-menu>summary::-webkit-details-marker{display:none}
.pl-menu>div{position:absolute;right:0;top:calc(100% + 4px);z-index:6;background:var(--surface);border:1px solid var(--line);border-radius:6px;box-shadow:0 8px 20px rgba(0,0,0,.18);padding:6px;display:flex;flex-direction:column;min-width:190px}
.pl-menu>div a,.pl-menu>div button{all:unset;cursor:pointer;padding:8px 10px;border-radius:4px;font-size:13px;color:var(--fg)}
.pl-menu>div a:hover,.pl-menu>div button:hover{background:var(--surface-2)}.pl-menu small{display:block;color:var(--muted);font-size:11px}
.pl-dirty{font:500 11px var(--f-mono);color:var(--warn)}
.pl-grid{display:grid;grid-template-columns:54px minmax(0,1fr) 340px;gap:12px;height:calc(100vh - 200px);min-height:540px}
.pl-grid.ro{grid-template-columns:minmax(0,1fr) 320px}
.pl-tools{display:flex;flex-direction:column;align-items:center;gap:3px;background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:6px 5px;overflow:auto}
.pl-tool{all:unset;box-sizing:border-box;cursor:pointer;width:42px;height:42px;flex:0 0 42px;border-radius:6px;display:flex;align-items:center;justify-content:center;color:var(--fg)}
.pl-tool:hover{background:var(--surface-2)}.pl-tool[aria-pressed="true"]{background:var(--accent-soft);color:var(--accent);box-shadow:inset 0 0 0 1.5px var(--accent)}
.pl-tool:focus-visible{outline:2px solid var(--accent)}.pl-tool:disabled{opacity:.35;cursor:default;background:none}
.pl-tool svg{width:23px;height:23px;display:block}
.pl-sep{width:28px;height:1px;background:var(--line);margin:4px 0;flex:0 0 1px}
.pl-stage{position:relative;display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:6px;overflow:hidden;min-width:0;min-height:0}
.pl-canvas{flex:1;position:relative;min-height:0}
.pl-canvas.pe-host{position:relative}
.pe-svg{position:absolute;inset:0;width:100%;height:100%;display:block;background:#e3e8e6;touch-action:none;user-select:none;-webkit-user-select:none;outline:none}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .pe-svg{background:#26322f}}
.pe-svg.pe-drawing{cursor:crosshair}.pe-svg.pe-panning{cursor:grabbing}
.pe-svg .rp-sign,.pe-svg .rp-risk,.pe-svg .rp-text,.pe-svg .rp-door,.pe-svg .rp-route,.pe-svg .rp-wall{cursor:move}
.pe-svg .rp-ghost{cursor:pointer}
.pe-h{fill:#fff;stroke:#1c5a4c;cursor:pointer}.pe-h.rot{fill:#1c5a4c;stroke:#fff;cursor:grab}.pe-h.mid{fill:#dcebe6;stroke:#1c5a4c;opacity:.9;cursor:copy}.pe-h.on{fill:#f6c200}
.pe-sel{fill:none;stroke:#1c5a4c;pointer-events:none}
.pe-draft{fill:rgba(28,90,76,.1);stroke:#1c5a4c;pointer-events:none}.pe-draft.wall{fill:none;stroke:#2f3b38;opacity:.6;stroke-linecap:square}.pe-draft.route{fill:none;stroke:#00843d;stroke-dasharray:14 8}
.pe-dot{fill:#1c5a4c;pointer-events:none}.pe-dot.first{fill:#f6c200;stroke:#1c5a4c}
.pe-dim{fill:#1c5a4c;font-weight:600;pointer-events:none}.pe-cross{stroke:#1c5a4c;pointer-events:none}
.pe-zoom{position:absolute;right:10px;top:10px;display:flex;flex-direction:column;z-index:2;box-shadow:0 1px 4px rgba(0,0,0,.18);border-radius:6px;overflow:hidden}
.pe-zoom button{width:34px;height:34px;border:0;border-top:1px solid var(--line);background:var(--surface);color:var(--fg);font-size:18px;line-height:1;cursor:pointer}
.pe-zoom button:first-child{border-top:0}.pe-zoom button:hover{background:var(--surface-2)}
.pe-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:#17211e;color:#fff;padding:7px 8px 7px 14px;border-radius:8px;font-size:13px;z-index:3;width:max-content;max-width:calc(100% - 24px);box-shadow:0 4px 14px rgba(0,0,0,.3)}
.pe-hint[hidden]{display:none}.pe-hint .btn{flex-shrink:0}
.pl-checks{position:absolute;left:10px;top:10px;z-index:2;display:flex;flex-direction:column;gap:5px;align-items:flex-start;max-width:calc(100% - 70px)}
.pl-check{all:unset;cursor:pointer;font-size:12px;font-weight:600;padding:5px 11px;border-radius:14px;background:#fbe9c8;color:#7a4700;box-shadow:0 1px 3px rgba(0,0,0,.14)}
.pl-check:hover{filter:brightness(.97)}.pl-check:focus-visible{outline:2px solid var(--accent)}
.pl-status{display:flex;gap:4px 10px;align-items:center;flex-wrap:wrap;padding:6px 10px;border-top:1px solid var(--line);font-size:12px;color:var(--muted)}
.pl-status .sp{flex:1}.pl-status .pl-tool{width:30px;height:30px;flex-basis:30px}.pl-status .pl-tool svg{width:18px;height:18px}
.pl-status label{display:flex;align-items:center;gap:5px;cursor:pointer}
.pl-side{display:flex;flex-direction:column;padding:0;overflow:hidden;min-height:0}
.pl-side .tabs{margin:0;padding:0 6px;flex-shrink:0;flex-wrap:nowrap}.pl-side .tabs button{padding:10px 9px;font-size:13px}
.pl-tab{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:12px}
.pl-tab h4{font:600 11px var(--f-body);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:4px 0 -4px}
.pl-tab .form{margin:0;gap:10px}
.pl-tab input[type=range]{width:100%;accent-color:var(--accent)}
.pl-ihead{display:flex;align-items:center;gap:10px}.pl-ihead b{font:700 17px/1.1 var(--f-display);text-transform:uppercase}
.pl-ihead svg{flex:0 0 auto}
.pl-empty{color:var(--muted);font-size:13px;line-height:1.5}
.pl-keys{display:grid;grid-template-columns:auto 1fr;gap:5px 10px;font-size:12px;color:var(--muted);align-items:start}.pl-keys kbd{justify-self:start}.pl-keys kbd{font:500 11px var(--f-mono);background:var(--surface-2);border:1px solid var(--line);border-bottom-width:2px;border-radius:3px;padding:1px 5px;color:var(--fg);white-space:nowrap}
.pl-rows{display:flex;flex-direction:column}
.pl-row{display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:10px 0;border-top:1px solid var(--line)}
.pl-row:first-child{border-top:0}.pl-row .t{font-size:13px;font-weight:600}.pl-row .m{font-size:12px;color:var(--muted)}
.pl-row select{width:100%;padding:6px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--fg);font-size:12px}
.pl-row.un select{border-color:var(--warn);background:var(--warn-soft)}
.pl-link{display:flex;gap:8px;align-items:flex-start;padding:7px 0;border-top:1px solid var(--line);font-size:12.5px;cursor:pointer}
.pl-link:first-child{border-top:0}.pl-link input{margin-top:2px;accent-color:var(--accent)}
.pl-n{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;border-radius:10px;font:700 11px var(--f-body);padding:0 5px;flex-shrink:0}
.pl-lib-cats{display:flex;gap:4px;flex-wrap:wrap}
.pl-lib-cats button{all:unset;cursor:pointer;font-size:11.5px;padding:4px 9px;border-radius:12px;background:var(--surface-2);color:var(--fg)}
.pl-lib-cats button[aria-pressed="true"]{background:var(--accent);color:var(--accent-fg)}
.pl-lib{display:grid;grid-template-columns:repeat(auto-fill,minmax(52px,1fr));gap:6px}
.pl-lib button{all:unset;box-sizing:border-box;cursor:grab;display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:6px;border:1px solid var(--line);background:#fff;padding:5px}
.pl-lib button:hover,.pl-lib button[aria-pressed="true"]{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.pl-lib button:focus-visible{outline:2px solid var(--accent)}.pl-lib svg{width:100%;height:100%}
.pl-search{width:100%;padding:8px 9px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--fg)}
.pl-sug{border:1px solid var(--accent);background:var(--accent-soft);border-radius:8px;padding:10px;display:flex;flex-direction:column;gap:8px}
.pl-sug h5{margin:6px 0 0;font-size:12px;color:var(--fg)}
.pl-sug label{display:grid;grid-template-columns:auto 28px minmax(0,1fr);gap:8px;align-items:center;font-size:12.5px;color:var(--fg);cursor:pointer}
.pl-sug label small{display:block;color:var(--muted);font-size:11px;line-height:1.25}
.pl-sug input{accent-color:var(--accent)}
.pl-res{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:8px;align-items:center;padding:7px 0;border-top:1px solid var(--line);font-size:12.5px}
.pl-res:first-of-type{border-top:0}.pl-res small{display:block;color:var(--muted);font-size:11px}
.pl-start .pl-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:12px;margin:14px 0}
.pl-card{all:unset;box-sizing:border-box;cursor:pointer;display:flex;flex-direction:column;gap:4px;border:1px solid var(--line);border-radius:8px;padding:10px;background:var(--surface);transition:border-color .12s,box-shadow .12s,transform .12s}
.pl-card:hover{border-color:var(--accent);box-shadow:0 6px 18px rgba(0,0,0,.08);transform:translateY(-1px)}.pl-card:focus-visible,.pl-card:focus-within{outline:2px solid var(--accent)}
.pl-card b{font:700 15px var(--f-display);text-transform:uppercase}.pl-card span{font-size:12px;color:var(--muted)}
.pl-thumb{height:120px;border-radius:5px;background:#eef2f0;display:flex;align-items:center;justify-content:center;overflow:hidden;margin-bottom:4px;color:var(--accent)}
.pl-thumb svg{width:100%;height:100%}
.pl-steps{margin:0;padding-left:20px;color:var(--muted);font-size:13px;display:flex;flex-direction:column;gap:3px}
.pl-banner{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin:-8px 0 12px;padding:10px 12px;border-radius:6px;background:var(--warn-soft);color:var(--warn);border-left:4px solid var(--warn);font-size:13px}
.pl-banner b{color:inherit}
.pl-ver{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 10px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}
.pl-ver .m{font-size:12px;color:var(--muted)}.pl-ver-prev{grid-column:1/-1;border:1px solid var(--line);border-radius:6px;overflow:hidden;background:#fff}
.pl-ver-prev svg{display:block;width:100%;height:auto}
@media (pointer:coarse){.pl-keys,.pl-keys-h{display:none}}
@media (max-width:1180px){.pl-grid{grid-template-columns:54px minmax(0,1fr);height:auto}.pl-grid.ro{grid-template-columns:minmax(0,1fr)}.pl-stage{height:68vh;min-height:420px}.pl-side{grid-column:1/-1}.pl-tab{max-height:none}}
@media (max-width:700px){.pl-grid{grid-template-columns:minmax(0,1fr)}.pl-tools{flex-direction:row;overflow-x:auto;padding:5px}.pl-sep{width:1px;height:28px;margin:0 3px}.pl-stage{height:62vh;min-height:360px}
  .pl-head-site select{max-width:170px}.pl-checks{max-width:calc(100% - 60px)}.pl-check{font-size:11px;padding:4px 9px}}
`;
function injectCss() {
  if (document.getElementById('plano-css')) return;
  const st = document.createElement('style');
  st.id = 'plano-css';
  st.textContent = CSS;
  document.head.appendChild(st);
}

// ───────────── Teclado global (una sola vez) ─────────────
let keysWired = false;
function wireKeys() {
  if (keysWired) return;
  keysWired = true;
  const onKey = (e) => {
    if (!S.editor || !S.el?.isConnected) return;
    if (document.querySelector('dialog[open]') || document.querySelector('#layer .drawer')) return;
    if (e.target.closest?.('input,textarea,select,[contenteditable="true"]')) return;
    if (e.type === 'keydown' && (e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) { e.preventDefault(); if (S.write) save(); return; }
    if (S.editor.handleKey(e)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  document.addEventListener('click', (e) => { for (const d of $$('.pl-menu[open]')) if (!d.contains(e.target)) d.open = false; }, { capture: true });
  window.addEventListener('beforeunload', (e) => { if (S.dirty && S.el?.isConnected) { e.preventDefault(); e.returnValue = ''; } });
}

// ───────────── Pantalla ─────────────
export async function render(el) {
  injectCss();
  wireKeys();
  S.editor?.destroy();
  const sites = state.sites.filter((s) => s.active);
  if (!sites.length) {
    mount(el, html`${pageHead('Mapa de riesgos', 'Plano de cada lugar de trabajo con sus riesgos, señalética y evacuación')}<div class="panel empty">Primero registra un lugar de trabajo u obra en Configuración.</div>`);
    return;
  }
  if (state.siteFilter && state.siteFilter !== S.lastFilter) S.siteId = state.siteFilter;
  S.lastFilter = state.siteFilter;
  const list = await api.get('/api/riskplan').catch(() => ({ sites: [] }));
  if (!sites.some((s) => s.id === S.siteId)) {
    // Sin lugar elegido: el primero que ya tiene plano, si no el primero con matriz IPER.
    const st = (id) => list.sites.find((x) => x.id === id)?.status;
    S.siteId = (sites.find((s) => st(s.id)?.exists) ?? sites.find((s) => st(s.id)?.iper_rows > 0) ?? sites[0]).id;
  }
  const data = await api.get(`/api/riskplan/${S.siteId}`);
  if (!el.isConnected) return;
  const write = can('iper.write');
  S = {
    siteId: S.siteId, lastFilter: S.lastFilter, el, data, list: list.sites, write, editor: null,
    rows: data.rows, rowsById: Object.fromEntries(data.rows.map((r) => [r.id, r])),
    version: data.map?.version ?? 0, savedJson: data.map ? JSON.stringify(data.map.doc) : null, dirty: false,
    tab: write ? 'elemento' : 'riesgos', sugs: null, libCat: 'todas', libQ: '', status: data.status, keepTab: false,
  };
  paint();
  // Borrador local sin guardar (por ejemplo, si se cerró la pestaña): se ofrece recuperarlo.
  if (write) {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY(S.siteId)) || 'null'); } catch { draft = null; }
    if (draft?.doc && draft.base === S.version && JSON.stringify(draft.doc) !== S.savedJson) {
      if (await ask(`Hay cambios sin guardar de este plano (${fmtDateTime(draft.at)}). ¿Quieres recuperarlos?`, { title: 'Borrador encontrado', confirmLabel: 'Recuperar' })) {
        startEditor(draft.doc, { dirty: true });
      } else clearDraft();
    } else if (draft) clearDraft();
  }
}

const site = () => S.data.site;
const bgUrl = (fileId) => `/api/riskplan/${encodeURIComponent(S.siteId)}/background/${encodeURIComponent(fileId)}`;
const clearDraft = () => { try { localStorage.removeItem(DRAFT_KEY(S.siteId)); } catch { /* sin almacenamiento */ } };

function paint() {
  const { el, data, write } = S;
  const hasDoc = Boolean(data.map);
  const opt = (s) => {
    const st = S.list.find((x) => x.id === s.id)?.status;
    const tag = !st ? '' : !st.exists ? ' · sin plano' : st.outdated ? ' · desactualizado' : '';
    return html`<option value="${s.id}" ${s.id === S.siteId ? 'selected' : ''}>${s.name}${tag}</option>`;
  };
  mount(el, html`
    ${pageHead('Mapa de riesgos', 'Plano del lugar con los riesgos de la MIPER, la señalética y las vías de evacuación (DS 44, art. 62)', html`
      <label class="pl-head-site"><span>Lugar</span><select id="pl-site" aria-label="Lugar de trabajo">${state.sites.filter((s) => s.active).map(opt)}</select></label>
      ${hasDoc ? html`<button class="btn" id="pl-versions" type="button">Versiones</button>` : ''}
      <details class="pl-menu" id="pl-print" ${hasDoc ? '' : 'hidden'}><summary class="btn">Imprimir</summary><div>
        <a href="/api/riskplan/${S.siteId}/print?size=A3" target="_blank" rel="noopener" data-print="A3">A3 horizontal<small>Para publicar en el lugar</small></a>
        <a href="/api/riskplan/${S.siteId}/print?size=A4" target="_blank" rel="noopener" data-print="A4">A4 horizontal<small>Plano y tabla en dos hojas</small></a></div></details>
      <details class="pl-menu" id="pl-dl" ${hasDoc ? '' : 'hidden'}><summary class="btn">Descargar</summary><div>
        <button type="button" data-dl="png">Imagen PNG<small>Para enviar por WhatsApp o correo</small></button>
        <button type="button" data-dl="svg">Archivo SVG<small>Vectorial, se agranda sin perder calidad</small></button></div></details>
      ${write ? html`<span class="pl-dirty" id="pl-dirty" hidden>● sin guardar</span><button class="btn primary" id="pl-save" type="button" ${hasDoc ? '' : 'hidden'}>Guardar</button>` : ''}`)}
    <div id="pl-banners"></div>
    <div id="pl-body"></div>`);
  $('#pl-site', el).addEventListener('change', async (e) => {
    if (S.dirty && !(await ask('Los cambios sin guardar quedan como borrador en este equipo. ¿Cambiar de lugar?', { title: 'Cambios sin guardar', confirmLabel: 'Cambiar' }))) { e.target.value = S.siteId; return; }
    S.siteId = e.target.value;
    render(el).catch(showError);
  });
  $('#pl-versions', el)?.addEventListener('click', openVersions);
  $('#pl-save', el)?.addEventListener('click', (e) => busy(e.currentTarget, save));
  el.querySelector('#pl-print > div').addEventListener('click', (e) => {
    const a = e.target.closest('[data-print]');
    if (!a) return;
    if (!S.data.map && !S.editor) { e.preventDefault(); toast('Primero crea y guarda el plano.', 'err'); return; }
    if (S.dirty && S.write) {
      e.preventDefault();
      const win = window.open('about:blank', '_blank');
      save().then((ok) => { if (ok && win) win.location.href = a.href; else win?.close(); });
    }
    $('#pl-print', el).open = false;
  });
  el.querySelector('#pl-dl > div').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dl]');
    if (!b) return;
    $('#pl-dl', el).open = false;
    exportPoster(b.dataset.dl).catch(showError);
  });
  paintBanners();
  if (hasDoc) startEditor(data.map.doc, { dirty: false });
  else paintStart();
}

function paintBanners() {
  const box = $('#pl-banners', S.el);
  if (!box) return;
  const st = S.status;
  if (st?.exists && st.outdated) {
    mount(box, html`<div class="pl-banner" role="status"><span><b>Mapa desactualizado:</b> la matriz de riesgos (MIPER) de este lugar cambió${st.iper_at ? ` el ${fmtDate(st.iper_at)}` : ''}, después de la última actualización del mapa${st.based_on ? ` (basado en la MIPER del ${fmtDate(st.based_on)})` : ''}. Revisa los riesgos de cada área y guarda para actualizarlo.</span>
      ${S.editor ? html`<button class="btn small" type="button" id="pl-go-risks">Revisar riesgos</button>` : ''}</div>`);
    $('#pl-go-risks', box)?.addEventListener('click', () => setTab('riesgos'));
  } else box.innerHTML = '';
}

// ───────────── Inicio: plantillas, subir plano o en blanco ─────────────
function paintStart() {
  const body = $('#pl-body', S.el);
  if (!S.write) {
    mount(body, html`<div class="panel empty">Este lugar aún no tiene mapa de riesgos. El prevencionista puede crearlo desde aquí.</div>`);
    return;
  }
  const thumb = (k) => raw(renderMapSvg(makeTemplate(k, uid), { labels: false }));
  mount(body, html`<section class="panel pl-start">
    <h2>Crear el mapa de riesgos de ${site().name}</h2>
    <p class="pl-empty" style="margin:0">Elige un punto de partida. Después podrás mover, agrandar o renombrar cada área.</p>
    <div class="pl-cards">
      ${Object.entries(TEMPLATES).map(([k, t]) => html`<button class="pl-card" type="button" data-tpl="${k}"><div class="pl-thumb">${thumb(k)}</div><b>${t.label}</b><span>${t.hint}</span></button>`)}
      <label class="pl-card"><input type="file" id="pl-upload" accept="image/jpeg,image/png,image/webp,application/pdf" class="sr"><div class="pl-thumb"><svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true"><path d="M8 34v6h32v-6M24 30V8M15 17l9-9 9 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div><b>Subir plano</b><span>Foto o imagen del plano real (JPG, PNG o WebP) y dibuja encima</span></label>
      <button class="pl-card" type="button" data-tpl="blank"><div class="pl-thumb"><svg viewBox="0 0 48 48" width="56" height="56" aria-hidden="true"><path d="M24 10v28M10 24h28" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></div><b>En blanco</b><span>Dibuja las áreas desde cero sobre la cuadrícula</span></button>
    </div>
    <ol class="pl-steps"><li>Dibuja o ajusta las áreas y ponles nombre.</li><li>Las filas de la matriz IPER se ubican solas en el área que coincide por nombre (puedes corregirlo).</li><li>Pide la <b>señalética sugerida</b> y acepta la que corresponda.</li><li>Traza las vías de evacuación, salidas y punto de encuentro.</li><li>Guarda, imprime en A3 y publícalo en el lugar.</li></ol>
  </section>`);
  body.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tpl]');
    if (!b) return;
    const doc = b.dataset.tpl === 'blank' ? emptyDoc() : makeTemplate(b.dataset.tpl, uid);
    doc.title = `Mapa de riesgos – ${site().name}`;
    prepareNew(doc);
    startEditor(doc, { dirty: true });
    if (b.dataset.tpl !== 'blank') toast('Plantilla creada: ajusta las áreas a tu lugar y guarda.');
  });
  $('#pl-upload', body).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const doc = emptyDoc();
    doc.title = `Mapa de riesgos – ${site().name}`;
    const ok = await uploadBackground(file, doc, true);
    if (!ok) return;
    startEditor(doc, { dirty: true });
    S.editor.setTool('area');
    toast('Plano cargado: dibuja las áreas encima con la herramienta Área.');
  });
}

function prepareNew(doc) {
  autoLink(doc, S.rows);
  syncRiskMarkers(doc, S.rowsById, uid);
}

// ───────────── Editor ─────────────
function startEditor(doc, { dirty }) {
  const body = $('#pl-body', S.el);
  const ro = !S.write;
  mount(body, html`<div class="pl-grid ${ro ? 'ro' : ''}">
    ${ro ? '' : html`<nav class="pl-tools" aria-label="Herramientas de dibujo">
      ${TOOLS.map(([k, label]) => html`<button class="pl-tool" type="button" data-tool="${k}" title="${label}" aria-label="${label}" aria-pressed="${k === 'select'}">${ico(k)}</button>`)}
      <div class="pl-sep"></div>
      <button class="pl-tool" type="button" data-quick="e_salida_der" title="Poner salida de emergencia" aria-label="Poner salida de emergencia">${raw(signSvg('e_salida_der', 26, false))}</button>
      <button class="pl-tool" type="button" data-quick="e_punto" title="Poner punto de encuentro" aria-label="Poner punto de encuentro">${raw(signSvg('e_punto', 26, false))}</button>
      <button class="pl-tool" type="button" data-quick="f_extintor" title="Poner extintor" aria-label="Poner extintor">${raw(signSvg('f_extintor', 26, false))}</button>
      <div class="pl-sep"></div>
      <button class="pl-tool" type="button" data-act="dup" title="Duplicar (Ctrl+D)" aria-label="Duplicar" disabled>${ico('dup')}</button>
      <button class="pl-tool" type="button" data-act="del" title="Eliminar (Supr)" aria-label="Eliminar" disabled>${ico('del')}</button>
    </nav>`}
    <section class="pl-stage">
      <div class="pl-canvas" id="pl-canvas"></div>
      <div class="pl-checks" id="pl-checks"></div>
      <div class="pl-status">
        ${ro ? '' : html`<button class="pl-tool" type="button" id="pl-undo" title="Deshacer (Ctrl+Z)" aria-label="Deshacer" disabled>${ico('undo')}</button><button class="pl-tool" type="button" id="pl-redo" title="Rehacer (Ctrl+Y)" aria-label="Rehacer" disabled>${ico('redo')}</button>
        <label><input type="checkbox" id="pl-snap" checked> Ajustar a la cuadrícula</label>`}
        <span class="sp"></span><span id="pl-count"></span><span class="mono" id="pl-zoom">100%</span>
      </div>
    </section>
    <aside class="pl-side panel">
      <div class="tabs" role="tablist">${(ro ? [['riesgos', 'Riesgos'], ['senales', 'Leyenda'], ['elemento', 'Detalle']] : [['elemento', 'Elemento'], ['riesgos', 'Riesgos'], ['senales', 'Señales'], ['plano', 'Plano']])
        .map(([k, l]) => html`<button type="button" role="tab" data-tab="${k}" aria-selected="${S.tab === k}">${l}${k === 'riesgos' ? html` <span class="pill mute" id="pl-unl" hidden></span>` : ''}</button>`)}</div>
      <div class="pl-tab" id="pl-tab" role="tabpanel"></div>
    </aside>
  </div>`);
  const ed = createEditor($('#pl-canvas', body), {
    doc, readOnly: ro, bgHref: doc.bg ? bgUrl(doc.bg.file) : null,
    onChange: (d, committed) => onDocChange(committed),
    onSelect: (it) => onSelect(it),
    onTool: (t, signId) => {
      $$('[data-tool]', body).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === t)));
      $$('[data-quick]', body).forEach((b) => b.setAttribute('aria-pressed', String(t === 'sign' && b.dataset.quick === signId)));
      $$('.pl-lib [data-sign]', body).forEach((b) => b.setAttribute('aria-pressed', String(t === 'sign' && b.dataset.sign === signId)));
    },
    onText: () => askText('Texto a mostrar en el plano', '', { title: 'Agregar texto', confirmLabel: 'Agregar' }),
    onEditName: (it) => { setTab('elemento'); requestAnimationFrame(() => { const i = $('#pl-tab [data-f="name"], #pl-tab [data-f="text"]', S.el); i?.focus(); i?.select(); }); },
    onGhost: (key) => toggleSug(key),
    onInfo: () => setTab('elemento'),
    onView: (k) => { const z = $('#pl-zoom', S.el); if (z) z.textContent = `${Math.round(k * 100)}%`; },
  });
  S.editor = ed;
  for (const id of ['#pl-print', '#pl-dl', '#pl-save']) { const x = $(id, S.el); if (x) x.hidden = false; }
  ed.setRows(S.rows);
  if (S.write && !dirty) {
    // Si cambió la matriz, se agregan los marcadores de filas nuevas sin marcar el plano como modificado.
    const d = ed.doc;
    const before = JSON.stringify(d);
    syncRiskMarkers(d, S.rowsById, uid);
    if (JSON.stringify(d) !== before) ed.setDoc(d, { resetHistory: true });
  }
  S.dirty = dirty;
  body.addEventListener('click', onBodyClick);
  $('#pl-snap', body)?.addEventListener('change', (e) => ed.setSnap(e.target.checked));
  $('#pl-undo', body)?.addEventListener('click', () => ed.undo());
  $('#pl-redo', body)?.addEventListener('click', () => ed.redo());
  $('.pl-side .tabs', body).addEventListener('click', (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); });
  paintBanners();
  refreshChrome();
  renderTab();
}

function onBodyClick(e) {
  const ed = S.editor;
  const t = e.target.closest('[data-tool]');
  if (t) { ed.setTool(t.dataset.tool); return; }
  const q = e.target.closest('[data-quick]');
  if (q) { S.keepTab = true; ed.setTool('sign', q.dataset.quick); return; }
  const a = e.target.closest('.pl-tools [data-act]');
  if (a && ed.selected) {
    if (a.dataset.act === 'dup') { const c = ed.duplicate(ed.selected.id); if (c) ed.select(c.id); }
    if (a.dataset.act === 'del') ed.remove(ed.selected.id);
  }
}

let draftTimer = 0;
function onDocChange(committed) {
  const json = JSON.stringify(S.editor.doc);
  S.dirty = json !== S.savedJson;
  if (committed) {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      if (!S.write) return;
      try {
        if (S.dirty) localStorage.setItem(DRAFT_KEY(S.siteId), JSON.stringify({ base: S.version, at: new Date().toISOString(), doc: S.editor.doc }));
        else clearDraft();
      } catch { /* sin espacio */ }
    }, 600);
    refreshChrome();
    if (!S.inspectorEditing) renderTab();
    S.inspectorEditing = false;
  } else {
    const d = $('#pl-dirty', S.el);
    if (d) d.hidden = !S.dirty;
  }
}

function onSelect(it) {
  const b = $('#pl-body', S.el);
  $$('.pl-tools [data-act]', b).forEach((x) => { x.disabled = !it || it.t === 'risk'; });
  if (!it) { if (S.tab === 'elemento') renderTab(); return; }
  if (S.keepTab) { S.keepTab = false; if (S.tab === 'senales') return; }
  if (it && S.tab !== 'elemento' && !(S.tab === 'senales' && S.sugs)) setTab('elemento');
  else if (S.tab === 'elemento') renderTab();
}

function refreshChrome() {
  const ed = S.editor;
  if (!ed) return;
  const d = $('#pl-dirty', S.el);
  if (d) d.hidden = !S.dirty;
  const u = $('#pl-undo', S.el);
  if (u) u.disabled = !ed.canUndo();
  const r = $('#pl-redo', S.el);
  if (r) r.disabled = !ed.canRedo();
  const doc = ed.doc;
  const sum = mapSummary(doc);
  const linked = new Set(doc.items.filter(isArea).flatMap((a) => a.iper ?? []));
  const unlinked = S.rows.filter((r2) => !linked.has(r2.id)).length;
  const unl = $('#pl-unl', S.el);
  if (unl) { unl.hidden = !unlinked; unl.style.display = unlinked ? '' : 'none'; unl.textContent = String(unlinked); unl.title = `${unlinked} riesgo(s) sin ubicar`; }
  $('#pl-count', S.el).textContent = `${sum.areas} áreas · ${doc.items.filter((x) => x.t === 'risk').length} riesgos · ${sum.signs} señales`;
  const checks = [];
  if (!sum.areas) checks.push(['area', 'Dibuja las áreas del lugar']);
  if (!sum.has_exit) checks.push(['exit', '⚠ Falta salida de emergencia']);
  if (!sum.has_meeting_point) checks.push(['meet', '⚠ Falta punto de encuentro']);
  if (!sum.routes && sum.areas) checks.push(['route', '⚠ Sin vías de evacuación']);
  if (unlinked && sum.areas) checks.push(['risks', `${unlinked} riesgo(s) de la MIPER sin ubicar`]);
  mount($('#pl-checks', S.el), html`${checks.map(([k, label]) => html`<button class="pl-check" type="button" data-check="${k}">${label}</button>`)}`);
  $('#pl-checks', S.el).onclick = (e) => {
    const k = e.target.closest('[data-check]')?.dataset.check;
    if (!k) return;
    if (!S.write) { if (k === 'risks') setTab('riesgos'); return; }
    if (k === 'area') ed.setTool('area');
    if (k === 'exit') { S.keepTab = true; ed.setTool('sign', 'e_salida_der'); }
    if (k === 'meet') { S.keepTab = true; ed.setTool('sign', 'e_punto'); }
    if (k === 'route') ed.setTool('route');
    if (k === 'risks') setTab('riesgos');
  };
}

function setTab(tab) {
  S.tab = tab;
  $$('.pl-side [data-tab]', S.el).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  renderTab();
}

function renderTab() {
  const box = $('#pl-tab', S.el);
  if (!box || !S.editor) return;
  const fn = { elemento: tabElement, riesgos: tabRisks, senales: tabSigns, plano: tabPlan }[S.tab] ?? tabElement;
  const keepScroll = box.dataset.tab === S.tab ? box.scrollTop : 0;
  box.oninput = null; box.onchange = null; box.onclick = null; box.ondragstart = null;
  box.dataset.tab = S.tab;
  fn(box);
  box.scrollTop = keepScroll;
}

// Campos del inspector: data-f="campo" (number/range/text/select). Cambios en vivo y un paso de deshacer al soltar.
function wireFields(box, it) {
  const ed = S.editor;
  const val = (inp) => (inp.type === 'number' || inp.type === 'range' ? Number(inp.value) : inp.value);
  box.oninput = (e) => {
    const f = e.target.dataset?.f;
    if (!f || !it) return;
    const v = val(e.target);
    if ((e.target.type === 'number' || e.target.type === 'range') && !Number.isFinite(v)) return;
    S.inspectorEditing = true;
    const patch = { [f]: v };
    if (f === 'name' && isArea(it) && (it.kind === 'otro' || !it.kind)) patch.kind = AREA_KIND_KEYS.find((k) => k !== 'otro' && AREA_KINDS[k][1].test(norm(v))) ?? 'otro';
    ed.update(it.id, patch, { commit: false });
    if (patch.kind) { const k = box.querySelector('[data-f="kind"]'); if (k) k.value = patch.kind; }
    const out = box.querySelector(`[data-out="${f}"]`);
    if (out) out.textContent = String(v);
  };
  box.onchange = (e) => {
    if (!e.target.dataset?.f || !it) return;
    S.inspectorEditing = e.target.tagName !== 'SELECT';
    ed.commit();
  };
}

const levelPill = (lv) => (lv ? html`<span class="pill ${LVL_CLASS[lv]}">${LEVEL_LABEL[lv]}</span>` : html`<span class="pill mute">Sin riesgos</span>`);
const rowLabel = (r) => html`<b>${r.hazard}</b> → ${r.risk}`;

function tabElement(box) {
  const ed = S.editor;
  const it = ed.selected;
  const ro = !S.write;
  if (!it) {
    const sum = mapSummary(ed.doc);
    mount(box, html`<p class="pl-empty">${ro ? 'Toca un área, un número o una señal del plano para ver su detalle.' : 'Toca un elemento del plano para editarlo, o elige una herramienta a la izquierda para dibujar.'}</p>
      ${ro ? '' : html`<h4 class="pl-keys-h">Atajos</h4><div class="pl-keys">
        <kbd>V A P M D E T</kbd><span>Seleccionar, área, forma libre, muro, puerta, evacuación, texto</span>
        <kbd>Supr</kbd><span>Eliminar lo seleccionado (o el punto marcado)</span>
        <kbd>Ctrl Z / Ctrl Y</kbd><span>Deshacer / rehacer</span><kbd>Ctrl D</kbd><span>Duplicar</span>
        <kbd>R</kbd><span>Girar 90°</span><kbd>Flechas</kbd><span>Mover (Mayús: un cuadro)</span>
        <kbd>Alt</kbd><span>Mover sin ajustar a la cuadrícula</span><kbd>Rueda / pellizco</kbd><span>Zoom</span>
        <kbd>Espacio + arrastrar</kbd><span>Mover la vista</span><kbd>Doble clic</kbd><span>En un borde agrega un punto; en un punto lo quita</span>
        <kbd>Ctrl S</kbd><span>Guardar</span></div>`}
      <h4>Resumen</h4><p class="pl-empty">${sum.areas} áreas, ${sum.signs} señales, ${sum.routes} vías de evacuación.</p>`);
    return;
  }
  const dis = ro ? 'disabled' : '';
  const actions = ro || it.t === 'risk' ? '' : html`<div class="btns"><button class="btn small" type="button" data-el="dup">Duplicar</button><button class="btn small danger" type="button" data-el="del">Eliminar</button></div>`;
  if (isArea(it)) {
    const lv = areaLevel(it, S.rowsById);
    const nums = riskNumbers(ed.doc, S.rowsById);
    const marks = Object.fromEntries(ed.doc.items.filter((x) => x.t === 'risk' && x.area === it.id).map((m) => [m.iper, nums.get(m.id)]));
    mount(box, html`<div class="pl-ihead"><b>Área</b>${levelPill(lv)}</div>
      <div class="form">
        <label>Nombre<input data-f="name" value="${it.name}" maxlength="80" list="pl-area-names" placeholder="Ej.: Bodega" ${dis}></label>
        <datalist id="pl-area-names">${[...new Set([...AREA_NAMES, ...(state.areas ?? [])])].map((n) => html`<option value="${n}"></option>`)}</datalist>
        <label>Tipo de área<select data-f="kind" ${dis}>${AREA_KIND_KEYS.map((k) => html`<option value="${k}" ${it.kind === k ? 'selected' : ''}>${AREA_KINDS[k][0]}</option>`)}</select></label>
        ${it.t === 'area' ? html`<div class="row2"><label>Ancho<input type="number" data-f="w" value="${it.w}" min="10" step="10" ${dis}></label><label>Alto<input type="number" data-f="h" value="${it.h}" min="10" step="10" ${dis}></label></div>
          <label>Giro (grados)<input type="number" data-f="rot" value="${it.rot || 0}" step="15" min="-180" max="180" ${dis}></label>` : html`<p class="hint" style="margin:0">${it.pts.length} puntos. Arrastra los puntos para ajustar la forma; doble clic en un borde agrega uno.</p>`}
      </div>
      <h4>Riesgos de la MIPER en esta área</h4>
      ${S.rows.length ? html`<div>${S.rows.map((r) => html`<label class="pl-link"><input type="checkbox" data-link="${r.id}" ${(it.iper ?? []).includes(r.id) ? 'checked' : ''} ${dis}>
        <span>${marks[r.id] ? html`<span class="pl-n" style="background:${LEVEL_STYLE[r.level].mark};color:${LEVEL_STYLE[r.level].text}">${marks[r.id]}</span> ` : ''}${rowLabel(r)} ${levelPill(r.level)}<br><span class="hint">${r.process} · ${r.activity}</span></span></label>`)}</div>`
        : html`<p class="pl-empty">La matriz IPER de este lugar está vacía. <a href="#/iper">Ir a la matriz IPER</a></p>`}
      ${ro ? '' : html`<button class="btn small" type="button" data-el="suggest">Sugerir señalética para esta área</button>`}
      ${actions}`);
    wireFields(box, it);
    box.onclick = (e) => {
      const b = e.target.closest('[data-el]')?.dataset.el;
      if (b === 'suggest') { setTab('senales'); suggest(it.id); }
      else elementAction(b, it);
    };
    const fieldsChange = box.onchange;
    box.onchange = (e) => {
      const id = e.target.dataset?.link;
      if (!id) { fieldsChange(e); return; }
      const cur = ed.doc.items.find((x) => x.id === it.id);
      cur.iper = e.target.checked ? [...new Set([...(cur.iper ?? []), id])] : (cur.iper ?? []).filter((x) => x !== id);
      ed.commit();
    };
    return;
  }
  if (it.t === 'sign') {
    const s = signById(it.sign);
    const res = it.res ? S.data.resources.find((r) => r.key === it.res) : null;
    mount(box, html`<div class="pl-ihead">${raw(signSvg(it.sign, 56))}<div><b>Señal</b><div class="hint">${SIGN_CATS[s.cat].label}</div></div></div>
      <div class="form">
        <label>Tipo de señal<select data-f="sign" ${dis}>${Object.entries(SIGN_CATS).map(([c, cat]) => html`<optgroup label="${cat.label}">${SIGNS.filter((x) => x.cat === c).map((x) => html`<option value="${x.id}" ${x.id === it.sign ? 'selected' : ''}>${x.name}</option>`)}</optgroup>`)}</select></label>
        <label>Tamaño: <span data-out="s">${it.s}</span><input type="range" data-f="s" min="14" max="120" step="2" value="${it.s}" ${dis}></label>
        <label>Ubicación o nota (aparece al pasar el cursor)<input data-f="note" value="${it.note ?? ''}" maxlength="200" placeholder="Ej.: junto al portón de carga" ${dis}></label>
      </div>
      ${res ? html`<p class="hint">Recurso del plan de emergencia: <b>${RES_LABEL[res.kind] ?? res.kind} ${res.code}</b>${res.location ? ` · ${res.location}` : ''}</p>` : ''}
      ${actions}`);
    wireFields(box, it);
    box.onclick = (e) => elementAction(e.target.closest('[data-el]')?.dataset.el, it);
    return;
  }
  if (it.t === 'risk') {
    const r = S.rowsById[it.iper];
    const n = riskNumbers(ed.doc, S.rowsById).get(it.id);
    const area = ed.doc.items.find((x) => x.id === it.area);
    mount(box, html`<div class="pl-ihead"><span class="pl-n" style="background:${LEVEL_STYLE[r?.level ?? 'tolerable'].mark};color:${LEVEL_STYLE[r?.level ?? 'tolerable'].text};font-size:14px;height:28px;min-width:28px;border-radius:14px">${n}</span><b>Riesgo</b>${levelPill(r?.level)}</div>
      ${r ? html`<p style="margin:0">${rowLabel(r)}</p><p class="hint" style="margin:0">${r.process} · ${r.activity}${area ? ` · Área: ${area.name || 'sin nombre'}` : ''}</p>
        <h4>Medidas de control</h4>${r.controls.length ? html`<ul style="margin:0;padding-left:18px;font-size:13px">${r.controls.map((c) => html`<li><b>${c.label}:</b> ${c.text}</li>`)}</ul>` : html`<p class="pl-empty">Sin medidas registradas en la MIPER.</p>`}
        ${r.residual_level ? html`<p class="hint">Riesgo residual: ${LEVEL_LABEL[r.residual_level]}</p>` : ''}` : ''}
      <p class="hint">El número se asigna solo (primero los más graves). Arrástralo para ubicarlo en el punto exacto.</p>
      ${ro ? '' : html`<button class="btn small" type="button" data-el="unlink">Quitar este riesgo del área</button>`}`);
    box.onclick = (e) => {
      if (e.target.closest('[data-el]')?.dataset.el !== 'unlink' || !area) return;
      area.iper = (area.iper ?? []).filter((x) => x !== it.iper);
      ed.select(null);
      ed.commit();
    };
    return;
  }
  const titles = { wall: 'Muro', door: 'Puerta', route: 'Vía de evacuación', text: 'Texto' };
  let fields = '';
  if (it.t === 'wall') fields = html`<label>Grosor: <span data-out="th">${it.th}</span><input type="range" data-f="th" min="2" max="30" value="${it.th}" ${dis}></label><p class="hint" style="margin:0">Arrastra los puntos para ajustar; doble clic en el muro agrega un punto.</p>`;
  if (it.t === 'door') fields = html`<label>Ancho: <span data-out="w">${it.w}</span><input type="range" data-f="w" min="16" max="240" step="4" value="${it.w}" ${dis}></label><label>Giro (grados)<input type="number" data-f="rot" value="${it.rot || 0}" step="15" ${dis}></label><p class="hint" style="margin:0">Arrastra el punto del extremo para orientarla.</p>`;
  if (it.t === 'route') fields = html`<p class="hint" style="margin:0">${it.pts.length} puntos. La flecha indica el sentido de la evacuación.</p>${ro ? '' : html`<button class="btn small" type="button" data-el="reverse">Invertir sentido</button>`}`;
  if (it.t === 'text') fields = html`<label>Texto<input data-f="text" value="${it.text}" maxlength="120" ${dis}></label><label>Tamaño: <span data-out="fs">${it.fs}</span><input type="range" data-f="fs" min="8" max="72" value="${it.fs}" ${dis}></label><label>Giro (grados)<input type="number" data-f="rot" value="${it.rot || 0}" step="15" ${dis}></label>`;
  mount(box, html`<div class="pl-ihead"><b>${titles[it.t] ?? 'Elemento'}</b></div><div class="form">${fields}</div>${actions}`);
  wireFields(box, it);
  box.onclick = (e) => {
    const b = e.target.closest('[data-el]')?.dataset.el;
    if (b === 'reverse') { it.pts.reverse(); ed.commit(); return; }
    elementAction(b, it);
  };
}

function elementAction(action, it) {
  const ed = S.editor;
  if (action === 'dup') { const c = ed.duplicate(it.id); if (c) ed.select(c.id); }
  if (action === 'del') ed.remove(it.id);
}

// ───────────── Riesgos (MIPER) ─────────────
function tabRisks(box) {
  const ed = S.editor;
  const doc = ed.doc;
  const areas = doc.items.filter(isArea);
  const nums = riskNumbers(doc, S.rowsById);
  const where = (rid) => areas.filter((a) => (a.iper ?? []).includes(rid));
  const numOf = (rid) => doc.items.filter((m) => m.t === 'risk' && m.iper === rid).map((m) => nums.get(m.id)).filter(Boolean);
  const placed = S.rows.filter((r) => where(r.id).length).length;
  const ro = !S.write;
  if (!S.rows.length) {
    mount(box, html`<p class="pl-empty">La matriz IPER de este lugar no tiene filas. Los riesgos del mapa salen de la MIPER: complétala primero.</p><a class="btn small" href="#/iper">Ir a la matriz IPER</a>`);
    return;
  }
  const sorted = [...S.rows].sort((a, b) => ['intolerable', 'importante', 'moderado', 'tolerable'].indexOf(a.level) - ['intolerable', 'importante', 'moderado', 'tolerable'].indexOf(b.level));
  mount(box, html`<p class="pl-empty" style="margin:0"><b>${placed} de ${S.rows.length}</b> riesgos de la MIPER ubicados en el plano. Cada área toma el color de su riesgo más alto.</p>
    ${ro ? '' : html`<button class="btn small" type="button" id="pl-autolink" ${areas.length ? '' : 'disabled'}>Ubicar automáticamente por nombre</button>`}
    <div class="legend" style="padding:0;border:0">${['intolerable', 'importante', 'moderado', 'tolerable'].map((l) => html`<span><i class="dot" style="background:${LEVEL_STYLE[l].fill};width:12px;flex:none"></i>${LEVEL_LABEL[l]}</span>`)}</div>
    <div class="pl-rows">${sorted.map((r) => {
      const w = where(r.id);
      const n = numOf(r.id);
      return html`<div class="pl-row ${w.length ? '' : 'un'}"><div><span class="pill ${LVL_CLASS[r.level]}">${LEVEL_LABEL[r.level]}</span> ${n.length ? html`<span class="pl-n" style="background:${LEVEL_STYLE[r.level].mark};color:${LEVEL_STYLE[r.level].text}">${n.join(', ')}</span>` : ''}
        <div class="t" style="margin-top:4px">${r.hazard} → ${r.risk}</div><div class="m">${r.process} · ${r.activity}</div></div>
        ${ro ? html`<div class="m">Área: ${w.map((a) => a.name || 'sin nombre').join(', ') || 'sin ubicar'}</div>` : html`<select data-row="${r.id}" aria-label="Área donde ocurre">
          <option value="">— Sin ubicar en el plano —</option>${w.length > 1 ? html`<option value="__multi" selected disabled>En ${w.length} áreas</option>` : ''}
          ${areas.map((a) => html`<option value="${a.id}" ${w.length === 1 && w[0].id === a.id ? 'selected' : ''}>${a.name || 'Área sin nombre'}</option>`)}</select>`}</div>`;
    })}</div>`);
  $('#pl-autolink', box)?.addEventListener('click', () => {
    const n = autoLink(ed.doc, S.rows);
    ed.commit();
    toast(n ? `${n} riesgo(s) ubicados según el nombre del área.` : 'No se encontraron coincidencias por nombre. Elige el área de cada riesgo en la lista.');
  });
  box.onchange = (e) => {
    const rid = e.target.dataset?.row;
    if (!rid) return;
    for (const a of ed.doc.items.filter(isArea)) a.iper = (a.iper ?? []).filter((x) => x !== rid);
    const target = ed.doc.items.find((a) => a.id === e.target.value);
    if (target) target.iper = [...(target.iper ?? []), rid];
    ed.commit();
  };
  box.onclick = null;
}

// ───────────── Señales: sugerencias, recursos y biblioteca ─────────────
function tabSigns(box) {
  const ed = S.editor;
  const ro = !S.write;
  if (ro) {
    const used = [...new Set(ed.doc.items.filter((x) => x.t === 'sign').map((x) => x.sign))];
    mount(box, html`<h4>Nivel de riesgo</h4><div class="pl-keys" style="grid-template-columns:24px 1fr">${['intolerable', 'importante', 'moderado', 'tolerable'].map((l) => html`<i style="display:block;width:22px;height:14px;background:${LEVEL_STYLE[l].fill};border:1.5px solid ${LEVEL_STYLE[l].stroke}"></i><span>${LEVEL_LABEL[l]}</span>`)}</div>
      <h4>Señalética del plano</h4>${used.length ? html`<div class="pl-rows">${used.map((id) => html`<div class="pl-res" style="grid-template-columns:30px 1fr">${raw(signSvg(id, 28))}<span>${signById(id).name}</span></div>`)}</div>` : html`<p class="pl-empty">Sin señales.</p>`}`);
    return;
  }
  const placedRes = new Set(ed.doc.items.filter((x) => x.t === 'sign' && x.res).map((x) => x.res));
  const res = S.data.resources;
  const q = norm(S.libQ);
  const lib = SIGNS.filter((s) => (S.libCat === 'todas' || s.cat === S.libCat) && (!q || norm(s.name).includes(q)));
  const sugByArea = {};
  for (const s of S.sugs ?? []) (sugByArea[s.area] ??= []).push(s);
  mount(box, html`
    ${S.sugs ? html`<div class="pl-sug"><b>${S.sugs.length ? `${S.sugs.length} señales propuestas` : 'No hay señales nuevas que proponer'}</b>
      ${S.sugs.length ? html`<span class="hint">Se ven punteadas en el plano. Desmarca las que no correspondan (o tócalas en el plano) y acepta.${S.sugEngine === 'reglas+ia' ? ' Incluye propuestas de la IA.' : ''}</span>
        ${Object.entries(sugByArea).map(([area, list]) => html`<h5>${area}</h5>${list.map((s) => html`<label><input type="checkbox" data-sug="${s.key}" ${s.on ? 'checked' : ''}>${raw(signSvg(s.sign, 28, false))}<span>${s.name}<small>${s.reason}</small></span></label>`)}`)}
        <div class="btns"><button class="btn small primary" type="button" data-sg="accept">Aceptar ${S.sugs.filter((s) => s.on).length} seleccionadas</button><button class="btn small" type="button" data-sg="all">Marcar todas</button><button class="btn small" type="button" data-sg="close">Descartar</button></div>`
        : html`<span class="hint">El plano ya tiene la señalética que sugieren la MIPER y el tipo de cada área.</span><div class="btns"><button class="btn small" type="button" data-sg="close">Cerrar</button></div>`}</div>`
      : html`<button class="btn primary" type="button" id="pl-suggest">✨ Sugerir señalética</button>
        <p class="hint" style="margin:-4px 0 0">Según los peligros de la MIPER de cada área y su tipo (bodega, taller, comedor…), más salida y punto de encuentro si faltan.${S.data.ai ? ' La IA complementa la propuesta.' : ''}</p>`}
    ${res.length ? html`<h4>Recursos del plan de emergencia</h4><div>${res.map((r) => html`<div class="pl-res">${raw(signSvg(r.sign, 28))}<span>${RES_LABEL[r.kind] ?? r.kind} <b>${r.code}</b><small>${r.location || 'Sin ubicación registrada'}</small></span>
        ${placedRes.has(r.key) ? html`<span class="pill ok">En el plano</span>` : html`<button class="btn small" type="button" data-res="${r.key}">Ubicar</button>`}</div>`)}</div>
      ${res.some((r) => !placedRes.has(r.key)) ? html`<button class="btn small" type="button" data-res="__all">Ubicar todos (${res.filter((r) => !placedRes.has(r.key)).length})</button>` : ''}` : ''}
    <h4>Biblioteca de señales</h4>
    <input class="pl-search" type="search" id="pl-libq" placeholder="Buscar señal (casco, extintor, ruido…)" value="${S.libQ}" aria-label="Buscar señal">
    <div class="pl-lib-cats">${[['todas', 'Todas'], ...Object.entries(SIGN_CATS).map(([k, c]) => [k, c.label])].map(([k, l]) => html`<button type="button" data-cat="${k}" aria-pressed="${S.libCat === k}">${l}</button>`)}</div>
    <div class="pl-lib" id="pl-lib">${lib.map((s) => html`<button type="button" draggable="true" data-sign="${s.id}" title="${s.name}" aria-label="${s.name}" aria-pressed="false">${raw(signSvg(s.id, 44, false))}</button>`)}</div>
    <p class="hint" style="margin:0">Toca una señal y luego el lugar del plano, o arrástrala al plano.</p>`);
  $('#pl-suggest', box)?.addEventListener('click', (e) => busy(e.currentTarget, () => suggest()));
  const qi = $('#pl-libq', box);
  qi.addEventListener('input', () => {
    S.libQ = qi.value;
    const qq = norm(S.libQ);
    $$('#pl-lib [data-sign]', box).forEach((b) => { const s = signById(b.dataset.sign); b.hidden = !((S.libCat === 'todas' || s.cat === S.libCat) && (!qq || norm(s.name).includes(qq))); });
  });
  box.onchange = (e) => {
    const k = e.target.dataset?.sug;
    if (k) toggleSug(k, e.target.checked);
  };
  box.onclick = (e) => {
    const sg = e.target.closest('[data-sg]')?.dataset.sg;
    if (sg === 'accept') acceptSugs();
    if (sg === 'all') { for (const s of S.sugs) s.on = true; showGhosts(); renderTab(); }
    if (sg === 'close') { S.sugs = null; showGhosts(); renderTab(); }
    const cat = e.target.closest('[data-cat]')?.dataset.cat;
    if (cat) { S.libCat = cat; renderTab(); }
    const sign = e.target.closest('[data-sign]')?.dataset.sign;
    if (sign) { S.keepTab = true; ed.setTool('sign', sign); }
    const r = e.target.closest('[data-res]')?.dataset.res;
    if (r) placeResources(r === '__all' ? null : r);
  };
  box.ondragstart = (e) => {
    const sign = e.target.closest?.('[data-sign]')?.dataset.sign;
    if (sign) { e.dataTransfer.setData('text/x-plano-sign', sign); e.dataTransfer.effectAllowed = 'copy'; S.keepTab = true; }
  };
}

async function suggest(onlyArea = null) {
  const ed = S.editor;
  if (!ed.doc.items.some(isArea)) { toast('Primero dibuja las áreas del plano.', 'err'); return; }
  try {
    const r = await api.post(`/api/riskplan/${S.siteId}/suggest`, { doc: ed.doc });
    S.sugEngine = r.engine;
    S.data.resources = r.resources.map(({ placed, ...x }) => x);
    S.sugs = r.suggestions.filter((s) => !onlyArea || s.area_id === onlyArea).map((s) => ({ ...s, on: true }));
    showGhosts();
    if (S.tab !== 'senales') setTab('senales'); else renderTab();
    if (!S.sugs.length) toast('No hay señales nuevas que proponer.');
  } catch (err) { showError(err); }
}
function showGhosts() { S.editor.setGhosts((S.sugs ?? []).map((s) => ({ key: s.key, sign: s.sign, x: s.x, y: s.y, s: s.s, on: s.on }))); }
function toggleSug(key, on) {
  const s = S.sugs?.find((x) => x.key === key);
  if (!s) return;
  s.on = on ?? !s.on;
  showGhosts();
  if (S.tab === 'senales') renderTab();
}
function acceptSugs() {
  const ed = S.editor;
  const chosen = S.sugs.filter((s) => s.on);
  for (const s of chosen) ed.doc.items.push({ id: uid(), t: 'sign', sign: s.sign, x: s.x, y: s.y, s: s.s, rot: 0 });
  S.sugs = null;
  showGhosts();
  ed.commit();
  renderTab();
  $('#pl-tab', S.el).scrollTop = 0;
  toast(`${chosen.length} señales agregadas al plano. Puedes moverlas o borrarlas.`);
}

// Ubica recursos del plan de emergencia en el área que coincide con su ubicación (o al centro de la vista).
function placeResources(key) {
  const ed = S.editor;
  const doc = ed.doc;
  const placed = new Set(doc.items.filter((x) => x.t === 'sign' && x.res).map((x) => x.res));
  const list = S.data.resources.filter((r) => (key ? r.key === key : true) && !placed.has(r.key));
  const taken = occupied(doc);
  let n = 0;
  for (const r of list) {
    let best = null;
    let bs = 0;
    for (const a of doc.items.filter(isArea)) { const sc = linkScore(a, { process: r.location, activity: '', hazard: '' }); if (sc > bs) { bs = sc; best = a; } }
    let spot;
    if (best) spot = freeSpots(doc, best, 1, 30, { taken })[0];
    else { const c = ed.center(); spot = { x: Math.round(c[0] + (n % 5) * 36 - 72), y: Math.round(c[1] + Math.floor(n / 5) * 36), s: 30 }; }
    doc.items.push({ id: uid(), t: 'sign', sign: r.sign, x: spot.x, y: spot.y, s: spot.s ?? 30, rot: 0, res: r.key, ...(r.location ? { note: `${r.code ? `${r.code} · ` : ''}${r.location}`.slice(0, 200) } : {}) });
    n += 1;
  }
  ed.commit();
  renderTab();
  if (n) toast(`${n} recurso(s) ubicados. Arrástralos a su punto exacto.`);
}

// ───────────── Plano: datos, fondo y tamaño ─────────────
function tabPlan(box) {
  const ed = S.editor;
  const doc = ed.doc;
  mount(box, html`<div class="form">
      <label>Título<input id="pl-title" value="${doc.title || `Mapa de riesgos – ${site().name}`}" maxlength="160"></label>
      <label>Responsable de la elaboración<input id="pl-resp" value="${doc.responsible}" maxlength="120" placeholder="${state.me?.full_name ?? ''}"></label>
      <label>Participación del Comité Paritario o Delegado<input id="pl-part" value="${doc.participation}" maxlength="300" placeholder="Ej.: Revisado con el CPHS en sesión del 10-10-2026"></label>
    </div>
    <h4>Imagen de fondo</h4>
    ${doc.bg ? html`<label class="field">Transparencia del fondo: <span data-out="op">${Math.round((doc.bg.opacity ?? 0.6) * 100)}%</span><input type="range" id="pl-bgop" min="10" max="100" value="${Math.round((doc.bg.opacity ?? 0.6) * 100)}"></label>
      <div class="btns"><label class="btn small" style="cursor:pointer">Cambiar imagen<input type="file" id="pl-bgfile" accept="image/jpeg,image/png,image/webp" class="sr"></label><button class="btn small" type="button" id="pl-bgfit">Ajustar al lienzo</button><button class="btn small danger" type="button" id="pl-bgdel">Quitar fondo</button></div>`
      : html`<p class="hint" style="margin:0">Sube una foto o imagen del plano real (JPG, PNG o WebP) para dibujar las áreas encima.</p><label class="btn small" style="cursor:pointer;align-self:flex-start">Subir imagen del plano<input type="file" id="pl-bgfile" accept="image/jpeg,image/png,image/webp,application/pdf" class="sr"></label>`}
    <h4>Lienzo</h4>
    <div class="form"><div class="row2"><label>Ancho<input type="number" id="pl-w" value="${doc.w}" min="200" max="6000" step="100"></label><label>Alto<input type="number" id="pl-h" value="${doc.h}" min="200" max="6000" step="100"></label></div>
      <label>Cuadrícula<select id="pl-grid">${[10, 20, 40].map((n) => html`<option value="${n}" ${doc.grid === n ? 'selected' : ''}>${n} (${n === 10 ? 'fina' : n === 20 ? 'normal' : 'gruesa'})</option>`)}</select></label></div>
    <h4>Empezar de nuevo</h4>
    <div class="btns">${Object.entries(TEMPLATES).map(([k, t]) => html`<button class="btn small" type="button" data-tpl="${k}">${t.label}</button>`)}</div>
    <p class="hint" style="margin:0">Reemplaza el plano actual por una plantilla (puedes deshacer con Ctrl+Z o restaurar una versión anterior).</p>`);
  const set = (patch) => { Object.assign(ed.doc, patch); ed.commit(); };
  box.oninput = (e) => {
    if (e.target.id === 'pl-bgop' && ed.doc.bg) { ed.doc.bg.opacity = Number(e.target.value) / 100; box.querySelector('[data-out="op"]').textContent = `${e.target.value}%`; ed.refresh(); }
  };
  box.onchange = async (e) => {
    const id = e.target.id;
    S.inspectorEditing = true;
    if (id === 'pl-title') set({ title: e.target.value.trim().slice(0, 160) });
    if (id === 'pl-resp') set({ responsible: e.target.value.trim().slice(0, 120) });
    if (id === 'pl-part') set({ participation: e.target.value.trim().slice(0, 300) });
    if (id === 'pl-w' || id === 'pl-h') { const v = Math.max(200, Math.min(6000, Number(e.target.value) || 0)); set(id === 'pl-w' ? { w: v } : { h: v }); ed.fit(); }
    if (id === 'pl-grid') set({ grid: Number(e.target.value) });
    if (id === 'pl-bgop') ed.commit();
    if (id === 'pl-bgfile') {
      const file = e.target.files?.[0];
      e.target.value = '';
      S.inspectorEditing = false;
      if (file && await uploadBackground(file, ed.doc, false)) { ed.setBg(bgUrl(ed.doc.bg.file)); ed.commit(); renderTab(); }
    }
  };
  box.onclick = async (e) => {
    if (e.target.id === 'pl-bgdel') { ed.doc.bg = null; ed.setBg(null); ed.commit(); renderTab(); }
    if (e.target.id === 'pl-bgfit' && ed.doc.bg) { fitBg(ed.doc, ed.doc.bg.iw ?? ed.doc.bg.w, ed.doc.bg.ih ?? ed.doc.bg.h); ed.commit(); }
    const tpl = e.target.closest('[data-tpl]')?.dataset.tpl;
    if (tpl && await ask('Se reemplazará el plano actual por la plantilla. Podrás deshacerlo con Ctrl+Z.', { title: `¿Usar la plantilla "${TEMPLATES[tpl].label}"?`, confirmLabel: 'Reemplazar', danger: true })) {
      const d = makeTemplate(tpl, uid);
      Object.assign(d, { title: ed.doc.title, responsible: ed.doc.responsible, participation: ed.doc.participation, bg: ed.doc.bg });
      prepareNew(d);
      ed.setDoc(d);
      ed.fit();
    }
  };
}

function fitBg(doc, iw, ih) {
  const k = Math.min(doc.w / iw, doc.h / ih);
  doc.bg = { ...doc.bg, w: Math.round(iw * k), h: Math.round(ih * k), x: Math.round((doc.w - iw * k) / 2), y: Math.round((doc.h - ih * k) / 2) };
}

// Reduce la imagen en el navegador (≤ 2000 px, JPEG) y la sube; ajusta el lienzo a sus proporciones si es un plano nuevo.
async function uploadBackground(file, doc, resizeCanvas) {
  if (file.type === 'application/pdf') { toast('El PDF no se puede usar directo: exporta la página del plano como imagen (JPG o PNG) y súbela.', 'err'); return false; }
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { toast('Usa una imagen JPG, PNG o WebP.', 'err'); return false; }
  try {
    const bmp = await createImageBitmap(file);
    let side = 2000;
    let quality = 0.85;
    let dataUrl;
    let w;
    let h;
    for (let i = 0; i < 4; i++) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      w = Math.round(bmp.width * k);
      h = Math.round(bmp.height * k);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bmp, 0, 0, w, h);
      dataUrl = c.toDataURL('image/jpeg', quality);
      if (dataUrl.length * 0.75 < 1.5 * 1024 * 1024) break;
      side *= 0.8;
      quality -= 0.08;
    }
    bmp.close?.();
    const r = await api.post(`/api/riskplan/${S.siteId}/background`, { data_url: dataUrl });
    if (resizeCanvas) {
      doc.w = 1200;
      doc.h = Math.max(400, Math.min(2400, Math.round((1200 * h) / w / 20) * 20));
    }
    doc.bg = { file: r.file_id, x: 0, y: 0, w: doc.w, h: doc.h, opacity: doc.bg?.opacity ?? 0.6 };
    fitBg(doc, w, h);
    toast('Imagen del plano cargada.');
    return true;
  } catch (err) {
    showError(err instanceof ApiError ? err : new Error('No se pudo leer la imagen. Prueba con otra (JPG o PNG).'));
    return false;
  }
}

// ───────────── Guardar, versiones y descargas ─────────────
async function save() {
  const ed = S.editor;
  if (!ed) { toast('Primero crea el plano.', 'err'); return false; }
  try {
    const r = await api.put(`/api/riskplan/${S.siteId}`, { doc: ed.doc, base_version: S.version });
    S.version = r.version;
    S.data.map = r.map;
    S.savedJson = JSON.stringify(r.map.doc);
    S.status = r.status;
    S.dirty = JSON.stringify(ed.doc) !== S.savedJson;
    const st = S.list.find((x) => x.id === S.siteId);
    if (st) st.status = r.status;
    const o = $(`#pl-site option[value="${S.siteId}"]`, S.el);
    if (o) o.textContent = site().name;
    clearDraft();
    paintBanners();
    refreshChrome();
    if (!$('#pl-versions', S.el)) {
      const b = document.createElement('button');
      b.className = 'btn'; b.id = 'pl-versions'; b.type = 'button'; b.textContent = 'Versiones';
      b.addEventListener('click', openVersions);
      $('#pl-print', S.el).before(b);
    }
    toast(`Plano guardado (versión ${r.version}).`);
    return true;
  } catch (err) {
    showError(err);
    return false;
  }
}

async function openVersions() {
  let list;
  try { list = (await api.get(`/api/riskplan/${S.siteId}/versions`)).versions; } catch (err) { showError(err); return; }
  const drawer = openDrawer(html`${closeButton}<h3>Versiones del plano</h3>
    <p class="hint">Cada vez que guardas queda una versión. Puedes revisar una anterior y restaurarla (se guarda como versión nueva).</p>
    <div>${list.map((v) => html`<div class="pl-ver"><div><b>Versión ${v.version}</b>${v.version === S.version ? html` <span class="pill ok">actual</span>` : ''}
      <div class="m">${fmtDateTime(v.saved_at)} · ${v.saved_by_name ?? '—'}</div><div class="m">${v.areas} áreas · ${v.signs} señales${v.iper_at ? ` · MIPER del ${fmtDate(v.iper_at)}` : ''}${v.note ? ` · ${v.note}` : ''}</div></div>
      <div class="btns"><button class="btn small" type="button" data-ver="${v.version}">Ver</button>${S.write && v.version !== S.version ? html`<button class="btn small" type="button" data-restore="${v.version}">Restaurar</button>` : ''}</div>
      <div class="pl-ver-prev" id="pl-prev-${v.version}" hidden></div></div>`)}</div>`);
  drawer.addEventListener('click', async (e) => {
    const vb = e.target.closest('[data-ver]');
    if (vb) {
      const box = $(`#pl-prev-${vb.dataset.ver}`, drawer);
      if (!box.hidden) { box.hidden = true; return; }
      try {
        const v = await api.get(`/api/riskplan/${S.siteId}/versions/${vb.dataset.ver}`);
        box.innerHTML = renderMapSvg(v.doc, { rows: S.rowsById, crop: true, bgHref: v.doc.bg ? bgUrl(v.doc.bg.file) : null });
        box.hidden = false;
      } catch (err) { showError(err); }
      return;
    }
    const rb = e.target.closest('[data-restore]');
    if (!rb) return;
    if (!(await ask(`El plano volverá a como estaba en la versión ${rb.dataset.restore}. ${S.dirty ? 'Los cambios sin guardar se perderán. ' : ''}La versión actual queda en el historial.`, { title: '¿Restaurar esta versión?', confirmLabel: 'Restaurar' }))) return;
    try {
      await api.post(`/api/riskplan/${S.siteId}/versions/${rb.dataset.restore}/restore`, {});
      clearDraft();
      closeDrawer();
      toast('Versión restaurada.');
      render(S.el).catch(showError);
    } catch (err) { showError(err); }
  });
}

async function toDataUrl(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) return null;
  const blob = await res.blob();
  return new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.onerror = () => resolve(null); fr.readAsDataURL(blob); });
}

async function exportPoster(kind) {
  const ed = S.editor;
  const doc = ed?.doc ?? S.data.map?.doc;
  if (!doc) { toast('Primero crea el plano.', 'err'); return; }
  const bg = doc.bg ? await toDataUrl(bgUrl(doc.bg.file)) : null;
  const st = S.status;
  const svgText = renderPoster(doc, {
    rows: S.rowsById, bgHref: bg, logo: S.data.org.logo,
    title: doc.title || `Mapa de riesgos – ${site().name}`,
    subtitle: [S.data.org.name, site().name, site().address].filter(Boolean).join(' · '),
    footer: `Actualizado: ${fmtDate(S.data.map?.updated_at ?? new Date().toISOString())}${S.dirty ? ' (con cambios sin guardar)' : ''} · Basado en la MIPER del ${st.iper_at ? fmtDate(st.iper_at) : '—'} · Responsable: ${doc.responsible || S.data.map?.updated_by_name || state.me?.full_name || '—'}`,
  });
  const name = `mapa-de-riesgos-${norm(site().name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}`;
  const download = (blob, ext) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  const svgBlob = new Blob([svgText], { type: 'image/svg+xml' });
  if (kind === 'svg') { download(svgBlob, 'svg'); return; }
  const img = new Image();
  const url = URL.createObjectURL(svgBlob);
  img.src = url;
  await img.decode();
  const scale = 2;
  const c = document.createElement('canvas');
  c.width = 1684 * scale;
  c.height = 1190 * scale;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('No se pudo generar la imagen.');
  download(blob, 'png');
}
