// Página pública del código QR de una obra: cualquiera avisa una emergencia sin cuenta.
// Sin señal, la alerta queda guardada en el teléfono y se envía sola al volver la conexión.
import { $, html, mount, newId } from './util.js';
import { typeIcon, typeLabel, severityLabel } from './alert-guide.js';
import { callsHtml, compressPhoto, ensureCss, hhmmNow, locate, personPickerHtml, severityHtml, tilesHtml, whatsappHtml, wirePersonPicker } from './alert-ui.js';

ensureCss();
const token = location.hash.slice(1);
const root = $('#root');
const url = `/api/public/alert/${encodeURIComponent(token)}`;
const INFO_KEY = `pz.pub.info.${token}`;
const QUEUE_KEY = 'pz.pub.queue';
const ME_KEY = 'pz.pub.me';
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

class Offline extends Error {}
async function call(method, target, body) {
  let res;
  try {
    res = await fetch(target, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Offline('Sin señal'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'No se pudo enviar. Llama a emergencias.'); e.status = res.status; throw e; }
  return data;
}

// Envía lo que quedó guardado sin señal (el id evita duplicados si ya había llegado).
async function flushQueue() {
  const q = store.get(QUEUE_KEY, []);
  if (!q.length) return 0;
  let sent = 0;
  const left = [];
  for (const item of q) {
    try { await call('POST', item.url, item.body); sent += 1; } catch (err) { if (err instanceof Offline || err.status >= 500 || err.status === 429) left.push(item); }
  }
  store.set(QUEUE_KEY, left);
  if (sent) { const s = $('#pz-q-state'); if (s) { s.className = 'pz-state ok'; s.innerHTML = '<span class="i">✅</span><span>Volvió la señal: tu alerta ya fue enviada a prevención.</span>'; } }
  return sent;
}
window.addEventListener('online', flushQueue);

const bar = (title) => html`<div class="pz-bar"><b>${title}</b></div>`;
const fallback = (msg) => mount(root, html`${bar('🚨 Emergencia')}<div class="pz-body">
  <div class="pz-state err" role="alert"><span class="i">⚠️</span><span>${msg}</span></div>
  <h3 class="pz-h">Llama ahora (funciona sin datos)</h3>${callsHtml('otro', 'grave')}
  <p class="hint" style="margin-top:14px">Avisa también a tu supervisor o a prevención de riesgos.</p></div>`);

function start(info) {
  const ui = { type: '', severity: '', pos: null, gpsDone: false };
  let started = Date.now();
  let picker = null;
  const gps = locate(5000).then((p) => { ui.pos = p; ui.gpsDone = true; paintGps(); return p; });
  const me = store.get(ME_KEY, {});
  function paintGps() {
    const g = $('#pz-gps');
    if (g) { g.className = `pz-gps${ui.pos ? ' ok' : ''}`; g.textContent = ui.pos ? '📍 Ubicación lista' : ui.gpsDone ? '📍 Sin ubicación GPS: se envía igual.' : '📍 Buscando ubicación…'; }
  }
  const head = html`<div class="part-brand" style="margin-bottom:12px"><img src="/logo.svg" alt="" width="36" height="36"><div><b>${info.site}</b><br><span class="hint">${info.org}</span></div></div>`;

  function step1() {
    mount(root, html`${bar('🚨 Avisar emergencia')}<div class="pz-body">${head}<p class="pz-q">¿Qué pasó?</p>${tilesHtml()}
      <h3 class="pz-h">¿Hay heridos o fuego? Llama también</h3>${callsHtml('otro', 'grave', info.contacts)}</div>`);
  }
  function step2() {
    mount(root, html`${bar('🚨 Avisar emergencia')}<div class="pz-body">${head}
      <div class="pz-chosen"><span class="i" aria-hidden="true">${typeIcon(ui.type)}</span><b>${typeLabel(ui.type)}</b><button type="button" data-back>Cambiar</button></div>
      <p class="pz-q">¿Qué tan grave?</p>${severityHtml(ui.severity)}
      <form id="pz-f" novalidate>
        ${personPickerHtml({ label: '¿Quién está afectado? Elígelo de la lista', placeholder: 'Buscar por nombre…' })}
        <div class="pz-ro"><div><b>Hora del evento</b><span>${hhmmNow(new Date(started))} · al enviar</span></div><div><b>Obra</b><span>${info.site}</span></div>
          <p>🔒 La hora y la obra se registran solas; solo el administrador puede corregirlas.</p></div>
        <label class="pz-field">Tu nombre<input id="n" required maxlength="120" autocomplete="name" value="${me.name ?? ''}"></label>
        <label class="pz-field">Tu teléfono (para que te llamen)<input id="p" required maxlength="30" inputmode="tel" autocomplete="tel" placeholder="9 1234 5678" value="${me.phone ?? ''}"></label>
        <details class="pz-more"><summary>Agregar detalles (opcional): RUT, qué pasó, foto</summary><div class="in">
          <label class="pz-field">RUT<input id="r" maxlength="12" value="${me.rut ?? ''}" placeholder="12.345.678-9"></label>
          <label class="pz-field">¿Qué pasó? (corto)<textarea id="d" rows="2" maxlength="1000" placeholder="Ej.: persona cayó en la bodega, está consciente"></textarea></label>
          <label class="pz-field">Foto<input id="ph" type="file" accept="image/*" capture="environment"></label>
        </div></details>
        <label class="pz-hp" aria-hidden="true">No llenar<input id="w" tabindex="-1" autocomplete="off"></label>
        <p class="pz-gps" id="pz-gps"></p>
        <div class="pz-sendbar"><button class="pz-send" id="pz-send" type="submit" ${ui.severity ? '' : 'disabled'}>${ui.severity ? 'Enviar alerta' : 'Elige la gravedad'}</button>
        <p class="pz-err" id="pz-err" role="alert"></p></div>
      </form></div>`);
    paintGps();
    // En la página pública solo se muestran nombre y cargo (nunca el RUT).
    picker = wirePersonPicker(root, { getWorkers: () => info.workers ?? [], showRut: false });
  }

  async function send(btn) {
    const name = $('#n').value.trim();
    const phone = $('#p').value.trim();
    const err = $('#pz-err');
    if (name.length < 2) { err.textContent = 'Escribe tu nombre.'; $('#n').focus(); return; }
    if (phone.replace(/\D/g, '').length < 8) { err.textContent = 'Escribe tu teléfono para que te puedan llamar.'; $('#p').focus(); return; }
    btn.disabled = true; btn.textContent = 'Enviando…'; err.textContent = '';
    const rut = $('#r').value.trim();
    store.set(ME_KEY, { name, phone, rut });
    if (!ui.gpsDone) await Promise.race([gps, new Promise((r) => { setTimeout(r, Math.max(0, 5000 - (Date.now() - started))); })]);
    const file = $('#ph').files?.[0];
    let photo;
    // El envío público admite poco peso: la foto se achica hasta caber.
    if (file) { try { photo = (await compressPhoto(file, { maxSide: 900, quality: 0.55, maxChars: 56000 })) ?? undefined; } catch { photo = undefined; } }
    const person = picker?.value ?? {};
    const body = {
      id: newId(), type: ui.type, severity: ui.severity, name, phone, rut: rut || undefined, worker_id: person.worker_id, affected: person.affected,
      description: $('#d').value.trim() || undefined, photo, website: $('#w').value, ...(ui.pos ?? {}), reported_at: new Date().toISOString(),
    };
    let state = 'ok';
    let message = '';
    try { await call('POST', url, body); } catch (e) {
      if (e instanceof Offline) {
        state = 'off';
        const q = store.get(QUEUE_KEY, []);
        if (!store.set(QUEUE_KEY, [...q, { url, body }])) store.set(QUEUE_KEY, [...q, { url, body: { ...body, photo: undefined } }]);
      } else { state = 'err'; message = e.message; }
    }
    done(body, state, message);
  }

  function done(body, st, message) {
    const share = { type: body.type, severity: body.severity, siteName: info.site, description: body.description, affected: body.affected, lat: body.lat, lon: body.lon, reporter: `${body.name} ${body.phone}` };
    const banner = st === 'ok'
      ? html`<div class="pz-state ok" role="status"><span class="i">✅</span><span>Alerta enviada a prevención y a la jefatura de ${info.site}. Te pueden llamar al ${body.phone}.</span></div>`
      : st === 'off'
        ? html`<div class="pz-state off" id="pz-q-state" role="status"><span class="i">📵</span><span>Sin señal: la alerta se enviará apenas haya señal (deja esta página abierta). <b>Mientras, llama.</b></span></div>`
        : html`<div class="pz-state err" role="alert"><span class="i">⚠️</span><span>${message} <b>Llama ahora.</b></span></div>`;
    mount(root, html`${bar(`${typeIcon(body.type)} ${severityLabel(body.severity)}`)}<div class="pz-body">${banner}
      <h3 class="pz-h">Llamar (funciona sin datos)</h3>${callsHtml(body.type, body.severity, info.contacts)}
      <h3 class="pz-h">Avisar por WhatsApp</h3>${whatsappHtml(info.contacts, share)}
      <button class="btn" type="button" data-again style="width:100%;margin-top:12px;padding:12px">Avisar otra emergencia</button></div>`);
    window.scrollTo(0, 0);
  }

  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-back]')) { step1(); return; }
    if (e.target.closest('[data-again]')) { ui.type = ''; ui.severity = ''; step1(); return; }
    const tile = e.target.closest('[data-type]');
    if (tile) { ui.type = tile.dataset.type; started = Date.now(); step2(); window.scrollTo(0, 0); return; }
    const sev = e.target.closest('[data-sev]');
    if (sev) {
      ui.severity = sev.dataset.sev;
      for (const b of root.querySelectorAll('[data-sev]')) b.setAttribute('aria-pressed', String(b === sev));
      const btn = $('#pz-send'); btn.disabled = false; btn.textContent = 'Enviar alerta';
    }
  });
  root.addEventListener('submit', (e) => { e.preventDefault(); const btn = $('#pz-send'); if (!btn.disabled) send(btn); });
  step1();
}

if (!/^[A-Za-z0-9_-]{16,40}$/.test(token)) fallback('Este código no es válido. Pide a prevención el afiche actualizado.');
else {
  call('GET', url)
    .then((info) => { store.set(INFO_KEY, info); start(info); flushQueue(); })
    .catch((err) => {
      const saved = store.get(INFO_KEY, null);
      if (err instanceof Offline && saved) start(saved);
      else if (err instanceof Offline) fallback('Sin señal para cargar el formulario.');
      else fallback(err.message);
    });
}
