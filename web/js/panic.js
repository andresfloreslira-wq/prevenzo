// Botón de emergencia: botón rojo flotante en todas las pantallas, reporte en dos toques (funciona sin
// señal: queda en la cola y se envía solo), "Qué hacer ahora" y sirena a pantalla completa para quien recibe.
import { $, html, mount, newId } from './util.js';
import { api, cachedGet } from './api.js';
import { submit } from './offline.js';
import { state } from './state.js';
import { toast } from './ui.js';
import { isCritical, severityLabel, typeIcon, typeLabel } from './alert-guide.js';
import { ago, callsHtml, compressPhoto, ensureCss, hhmm, hhmmNow, readonlyHtml, locate, nearestSite, personPickerHtml, severityHtml, siren, tilesHtml, whatsappHtml, wirePersonPicker } from './alert-ui.js';
import { ask } from './delete.js';

// ───────────── Enlaces de las notificaciones ─────────────
// El aviso push abre /#/alertas/<id> (y ?accion=recibido|voy desde sus botones). La app usa #/alertas?id=<id>:
// se reescribe antes de que el enrutador lo lea (este módulo se evalúa antes que app.js).
const LINK_RE = /^#\/alertas\/([0-9a-f-]{36})(?:\?(.*))?$/i;
function normalizeLink() {
  const m = LINK_RE.exec(location.hash);
  const search = new URLSearchParams(location.search);
  const accion = search.get('accion');
  if (!m && !(accion && location.hash.startsWith('#/alertas'))) return;
  search.delete('accion');
  const rest = search.toString() ? `?${search}` : '';
  const [path, qs] = m ? ['#/alertas', m[2] ?? ''] : [location.hash.split('?')[0], location.hash.split('?')[1] ?? ''];
  const q = new URLSearchParams(qs);
  if (m) q.set('id', m[1]);
  if (accion) q.set('accion', accion);
  history.replaceState(history.state, '', `${location.pathname}${rest}${path}?${q}`);
}
normalizeLink();
window.addEventListener('hashchange', normalizeLink);

const eligible = () => Boolean(state.me && !state.platform && !state.org?.is_platform && state.me.role !== 'mandante');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// ───────────── Inicio (lo llama app.js al dibujar la app) ─────────────
let wired = false;
let pollTimer = null;
export function initPanic(shell = $('.app')) {
  ensureCss();
  showDeviceButton(); // con sesión iniciada se quita el botón de la pantalla de ingreso
  if (!shell || !eligible()) return;
  if (!$('.pz-fab', shell)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pz-fab';
    b.setAttribute('aria-label', 'Emergencia: reportar ahora');
    b.innerHTML = '<span class="i" aria-hidden="true">🚨</span>Emergencia';
    b.addEventListener('click', () => openReport());
    shell.append(b);
  }
  if (!wired) {
    wired = true;
    const unlock = () => siren.unlock();
    document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    document.addEventListener('keydown', unlock, { capture: true });
    navigator.serviceWorker?.addEventListener('message', (e) => {
      const d = e.data;
      if (d?.type !== 'push' || !state.me) return;
      if (d.payload?.kind === 'emergencia') poll();
      else if (/alertas/.test(d.payload?.url ?? '')) { toast(d.payload.title); window.dispatchEvent(new Event('pz:refresh')); }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
    window.addEventListener('online', () => poll());
  }
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 15000);
  poll();
}

// Cuenta bloqueada (pagos o prueba): la app no carga, pero el botón de emergencia y la sirena siguen
// si la plataforma no los desactivó. Las obras salen de /api/alerts/meta (las demás rutas responden 402).
export async function initBlockedPanic(host) {
  if (!eligible()) return;
  let meta;
  try { meta = await cachedGet('/api/alerts/meta'); } catch { return; }
  if (!meta.can_report || meta.emergency_open === false || !host?.isConnected) return;
  if (!state.sites?.length) state.sites = meta.sites ?? [];
  initPanic(host);
}

// ───────────── Botón en el celular sin sesión ─────────────
// El usuario lo activa en Alertas → "Botón en este celular": queda un token (largo, al azar) en este
// teléfono. Sin sesión, la pantalla de ingreso muestra "🚨 EMERGENCIA" y la alerta se envía a su nombre.
// Tiene su propia cola sin señal (la cola normal es por sesión y se borra al cerrar sesión).
const DEV_KEY = 'pz.device';
const DEV_META = 'pz.device.meta';
const DEV_QUEUE = 'pz.device.queue';
const ls = {
  get: (k, d = null) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* sin almacenamiento */ } },
};
export const deviceInfo = () => { const d = ls.get(DEV_KEY); return d?.token ? d : null; };
export function saveDevice(d) { ls.set(DEV_KEY, d); ls.del(DEV_META); showDeviceButton(); }
export function clearDevice() { ls.del(DEV_KEY); ls.del(DEV_META); showDeviceButton(); }
const deviceQueue = () => ls.get(DEV_QUEUE, []);

class Offline extends Error {}
async function devCall(method, path, body) {
  const d = deviceInfo();
  if (!d) { const e = new Error('Este celular no tiene el botón activo.'); e.status = 401; throw e; }
  let res;
  try {
    res = await fetch(path, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq', Authorization: `Device ${d.token}` }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  } catch { throw new Offline('Sin señal'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || 'No se pudo enviar. Llama a emergencias.');
    e.status = res.status;
    if (res.status === 401) clearDevice(); // revocado: se quita el botón de este celular
    throw e;
  }
  return data;
}

// Obras, trabajadores y contactos para el formulario sin sesión (se guardan para usarlos sin señal).
export async function refreshDeviceMeta() {
  if (!deviceInfo()) return null;
  try { const m = await devCall('GET', '/api/public/alert-device/meta'); ls.set(DEV_META, m); return m; } catch (err) { if (err instanceof Offline) return ls.get(DEV_META); return null; }
}

let devFlushing = false;
export async function flushDeviceQueue() {
  if (devFlushing || !deviceInfo() || !navigator.onLine) return 0;
  const q = deviceQueue();
  if (!q.length) return 0;
  devFlushing = true;
  let sent = 0;
  const left = [];
  try {
    for (const item of q) {
      try { await devCall('POST', '/api/public/alert-device', item.body); sent += 1; } catch (err) {
        if (err instanceof Offline || err.status >= 500 || err.status === 429) left.push(item);
        else toast(`No se pudo enviar la alerta guardada (${err.message}). Llama ahora.`, 'err');
      }
    }
  } finally {
    ls.set(DEV_QUEUE, left);
    devFlushing = false;
  }
  if (sent) toast(`Volvió la señal: se envió ${sent === 1 ? 'la alerta guardada' : `${sent} alertas guardadas`}.`);
  paintDeviceQueue();
  return sent;
}

function paintDeviceQueue() {
  const n = deviceQueue().length;
  let el = document.querySelector('.pz-devq');
  if (!n || !document.querySelector('.pz-devbtn')) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.className = 'pz-devq'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = `📵 ${n === 1 ? '1 alerta guardada' : `${n} alertas guardadas`} sin señal: se envía${n === 1 ? '' : 'n'} sola${n === 1 ? '' : 's'} al volver la señal.`;
}

// Botón grande "🚨 EMERGENCIA" en la pantalla de ingreso (y en cualquier pantalla sin sesión).
export function showDeviceButton() {
  ensureCss();
  const d = deviceInfo();
  let b = document.querySelector('.pz-devbtn');
  if (!d || state.me) { b?.remove(); paintDeviceQueue(); return; }
  if (!b) {
    b = document.createElement('button');
    b.type = 'button';
    b.className = 'pz-devbtn';
    b.addEventListener('click', () => openReport({ device: true }));
    document.body.append(b);
  }
  b.setAttribute('aria-label', `Emergencia: avisar ahora como ${d.user_name}, sin iniciar sesión`);
  mount(b, html`<b>🚨 Emergencia</b><span>Avisar como ${d.user_name} · sin iniciar sesión</span>`);
  paintDeviceQueue();
  if (navigator.onLine) { flushDeviceQueue(); refreshDeviceMeta(); }
}
window.addEventListener('online', () => { flushDeviceQueue(); });
setInterval(() => { if (deviceQueue().length) flushDeviceQueue(); }, 30000);

// ───────────── Reportar ─────────────
const META_CACHE = 'hseq.cache./api/alerts/meta';
export async function openReport({ type = '', device = false } = {}) {
  ensureCss();
  siren.unlock();
  if (document.querySelector('.pz-sheet')) return;
  const dev = device ? deviceInfo() : null;
  if (device && !dev) { toast('Este celular ya no tiene el botón activo. Llama al 131, 132 o 133.', 'err'); return; }
  const started = Date.now();
  let meta = dev ? ls.get(DEV_META) : ls.get(META_CACHE);
  const sites = () => (dev ? meta?.sites ?? [] : state.sites.filter((s) => s.active));
  const defaultSite = dev ? (meta?.device?.site_id ?? dev.site_id ?? '') : state.siteFilter;
  // Hora y ubicación no las elige quien avisa: hora de captura, GPS automático y la obra del trabajador
  // (si no hay trabajador, la del celular o la más cercana al GPS). Solo la administración las corrige después.
  const ui = { type, severity: '', worker: null, pos: null, gpsDone: false };
  const expectedSite = () => {
    const all = sites();
    const has = (id) => id && all.some((s) => s.id === id);
    if (has(ui.worker?.site_id)) return { id: ui.worker.site_id, from: 'del trabajador' };
    if (dev && has(defaultSite)) return { id: defaultSite, from: 'de este celular' };
    const near = ui.pos ? nearestSite(all, ui.pos) : null;
    return near ? { id: near.id, from: 'más cercana al GPS' } : null;
  };
  const gps = locate(5000).then((p) => { ui.pos = p; ui.gpsDone = true; paintGps(); return p; });
  const loaded = (dev ? refreshDeviceMeta() : cachedGet('/api/alerts/meta')).then((m) => { if (m) { meta = m; paintGps(); } }).catch(() => {});

  const sheet = document.createElement('div');
  sheet.className = 'pz-sheet';
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.setAttribute('aria-label', 'Reportar emergencia');
  document.body.append(sheet);
  document.body.style.overflow = 'hidden';
  let liveTimer = null;
  let picker = null;
  const close = () => { clearInterval(liveTimer); sheet.remove(); document.body.style.overflow = ''; };
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });

  const bar = (title, label = 'Cancelar') => html`<div class="pz-bar"><b>${title}</b><button type="button" data-x>${label === 'Cancelar' ? '✕ ' : ''}${label}</button></div>`;
  function paintGps() {
    const g = $('#pz-gps', sheet);
    if (g) {
      g.className = `pz-gps${ui.pos ? ' ok' : ''}`;
      g.textContent = ui.pos ? (ui.pos.accuracy > 0 ? `📍 GPS listo (±${ui.pos.accuracy} m)` : '📍 GPS listo') : ui.gpsDone ? '📍 Sin GPS: se envía igual.' : '📍 Buscando GPS… (no es necesario esperar)';
    }
    const o = $('#pz-ro-site', sheet);
    if (o) { const e = expectedSite(); o.textContent = e ? `${sites().find((s) => s.id === e.id)?.name ?? ''} (${e.from})` : 'Según el GPS (sin obra cercana)'; }
  }
  const devFoot = () => (dev ? html`<p class="pz-devfoot">Este celular avisa a nombre de <b>${dev.user_name}</b>${dev.org_name ? ` (${dev.org_name})` : ''}, sin iniciar sesión.<button type="button" data-unenroll>Quitar el botón de este celular</button></p>` : '');

  function step1() {
    const mineHere = deviceInfo()?.user_id && deviceInfo()?.user_id === state.me?.id;
    mount(sheet, html`${bar('🚨 Emergencia')}<div class="pz-body"><p class="pz-q">¿Qué pasó?</p>${tilesHtml(ui.type)}
      <p class="hint" style="margin-top:14px">Toca una opción. En el siguiente paso eliges la gravedad y envías. Si hay heridos o fuego, llama también al 131 o 132.</p>
      ${!dev && !mineHere && eligible() ? html`<button class="pz-enroll" type="button" data-enroll>📱 Dejar este botón en el celular aunque cierres sesión</button>` : ''}
      ${devFoot()}</div>`);
    $('.pz-tile', sheet)?.focus();
  }

  function onWorker(sel) { ui.worker = sel?.worker ?? null; paintGps(); }

  function step2() {
    mount(sheet, html`${bar('🚨 Emergencia')}<div class="pz-body">
      <div class="pz-chosen"><span class="i" aria-hidden="true">${typeIcon(ui.type)}</span><b>${typeLabel(ui.type)}</b><button type="button" data-back>Cambiar</button></div>
      <p class="pz-q">¿Qué tan grave?</p>${severityHtml(ui.severity)}
      ${personPickerHtml({ label: '¿Quién está afectado? Elígelo de la lista' })}
      ${readonlyHtml(hhmmNow(new Date(started)))}
      <details class="pz-more"><summary>Agregar detalles (opcional): qué pasó, foto</summary><div class="in">
        <label class="pz-field">¿Qué pasó? (corto)<textarea id="pz-desc" rows="2" maxlength="1000" placeholder="Ej.: cayó de la escalera en el bodegón 2, está consciente"></textarea></label>
        <label class="pz-field">Foto<input id="pz-photo" type="file" accept="image/*" capture="environment"></label>
      </div></details>
      <div class="pz-sendbar"><button class="pz-send" id="pz-send" type="button" ${ui.severity ? '' : 'disabled'}>${ui.severity ? 'Enviar alerta' : 'Elige la gravedad'}</button>
      <p class="pz-err" id="pz-err" role="alert"></p></div>${devFoot()}</div>`);
    paintGps();
    picker = wirePersonPicker(sheet, { getWorkers: () => meta?.workers ?? [], getSiteId: () => expectedSite()?.id ?? defaultSite, showRut: true, onChange: onWorker });
    (ui.severity ? $('#pz-send', sheet) : $('.pz-sev', sheet))?.focus();
  }

  async function send(btn) {
    btn.disabled = true;
    btn.textContent = 'Enviando…';
    const person = picker?.value ?? {};
    const description = $('#pz-desc', sheet)?.value.trim() || '';
    const file = $('#pz-photo', sheet)?.files?.[0];
    if (!ui.gpsDone) await Promise.race([gps, sleep(Math.max(0, 5000 - (Date.now() - started)))]);
    let photo;
    // Sin sesión el envío admite poco peso (como la página del QR): la foto se achica hasta caber.
    const size = dev ? { maxSide: 900, quality: 0.55, maxChars: 56000 } : { maxSide: 1280, quality: 0.7, maxChars: 1_200_000 };
    if (file) { try { photo = (await compressPhoto(file, size)) ?? undefined; } catch { photo = undefined; } }
    const body = {
      // Sin hora ni obra: las fija el servidor (reported_at = hora de captura si se envía más tarde sin señal).
      id: newId(), type: ui.type, severity: ui.severity, affected: person.affected, worker_id: person.worker_id,
      description: description || undefined, photo, ...(ui.pos ?? {}), reported_at: new Date().toISOString(),
    };
    let result;
    if (dev) {
      try { result = { data: await devCall('POST', '/api/public/alert-device', body) }; } catch (err) {
        if (err instanceof Offline) {
          const q = deviceQueue();
          if (!ls.set(DEV_QUEUE, [...q, { body, at: Date.now() }])) ls.set(DEV_QUEUE, [...q, { body: { ...body, photo: undefined }, at: Date.now() }]);
          result = { queued: true };
        } else result = { error: err.message };
      }
    } else {
      try {
        const r = await submit('/api/alerts', body, `Alerta: ${typeLabel(ui.type)}`);
        result = { queued: r.queued, data: r.data };
      } catch (err) {
        // Sin espacio para guardar la foto sin señal: se envía sin foto.
        if (body.photo && /espacio/i.test(err.message)) {
          try { const r = await submit('/api/alerts', { ...body, photo: undefined }, `Alerta: ${typeLabel(ui.type)}`); result = { queued: r.queued, data: r.data }; } catch (e2) { result = { error: e2.message }; }
        } else result = { error: err.message };
      }
    }
    done(body, result);
  }

  function done(body, result) {
    const siteName = sites().find((s) => s.id === expectedSite()?.id)?.name ?? '';
    const contacts = meta?.contacts ?? [];
    const share = { type: body.type, severity: body.severity, siteName, description: body.description, affected: body.affected, lat: body.lat, lon: body.lon, reporter: dev ? dev.user_name : state.me.full_name };
    const banner = result.error
      ? html`<div class="pz-state err" role="alert"><span class="i">⚠️</span><span>No se pudo enviar la alerta: ${result.error} <b>Llama ahora</b> y avisa por WhatsApp.</span></div>`
      : result.queued
        ? html`<div class="pz-state off" role="status"><span class="i">📵</span><span>Sin señal: la alerta se enviará apenas haya señal. <b>Mientras, llama.</b></span></div>`
        : html`<div class="pz-state ok" role="status"><span class="i">✅</span><span>Alerta enviada${result.data?.recipients ? ` a ${result.data.recipients} persona(s)` : ''}. <span id="pz-acks">Esperando que alguien confirme…</span></span></div>`;
    mount(sheet, html`${bar(`${typeIcon(body.type)} ${severityLabel(body.severity)}`, 'Listo')}<div class="pz-body">
      ${banner}
      <h3 class="pz-h">Llamar (funciona sin datos)</h3>${callsHtml(body.type, body.severity, contacts)}
      <h3 class="pz-h">Avisar por WhatsApp</h3>${whatsappHtml(contacts, share)}
      ${result.data && !dev ? html`<a class="btn" style="width:100%;margin-top:10px;padding:12px" href="#/alertas?id=${body.id}" data-x>Ver la alerta y quién la recibió</a>` : ''}
    </div>`);
    sheet.scrollTop = 0;
    if (result.data) {
      const paint = async () => {
        if (!sheet.isConnected) { clearInterval(liveTimer); return; }
        try {
          const acks = dev ? (await devCall('GET', `/api/public/alert-device/alerts/${body.id}`)).acks
            : (await api.get(`/api/alerts/${body.id}`)).events.filter((e) => e.kind === 'recibido' || e.kind === 'voy');
          const el = $('#pz-acks', sheet);
          if (el && acks.length) el.textContent = acks.map((e) => `${e.actor_name} ${e.kind === 'voy' ? 'va en camino' : 'recibió tu alerta'} ${hhmm(e.at)}`).join(' · ');
        } catch { /* sin señal: se reintenta */ }
      };
      liveTimer = setInterval(paint, 5000);
    }
    if (result.queued && dev) paintDeviceQueue();
  }

  sheet.addEventListener('click', async (e) => {
    if (e.target.closest('[data-x]')) { close(); return; }
    if (e.target.closest('[data-back]')) { step1(); return; }
    if (e.target.closest('[data-enroll]')) { close(); location.hash = '#/alertas?tab=celular'; return; }
    if (e.target.closest('[data-unenroll]')) {
      if (!(await ask(`El botón 🚨 EMERGENCIA dejará de aparecer en este celular sin sesión. ${dev.user_name} puede volver a activarlo entrando con su cuenta.`, { title: '¿Quitar el botón de este celular?', confirmLabel: 'Quitar', danger: true }))) return;
      try { await devCall('POST', '/api/public/alert-device/revoke', {}); } catch { /* sin señal: igual se quita de este celular */ }
      clearDevice();
      close();
      toast('Botón quitado de este celular.');
      return;
    }
    const tile = e.target.closest('[data-type]');
    if (tile) { ui.type = tile.dataset.type; step2(); return; }
    const sev = e.target.closest('[data-sev]');
    if (sev) {
      ui.severity = sev.dataset.sev;
      for (const b of sheet.querySelectorAll('[data-sev]')) b.setAttribute('aria-pressed', String(b === sev));
      const btn = $('#pz-send', sheet);
      btn.disabled = false; btn.textContent = 'Enviar alerta';
      return;
    }
    const btn = e.target.closest('#pz-send');
    if (btn && !btn.disabled) send(btn);
  });
  if (ui.type) step2(); else step1();
  await loaded;
}

// ───────────── Sirena para quien recibe ─────────────
const SEEN_KEY = 'pz.seen';
const seen = () => { try { return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]')); } catch { return new Set(); } };
const markSeen = (id) => { const s = seen(); s.add(id); try { sessionStorage.setItem(SEEN_KEY, JSON.stringify([...s].slice(-50))); } catch { /* sin almacenamiento */ } };
let overlay = null;
let polling = false;

async function poll() {
  if (polling || !eligible() || !navigator.onLine) return;
  polling = true;
  try {
    const { alerts } = await api.get('/api/alerts/active');
    const s = seen();
    const fresh = alerts.filter((a) => !s.has(a.id));
    // Sirena solo para accidentes o gravedad grave / vida en riesgo; el resto, aviso simple (una vez).
    const critical = fresh.filter((a) => a.critical ?? isCritical(a));
    for (const a of fresh.filter((x) => !critical.includes(x))) {
      markSeen(a.id);
      toast(`🔔 Aviso de emergencia: ${typeLabel(a.type)} · ${a.site_name ?? 'sin obra'}. Revísalo en Alertas.`);
      window.dispatchEvent(new Event('hseq:notifications'));
    }
    if (critical.length) showSiren(critical);
    else if (overlay) hideSiren();
  } catch { /* sin señal o sesión cerrada */ } finally { polling = false; }
}

function hideSiren() {
  siren.stop();
  overlay?.remove();
  overlay = null;
}

function showSiren(list) {
  const a = list[0];
  if (overlay?.dataset.id === a.id) return;
  ensureCss();
  hideSiren();
  overlay = document.createElement('div');
  overlay.className = 'pz-siren';
  overlay.dataset.id = a.id;
  overlay.setAttribute('role', 'alertdialog');
  overlay.setAttribute('aria-label', 'Emergencia recibida');
  mount(overlay, html`<div class="big" aria-hidden="true">🚨</div><h2>Emergencia</h2>
    <div class="t">${typeIcon(a.type)} ${typeLabel(a.type)} · ${severityLabel(a.severity)}</div>
    <div class="m"><b>${a.site_name ?? 'Sin obra indicada'}</b>${a.affected ? ` · ${a.affected}` : ''}${a.description ? html`<br>${a.description}` : ''}</div>
    <div class="m">Avisa ${a.reporter_name ?? '—'}${a.reporter_phone ? html` · <a href="tel:${a.reporter_phone.replace(/[^0-9+]/g, '')}" style="all:unset;text-decoration:underline;cursor:pointer">${a.reporter_phone}</a>` : ''} · ${ago(a.created_at)}${list.length > 1 ? ` · y ${list.length - 1} alerta(s) más` : ''}</div>
    <div class="acts">
      <button class="a1" type="button" data-ack="recibido">✅ Recibido</button>
      <button class="a2" type="button" data-ack="voy">🏃 Voy en camino</button>
      <button class="a3" type="button" data-view>Ver detalle</button>
    </div>
    <p class="mute" id="pz-mute" ${siren.ready ? 'hidden' : ''}>🔈 Toca la pantalla para activar el sonido.</p>`);
  document.body.append(overlay);
  overlay.addEventListener('pointerdown', () => { if (!siren.ready) { siren.unlock(); setTimeout(() => { if (overlay) { siren.stop(); siren.start(); $('#pz-mute', overlay)?.setAttribute('hidden', ''); } }, 50); } });
  overlay.addEventListener('click', async (e) => {
    const ack = e.target.closest('[data-ack]');
    if (ack) {
      ack.disabled = true;
      try {
        await api.post(`/api/alerts/${a.id}/ack`, { kind: ack.dataset.ack });
        markSeen(a.id);
        toast(ack.dataset.ack === 'voy' ? 'Avisamos que vas en camino.' : 'Avisamos que recibiste la alerta.');
        hideSiren();
        window.dispatchEvent(new Event('pz:refresh'));
        poll();
      } catch (err) { ack.disabled = false; toast(err.message, 'err'); }
      return;
    }
    if (e.target.closest('[data-view]')) {
      markSeen(a.id);
      hideSiren();
      location.hash = `#/alertas?id=${a.id}`;
    }
  });
  siren.start();
  overlay.querySelector('[data-ack]').focus();
}
