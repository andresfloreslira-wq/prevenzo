// Bandeja de aprobación de permisos de trabajo: para quien autoriza (supervisor, coordinador, prevención).
// - Botón flotante con el número de permisos por aprobar (late cuando hay alguno urgente).
// - Aviso deslizante cuando entra un permiso nuevo.
// - Ventana con el paso a paso (didáctico) y una tarjeta por permiso, ordenadas por urgencia.
import { esc, html } from './util.js';
import { api } from './api.js';
import { can, hasModule } from './state.js';
import { closeDrawer, openDrawer } from './ui.js';

export const PERMIT_ICON = { altura: '🧗', caliente: '🔥', confinado: '🕳️', electrico: '⚡', excavacion: '⛏️', izaje: '🏗️' };
// Ícono por tipo; los permisos propios de la empresa se reconocen por su nombre.
export function permitIcon(type, name = '') {
  if (PERMIT_ICON[type]) return PERMIT_ICON[type];
  const n = name.toLowerCase();
  if (/media tensi|\bmt\b/.test(n)) return '⚠️';
  if (/soldad|corte|caliente/.test(n)) return '🔥';
  if (/v[ií]a p[uú]blica|tr[aá]nsito|nocturn/.test(n)) return '🚧';
  if (/altura|canastillo/.test(n)) return '🧗';
  if (/excava|zanja|c[aá]mara/.test(n)) return '⛏️';
  if (/poste|izaje/.test(n)) return '🏗️';
  if (/el[eé]ctric|tablero/.test(n)) return '⚡';
  return '📝';
}
const SEEN_KEY = 'prevenzo.permits.seen';
const POLL_MS = 60_000;
let timer = null;
let last = [];

export const STEPS = [
  { icon: '📝', title: 'Solicitud', text: 'El supervisor pide el permiso con el trabajo, el lugar y los ejecutantes.' },
  { icon: '🔎', title: 'Requisitos', text: 'Prevenzo revisa checklists, AST, charla y documentos al día de cada ejecutante.' },
  { icon: '✍️', title: 'Tu revisión', text: 'Revisas en terreno, y apruebas o rechazas con una nota.' },
  { icon: '🟢', title: 'Trabajo autorizado', text: 'Solo ahora se puede iniciar. Al terminar, se cierra el permiso.' },
];

// Paso actual: 1 solicitud, 2 requisitos pendientes, 3 listo para tu revisión, 4 autorizado.
export function stepper(current, { compact = false } = {}) {
  return html`<ol class="ap-steps ${compact ? 'compact' : ''}" aria-label="Paso a paso del permiso">${STEPS.map((s, i) => {
    const n = i + 1; const st = n < current ? 'done' : n === current ? 'now' : 'next';
    return html`<li class="${st}"><span class="ap-dot">${st === 'done' ? '✓' : s.icon}</span><b>${s.title}</b>${compact ? '' : html`<small>${s.text}</small>`}</li>`;
  })}</ol>`;
}

const mins = (iso) => Math.round((new Date(iso) - Date.now()) / 60000);
function when(p) {
  const m = mins(p.starts_at);
  if (m < -1) return { cls: 'crit', text: `Debía iniciar hace ${fmtSpan(-m)}` };
  if (m <= 30) return { cls: 'warn', text: m <= 0 ? 'Inicia ahora' : `Inicia en ${fmtSpan(m)}` };
  return { cls: 'ok', text: `Inicia en ${fmtSpan(m)}` };
}
function fmtSpan(m) {
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60 ? `${m % 60} min` : ''}`.trim();
  return `${Math.floor(h / 24)} d`;
}

const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')); } catch { return new Set(); } };
const markSeen = (ids) => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(ids.slice(-200))); } catch { /* sin almacenamiento */ } };

function goTo(id) {
  closeDrawer();
  location.hash = `#/permisos?p=${id}`;
}

function dock() {
  let d = document.getElementById('ap-dock');
  if (!d) {
    d = document.createElement('button');
    d.id = 'ap-dock'; d.type = 'button'; d.className = 'ap-dock';
    d.addEventListener('click', openInbox);
    document.body.append(d);
  }
  return d;
}

function paintDock() {
  const d = dock();
  d.hidden = !last.length;
  if (!last.length) return;
  const urgent = last.some((p) => mins(p.starts_at) <= 30);
  d.classList.toggle('urgent', urgent);
  d.innerHTML = `<span class="ap-dock-ic">📝<b>${last.length}</b></span><span class="ap-dock-t"><b>${last.length === 1 ? 'Permiso por aprobar' : `${last.length} permisos por aprobar`}</b><small>${urgent ? 'Hay trabajos esperando para iniciar' : 'Toca para revisar'}</small></span>`;
  d.setAttribute('aria-label', `${last.length} permisos de trabajo por aprobar`);
}

function slideIn(p) {
  const box = document.createElement('div');
  box.className = 'ap-toast';
  box.setAttribute('role', 'alert');
  const w = when(p);
  box.innerHTML = `<span class="ap-toast-ic">${permitIcon(p.type, p.type_name)}</span><span class="ap-toast-t"><small>Nuevo permiso por aprobar</small><b>${esc(p.type_name)} · ${esc(p.code)}</b><em>${esc(p.requested_by_name)} · ${esc(p.site_name)} · <span class="${w.cls}">${esc(w.text)}</span></em></span><span class="ap-toast-a"><button type="button" class="btn small primary" data-go>Revisar</button><button type="button" class="btn small ghost" data-x aria-label="Cerrar">✕</button></span>`;
  box.querySelector('[data-go]').addEventListener('click', () => { box.remove(); goTo(p.id); });
  box.querySelector('[data-x]').addEventListener('click', () => box.remove());
  document.body.append(box);
  setTimeout(() => box.classList.add('out'), 14000);
  setTimeout(() => box.remove(), 14600);
}

export function openInbox() {
  const list = [...last].sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  const d = openDrawer(html`<button class="btn small close" type="button" data-close>Cerrar</button>
    <div class="ap-head"><span class="ap-head-ic">🛡️</span><div><h3>Bandeja de aprobación</h3><p class="hint">Permisos de trabajo que esperan tu autorización, del más urgente al menos urgente.</p></div></div>
    <details class="ap-learn" ${localStorage.getItem('prevenzo.ap.learned') ? '' : 'open'}><summary>¿Cómo funciona la aprobación?</summary>${stepper(3)}
      <p class="ap-rule">🚫 Ningún trabajo de riesgo empieza sin el permiso <b>aprobado</b>. Si algo no se cumple en terreno, <b>rechaza</b> y explica por qué en la nota.</p></details>
    ${list.length ? html`<div class="ap-list">${list.map((p) => { const w = when(p); return html`<button type="button" class="ap-card ${w.cls}" data-permit-go="${p.id}">
        <span class="ap-card-ic">${permitIcon(p.type, p.type_name)}</span>
        <span class="ap-card-b"><span class="ap-card-top"><b>${p.type_name}</b><span class="mono">${p.code}</span></span>
          <span class="ap-card-d">${p.description}</span>
          <span class="ap-card-m"><span>📍 ${p.site_name}${p.area ? ` · ${p.area}` : ''}</span><span>👷 ${p.workers} ejecutante${p.workers === 1 ? '' : 's'}</span><span>🙋 ${p.requested_by_name}</span></span>
          <span class="ap-when ${w.cls}">⏱ ${w.text}</span></span>
        <span class="ap-card-go">Revisar ›</span></button>`; })}</div>`
      : html`<div class="ap-empty"><span>✅</span><b>Todo al día</b><small>No hay permisos esperando aprobación.</small></div>`}`);
  d.classList.add('ap-drawer');
  d.addEventListener('toggle', (e) => { if (e.target.matches('.ap-learn') && !e.target.open) localStorage.setItem('prevenzo.ap.learned', '1'); }, true);
  d.addEventListener('click', (e) => { const c = e.target.closest('[data-permit-go]'); if (c) goTo(c.dataset.permitGo); });
}

async function poll() {
  try {
    const { permits } = await api.get('/api/permits?status=solicitado');
    const before = seen();
    const fresh = permits.filter((p) => !before.has(p.id));
    last = permits;
    paintDock();
    // Primera carga: no se avisa de los que ya existían, solo de los que entran después.
    if (before.size || localStorage.getItem(SEEN_KEY)) fresh.slice(0, 2).forEach(slideIn);
    markSeen([...before, ...permits.map((p) => p.id)]);
  } catch { /* sin conexión: se reintenta en el próximo ciclo */ }
}

export function startApprovals() {
  if (timer || !can('permits.approve') || !hasModule('permisos')) return;
  poll();
  timer = setInterval(() => { if (!document.hidden) poll(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('hashchange', () => { if (/^#\/(permisos|charlas)/.test(location.hash)) setTimeout(poll, 1500); });
}

export function stopApprovals() {
  clearInterval(timer); timer = null; last = [];
  document.getElementById('ap-dock')?.remove();
}

// Para usar en otras vistas (Inicio): resumen de pendientes.
export const pendingPermits = () => last;
