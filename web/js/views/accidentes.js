import { $, html, mount, SEVERITY, fmtDate, fmtDateTime, newId, sevClass, statusClass, statusLabel } from '../util.js';
import { api, cachedGet } from '../api.js';
import { submit } from '../offline.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { areaDatalist, pageHead, siteOptions, siteParam, userOptions } from './shared.js';
import { openFinding } from './hallazgos.js';

export const ACC_KIND = { trabajo: 'Accidente del trabajo', trayecto: 'Accidente de trayecto', incidente: 'Incidente sin lesión' };
export const ACC_CLASS = { sin_lesion: 'Sin lesión', sin_tiempo_perdido: 'Sin tiempo perdido', con_tiempo_perdido: 'Con tiempo perdido', grave: 'Grave', fatal: 'Fatal' };
const ACC_STATUS = { abierto: 'En investigación', investigado: 'Investigado', cerrado: 'Cerrado' };
const classPill = (c) => (c === 'fatal' || c === 'grave' ? 'crit' : c === 'con_tiempo_perdido' ? 'warn' : 'info');
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const monthLabel = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const num = (v, d = 2) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('es-CL', { maximumFractionDigits: d }));

const NOTICE = 'Accidente grave o fatal: suspende de inmediato la faena afectada y avisa a la Inspección del Trabajo y a la SEREMI de Salud, además de tu organismo administrador (mutualidad). No se reanuda hasta que la autoridad lo autorice.';

let period = 12;

export async function render(el) {
  const [ind, list] = await Promise.all([
    api.get(`/api/indices?months=${period}${siteParam('&')}`),
    api.get(`/api/accidents${siteParam()}`),
  ]);
  const t = ind.total;
  mount(el, html`
    ${pageHead('Accidentes e índices', 'Registro de accidentes e incidentes, investigación y acciones correctivas, con índices de frecuencia y gravedad',
      html`${can('accidents.manage') ? html`<button class="btn" id="hours-btn" type="button">Horas trabajadas</button>` : ''}
      ${can('accidents.write') ? html`<button class="btn primary" id="new-acc" type="button">Registrar accidente o incidente</button>` : ''}`)}
    <div class="filters">
      <select id="a-period" aria-label="Período">${[[3, 'Últimos 3 meses'], [6, 'Últimos 6 meses'], [12, 'Últimos 12 meses'], [24, 'Últimos 24 meses']].map(([v, l]) => html`<option value="${v}" ${period === v ? 'selected' : ''}>${l}</option>`)}</select>
    </div>
    <div class="grid g5" style="margin-bottom:16px">
      <div class="panel kpi"><span class="v" style="color:var(--ok)">${ind.days_without ?? '—'}</span><span class="l">Días sin accidentes con tiempo perdido${ind.last_lost_time ? html`<br><small>último: ${fmtDate(ind.last_lost_time)}</small>` : ''}</span></div>
      <div class="panel kpi"><span class="v">${num(t.frequency)}</span><span class="l">Índice de frecuencia<br><small>accidentes × 1.000.000 / HH</small></span></div>
      <div class="panel kpi"><span class="v">${num(t.severity)}</span><span class="l">Índice de gravedad<br><small>días perdidos × 1.000.000 / HH</small></span></div>
      <div class="panel kpi"><span class="v">${t.accident_rate === null ? '—' : `${num(t.accident_rate)}%`}</span><span class="l">Tasa de accidentabilidad<br><small>accidentes / dotación × 100</small></span></div>
      <div class="panel kpi"><span class="v">${num(t.loss_rate)}</span><span class="l">Tasa de siniestralidad<br><small>días perdidos / dotación × 100</small></span></div>
    </div>
    ${ind.missing_hours.length ? html`<div class="banner" role="status"><span>Faltan las horas trabajadas de ${ind.missing_hours.length} mes(es): sin ellas los índices de esos meses no se pueden calcular.</span>${can('accidents.manage') ? html`<button class="btn small" type="button" id="hours-btn2">Cargar horas</button>` : ''}</div>` : ''}
    <section class="panel" style="margin-bottom:16px"><h2>Índices por mes</h2>
      <p class="hint">Solo cuentan los accidentes del trabajo con tiempo perdido (incluidos graves y fatales). Los de trayecto y los incidentes sin lesión se registran, pero no entran en los índices.</p>
      <div class="tw"><table><thead><tr><th>Mes</th><th class="num">Accidentes CTP</th><th class="num">Días perdidos</th><th class="num">Horas hombre</th><th class="num">Dotación</th><th class="num">IF</th><th class="num">IG</th><th>Eventos</th></tr></thead><tbody>
        ${ind.months.map((m) => html`<tr><td>${monthLabel(m.month)}</td><td class="num">${m.accidents}</td><td class="num">${m.days}</td><td class="num">${m.hours ? num(m.hours, 0) : html`<span class="pill warn">sin horas</span>`}</td><td class="num">${num(m.workers, 1)}</td><td class="num"><b>${num(m.frequency)}</b></td><td class="num"><b>${num(m.severity)}</b></td><td>${m.all_events ? html`<span class="hint">${m.all_events} registro(s)</span>` : ''}</td></tr>`)}
        <tr class="total"><td><b>Período</b></td><td class="num"><b>${t.accidents}</b></td><td class="num"><b>${t.days}</b></td><td class="num"><b>${num(t.hours, 0)}</b></td><td class="num"><b>${num(t.workers, 1)}</b></td><td class="num"><b>${num(t.frequency)}</b></td><td class="num"><b>${num(t.severity)}</b></td><td></td></tr>
      </tbody></table></div>
    </section>
    <section class="panel"><h2>Registro <b>${list.accidents.length}</b></h2>
      <div class="tw"><table><thead><tr><th>N°</th><th>Fecha</th><th>Tipo</th><th>Afectado</th><th>Obra</th><th class="num">Días</th><th>Acciones</th><th>Estado</th></tr></thead><tbody>
        ${list.accidents.map((a) => html`<tr tabindex="0" data-open data-acc="${a.id}">
          <td class="mono">${a.code}</td><td class="mono">${fmtDateTime(a.occurred_at)}</td>
          <td>${ACC_KIND[a.kind]}<br><span class="pill ${classPill(a.classification)}">${ACC_CLASS[a.classification]}</span></td>
          <td>${a.person ?? '—'}<div class="hint">${a.description.slice(0, 80)}</div></td><td>${a.site_name}</td>
          <td class="num">${a.lost_days + a.charged_days}</td>
          <td>${a.actions ? html`${a.actions}${a.open_actions ? html` <span class="pill warn">${a.open_actions} abierta(s)</span>` : ''}` : html`<span class="hint">—</span>`}</td>
          <td><span class="pill ${a.status === 'cerrado' ? 'ok' : a.status === 'investigado' ? 'info' : 'warn'}">${ACC_STATUS[a.status]}</span></td></tr>`)}
        ${list.accidents.length ? '' : html`<tr><td colspan="8" class="empty">Sin registros.</td></tr>`}
      </tbody></table></div>
    </section>`);

  const reload = () => render(el).catch(showError);
  $('#a-period', el).addEventListener('change', (e) => { period = Number(e.target.value); reload(); });
  for (const id of ['#hours-btn', '#hours-btn2']) $(id, el)?.addEventListener('click', () => openHours(reload));
  $('#new-acc', el)?.addEventListener('click', () => openNew(reload));
  el.onclick = (e) => { const row = e.target.closest('[data-acc]'); if (row) openDetail(row.dataset.acc, reload); };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-acc]')) e.target.click(); };
}

const localInput = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

async function openNew(onDone) {
  let workers = [];
  try { workers = (await cachedGet('/api/workers')).workers; } catch { /* sin lista: se escribe el nombre */ }
  const drawer = openDrawer(html`
    ${closeButton}<h3>Registrar accidente o incidente</h3>
    <form class="form" id="acc-form">
      <div class="seg">${Object.entries(ACC_KIND).map(([k, v]) => html`<label><input type="radio" name="kind" value="${k}" ${k === 'trabajo' ? 'checked' : ''}>${v}</label>`)}</div>
      <label for="a-class" id="a-class-wrap">Clasificación<select id="a-class">
        ${['sin_tiempo_perdido', 'con_tiempo_perdido', 'grave', 'fatal'].map((k) => html`<option value="${k}" ${k === 'con_tiempo_perdido' ? 'selected' : ''}>${ACC_CLASS[k]}</option>`)}</select></label>
      <div class="banner" id="a-notice" hidden>${NOTICE}</div>
      <div class="row2">
        <label for="a-site">Obra<select id="a-site" required>${siteOptions(state.siteFilter)}</select></label>
        <label for="a-when">Fecha y hora<input id="a-when" type="datetime-local" required value="${localInput()}" max="${localInput()}"></label>
      </div>
      <div id="a-person">
        <label for="a-worker">Afectado<select id="a-worker"><option value="">Otra persona (escribir nombre)</option>${workers.map((w) => html`<option value="${w.id}">${w.full_name} · ${w.rut_fmt ?? ''}</option>`)}</select></label>
        <label for="a-name" style="margin-top:8px">Nombre del afectado (si no está en la lista)<input id="a-name" maxlength="160"></label>
      </div>
      <label for="a-area">Área o zona<input id="a-area" maxlength="200" list="areas-list"></label>${areaDatalist()}
      <label for="a-desc">Qué pasó<textarea id="a-desc" required maxlength="4000" placeholder="Secuencia de hechos: qué hacía, qué ocurrió, consecuencias"></textarea></label>
      <div class="row2" id="a-injury">
        <label for="a-body">Parte del cuerpo<input id="a-body" maxlength="120" placeholder="Ej. Mano derecha"></label>
        <label for="a-inj">Lesión<input id="a-inj" maxlength="200" placeholder="Ej. Contusión, corte"></label>
      </div>
      <div data-gps-slot></div>
      <button class="btn primary" type="submit">Guardar registro</button>
    </form>`);
  const gps = startGps(drawer);
  mount($('[data-gps-slot]', drawer), gps.line());
  const sync = () => {
    const kind = $('input[name="kind"]:checked', drawer).value;
    const incident = kind === 'incidente';
    $('#a-class-wrap', drawer).hidden = incident;
    $('#a-injury', drawer).hidden = incident;
    $('#a-notice', drawer).hidden = incident || !['grave', 'fatal'].includes($('#a-class', drawer).value);
    $('#a-name', drawer).closest('label').hidden = Boolean($('#a-worker', drawer).value);
  };
  drawer.addEventListener('change', sync);
  sync();
  $('#acc-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const kind = $('input[name="kind"]:checked', drawer).value;
        const body = {
          id: newId(), site_id: $('#a-site', drawer).value, kind, classification: kind === 'incidente' ? undefined : $('#a-class', drawer).value,
          occurred_at: new Date($('#a-when', drawer).value).toISOString(), worker_id: $('#a-worker', drawer).value || undefined,
          injured_name: $('#a-name', drawer).value || undefined, area: $('#a-area', drawer).value, description: $('#a-desc', drawer).value,
          body_part: $('#a-body', drawer).value, injury: $('#a-inj', drawer).value, ...gps.fields(),
        };
        const res = await submit('/api/accidents', body, `${ACC_KIND[kind]}`);
        closeDrawer();
        toast(res.queued ? 'Sin conexión: guardado en el teléfono. Se enviará solo.' : `Registro ${res.data.code} guardado.`);
        if (res.data?.immediate_notice) toast(NOTICE, 'err');
        onDone();
      } catch (err) { showError(err); }
    });
  });
}

async function openDetail(id, onChange) {
  let a;
  try { a = await api.get(`/api/accidents/${id}`); } catch (err) { showError(err); return; }
  const manage = can('accidents.manage');
  const drawer = openDrawer(html`
    ${closeButton}
    <span class="pill ${classPill(a.classification)}">${ACC_CLASS[a.classification]}</span> <span class="pill mute">${ACC_STATUS[a.status]}</span>
    <h3>${ACC_KIND[a.kind]}</h3><div class="hint mono">${a.code}</div>
    ${a.immediate_notice ? html`<div class="banner" style="margin-top:12px">${NOTICE}</div>` : ''}
    <dl class="kv">
      <dt>Fecha</dt><dd>${fmtDateTime(a.occurred_at)}</dd>
      <dt>Obra</dt><dd>${a.site_name}${a.area ? ` · ${a.area}` : ''}</dd>
      <dt>Afectado</dt><dd>${a.person ?? '—'}${a.worker_rut_fmt ? html` <span class="mono hint">${a.worker_rut_fmt}</span>` : ''}${a.worker_job ? ` · ${a.worker_job}` : ''}</dd>
      ${a.body_part || a.injury ? html`<dt>Lesión</dt><dd>${[a.injury, a.body_part].filter(Boolean).join(' · ')}</dd>` : ''}
      <dt>Qué pasó</dt><dd>${a.description}</dd>
      <dt>Registró</dt><dd>${a.reported_by_name} · ${fmtDateTime(a.created_at)}</dd>
      <dt>GPS</dt><dd>${a.lat !== null ? html`<span class="mono">${a.lat}, ${a.lon}</span> · ` : ''}${gpsLink(a)}</dd>
      <dt>En índices</dt><dd>${a.counts_for_index ? 'Sí' : 'No (trayecto, sin tiempo perdido o incidente)'}</dd>
    </dl>
    ${manage ? html`<form class="form" id="inv-form">
      <h2 class="hint" style="margin:8px 0 0;text-transform:uppercase;letter-spacing:.08em">Investigación</h2>
      ${a.kind !== 'incidente' ? html`<div class="row2">
        <label for="i-class">Clasificación<select id="i-class">${['sin_tiempo_perdido', 'con_tiempo_perdido', 'grave', 'fatal'].map((k) => html`<option value="${k}" ${a.classification === k ? 'selected' : ''}>${ACC_CLASS[k]}</option>`)}</select></label>
        <label for="i-diat">N° DIAT<input id="i-diat" maxlength="60" value="${a.diat_number ?? ''}"></label>
        <label for="i-lost">Días perdidos<input id="i-lost" type="number" min="0" max="20000" value="${a.lost_days}"></label>
        <label for="i-charged">Días cargo<input id="i-charged" type="number" min="0" max="20000" value="${a.charged_days}"></label>
      </div>` : ''}
      <label for="i-imm">Causas inmediatas (actos y condiciones)<textarea id="i-imm" maxlength="4000">${a.immediate_causes ?? ''}</textarea></label>
      <label for="i-root">Causas básicas (factores personales y del trabajo)<textarea id="i-root" maxlength="4000">${a.root_causes ?? ''}</textarea></label>
      <label for="i-status">Estado<select id="i-status">${Object.entries(ACC_STATUS).map(([k, v]) => html`<option value="${k}" ${a.status === k ? 'selected' : ''}>${v}</option>`)}</select></label>
      <button class="btn primary" type="submit">Guardar investigación</button>
    </form>` : html`${a.immediate_causes ? html`<p><b>Causas inmediatas:</b> ${a.immediate_causes}</p>` : ''}${a.root_causes ? html`<p><b>Causas básicas:</b> ${a.root_causes}</p>` : ''}`}
    <h2 class="hint" style="margin:18px 0 4px;text-transform:uppercase;letter-spacing:.08em">Acciones correctivas</h2>
    <div class="list">${a.actions.length ? a.actions.map((f) => html`<button class="item" type="button" data-finding="${f.id}"><span><span class="t">${f.description}</span><br><span class="m">${f.code} · ${f.assignee_name ?? 'Sin responsable'} · plazo ${fmtDate(f.due_on)}</span></span><span class="r"><span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span><br><span class="pill ${statusClass(f)}">${statusLabel(f)}</span></span></button>`) : html`<p class="hint">Aún no hay acciones.</p>`}</div>
    ${manage && a.status !== 'cerrado' ? html`<form class="form" id="act-form">
      <label for="c-desc">Nueva acción correctiva<input id="c-desc" required maxlength="2000" placeholder="Ej. Instalar baranda en pasillo nivel 2"></label>
      <div class="row2"><label for="c-sev">Criticidad<select id="c-sev">${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${k === 'grave' ? 'selected' : ''}>${v}</option>`)}</select></label>
      <label for="c-user">Responsable<select id="c-user"><option value="">Sin asignar</option>${userOptions()}</select></label></div>
      <button class="btn" type="submit">Agregar acción</button>
      <p class="hint">Cada acción se sigue en Hallazgos hasta su cierre con foto y verificación.</p>
    </form>` : ''}
    <a class="btn small" style="margin-top:12px" href="/api/reports/accidente/${a.id}" target="_blank" rel="noopener">Informe de investigación para imprimir</a>
    ${manage ? html`<div class="del-zone">${deleteButton('accidente', a.id, 'Eliminar registro')}<span class="hint">Solo si se registró por error o está duplicado.</span></div>` : ''}`);

  drawer.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-entity]');
    if (del) { deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: () => { closeDrawer(); onChange(); } }); return; }
    const f = e.target.closest('[data-finding]'); if (f) openFinding(f.dataset.finding, () => openDetail(id, onChange));
  });
  $('#inv-form', drawer)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const body = { immediate_causes: $('#i-imm', drawer).value, root_causes: $('#i-root', drawer).value, status: $('#i-status', drawer).value };
        if (a.kind !== 'incidente') Object.assign(body, { classification: $('#i-class', drawer).value, diat_number: $('#i-diat', drawer).value, lost_days: Number($('#i-lost', drawer).value || 0), charged_days: Number($('#i-charged', drawer).value || 0) });
        await api.patch(`/api/accidents/${a.id}`, body);
        toast('Investigación guardada.');
        onChange();
        openDetail(id, onChange);
      } catch (err) { showError(err); }
    });
  });
  $('#act-form', drawer)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const res = await api.post(`/api/accidents/${a.id}/actions`, { description: $('#c-desc', drawer).value, severity: $('#c-sev', drawer).value, assignee_id: $('#c-user', drawer).value || undefined });
        toast(`Acción ${res.code} creada.`);
        onChange();
        openDetail(id, onChange);
      } catch (err) { showError(err); }
    });
  });
}

async function openHours(onDone) {
  const sites = state.sites.filter((s) => s.active);
  let year = new Date().getFullYear();
  let siteId = state.siteFilter || sites[0]?.id;
  const drawer = openDrawer(html``);
  const nowMonth = new Date().toISOString().slice(0, 7);
  async function paint() {
    let data;
    try { data = await api.get(`/api/hours?year=${year}`); } catch (err) { showError(err); return; }
    const byMonth = Object.fromEntries(data.hours.filter((h) => h.site_id === siteId).map((h) => [h.month, h]));
    const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= nowMonth);
    mount(drawer, html`${closeButton}<h3>Horas hombre trabajadas</h3>
      <p class="hint">Por obra y mes. Normalmente salen del libro de remuneraciones o del control de asistencia (incluye horas extra). La dotación es el promedio de trabajadores del mes.</p>
      <div class="row2"><label class="field" for="h-site">Obra<select id="h-site">${siteOptions(siteId)}</select></label>
      <label class="field" for="h-year">Año<select id="h-year">${[year + 1, year, year - 1, year - 2].filter((y) => y <= new Date().getFullYear()).map((y) => html`<option ${y === year ? 'selected' : ''}>${y}</option>`)}</select></label></div>
      <form class="form" id="h-form"><div class="tw"><table style="min-width:0"><thead><tr><th>Mes</th><th>Horas hombre</th><th>Dotación</th></tr></thead><tbody>
        ${months.map((m) => html`<tr><td>${monthLabel(m)}</td><td><input type="number" min="0" step="1" data-h="${m}" value="${byMonth[m]?.hours ?? ''}" style="width:120px" aria-label="Horas de ${monthLabel(m)}"></td>
          <td><input type="number" min="0" step="0.1" data-w="${m}" value="${byMonth[m]?.workers_avg ?? ''}" style="width:90px" aria-label="Dotación de ${monthLabel(m)}"></td></tr>`)}
      </tbody></table></div>
      <button class="btn primary" type="submit">Guardar horas</button></form>`);
    $('#h-site', drawer).onchange = (e) => { siteId = e.target.value; paint(); };
    $('#h-year', drawer).onchange = (e) => { year = Number(e.target.value); paint(); };
    $('#h-form', drawer).onsubmit = async (e) => {
      e.preventDefault();
      await busy($('button[type="submit"]', e.target), async () => {
        try {
          let saved = 0;
          for (const input of drawer.querySelectorAll('[data-h]')) {
            const m = input.dataset.h;
            const w = $(`[data-w="${m}"]`, drawer).value;
            if (input.value === '' && w === '') continue;
            const prev = byMonth[m];
            if (prev && String(prev.hours) === input.value && String(prev.workers_avg) === w) continue;
            await api.put('/api/hours', { site_id: siteId, month: m, hours: Number(input.value || 0), workers_avg: Number(w || 0) });
            saved += 1;
          }
          toast(saved ? `${saved} mes(es) guardados.` : 'Sin cambios.');
          closeDrawer();
          onDone();
        } catch (err) { showError(err); }
      });
    };
  }
  paint();
}
