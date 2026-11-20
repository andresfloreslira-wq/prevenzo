// Módulo "contrato" (contratos eléctricos en vía pública): plazos en horas, cierre de zona, equipos y pre-uso,
// requisitos por cargo y credencial con QR, turnos y fatiga, e informe mensual.
import { $, $$, html, mount, raw, fmtDate, fmtDateTime } from '../util.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, startGps, toast } from '../ui.js';
import { imageToJpeg, photosFromInput } from '../img.js';
import { qrSvg } from '../qr.js';
import { pageHead, photoField, siteOptions, userOptions } from './shared.js';

let meta = null; // resumen del módulo: tipos, checklists y ajustes
async function loadMeta(force = false) {
  if (!meta || force) meta = await api.get('/api/contrato/resumen');
  return meta;
}
const head = (tab, title, sub, actions = '') => html`${pageHead(title, sub, html`${actions}${can('config.write') ? html`<button class="btn small" type="button" id="ct-settings">⚙️ Ajustes del contrato</button>` : ''}`)}`;
const isNight = (d = new Date()) => d.getHours() >= 20 || d.getHours() < 7;
const localInput = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const leftText = (m) => {
  if (m === null || m === undefined) return '—';
  const a = Math.abs(m);
  const t = a >= 1440 ? `${Math.floor(a / 1440)} d ${Math.floor((a % 1440) / 60)} h` : a >= 60 ? `${Math.floor(a / 60)} h ${a % 60} min` : `${a} min`;
  return m < 0 ? `vencido hace ${t}` : `quedan ${t}`;
};
const leftClass = (e) => (!e.step ? 'ok' : e.overdue ? 'crit' : (e.pct_used ?? 0) >= 80 ? 'warn' : 'info');
const segAnswers = (prefix, items, allowNa = true) => html`${items.map((it) => html`<div class="ct-q"><span>${it.text}</span>
  <div class="seg">${[['si', 'Sí'], ['no', 'No'], ...(allowNa ? [['na', 'N/A']] : [])].map(([v, l]) => html`<label class="${v === 'no' ? 'no' : ''}"><input type="radio" name="${prefix}-${it.id}" value="${v}" ${v === 'si' ? '' : ''}>${l}</label>`)}</div></div>`)}`;
function readAnswers(root, prefix, items) {
  return items.map((it) => {
    const r = root.querySelector(`input[name="${prefix}-${it.id}"]:checked`);
    if (!r) throw new Error(`Responde: ${it.text}`);
    return { id: it.id, result: r.value };
  });
}
const gallery = (media) => (media?.length ? html`<div class="gallery evidence">${media.map((m) => html`<figure><a href="${m.url}" target="_blank" rel="noopener"><img src="${m.url}" alt="Foto" loading="lazy"><span>${STEP_LABEL[m.step] ?? 'Foto'}</span></a>
  <figcaption>${fmtDateTime(m.taken_at)}${m.taken_by_name ? ` · ${m.taken_by_name}` : ''}${m.lat !== null && m.lat !== undefined ? html`<br><a href="https://www.google.com/maps?q=${m.lat},${m.lon}" target="_blank" rel="noopener">📍 GPS</a>` : ''}</figcaption></figure>`)}</div>` : html`<p class="hint">Sin fotos.</p>`);
const STEP_LABEL = { aviso: 'Aviso', control: 'Zona segura', reparacion: 'Reparación', zona: 'Cierre de zona', preuso: 'Pre-uso' };
let ticker = null;

export async function render(el, tab = 'contrato') {
  clearInterval(ticker);
  try { await loadMeta(true); } catch (err) { mount(el, html`<p class="empty">${err.message}</p>`); return; }
  const views = { contrato: renderEvents, checklist: renderChecklist, zonas: renderChecklist, equipos: renderChecklist, requisitos: renderRequirements, turnos: renderShifts, mensual: renderMonthly };
  await (views[tab] ?? renderEvents)(el);
  settingsButton(el, () => render(el, tab));
}
// Botón de ajustes (se reasigna en cada dibujo: nunca queda duplicado).
function settingsButton(el, rerender) {
  const b = $('#ct-settings', el);
  if (b) b.onclick = () => openSettings(rerender);
}

// ───────────── Ajustes ─────────────
function openSettings(onDone) {
  const s = meta.settings;
  const d = openDrawer(html`${closeButton}<h3>Ajustes del contrato</h3>
    <form class="form" id="st-f">
      <label>Nombre del contrato<input id="st-name" maxlength="160" value="${s.name}" placeholder="Ej.: Mantención alumbrado público Las Condes ID 2345-38-LR26"></label>
      <label>Inicio del servicio<input id="st-start" type="date" value="${s.start_on}"><span class="hint">Desde esta fecha corren los 3 meses para acreditar los cursos obligatorios.</span></label>
      <label>Mutual de seguridad<input id="st-mutual" maxlength="80" value="${s.mutual}" placeholder="ACHS, Mutual de Seguridad CChC, IST…"></label>
      <label>Jornada semanal (horas)<input id="st-week" type="number" min="20" max="60" value="${s.week_hours}"></label>
      <button class="btn primary" type="submit">Guardar</button>
    </form>`);
  $('#st-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/contrato/ajustes', { name: $('#st-name', d).value, start_on: $('#st-start', d).value, mutual: $('#st-mutual', d).value, week_hours: Number($('#st-week', d).value) });
      await loadMeta(true); closeDrawer(); toast('Ajustes guardados.'); onDone();
    } catch (err) { showError(err); }
  });
}

// ───────────── 1. Plazos y emergencias ─────────────
let evFilter = 'abiertos';
async function renderEvents(el) {
  const c = meta.counts;
  mount(el, html`${head('contrato', 'Plazos y emergencias', `${meta.settings.name ? `${meta.settings.name} · ` : ''}Cada aviso con su reloj: controlar el riesgo y reparar dentro del plazo del contrato, con foto y GPS`,
    can('findings.create') ? html`<button class="btn primary" id="ev-new" type="button">＋ Nuevo aviso</button>` : '')}
    <div class="grid g3" style="margin-bottom:12px">
      <div class="panel kpi"><span class="v" id="k-open">${c.open}</span><span class="l">Abiertos</span></div>
      <div class="panel kpi"><span class="v" style="color:var(--warn)" id="k-soon">${c.soon}</span><span class="l">Vencen en menos de 1 hora</span></div>
      <div class="panel kpi"><span class="v" style="color:var(--crit)" id="k-over">${c.overdue}</span><span class="l">Plazos vencidos</span></div>
    </div>
    <div class="filters"><select id="ev-f" aria-label="Estado">${[['abiertos', 'Abiertos'], ['', 'Todos'], ['reparado', 'Reparados'], ['anulado', 'Anulados']].map(([k, l]) => html`<option value="${k}" ${evFilter === k ? 'selected' : ''}>${l}</option>`)}</select>
      <span class="hint">Avisos automáticos al 50 %, 80 % y al vencer cada plazo (app, correo y celular).</span></div>
    <div id="ev-list"><p class="empty">Cargando…</p></div>`);
  const reload = () => loadEvents().catch(showError);
  $('#ev-f').addEventListener('change', (e) => { evFilter = e.target.value; reload(); });
  $('#ev-new')?.addEventListener('click', () => openNewEvent(reload));
  el.onclick = (e) => { const r = e.target.closest('[data-ev]'); if (r) openEvent(r.dataset.ev, reload); };
  await loadEvents();
  ticker = setInterval(() => { if (!document.body.contains($('#ev-list'))) { clearInterval(ticker); return; } reload(); }, 30000);
  const focus = new URLSearchParams(location.hash.split('?')[1] ?? '').get('e');
  if (focus) openEvent(focus, reload);
}
async function loadEvents() {
  const q = new URLSearchParams();
  if (evFilter) q.set('status', evFilter);
  if (state.siteFilter) q.set('site', state.siteFilter);
  const { events } = await api.get(`/api/contrato/eventos?${q}`);
  const box = $('#ev-list');
  if (!box) return;
  if (evFilter === 'abiertos') {
    $('#k-open').textContent = events.length;
    $('#k-soon').textContent = events.filter((e) => !e.overdue && e.minutes_left !== null && e.minutes_left <= 60).length;
    $('#k-over').textContent = events.filter((e) => e.overdue).length;
  }
  mount(box, html`<div class="tw"><table><thead><tr><th>N°</th><th>Aviso</th><th>Paso pendiente</th><th>Plazo</th><th>Responsable</th><th>Estado</th></tr></thead><tbody>
    ${events.map((e) => html`<tr tabindex="0" data-open data-ev="${e.id}">
      <td class="mono">${e.code}</td>
      <td>${e.kind_label}<div class="hint">${e.place ?? ''}${e.site_name ? ` · ${e.site_name}` : ''} · aviso ${fmtDateTime(e.notified_at)}</div></td>
      <td>${e.step === 'control' ? e.control_label : e.step === 'repair' ? (e.repair_due_at ? e.repair_label : '—') : '—'}</td>
      <td>${e.due_at ? html`<span class="pill ${leftClass(e)}">${leftText(e.minutes_left)}</span><div class="hint mono">${fmtDateTime(e.due_at)}</div>` : html`<span class="pill ${e.control_late || e.repair_late ? 'warn' : 'ok'}">${e.control_late || e.repair_late ? 'Cerrado con atraso' : 'En plazo'}</span>`}</td>
      <td>${e.assignee_name ?? '—'}</td>
      <td><span class="pill ${e.status === 'reparado' ? 'ok' : e.status === 'anulado' ? 'mute' : e.status === 'controlado' ? 'info' : 'warn'}">${e.status_label}</span></td></tr>`)}
    ${events.length ? '' : html`<tr><td colspan="6" class="empty">${evFilter === 'abiertos' ? 'No hay avisos abiertos. ✔' : 'No hay registros.'}</td></tr>`}
  </tbody></table></div>`);
}

function openNewEvent(onDone) {
  const kinds = meta.kinds;
  const hrs = (k) => [k.control ? `controlar en ${k.control} h` : '', k.repair ? `reparar en ${k.repair} h` : ''].filter(Boolean).join(' · ');
  const d = openDrawer(html`${closeButton}<h3>Nuevo aviso</h3>
    <form class="form" id="ne-f">
      <label>Tipo de evento<select id="ne-kind" required>${kinds.map((k) => html`<option value="${k.key}">${k.label}${hrs(k) ? ` (${hrs(k)})` : ''}</option>`)}</select></label>
      <div id="ne-custom" hidden class="grid g2"><label>Horas para controlar el riesgo<input id="ne-ch" type="number" min="1" max="240"></label><label>Horas para reparar<input id="ne-rh" type="number" min="1" max="720"></label></div>
      <label>Dirección o ubicación<input id="ne-place" required maxlength="200" placeholder="Calle y número, esquina o N° de poste"></label>
      <label>Sector u obra (opcional)<select id="ne-site"><option value="">Sin sector</option>${siteOptions(state.siteFilter)}</select></label>
      <label>Hora en que llegó el aviso<input id="ne-at" type="datetime-local" value="${localInput()}"><span class="hint">El plazo corre desde el aviso, no desde que se registra.</span></label>
      <label>Responsable (brigada o supervisor)<select id="ne-user"><option value="">Sin asignar</option>${userOptions()}</select></label>
      <label>Observación<textarea id="ne-note" maxlength="1000"></textarea></label>
      ${photoField('ne-photos', 'Fotos del aviso (opcional)')}
      <p class="hint gps-line" data-gps></p>
      <button class="btn primary" type="submit">Registrar aviso</button>
    </form>`);
  const gps = startGps(d); gps.paint();
  const kindSel = $('#ne-kind', d);
  kindSel.addEventListener('change', () => { $('#ne-custom', d).hidden = kindSel.value !== 'otro'; });
  $('#ne-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.submitter;
    await busy(btn, async () => {
      try {
        const photos = await photosFromInput($('#ne-photos', d).files, 4, gps.pos);
        const r = await api.post('/api/contrato/eventos', {
          kind: kindSel.value, place: $('#ne-place', d).value, site_id: $('#ne-site', d).value || null, notified_at: new Date($('#ne-at', d).value).toISOString(),
          assignee_id: $('#ne-user', d).value || null, note: $('#ne-note', d).value, control_hours: $('#ne-ch', d).value || null, repair_hours: $('#ne-rh', d).value || null, photos, ...gps.fields(),
        });
        closeDrawer(); toast(`Aviso ${r.code} registrado. El reloj ya corre.`); onDone();
      } catch (err) { showError(err); }
    });
  });
}

async function openEvent(id, onDone) {
  let e;
  try { e = await api.get(`/api/contrato/eventos/${id}`); } catch (err) { showError(err); return; }
  const zoneItems = meta.zone_items;
  const night = isNight();
  const d = openDrawer(html`${closeButton}
    <span class="pill ${leftClass(e)}">${e.step ? leftText(e.minutes_left) : e.status_label}</span>
    <h3>${e.code} · ${e.kind_label}</h3><div class="hint">${e.place ?? ''}${e.site_name ? ` · ${e.site_name}` : ''}</div>
    <dl class="kv">
      <dt>Aviso</dt><dd>${fmtDateTime(e.notified_at)} · registró ${e.reported_by_name}</dd>
      ${e.control_due_at ? html`<dt>${e.control_label}</dt><dd>Plazo ${fmtDateTime(e.control_due_at)}${e.controlled_at ? html` · <b>hecho ${fmtDateTime(e.controlled_at)}</b> por ${e.controlled_by_name}${e.control_late ? html` <span class="pill crit">con atraso</span>` : html` <span class="pill ok">en plazo</span>`}` : ''}</dd>` : ''}
      ${e.repair_due_at ? html`<dt>${e.repair_label}</dt><dd>Plazo ${fmtDateTime(e.repair_due_at)}${e.repaired_at ? html` · <b>hecho ${fmtDateTime(e.repaired_at)}</b> por ${e.repaired_by_name}${e.repair_late ? html` <span class="pill crit">con atraso</span>` : html` <span class="pill ok">en plazo</span>`}` : ''}</dd>` : ''}
      <dt>Responsable</dt><dd>${e.assignee_name ?? 'Sin asignar'}</dd>
      ${e.lat !== null && e.lat !== undefined ? html`<dt>Ubicación</dt><dd><a href="https://www.google.com/maps?q=${e.lat},${e.lon}" target="_blank" rel="noopener">📍 Ver en el mapa</a></dd>` : ''}
      ${e.note ? html`<dt>Observación</dt><dd>${e.note}</dd>` : ''}
      ${e.control_note ? html`<dt>Acción de control</dt><dd>${e.control_note}</dd>` : ''}
      ${e.repair_note ? html`<dt>Reparación</dt><dd>${e.repair_note}</dd>` : ''}
      ${e.cancel_note ? html`<dt>Anulado</dt><dd>${e.cancel_note}</dd>` : ''}
    </dl>
    ${e.zone ? html`<details><summary class="linkbtn">Cierre de zona ${e.zone.ok ? '✔ conforme' : '⚠ con observaciones'}</summary>${zoneAnswers(e.zone)}</details>` : ''}
    ${gallery(e.media)}
    ${e.step === 'control' && can('findings.create') ? html`<form class="form" id="ctl-f">
      <h4>${e.control_label}</h4>
      <label class="chk"><input type="checkbox" id="ctl-night" ${night ? 'checked' : ''}> Trabajo de noche</label>
      <div id="ctl-zone">${segAnswers('cz', zoneItems.filter((i) => night || !i.night))}</div>
      <label>Acción realizada (obligatoria)<textarea id="ctl-note" required maxlength="1000" placeholder="Ej.: se cortó la energía en el empalme y se cercó con barreras"></textarea></label>
      ${e.overdue ? html`<label>Motivo del atraso (obligatorio)<input id="ctl-late" required maxlength="500"></label>` : ''}
      ${photoField('ctl-photos', 'Fotos de la zona segura (obligatoria)')}
      <p class="hint gps-line" data-gps></p>
      <button class="btn primary" type="submit">Registrar zona segura</button></form>` : ''}
    ${e.step === 'repair' && e.repair_due_at && can('findings.create') ? html`<form class="form" id="rep-f">
      <h4>${e.repair_label}</h4>
      <label>Trabajo realizado (obligatorio)<textarea id="rep-note" required maxlength="1000"></textarea></label>
      ${e.overdue ? html`<label>Motivo del atraso (obligatorio)<input id="rep-late" required maxlength="500"></label>` : ''}
      ${photoField('rep-photos', 'Fotos del trabajo terminado (obligatoria)')}
      <button class="btn primary" type="submit">Cerrar como reparado</button></form>` : ''}
    ${e.step && can('findings.verify') ? html`<details style="margin-top:14px"><summary class="linkbtn">Reasignar o anular</summary>
      <form class="form" id="re-f"><label>Responsable<select id="re-user"><option value="">Sin asignar</option>${userOptions(e.assignee_id ?? '')}</select></label><button class="btn" type="submit">Guardar responsable</button></form>
      <form class="form" id="an-f"><label>Motivo para anular (aviso duplicado, no corresponde…)<input id="an-note" required maxlength="500"></label><button class="btn danger" type="submit">Anular aviso</button></form></details>` : ''}`);
  const gps = startGps(d); gps.paint();
  $('#ctl-night', d)?.addEventListener('change', (ev) => mount($('#ctl-zone', d), segAnswers('cz', zoneItems.filter((i) => ev.target.checked || !i.night))));
  $('#ctl-f', d)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await busy(ev.submitter, async () => {
      try {
        const nightOn = $('#ctl-night', d).checked;
        const items = zoneItems.filter((i) => nightOn || !i.night);
        const answers = readAnswers(d, 'cz', items);
        const photos = await photosFromInput($('#ctl-photos', d).files, 4, gps.pos);
        if (!photos.length) throw new Error('Agrega al menos una foto de la zona segura.');
        const note = $('#ctl-note', d).value;
        const r = await api.post(`/api/contrato/eventos/${e.id}/control`, { note, photos, late_reason: $('#ctl-late', d)?.value, zone: { night: nightOn, answers, note: answers.some((a) => a.result === 'no') ? note : '' }, ...gps.fields() });
        closeDrawer(); toast(r.zone_ok ? 'Zona segura registrada.' : 'Registrado. Los puntos que no cumplen quedaron como hallazgos.'); onDone();
      } catch (err) { showError(err); }
    });
  });
  $('#rep-f', d)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await busy(ev.submitter, async () => {
      try {
        const photos = await photosFromInput($('#rep-photos', d).files, 4, gps.pos);
        if (!photos.length) throw new Error('Agrega al menos una foto del trabajo terminado.');
        await api.post(`/api/contrato/eventos/${e.id}/reparar`, { note: $('#rep-note', d).value, late_reason: $('#rep-late', d)?.value, photos });
        closeDrawer(); toast('Aviso cerrado como reparado.'); onDone();
      } catch (err) { showError(err); }
    });
  });
  $('#re-f', d)?.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api.put(`/api/contrato/eventos/${e.id}`, { assignee_id: $('#re-user', d).value || null }); closeDrawer(); toast('Responsable actualizado.'); onDone(); } catch (err) { showError(err); } });
  $('#an-f', d)?.addEventListener('submit', async (ev) => { ev.preventDefault(); try { await api.post(`/api/contrato/eventos/${e.id}/anular`, { note: $('#an-note', d).value }); closeDrawer(); toast('Aviso anulado.'); onDone(); } catch (err) { showError(err); } });
}
const zoneAnswers = (z) => html`<ul class="ct-ans">${z.answers.map((a) => html`<li class="${a.result}"><b>${a.result === 'si' ? '✔' : a.result === 'no' ? '✘' : '—'}</b> ${a.text}</li>`)}</ul>${z.note ? html`<p class="hint">${z.note}</p>` : ''}`;

// ───────────── 2 y 4. Checklist en terreno: cierre de zona y pre-uso de equipos ─────────────
// Se editan (preguntas y cargos que los hacen) en Configuración → Formularios.
async function renderChecklist(el) {
  const { checklists } = await api.get('/api/contrato/checklists');
  const zona = checklists.find((c) => c.key === 'zona');
  mount(el, html`${head('checklist', 'Checklist en terreno', 'Cierre de zona de trabajo y pre-uso de equipos, con foto y GPS. Las preguntas y los cargos que los hacen se editan en Configuración → Formularios.',
    html`<a class="btn" href="#/inspecciones">✅ Inspecciones</a>${can('config.write') ? html`<a class="btn" href="#/config?tab=templates">✏️ Editar checklist</a>` : ''}`)}
    <section class="panel"><div class="top" style="margin:0 0 8px"><div><h2 style="margin:0">🚧 ${zona.name}</h2><div class="hint">${zona.items.length} pregunta(s)${zona.cargos.length ? ' · solo cargos asignados' : ' · todos los cargos'}</div></div>
      ${can('findings.create') && zona.allowed ? html`<div class="actions"><button class="btn primary" id="z-new" type="button">＋ Hacer checklist</button></div>` : html`<span class="hint">Tu cargo no hace este checklist.</span>`}</div>
      <div id="z-list"><p class="empty">Cargando…</p></div></section>
    <section class="panel" style="margin-top:14px"><div class="top" style="margin:0 0 8px"><div><h2 style="margin:0">🚛 Pre-uso de equipos</h2><div class="hint">Toca un equipo para hacer su pre-uso del día, ver su historial y sus documentos.</div></div>
      ${can('inspections.write') ? html`<div class="actions"><button class="btn" id="eq-new" type="button">＋ Agregar equipo</button></div>` : ''}</div>
      <div id="eq-list"><p class="empty">Cargando…</p></div></section>`);
  const reloadZones = async () => {
    const { zones } = await api.get(`/api/contrato/zonas${state.siteFilter ? `?site=${state.siteFilter}` : ''}`);
    mount($('#z-list'), html`<div class="tw"><table><thead><tr><th>Fecha</th><th>Lugar</th><th>Resultado</th><th>Registró</th><th>Fotos</th></tr></thead><tbody>
      ${zones.slice(0, 30).map((z) => html`<tr tabindex="0" data-open data-zone="${z.id}"><td class="mono">${fmtDateTime(z.performed_at)}</td><td>${z.place ?? '—'}<div class="hint">${z.site_name ?? ''}${z.night ? ' · 🌙 noche' : ''}${z.event_id ? ' · desde un aviso' : ''}</div></td>
        <td><span class="pill ${z.ok ? 'ok' : 'warn'}">${z.ok ? 'Conforme' : 'Con observaciones'}</span></td><td>${z.performed_by_name}</td><td>${z.photos}</td></tr>`)}
      ${zones.length ? '' : html`<tr><td colspan="5" class="empty">Aún no hay registros.</td></tr>`}</tbody></table></div>`);
  };
  const reloadEquipment = async () => {
    const { equipment } = await api.get('/api/contrato/equipos');
    const LIGHT = { verde: ['ok', 'Al día'], amarillo: ['warn', 'Por vencer'], rojo: ['crit', 'Vencido'] };
    mount($('#eq-list'), html`<div class="tw"><table><thead><tr><th>Equipo</th><th>Estado</th><th>Pre-uso de hoy</th><th>Documentos</th></tr></thead><tbody>
      ${equipment.map((e) => html`<tr tabindex="0" data-open data-eq="${e.id}" class="${e.active ? '' : 'mute'}"><td><b>${e.name}</b>${e.plate ? html` <span class="mono">${e.plate}</span>` : ''}<div class="hint">${e.kind_label}${e.site_name ? ` · ${e.site_name}` : ''}${e.active ? '' : ' · dado de baja'}</div></td>
        <td><span class="pill ${e.status === 'operativo' ? 'ok' : 'crit'}">${e.status === 'operativo' ? 'Operativo' : 'Fuera de servicio'}</span>${e.status_note ? html`<div class="hint">${e.status_note}</div>` : ''}</td>
        <td>${e.preuse_today ? html`<span class="pill ${e.last_preuse.ok ? 'ok' : 'crit'}">${e.last_preuse.ok ? '✔ Hecho' : '✘ Con fallas'}</span><div class="hint">${e.last_preuse.performed_by_name}</div>` : html`<span class="pill warn">Pendiente</span>`}</td>
        <td>${e.docs.length ? html`<span class="pill ${LIGHT[e.docs_light][0]}">${LIGHT[e.docs_light][1]}</span><div class="hint">${e.docs.map((x) => x.name).join(', ')}</div>` : html`<span class="hint">Sin documentos</span>`}</td></tr>`)}
      ${equipment.length ? '' : html`<tr><td colspan="4" class="empty">Agrega los camiones y equipos del contrato.</td></tr>`}</tbody></table></div>`);
  };
  $('#z-new')?.addEventListener('click', () => openNewZone(() => reloadZones().catch(showError)));
  $('#eq-new')?.addEventListener('click', () => openEquipmentForm(null, () => reloadEquipment().catch(showError)));
  el.onclick = async (e) => {
    const q = e.target.closest('[data-eq]');
    if (q) { openEquipment(q.dataset.eq, () => reloadEquipment().catch(showError)); return; }
    const r = e.target.closest('[data-zone]');
    if (!r) return;
    try { const z = await api.get(`/api/contrato/zonas/${r.dataset.zone}`); openDrawer(html`${closeButton}<h3>${zona.name} · ${z.place ?? ''}</h3><div class="hint">${fmtDateTime(z.performed_at)} · ${z.performed_by_name}${z.site_name ? ` · ${z.site_name}` : ''}</div>${zoneAnswers(z)}${gallery(z.media)}`); } catch (err) { showError(err); }
  };
  await Promise.all([reloadZones(), reloadEquipment()]);
}
function openNewZone(onDone) {
  const night = isNight();
  const d = openDrawer(html`${closeButton}<h3>Cierre de zona de trabajo</h3>
    <form class="form" id="nz-f">
      <label>Dirección o ubicación<input id="nz-place" required maxlength="200"></label>
      <label>Sector u obra<select id="nz-site"><option value="">Sin sector</option>${siteOptions(state.siteFilter)}</select><span class="hint">Con sector, cada punto que no cumple queda como hallazgo.</span></label>
      <label class="chk"><input type="checkbox" id="nz-night" ${night ? 'checked' : ''}> Trabajo de noche</label>
      <div id="nz-q">${segAnswers('nz', meta.zone_items.filter((i) => night || !i.night))}</div>
      <label>Observación (obligatoria si algo no cumple)<textarea id="nz-note" maxlength="1000"></textarea></label>
      ${photoField('nz-photos', 'Foto general de la zona cerrada (obligatoria)')}
      <p class="hint gps-line" data-gps></p>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  const gps = startGps(d); gps.paint();
  $('#nz-night', d).addEventListener('change', (e) => mount($('#nz-q', d), segAnswers('nz', meta.zone_items.filter((i) => e.target.checked || !i.night))));
  $('#nz-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      try {
        const nightOn = $('#nz-night', d).checked;
        const answers = readAnswers(d, 'nz', meta.zone_items.filter((i) => nightOn || !i.night));
        const photos = await photosFromInput($('#nz-photos', d).files, 4, gps.pos);
        if (!photos.length) throw new Error('Agrega la foto de la zona cerrada.');
        const r = await api.post('/api/contrato/zonas', { place: $('#nz-place', d).value, site_id: $('#nz-site', d).value || null, night: nightOn, answers, note: $('#nz-note', d).value, photos, ...gps.fields() });
        closeDrawer(); toast(r.ok ? 'Cierre de zona conforme.' : 'Guardado con observaciones.'); onDone();
      } catch (err) { showError(err); }
    });
  });
}

function openEquipmentForm(eq, onDone) {
  const d = openDrawer(html`${closeButton}<h3>${eq ? 'Editar equipo' : 'Agregar equipo'}</h3>
    <form class="form" id="ef-f">
      <label>Tipo<select id="ef-kind">${Object.entries(meta.equipment_kinds).map(([k, l]) => html`<option value="${k}" ${eq?.kind === k ? 'selected' : ''}>${l}</option>`)}</select></label>
      <label>Nombre<input id="ef-name" required maxlength="120" value="${eq?.name ?? ''}" placeholder="Ej.: Camión plataforma 12 m N°1"></label>
      <label>Patente<input id="ef-plate" maxlength="20" value="${eq?.plate ?? ''}"></label>
      <label>Sector u obra<select id="ef-site"><option value="">Sin sector</option>${siteOptions(eq?.site_id ?? '')}</select></label>
      ${eq ? html`<label class="chk"><input type="checkbox" id="ef-active" ${eq.active ? 'checked' : ''}> Activo (desmarca para dar de baja)</label>` : ''}
      <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#ef-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { kind: $('#ef-kind', d).value, name: $('#ef-name', d).value, plate: $('#ef-plate', d).value, site_id: $('#ef-site', d).value || null, ...(eq ? { active: $('#ef-active', d).checked } : {}) };
    try { if (eq) await api.put(`/api/contrato/equipos/${eq.id}`, body); else await api.post('/api/contrato/equipos', body); closeDrawer(); toast('Equipo guardado.'); onDone(); } catch (err) { showError(err); }
  });
}
async function openEquipment(id, onDone) {
  let e;
  try { e = await api.get(`/api/contrato/equipos/${id}`); } catch (err) { showError(err); return; }
  const LIGHT = { verde: 'ok', amarillo: 'warn', rojo: 'crit' };
  const workers = await api.get('/api/workers').then((r) => r.workers).catch(() => []);
  const d = openDrawer(html`${closeButton}
    <span class="pill ${e.status === 'operativo' ? 'ok' : 'crit'}">${e.status === 'operativo' ? 'Operativo' : 'Fuera de servicio'}</span>
    <h3>${e.name}${e.plate ? ` · ${e.plate}` : ''}</h3><div class="hint">${e.kind_label}${e.status_note ? ` · ${e.status_note}` : ''}</div>
    ${can('inspections.write') ? html`<div class="actions" style="margin:8px 0"><button class="btn small" type="button" id="eq-edit">Editar</button></div>` : ''}
    ${can('inspections.write') && e.active && e.check?.allowed !== false ? html`<form class="form" id="pu-f"><h4>${e.check?.name || 'Pre-uso'} · hoy</h4>
      <label>Operador<select id="pu-op"><option value="">—</option>${workers.map((w) => html`<option value="${w.id}">${w.full_name}</option>`)}</select></label>
      ${segAnswers('pu', e.items)}
      <label>Kilometraje u horómetro<input id="pu-odo" type="number" min="0"></label>
      <label>Observación (obligatoria si algo no cumple)<textarea id="pu-note" maxlength="1000"></textarea></label>
      ${e.status === 'fuera_servicio' ? html`<label class="chk"><input type="checkbox" id="pu-release"> Las fallas fueron reparadas: dejar el equipo operativo si todo cumple</label>` : ''}
      ${photoField('pu-photos', 'Fotos (opcional)')}
      <p class="hint gps-line" data-gps></p>
      <button class="btn primary" type="submit">Guardar pre-uso</button><p class="hint">Si falla un punto crítico, el equipo queda fuera de servicio y se crea un hallazgo crítico.</p></form>` : ''}
    <h4>Documentos</h4>
    ${e.docs.length ? html`<ul class="list">${e.docs.map((x) => html`<li class="item"><span class="pill ${LIGHT[x.light]}">${x.expires_on ? fmtDate(x.expires_on) : 'Sin vencimiento'}</span> ${x.name}${x.url ? html` · <a href="${x.url}" target="_blank" rel="noopener">Ver</a>` : ''}</li>`)}</ul>` : html`<p class="hint">Sin documentos.</p>`}
    ${can('inspections.write') ? html`<form class="form" id="dc-f"><label>Documento<input id="dc-name" list="dc-list" required maxlength="80"><datalist id="dc-list">${meta.equipment_docs.map((n) => html`<option value="${n}"></option>`)}</datalist></label>
      <label>Vence el<input id="dc-exp" type="date"></label><label>Archivo (PDF o foto, opcional)<input id="dc-file" type="file" accept="application/pdf,image/*"></label><button class="btn" type="submit">Agregar o actualizar documento</button></form>` : ''}
    <h4>Últimos pre-uso</h4>
    ${e.preuse.length ? html`<ul class="list">${e.preuse.map((p) => html`<li class="item"><span class="pill ${p.ok ? 'ok' : 'crit'}">${p.ok ? '✔' : '✘'}</span> ${fmtDateTime(p.performed_at)} · ${p.performed_by_name}${p.operator_name ? ` · operador ${p.operator_name}` : ''}${p.failed.length ? html`<div class="hint">No cumple: ${p.failed.join('; ')}</div>` : ''}</li>`)}</ul>` : html`<p class="hint">Sin registros.</p>`}`);
  const gps = startGps(d); gps.paint();
  $('#eq-edit', d)?.addEventListener('click', () => openEquipmentForm(e, onDone));
  $('#pu-f', d)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await busy(ev.submitter, async () => {
      try {
        const answers = readAnswers(d, 'pu', e.items);
        const photos = await photosFromInput($('#pu-photos', d).files, 4, gps.pos);
        const r = await api.post(`/api/contrato/equipos/${e.id}/preuso`, { answers, operator_worker_id: $('#pu-op', d).value || null, odometer: $('#pu-odo', d).value, note: $('#pu-note', d).value, release: $('#pu-release', d)?.checked === true, photos, ...gps.fields() });
        closeDrawer(); toast(r.ok ? (r.status === 'operativo' ? 'Pre-uso conforme: equipo operativo.' : 'Pre-uso conforme.') : 'Equipo fuera de servicio: se avisó con un hallazgo crítico.'); onDone();
      } catch (err) { showError(err); }
    });
  });
  $('#dc-f', d)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await busy(ev.submitter, async () => {
      try {
        const f = $('#dc-file', d).files[0];
        const file = f ? (f.type.startsWith('image/') ? await imageToJpeg(f) : await readAsDataUrl(f)) : null;
        await api.post(`/api/contrato/equipos/${e.id}/docs`, { name: $('#dc-name', d).value, expires_on: $('#dc-exp', d).value || null, file });
        toast('Documento guardado.'); onDone(); openEquipment(e.id, onDone);
      } catch (err) { showError(err); }
    });
  });
}
const readAsDataUrl = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });

// ───────────── 5 y 6. Requisitos por cargo y credencial con QR ─────────────
async function renderRequirements(el) {
  const data = await api.get('/api/contrato/requisitos');
  const typeName = new Map(data.types.map((t) => [t.id, t.name]));
  const LIGHT = { verde: '✔', amarillo: '⚠', rojo: '✘' };
  const withReq = data.workers.filter((w) => w.items.length);
  const okN = withReq.filter((w) => !w.missing.length).length;
  const late = data.deadline && data.deadline < new Date().toISOString().slice(0, 10);
  mount(el, html`${head('requisitos', 'Requisitos por cargo y credenciales', 'Licencias SEC, licencia profesional y cursos obligatorios por cargo. Sin requisitos al día no se puede pedir un permiso de trabajo')}
    <div class="grid g3" style="margin-bottom:12px">
      <div class="panel kpi"><span class="v">${withReq.length ? Math.round((okN / withReq.length) * 100) : 0}%</span><span class="l">Personal con requisitos al día (${okN} de ${withReq.length})</span></div>
      <div class="panel kpi"><span class="v" style="color:${late ? 'var(--crit)' : 'inherit'}">${data.deadline ? fmtDate(data.deadline) : '—'}</span><span class="l">${data.deadline ? 'Plazo para acreditar cursos (3 meses desde el inicio)' : 'Define el inicio del servicio en Ajustes'}</span></div>
      <div class="panel kpi"><span class="v">${data.workers.filter((w) => w.credential).length}</span><span class="l">Credenciales con QR emitidas</span></div>
    </div>
    <div class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">Requisitos por cargo</h2>${can('config.write') ? html`<div class="actions"><button class="btn small" type="button" id="rq-sug">Aplicar sugeridos según el cargo</button></div>` : ''}</div>
      <div class="tw"><table><thead><tr><th>Cargo</th><th>Trabajadores</th><th>Documentos exigidos</th><th></th></tr></thead><tbody>
      ${data.titles.map((t) => html`<tr><td><b>${t.label}</b></td><td>${t.workers}</td><td>${t.type_ids.length ? t.type_ids.map((id) => html`<span class="pill info">${typeName.get(id) ?? '?'}</span> `) : html`<span class="hint">Sin requisitos</span>`}</td>
        <td>${can('config.write') ? html`<button class="btn small" type="button" data-title="${t.label}">Editar</button>` : ''}</td></tr>`)}
      ${data.titles.length ? '' : html`<tr><td colspan="4" class="empty">Los cargos salen de la ficha de cada trabajador (Personas).</td></tr>`}</tbody></table></div></div>
    <div class="panel" style="margin-top:12px"><h2 style="margin-top:0">Trabajadores</h2>
      <div class="tw"><table><thead><tr><th>Trabajador</th><th>Cargo</th><th>Requisitos</th><th>Credencial</th></tr></thead><tbody>
      ${data.workers.map((w) => html`<tr><td>${w.full_name}<div class="hint mono">${w.rut_fmt}</div></td><td>${w.job_title ?? '—'}</td>
        <td>${w.items.length ? w.items.map((i) => html`<span class="pill ${i.light === 'verde' ? 'ok' : i.light === 'amarillo' ? 'warn' : 'crit'}" title="${i.expires_on ? `Vence ${i.expires_on}` : ''}">${LIGHT[i.light]} ${i.name}</span> `) : html`<span class="hint">—</span>`}</td>
        <td><button class="btn small" type="button" data-cred="${w.id}">${w.credential ? '🪪 Ver credencial' : '🪪 Crear'}</button></td></tr>`)}
      </tbody></table></div><p class="hint">Para cargar una licencia o curso, abre el perfil del trabajador → Documentos.</p></div>`);
  const again = () => renderRequirements(el).then(() => settingsButton(el, again));
  $('#rq-sug')?.addEventListener('click', async (e) => busy(e.target, async () => { try { const r = await api.post('/api/contrato/requisitos/sugeridos', {}); toast(r.applied ? `Requisitos sugeridos aplicados a ${r.applied} cargo(s).` : 'No hay cargos nuevos que reconocer.'); again(); } catch (err) { showError(err); } }));
  el.onclick = (e) => {
    const t = e.target.closest('[data-title]');
    if (t) { openRequirement(t.dataset.title, data, again); return; }
    const c = e.target.closest('[data-cred]');
    if (c) openCredential(data.workers.find((w) => w.id === c.dataset.cred), again);
  };
}
function openRequirement(title, data, onDone) {
  const current = new Set(data.titles.find((t) => t.label === title)?.type_ids ?? []);
  const d = openDrawer(html`${closeButton}<h3>Requisitos: ${title}</h3><p class="hint">Documentos que cada trabajador con este cargo debe tener vigentes.</p>
    <form class="form" id="rq-f">${data.types.map((t) => html`<label class="chk"><input type="checkbox" value="${t.id}" ${current.has(t.id) ? 'checked' : ''}> ${t.name}</label>`)}
    <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#rq-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put('/api/contrato/requisitos', { job_title: title, type_ids: $$('input:checked', d).map((i) => i.value) }); closeDrawer(); toast('Requisitos guardados.'); onDone(); } catch (err) { showError(err); }
  });
}
function openCredential(w, onDone) {
  const draw = (cred) => {
    const url = cred ? `${location.origin}/credencial.html?t=${encodeURIComponent(cred.token)}` : '';
    const d = openDrawer(html`${closeButton}<h3>Credencial de ${w.full_name}</h3>
      ${cred ? html`<div class="cred-card" id="cred-card">
        <div class="cred-top">${state.org.name}</div>
        <div class="cred-body">${cred.photo_url || cred.has_photo ? html`<img class="cred-photo" src="/api/public/credencial/${cred.token}/foto?v=${Date.now()}" alt="Foto">` : html`<div class="cred-photo empty">Sin foto</div>`}
          <div><b>${w.full_name}</b><div class="mono">${w.rut_fmt}</div><div>${w.job_title ?? ''}</div><div class="hint">${meta.settings.name || ''}</div></div></div>
        <div class="cred-qr">${qrSvgSafe(url)}<span>Escanea para ver si sus licencias y cursos están vigentes</span></div></div>
        <div class="actions"><button class="btn primary" type="button" id="cr-print">🖨️ Imprimir</button><a class="btn" href="${url}" target="_blank" rel="noopener">Abrir página del QR</a></div>` : html`<p>La credencial lleva nombre, RUN, cargo, foto y un QR. Quien lo escanea (por ejemplo, el ITM) ve si sus licencias y cursos están vigentes. No muestra datos de salud.</p>`}
      ${can('people.write') ? html`<form class="form" id="cr-f"><label>Foto tipo carnet (opcional)<input id="cr-photo" type="file" accept="image/*" capture="user"></label>
        <button class="btn ${cred ? '' : 'primary'}" type="submit">${cred ? 'Actualizar foto' : 'Crear credencial'}</button></form>
        ${cred ? html`<div class="del-zone"><button class="btn small" type="button" id="cr-renew">Cambiar QR (anula el anterior)</button> <button class="btn small danger" type="button" id="cr-del">Anular credencial</button></div>` : ''}` : ''}`);
    $('#cr-print', d)?.addEventListener('click', () => { document.body.classList.add('print-cred'); window.print(); setTimeout(() => document.body.classList.remove('print-cred'), 500); });
    const save = async (extra = {}) => {
      const f = $('#cr-photo', d)?.files?.[0];
      const photo = f ? await imageToJpeg(f) : null;
      const r = await api.post(`/api/contrato/credenciales/${w.id}`, { ...(photo ? { photo } : {}), ...extra });
      w.credential = { token: r.token, has_photo: Boolean(r.photo_url) };
      draw({ token: r.token, photo_url: r.photo_url });
      onDone();
    };
    $('#cr-f', d)?.addEventListener('submit', async (e) => { e.preventDefault(); try { await save(); toast('Credencial lista.'); } catch (err) { showError(err); } });
    $('#cr-renew', d)?.addEventListener('click', async () => { try { await save({ renew: true }); toast('QR nuevo: el anterior ya no funciona.'); } catch (err) { showError(err); } });
    $('#cr-del', d)?.addEventListener('click', async () => { try { await api.del(`/api/contrato/credenciales/${w.id}`); w.credential = null; closeDrawer(); toast('Credencial anulada.'); onDone(); } catch (err) { showError(err); } });
  };
  draw(w.credential ? { token: w.credential.token, has_photo: w.credential.has_photo } : null);
}
const qrSvgSafe = (text) => { try { return raw(qrSvg(text)); } catch { return ''; } };

// ───────────── 7. Turnos y fatiga ─────────────
let week = null;
async function renderShifts(el) {
  const q = week ? `?week=${week}` : '';
  const data = await api.get(`/api/contrato/turnos${q}`);
  week = data.week;
  const workers = await api.get('/api/workers').then((r) => r.workers).catch(() => []);
  const name = new Map(workers.map((w) => [w.id, w.full_name]));
  const shiftWarn = new Map();
  for (const w of data.warnings) if (w.shift_id) shiftWarn.set(w.shift_id, [...(shiftWarn.get(w.shift_id) ?? []), w.text]);
  const move = (n) => { const d = new Date(`${week}T12:00:00`); d.setDate(d.getDate() + n * 7); week = d.toISOString().slice(0, 10); renderShifts(el); };
  mount(el, html`${head('turnos', 'Turnos y fatiga', `Jornada de ${data.week_hours} h semanales · turnos de hasta 12 h · 10 h de descanso entre turnos${data.mutual ? ` · Mutual: ${data.mutual}` : ''}`,
    html`${can('people.write') ? html`<button class="btn primary" id="sh-new" type="button">＋ Registrar turno</button>` : ''}<button class="btn" id="sh-csv" type="button">⬇️ Planilla de turnos (CSV)</button>`)}
    <div class="filters"><button class="btn small" type="button" id="sh-prev">◀</button><b>Semana del ${fmtDate(week)}</b><button class="btn small" type="button" id="sh-next">▶</button></div>
    ${data.warnings.length ? html`<div class="banner warn"><b>Avisos de jornada y fatiga</b><ul>${data.warnings.map((w) => html`<li>${name.get(w.worker_id) ?? 'Trabajador'}: ${w.text}</li>`)}</ul></div>` : html`<p class="hint">Sin avisos de jornada esta semana. ✔</p>`}
    <div class="tw"><table><thead><tr><th>Trabajador</th><th>Inicio</th><th>Término</th><th>Horas</th><th>Apto</th><th></th></tr></thead><tbody>
      ${data.shifts.map((s) => html`<tr><td>${s.full_name}<div class="hint mono">${s.rut_fmt}${s.site_name ? ` · ${s.site_name}` : ''}</div></td><td class="mono">${fmtDateTime(s.starts_at)}</td><td class="mono">${fmtDateTime(s.ends_at)}</td>
        <td>${String(s.hours).replace('.', ',')} h${shiftWarn.has(s.id) ? html`<div class="hint" style="color:var(--warn)">${shiftWarn.get(s.id).join(' · ')}</div>` : ''}</td>
        <td>${s.fatigue ? html`<span class="pill ${s.fit ? 'ok' : 'crit'}">${s.fit ? 'Apto' : 'Riesgo de fatiga'}</span>` : html`<span class="hint">Sin encuesta</span>`}</td>
        <td>${can('people.write') ? html`<button class="btn small" type="button" data-del-shift="${s.id}">Quitar</button>` : ''}</td></tr>`)}
      ${data.shifts.length ? '' : html`<tr><td colspan="6" class="empty">Sin turnos registrados esta semana.</td></tr>`}</tbody></table></div>
    <h2>Horas por trabajador</h2><ul class="list">${Object.entries(data.totals).map(([id, h]) => html`<li class="item">${name.get(id) ?? '—'}: <b style="color:${h > data.week_hours ? 'var(--crit)' : 'inherit'}">${String(h).replace('.', ',')} h</b> de ${data.week_hours}</li>`)}</ul>`);
  $('#sh-prev').addEventListener('click', () => move(-1));
  $('#sh-next').addEventListener('click', () => move(1));
  $('#sh-new')?.addEventListener('click', () => openShift(workers, () => renderShifts(el)));
  $('#sh-csv').addEventListener('click', () => {
    const rows = [['Trabajador', 'RUN', 'Cargo', 'Mutual', 'Inicio', 'Término', 'Horas', 'Colación y cambio de turno', 'Apto']];
    for (const s of data.shifts) rows.push([s.full_name, s.rut_fmt, s.job_title ?? '', data.mutual, fmtDateTime(s.starts_at), fmtDateTime(s.ends_at), String(s.hours).replace('.', ','), '', s.fatigue ? (s.fit ? 'Sí' : 'No') : '']);
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    a.download = `turnos-${week}.csv`; a.click();
  });
  el.onclick = async (e) => {
    const b = e.target.closest('[data-del-shift]');
    if (!b) return;
    try { await api.del(`/api/contrato/turnos/${b.dataset.delShift}`); toast('Turno quitado.'); renderShifts(el); } catch (err) { showError(err); }
  };
  settingsButton(el, () => renderShifts(el));
}
function openShift(workers, onDone) {
  const now = new Date(); now.setMinutes(0, 0, 0);
  const d = openDrawer(html`${closeButton}<h3>Registrar turno</h3>
    <form class="form" id="sf-f">
      <label>Trabajador<select id="sf-w" required><option value="">Elige…</option>${workers.map((w) => html`<option value="${w.id}">${w.full_name}${w.job_title ? ` · ${w.job_title}` : ''}</option>`)}</select></label>
      <label>Sector u obra<select id="sf-site"><option value="">—</option>${siteOptions(state.siteFilter)}</select></label>
      <div class="grid g2"><label>Inicio<input id="sf-s" type="datetime-local" required value="${localInput(now)}"></label><label>Término<input id="sf-e" type="datetime-local" required value="${localInput(new Date(now.getTime() + 9 * 3600000))}"></label></div>
      <label class="chk"><input type="checkbox" id="sf-fat" checked> Encuesta de fatiga al inicio del turno</label>
      <div id="sf-q">${meta.fatigue_questions.map((q) => html`<div class="ct-q"><span>${q.text}</span><div class="seg"><label><input type="radio" name="fq-${q.id}" value="si">Sí</label><label><input type="radio" name="fq-${q.id}" value="no">No</label></div></div>`)}</div>
      <button class="btn primary" type="submit">Guardar turno</button></form>`);
  $('#sf-fat', d).addEventListener('change', (e) => { $('#sf-q', d).hidden = !e.target.checked; });
  $('#sf-f', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      let fatigue = null;
      if ($('#sf-fat', d).checked) {
        fatigue = {};
        for (const q of meta.fatigue_questions) { const r = d.querySelector(`input[name="fq-${q.id}"]:checked`); if (!r) throw new Error(`Responde: ${q.text}`); fatigue[q.id] = r.value; }
      }
      const r = await api.post('/api/contrato/turnos', { worker_id: $('#sf-w', d).value, site_id: $('#sf-site', d).value || null, starts_at: new Date($('#sf-s', d).value).toISOString(), ends_at: new Date($('#sf-e', d).value).toISOString(), fatigue });
      closeDrawer();
      if (!r.fit) toast('⚠ Riesgo de fatiga: el supervisor debe evaluar si trabaja hoy.', 'err');
      else if (r.warnings.length) toast(`⚠ ${r.warnings.map((w) => w.text).join(' · ')}`, 'err');
      else toast('Turno registrado.');
      onDone();
    } catch (err) { showError(err); }
  });
}

// ───────────── 9. Informe mensual ─────────────
let month = null;
async function renderMonthly(el) {
  month ??= new Date().toISOString().slice(0, 7);
  const r = await api.get(`/api/contrato/informe?month=${month}${state.siteFilter ? `&site=${state.siteFilter}` : ''}`);
  const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
  const [y, m] = month.split('-');
  const monthName = new Date(Number(y), Number(m) - 1, 1).toLocaleDateString('es-CL', { month: 'long', year: 'numeric' });
  mount(el, html`${head('mensual', 'Informe mensual del contrato', 'Para la reunión mensual de seguimiento (primer jueves de cada mes)',
    html`<input type="month" id="mr-m" value="${month}" aria-label="Mes"><button class="btn primary" type="button" id="mr-print">🖨️ Imprimir o guardar PDF</button>`)}
    <article class="ct-report">
      <header><h2>Informe de seguridad y plazos · ${monthName}</h2><div class="hint">${state.org.name}${r.contract.name ? ` · ${r.contract.name}` : ''}${r.site_name ? ` · ${r.site_name}` : ''} · generado ${fmtDateTime(r.generated_at)}</div></header>
      <div class="grid g3">
        <div class="panel kpi"><span class="v">${pct(r.events.control_on_time_pct)}</span><span class="l">Riesgos controlados dentro del plazo</span></div>
        <div class="panel kpi"><span class="v">${pct(r.events.repair_on_time_pct)}</span><span class="l">Reparaciones dentro del plazo</span></div>
        <div class="panel kpi"><span class="v">${r.events.control_avg_min ?? '—'}${r.events.control_avg_min !== null ? html`<small> min</small>` : ''}</span><span class="l">Tiempo promedio para dejar la zona segura</span></div>
      </div>
      <h3>1. Avisos y plazos de respuesta</h3>
      <p>${r.events.total} avisos en el mes · ${r.events.open} abiertos${r.events.overdue_open ? html` · <b style="color:var(--crit)">${r.events.overdue_open} vencidos</b>` : ''}.</p>
      ${r.events.by_kind.length ? html`<div class="tw"><table><thead><tr><th>Tipo</th><th>Avisos</th><th>Control en plazo</th><th>Reparación en plazo</th></tr></thead><tbody>${r.events.by_kind.map((k) => html`<tr><td>${k.label}</td><td>${k.total}</td><td>${k.control_total ? `${k.control_ok} de ${k.control_total}` : '—'}</td><td>${k.repair_total ? `${k.repair_ok} de ${k.repair_total}` : '—'}</td></tr>`)}</tbody></table></div>` : ''}
      <h3>2. Cierre de zona de trabajo</h3><p>${r.zones.total} registros · ${pct(r.zones.ok_pct)} conformes · ${r.zones.night} de noche.</p>
      <h3>3. Charlas, AST y permisos de trabajo</h3>
      <p>${r.charlas.charla5.n} charlas de 5 minutos (${r.charlas.charla5.people} asistencias firmadas) · ${r.charlas.ast.n} AST/ART (${r.charlas.ast.people} firmas).</p>
      ${r.permits.length ? html`<div class="tw"><table><thead><tr><th>Permiso</th><th>Estado</th><th>Cantidad</th></tr></thead><tbody>${r.permits.map((p) => html`<tr><td>${p.type_name}</td><td>${p.status}</td><td>${p.n}</td></tr>`)}</tbody></table></div>` : html`<p class="hint">Sin permisos en el mes.</p>`}
      <h3>4. Hallazgos y accidentes</h3>
      <p>Hallazgos: ${r.findings.opened} nuevos · ${r.findings.closed} cerrados · ${r.findings.open_now} abiertos hoy.<br>
      Accidentes: ${r.accidents.total} (${r.accidents.with_lost_time} con tiempo perdido, ${r.accidents.lost_days} días perdidos) · ${r.accidents.incidents} incidentes.</p>
      <h3>5. Equipos</h3><p>${r.preuse.total} pre-uso realizados · ${r.preuse.fail} con fallas (equipo fuera de servicio).</p>
      ${r.equipment_docs.length ? html`<p><b>Documentos de equipos vencidos o por vencer (30 días):</b> ${r.equipment_docs.map((x) => `${x.equipment}: ${x.name} (${fmtDate(x.expires_on)})`).join(' · ')}</p>` : ''}
      <h3>6. Personal: requisitos y turnos</h3>
      <p>${r.requirements.workers ? `${r.requirements.ok} de ${r.requirements.workers} trabajadores con licencias y cursos al día (${pct(r.requirements.pct)}).` : 'Sin requisitos por cargo definidos.'}
      ${r.shifts.total ? ` · ${r.shifts.total} turnos registrados, ${r.shifts.warnings} avisos de jornada y ${r.shifts.unfit} con riesgo de fatiga.` : ''}</p>
      ${r.requirements.missing.length ? html`<ul>${r.requirements.missing.map((x) => html`<li>${x.name} (${x.job_title ?? '—'}): falta ${x.missing.join(', ')}</li>`)}</ul>` : ''}
    </article>`);
  $('#mr-m').addEventListener('change', (e) => { month = e.target.value || month; renderMonthly(el); });
  $('#mr-print').addEventListener('click', () => window.print());
  settingsButton(el, () => renderMonthly(el));
}
