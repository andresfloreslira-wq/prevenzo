import { $, $$, html, mount, fmtDateTime, newId } from '../util.js';
import { permitIcon, stepper } from '../approvals.js';
import { api, cachedGet } from '../api.js';
import { submit } from '../offline.js';
import { can, hasModule, state } from '../state.js';
import { formButtons } from '../forms-editor.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { createSigPad } from '../sigpad.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { areaDatalist, pageHead, siteOptions, siteParam } from './shared.js';
import { AST_CLASS, AST_STATUS, archiveList, ensureFieldStyles, locationForm, locationList, renderRepo } from './field-ui.js';

const STATUS = { solicitado: 'Por aprobar', aprobado: 'Aprobado', vigente: 'Vigente', vencido: 'Vencido sin cerrar', rechazado: 'Rechazado', cerrado: 'Cerrado', anulado: 'Anulado' };
const STATUS_CLASS = { solicitado: 'warn', aprobado: 'info', vigente: 'ok', vencido: 'crit', rechazado: 'mute', cerrado: 'mute', anulado: 'mute' };
const TABS = [['activos', 'Activos'], ['solicitado', 'Por aprobar'], ['todos', 'Todos'], ['repositorio', 'Repositorio']];
const EV_LABEL = { cambio_sector: 'Cambio de sector', checklist: 'Checklist llenado' };
const ANS = { si: 'Sí', no: 'No', na: 'N/A' };
let tab = 'activos';

export async function render(el) {
  ensureFieldStyles();
  const { permits } = await api.get(`/api/permits${siteParam()}`);
  const shown = tab === 'todos' ? permits : tab === 'activos' ? permits.filter((p) => ['vigente', 'aprobado', 'vencido'].includes(p.display_status)) : permits.filter((p) => p.display_status === tab);
  const pending = permits.filter((p) => p.display_status === 'solicitado').length;
  mount(el, html`
    ${pageHead('Permisos de trabajo', 'Altura, caliente, espacio confinado, eléctrico, excavación e izaje: verificación previa, mediciones, firmas y aprobación',
      can('permits.request') ? html`<button class="btn primary" id="pt-new" type="button">Solicitar permiso</button>` : '')}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}${k === 'solicitado' && pending ? html` <b class="pill warn">${pending}</b>` : ''}</button>`)}</div>
    ${tab === 'repositorio' ? html`<div id="pt-repo"><p class="empty">Cargando…</p></div>` : html`<div class="tw"><table><thead><tr><th>N°</th><th>Tipo</th><th>Trabajo</th><th>Horario</th><th>Ejecutantes</th><th>Estado</th></tr></thead><tbody>
      ${shown.map((p) => html`<tr tabindex="0" data-open data-permit="${p.id}"><td class="mono">${p.code}</td><td>${p.type_name}</td>
        <td>${p.description.slice(0, 90)}<div class="hint">${p.site_name}${p.area ? ` · ${p.area}` : ''} · ${p.requested_by_name}</div></td>
        <td class="mono">${fmtDateTime(p.starts_at)}<br>${fmtDateTime(p.ends_at)}</td><td class="num">${p.workers}</td>
        <td><span class="pill ${STATUS_CLASS[p.display_status]}">${STATUS[p.display_status]}</span></td></tr>`)}
      ${shown.length ? '' : html`<tr><td colspan="6" class="empty">No hay permisos en esta vista.</td></tr>`}
    </tbody></table></div>`}`);
  const reload = () => render(el).catch(showError);
  if (tab === 'repositorio') renderRepo($('#pt-repo', el), { entities: ['permit'], title: 'Repositorio de permisos de trabajo' }).catch(showError);
  $('#pt-new', el)?.addEventListener('click', () => openNew(reload));
  el.onclick = (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; reload(); return; }
    const row = e.target.closest('[data-permit]');
    if (row) openDetail(row.dataset.permit, reload);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-permit]')) e.target.click(); };
  const focus = new URLSearchParams(location.hash.split('?')[1] ?? '').get('p');
  if (focus) openDetail(focus, reload);
}

const itemLi = (c) => html`<li><span class="pill ${c.answer === 'si' ? 'ok' : c.answer === 'no' ? 'crit' : 'mute'}">${c.answer ? ANS[c.answer] : 'Sin responder'}</span> ${c.text}${c.required === false ? html`<span class="fx-badge">opcional</span>` : ''}
  ${c.choice ? html`<br><span class="hint">Opción: ${c.choice}</span>` : ''}${c.note ? html`<br><span class="hint">Nota: ${c.note}</span>` : ''}</li>`;

async function openDetail(id, onChange) {
  let p;
  let forms = [];
  try { p = await api.get(`/api/permits/${id}`); if (hasModule('formatos')) forms = (await cachedGet('/api/forms')).forms; } catch (err) { showError(err); return; }
  const approver = can('permits.approve');
  const mine = p.requested_by === state.me.id;
  const pending = p.status === 'solicitado';
  const canFill = pending && (mine || approver);
  const pdf = `/api/reports/permiso/${p.id}`;
  const drawer = openDrawer(html`${closeButton}
    <span class="pill ${STATUS_CLASS[p.display_status]}">${STATUS[p.display_status]}</span>
    <h3>${permitIcon(p.type, p.type_name)} ${p.type_name}</h3><div class="hint mono">${p.code}</div>
    ${['solicitado', 'aprobado', 'vigente'].includes(p.display_status) ? stepper(p.display_status === 'solicitado' ? (p.can_approve ? 3 : 2) : 4, { compact: true }) : ''}
    ${pending ? html`<div class="fx-banner ${p.can_approve ? 'ok' : 'warn'}">${p.can_approve ? '✅' : '⚠️'} <span>${p.can_approve ? 'Listo para aprobar' : 'Aún no se puede aprobar'}<small>Mientras no esté aprobado, este permiso no autoriza a iniciar el trabajo.</small></span></div>` : ''}
    ${p.display_status === 'vencido' ? html`<div class="banner" style="margin-top:10px">Terminó el horario autorizado. Ciérralo si el trabajo terminó, o detén el trabajo y solicita uno nuevo.</div>` : ''}
    ${pending || p.status === 'aprobado' ? html`<h2 class="fx-h">Requisitos para aprobar</h2><ul class="fx-req">${p.requirements.map((r) => html`<li class="${r.ok ? 'ok' : 'bad'}"><b>${r.ok ? '✔' : '✘'} ${r.label}</b>${r.details.map((d) => html`<small>${d}</small>`)}${(r.warnings ?? []).map((d) => html`<small>⚠️ ${d}</small>`)}</li>`)}</ul>` : ''}
    <dl class="kv"><dt>Obra</dt><dd>${p.site_name}${p.area ? ` · ${p.area}` : ''}</dd><dt>Horario</dt><dd>${fmtDateTime(p.starts_at)} a ${fmtDateTime(p.ends_at)}</dd>
      <dt>Trabajo</dt><dd>${p.description}</dd><dt>Solicitó</dt><dd>${p.requested_by_name}</dd><dt>Ubicación</dt><dd>${gpsLink(p)}</dd>${p.approved_by_name ? html`<dt>Aprobó</dt><dd>${p.approved_by_name} · ${fmtDateTime(p.approved_at)}</dd>` : ''}
      <dt>AST/ART</dt><dd>${p.ast ? html`<a href="#/charlas?c=${p.ast.id}">${p.ast.topic}</a> <span class="pill ${AST_CLASS[p.ast.status]}">${AST_STATUS[p.ast.status]}</span>${p.ast.linked ? '' : html` <span class="hint">(encontrada automáticamente)</span>`}` : p.requires_ast ? html`<span class="pill crit">Sin AST</span>` : 'No requerida'}
        ${canFill && p.requires_ast ? html`<br><button class="linkbtn" type="button" data-act="link-ast">Vincular otra AST</button>` : ''}</dd>
      <dt>Charla 5 min</dt><dd>${p.charlas?.length ? p.charlas.map((c) => html`<a href="#/charlas?c=${c.id}">${c.topic}</a> `) : p.requires_charla ? html`<span class="pill crit">Sin charla del día</span>` : 'No requerida'}</dd>
      ${p.note ? html`<dt>Observación</dt><dd>${p.note}</dd>` : ''}</dl>
    <div id="pt-box"></div>
    ${locationList(p.locations)}
    <h2 class="fx-h">Verificaciones previas</h2>
    <ul class="checklist">${p.checklist.map(itemLi)}</ul>
    ${p.sections.map((sec) => html`<h2 class="fx-h">${sec.name} <span class="fx-badge ${sec.required ? 'req' : ''}">${sec.required ? 'obligatorio' : 'opcional'}</span></h2>
      ${sec.items.some((i) => i.answer) ? html`<ul class="checklist">${sec.items.map(itemLi)}</ul>${sec.filled_by_name ? html`<p class="hint">Llenó: ${sec.filled_by_name} · ${fmtDateTime(sec.filled_at)}</p>` : ''}` : html`<p class="hint">Sin llenar.</p>`}
      ${canFill && !sec.retired ? html`<button class="btn small" type="button" data-act="fill" data-sec="${sec.id}">${sec.items.some((i) => i.answer) ? 'Corregir checklist' : 'Llenar checklist'}</button>` : ''}`)}
    ${p.measurement_defs.length ? html`<h2 class="fx-h">Mediciones</h2>
      <dl class="kv">${p.measurement_defs.map((d) => html`<dt>${d.label}</dt><dd class="mono">${p.measurements[d.id] ?? '—'} ${d.unit}</dd>`)}</dl>` : ''}
    <h2 class="fx-h">Ejecutantes</h2>
    <ul class="timeline">${p.workers.map((w) => html`<li><b>${w.full_name}</b> <span class="hint mono">${w.rut_fmt}</span>
      ${w.blockers.length ? html`<br><span class="pill crit">Sin documentación al día: ${w.blockers.join(', ')}</span>` : ''}
      ${w.warnings.length ? html`<br><span class="hint">Revisar: ${w.warnings.join(', ')}</span>` : ''}
      <br><img class="sigimg" src="${w.signature_png}" alt="Firma de ${w.full_name}"></li>`)}</ul>
    <form class="form" id="pt-act">
      ${(approver && pending) || ((mine || approver) && ['solicitado', 'aprobado'].includes(p.status)) ? html`<label for="pt-note">Nota u observación<input id="pt-note" maxlength="1000"></label>` : ''}
      <div class="actions">
        ${approver && pending ? html`<button class="btn primary" type="button" data-act="approve" ${p.can_approve ? '' : 'disabled'}>Aprobar</button><button class="btn danger" type="button" data-act="reject">Rechazar</button>` : ''}
        ${(mine || approver) && p.status === 'aprobado' ? html`<button class="btn primary" type="button" data-act="close">Cerrar: trabajo terminado</button>` : ''}
        ${can('permits.request') && ['solicitado', 'aprobado'].includes(p.status) ? html`<button class="btn" type="button" data-act="move">📍 Cambio de sector</button>` : ''}
        ${(mine || approver) && ['solicitado', 'aprobado'].includes(p.status) ? html`<button class="btn" type="button" data-act="cancel">Anular</button>` : ''}
        <a class="btn" href="${pdf}?print=1" target="_blank" rel="noopener">⬇️ Descargar PDF</a>
        <a class="btn small" href="${pdf}" target="_blank" rel="noopener">Ver para imprimir</a>
        ${formButtons(forms, { kind: 'permiso', permitType: p.type }, `permit=${p.id}`)}
      </div>
      ${!p.can_approve && approver && pending ? html`<p class="hint">No se puede aprobar mientras haya requisitos en rojo: sin la documentación al día, sin los checklists obligatorios o sin la AST del trabajo, prevención no puede dar el permiso.</p>` : ''}
    </form>
    <h2 class="fx-h">Historial</h2>
    <ul class="timeline">${p.events.map((ev) => html`<li><b>${STATUS[ev.to_status] ?? EV_LABEL[ev.to_status] ?? ev.to_status}</b> · ${ev.actor_name} · ${fmtDateTime(ev.at)}${ev.note ? html`<br>${ev.note}` : ''}</li>`)}</ul>
    ${archiveList(p.archive)}
    ${approver ? html`<div class="del-zone">${deleteButton('permiso', p.id, 'Eliminar permiso')}<span class="hint">Solo si se registró por error. Para dejarlo sin efecto, usa "Anular".</span></div>` : ''}`);
  const refresh = () => { onChange(); openDetail(id, onChange); };
  drawer.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-entity]');
    if (del) { deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: () => { closeDrawer(); onChange(); } }); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    const box = $('#pt-box', drawer);
    if (act === 'move') { locationForm(box, { url: `/api/permits/${p.id}/location`, sectors: state.areas ?? [], onDone: refresh }); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (act === 'fill') { fillSection(box, p, p.sections.find((x) => x.id === b.dataset.sec), refresh); box.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (act === 'link-ast') {
      const { asts } = await api.get(`/api/permits/ast-options?site=${p.site_id}&date=${toLocal(new Date(p.starts_at)).slice(0, 10)}`).catch((err) => { showError(err); return { asts: [] }; });
      mount(box, html`<form class="form fx-sec" id="ast-link"><b>AST/ART del trabajo</b>
        <select id="ast-sel"><option value="">Buscar automáticamente (AST vigente del equipo)</option>${asts.filter((x) => x.usable).map((x) => html`<option value="${x.id}" ${p.ast?.id === x.id && p.ast.linked ? 'selected' : ''}>${x.topic} · ${x.status_label} · ${x.conducted_by_name}</option>`)}</select>
        ${asts.length ? '' : html`<p class="hint">No hay AST de esta obra para el día. Emítela en Charlas y AST.</p>`}
        <div class="actions"><a class="btn" href="#/charlas">Ir a Charlas y AST</a><button class="btn primary" type="submit">Guardar</button></div></form>`);
      $('#ast-link', box).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { await api.post(`/api/permits/${p.id}/ast`, { ast_id: $('#ast-sel', box).value || null }); toast('AST vinculada.'); refresh(); } catch (err) { showError(err); }
      });
      return;
    }
    const note = $('#pt-note', drawer)?.value ?? '';
    if ((act === 'reject' || act === 'cancel') && !note.trim()) { toast('Indica el motivo en la nota.', 'err'); return; }
    await busy(b, async () => {
      try {
        await api.post(`/api/permits/${p.id}/${act}`, { note: note || undefined });
        toast({ approve: 'Permiso aprobado y archivado en el repositorio.', reject: 'Permiso rechazado.', close: 'Permiso cerrado y archivado.', cancel: 'Permiso anulado.' }[act]);
        closeDrawer(); onChange();
      } catch (err) { showError(err); }
    });
  });
}

// Preguntas de un checklist con Sí / No / N/A, opciones predefinidas y nota.
const qaItem = (c, prefix, value = {}) => html`<div class="qa" data-item="${c.id}"><div class="q">${c.text}<span class="fx-badge ${c.required === false ? '' : 'req'}">${c.required === false ? 'opcional' : 'obligatorio'}</span></div>
  <div class="seg">${[['si', 'Sí'], ['no', 'No'], ...(c.allow_na === false ? [] : [['na', 'No aplica']])].map(([v, l]) => html`<label class="${v === 'no' ? 'no' : ''}"><input type="radio" name="${prefix}-${c.id}" value="${v}" ${value.answer === v ? 'checked' : ''}>${l}</label>`)}</div>
  <div class="fx-qa-x">${c.options?.length ? html`<select data-choice aria-label="Opción"><option value="">Opción (si corresponde)…</option>${c.options.map((o) => html`<option ${value.choice === o ? 'selected' : ''}>${o}</option>`)}</select>` : ''}
  <input data-note maxlength="300" placeholder="Nota (opcional)" value="${value.note ?? ''}" aria-label="Nota"></div></div>`;
const readQa = (root, prefix) => Object.fromEntries($$('[data-item]', root).map((q) => {
  const answer = $(`input[name="${prefix}-${q.dataset.item}"]:checked`, q)?.value;
  const choice = $('[data-choice]', q)?.value || undefined;
  const note = $('[data-note]', q)?.value.trim() || undefined;
  return [q.dataset.item, answer || choice || note ? { answer: answer ?? null, choice, note } : null];
}).filter(([, v]) => v));

function fillSection(box, p, sec, onDone) {
  mount(box, html`<form class="form fx-sec" id="sec-f"><b>${sec.name}</b> <span class="fx-badge ${sec.required ? 'req' : ''}">${sec.required ? 'obligatorio' : 'opcional'}</span>
    ${sec.items.map((c) => qaItem(c, 'sx', c))}
    <div class="actions"><button class="btn" type="button" data-sec-cancel>Cancelar</button><button class="btn primary" type="submit">Guardar checklist</button></div></form>`);
  $('[data-sec-cancel]', box).addEventListener('click', () => { box.innerHTML = ''; });
  $('#sec-f', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type=submit]', box), async () => {
      try {
        const r = await api.put(`/api/permits/${p.id}/sections/${sec.id}`, { answers: readQa(box, 'sx') });
        toast(r.blockers.length ? `Guardado, pero bloquea la aprobación: ${r.blockers[0]}` : 'Checklist guardado.', r.blockers.length ? 'err' : '');
        onDone();
      } catch (err) { showError(err); }
    });
  });
}

const toLocal = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Flujo en pasos: datos → verificaciones y mediciones → ejecutantes → firmas → confirmación.
async function openNew(onDone) {
  let types; let workers;
  try {
    [{ types }, { workers }] = await Promise.all([cachedGet('/api/permit-types'), cachedGet('/api/workers')]);
  } catch (err) { showError(err); return; }
  const now = new Date();
  const draft = { type: types.altura ? 'altura' : Object.keys(types)[0], site_id: state.siteFilter || state.sites.find((s) => s.active)?.id, area: '', description: '',
    starts_at: toLocal(now), ends_at: toLocal(new Date(now.getTime() + 8 * 3600000)), checklist: {}, sections: {}, measurements: {}, selected: [], signatures: {}, index: 0, ast_id: '' };
  let asts = [];
  let pre = { charlas: [], ast_worker_ids: [], charla_worker_ids: [] };
  const loadAsts = async () => {
    try {
      const r = draft.site_id ? await api.get(`/api/permits/ast-options?site=${draft.site_id}&type=${encodeURIComponent(draft.type ?? '')}`) : { asts: [] };
      asts = r.asts; pre = { charlas: r.charlas ?? [], ast_worker_ids: r.ast_worker_ids ?? [], charla_worker_ids: r.charla_worker_ids ?? [] };
    } catch { asts = []; }
  };
  // Requisitos de terreno por ejecutante: en la AST del día (o en la elegida) y con la charla de 5 minutos firmada.
  const inAst = (id) => (draft.ast_id ? (asts.find((a) => a.id === draft.ast_id)?.worker_ids ?? []).includes(id) : pre.ast_worker_ids.includes(id));
  const inCharla = (id) => pre.charla_worker_ids.includes(id);
  const needAst = () => type().requiresAst !== false;
  const needCharla = () => type().requiresCharla !== false;
  await loadAsts();
  let step = 'info';
  let pad = null;
  const drawer = openDrawer(html``);
  const gps = startGps(drawer);
  const nameOf = (id) => workers.find((w) => w.id === id)?.full_name ?? '';
  const type = () => types[draft.type];

  const views = {
    info: () => html`${closeButton}<h3>Solicitar permiso de trabajo</h3>
      <form class="form" id="step-form">
        <label for="p-type">Tipo de trabajo<select id="p-type">${Object.entries(types).map(([k, t]) => html`<option value="${k}" ${draft.type === k ? 'selected' : ''}>${t.name}</option>`)}</select></label>
        <div class="row2"><label for="p-site">Obra<select id="p-site">${siteOptions(draft.site_id)}</select></label>
        <label for="p-area">Área o lugar exacto<input id="p-area" maxlength="200" value="${draft.area}" list="areas-list"></label></div>${areaDatalist()}
        <label for="p-desc">Trabajo a realizar<textarea id="p-desc" required maxlength="2000" placeholder="Qué se hará, con qué equipos">${draft.description}</textarea></label>
        <label for="p-ast">AST/ART del trabajo${type().requiresAst === false ? ' (no exigida para este tipo)' : ''}<select id="p-ast"><option value="">Buscar automáticamente la AST vigente del equipo</option>${asts.filter((a) => a.usable).map((a) => html`<option value="${a.id}" ${draft.ast_id === a.id ? 'selected' : ''}>${a.topic} · ${a.status_label}</option>`)}</select></label>
        <p class="hint" id="p-ast-hint">Para solicitar el permiso, los ejecutantes deben estar en la <b>AST del trabajo</b> y haber firmado la <b>charla de 5 minutos</b> de hoy en esta obra.
          ${!asts.length && needAst() ? html`<br>⚠️ Aún no hay AST hoy en esta obra.` : ''}${!pre.charlas.length && needCharla() ? html`<br>⚠️ Aún no hay charla de 5 minutos hoy en esta obra.` : ''}
          ${(!asts.length && needAst()) || (!pre.charlas.length && needCharla()) ? html`<br><a href="#/charlas">Ir a Charlas y AST</a>` : ''}</p>
        <div class="row2"><label for="p-start">Inicio<input id="p-start" type="datetime-local" required value="${draft.starts_at}"></label>
        <label for="p-end">Término (máx. 12 h)<input id="p-end" type="datetime-local" required value="${draft.ends_at}"></label></div>
        <button class="btn primary" type="submit">Siguiente: verificaciones</button>
      </form>`,
    check: () => html`${closeButton}<h3>${type().name}: verificaciones</h3>
      <p class="hint">Las obligatorias deben cumplirse (Sí) o no aplicar. Si algo obligatorio no se cumple, corrígelo antes de solicitar el permiso.</p>
      <form class="form" id="step-form">
        <div id="p-main">${type().checklist.map((c) => qaItem(c, 'c', draft.checklist[c.id] ?? {}))}</div>
        ${type().sections.map((sec) => html`<div class="fx-sec" data-section="${sec.id}"><b>${sec.name}</b> <span class="fx-badge ${sec.required ? 'req' : ''}">${sec.required ? 'obligatorio' : 'opcional'}</span>
          <p class="hint">${sec.required ? 'Puedes llenarlo ahora o después, pero el permiso no se aprueba sin él.' : 'Opcional.'}</p>
          ${sec.items.map((c) => qaItem(c, `s_${sec.id}`, draft.sections[sec.id]?.[c.id] ?? {}))}</div>`)}
        ${type().measurements.length ? html`<h2 class="hint" style="margin:8px 0 0;text-transform:uppercase;letter-spacing:.08em">Mediciones de gases</h2>
          ${type().measurements.map((m) => html`<label for="m-${m.id}">${m.label} (${m.unit}) · permitido ${m.min !== undefined ? `${m.min} a ` : 'hasta '}${m.max}${m.optional ? ' · si aplica' : ''}<input id="m-${m.id}" type="number" step="0.1" ${m.optional ? '' : 'required'} value="${draft.measurements[m.id] ?? ''}"></label>`)}` : ''}
        <div class="actions"><button class="btn" type="button" data-act="back-info">Volver</button><button class="btn primary" type="submit">Siguiente: ejecutantes</button></div>
      </form>`,
    pick: () => html`${closeButton}<h3>Ejecutantes</h3>
      <form class="form" id="step-form">
        <input id="w-find" type="search" placeholder="Buscar trabajador" aria-label="Buscar trabajador">
        <div class="pick">${[...workers].sort((a, b) => (b.site_id === draft.site_id) - (a.site_id === draft.site_id) || a.full_name.localeCompare(b.full_name)).map((w) => html`<label data-name="${w.full_name.toLowerCase()}">
          <input type="checkbox" value="${w.id}" ${draft.selected.includes(w.id) ? 'checked' : ''}> <span>${w.full_name}<br><span class="hint">${w.job_title ?? ''}${w.worst !== 'verde' ? ` · ${w.worst === 'rojo' ? '⚠️ documentos vencidos o faltantes' : 'documentos por vencer'}` : ''}</span>
          <br>${needAst() ? html`<span class="pill ${inAst(w.id) ? 'ok' : 'crit'}">${inAst(w.id) ? '✔' : '✘'} AST</span> ` : ''}${needCharla() ? html`<span class="pill ${inCharla(w.id) ? 'ok' : 'crit'}">${inCharla(w.id) ? '✔' : '✘'} Charla 5 min</span>` : ''}</span></label>`)}</div>
        <p class="hint">Solo pueden ir en el permiso quienes estén en la AST del trabajo y hayan firmado la charla de 5 minutos de hoy.</p>
        <div class="actions"><button class="btn" type="button" data-act="back-check">Volver</button><button class="btn primary" type="submit">Siguiente: firmas</button></div>
      </form>`,
    sign: () => html`${closeButton}<h3>Firma de ejecutantes</h3>
      <p><b>${nameOf(draft.selected[draft.index])}</b><br><span class="hint">Persona ${draft.index + 1} de ${draft.selected.length}. Al firmar declara conocer los riesgos y las medidas de control.</span></p>
      <div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div>
      <div class="actions" style="margin-top:12px"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn" type="button" data-act="clear">Borrar</button><button class="btn primary" type="button" data-act="sign-next">Firmar y continuar</button></div>`,
    confirm: () => html`${closeButton}<h3>Confirmar solicitud</h3>
      <dl class="kv"><dt>Tipo</dt><dd>${type().name}</dd><dt>Obra</dt><dd>${state.sites.find((s) => s.id === draft.site_id)?.name}${draft.area ? ` · ${draft.area}` : ''}</dd>
        <dt>Horario</dt><dd>${fmtDateTime(new Date(draft.starts_at).toISOString())} a ${fmtDateTime(new Date(draft.ends_at).toISOString())}</dd><dt>Ejecutantes</dt><dd>${draft.selected.map(nameOf).join(', ')}</dd></dl>
      ${gps.line()}
      <p class="hint">Quedará "Por aprobar" y le llegará, junto con la AST y la charla del día, a quien revisa y autoriza (supervisor, coordinador o prevención). Prevención siempre lo ve. Se autoriza solo con los checklists obligatorios conformes, la documentación de los ejecutantes al día, la AST vigente o autorizada y la charla de 5 minutos firmada.</p>
      <div class="actions"><button class="btn" type="button" data-act="back-sign">Volver</button><button class="btn primary" type="button" data-act="save">Enviar solicitud</button></div>`,
  };
  function paint() { mount(drawer, views[step]()); pad = step === 'sign' ? createSigPad($('canvas', drawer)) : null; }

  drawer.addEventListener('change', async (e) => {
    if (e.target.id !== 'p-site' && e.target.id !== 'p-type') return;
    Object.assign(draft, { type: $('#p-type', drawer).value, site_id: $('#p-site', drawer).value, area: $('#p-area', drawer).value, description: $('#p-desc', drawer).value.trim(),
      starts_at: $('#p-start', drawer).value, ends_at: $('#p-end', drawer).value, ast_id: '' });
    if (e.target.id === 'p-site') await loadAsts();
    paint();
  });
  drawer.addEventListener('input', (e) => {
    if (e.target.id !== 'w-find') return;
    const term = e.target.value.trim().toLowerCase();
    drawer.querySelectorAll('.pick label').forEach((l) => { l.hidden = term !== '' && !l.dataset.name.includes(term); });
  });
  drawer.addEventListener('submit', (e) => {
    e.preventDefault();
    if (step === 'info') {
      Object.assign(draft, { type: $('#p-type', drawer).value, site_id: $('#p-site', drawer).value, area: $('#p-area', drawer).value, description: $('#p-desc', drawer).value.trim(),
        starts_at: $('#p-start', drawer).value, ends_at: $('#p-end', drawer).value, ast_id: $('#p-ast', drawer).value });
      const hours = (new Date(draft.ends_at) - new Date(draft.starts_at)) / 3600000;
      if (!(hours > 0 && hours <= 12)) { toast('El horario debe durar entre unos minutos y 12 horas.', 'err'); return; }
      step = 'check';
    } else if (step === 'check') {
      draft.checklist = readQa($('#p-main', drawer), 'c');
      for (const c of type().checklist) {
        const v = draft.checklist[c.id]?.answer;
        if (!v && c.required !== false) { toast(`Responde "${c.text}".`, 'err'); return; }
        if (v === 'no' && c.required !== false) { toast(`No se cumple: "${c.text}". Corrígelo antes de solicitar.`, 'err'); return; }
      }
      draft.sections = Object.fromEntries($$('[data-section]', drawer).map((x) => [x.dataset.section, readQa(x, `s_${x.dataset.section}`)]).filter(([, v]) => Object.keys(v).length));
      for (const m of type().measurements) {
        const v = $(`#m-${m.id}`, drawer).value;
        draft.measurements[m.id] = v;
        const n = Number(v);
        if (v !== '' && ((m.min !== undefined && n < m.min) || n > m.max)) { toast(`${m.label} fuera de rango: no se puede trabajar en esas condiciones.`, 'err'); return; }
      }
      step = 'pick';
    } else if (step === 'pick') {
      draft.selected = [...drawer.querySelectorAll('.pick input:checked')].map((i) => i.value);
      if (!draft.selected.length) { toast('Elige al menos un ejecutante.', 'err'); return; }
      const faltan = draft.selected.flatMap((id) => [...(needAst() && !inAst(id) ? [`${nameOf(id)}: no está en la AST del día`] : []), ...(needCharla() && !inCharla(id) ? [`${nameOf(id)}: no firmó la charla de 5 minutos`] : [])]);
      if (faltan.length) { toast(`No se puede solicitar todavía. ${faltan.join(' · ')}. Regístralo en Charlas y AST.`, 'err'); return; }
      draft.index = 0;
      step = 'sign';
    }
    paint();
  });
  drawer.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'back-info') { step = 'info'; paint(); }
    else if (act === 'back-check') { step = 'check'; paint(); }
    else if (act === 'clear') pad.clear();
    else if (act === 'back-sign') {
      if (step === 'confirm') { draft.index = draft.selected.length - 1; step = 'sign'; } else if (draft.index > 0) draft.index -= 1; else step = 'pick';
      paint();
    } else if (act === 'sign-next') {
      if (pad.isEmpty()) { toast('Falta la firma.', 'err'); return; }
      draft.signatures[draft.selected[draft.index]] = pad.toDataURL();
      if (draft.index + 1 >= draft.selected.length) step = 'confirm'; else draft.index += 1;
      paint();
    } else if (act === 'save') {
      await busy(e.target.closest('button'), async () => {
        try {
          const body = {
            id: newId(), type: draft.type, site_id: draft.site_id, area: draft.area || undefined, description: draft.description,
            starts_at: new Date(draft.starts_at).toISOString(), ends_at: new Date(draft.ends_at).toISOString(), checklist: draft.checklist, sections: draft.sections, measurements: draft.measurements,
            ast_id: draft.ast_id || undefined,
            workers: draft.selected.map((worker_id) => ({ worker_id, signature: draft.signatures[worker_id] })), ...gps.fields(),
          };
          const res = await submit('/api/permits', body, `Permiso: ${type().name}`);
          closeDrawer();
          toast(res.queued ? 'Sin conexión: la solicitud se enviará sola al volver la señal.' : `Permiso ${res.data.code} solicitado. Queda por aprobar.`);
          onDone();
        } catch (err) { showError(err); }
      });
    }
  });
  paint();
}
