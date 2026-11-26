import { $, $$, html, mount, SEVERITY, fmtDate, fmtDateTime, newId, todayISO } from '../util.js';
import { api, cachedGet } from '../api.js';
import { submit } from '../offline.js';
import { can, hasModule, state } from '../state.js';
import { formButtons } from '../forms-editor.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { photosFromInput } from '../img.js';
import { areaDatalist, pageHead, photoField, siteOptions, userOptions } from './shared.js';
import { openFinding } from './hallazgos.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { createSigPad } from '../sigpad.js';

let tab = 'programada';

export async function render(el) {
  mount(el, html`
    ${pageHead('Checklist en terreno', 'Todos los checklists en un solo lugar: cada uno lo hacen los cargos asignados y cada "no cumple" genera un hallazgo', can('inspections.write') ? html`<button class="btn primary" id="new-insp" type="button">Hacer checklist</button>` : '')}
    <div class="tabs" role="tablist">
      ${[['programada', 'Programadas'], ['realizada', 'Realizadas']].map(([k, v]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${v}</button>`)}
    </div>
    <div id="insp-list"><p class="empty">Cargando…</p></div>`);
  const reload = () => render(el).catch(showError); // vuelve a dibujar también las pestañas
  $('#new-insp')?.addEventListener('click', () => openNew(reload));
  el.onclick = (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; render(el); return; }
    const del = e.target.closest('[data-del-entity]');
    if (del) { e.stopPropagation(); deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: reload }); return; }
    const run = e.target.closest('[data-run]');
    if (run) { openChecklist({ inspectionId: run.dataset.run, siteId: run.dataset.site, templateId: run.dataset.template }, reload); return; }
    const row = e.target.closest('[data-insp]');
    if (row) openDetail(row.dataset.insp, reload);
  };
  await load();
}

async function load() {
  const params = new URLSearchParams({ status: tab });
  if (state.siteFilter) params.set('site', state.siteFilter);
  const { inspections } = await api.get(`/api/inspections?${params}`);
  const box = $('#insp-list');
  if (!box) return;
  mount(box, html`<div class="tw"><table><thead><tr><th>${tab === 'programada' ? 'Fecha programada' : 'Realizada'}</th><th>Checklist</th><th>Obra</th><th>Realizó</th><th>${tab === 'programada' ? '' : 'No cumple'}</th></tr></thead><tbody>
    ${inspections.map((i) => html`<tr ${tab === 'realizada' ? html`tabindex="0" data-open data-insp="${i.id}"` : ''}>
      <td class="mono">${tab === 'programada' ? fmtDate(i.scheduled_for) : fmtDateTime(i.performed_at)}${i.overdue ? html` <span class="pill crit">atrasada</span>` : ''}</td>
      <td>${i.template_name}</td><td>${i.site_name}</td><td>${i.inspector_name}</td>
      <td>${tab === 'programada' ? (can('inspections.write') ? html`<button class="btn small primary" type="button" data-run="${i.id}" data-site="${i.site_id}" data-template="${i.template_id ?? ''}">Realizar</button> ${deleteButton('inspeccion', i.id, 'Quitar')}` : '') : html`<span class="pill ${i.non_compliant ? 'warn' : 'ok'}">${i.non_compliant}</span>`}</td></tr>`)}
    ${inspections.length ? '' : html`<tr><td colspan="5" class="empty">${tab === 'programada' ? 'No hay inspecciones programadas.' : 'Aún no hay inspecciones realizadas.'}</td></tr>`}
  </tbody></table></div>`);
}

async function openDetail(id, onChange = () => {}) {
  let insp;
  let forms = [];
  try {
    insp = await api.get(`/api/inspections/${id}`);
    if (hasModule('formatos') && insp.status === 'realizada') forms = (await cachedGet('/api/forms')).forms;
  } catch (err) { showError(err); return; }
  const byId = new Map((insp.answers ?? []).map((a) => [a.item_id, a]));
  const drawer = openDrawer(html`
    ${closeButton}<h3>${insp.template_name}</h3>
    <div class="hint">${insp.site_name} · ${fmtDateTime(insp.performed_at)} · ${insp.inspector_name}</div>
    <p>${gpsLink(insp)}</p>
    ${(insp.fields ?? []).some((f) => insp.extra?.[f.k]) ? html`<dl class="x-data">${insp.fields.filter((f) => insp.extra?.[f.k]).map((f) => html`<div><dt>${f.label}</dt>
      <dd>${f.type === 'signature' ? html`<img src="${insp.extra[f.k]}" alt="Firma" style="height:54px;max-width:100%">` : insp.extra[f.k]}</dd></div>`)}</dl>` : ''}
    <ul class="timeline">${insp.items.map((it) => {
      const a = byId.get(it.id);
      return html`<li><b>${it.text}</b><br><span class="pill ${a?.result === 'no_cumple' ? 'crit' : a?.result === 'cumple' ? 'ok' : 'mute'}">${{ cumple: 'Cumple', no_cumple: 'No cumple', na: 'No aplica' }[a?.result] ?? '—'}</span>
        ${a?.note ? html` ${a.note}` : ''} ${a?.finding_id ? html`<button class="linkbtn" type="button" data-finding="${a.finding_id}">Ver hallazgo</button>` : ''}</li>`;
    })}</ul>
    ${insp.status === 'realizada' ? html`<div class="actions"><a class="btn small" href="/api/reports/inspeccion/${insp.id}" target="_blank" rel="noopener">Registro para imprimir</a></div>` : ''}
    ${formButtons(forms, { kind: 'inspeccion', templateId: insp.template_id }, `inspection=${insp.id}`)}
    ${can('inspections.write') ? html`<div class="del-zone">${deleteButton('inspeccion', insp.id, 'Eliminar inspección')}<span class="hint">Los hallazgos que generó no se borran.</span></div>` : ''}`);
  drawer.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-entity]');
    if (del) { deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: () => { closeDrawer(); onChange(); } }); return; }
    const f = e.target.closest('[data-finding]'); if (f) openFinding(f.dataset.finding);
  });
}

async function openNew(onDone) {
  let templates;
  try { templates = (await api.get('/api/templates')).templates.filter((t) => t.allowed !== false); } catch (err) { showError(err); return; }
  if (templates.length === 0) { toast('Tu cargo no tiene checklists asignados. Pídelo a prevención.', 'err'); return; }
  const drawer = openDrawer(html`
    ${closeButton}<h3>Hacer checklist</h3>
    <form class="form" id="start-form">
      <label for="s-site">Obra<select id="s-site" required>${siteOptions(state.siteFilter)}</select></label>
      <label for="s-tpl">Checklist<select id="s-tpl">${templates.map((t) => html`<option value="${t.id}">${t.name} (${t.items.length} puntos)</option>`)}</select></label>
      <div class="seg"><label><input type="radio" name="mode" value="now" checked>Realizar ahora</label><label><input type="radio" name="mode" value="plan">Programar</label></div>
      <label for="s-date" id="s-date-wrap" hidden>Fecha<input id="s-date" type="date" value="${todayISO()}"></label>
      <button class="btn primary" type="submit">Continuar</button>
    </form>`);
  drawer.addEventListener('change', (e) => { if (e.target.name === 'mode') $('#s-date-wrap', drawer).hidden = e.target.value !== 'plan'; });
  $('#start-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const siteId = $('#s-site', drawer).value;
    const templateId = $('#s-tpl', drawer).value;
    if ($('input[name="mode"]:checked', drawer).value === 'now') { openChecklist({ siteId, templateId }, onDone); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        await api.post('/api/inspections', { id: newId(), site_id: siteId, template_id: templateId, scheduled_for: $('#s-date', drawer).value });
        closeDrawer();
        toast('Inspección programada.');
        tab = 'programada';
        onDone();
      } catch (err) { showError(err); }
    });
  });
}

async function openChecklist({ inspectionId = null, siteId, templateId }, onDone) {
  let template;
  try {
    const { templates } = await cachedGet('/api/templates');
    template = templates.find((t) => t.id === templateId);
    if (!template && inspectionId) {
      const insp = await api.get(`/api/inspections/${inspectionId}`);
      template = { id: insp.template_id, name: insp.template_name, items: insp.items, fields: insp.fields };
    }
  } catch (err) { showError(err); return; }
  if (!template) { toast('No se encontró la plantilla.', 'err'); return; }
  const site = state.sites.find((s) => s.id === siteId);

  // Datos que pide el checklist además de sus preguntas: los cortos van arriba; observaciones, resultado y firma, al final.
  const fields = template.fields ?? [];
  const memoKey = `pz-x-${template.id}`;
  let memo = {};
  try { memo = JSON.parse(localStorage.getItem(memoKey) ?? '{}') ?? {}; } catch { /* sin memoria en este navegador */ }
  const req = (f) => (f.required ? html` <span class="x-req" title="Obligatorio">*</span>` : '');
  const fieldHtml = (f) => (f.type === 'select'
    ? html`<fieldset class="x-f" data-x="${f.k}"><legend>${f.label}${req(f)}</legend>${f.options.map((o) => html`<label class="chk"><input type="radio" name="x-${f.k}" value="${o}"> ${o}</label>`)}</fieldset>`
    : f.type === 'signature'
      ? html`<div class="field x-f" data-x="${f.k}"><span>${f.label}${req(f)}</span><div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div><button class="linkbtn" type="button" data-x-clear="${f.k}">Borrar firma</button></div>`
      : f.type === 'textarea'
        ? html`<label class="x-f" data-x="${f.k}" for="x-${f.k}">${f.label}${req(f)}<textarea id="x-${f.k}" maxlength="2000"></textarea></label>`
        : html`<label class="x-f" data-x="${f.k}" for="x-${f.k}">${f.label}${req(f)}<input id="x-${f.k}" maxlength="200" ${f.type === 'number' ? html`inputmode="decimal"` : ''} value="${f.type === 'text' ? memo[f.k] ?? '' : ''}" autocomplete="off"></label>`);
  const top = fields.filter((f) => ['text', 'number'].includes(f.type));
  const LAST = ['textarea', 'select', 'signature'];
  const bottom = fields.filter((f) => LAST.includes(f.type)).sort((a, b) => LAST.indexOf(a.type) - LAST.indexOf(b.type));

  const drawer = openDrawer(html`
    ${closeButton}<h3>${template.name}</h3><div class="hint">${site?.name ?? ''}</div>
    <div class="chk-rail" aria-live="polite">
      <div class="chk-n"><span><b id="chk-done">0</b> de ${template.items.length} respondidas<span id="chk-bad"></span></span><button class="linkbtn" type="button" id="chk-next">Ir al pendiente ↓</button></div>
      <div class="chk-ticks" aria-hidden="true">${template.items.map(() => html`<i></i>`)}</div>
    </div>
    <form class="form" id="check-form">
      ${top.length ? html`<div class="x-box"><h4>Datos del registro</h4>${top.map(fieldHtml)}</div>` : ''}
      ${template.items.map((it, n) => html`<div class="qa" data-item="${it.id}">
        <div class="q"><span class="qn">${n + 1}</span><span>${it.text}</span></div>
        <div class="seg">
          <label><input type="radio" name="r-${it.id}" value="cumple">Cumple</label>
          <label class="no"><input type="radio" name="r-${it.id}" value="no_cumple">No cumple</label>
          <label><input type="radio" name="r-${it.id}" value="na">No aplica</label>
        </div>
        <div class="form" data-extra hidden style="margin:0">
          <label for="note-${it.id}">Qué se observó<textarea id="note-${it.id}" maxlength="1000"></textarea></label>
          <label for="area-${it.id}">Área o zona<input id="area-${it.id}" maxlength="200" placeholder="Ej. Molienda" list="areas-list"></label>
          <div class="row2">
            <label for="sev-${it.id}">Criticidad<select id="sev-${it.id}">${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${k === it.severity ? 'selected' : ''}>${v}</option>`)}</select></label>
            <label for="usr-${it.id}">Responsable<select id="usr-${it.id}"><option value="">Sin asignar</option>${userOptions()}</select></label>
          </div>
          ${photoField(`ph-${it.id}`, 'Foto')}
        </div>
      </div>`)}
      ${areaDatalist()}
      ${bottom.length ? html`<div class="x-box"><h4>Para terminar</h4>${bottom.map(fieldHtml)}</div>` : ''}
      <div class="chk-save">
        <div data-gps-slot></div>
        <button class="btn primary" type="submit" id="chk-submit">Guardar inspección</button>
      </div>
    </form>`);

  // Firmas: el lienzo se prepara con el panel ya en pantalla.
  const pads = new Map(fields.filter((f) => f.type === 'signature').map((f) => [f.k, createSigPad($(`[data-x="${f.k}"] canvas`, drawer))]));
  drawer.addEventListener('click', (e) => { const k = e.target.closest('[data-x-clear]')?.dataset.xClear; if (k) pads.get(k)?.clear(); });
  const readExtra = () => {
    const extra = {};
    for (const f of fields) {
      const v = f.type === 'signature' ? (pads.get(f.k).isEmpty() ? '' : pads.get(f.k).toDataURL())
        : f.type === 'select' ? $(`input[name="x-${f.k}"]:checked`, drawer)?.value ?? '' : $(`#x-${f.k}`, drawer).value.trim();
      if (v) extra[f.k] = v;
    }
    return extra;
  };

  // GPS de la inspección (lo heredan sus hallazgos y fotos); sin GPS se guarda igual.
  const gps = startGps(drawer);
  mount($('[data-gps-slot]', drawer), gps.line());

  // Cinta de avance: una marca por punto (verde cumple, rojo no cumple, gris no aplica) y cuántos faltan.
  const cards = $$('.qa', drawer);
  const ticks = $$('.chk-ticks i', drawer);
  const pending = () => cards.filter((c) => !c.querySelector('input[type="radio"]:checked'));
  const refresh = () => {
    let bad = 0;
    cards.forEach((c, i) => {
      const v = c.querySelector('input[type="radio"]:checked')?.value;
      ticks[i].className = v === 'cumple' ? 'ok' : v === 'no_cumple' ? 'no' : v === 'na' ? 'na' : '';
      c.classList.toggle('done', Boolean(v));
      if (v) c.classList.remove('miss');
      if (v === 'no_cumple') bad += 1;
    });
    const left = pending().length;
    $('#chk-done', drawer).textContent = String(cards.length - left);
    $('#chk-bad', drawer).textContent = bad ? ` · ${bad} no cumple` : '';
    $('#chk-next', drawer).hidden = left === 0;
    $('#chk-submit', drawer).textContent = left ? `Guardar inspección (faltan ${left})` : 'Guardar inspección';
  };
  const goPending = (mark) => {
    const list = pending();
    if (mark) list.forEach((c) => c.classList.add('miss'));
    list[0]?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  $('#chk-next', drawer).addEventListener('click', () => goPending(false));
  refresh();

  drawer.addEventListener('change', (e) => {
    if (!e.target.name?.startsWith('r-')) return;
    e.target.closest('.qa').querySelector('[data-extra]').hidden = e.target.value !== 'no_cumple';
    refresh();
  });

  $('#check-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const missing = template.items.filter((it) => !$(`input[name="r-${it.id}"]:checked`, drawer));
    if (missing.length) { goPending(true); toast(`Faltan ${missing.length} punto(s) por responder: quedaron marcados en rojo.`, 'err'); return; }
    const extra = readExtra();
    const lacking = fields.filter((f) => f.required && !extra[f.k]);
    $$('.x-f', drawer).forEach((n) => n.classList.toggle('miss', lacking.some((f) => f.k === n.dataset.x)));
    if (lacking.length) {
      $(`[data-x="${lacking[0].k}"]`, drawer).scrollIntoView({ block: 'center' });
      toast(`Falta completar: ${lacking.map((f) => f.label).join(', ')}.`, 'err');
      return;
    }
    // Lo que no cambia de un día a otro (patente, RUT) queda recordado en este teléfono para la próxima vez.
    try { localStorage.setItem(memoKey, JSON.stringify(Object.fromEntries(fields.filter((f) => f.type === 'text' && extra[f.k]).map((f) => [f.k, extra[f.k]])))); } catch { /* sin memoria */ }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const answers = [];
        for (const it of template.items) {
          const result = $(`input[name="r-${it.id}"]:checked`, drawer).value;
          const answer = { item_id: it.id, result };
          if (result === 'no_cumple') {
            answer.note = $(`#note-${it.id}`, drawer).value;
            answer.severity = $(`#sev-${it.id}`, drawer).value;
            answer.assignee_id = $(`#usr-${it.id}`, drawer).value || undefined;
            answer.area = $(`#area-${it.id}`, drawer).value;
            answer.photos = await photosFromInput($(`#ph-${it.id}`, drawer).files, 2, gps.pos ?? (gps.done ? null : undefined));
          }
          answers.push(answer);
        }
        const failed = answers.filter((a) => a.result === 'no_cumple').length;
        const res = inspectionId
          ? await submit(`/api/inspections/${inspectionId}/complete`, { answers, extra, ...gps.fields() }, `Inspección: ${template.name}`)
          : await submit('/api/inspections', { id: newId(), site_id: siteId, template_id: template.id, scheduled_for: todayISO(), answers, extra, ...gps.fields() }, `Inspección: ${template.name}`);
        closeDrawer();
        toast(res.queued ? 'Sin conexión: guardada en el teléfono. Se enviará sola.' : `Inspección guardada. ${failed} hallazgo(s) creado(s).`);
        tab = 'realizada';
        onDone();
      } catch (err) { showError(err); }
    });
  });
  $$('input[type="radio"]', drawer)[0]?.focus();
}
