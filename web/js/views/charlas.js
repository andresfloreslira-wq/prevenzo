import { $, $$, html, mount, KIND, fmtDateTime, newId, todayISO } from '../util.js';
import { api, cachedGet } from '../api.js';
import { submit } from '../offline.js';
import { can, hasModule, state } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { createSigPad } from '../sigpad.js';
import { ask, askText, deleteButton, wireDeletes } from '../delete.js';
import { areaDatalist, pageHead, siteOptions } from './shared.js';
import { AST_CLASS, AST_STATUS, archiveList, ensureFieldStyles, locationForm, locationList, renderRepo } from './field-ui.js';
import * as permisos from './permisos.js';

const filters = { kind: '', month: '', status: '' };
const panelF = { date: todayISO(), site: '' };
let tab = 'registros';
const TABS = () => [['registros', 'Registros'], ...(hasModule('permisos') && can('permits.read') ? [['permisos', '📝 Permisos de trabajo']] : []), ['panel', 'Panel de control'], ['repositorio', 'Repositorio'], ...(can('config.write') ? [['ajustes', 'Ajustes']] : [])];
const DAYS = [[1, 'L'], [2, 'M'], [3, 'X'], [4, 'J'], [5, 'V'], [6, 'S'], [0, 'D']];
const ROLES = ['Supervisor', 'Capataz', 'Jefe de turno', 'Todos los trabajadores', 'Prevencionista', 'Operador', 'Rigger', 'Vigía', 'Eléctrico autorizado', 'Soldador'];
const KIND_FULL = { charla5: 'Charla de 5 minutos', ast: 'AST/ART' };
const PT_STATUS = { solicitado: 'Por aprobar', aprobado: 'Aprobado', vigente: 'Vigente', vencido: 'Vencido sin cerrar', cerrado: 'Cerrado' };
const PT_CLASS = { solicitado: 'warn', aprobado: 'info', vigente: 'ok', vencido: 'crit', cerrado: 'mute' };

export async function render(el, forceTab = null) {
  ensureFieldStyles();
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (forceTab) tab = forceTab;
  else if (q.get('tab')) tab = q.get('tab');
  if (q.get('site')) panelF.site = q.get('site');
  if (!TABS().some(([k]) => k === tab)) tab = 'registros';
  mount(el, html`
    ${pageHead('Charlas, AST y permisos', 'Charla de 5 minutos, análisis seguro del trabajo y permiso de trabajo según la tarea, con la firma de cada trabajador', can('charlas.write') ? html`<button class="btn" id="new-charla" type="button">Nueva charla</button><button class="btn primary" id="new-ast" type="button">Nueva AST/ART</button>` : '')}
    <div class="tabs" role="tablist" id="ch-tabs">${TABS().map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
    <div id="ch-body"><p class="empty">Cargando…</p></div>`);
  const reload = () => paintTab().catch(showError);
  $('#new-charla')?.addEventListener('click', () => openNew(reload));
  $('#new-ast')?.addEventListener('click', () => openAst(reload));
  el.onclick = (e) => {
    const t = e.target.closest('#ch-tabs [data-tab]');
    if (t) { tab = t.dataset.tab; if (!location.hash.startsWith('#/charlas') || location.hash.includes('?')) history.replaceState(null, '', '#/charlas'); render(el).catch(showError); return; }
    if (tab === 'permisos') return;
    const row = e.target.closest('[data-charla]');
    if (row && !e.target.closest('a')) openDetail(row.dataset.charla, reload);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('[data-charla]')) e.target.click(); };
  await paintTab();
  if (q.get('c')) { history.replaceState(null, '', '#/charlas'); openDetail(q.get('c'), reload); }
}

async function paintTab() {
  const box = $('#ch-body');
  if (!box) return;
  if (tab === 'permisos') { box.classList.add('ch-embed'); return permisos.render(box); }
  box.classList.remove('ch-embed');
  if (tab === 'panel') return paintPanel(box);
  if (tab === 'repositorio') return renderRepo(box, { entities: ['ast', 'charla'], title: 'Repositorio de charlas y AST' });
  if (tab === 'ajustes') return paintSettings(box);
  mount(box, html`<div class="filters">
      <select id="f-kind" aria-label="Tipo"><option value="">Todos los tipos</option>${Object.entries(KIND_FULL).map(([k, v]) => html`<option value="${k}" ${filters.kind === k ? 'selected' : ''}>${v}</option>`)}</select>
      <select id="f-status" aria-label="Estado de la AST"><option value="">Cualquier estado</option>${Object.entries(AST_STATUS).map(([k, v]) => html`<option value="${k}" ${filters.status === k ? 'selected' : ''}>AST ${v.toLowerCase()}</option>`)}</select>
      <input id="f-month" type="month" aria-label="Mes" value="${filters.month}">
    </div><div id="charlas-list"><p class="empty">Cargando…</p></div>`);
  $('#f-kind').addEventListener('change', (e) => { filters.kind = e.target.value; load().catch(showError); });
  $('#f-status').addEventListener('change', (e) => { filters.status = e.target.value; load().catch(showError); });
  $('#f-month').addEventListener('change', (e) => { filters.month = e.target.value; load().catch(showError); });
  return load();
}

let loadSeq = 0;
async function load() {
  const params = new URLSearchParams();
  if (state.siteFilter) params.set('site', state.siteFilter);
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  const mine = ++loadSeq;
  const { charlas } = await api.get(`/api/charlas?${params}`);
  const box = $('#charlas-list');
  if (!box || mine !== loadSeq) return;
  mount(box, html`<div class="tw"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Tema o trabajo</th><th>Obra</th><th>Relator / emisor</th><th>Personas</th><th>Estado</th></tr></thead><tbody>
    ${charlas.map((c) => html`<tr tabindex="0" data-open data-charla="${c.id}"><td class="mono">${fmtDateTime(c.performed_at)}</td><td>${KIND[c.kind]}</td><td>${c.topic}${c.ast_routine === false ? html` <span class="pill warn">no rutinario</span>` : ''}</td><td>${c.site_name}${c.ast_area ? html`<div class="hint">${c.ast_area}</div>` : ''}</td><td>${c.conducted_by_name}</td><td>${c.attendees}</td>
      <td>${c.ast_status ? html`<span class="pill ${AST_CLASS[c.ast_status]}">${AST_STATUS[c.ast_status]}</span>` : html`<span class="pill mute">Registrada</span>`}</td></tr>`)}
    ${charlas.length ? '' : html`<tr><td colspan="7" class="empty">Aún no hay registros en este filtro.</td></tr>`}
  </tbody></table></div>`);
}

// ───────────── Panel de control diario ─────────────
async function paintPanel(box) {
  const p = new URLSearchParams({ date: panelF.date });
  const site = panelF.site || state.siteFilter;
  if (site) p.set('site', site);
  const d = await api.get(`/api/field-control?${p}`);
  const k = d.kpis;
  const yesNo = (ok, yes = 'Sí', no = 'No') => html`<span class="pill ${ok ? 'ok' : 'crit'}">${ok ? yes : no}</span>`;
  mount(box, html`
    <div class="filters"><input id="pf-date" type="date" value="${panelF.date}" aria-label="Día">
      <select id="pf-site" aria-label="Obra"><option value="">Todas las obras</option>${siteOptions(site)}</select>
      <button class="btn small" type="button" id="pf-today">Hoy</button></div>
    <div class="fx-kpis">
      <div class="panel"><div class="v">${k.sites_ok}/${k.sites}</div><div class="l">Obras sin alertas</div></div>
      <div class="panel"><div class="v">${k.pct_charla ?? '—'}${k.pct_charla === null ? '' : '%'}</div><div class="l">Trabajadores con charla (${k.with_charla}/${k.workers})</div></div>
      <div class="panel"><div class="v">${k.pct_ast ?? '—'}${k.pct_ast === null ? '' : '%'}</div><div class="l">Con AST vigente o autorizada (${k.with_ast}/${k.workers})</div></div>
      <div class="panel"><div class="v">${k.pending_auth}</div><div class="l">AST por autorizar</div></div>
      <div class="panel"><div class="v">${k.non_routine}</div><div class="l">Trabajos no rutinarios</div></div>
      <div class="panel"><div class="v">${k.alerts}</div><div class="l">Alertas</div></div>
    </div>
    ${d.sites.map((s) => html`<section class="panel fx-site">
      <h3><span>${s.site_name}</span>${s.ok ? html`<span class="pill ok">Al día</span>` : html`<span class="pill crit">${s.alerts.length} alerta(s)</span>`}</h3>
      <div class="hint">${s.rule.applies ? html`${s.rule.charla ? 'Charla diaria obligatoria' : 'Charla no obligatoria'} · ${s.rule.ast ? 'AST obligatoria' : 'AST no obligatoria'} · hora de corte ${s.rule.cutoff}${s.cutoff_passed ? '' : ' (aún no llega)'}` : 'Este día no exige charla ni AST en la obra.'}</div>
      ${s.alerts.length ? html`<ul class="fx-alerts">${s.alerts.map((a) => html`<li class="${a.kind === 'docs' || a.kind === 'auth' ? 'crit' : ''}" ${a.ref && a.kind === 'auth' ? html`data-charla="${a.ref}" style="cursor:pointer"` : ''}>${a.text}</li>`)}</ul>` : ''}
      <div class="grid g3" style="margin-top:8px">
        <div><h2 class="fx-h">Charlas (${s.charlas.length})</h2><div class="list">${s.charlas.map((c) => html`<button class="item" type="button" data-charla="${c.id}"><span><span class="t">${c.topic}</span><br><span class="m">${fmtDateTime(c.performed_at)} · ${c.conducted_by_name}</span></span><span class="r">${c.workers} 👷</span></button>`)}${s.charlas.length ? '' : html`<p class="hint">Sin charla registrada.</p>`}</div></div>
        <div><h2 class="fx-h">AST/ART (${s.asts.length})</h2><div class="list">${s.asts.map((a) => html`<button class="item" type="button" data-charla="${a.id}"><span><span class="t">${a.topic}</span><br><span class="m">${a.routine ? 'Rutinario' : 'No rutinario'} · ${a.conducted_by_name}</span></span><span class="r"><span class="pill ${AST_CLASS[a.status]}">${AST_STATUS[a.status]}</span></span></button>`)}${s.asts.length ? '' : html`<p class="hint">Sin AST registrada.</p>`}</div></div>
        <div><h2 class="fx-h">Permisos (${s.permits.length})</h2><div class="list">${s.permits.map((x) => html`<a class="item" href="#/permisos?p=${x.id}"><span><span class="t">${x.code}</span><br><span class="m">${x.type_name ?? x.type}</span></span><span class="r"><span class="pill ${PT_CLASS[x.display_status] ?? 'mute'}">${PT_STATUS[x.display_status] ?? x.status}</span></span></a>`)}${s.permits.length ? '' : html`<p class="hint">Sin permisos en el día.</p>`}</div></div>
      </div>
      ${s.workers.length ? html`<details style="margin-top:8px"><summary>Trabajadores de la obra y en terreno (${s.workers.length})</summary>
        <div class="tw"><table><thead><tr><th>Trabajador</th><th>Charla</th><th>AST</th><th>Permiso</th><th>Documentos</th></tr></thead><tbody>
        ${s.workers.map((w) => html`<tr><td>${w.full_name}<div class="hint">${w.job_title ?? ''}${w.assigned ? '' : ' · de otra obra'}</div></td><td>${yesNo(w.charla_today)}</td>
          <td>${w.ast ? html`<span class="pill ${AST_CLASS[w.ast.status]}">${AST_STATUS[w.ast.status]}</span>` : yesNo(false, '', 'Sin AST')}</td><td>${w.permit ? w.permit.code : '—'}</td>
          <td>${w.docs_ok ? html`<span class="pill ok">Al día</span>` : html`<span class="pill crit" title="${w.docs_missing.join(', ')}">Falta: ${w.docs_missing.join(', ')}</span>`}</td></tr>`)}</tbody></table></div></details>` : html`<p class="hint">No hay trabajadores asignados a esta obra.</p>`}
    </section>`)}
    ${d.sites.length ? '' : html`<p class="empty">No hay obras activas.</p>`}`);
  $('#pf-date').addEventListener('change', (e) => { panelF.date = e.target.value || todayISO(); paintPanel(box).catch(showError); });
  $('#pf-site').addEventListener('change', (e) => { panelF.site = e.target.value; paintPanel(box).catch(showError); });
  $('#pf-today').addEventListener('click', () => { panelF.date = todayISO(); paintPanel(box).catch(showError); });
}

// ───────────── Ajustes: charla y AST obligatorias por obra ─────────────
async function paintSettings(box) {
  const { rules, sites } = await api.get('/api/field-control/settings');
  const ruleFields = (r, prefix) => html`<div class="row2">
      <label class="chk"><input type="checkbox" name="${prefix}charla" ${r.charla ? 'checked' : ''}> Charla de 5 minutos obligatoria cada día</label>
      <label class="chk"><input type="checkbox" name="${prefix}ast" ${r.ast ? 'checked' : ''}> AST/ART obligatoria antes de trabajar</label></div>
    <div class="row2"><label>Hora de corte (después se avisa si falta)<input type="time" name="${prefix}cutoff" value="${r.cutoff}" required></label>
      <div><span class="hint">Días en que aplica</span><div class="fx-chips">${DAYS.map(([v, l]) => html`<label><input type="checkbox" name="${prefix}day" value="${v}" ${r.days.includes(v) ? 'checked' : ''}>${l}</label>`)}</div></div></div>`;
  mount(box, html`<form class="form" id="rules-form" style="max-width:760px">
    <p class="hint">Define si la charla de 5 minutos y la AST/ART son obligatorias cada día y la hora de corte. Pasada esa hora, Prevenzo avisa a prevención y a los supervisores de la obra si falta alguna o si hay AST no rutinarias sin autorizar.</p>
    <section class="panel"><h2>Regla general (todas las obras)</h2>${ruleFields(rules.default, 'd_')}</section>
    <section class="panel"><h2>Por obra</h2>
      ${sites.map((s) => { const own = rules.sites[s.id]; return html`<div class="fx-sec" data-site="${s.id}"><b>${s.name}</b>
        <select data-mode aria-label="Regla de ${s.name}"><option value="inherit" ${own ? '' : 'selected'}>Igual a la regla general</option><option value="custom" ${own ? 'selected' : ''}>Regla propia</option></select>
        <div data-custom ${own ? '' : 'hidden'}>${ruleFields(own ?? rules.default, 's_')}</div></div>`; })}
    </section>
    <p class="form-error" id="rules-err" role="alert"></p>
    <div class="actions"><button class="btn primary" type="submit">Guardar</button></div></form>`);
  const read = (root, prefix) => ({
    charla: $(`[name="${prefix}charla"]`, root).checked, ast: $(`[name="${prefix}ast"]`, root).checked, cutoff: $(`[name="${prefix}cutoff"]`, root).value,
    days: $$(`[name="${prefix}day"]:checked`, root).map((i) => Number(i.value)),
  });
  box.addEventListener('change', (e) => { if (e.target.matches('[data-mode]')) $('[data-custom]', e.target.closest('[data-site]')).hidden = e.target.value !== 'custom'; });
  $('#rules-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { default: read(box, 'd_'), sites: {} };
    for (const s of $$('[data-site]', box)) body.sites[s.dataset.site] = $('[data-mode]', s).value === 'custom' ? read(s, 's_') : null;
    await busy($('button[type=submit]', e.target), async () => {
      try { await api.put('/api/field-control/settings', body); toast('Ajustes guardados.'); } catch (err) { $('#rules-err').textContent = err.message; }
    });
  });
}

// ───────────── Detalle ─────────────
async function openDetail(id, onChange = () => {}) {
  let c;
  let forms = [];
  try {
    c = await api.get(`/api/charlas/${id}`);
    if (hasModule('formatos')) forms = (await cachedGet('/api/forms')).forms;
  } catch (err) { showError(err); return; }
  const a = c.ast;
  const banner = !a ? '' : {
    pendiente_autorizacion: html`<div class="fx-banner warn" role="alert">⚠️ <span>TRABAJO NO AUTORIZADO<small>${a.routine ? 'AST' : 'Trabajo no rutinario'} pendiente de autorización por prevención o la supervisión de la obra. No se inicia el trabajo hasta que se autorice.</small></span></div>`,
    vigente: html`<div class="fx-banner ok">✅ <span>AST vigente<small>Trabajo rutinario: se puede trabajar con estas medidas de control.</small></span></div>`,
    autorizada: html`<div class="fx-banner ok">✅ <span>Trabajo autorizado<small>${a.authorized_by_name} · ${fmtDateTime(a.authorized_at)}${a.auth_note ? ` · ${a.auth_note}` : ''}</small></span></div>`,
    rechazada: html`<div class="fx-banner crit">⛔ <span>AST rechazada: no se trabaja<small>${a.authorized_by_name ?? ''}: ${a.auth_note ?? ''}</small></span></div>`,
    cerrada: html`<div class="fx-banner ok">🏁 <span>AST cerrada<small>${a.closed_by_name ?? ''} · ${fmtDateTime(a.closed_at)}</small></span></div>`,
  }[a.status];
  const pdf = `/api/reports/charla/${c.id}`;
  // Si la empresa tiene su formato (Word) activo, «Descargar» entrega directo ese formato lleno.
  const company = (forms ?? []).find((f) => f.kind === (c.kind === 'ast' ? 'ast' : 'asistencia') && f.active) ?? null;
  const drawer = openDrawer(html`
    ${closeButton}<span class="pill info">${KIND_FULL[c.kind]}</span> ${a ? html`<span class="pill ${AST_CLASS[a.status]}">${AST_STATUS[a.status]}</span>` : ''}<h3>${c.topic}</h3>
    <div class="hint">${c.site_name}${a?.area ? ` · ${a.area}` : ''} · ${fmtDateTime(c.performed_at)} · ${c.conducted_by_name}</div>
    ${banner}
    <p>${gpsLink(c)}</p>
    ${a ? html`<dl class="kv"><dt>¿Rutinario?</dt><dd>${a.routine ? 'Sí' : 'No'}</dd><dt>Trabajo</dt><dd>${a.description}</dd>
      ${a.epp.length ? html`<dt>EPP</dt><dd>${a.epp.join(', ')}</dd>` : ''}
      ${Object.entries(a.extra).map(([k, v]) => html`<dt>${c.template_extra.find((f) => f.k === k)?.label ?? k}</dt><dd>${v}</dd>`)}</dl>
      ${a.guide ? html`<h2 class="fx-h">Lo marcado en terreno · ${a.guide.format_code ?? a.guide.name}</h2>
        <dl class="kv"><dt>Tipo de trabajo</dt><dd>${a.guide.types.map((t) => t.label).join(' · ')}</dd>
        ${a.guide.fields.map((f) => html`<dt>${f.label}</dt><dd>${f.value}</dd>`)}
        <dt>Turno y clima</dt><dd>${a.guide.shift === 'noche' ? 'Noche' : 'Día'}${a.guide.weather.length ? ` · ${a.guide.weather.join(', ')}` : ''}</dd>
        ${a.guide.conditions.length ? html`<dt>Condiciones del lugar</dt><dd><div class="ag-g">${a.guide.conditions.map((c) => html`<span class="pill mute">${c.label}</span>`)}</div></dd>` : ''}
        <dt>Verificación</dt><dd>${a.guide.checks.filter((c) => c.answer === 'no').length ? html`<span class="pill crit">${a.guide.checks.filter((c) => c.answer === 'no').length} respuesta(s) NO</span>` : html`<span class="pill ok">Todo conforme</span>`}
          ${a.guide.checks.filter((c) => c.answer === 'no').map((c) => html`<div class="hint">✕ ${c.text}</div>`)}</dd>
        ${a.guide.stop ? html`<dt>Política «Detenerse»</dt><dd>${[...a.guide.stop.motives, a.guide.stop.note].filter(Boolean).join(' · ')}</dd>` : ''}</dl>` : ''}
      <h2 class="fx-h">Secuencia de pasos</h2>
      <div class="tw"><table><thead><tr><th>Paso</th><th>Peligro</th><th>Riesgo</th><th>Medida de control</th><th>Responsable</th></tr></thead><tbody>
      ${a.steps.map((s, i) => s.rows.map((r, j) => html`<tr>${j === 0 ? html`<td rowspan="${s.rows.length}"><b>${i + 1}.</b> ${s.text}</td>` : ''}<td>${r.hazard}</td><td>${r.risk}</td><td>${r.control}</td><td>${r.responsible || '—'}</td></tr>`))}
      </tbody></table></div>` : c.notes ? html`<p>${c.notes}</p>` : ''}
    ${locationList(a?.locations)}
    <h2 class="fx-h">${c.kind === 'ast' ? 'Personas que ejecutan el trabajo' : 'Asistentes'}</h2>
    <ul class="timeline">${c.attendees.map((p) => html`<li><b>${p.full_name}</b> <span class="hint mono">${p.rut_fmt}</span>${p.docs_missing?.length ? html`<br><span class="pill crit">Documentación no al día: ${p.docs_missing.join(', ')}</span>` : ''}<br><img class="sigimg" src="${p.signature_png}" alt="Firma de ${p.full_name}"></li>`)}</ul>
    ${c.duration_min ? html`<p class="hint">Duración: ${c.duration_min} min</p>` : ''}
    ${c.relator_signature ? html`<p class="hint">Firma del ${c.kind === 'ast' ? 'emisor' : 'relator'}:<br><img class="sigimg" src="${c.relator_signature}" alt="Firma"></p>` : ''}
    ${a?.auth_signature ? html`<p class="hint">Firma de autorización:<br><img class="sigimg" src="${a.auth_signature}" alt="Firma de autorización"></p>` : ''}
    <div id="ast-act"></div>
    <div class="actions">
      ${a?.can_authorize ? html`<button class="btn primary" type="button" data-act="authorize">Autorizar trabajo</button><button class="btn danger" type="button" data-act="reject">Rechazar con observaciones</button>` : ''}
      ${a?.can_move ? html`<button class="btn" type="button" data-act="move">📍 Cambio de sector</button>` : ''}
      ${a?.can_close ? html`<button class="btn" type="button" data-act="close">Cerrar AST: trabajo terminado</button>` : ''}
      ${a?.status === 'rechazada' && can('charlas.write') ? html`<button class="btn primary" type="button" data-act="redo">Corregir y emitir nueva AST</button>` : ''}
      ${company ? html`<a class="btn primary" href="/api/forms/${company.id}/fill?charla=${c.id}&format=docx">⬇️ Descargar ${c.kind === 'ast' ? 'AST' : 'registro'} (Word${company.code ? ` ${company.code}` : ''})</a>
        <a class="btn" href="/api/forms/${company.id}/fill?charla=${c.id}" target="_blank" rel="noopener">⬇️ PDF</a>
        <a class="btn small" href="${pdf}" target="_blank" rel="noopener">Resumen Prevenzo</a>`
      : html`<a class="btn" href="${pdf}?print=1" target="_blank" rel="noopener">⬇️ Descargar PDF</a>
        <a class="btn small" href="${pdf}" target="_blank" rel="noopener">Ver para imprimir</a>`}
    </div>
    ${a?.events?.length ? html`<h2 class="fx-h">Historial</h2><ul class="timeline">${a.events.map((ev) => html`<li><b>${AST_STATUS[ev.to_status] ?? (ev.to_status === 'cambio_sector' ? 'Cambio de sector' : ev.to_status)}</b> · ${ev.actor_name ?? ''} · ${fmtDateTime(ev.at)}${ev.note ? html`<br>${ev.note}` : ''}</li>`)}</ul>` : ''}
    ${archiveList(c.archive)}
    ${can('charlas.write') ? html`<div class="del-zone">${deleteButton('charla', c.id, 'Eliminar registro')}<span class="hint">¿Se registró por error o está duplicado?</span></div>` : ''}`);
  wireDeletes(drawer, () => { closeDrawer(); onChange(); });
  const refresh = () => { onChange(); openDetail(id, onChange); };
  drawer.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const box = $('#ast-act', drawer);
    if (act === 'move') {
      locationForm(box, { url: `/api/ast/${c.id}/location`, sectors: state.areas ?? [], onDone: refresh });
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (act === 'authorize') {
      mount(box, html`<form class="form fx-sec" id="auth-f"><b>Autorizar el trabajo</b>
        <label>Observación (opcional)<input id="auth-note" maxlength="1000" placeholder="Ej.: autorizado con vigía permanente"></label>
        <label class="chk"><input type="checkbox" id="auth-sign"> Firmar la autorización</label>
        <div class="sigwrap" id="auth-pad" hidden><canvas aria-label="Firma de autorización"></canvas></div>
        <div class="actions"><button class="btn" type="button" data-auth-clear hidden>Borrar firma</button><button class="btn primary" type="submit">Confirmar autorización</button></div></form>`);
      let pad = null;
      $('#auth-sign', box).addEventListener('change', (ev) => {
        $('#auth-pad', box).hidden = !ev.target.checked; $('[data-auth-clear]', box).hidden = !ev.target.checked;
        if (ev.target.checked && !pad) pad = createSigPad($('#auth-pad canvas', box));
      });
      $('[data-auth-clear]', box).addEventListener('click', () => pad?.clear());
      $('#auth-f', box).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const signed = $('#auth-sign', box).checked;
        if (signed && pad.isEmpty()) { toast('Falta la firma o desmarca "Firmar la autorización".', 'err'); return; }
        await busy($('button[type=submit]', box), async () => {
          try { await api.post(`/api/ast/${c.id}/authorize`, { note: $('#auth-note', box).value.trim() || undefined, signature: signed ? pad.toDataURL() : undefined }); toast('Trabajo autorizado. Se avisó a quien emitió la AST.'); refresh(); } catch (err) { showError(err); }
        });
      });
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (act === 'reject') {
      const note = await askText('Observaciones para corregir la AST', '', { title: 'Rechazar la AST', confirmLabel: 'Rechazar' });
      if (note === null) return;
      if (!note.trim()) { toast('Indica las observaciones del rechazo.', 'err'); return; }
      await busy(b, async () => { try { await api.post(`/api/ast/${c.id}/reject`, { note }); toast('AST rechazada. Se avisó a quien la emitió.'); refresh(); } catch (err) { showError(err); } });
    } else if (act === 'close') {
      if (!await ask('Confirma que el trabajo terminó y el área quedó en condiciones. Se guardará una copia en el repositorio.', { title: '¿Cerrar la AST?', confirmLabel: 'Cerrar AST' })) return;
      await busy(b, async () => { try { await api.post(`/api/ast/${c.id}/close`, {}); toast('AST cerrada y archivada.'); refresh(); } catch (err) { showError(err); } });
    } else if (act === 'redo') {
      closeDrawer();
      openAst(onChange, { site_id: c.site_id, topic: c.topic, area: a.area ?? '', description: a.description, routine: a.routine, activities: a.activities, steps: a.steps, epp: a.epp, extra: a.extra, selected: c.attendees.map((p) => p.worker_id) });
    }
  });
}

// ───────────── Nueva charla ─────────────
// Flujo en 4 pasos dentro del mismo panel: datos, asistentes, firmas, confirmación.
// preset: charla preparada desde un kit de material (Ley Karin, protocolos MINSAL, DS 44).
export async function openNew(onDone, preset = {}) {
  if (preset.kind === 'ast') return openAst(onDone, preset);
  let workers; let tpl = { topics: [] };
  try {
    workers = (await cachedGet('/api/workers')).workers;
    tpl = await cachedGet('/api/ast/template').catch(() => tpl);
  } catch (err) { showError(err); return undefined; }
  const activeSites = state.sites.filter((s) => s.active);
  if (activeSites.length === 0) { toast('Primero crea una obra en Configuración.', 'err'); return undefined; }

  const draft = { kind: 'charla5', site_id: state.siteFilter || activeSites[0].id, topic: '', notes: '', selected: [], signatures: {}, index: 0, ...preset };
  let step = 'info';
  let pad = null;
  const drawer = openDrawer(html``);
  const gps = startGps(drawer); // se pide al abrir: al guardar ya suele estar lista
  const nameOf = (id) => workers.find((w) => w.id === id)?.full_name ?? '';
  const pointsOf = (topic) => tpl.topics.find((t) => t.topic === topic)?.points ?? [];

  const views = {
    info: () => html`${closeButton}<h3>Nueva charla de 5 minutos</h3>
      ${draft.material ? html`<div class="banner" role="status"><span>📚 Charla con material de apoyo: al guardarla queda registrada automáticamente en su programa${draft.program_label ? ` (${draft.program_label})` : ''}.</span></div>` : ''}
      <form class="form" id="step-form">
        <label for="c-site">Obra<select id="c-site">${siteOptions(draft.site_id)}</select></label>
        <label for="c-topic">Tema<input id="c-topic" required maxlength="200" value="${draft.topic}" list="topic-list" placeholder="Elige de la biblioteca o escribe uno"></label>
        <datalist id="topic-list">${tpl.topics.map((t) => html`<option value="${t.topic}">${t.source === 'empresa' ? 'Empresa' : t.category ?? ''}</option>`)}</datalist>
        <div id="topic-points" class="hint">${pointsOf(draft.topic).length ? html`<b>Puntos a tratar:</b><ul>${pointsOf(draft.topic).map((p) => html`<li>${p}</li>`)}</ul>` : ''}</div>
        <label for="c-notes">Observaciones (opcional)<textarea id="c-notes" maxlength="2000">${draft.notes}</textarea></label>
        <label for="c-dur">Duración en minutos (para las horas hombre de capacitación)<input id="c-dur" type="number" min="1" max="1440" value="${draft.duration ?? ''}" placeholder="Ej. 15"></label>
        ${gps.line()}
        <p class="hint">¿Es un análisis de la tarea antes de trabajar? Usa <button class="linkbtn" type="button" data-act="to-ast">Nueva AST/ART</button>.</p>
        <button class="btn primary" type="submit">Siguiente: asistentes</button>
      </form>`,
    pick: () => pickView(workers, draft, 'Asistentes', 'Siguiente: firmas'),
    sign: () => signView(nameOf(draft.selected[draft.index]), draft),
    relator: () => html`${closeButton}<h3>Firma del relator</h3>
      <p><b>${state.me.full_name}</b><br><span class="hint">Opcional: aparece en el registro y en el formato de la empresa.</span></p>
      <div class="sigwrap"><canvas aria-label="Zona de firma del relator"></canvas></div>
      <div class="actions" style="margin-top:12px"><button class="btn" type="button" data-act="clear">Borrar</button><button class="btn" type="button" data-act="skip-relator">Omitir</button><button class="btn primary" type="button" data-act="sign-relator">Firmar y continuar</button></div>`,
    confirm: () => html`${closeButton}<h3>Confirmar registro</h3>
      <dl class="kv"><dt>Tipo</dt><dd>${KIND_FULL[draft.kind]}</dd><dt>Obra</dt><dd>${state.sites.find((s) => s.id === draft.site_id)?.name}</dd><dt>Tema</dt><dd>${draft.topic}</dd><dt>Asistentes</dt><dd>${draft.selected.map(nameOf).join(', ')}</dd></dl>
      ${gps.line()}
      <div class="actions"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn primary" type="button" data-act="save">Guardar registro</button></div>`,
  };

  function paint() {
    mount(drawer, views[step]());
    pad = step === 'sign' || step === 'relator' ? createSigPad($('canvas', drawer)) : null;
  }

  drawer.addEventListener('input', (e) => {
    if (e.target.id === 'c-topic') {
      const pts = pointsOf(e.target.value);
      mount($('#topic-points', drawer), pts.length ? html`<b>Puntos a tratar:</b><ul>${pts.map((p) => html`<li>${p}</li>`)}</ul>` : html``);
    }
    if (e.target.id !== 'c-find') return;
    filterPick(drawer, e.target.value);
  });

  drawer.addEventListener('submit', (e) => {
    e.preventDefault();
    if (step === 'info') {
      draft.site_id = $('#c-site', drawer).value;
      draft.topic = $('#c-topic', drawer).value.trim();
      draft.notes = $('#c-notes', drawer).value.trim();
      draft.duration = $('#c-dur', drawer).value ? Number($('#c-dur', drawer).value) : null;
      step = 'pick';
    } else if (step === 'pick') {
      draft.selected = $$('.pick input:checked', drawer).map((i) => i.value);
      if (draft.selected.length === 0) { toast('Elige al menos un asistente.', 'err'); return; }
      draft.index = 0;
      step = 'sign';
    }
    paint();
  });

  drawer.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'to-ast') { closeDrawer(); openAst(onDone, { site_id: $('#c-site', drawer)?.value, topic: $('#c-topic', drawer)?.value.trim() }); return; }
    if (act === 'back-info') { step = 'info'; paint(); } else if (act === 'clear') pad.clear();
    else if (act === 'back-sign') {
      if (step === 'confirm') { draft.index = draft.selected.length - 1; step = 'sign'; } else if (draft.index > 0) draft.index -= 1; else step = 'pick';
      paint();
    } else if (act === 'sign-next') {
      if (pad.isEmpty()) { toast('Falta la firma.', 'err'); return; }
      draft.signatures[draft.selected[draft.index]] = pad.toDataURL();
      if (draft.index + 1 >= draft.selected.length) step = 'relator'; else draft.index += 1;
      paint();
    } else if (act === 'sign-relator' || act === 'skip-relator') {
      if (act === 'sign-relator' && pad.isEmpty()) { toast('Falta la firma o elige Omitir.', 'err'); return; }
      draft.relatorSignature = act === 'sign-relator' ? pad.toDataURL() : null;
      step = 'confirm';
      paint();
    } else if (act === 'save') {
      await busy(e.target.closest('button'), async () => {
        try {
          const now = new Date().toISOString();
          const body = {
            id: newId(), site_id: draft.site_id, kind: 'charla5', topic: draft.topic, notes: draft.notes || undefined, performed_at: now,
            program: draft.program || undefined, material: draft.material || undefined,
            duration_min: draft.duration || undefined, relator_signature: draft.relatorSignature || undefined,
            attendees: draft.selected.map((worker_id) => ({ worker_id, signature: draft.signatures[worker_id], signed_at: now })),
            ...gps.fields(),
          };
          const res = await submit('/api/charlas', body, `${KIND[draft.kind]}: ${draft.topic}`);
          closeDrawer();
          toast(res.queued ? 'Sin conexión: guardado en el teléfono. Se enviará solo.' : 'Registro guardado con todas las firmas.');
          onDone();
        } catch (err) { showError(err); }
      });
    }
  });
  paint();
  return undefined;
}

// Piezas comunes de los asistentes de charla y AST.
function pickView(workers, draft, title, next, max = 0) {
  const sorted = [...workers].sort((a, b) => (b.site_id === draft.site_id) - (a.site_id === draft.site_id) || a.full_name.localeCompare(b.full_name));
  return html`${closeButton}<h3>${title}</h3>
    <form class="form" id="step-form">
      ${max ? html`<p class="hint" id="c-max" role="status">Puedes marcar hasta <b>${max} técnicos</b> (caben en la hoja de asistencia). Marcados: <b data-count>${draft.selected.length}</b> de ${max}.</p>` : ''}
      <input id="c-find" type="search" placeholder="Buscar trabajador" aria-label="Buscar trabajador">
      <div class="pick" ${max ? `data-max="${max}"` : ''}>${sorted.map((w) => html`<label data-name="${w.full_name.toLowerCase()}"><input type="checkbox" value="${w.id}" ${draft.selected.includes(w.id) ? 'checked' : ''}> <span>${w.full_name}<br><span class="hint">${w.job_title ?? ''}${w.site_name ? ` · ${w.site_name}` : ''}${w.worst === 'rojo' ? ' · ⚠️ documentos vencidos o faltantes' : w.worst === 'amarillo' ? ' · documentos por vencer' : ''}</span></span></label>`)}</div>
      ${workers.length === 0 ? html`<p class="hint">No hay trabajadores. Agrégalos en la sección Personas.</p>` : ''}
      <div class="actions"><button class="btn" type="button" data-act="back-info">Volver</button><button class="btn primary" type="submit">${next}</button></div>
    </form>`;
}
const signView = (name, draft, text = 'Firma con el dedo dentro del recuadro.') => html`${closeButton}<h3>Firma</h3>
  <p><b>${name}</b><br><span class="hint">Persona ${draft.index + 1} de ${draft.selected.length}. ${text}</span></p>
  <div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div>
  <div class="actions" style="margin-top:12px"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn" type="button" data-act="clear">Borrar</button><button class="btn primary" type="button" data-act="sign-next">Firmar y continuar</button></div>`;
const filterPick = (drawer, value) => {
  const term = value.trim().toLowerCase();
  drawer.querySelectorAll('.pick label').forEach((l) => { l.hidden = term !== '' && !l.dataset.name.includes(term); });
};

// ───────────── Nueva AST/ART ─────────────
// Pasos: datos del trabajo → secuencia de pasos con peligros, riesgos y controles → personas → firmas → emisor → confirmación.
export async function openAst(onDone, preset = {}) {
  let workers; let meta;
  try {
    [{ workers }, meta] = await Promise.all([cachedGet('/api/workers'), cachedGet('/api/ast/template')]);
  } catch (err) { showError(err); return; }
  const tpl = meta.template;
  const activeSites = state.sites.filter((s) => s.active);
  if (activeSites.length === 0) { toast('Primero crea una obra en Configuración.', 'err'); return; }
  // La empresa usa la AST guiada: se marcan casillas y el sistema propone riesgos, medidas y pasos.
  if (meta.guide && !preset.full) {
    (await import('../ast-guide.js')).openGuidedAst(onDone, { workers, meta, preset, pickView, signView, filterPick, openFull: () => openAst(onDone, { ...preset, full: true }) });
    return;
  }
  const draft = {
    site_id: state.siteFilter || activeSites[0].id, topic: '', area: '', description: '', routine: null, activities: [], epp: [], extra: {},
    steps: tpl.default_steps.length ? tpl.default_steps.map((t) => ({ text: t, rows: [{ hazard: '', risk: '', control: '', responsible: '' }] })) : [{ text: '', rows: [{ hazard: '', risk: '', control: '', responsible: '' }] }],
    selected: [], signatures: {}, index: 0, ai_used: false, ...preset,
  };
  if (preset.site_id === undefined || !activeSites.some((s) => s.id === draft.site_id)) draft.site_id = state.siteFilter || activeSites[0].id;
  let step = 'info';
  let pad = null;
  let options = { entries: [], epp_options: tpl.epp_options };
  let optionsKey = '';
  const drawer = openDrawer(html``);
  drawer.classList.add('wide');
  const gps = startGps(drawer);
  const nameOf = (id) => workers.find((w) => w.id === id)?.full_name ?? '';
  const people = [...new Set([...ROLES, ...(state.users ?? []).map((u) => u.full_name)])];

  async function loadOptions() {
    const key = `${draft.site_id}|${draft.area}|${draft.topic}`;
    if (key === optionsKey) return;
    try { options = await api.get(`/api/ast/options?${new URLSearchParams({ site: draft.site_id, area: draft.area, task: draft.topic })}`); optionsKey = key; } catch { /* sin opciones: se escribe a mano */ }
  }

  const rowTpl = (r, si, ri) => html`<div class="fx-row" data-row>
    <label>Peligro<input data-f="hazard" list="dl-haz" maxlength="300" value="${r.hazard}" placeholder="¿Qué puede causar daño?"></label>
    <label>Riesgo<input data-f="risk" list="dl-risk" maxlength="300" value="${r.risk}" placeholder="¿Qué le puede pasar a la persona?"></label>
    <label>Medida de control<textarea data-f="control" rows="2" maxlength="600" placeholder="¿Cómo se controla? (separa con ;)">${r.control}</textarea></label>
    <label>Responsable${tpl.require_responsible ? '' : ' (opcional)'}<input data-f="responsible" list="dl-resp" maxlength="120" value="${r.responsible}"></label>
    <div class="fx-row-b"><button class="btn small" type="button" data-act="rm-row" data-s="${si}" data-r="${ri}">Quitar fila</button></div></div>`;
  const suggestSelect = (si) => {
    const groups = {};
    const sel = new Set(draft.activities);
    options.entries.forEach((e, i) => {
      if (e.source === 'biblioteca' && sel.size && !sel.has(e.activity) && e.activity !== 'general') return;
      const g = e.source === 'iper' ? 'Matriz IPER de la obra' : e.source === 'empresa' ? 'Biblioteca de la empresa' : `Biblioteca · ${e.activity_name}`;
      (groups[g] ??= []).push([i, e]);
    });
    return html`<select class="fx-suggest" data-suggest="${si}" aria-label="Agregar peligro sugerido"><option value="">＋ Agregar peligro sugerido (IPER y biblioteca)…</option>
      ${Object.entries(groups).map(([g, list]) => html`<optgroup label="${g}">${list.map(([i, e]) => html`<option value="${i}">${e.hazard} → ${e.risk}</option>`)}</optgroup>`)}</select>`;
  };
  const stepTpl = (s, si) => html`<div class="fx-step" data-step>
    <div class="fx-step-h"><span class="fx-n">${si + 1}</span><input data-f="step" list="dl-steps" maxlength="300" value="${s.text}" placeholder="Paso de la tarea (qué se hace)" aria-label="Paso ${si + 1}">
      <button class="btn small" type="button" data-act="up" data-s="${si}" title="Subir">↑</button><button class="btn small" type="button" data-act="rm-step" data-s="${si}" title="Quitar paso">✕</button></div>
    ${s.rows.map((r, ri) => rowTpl(r, si, ri))}
    <div class="actions"><button class="btn small" type="button" data-act="add-row" data-s="${si}">+ Fila (peligro)</button></div>
    ${suggestSelect(si)}</div>`;
  const lists = () => {
    const uniq = (arr) => [...new Set(arr.filter(Boolean))];
    const stepsList = uniq([...tpl.default_steps, ...meta.activities.filter((a) => draft.activities.includes(a.key)).flatMap((a) => a.steps)]);
    return html`<datalist id="dl-haz">${uniq(options.entries.map((e) => e.hazard)).map((v) => html`<option value="${v}"></option>`)}</datalist>
      <datalist id="dl-risk">${uniq(options.entries.map((e) => e.risk)).map((v) => html`<option value="${v}"></option>`)}</datalist>
      <datalist id="dl-resp">${people.map((v) => html`<option value="${v}"></option>`)}</datalist>
      <datalist id="dl-steps">${stepsList.map((v) => html`<option value="${v}"></option>`)}</datalist>`;
  };

  const views = {
    info: () => html`${closeButton}<h3>Nueva AST/ART</h3>
      <p class="hint">Análisis seguro del trabajo: obligatorio y completo antes de iniciar. Si el trabajo no es rutinario, queda pendiente hasta que prevención o la supervisión de la obra lo autorice.</p>
      <form class="form" id="step-form">
        <div class="row2"><label for="a-site">Obra<select id="a-site">${siteOptions(draft.site_id)}</select></label>
        <label for="a-area">Área o sector${tpl.require_area ? '' : ' (opcional)'}<input id="a-area" maxlength="200" value="${draft.area}" list="areas-list" ${tpl.require_area ? 'required' : ''}></label></div>${areaDatalist()}
        <label for="a-topic">Trabajo o tarea<input id="a-topic" required maxlength="200" value="${draft.topic}" placeholder="Ej.: Cambio de luminarias en nave 2"></label>
        <label for="a-desc">Descripción detallada del trabajo a realizar<textarea id="a-desc" required rows="4" maxlength="4000" placeholder="Qué se hará, dónde, con qué equipos y herramientas, cuántas personas y en qué condiciones">${draft.description}</textarea></label>
        <div class="fx-count" id="a-count">${draft.description.length}/${tpl.min_description} caracteres mínimos</div>
        <div><b>¿Es un trabajo rutinario?</b><div class="seg" style="margin-top:4px"><label><input type="radio" name="routine" value="1" ${draft.routine === true ? 'checked' : ''}>Sí, rutinario</label><label class="no"><input type="radio" name="routine" value="0" ${draft.routine === false ? 'checked' : ''}>No rutinario</label></div>
          <p class="hint" id="a-rt-hint">${draft.routine === false ? 'Trabajo no rutinario: usa el Asistente IA para completar peligros y controles. Quedará pendiente de autorización y se avisará a prevención y al supervisor de la obra.' : 'Rutinario: tarea habitual con procedimiento conocido.'}</p></div>
        <div><b>Actividades involucradas</b><span class="hint"> (ayudan a sugerir peligros y controles)</span>
          <div class="fx-chips" style="margin-top:4px">${meta.activities.map((a) => html`<label><input type="checkbox" name="act" value="${a.key}" ${draft.activities.includes(a.key) ? 'checked' : ''}>${a.name}</label>`)}</div></div>
        <div><b>EPP requerido</b><div class="fx-chips" style="margin-top:4px">${[...new Set([...tpl.epp_options, ...draft.epp])].map((e) => html`<label><input type="checkbox" name="epp" value="${e}" ${draft.epp.includes(e) ? 'checked' : ''}>${e}</label>`)}</div></div>
        ${tpl.extra.map((f) => html`<label>${f.label}${f.required ? '' : ' (opcional)'}${f.type === 'select' ? html`<select data-extra="${f.k}" ${f.required ? 'required' : ''}><option value="">Elige…</option>${f.options.map((o) => html`<option ${draft.extra[f.k] === o ? 'selected' : ''}>${o}</option>`)}</select>`
          : f.type === 'textarea' ? html`<textarea data-extra="${f.k}" maxlength="2000" ${f.required ? 'required' : ''}>${draft.extra[f.k] ?? ''}</textarea>` : html`<input data-extra="${f.k}" maxlength="300" value="${draft.extra[f.k] ?? ''}" ${f.required ? 'required' : ''}>`}</label>`)}
        ${gps.line()}
        <button class="btn primary" type="submit">Siguiente: pasos, peligros y controles</button>
      </form>`,
    steps: () => html`${closeButton}<h3>Secuencia de pasos</h3>
      <p class="hint">Por cada paso: peligro → riesgo → medida de control → responsable. Elige de las sugerencias (matriz IPER de la obra y biblioteca por actividad) o escribe.</p>
      ${draft.routine === false ? html`<div class="fx-banner warn">🧭 <span>Trabajo no rutinario<small>El Asistente IA propone la secuencia con peligros y controles a partir de la descripción. Revísala y ajústala: tú eres responsable del contenido.</small></span></div>` : ''}
      <div class="actions"><button class="btn ${draft.routine === false ? 'primary' : ''}" type="button" data-act="assist">✨ Asistente IA${meta.ai ? '' : ' (biblioteca)'}</button></div>
      ${lists()}
      <form class="form" id="step-form"><div id="a-steps">${draft.steps.map(stepTpl)}</div>
        <button class="btn small" type="button" data-act="add-step">+ Agregar paso</button>
        <div class="actions"><button class="btn" type="button" data-act="back-info">Volver</button><button class="btn primary" type="submit">Siguiente: personas</button></div></form>`,
    pick: () => pickView(workers, draft, 'Personas que harán el trabajo', 'Siguiente: firmas'),
    sign: () => signView(nameOf(draft.selected[draft.index]), draft, 'Al firmar declara conocer los peligros, riesgos y medidas de control de esta AST.'),
    relator: () => html`${closeButton}<h3>Firma del emisor</h3>
      <p><b>${state.me.full_name}</b><br><span class="hint">Supervisor o responsable que emite la AST.</span></p>
      <div class="sigwrap"><canvas aria-label="Zona de firma del emisor"></canvas></div>
      <div class="actions" style="margin-top:12px"><button class="btn" type="button" data-act="clear">Borrar</button><button class="btn" type="button" data-act="skip-relator">Omitir</button><button class="btn primary" type="button" data-act="sign-relator">Firmar y continuar</button></div>`,
    confirm: () => {
      const pending = draft.routine === false || tpl.routine_requires_auth;
      return html`${closeButton}<h3>Confirmar AST/ART</h3>
      ${pending ? html`<div class="fx-banner warn">⚠️ <span>Quedará PENDIENTE DE AUTORIZACIÓN<small>Se avisará a prevención y al supervisor de la obra. No se inicia el trabajo hasta que uno de ellos lo autorice.</small></span></div>` : html`<div class="fx-banner ok">✅ <span>Quedará VIGENTE<small>Trabajo rutinario: se puede trabajar con estas medidas.</small></span></div>`}
      <dl class="kv"><dt>Obra</dt><dd>${state.sites.find((s) => s.id === draft.site_id)?.name}${draft.area ? ` · ${draft.area}` : ''}</dd><dt>Trabajo</dt><dd>${draft.topic}</dd>
        <dt>Pasos</dt><dd>${draft.steps.length} paso(s), ${draft.steps.reduce((n, s) => n + s.rows.length, 0)} peligro(s) controlado(s)</dd><dt>Personas</dt><dd>${draft.selected.map(nameOf).join(', ')}</dd></dl>
      ${gps.line()}
      <div class="actions"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn primary" type="button" data-act="save">Emitir AST</button></div>`;
    },
  };

  function paint() {
    mount(drawer, views[step]());
    pad = step === 'sign' || step === 'relator' ? createSigPad($('canvas', drawer)) : null;
  }
  // Lee del formulario lo escrito en los pasos (antes de cualquier cambio de pantalla).
  function readSteps() {
    if (step !== 'steps') return;
    draft.steps = $$('[data-step]', drawer).map((s) => ({
      text: $('[data-f="step"]', s).value.trim(),
      rows: $$('[data-row]', s).map((r) => Object.fromEntries(['hazard', 'risk', 'control', 'responsible'].map((f) => [f, $(`[data-f="${f}"]`, r).value.trim()]))),
    }));
  }
  function readInfo() {
    Object.assign(draft, {
      site_id: $('#a-site', drawer).value, area: $('#a-area', drawer).value.trim(), topic: $('#a-topic', drawer).value.trim(), description: $('#a-desc', drawer).value.trim(),
      activities: $$('[name="act"]:checked', drawer).map((i) => i.value), epp: $$('[name="epp"]:checked', drawer).map((i) => i.value),
      extra: Object.fromEntries($$('[data-extra]', drawer).map((i) => [i.dataset.extra, i.value.trim()]).filter(([, v]) => v)),
    });
    const r = $('[name="routine"]:checked', drawer)?.value;
    draft.routine = r === undefined ? null : r === '1';
  }
  const stepsProblem = () => {
    if (!draft.steps.length) return 'Agrega al menos un paso.';
    for (const [i, s] of draft.steps.entries()) {
      if (s.text.length < 3) return `Describe el paso ${i + 1}.`;
      if (!s.rows.length) return `El paso ${i + 1} no tiene peligros.`;
      for (const [j, r] of s.rows.entries()) {
        const w = `Paso ${i + 1}, fila ${j + 1}`;
        if (!r.hazard) return `${w}: falta el peligro.`;
        if (!r.risk) return `${w}: falta el riesgo.`;
        if (!r.control) return `${w}: falta la medida de control.`;
        if (tpl.require_responsible && !r.responsible) return `${w}: falta el responsable.`;
      }
    }
    return null;
  };

  drawer.addEventListener('input', (e) => {
    if (e.target.id === 'a-desc') { const n = e.target.value.trim().length; $('#a-count', drawer).textContent = `${n}/${tpl.min_description} caracteres mínimos${n >= tpl.min_description ? ' ✓' : ''}`; }
    if (e.target.id === 'c-find') filterPick(drawer, e.target.value);
  });
  drawer.addEventListener('change', (e) => {
    if (e.target.name === 'routine') {
      $('#a-rt-hint', drawer).textContent = e.target.value === '0' ? 'Trabajo no rutinario: usa el Asistente IA para completar peligros y controles. Quedará pendiente de autorización y se avisará a prevención y al supervisor de la obra.' : 'Rutinario: tarea habitual con procedimiento conocido.';
    }
    // Al elegir un peligro conocido se proponen su riesgo y sus controles (si aún están vacíos).
    if (e.target.matches('[data-f="hazard"]')) {
      const row = e.target.closest('[data-row]');
      const m = options.entries.find((x) => x.hazard === e.target.value);
      if (m) {
        if (!$('[data-f="risk"]', row).value) $('[data-f="risk"]', row).value = m.risk;
        if (!$('[data-f="control"]', row).value) $('[data-f="control"]', row).value = m.controls.join('; ');
      }
    }
    if (e.target.matches('[data-suggest]')) {
      const entry = options.entries[Number(e.target.value)];
      if (!entry) return;
      readSteps();
      const s = draft.steps[Number(e.target.dataset.suggest)];
      const blank = s.rows.findIndex((r) => !r.hazard && !r.risk && !r.control);
      const row = { hazard: entry.hazard, risk: entry.risk, control: entry.controls.join('; '), responsible: s.rows[0]?.responsible || '' };
      if (blank >= 0) s.rows[blank] = row; else s.rows.push(row);
      paint();
    }
  });

  drawer.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (step === 'info') {
      readInfo();
      if (!draft.topic) { toast('Indica el trabajo o tarea.', 'err'); return; }
      if (draft.description.length < tpl.min_description) { toast(`Describe en detalle el trabajo (mínimo ${tpl.min_description} caracteres).`, 'err'); return; }
      if (draft.routine === null) { toast('Indica si es un trabajo rutinario.', 'err'); return; }
      await loadOptions();
      step = 'steps';
    } else if (step === 'steps') {
      readSteps();
      const problem = stepsProblem();
      if (problem) { toast(problem, 'err'); return; }
      step = 'pick';
    } else if (step === 'pick') {
      draft.selected = $$('.pick input:checked', drawer).map((i) => i.value);
      if (draft.selected.length === 0) { toast('Elige a las personas que harán el trabajo.', 'err'); return; }
      const bad = draft.selected.map((id) => workers.find((w) => w.id === id)).filter((w) => w?.worst === 'rojo');
      if (bad.length) toast(`Ojo: ${bad.map((w) => w.full_name).join(', ')} tiene documentos vencidos o faltantes. Sin documentación al día no se aprueba un permiso de trabajo.`, 'err');
      draft.index = 0;
      step = 'sign';
    }
    paint();
  });

  drawer.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    const act = b?.dataset.act;
    if (!act) return;
    const si = Number(b.dataset.s);
    if (['add-step', 'rm-step', 'add-row', 'rm-row', 'up'].includes(act)) {
      readSteps();
      if (act === 'add-step') draft.steps.push({ text: '', rows: [{ hazard: '', risk: '', control: '', responsible: draft.steps.at(-1)?.rows[0]?.responsible ?? '' }] });
      if (act === 'rm-step') draft.steps.splice(si, 1);
      if (act === 'up' && si > 0) [draft.steps[si - 1], draft.steps[si]] = [draft.steps[si], draft.steps[si - 1]];
      if (act === 'add-row') draft.steps[si].rows.push({ hazard: '', risk: '', control: '', responsible: draft.steps[si].rows[0]?.responsible ?? '' });
      if (act === 'rm-row') draft.steps[si].rows.splice(Number(b.dataset.r), 1);
      paint();
      if (act === 'add-step') $$('[data-step]', drawer).at(-1)?.querySelector('[data-f="step"]').focus();
      return;
    }
    if (act === 'assist') {
      readSteps();
      await busy(b, async () => {
        try {
          const r = await api.post('/api/ast/assist', { site_id: draft.site_id, area: draft.area || undefined, task: draft.topic, description: draft.description, activities: draft.activities, responsible: state.me.full_name });
          const filled = draft.steps.some((s) => s.text || s.rows.some((x) => x.hazard || x.control));
          if (filled && !await ask(`Se agregarán ${r.steps.length} paso(s) propuestos a los que ya escribiste.`, { title: 'Propuesta del asistente', confirmLabel: 'Agregar' })) return;
          draft.steps = filled ? [...draft.steps.filter((s) => s.text || s.rows.some((x) => x.hazard)), ...r.steps] : r.steps;
          draft.activities = [...new Set([...draft.activities, ...r.activities.filter((a) => a !== 'general')])];
          draft.epp = [...new Set([...draft.epp, ...r.epp])];
          draft.ai_used = true;
          paint();
          toast(r.source === 'ia' ? 'Propuesta de la IA lista: revísala y ajústala.' : 'Propuesta lista desde la biblioteca y la IPER de la obra: revísala y ajústala.');
          for (const n of r.notes ?? []) toast(n);
        } catch (err) { showError(err); }
      });
      return;
    }
    if (act === 'back-info') { readSteps(); step = step === 'pick' ? 'steps' : 'info'; paint(); } else if (act === 'clear') pad.clear();
    else if (act === 'back-sign') {
      if (step === 'confirm') { draft.index = draft.selected.length - 1; step = 'sign'; } else if (draft.index > 0) draft.index -= 1; else step = 'pick';
      paint();
    } else if (act === 'sign-next') {
      if (pad.isEmpty()) { toast('Falta la firma.', 'err'); return; }
      draft.signatures[draft.selected[draft.index]] = pad.toDataURL();
      if (draft.index + 1 >= draft.selected.length) step = 'relator'; else draft.index += 1;
      paint();
    } else if (act === 'sign-relator' || act === 'skip-relator') {
      if (act === 'sign-relator' && pad.isEmpty()) { toast('Falta la firma o elige Omitir.', 'err'); return; }
      draft.relatorSignature = act === 'sign-relator' ? pad.toDataURL() : null;
      step = 'confirm';
      paint();
    } else if (act === 'save') {
      await busy(b, async () => {
        try {
          const now = new Date().toISOString();
          const body = {
            id: newId(), site_id: draft.site_id, kind: 'ast', topic: draft.topic, performed_at: now, relator_signature: draft.relatorSignature || undefined,
            attendees: draft.selected.map((worker_id) => ({ worker_id, signature: draft.signatures[worker_id], signed_at: now })),
            ast: { routine: draft.routine, description: draft.description, area: draft.area || undefined, activities: draft.activities, steps: draft.steps, epp: draft.epp, extra: draft.extra, ai_used: draft.ai_used },
            ...gps.fields(),
          };
          const res = await submit('/api/charlas', body, `AST: ${draft.topic}`);
          closeDrawer();
          if (res.queued) toast('Sin conexión: la AST quedó en el teléfono y se enviará sola. Recuerda que un trabajo no rutinario necesita autorización.');
          else toast(res.data.status === 'pendiente_autorizacion' ? 'AST emitida: PENDIENTE DE AUTORIZACIÓN. Se avisó a prevención y a la supervisión.' : 'AST vigente: se puede trabajar con estas medidas.');
          onDone();
        } catch (err) { showError(err); }
      });
    }
  });
  paint();
}
