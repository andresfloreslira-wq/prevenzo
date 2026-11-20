import { $, $$, html, mount } from './util.js';
import { ApiError, NetworkError, api, cachedGet, clearCache } from './api.js';
import { can, canAny, hasModule, resetState, state } from './state.js';
import { clearQueue, flush, pendingCount } from './offline.js';
import { loadRefs } from './refs.js';
import { closeDrawer, openDrawer, toast } from './ui.js';
import { ask } from './delete.js';
import { initBlockedPanic, initPanic } from './panic.js';
import * as login from './views/login.js';
import * as inicio from './views/inicio.js';
import * as hallazgos from './views/hallazgos.js';
import * as personas from './views/personas.js';
import * as charlas from './views/charlas.js';
import * as inspecciones from './views/inspecciones.js';
import * as informes from './views/informes.js';
import * as mapa from './views/mapa.js';
import * as accidentes from './views/accidentes.js';
import * as config from './views/config.js';
import * as plataforma from './views/plataforma.js';
import * as capacidad from './views/capacidad.js';
import * as contratos from './views/contratos.js';
import * as cobros from './views/cobros.js';
import * as asesor from './views/asesor.js';
import { legal, epp, ausentismo } from './views/cumplimiento.js';
import * as iper from './views/iper.js';
import * as sgi from './views/sgi.js';
import * as programas from './views/programas.js';
import * as ds44 from './views/ds44.js';
import * as indicadores from './views/indicadores.js';

const ROUTES = {
  plataforma: { label: 'Plataforma', icon: '🏢', perms: null, platform: true, view: plataforma },
  contratos: { label: 'Contratos', icon: '✍️', perms: null, platform: true, view: contratos },
  cobros: { label: 'Cobros', icon: '💳', perms: null, platform: true, view: cobros },
  capacidad: { label: 'Capacidad', icon: '📊', perms: null, platform: true, view: capacidad },
  inicio: { label: 'Inicio', icon: '🏠', perms: ['dashboard.read'], view: inicio },
  clientes: { label: 'Mis clientes', icon: '👥', perms: ['charlas.read'], module: 'asesor', view: asesor },
  hallazgos: { label: 'Hallazgos', icon: '🔎', perms: ['findings.read'], view: hallazgos },
  personas: { label: 'Personas', icon: '👷', perms: ['people.read'], view: personas },
  charlas: { label: 'Charlas, AST y permisos', icon: '🗣️', perms: ['charlas.read'], view: charlas },
  inspecciones: { label: 'Checklist en terreno', icon: '📋', perms: ['inspections.read'], view: inspecciones },
  mapa: { label: 'Mapa GPS', icon: '📍', perms: ['findings.read'], module: 'mapa', view: mapa },
  plano: { label: 'Mapa de riesgos', icon: '🗺️', perms: ['iper.read'], view: { render: async (el) => (await import('./views/plano.js')).render(el) } },
  alertas: { label: 'Alertas', icon: '🚨', perms: ['dashboard.read'], view: { render: async (el) => (await import('./views/alertas.js')).render(el) } },
  emergencia: { label: 'Plan de emergencia', icon: '🚨', perms: ['dashboard.read'], view: { render: async (el) => (await import('./views/emergencia.js')).render(el) } },
  accidentes: { label: 'Accidentes', icon: '🚑', perms: ['accidents.read'], module: 'accidentes', view: accidentes },
  // Los permisos de trabajo se llevan en Charlas y AST (según el trabajo que se hará); la ruta queda para los enlaces.
  permisos: { label: 'Permisos de trabajo', icon: '📝', perms: ['permits.read'], module: 'permisos', view: { render: (el) => charlas.render(el, 'permisos') } },
  iper: { label: 'Matriz IPER', icon: '⚠️', perms: ['iper.read'], module: 'iper', view: iper },
  indicadores: { label: 'Indicadores', icon: '📈', perms: ['dashboard.read'], view: indicadores },
  legal: { label: 'Matriz legal', icon: '⚖️', perms: ['dashboard.read'], view: legal },
  usuario: { label: 'Mi perfil', icon: '👤', perms: null, view: { render: async (el) => (await import('./views/usuario.js')).render(el) } },
  perfil: { label: 'Perfil del técnico', icon: '👤', perms: ['people.read'], view: { render: async (el) => (await import('./views/perfil.js')).render(el) } },
  bodega: { label: 'Bodega EPP y ropa', icon: '📦', perms: ['bodega.read'], view: { render: async (el) => (await import('./views/bodega.js')).render(el) } },
  // Ruta antigua: los enlaces #/epp abren la bodega.
  epp: { label: 'Bodega EPP y ropa', icon: '📦', perms: ['bodega.read'], view: { render: async (el) => (await import('./views/bodega.js')).render(el) } },
  ausentismo: { label: 'Ausentismo', icon: '📅', perms: ['people.read'], module: 'accidentes', view: ausentismo },
  sgi: { label: 'Gestión ISO', icon: '🏅', perms: ['sgi.read', 'sgi.participate'], module: 'sgi', view: sgi },
  ds44: { label: 'DS 44 y Comité', icon: '🤝', perms: ['committee.manage', 'programs.read', 'sgi.read'], module: 'ds44', view: ds44 },
  karin: { label: 'Ley Karin', icon: '🛡️', perms: ['programs.read', 'sgi.read'], module: 'karin', view: { render: (el) => programas.render(el, 'karin') } },
  protocolos: { label: 'Protocolos MINSAL', icon: '🩺', perms: ['programs.read', 'sgi.read'], module: 'minsal', view: { render: (el) => programas.render(el, 'minsal') } },
  informes: { label: 'Informes', icon: '📄', perms: ['reports.read'], view: informes },
  // Todos entran a Configuración para cambiar su contraseña; cada pestaña exige su propio permiso.
  config: { label: 'Configuración', icon: '⚙️', perms: null, view: config },
};
const SITE_KEY = 'hseq.site';
// Menú ordenado por grupos (cada grupo se despliega; se recuerda cuáles dejó abiertos).
const MENU = [
  { items: ['plataforma', 'contratos', 'cobros', 'capacidad', 'inicio', 'clientes'] },
  { key: 'terreno', label: 'Terreno', icon: '📋', color: '#f28c28', items: ['hallazgos', 'charlas', 'inspecciones', 'accidentes'] },
  { key: 'personas', label: 'Personas', icon: '👷', color: '#3d8bfd', items: ['personas', 'bodega', 'ausentismo'] },
  { key: 'riesgos', label: 'Riesgos y emergencias', icon: '⚠️', color: '#e5484d', items: ['alertas', 'iper', 'plano', 'emergencia', 'mapa'] },
  { key: 'cumplimiento', label: 'Cumplimiento legal', icon: '⚖️', color: '#9b6dff', items: ['legal', 'ds44', 'karin', 'protocolos', 'sgi'] },
  { key: 'reportes', label: 'Reportes', icon: '📊', color: '#2fbf8f', items: ['indicadores', 'informes'] },
  { items: ['config'] },
];
const OPEN_KEY = 'hseq.menu';
const openGroups = () => { try { return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '["terreno"]'); } catch { return ['terreno']; } };
function navHtml() {
  const open = openGroups();
  const link = (name) => html`<a href="#/${name}" data-route="${name}"><span class="ni" aria-hidden="true">${ROUTES[name].icon ?? '•'}</span><span class="nl">${ROUTES[name].label}</span></a>`;
  return MENU.map((g) => {
    const list = g.items.filter((n) => allowed(n));
    if (!list.length) return '';
    if (!g.key || list.length === 1) return html`<div class="nflat" style="--gc:${g.color ?? '#4cc3a0'}">${list.map(link)}</div>`;
    return html`<details class="ngroup" data-group="${g.key}" style="--gc:${g.color}" ${open.includes(g.key) ? 'open' : ''}><summary><span class="ni" aria-hidden="true">${g.icon}</span><span class="nl">${g.label}</span></summary><div class="nsub">${list.map(link)}</div></details>`;
  });
}

const allowed = (name) => {
  const r = ROUTES[name];
  if (!r) return false;
  if (r.platform) return state.platform;
  // La cuenta de plataforma solo administra; no opera una empresa.
  if (state.org?.is_platform && name !== 'config') return false;
  if (r.module && !hasModule(r.module)) return false;
  return r.perms === null || canAny(r.perms);
};
const currentRoute = () => {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0] || (state.platform ? 'plataforma' : hasModule('asesor') ? 'clientes' : 'inicio');
  return allowed(name) ? name : Object.keys(ROUTES).find(allowed);
};

function renderLogin() {
  resetState();
  clearCache(); // lo guardado para uso sin señal pertenece a la sesión anterior
  closeDrawer();
  login.render($('#root'), start);
}

function renderShell() {
  const sites = state.sites.filter((s) => s.active);
  const saved = localStorage.getItem(SITE_KEY) ?? '';
  state.siteFilter = sites.some((s) => s.id === saved) ? saved : '';
  const items = Object.entries(ROUTES).filter(([name]) => allowed(name));
  mount($('#root'), html`
    <div class="app">
      <aside class="side">
        <div class="brand"><img src="/logo.svg" alt="" width="34" height="34"><span>${state.org.name}<small>Prevenzo</small></span></div>
        <button class="btn small menu-toggle" id="menu-toggle" type="button" aria-expanded="false" aria-controls="nav">☰ Menú</button>
        <nav class="nav" id="nav" aria-label="Secciones">${navHtml()}</nav>
        <div class="field-side" ${state.org.is_platform ? 'hidden' : ''}>
          <label for="site-filter">Obra</label>
          <select id="site-filter">
            <option value="">Todas las obras</option>
            ${sites.map((s) => html`<option value="${s.id}" ${s.id === state.siteFilter ? 'selected' : ''}>${s.name}</option>`)}
          </select>
        </div>
        <button class="bell" id="bell" type="button" aria-label="Avisos"><span aria-hidden="true">🔔</span> Avisos <b id="bell-n" hidden></b></button>
        <div class="userchip">
          <a href="#/usuario" title="Ver mi perfil" style="color:inherit;text-decoration:none"><b>${state.me.full_name}</b> <span aria-hidden="true">👤</span><br>${state.me.email}</a>
          <span class="links"><a class="linkbtn" href="/manuales/${state.platform ? 'superadmin' : 'usuario'}.html" target="_blank" rel="noopener">📘 Manual</a> · <button class="linkbtn" id="logout" type="button">Cerrar sesión</button></span>
        </div>
      </aside>
      <main class="main" id="main" tabindex="-1">
        <div id="banner"></div>
        <div id="view"></div>
      </main>
    </div>`);
  $('#menu-toggle').addEventListener('click', (e) => { const on = document.body.classList.toggle('menu-open'); e.currentTarget.setAttribute('aria-expanded', String(on)); });
  $('#nav').addEventListener('click', (e) => { if (e.target.closest('a')) document.body.classList.remove('menu-open'); });
  $('#nav').addEventListener('toggle', (e) => {
    const d = e.target.closest?.('details[data-group]'); if (!d) return;
    const set = new Set(openGroups()); if (d.open) set.add(d.dataset.group); else set.delete(d.dataset.group);
    try { localStorage.setItem(OPEN_KEY, JSON.stringify([...set])); } catch { /* sin almacenamiento */ }
  }, true);
  $('#site-filter').addEventListener('change', (e) => {
    state.siteFilter = e.target.value;
    try { localStorage.setItem(SITE_KEY, state.siteFilter); } catch { /* sin almacenamiento: se ignora */ }
    route();
  });
  $('#logout').addEventListener('click', logout);
  $('#bell').addEventListener('click', openNotifications);
  renderBanner();
  refreshBell();
}

// ───────────── Avisos (campana) ─────────────
let bellTimer = null;
async function refreshBell() {
  clearTimeout(bellTimer);
  bellTimer = setTimeout(refreshBell, 120000);
  const n = $('#bell-n');
  if (!n || !navigator.onLine) return;
  try {
    const { unread } = await api.get('/api/notifications');
    n.textContent = unread > 99 ? '99+' : String(unread);
    n.hidden = unread === 0;
  } catch { /* sin conexión: se reintenta luego */ }
}

async function openNotifications() {
  let data;
  try { data = await api.get('/api/notifications'); } catch (err) { toast(err.message, 'err'); return; }
  const drawer = openDrawer(html`<button class="btn small close" type="button" data-close>Cerrar</button><h3>Avisos</h3>
    ${data.unread ? html`<button class="linkbtn" type="button" id="read-all">Marcar todo como leído</button>` : ''}
    <div class="list notif-list">${data.items.length ? data.items.map((n) => html`<button class="item ${n.read_at ? '' : 'unread'}" type="button" data-n="${n.id}" data-link="${n.link ?? ''}">
      <span><span class="t">${n.title}</span><br><span class="m">${n.body}</span><br><span class="m mono">${new Date(n.created_at).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}</span></span></button>`) : html`<p class="empty">No tienes avisos.</p>`}</div>`);
  drawer.addEventListener('click', async (e) => {
    if (e.target.id === 'read-all') {
      await api.post('/api/notifications/read', { all: true }).catch(() => {});
      closeDrawer(); refreshBell(); return;
    }
    const item = e.target.closest('[data-n]');
    if (!item) return;
    api.post('/api/notifications/read', { ids: [Number(item.dataset.n)] }).then(refreshBell).catch(() => {});
    closeDrawer();
    if (item.dataset.link) { if (location.hash === item.dataset.link) route(); else location.hash = item.dataset.link; }
  });
}

function renderBanner() {
  const el = $('#banner');
  if (!el) return;
  const pending = pendingCount();
  const offline = !navigator.onLine;
  const ts = state.org?.trial_status;
  if (ts && ts !== 'convertida' && !state.org.is_platform) {
    const left = state.org.trial_until ? Math.round((Date.parse(`${state.org.trial_until}T12:00:00`) - Date.parse(`${new Date().toLocaleDateString('en-CA')}T12:00:00`)) / 86400000) : null;
    const admin = can('users.admin');
    const msg = ts === 'prueba'
      ? (left > 0 ? `🎁 Prueba gratis: te quedan ${left + 1} día${left ? 's' : ''}.` : '🎁 Hoy es el último día de tu prueba gratis.')
      : ts === 'vencida' ? '⏳ Tu prueba gratis terminó: puedes ver y descargar todo, pero no registrar.' : '⛔ Tu prueba gratis terminó y la cuenta quedó suspendida.';
    mount(el, html`<div class="trial-banner ${ts === 'prueba' ? '' : 'end'}" role="status"><span>${msg} ${admin ? '¿Te gusta Prevenzo? Contrata y sigues con todo lo que registraste.' : 'Pídele al administrador de tu cuenta que contrate.'}</span>
      ${admin ? html`<a class="btn small" href="#/config?tab=billing">${ts === 'prueba' ? 'Quiero contratar' : 'Contratar ahora'}</a>` : ''}</div>`);
    return;
  }
  const bs = state.org?.billing_status;
  if (bs && bs !== 'al_dia' && !state.org.is_platform) {
    const msg = { atrasado: 'Tu empresa tiene un pago vencido.', solo_lectura: 'Cuenta en solo lectura por pagos pendientes: puedes ver y descargar, pero no registrar.', suspendido: 'Cuenta suspendida por pagos pendientes.' }[bs];
    mount(el, html`<div class="banner" role="alert"><span>${msg} ${can('users.admin') ? 'Paga en línea y el acceso se restablece de inmediato.' : 'Avísale al administrador de tu empresa.'}</span>${can('users.admin') ? html`<a class="btn small primary" href="#/config?tab=billing">Pagar ahora</a>` : ''}</div>`);
    return;
  }
  if (!offline && pending === 0) { el.innerHTML = ''; return; }
  mount(el, html`<div class="banner" role="status">
    <span>${offline ? 'Sin conexión. Puedes seguir registrando; se enviará al volver la señal.' : ''} ${pending > 0 ? `${pending} registro(s) esperando enviarse.` : ''}</span>
    ${pending > 0 && !offline ? html`<button class="btn small" id="send-now" type="button">Enviar ahora</button>` : ''}
  </div>`);
  $('#send-now')?.addEventListener('click', syncQueue);
}

async function syncQueue() {
  const { sent, failed } = await flush();
  if (sent > 0) toast(`${sent} registro(s) enviados.`);
  for (const f of failed) toast(`No se pudo enviar "${f.label}": ${f.message}`, 'err');
  renderBanner();
  if (sent > 0) route();
}

async function route() {
  const name = currentRoute();
  $$('[data-route]').forEach((a) => (name === a.dataset.route ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  // El grupo de la sección actual queda abierto.
  const cur = document.querySelector(`[data-route="${name}"]`)?.closest('details');
  if (cur && !cur.open) cur.open = true;
  const host = $('#view');
  if (!host) return;
  closeDrawer();
  // Cada visita usa un contenedor nuevo: una pantalla lenta que termina tarde escribe en uno descartado
  // y no pisa a la actual, y los manejadores de clic de la pantalla anterior desaparecen con él.
  const el = document.createElement('div');
  host.replaceChildren(el);
  mount(el, html`<p class="empty">Cargando…</p>`);
  try {
    await ROUTES[name].view.render(el);
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return;
    if (!el.isConnected) return;
    mount(el, html`<div class="panel empty"><p>${err instanceof NetworkError ? 'No hay conexión y esta pantalla necesita internet.' : err.message}</p><button class="btn" id="retry" type="button">Reintentar</button></div>`);
    $('#retry')?.addEventListener('click', route);
  }
}

async function logout() {
  const pending = pendingCount();
  if (pending > 0 && !(await ask(`Hay ${pending} registro(s) sin enviar. Si cierras la sesión ahora se perderán.`, { title: '¿Cerrar sesión de todos modos?', confirmLabel: 'Cerrar sesión', danger: true }))) return;
  try {
    await api.post('/api/auth/logout', {});
  } catch (err) {
    if (err instanceof NetworkError) toast('Sin conexión: la sesión sigue abierta en el servidor hasta que vuelvas a cerrarla con señal.', 'err');
  }
  clearCache();
  clearQueue();
  renderLogin();
}

async function start() {
  try {
    const me = await cachedGet('/api/me');
    state.me = me.user;
    state.org = me.org;
    state.perms = me.permissions;
    state.modules = me.modules ?? [];
    state.platform = Boolean(me.platform);
    if (state.me.must_change) {
      clearCache();
      login.renderMustChange($('#root'), state.me, start, logout);
      return undefined;
    }
    await loadRefs();
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return renderLogin();
    // 402: cuenta bloqueada (pagos o prueba). Se puede salir y el botón de emergencia sigue disponible.
    const blocked = err instanceof ApiError && err.status === 402 && state.me;
    mount($('#root'), html`<div class="login"><div class="panel login-card"><p>${err.message}</p><button class="btn primary" id="retry" type="button">Reintentar</button>${blocked ? html` <button class="btn" id="blocked-logout" type="button">Cerrar sesión</button>` : ''}</div></div>`);
    $('#retry').addEventListener('click', start);
    $('#blocked-logout')?.addEventListener('click', logout);
    if (blocked) initBlockedPanic($('#root .login'));
    return undefined;
  }
  renderShell();
  initPanic();
  await route();
  if (pendingCount() > 0 && navigator.onLine) syncQueue();
  return undefined;
}

window.addEventListener('hashchange', () => { if (state.me) { route(); refreshBell(); } });
window.addEventListener('hseq:notifications', refreshBell);
window.addEventListener('hseq:unauthorized', () => { if (state.me) { toast('Tu sesión expiró. Vuelve a entrar.', 'err'); renderLogin(); } });
window.addEventListener('hseq:queue', renderBanner);
window.addEventListener('offline', renderBanner);
window.addEventListener('online', () => { renderBanner(); if (state.me && pendingCount() > 0) syncQueue(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

if ('serviceWorker' in navigator && window.isSecureContext) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register('/sw.js').then((reg) => { setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000); }).catch(() => {});
  // Hay una versión nueva: se ofrece actualizar (sin recargar solo, para no perder un formulario a medio llenar).
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || document.getElementById('upd-bar')) return;
    const bar = document.createElement('div');
    bar.id = 'upd-bar';
    bar.className = 'upd-bar';
    bar.setAttribute('role', 'status');
    bar.innerHTML = '<span>Hay una versión nueva de Prevenzo.</span><button class="btn small primary" type="button">Actualizar</button>';
    bar.querySelector('button').addEventListener('click', () => location.reload());
    document.body.append(bar);
  });
}
start();
