// Alertas de emergencia: lista, vista en vivo de cada alerta (recibido, voy en camino, cerrar, registrar
// como accidente), reglas de aviso con su flujograma y códigos QR por obra para pegar en terreno.
import { $, html, mount, newId, raw } from '../util.js';
import { api, cachedGet } from '../api.js';
import { can, hasModule, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask } from '../delete.js';
import { qrSvg } from '../qr.js';
import { pageHead, siteParam } from './shared.js';
import { ALERT_TYPES, DEFAULT_RULES, SEVERITIES, severityLabel, typeIcon, typeLabel } from '../alert-guide.js';
import { STATUS, ago, callsHtml, ensureCss, hhmm } from '../alert-ui.js';
import { clearDevice, deviceInfo, openReport, refreshDeviceMeta, saveDevice } from '../panic.js';

const ui = { filter: 'abiertas' };
const ROLE_PLURAL = { prevencionista: 'Prevencionistas', admin_org: 'Administradores', gerencia: 'Gerencia', supervisor: 'Supervisores' };
const CH_LABEL = { push: 'Push', email: 'Correo', whatsapp: 'WhatsApp' };
const CH_ICON = { push: '📱', email: '✉️', whatsapp: '💬', app: '🔔' };
const DELIV = { enviado: '✓', pendiente: '…', omitido: '—', sin_dispositivo: 'sin app', error: '✕' };
const sevClass = (s) => (s === 'fatal' ? 'crit' : s === 'grave' ? 'warn' : 'info');
const statusPill = (s) => { const [l, c] = STATUS[s] ?? [s, 'mute']; return html`<span class="pz-st ${c}">${l}</span>`; };
const params = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
const eligible = () => !state.platform && !state.org?.is_platform && state.me?.role !== 'mandante';
const telHref = (p) => `tel:${String(p).replace(/[^0-9+]/g, '')}`;

export async function render(el) {
  ensureCss();
  const q = params();
  if (q.get('id')) return detail(el, q.get('id'), q.get('accion'));
  const manage = can('config.write');
  const tabs = [['lista', 'Alertas'], ...(eligible() || manage ? [['celular', manage ? 'Celulares con botón' : 'Botón en este celular']] : []), ...(manage ? [['reglas', 'Reglas de aviso'], ['qr', 'Códigos QR por obra']] : [])];
  const tab = tabs.some(([k]) => k === q.get('tab')) ? q.get('tab') : 'lista';
  mount(el, html`${pageHead('Alertas de emergencia', 'Botón de emergencia: quién avisó, quién recibió y cómo se escala el aviso',
    eligible() ? html`<button class="btn primary" id="al-new" type="button" style="background:#d0212b;border-color:#d0212b">🚨 Reportar emergencia</button>` : '')}
    ${tabs.length > 1 ? html`<div class="tabs" role="tablist">${tabs.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>` : ''}
    <div id="al-body"><p class="empty">Cargando…</p></div>`);
  $('#al-new', el)?.addEventListener('click', () => openReport());
  $('.tabs', el)?.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) location.hash = b.dataset.tab === 'lista' ? '#/alertas' : `#/alertas?tab=${b.dataset.tab}`; });
  const body = $('#al-body', el);
  if (tab === 'reglas') return rulesTab(body);
  if (tab === 'qr') return qrTab(body);
  if (tab === 'celular') return deviceTab(body);
  return listTab(body);
}

// ───────────── Lista ─────────────
async function listTab(body) {
  const load = async () => {
    const qs = ui.filter === 'todas' ? '' : `status=${ui.filter}`;
    const { alerts } = await api.get(`/api/alerts?${qs}${siteParam(qs ? '&' : '')}`);
    if (!body.isConnected) return;
    mount(body, html`<div class="filters"><div class="seg" role="radiogroup" aria-label="Filtro">${[['abiertas', 'Abiertas'], ['cerrada', 'Cerradas'], ['todas', 'Todas']].map(([k, l]) => html`<label><input type="radio" name="al-f" value="${k}" ${ui.filter === k ? 'checked' : ''}>${l}</label>`)}</div></div>
      <section class="panel"><h2>${ui.filter === 'abiertas' ? 'Alertas abiertas' : ui.filter === 'cerrada' ? 'Alertas cerradas' : 'Todas las alertas'} <b>${alerts.length}</b></h2>
      <div class="pz-list">${alerts.map((a) => html`<button class="pz-row" type="button" data-id="${a.id}">
        <span class="i" aria-hidden="true">${typeIcon(a.type)}</span>
        <span><span class="t">${typeLabel(a.type)}</span> <span class="pill ${sevClass(a.severity)}">${severityLabel(a.severity)}</span>
          <br><span class="m">${a.site_name ?? 'Sin obra'} · avisó ${a.reporter_name ?? '—'}${a.source === 'qr' ? ' (QR)' : a.source === 'dispositivo' ? ' (celular sin sesión)' : ''}${a.first_ack ? ` · recibió ${a.first_ack}` : ''}${a.false_alarm ? ' · falsa alarma' : ''}</span></span>
        <span class="r">${statusPill(a.status)}<span class="m">${ago(a.created_at)} · ${hhmm(a.created_at)}</span></span></button>`)}
      ${alerts.length ? '' : html`<p class="empty">${ui.filter === 'abiertas' ? 'No hay emergencias abiertas. 👍' : 'Sin alertas.'}</p>`}</div></section>`);
  };
  await load();
  body.addEventListener('change', (e) => { if (e.target.name === 'al-f') { ui.filter = e.target.value; load().catch(showError); } });
  body.addEventListener('click', (e) => { const r = e.target.closest('[data-id]'); if (r) location.hash = `#/alertas?id=${r.dataset.id}`; });
  const t = setInterval(() => { if (!body.isConnected) clearInterval(t); else if (navigator.onLine) load().catch(() => {}); }, 15000);
}

// ───────────── Detalle en vivo ─────────────
function timeline(a) {
  const items = [];
  const ev = { protocolo: ['☑️', ''], creada: ['🚨', 'new'], recibido: ['✅', 'ack'], voy: ['🏃', 'ack'], escalada: ['⏫', 'esc'], cerrada: ['🏁', ''], accidente: ['🚑', ''], bitacora: ['📋', ''], faltas: ['⚠️', 'esc'], faltas_aviso: ['📨', ''], corregida: ['✏️', 'esc'] };
  for (const e of a.events) {
    const who = e.actor_name ?? '';
    const t = {
      creada: html`<b>Alerta enviada</b>${who ? ` por ${who}` : ''}${e.detail ? html`<div class="x">${e.detail}</div>` : ''}`,
      recibido: html`<b>${who}</b> recibió la alerta`,
      voy: html`<b>${who}</b> va en camino`,
      escalada: html`<b>Escalada</b> a ${e.detail ?? 'siguiente nivel'}`,
      cerrada: html`<b>Cerrada</b>${who ? ` por ${who}` : ''}${e.detail ? html`<div class="x">${e.detail}</div>` : ''}`,
      accidente: html`${e.detail ?? 'Registrada como accidente'}${who ? ` · ${who}` : ''}`,
      protocolo: html`Protocolo: ${e.detail ?? ''}${who ? html`<div class="x">${who}</div>` : ''}`,
      bitacora: html`<b>Bitácora del trabajador</b><div class="x">${e.detail ?? ''}</div>`,
      faltas: html`<b>Faltas detectadas</b><div class="x">${e.detail ?? ''}</div>`,
      faltas_aviso: html`Prevención avisada para revisar<div class="x">${e.detail ?? ''}</div>`,
      corregida: html`<b>Hora/ubicación corregida</b>${who ? ` por ${who}` : ''}<div class="x">${e.detail ?? ''}</div>`,
    }[e.kind] ?? html`${e.kind}`;
    items.push({ at: e.at, icon: ev[e.kind]?.[0] ?? '•', cls: ev[e.kind]?.[1] ?? '', t, order: 1 });
  }
  // Entregas agrupadas por persona y nivel.
  const groups = new Map();
  for (const d of a.deliveries) {
    const k = `${d.level}|${d.recipient}`;
    if (!groups.has(k)) groups.set(k, { level: d.level, name: d.name, at: d.at, list: [] });
    const g = groups.get(k);
    if (d.at < g.at) g.at = d.at;
    g.list.push(d);
  }
  for (const g of groups.values()) {
    const ok = g.list.filter((d) => d.status === 'enviado');
    items.push({
      at: g.at, icon: ok.length ? '📨' : '⚠️', cls: '', order: 2,
      t: html`${ok.length ? 'Entregada a' : 'Sin entregar a'} <b>${g.name}</b>${g.level > 1 ? ` (nivel ${g.level})` : ''}<div class="x">${g.list.map((d) => html`<span title="${d.error ?? ''}">${CH_ICON[d.channel]} ${CH_LABEL[d.channel] ?? d.channel} ${DELIV[d.status] ?? d.status}</span> `)}</div>`,
    });
  }
  items.sort((x, y) => (x.at === y.at ? x.order - y.order : x.at < y.at ? -1 : 1));
  return html`<ol class="pz-tl">${items.map((i) => html`<li class="${i.cls}"><time datetime="${i.at}">${hhmm(i.at)}</time><span class="d" aria-hidden="true">${i.icon}</span><span>${i.t}</span></li>`)}</ol>`;
}

async function detail(el, id, accion) {
  let a = await api.get(`/api/alerts/${encodeURIComponent(id)}`);
  if (accion === 'recibido' || accion === 'voy') {
    if (a.me.can_ack && !a.me.my_acks.includes(accion)) {
      try { await api.post(`/api/alerts/${a.id}/ack`, { kind: accion }); toast(accion === 'voy' ? 'Avisamos que vas en camino.' : 'Avisamos que recibiste la alerta.'); a = await api.get(`/api/alerts/${a.id}`); } catch (err) { showError(err); }
    }
    history.replaceState(history.state, '', `${location.pathname}#/alertas?id=${a.id}`);
  }
  let last = '';
  let contacts = a.contacts;
  const paint = (x) => {
    a = x;
    last = JSON.stringify(x);
    contacts = x.contacts;
    const map = x.lat !== null && x.lon !== null ? `https://maps.google.com/?q=${x.lat},${x.lon}` : null;
    const open = x.status !== 'cerrada';
    const acked = (k) => x.me.my_acks.includes(k) || (k === 'recibido' && x.me.my_acks.includes('voy'));
    mount(el, html`<p style="margin:0 0 10px"><a href="#/alertas">← Alertas</a></p>
      <div class="pz-detail"><div>
        <section class="pz-hero ${x.status === 'activa' ? 'crit' : ''}">
          <div class="ty"><span class="i" aria-hidden="true">${typeIcon(x.type)}</span><div><b>${typeLabel(x.type)}</b>
            <span class="pill ${sevClass(x.severity)}">${severityLabel(x.severity)}</span> ${statusPill(x.status)}</div></div>
          <p class="hint" style="margin:8px 0 0">${STATUS[x.status]?.[2] ?? ''} · enviada ${ago(x.created_at)} (${hhmm(x.created_at)})</p>
          <div class="pz-kv">
            <div><b>Obra</b>${x.site_name ?? 'Sin obra indicada'}</div>
            <div><b>Avisó</b>${x.reporter_name ?? '—'}${x.reporter_phone ? html`<br><a href="${telHref(x.reporter_phone)}">📞 ${x.reporter_phone}</a>` : ''}${x.source === 'qr' ? html`<br><span class="hint">desde el código QR</span>` : x.source === 'dispositivo' ? html`<br><span class="hint">desde el botón del celular, sin sesión</span>` : ''}</div>
            ${x.worker ? html`<div><b>Afectado</b>${x.worker.full_name}${x.worker.rut_fmt ? html`<br><span class="hint">RUT ${x.worker.rut_fmt}</span>` : ''}${x.worker.job_title ? html`<br>${x.worker.job_title}` : ''}${x.worker.site_name ? html`<br><span class="hint">Trabaja en ${x.worker.site_name}</span>` : ''}</div>`
              : x.affected ? html`<div><b>Afectado</b>${x.affected}<br><span class="hint">otra persona / externo</span></div>` : ''}
            ${x.event_at ? html`<div><b>Hora del evento</b>${hhmm(x.event_at)}${new Date(x.event_at).toDateString() !== new Date(x.created_at).toDateString() ? html` <span class="hint">${new Date(x.event_at).toLocaleDateString('es-CL')}</span>` : ''}<br><span class="hint">aviso ${hhmm(x.created_at)}${x.corrected && x.captured?.event_at && x.captured.event_at !== x.event_at ? ` · corregida (capturada ${hhmm(x.captured.event_at)})` : ''}</span></div>` : ''}
            <div><b>Ubicación</b>${map ? html`<a href="${map}" target="_blank" rel="noopener">📍 Abrir en Google Maps</a>${x.accuracy ? html`<br><span class="hint">±${x.accuracy} m</span>` : ''}` : html`<span class="hint">Sin GPS</span>`}</div>
          </div>
          ${x.description ? html`<p style="margin:12px 0 0;font-size:15px">${x.description}</p>` : ''}
          ${x.photo_url ? html`<p style="margin:12px 0 0"><a href="${x.photo_url}" target="_blank" rel="noopener"><img class="pz-photo" src="${x.photo_url}" alt="Foto de la emergencia"></a></p>` : ''}
          ${!open ? html`<div class="pz-state ${x.false_alarm ? 'off' : 'ok'}" style="margin:12px 0 0"><span class="i">${x.false_alarm ? '🟡' : '🏁'}</span><span>${x.false_alarm ? 'Falsa alarma. ' : 'Cerrada. '}${x.outcome ?? ''}</span></div>` : ''}
        </section>
        <div class="pz-acts">
          ${open && x.me.can_ack ? html`<button class="btn ${acked('recibido') ? '' : 'go'}" type="button" data-ack="recibido" ${acked('recibido') ? 'disabled' : ''}>✅ ${acked('recibido') ? 'Ya confirmaste' : 'Recibido'}</button>
            <button class="btn primary" type="button" data-ack="voy" ${acked('voy') ? 'disabled' : ''}>🏃 ${acked('voy') ? 'Vas en camino' : 'Voy en camino'}</button>` : ''}
          ${x.reporter_phone && !x.me.reporter ? html`<a class="btn" href="${telHref(x.reporter_phone)}">📞 Llamar a quien avisó</a>` : ''}
          ${open && x.me.can_close ? html`<button class="btn" type="button" id="al-close">🏁 Cerrar</button>` : ''}
          ${x.me.can_accident && hasModule('accidentes') ? html`<button class="btn full" type="button" id="al-acc">🚑 Registrar como accidente</button>` : ''}
          ${x.accident_id && hasModule('accidentes') ? html`<a class="btn full" href="#/accidentes">🚑 Ver el registro del accidente</a>` : ''}
          <a class="btn" href="${x.report_url}" target="_blank" rel="noopener">📄 Descargar PDF</a>
          ${x.me.can_correct ? html`<button class="btn" type="button" id="al-fix">✏️ Corregir hora/ubicación</button>` : ''}
        </div>
        ${x.bitacora ? bitacoraHtml(x) : ''}
        ${x.protocol ? protocolHtml(x, open) : ''}
        ${open ? html`<h3 class="pz-h">Llamar</h3>${callsHtml(x.type, x.severity, contacts)}` : ''}
      </div>
      <section class="panel"><h2>Línea de tiempo ${open ? html`<span class="hint" style="text-transform:none;letter-spacing:0">se actualiza sola</span>` : ''}</h2>
        ${x.pending.length ? html`<div class="pz-next">⏳ Si nadie confirma, a las <b>${hhmm(x.pending[0].at)}</b> se avisa al nivel ${x.pending[0].level} (${x.pending[0].rule_name}).</div>` : ''}
        ${timeline(x)}
      </section></div>`);
  };
  paint(a);
  el.onclick = async (e) => {
    const ack = e.target.closest('[data-ack]');
    if (ack) {
      await busy(ack, async () => {
        try { await api.post(`/api/alerts/${a.id}/ack`, { kind: ack.dataset.ack }); toast(ack.dataset.ack === 'voy' ? 'Avisamos que vas en camino.' : 'Avisamos que recibiste la alerta.'); await refresh(); } catch (err) { showError(err); }
      });
      return;
    }
    if (e.target.closest('#al-close')) { const r = await closeDialog(); if (r) { try { await api.post(`/api/alerts/${a.id}/close`, r); toast('Alerta cerrada.'); await refresh(); } catch (err) { showError(err); } } return; }
    if (e.target.closest('#al-acc')) openAccident(a, refresh);
    if (e.target.closest('#al-fix')) { const r = await correctDialog(a); if (r) { try { await api.post(`/api/alerts/${a.id}/correct`, r); toast('Corrección guardada en la línea de tiempo.'); await refresh(); } catch (err) { showError(err); } } }
  };
  el.onchange = async (e) => {
    const box = e.target.closest('[data-proto]');
    if (!box) return;
    box.disabled = true;
    try { await api.post(`/api/alerts/${a.id}/protocol`, { item: box.dataset.proto, done: box.checked }); await refresh(); } catch (err) { box.checked = !box.checked; box.disabled = false; showError(err); }
  };
  async function refresh() {
    if (!el.isConnected) return;
    try { const n = await api.get(`/api/alerts/${a.id}`); if (el.isConnected && JSON.stringify(n) !== last) paint(n); } catch { /* sin señal */ }
  }
  const onRefresh = () => refresh();
  window.addEventListener('pz:refresh', onRefresh);
  const t = setInterval(() => {
    if (!el.isConnected) { clearInterval(t); window.removeEventListener('pz:refresh', onRefresh); return; }
    if (navigator.onLine && !document.hidden) refresh();
  }, 5000);
  return undefined;
}

// Bitácora del trabajador afectado: cómo estaba su cumplimiento al momento de la alerta.
const B_ICON = { ok: '✅', aviso: '🟡', falta: '⚠️', info: 'ℹ️' };
function bitacoraHtml(x) {
  const b = x.bitacora;
  const counted = b.items.filter((i) => i.required !== false);
  const okN = counted.filter((i) => i.status === 'ok' || i.status === 'aviso').length;
  return html`<section class="pz-bita ${b.faltas ? 'bad' : ''}" aria-label="Bitácora del trabajador"><h2>📋 Bitácora del trabajador <span class="pill ${b.faltas ? 'warn' : 'ok'}">${b.faltas ? `${b.faltas} falta(s)` : `${okN}/${counted.length} exigidos al día`}</span></h2>
    <p class="hint" style="margin:0">${x.worker?.full_name ?? ''} · registro tomado al crear la alerta (${hhmm(b.computed_at)}).${b.faltas ? ' Prevención fue avisada para revisar.' : ''}</p>
    <ul>${b.items.map((i) => html`<li class="${i.status}"><span class="i" aria-hidden="true">${B_ICON[i.status] ?? '•'}</span><span><b>${i.label}</b>${i.required === false ? html` <span class="hint">(informativo)</span>` : ''}<small>${i.detail}</small>
      ${i.links?.length ? html`<span class="pz-links">${i.links.map((l) => html`<a href="${l.url}" target="_blank" rel="noopener">📄 ${l.label}</a>`)}</span>` : ''}</span></li>`)}</ul></section>`;
}

// Protocolo de respuesta: solo llega del servidor para supervisor, prevencionista y administración.
function protocolHtml(x, open) {
  const done = x.protocol.filter((i) => i.done).length;
  return html`<section class="pz-guide pz-proto" aria-label="Protocolo de respuesta"><h2>Protocolo de respuesta <span class="n">${done}/${x.protocol.length}</span></h2>
    <p class="hint" style="margin:0 0 8px">Para supervisión y prevención. Marca cada acción cuando esté hecha: queda en la línea de tiempo con tu nombre y la hora.</p>
    <ul class="pz-checks">${x.protocol.map((i) => html`<li class="${i.done ? 'on' : ''}"><label><input type="checkbox" data-proto="${i.key}" ${i.done ? 'checked' : ''} ${open ? '' : 'disabled'}>
      <span>${i.label}${i.done && i.by ? html`<small>${i.by} · ${hhmm(i.at)}</small>` : ''}</span></label></li>`)}</ul></section>`;
}

// Corrección de hora y ubicación (solo administración): pide motivo y queda en la línea de tiempo.
function correctDialog(a) {
  const p = (n) => String(n).padStart(2, '0');
  const local = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const sites = state.sites;
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'danger-dlg';
    const field = 'width:100%;padding:9px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--fg);font:inherit';
    mount(dlg, html`<form method="dialog" class="dd-box"><div class="dd-ico" style="background:#fff3dc" aria-hidden="true">✏️</div><h2>Corregir hora y ubicación</h2>
      <p class="hint" style="margin:0 0 8px">Lo capturado al reportar se conserva. La corrección queda en la línea de tiempo con tu nombre, la hora y el motivo.</p>
      <label class="dd-l">Hora del evento<input name="t" type="datetime-local" style="${field}" value="${local(a.event_at ?? a.created_at)}"></label>
      <label class="dd-l">Obra<select name="s" style="${field}"><option value="">Sin obra</option>${sites.map((x) => html`<option value="${x.id}" ${x.id === a.site_id ? 'selected' : ''}>${x.name}</option>`)}</select></label>
      <label class="dd-l">GPS (latitud, longitud; opcional)<input name="g" style="${field}" placeholder="-33.45, -70.66" value="${a.lat !== null && a.lat !== undefined ? `${a.lat}, ${a.lon}` : ''}"></label>
      <label class="dd-l">Motivo<textarea name="r" rows="2" maxlength="300" style="${field}" placeholder="Ej.: el aviso se envió tarde; el accidente fue a las 09:10 en la subestación"></textarea></label>
      <p class="form-error" data-e></p>
      <div class="dd-btns"><button value="no" class="btn" type="submit" formnovalidate>Cancelar</button><button value="yes" class="btn primary" type="submit">Guardar corrección</button></div></form>`);
    document.body.append(dlg);
    const f = (n) => dlg.querySelector(`[name=${n}]`);
    const initial = { t: f('t').value, s: f('s').value, g: f('g').value };
    let out = null;
    dlg.querySelector('form').addEventListener('submit', (e) => {
      if (e.submitter?.value !== 'yes') return;
      const err = (m) => { e.preventDefault(); dlg.querySelector('[data-e]').textContent = m; };
      const r = { reason: f('r').value.trim() };
      if (f('t').value !== initial.t) r.event_at = new Date(f('t').value).toISOString();
      if (f('s').value !== initial.s) r.site_id = f('s').value;
      if (f('g').value.trim() !== initial.g) {
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(f('g').value);
        if (!m) { err('Escribe el GPS como "latitud, longitud".'); return; }
        r.lat = Number(m[1]); r.lon = Number(m[2]);
      }
      if (Object.keys(r).length === 1) { err('No cambiaste la hora, la obra ni el GPS.'); return; }
      if (r.reason.length < 5) { err('Escribe el motivo de la corrección.'); return; }
      out = r;
    });
    dlg.addEventListener('close', () => { dlg.remove(); resolve(dlg.returnValue === 'yes' ? out : null); });
    dlg.showModal();
  });
}

function closeDialog() {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'danger-dlg';
    dlg.innerHTML = `<form method="dialog" class="dd-box"><div class="dd-ico" style="background:#e2f7f0" aria-hidden="true">🏁</div><h2>Cerrar la alerta</h2>
      <label class="dd-l">¿Cómo terminó?<textarea name="o" rows="3" maxlength="1000" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:4px;background:var(--bg);color:var(--fg);font:inherit" placeholder="Ej.: trabajador trasladado a la mutual; faena suspendida y área aislada"></textarea></label>
      <label class="chk" style="margin-top:8px"><input type="checkbox" name="f"> Fue una falsa alarma</label>
      <p class="form-error" data-e></p>
      <div class="dd-btns"><button value="no" class="btn" type="submit" formnovalidate>Cancelar</button><button value="yes" class="btn primary" type="submit">Cerrar alerta</button></div></form>`;
    document.body.append(dlg);
    const o = dlg.querySelector('[name=o]');
    const f = dlg.querySelector('[name=f]');
    dlg.querySelector('form').addEventListener('submit', (e) => {
      if (e.submitter?.value === 'yes' && !f.checked && o.value.trim().length < 3) { e.preventDefault(); dlg.querySelector('[data-e]').textContent = 'Cuenta brevemente cómo terminó, o marca "falsa alarma".'; }
    });
    dlg.addEventListener('close', () => { const ok = dlg.returnValue === 'yes'; const r = { outcome: o.value.trim() || undefined, false_alarm: f.checked }; dlg.remove(); resolve(ok ? r : null); });
    dlg.showModal();
    o.focus();
  });
}

// Registro de accidente con los datos de la alerta ya puestos (usa la ruta normal de accidentes).
async function openAccident(a, onDone) {
  let workers = [];
  try { workers = (await cachedGet('/api/workers')).workers ?? []; } catch { /* se escribe el nombre */ }
  const kind = a.type === 'accidente_trayecto' ? 'trayecto' : 'trabajo';
  const cls = a.severity === 'leve' ? 'sin_tiempo_perdido' : 'grave';
  const d = new Date(a.created_at);
  const p = (n) => String(n).padStart(2, '0');
  const local = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  const drawer = openDrawer(html`${closeButton}<h3>Registrar como accidente</h3>
    <p class="hint">Datos tomados de la alerta. Revísalos y completa lo que falte; la investigación sigue en Accidentes.</p>
    <form class="form" id="acc-f">
      <label>Tipo<select id="k">${[['trabajo', 'Accidente del trabajo'], ['trayecto', 'Accidente de trayecto']].map(([v, l]) => html`<option value="${v}" ${v === kind ? 'selected' : ''}>${l}</option>`)}</select></label>
      <label>Clasificación<select id="c">${[['sin_tiempo_perdido', 'Sin tiempo perdido'], ['con_tiempo_perdido', 'Con tiempo perdido'], ['grave', 'Grave'], ['fatal', 'Fatal']].map(([v, l]) => html`<option value="${v}" ${v === cls ? 'selected' : ''}>${l}</option>`)}</select>
        ${a.severity === 'fatal' ? html`<span class="hint">La alerta decía "vida en riesgo": si la persona falleció, elige Fatal.</span>` : ''}</label>
      <label>Fecha y hora<input id="w" type="datetime-local" required value="${local}"></label>
      <label>Afectado<select id="wk"><option value="">Otra persona (escribir nombre)</option>${workers.map((w) => html`<option value="${w.id}" ${w.id === a.worker_id ? 'selected' : ''}>${w.full_name}</option>`)}</select></label>
      <label>Nombre del afectado (si no está en la lista)<input id="n" maxlength="160" value="${a.worker_id ? '' : a.affected ?? ''}"></label>
      <label>Qué pasó<textarea id="ds" required maxlength="4000">${a.description ?? typeLabel(a.type)}</textarea></label>
      <div class="row2"><label>Parte del cuerpo<input id="bp" maxlength="120"></label><label>Lesión<input id="inj" maxlength="200"></label></div>
      <button class="btn primary" type="submit">Guardar accidente</button>
    </form>`);
  $('#acc-f', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type=submit]', drawer), async () => {
      try {
        const accId = newId();
        const res = await api.post('/api/accidents', {
          id: accId, site_id: a.site_id, kind: $('#k', drawer).value, classification: $('#c', drawer).value,
          occurred_at: new Date($('#w', drawer).value).toISOString(), worker_id: $('#wk', drawer).value || undefined, injured_name: $('#n', drawer).value || undefined,
          description: $('#ds', drawer).value, body_part: $('#bp', drawer).value, injury: $('#inj', drawer).value,
          ...(a.lat !== null ? { lat: a.lat, lon: a.lon } : {}),
        });
        await api.post(`/api/alerts/${a.id}/accident`, { accident_id: accId });
        closeDrawer();
        toast(`Accidente ${res.code} registrado.`);
        if (res.immediate_notice) toast('Accidente grave o fatal: suspende la faena y notifica a la Inspección del Trabajo y a la SEREMI de Salud (600 42 000 22).', 'err');
        onDone();
      } catch (err) { showError(err); }
    });
  });
}

// ───────────── Reglas de aviso (flujograma) ─────────────
const recipientName = (r, cfg) => {
  if (r.kind === 'role') return `${ROLE_PLURAL[r.role] ?? r.role}${r.site_only ? ' de la obra' : ''}`;
  if (r.kind === 'user') return cfg.users.find((u) => u.id === r.user_id)?.full_name ?? 'Usuario';
  const c = cfg.draft.contacts.find((x) => x.id === r.contact_id);
  return c ? `${c.name || 'Contacto sin nombre'}${c.role_label ? ` (${c.role_label})` : ''}` : 'Contacto';
};
const condText = (r, cfg) => {
  const t = r.types.length ? r.types.map((k) => ALERT_TYPES.find((x) => x.key === k)?.short ?? typeLabel(k)).join(', ') : 'Cualquier tipo';
  const s = r.severities.length ? r.severities.map(severityLabel).join(', ') : 'cualquier gravedad';
  const o = r.sites.length ? r.sites.map((id) => cfg.sites.find((x) => x.id === id)?.name ?? '?').join(', ') : 'todas las obras';
  return `${t} · ${s} · ${o}`;
};

function flowHtml(cfg) {
  const rules = cfg.draft.rules.filter((r) => r.active !== false);
  if (!rules.length) return html`<p class="empty">No hay reglas activas: igual se avisará a prevención y administración.</p>`;
  return html`<div class="pz-flowwrap">${rules.map((r) => html`<div><div class="hint" style="font-weight:600;margin-bottom:4px">${r.name || 'Regla sin nombre'}</div><div class="pz-flow">
    <div class="pz-node start"><b>🚨 Aviso</b>${condText(r, cfg)}</div>
    ${r.levels.map((lv, i) => html`<div class="pz-arr"><span>${i === 0 ? 'al instante' : `${lv.after_min} min sin respuesta`}</span></div>
      <div class="pz-node lv${i + 1}"><b>Nivel ${i + 1}</b>${lv.recipients.length ? html`<ul>${lv.recipients.map((x) => html`<li>${recipientName(x, cfg)} <span class="ch">${x.channels.map((c) => CH_ICON[c]).join(' ')}</span></li>`)}</ul>` : html`<span class="hint">Sin destinatarios</span>`}</div>`)}
    <div class="pz-arr"><span>alguien confirma</span></div><div class="pz-node end"><b>✅ Recibido</b>Se detiene el escalamiento</div>
  </div></div>`)}</div>`;
}

function recipientOptions(cfg) {
  return html`<option value="">+ Agregar destinatario…</option>
    <optgroup label="Por cargo en la app">${['prevencionista', 'admin_org', 'gerencia'].map((r) => html`<option value="role:${r}">${ROLE_PLURAL[r]}</option>`)}
      <option value="role:supervisor:site">Supervisores de la obra</option><option value="role:supervisor">Todos los supervisores</option></optgroup>
    <optgroup label="Personas de la app">${cfg.users.map((u) => html`<option value="user:${u.id}">${u.full_name}</option>`)}</optgroup>
    ${cfg.draft.contacts.length ? html`<optgroup label="Contactos externos">${cfg.draft.contacts.map((c) => html`<option value="contact:${c.id}">${c.name || 'Contacto sin nombre'}${c.role_label ? ` (${c.role_label})` : ''}</option>`)}</optgroup>` : ''}`;
}

function rulesEditor(cfg) {
  const chk = (name, value, on, label) => html`<label><input type="checkbox" data-f="${name}" value="${value}" ${on ? 'checked' : ''}> ${label}</label>`;
  return html`${cfg.draft.rules.map((r, ri) => html`<div class="pz-rule" data-ri="${ri}">
    <div class="pz-rule-h"><input type="text" data-f="name" value="${r.name}" maxlength="80" aria-label="Nombre de la regla">
      <label class="chk"><input type="checkbox" data-f="active" ${r.active !== false ? 'checked' : ''}> Activa</label>
      <button class="btn small danger" type="button" data-act="del-rule">Quitar regla</button></div>
    <div class="pz-conds">
      <fieldset><legend>Tipos (ninguno = todos)</legend>${ALERT_TYPES.map((t) => chk('types', t.key, r.types.includes(t.key), `${t.icon} ${t.short ?? t.label}`))}</fieldset>
      <fieldset><legend>Gravedad (ninguna = todas)</legend>${SEVERITIES.map((s) => chk('severities', s.key, r.severities.includes(s.key), s.label))}</fieldset>
      <fieldset><legend>Obras (ninguna = todas)</legend>${cfg.sites.filter((s) => s.active).map((s) => chk('sites', s.id, r.sites.includes(s.id), s.name))}</fieldset>
    </div>
    ${r.levels.map((lv, li) => html`<div class="pz-level l${li + 1}" data-li="${li}">
      <div class="pz-level-h">Nivel ${li + 1}: ${li === 0 ? 'al instante' : html`si nadie confirma en <input type="number" min="1" max="240" data-f="after_min" value="${lv.after_min}" aria-label="Minutos"> min`}
        ${li > 0 && li === r.levels.length - 1 ? html`<button class="btn small" type="button" data-act="del-level">Quitar nivel</button>` : ''}</div>
      ${lv.recipients.map((x, xi) => html`<div class="pz-rcp" data-xi="${xi}"><span class="n">${recipientName(x, cfg)}</span>
        ${(x.kind === 'contact' ? ['email', 'whatsapp'] : ['push', 'email', 'whatsapp']).map((c) => html`<label><input type="checkbox" data-f="ch" value="${c}" ${x.channels.includes(c) ? 'checked' : ''}> ${CH_ICON[c]} ${CH_LABEL[c]}</label>`)}
        <button class="btn small" type="button" data-act="del-rcp" aria-label="Quitar">✕</button></div>`)}
      <div class="pz-add"><select data-act="add-rcp" aria-label="Agregar destinatario">${recipientOptions(cfg)}</select></div>
    </div>`)}
    ${r.levels.length < 3 ? html`<button class="btn small" type="button" data-act="add-level">+ Agregar nivel ${r.levels.length + 1} (escalamiento)</button>` : ''}
  </div>`)}
  <button class="btn" type="button" data-act="add-rule">+ Agregar regla</button>`;
}

function contactsEditor(cfg) {
  return html`<div class="pz-contacts">${cfg.draft.contacts.map((c, ci) => html`<div class="pz-contact" data-ci="${ci}">
    <input data-c="name" value="${c.name}" maxlength="120" placeholder="Nombre" aria-label="Nombre">
    <input data-c="role_label" value="${c.role_label ?? ''}" maxlength="120" placeholder="Cargo (ej.: Gerente, Mutual)" aria-label="Cargo">
    <input data-c="phone" value="${c.phone ?? ''}" maxlength="30" inputmode="tel" placeholder="Teléfono" aria-label="Teléfono">
    <input data-c="email" value="${c.email ?? ''}" maxlength="200" type="email" placeholder="Correo" aria-label="Correo">
    <button class="btn small" type="button" data-act="del-contact" aria-label="Quitar contacto">✕</button>
    <div class="f"><label><input type="checkbox" data-c="call" ${c.call !== false ? 'checked' : ''}> Botón "Llamar" en la app</label><label><input type="checkbox" data-c="public" ${c.public ? 'checked' : ''}> Mostrar en el afiche y la página del QR</label></div>
  </div>`)}</div>
  ${cfg.draft.contacts.length ? '' : html`<p class="hint">Agrega a quienes no usan la app: gerente, jefe de obra, dueño, organismo administrador (mutual), brigada…</p>`}
  <button class="btn small" type="button" data-act="add-contact" style="margin-top:8px">+ Agregar contacto</button>`;
}

async function rulesTab(body) {
  const data = await api.get('/api/alerts/config');
  const cfg = { ...data, draft: structuredClone({ rules: data.rules, contacts: data.contacts }), dirty: false };
  const paint = () => {
    if (!body.isConnected) return;
    mount(body, html`
      <div class="pz-chan">
        <span class="pill ${cfg.channels.push ? 'ok' : 'warn'}">📱 Push ${cfg.channels.push ? 'disponible' : 'no disponible'}</span>
        <span class="pill ${cfg.channels.email ? 'ok' : 'warn'}">✉️ Correo ${cfg.channels.email ? 'desde notificaciones@prevenzo.cl' : 'no configurado'}</span>
        <span class="pill ${cfg.channels.whatsapp ? 'ok' : 'mute'}">💬 WhatsApp ${cfg.channels.whatsapp ? 'automático (API de la empresa)' : 'desde el teléfono de quien avisa (wa.me)'}</span>
      </div>
      <section class="panel" style="margin-bottom:16px"><h2>Flujograma de comunicación</h2><div id="al-flow">${flowHtml(cfg)}</div>
        <p class="hint" style="margin-top:12px">Para recibir la alerta con sonido aunque el teléfono esté bloqueado, cada persona debe activar las notificaciones de Prevenzo en su teléfono. Quien reporta no se avisa a sí mismo.</p></section>
      <section class="panel" style="margin-bottom:16px"><h2>Reglas de aviso</h2><div id="al-rules">${rulesEditor(cfg)}</div></section>
      <section class="panel" style="margin-bottom:16px"><h2>Contactos externos</h2><div id="al-contacts">${contactsEditor(cfg)}</div></section>
      <div class="formbtns" style="display:flex;gap:8px;flex-wrap:wrap;position:sticky;bottom:0;background:var(--bg);padding:10px 0">
        <button class="btn primary" type="button" data-act="save">Guardar cambios</button>
        <button class="btn" type="button" data-act="defaults">Restaurar reglas de fábrica</button>
        <span class="hint" id="al-dirty" style="align-self:center">${cfg.dirty ? 'Hay cambios sin guardar.' : ''}</span>
      </div>`);
  };
  const changed = (full = false) => {
    cfg.dirty = true;
    if (full) { paint(); return; }
    const f = $('#al-flow', body); if (f) mount(f, flowHtml(cfg));
    const d = $('#al-dirty', body); if (d) d.textContent = 'Hay cambios sin guardar.';
  };
  const where = (t) => {
    const r = t.closest('[data-ri]'); const l = t.closest('[data-li]'); const x = t.closest('[data-xi]'); const c = t.closest('[data-ci]');
    const rule = r ? cfg.draft.rules[Number(r.dataset.ri)] : null;
    const level = rule && l ? rule.levels[Number(l.dataset.li)] : null;
    return { rule, level, rcp: level && x ? level.recipients[Number(x.dataset.xi)] : null, xi: x ? Number(x.dataset.xi) : -1, ci: c ? Number(c.dataset.ci) : -1, ri: r ? Number(r.dataset.ri) : -1, li: l ? Number(l.dataset.li) : -1 };
  };
  paint();
  body.addEventListener('input', (e) => {
    const t = e.target; const w = where(t);
    if (t.dataset.f === 'name' && w.rule) { w.rule.name = t.value; changed(); }
    if (t.dataset.f === 'after_min' && w.level) { w.level.after_min = Number(t.value); changed(); }
    if (t.dataset.c && w.ci >= 0 && t.type !== 'checkbox') { cfg.draft.contacts[w.ci][t.dataset.c] = t.value; changed(); }
  });
  body.addEventListener('change', (e) => {
    const t = e.target; const w = where(t);
    if (t.dataset.f === 'active' && w.rule) { w.rule.active = t.checked; changed(); return; }
    if (['types', 'severities', 'sites'].includes(t.dataset.f) && w.rule) {
      const set = new Set(w.rule[t.dataset.f]); if (t.checked) set.add(t.value); else set.delete(t.value); w.rule[t.dataset.f] = [...set]; changed(); return;
    }
    if (t.dataset.f === 'ch' && w.rcp) { const set = new Set(w.rcp.channels); if (t.checked) set.add(t.value); else set.delete(t.value); w.rcp.channels = ['push', 'email', 'whatsapp'].filter((c) => set.has(c)); changed(); return; }
    if (t.dataset.c && t.type === 'checkbox' && w.ci >= 0) { cfg.draft.contacts[w.ci][t.dataset.c] = t.checked; changed(); return; }
    if (t.dataset.act === 'add-rcp' && w.level && t.value) {
      const [kind, ref, extra] = t.value.split(':');
      const rcp = kind === 'role' ? { kind, role: ref, site_only: extra === 'site', channels: ['push', 'email', 'whatsapp'] }
        : kind === 'user' ? { kind, user_id: ref, channels: ['push', 'email', 'whatsapp'] } : { kind, contact_id: ref, channels: ['email', 'whatsapp'] };
      const key = (x) => `${x.kind}:${x.role ?? x.user_id ?? x.contact_id}:${x.site_only ? 1 : 0}`;
      if (!w.level.recipients.some((x) => key(x) === key(rcp))) w.level.recipients.push(rcp);
      changed(true);
    }
  });
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const w = where(b);
    const act = b.dataset.act;
    if (act === 'del-rcp') { w.level.recipients.splice(w.xi, 1); changed(true); }
    if (act === 'add-level') { const last = w.rule.levels[w.rule.levels.length - 1]; w.rule.levels.push({ after_min: (w.rule.levels.length === 1 ? 0 : last.after_min) + 5, recipients: [] }); changed(true); }
    if (act === 'del-level') { w.rule.levels.splice(w.li, 1); changed(true); }
    if (act === 'add-rule') { cfg.draft.rules.push({ id: `regla-${newId().slice(0, 8)}`, name: 'Nueva regla', active: true, types: [], severities: [], sites: [], levels: [{ after_min: 0, recipients: [] }] }); changed(true); }
    if (act === 'del-rule' && await ask(`Se quitará la regla "${w.rule.name}".`, { title: '¿Quitar la regla?', confirmLabel: 'Quitar', danger: true })) { cfg.draft.rules.splice(w.ri, 1); changed(true); }
    if (act === 'add-contact') { cfg.draft.contacts.push({ id: newId(), name: '', role_label: '', phone: '', email: '', call: true, public: false }); changed(true); [...body.querySelectorAll('.pz-contact')].pop()?.querySelector('input')?.focus(); }
    if (act === 'del-contact') {
      const c = cfg.draft.contacts[w.ci];
      cfg.draft.contacts.splice(w.ci, 1);
      for (const r of cfg.draft.rules) for (const lv of r.levels) lv.recipients = lv.recipients.filter((x) => !(x.kind === 'contact' && x.contact_id === c.id));
      changed(true);
    }
    if (act === 'defaults' && await ask('Las reglas vuelven a las de fábrica: todo aviso a prevención y administración al instante y a gerencia a los 5 minutos; grave o fatal también a gerencia al instante. Los contactos se mantienen.', { title: '¿Restaurar reglas?', confirmLabel: 'Restaurar' })) { cfg.draft.rules = DEFAULT_RULES(); changed(true); }
    if (act === 'save') {
      await busy(b, async () => {
        try {
          const r = await api.put('/api/alerts/config', cfg.draft);
          cfg.draft = structuredClone({ rules: r.rules, contacts: r.contacts });
          cfg.dirty = false;
          paint();
          toast('Reglas de aviso guardadas.');
        } catch (err) { showError(err); }
      });
    }
  });
}

// ───────────── Botón de emergencia en el celular (sin sesión) ─────────────
const uaLabel = (ua = navigator.userAgent) => {
  const os = /Android/i.test(ua) ? 'Android' : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Celular';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
};
const when = (iso) => (iso ? `${new Date(iso).toLocaleDateString('es-CL')} ${hhmm(iso)}` : '—');

async function deviceTab(body) {
  let data = await api.get('/api/alerts/devices');
  const sites = state.sites.filter((s) => s.active);
  const paint = () => {
    if (!body.isConnected) return;
    const local = deviceInfo();
    const mine = local && local.user_id === state.me.id;
    const here = local
      ? html`<div class="pz-state ${mine ? 'ok' : 'off'}" style="margin:0 0 12px"><span class="i">${mine ? '✅' : '📱'}</span><span>${mine
        ? html`Activo en este celular${local.label ? ` (${local.label})` : ''}. Aunque cierres sesión, la pantalla de ingreso muestra el botón <b>🚨 EMERGENCIA</b> y la alerta se envía a tu nombre.`
        : html`Este celular tiene el botón activo a nombre de <b>${local.user_name}</b>.`}</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${mine ? '' : html`<button class="btn primary" type="button" data-act="enroll">Usar mi nombre en este celular</button>`}
          <button class="btn danger" type="button" data-act="off-here">Quitar el botón de este celular</button></div>`
      : html`<form id="dv-f" class="form" style="max-width:520px">
          <label>Nombre de este celular<input id="dv-l" maxlength="60" value="${uaLabel()}" placeholder="Ej.: Celular de bodega"></label>
          <label>Obra por defecto (opcional)<select id="dv-s"><option value="">Sin obra por defecto (la elijo al avisar)</option>${sites.map((s) => html`<option value="${s.id}" ${s.id === state.siteFilter ? 'selected' : ''}>${s.name}</option>`)}</select></label>
          <button class="btn primary" type="submit" style="background:#d0212b;border-color:#d0212b">🚨 Activar el botón de emergencia en este celular aunque cierre sesión</button></form>`;
    mount(body, html`<section class="panel" style="margin-bottom:16px"><h2>Botón de emergencia en este celular</h2>
        <p class="hint" style="margin-top:0">Con el botón activo, quien tenga este celular puede avisar una emergencia <b>sin iniciar sesión</b> y la alerta llega a tu nombre por el flujo de aviso normal. No permite ver ni cambiar nada más. Úsalo en tu celular personal o en el celular de la obra. Funciona sin señal: la alerta se guarda y se envía sola.</p>
        ${eligible() ? here : html`<p class="hint">Tu cuenta no reporta emergencias.</p>`}</section>
      <section class="panel"><h2>Dispositivos con botón activo <b>${data.devices.length}</b></h2>
        ${data.devices.length ? html`<table class="pz-devlist"><thead><tr><th>Celular</th>${data.can_manage ? html`<th>Persona</th>` : ''}<th>Obra por defecto</th><th>Activado</th><th>Último uso</th><th></th></tr></thead><tbody>
          ${data.devices.map((d) => html`<tr data-dev="${d.id}"><td><b>${d.label || 'Celular'}</b>${local?.id === d.id ? html` <span class="pill ok">este celular</span>` : ''}${d.user_agent && uaLabel(d.user_agent) !== d.label ? html`<br><span class="hint">${uaLabel(d.user_agent)}</span>` : ''}</td>
            ${data.can_manage ? html`<td>${d.user_name}${d.mine ? ' (tú)' : ''}</td>` : ''}<td>${d.site_name ?? '—'}</td><td>${when(d.created_at)}</td><td>${when(d.last_used_at)}</td>
            <td><button class="btn small danger" type="button" data-act="revoke">Desactivar</button></td></tr>`)}</tbody></table>`
          : html`<p class="empty">No hay celulares con el botón activo.</p>`}
        <p class="hint" style="margin-bottom:0">Si un celular se pierde o cambia de dueño, desactívalo aquí. Los celulares de una persona desactivada (o de una empresa inactiva) se desactivan solos.</p></section>`);
  };
  const reload = async () => { data = await api.get('/api/alerts/devices'); paint(); };
  const enroll = async (btn, label, siteId) => {
    await busy(btn, async () => {
      try {
        const old = deviceInfo();
        if (old) { try { await fetch('/api/public/alert-device/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq', Authorization: `Device ${old.token}` }, body: '{}' }); } catch { /* sin señal */ } }
        const r = await api.post('/api/alerts/devices', { label: label || undefined, site_id: siteId || undefined });
        saveDevice({ token: r.token, id: r.id, user_id: state.me.id, user_name: r.user_name, org_name: r.org_name, label: r.label, site_id: r.site_id, created_at: new Date().toISOString() });
        await refreshDeviceMeta(); // obras y trabajadores quedan guardados para usarlos sin señal
        toast('Listo: el botón 🚨 EMERGENCIA queda en este celular aunque cierres sesión.');
        await reload();
      } catch (err) { showError(err); }
    });
  };
  paint();
  body.addEventListener('submit', (e) => { if (e.target.id !== 'dv-f') return; e.preventDefault(); enroll($('button[type=submit]', e.target), $('#dv-l', body).value.trim(), $('#dv-s', body).value); });
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    if (b.dataset.act === 'enroll') { enroll(b, uaLabel(), ''); return; }
    if (b.dataset.act === 'off-here') {
      const local = deviceInfo();
      if (!(await ask('El botón 🚨 EMERGENCIA dejará de aparecer en este celular cuando no haya sesión iniciada.', { title: '¿Quitar el botón de este celular?', confirmLabel: 'Quitar', danger: true }))) return;
      await busy(b, async () => {
        try {
          if (data.devices.some((d) => d.id === local.id)) await api.post(`/api/alerts/devices/${local.id}/revoke`, {});
          else await fetch('/api/public/alert-device/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq', Authorization: `Device ${local.token}` }, body: '{}' }).catch(() => {});
        } catch (err) { showError(err); return; }
        clearDevice();
        toast('Botón quitado de este celular.');
        await reload();
      });
      return;
    }
    if (b.dataset.act === 'revoke') {
      const id = b.closest('[data-dev]').dataset.dev;
      const d = data.devices.find((x) => x.id === id);
      if (!(await ask(`"${d.label || 'Celular'}"${data.can_manage && !d.mine ? ` de ${d.user_name}` : ''} ya no podrá avisar emergencias sin sesión.`, { title: '¿Desactivar el botón en ese celular?', confirmLabel: 'Desactivar', danger: true }))) return;
      await busy(b, async () => {
        try {
          await api.post(`/api/alerts/devices/${id}/revoke`, {});
          if (deviceInfo()?.id === id) clearDevice();
          toast('Celular desactivado.');
          await reload();
        } catch (err) { showError(err); }
      });
    }
  });
}

// ───────────── Códigos QR por obra ─────────────
async function qrTab(body) {
  const cfg = await api.get('/api/alerts/config');
  const sites = cfg.sites.filter((s) => s.active);
  const paint = () => mount(body, html`<p class="hint" style="margin-top:0">Imprime el afiche y pégalo en el acceso, el comedor y las zonas de trabajo. Cualquier persona (trabajador, subcontratista o visita) puede escanearlo y avisar sin tener cuenta. Si cambias el código, los afiches anteriores dejan de funcionar.</p>
    <div class="pz-qrs">${sites.map((s) => html`<div class="pz-qrcard" data-site="${s.id}"><b>${s.name}</b>
      ${s.url ? html`<div class="q">${raw(qrSvg(s.url))}</div><div class="u">${s.url}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap"><a class="btn small primary" href="/api/alerts/sites/${s.id}/poster" target="_blank" rel="noopener">🖨️ Afiche para imprimir</a>
        <button class="btn small" type="button" data-act="copy">Copiar enlace</button><button class="btn small danger" type="button" data-act="regen">Cambiar código</button></div>`
        : html`<p class="hint">Aún no tiene código QR.</p><button class="btn small primary" type="button" data-act="regen">Crear código QR</button>`}
    </div>`)}</div>${sites.length ? '' : html`<p class="empty">No hay obras activas.</p>`}`);
  paint();
  body.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const site = sites.find((s) => s.id === b.closest('[data-site]').dataset.site);
    if (b.dataset.act === 'copy') { try { await navigator.clipboard.writeText(site.url); toast('Enlace copiado.'); } catch { toast(site.url); } return; }
    if (site.url && !(await ask(`Los afiches impresos de "${site.name}" dejarán de funcionar y tendrás que imprimir el nuevo.`, { title: '¿Cambiar el código QR?', confirmLabel: 'Cambiar código', danger: true }))) return;
    await busy(b, async () => {
      try { const r = await api.post(`/api/alerts/sites/${site.id}/token`, {}); site.url = r.url; paint(); toast('Código QR listo. Imprime el afiche.'); } catch (err) { showError(err); }
    });
  });
}
