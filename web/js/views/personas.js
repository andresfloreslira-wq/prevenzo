import { $, html, mount, LIGHT, LIGHT_CLASS, KIND, fmtDate, fmtShort, isValidRut, normalizeRut, readFileAsDataUrl, todayISO } from '../util.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { createSigPad } from '../sigpad.js';
import { pageHead, siteOptions } from './shared.js';
import { CATS, STATUS, catOf, dueText, initials, progress, ring, shortName, sortByCat } from '../doc-ui.js';
import { EPP_MOTIVOS, companyEppForm, eppDocButtons } from '../epp-docs.js';
import { bindEmergency, emergencyFields, hasEmergency, openDocUpload, readEmergency, readSizes, sizeFields } from '../worker-forms.js';

const filters = { q: '', status: 'all', cargo: '' };
let cache = null;

export async function render(el) {
  mount(el, html`
    ${pageHead('Personas', 'Documentación, exámenes y EPP de cada trabajador, al día',
      can('people.write') ? html`<button class="btn" id="import" type="button">Importar Excel</button><button class="btn primary" id="new-worker" type="button">＋ Agregar trabajador</button>` : '')}
    <div id="people-kpis" class="pk-grid" aria-live="polite"></div>
    <div class="pk-toolbar">
      <div class="pk-search"><span aria-hidden="true">🔍</span><input id="q" type="search" placeholder="Buscar por nombre o RUT" aria-label="Buscar" value="${filters.q}"></div>
      <select id="cargo" aria-label="Filtrar por cargo"><option value="">Todos los cargos</option></select>
      <div class="seg" role="tablist" aria-label="Estado">
        ${[['all', 'Todos'], ['crit', 'Con faltantes'], ['warn', 'Por vencer'], ['ok', 'Al día']].map(([k, l]) => html`<button type="button" role="tab" data-st="${k}" aria-selected="${filters.status === k}">${l}</button>`)}
      </div>
    </div>
    <div id="people-list"><div class="pk-skel"></div></div>`);

  let timer;
  $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { filters.q = e.target.value.trim(); paint(); }, 150); });
  $('#cargo').addEventListener('change', (e) => { filters.cargo = e.target.value; paint(); });
  el.querySelector('.seg').addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) setStatus(b.dataset.st); });
  $('#new-worker')?.addEventListener('click', async () => {
    let kinds = {};
    try { kinds = (await api.get('/api/workers')).size_kinds ?? {}; } catch { /* sin tallas */ }
    openNewWorker(reload, kinds);
  });
  $('#import')?.addEventListener('click', () => openImport(reload));
  el.onclick = (e) => {
    const k = e.target.closest('[data-kpi]'); if (k) { setStatus(k.dataset.kpi); return; }
    const row = e.target.closest('[data-worker]'); if (row) openWorker(row.dataset.worker, reload);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-worker]')) e.target.click(); };
  await load();
}

const reload = () => load().catch(showError);

function setStatus(st) {
  filters.status = st;
  document.querySelectorAll('.seg [data-st]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.st === st)));
  paint();
}

const workerState = (w) => (w.worst === 'rojo' ? 'crit' : w.worst === 'amarillo' ? 'warn' : 'ok');
const norm = (s) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let loadSeq = 0;
async function load() {
  const params = new URLSearchParams();
  if (state.siteFilter) params.set('site', state.siteFilter);
  const mine = ++loadSeq;
  const data = await api.get(`/api/workers?${params}`);
  if (mine !== loadSeq) return;
  cache = data;
  const sel = $('#cargo');
  if (sel) {
    const cargos = [...new Set(data.workers.map((w) => w.job_title).filter(Boolean))].sort();
    mount(sel, html`<option value="">Todos los cargos</option>${cargos.map((c) => html`<option value="${c}" ${c === filters.cargo ? 'selected' : ''}>${c.charAt(0) + c.slice(1).toLowerCase()}</option>`)}`);
  }
  paint();
}

function paint() {
  const box = $('#people-list');
  if (!box || !cache) return;
  const { workers: all, doc_types: rawTypes } = cache;
  // Columnas: solo documentos que se exigen a alguien de la lista, ordenados por categoría.
  const idx = rawTypes.map((t, i) => ({ t, i })).filter(({ i }) => all.some((w) => w.docs[i]?.light !== 'na'));
  const cols = sortByCat(idx, (x) => x.t.name);
  const groups = CATS.map((c) => ({ ...c, n: cols.filter((x) => catOf(x.t.name) === c.key).length })).filter((g) => g.n);

  const base = all.filter((w) => (!filters.cargo || w.job_title === filters.cargo)
    && (!filters.q || norm(w.full_name).includes(norm(filters.q)) || (w.rut ?? '').replace(/\W/g, '').includes(filters.q.replace(/\W/g, ''))));
  const count = { all: base.length, ok: 0, warn: 0, crit: 0 };
  base.forEach((w) => { count[workerState(w)] += 1; });
  const workers = filters.status === 'all' ? base : base.filter((w) => workerState(w) === filters.status);
  const avg = base.length ? Math.round(base.reduce((n, w) => n + progress(w.docs).pct, 0) / base.length) : 0;

  const kp = $('#people-kpis');
  if (kp) mount(kp, html`
    <button type="button" class="pk-card ${filters.status === 'all' ? 'on' : ''}" data-kpi="all"><span class="pk-ic info">👷</span><span><b>${count.all}</b><small>Trabajadores</small></span><span class="pk-bar"><i style="width:${avg}%"></i></span><em>${avg}% de documentación al día</em></button>
    <button type="button" class="pk-card ${filters.status === 'ok' ? 'on' : ''}" data-kpi="ok"><span class="pk-ic ok">✓</span><span><b>${count.ok}</b><small>Al día</small></span></button>
    <button type="button" class="pk-card ${filters.status === 'warn' ? 'on' : ''}" data-kpi="warn"><span class="pk-ic warn">!</span><span><b>${count.warn}</b><small>Por vencer</small></span></button>
    <button type="button" class="pk-card ${filters.status === 'crit' ? 'on' : ''}" data-kpi="crit"><span class="pk-ic crit">✕</span><span><b>${count.crit}</b><small>Con faltantes</small></span></button>`);

  mount(box, html`<div class="pk-table"><table class="matrix">
    <thead>
      <tr class="grp"><th class="sticky" rowspan="2">Trabajador</th><th rowspan="2" class="c-av">Avance</th>${groups.map((g) => html`<th colspan="${g.n}" class="g-${g.key}">${g.icon} ${g.label}</th>`)}</tr>
      <tr class="cols">${cols.map(({ t }) => html`<th class="vh g-${catOf(t.name)}" title="${t.name}"><span>${shortName(t.name)}</span></th>`)}</tr>
    </thead>
    <tbody>
    ${workers.map((w) => { const p = progress(w.docs); return html`<tr tabindex="0" data-open data-worker="${w.id}">
      <td class="sticky"><div class="who"><span class="av ${workerState(w)}">${initials(w.full_name)}</span><span><b>${w.full_name}</b><small>${w.job_title ? w.job_title.charAt(0) + w.job_title.slice(1).toLowerCase() : 'Sin cargo'} · <span class="mono">${w.rut_fmt}</span></small></span></div></td>
      <td class="c-av"><div class="mini ${p.pct >= 100 ? 'ok' : p.pct >= 70 ? 'warn' : 'crit'}"><i style="width:${p.pct}%"></i></div><small class="mono">${p.ok + p.warn}/${p.total}</small></td>
      ${cols.map(({ t, i }) => { const d = w.docs[i]; const s = STATUS[d?.light ?? 'na'];
        return html`<td class="cell"><span class="st ${s.cls}" title="${t.name}: ${s.label}${d?.expires_on ? ` · vence ${fmtDate(d.expires_on)}` : ''}">${s.icon}</span><span class="sr">${s.label}</span></td>`; })}
    </tr>`; })}
    ${workers.length ? '' : html`<tr><td colspan="${cols.length + 2}" class="empty">No hay trabajadores que mostrar con estos filtros.</td></tr>`}
    </tbody></table></div>
    <div class="pk-cards">${workers.map((w) => { const p = progress(w.docs); const miss = w.docs.filter((d) => d.light === 'rojo'); const due = w.docs.filter((d) => d.light === 'amarillo');
      return html`<button type="button" class="pk-wcard ${workerState(w)}" data-worker="${w.id}">
        <span class="av ${workerState(w)}">${initials(w.full_name)}</span>
        <span class="pk-wc-b"><b>${w.full_name}</b><small>${w.job_title ? w.job_title.charAt(0) + w.job_title.slice(1).toLowerCase() : 'Sin cargo'}</small>
          <span class="pk-wc-p"><span class="mini ${p.pct >= 100 ? 'ok' : p.pct >= 70 ? 'warn' : 'crit'}"><i style="width:${p.pct}%"></i></span><em>${p.pct}%</em></span>
          ${miss.length ? html`<span class="pk-wc-miss">Falta: ${miss.slice(0, 3).map((d) => shortName(d.name)).join(', ')}${miss.length > 3 ? ` y ${miss.length - 3} más` : ''}</span>` : due.length ? html`<span class="pk-wc-due">Por vencer: ${due.map((d) => shortName(d.name)).join(', ')}</span>` : html`<span class="pk-wc-ok">Documentación al día</span>`}
        </span><span class="pk-wc-go" aria-hidden="true">›</span></button>`; })}
      ${workers.length ? '' : html`<p class="empty">No hay trabajadores que mostrar con estos filtros.</p>`}</div>
    <div class="st-legend"><span><i class="st ok">✓</i>Vigente</span><span><i class="st warn">!</i>Por vencer</span><span><i class="st crit">✕</i>Falta o vencido</span><span><i class="st mute">–</i>No se pide a su cargo</span></div>`);
}

async function openWorker(id, onChange) {
  let w;
  try { w = await api.get(`/api/workers/${id}`); } catch (err) { showError(err); return; }
  const writable = can('people.write');
  const form = await companyEppForm();
  const prog = progress(w.docs);
  // Exigidos + opcionales que ya tienen archivo (vienen en el historial).
  const reqIds = new Set(w.docs.filter((d) => d.light !== 'na').map((d) => d.type_id));
  const optional = [];
  for (const h of w.history ?? []) {
    if (h.superseded || reqIds.has(h.type_id) || optional.some((o) => o.type_id === h.type_id)) continue;
    optional.push({ type_id: h.type_id, name: h.type_name, light: 'verde', optional: true, expires_on: h.expires_on, file_id: h.file_id });
  }
  const docRows = sortByCat([...w.docs.filter((d) => d.light !== 'na'), ...optional]);
  const drawer = openDrawer(html`
    ${closeButton}
    <header class="wk-head">
      <span class="av lg ${w.worst === 'rojo' ? 'crit' : w.worst === 'amarillo' ? 'warn' : 'ok'}">${initials(w.full_name)}</span>
      <div class="wk-id"><h3>${w.full_name}</h3>
        <div class="wk-meta"><span class="mono">${w.rut_fmt}</span>${w.job_title ? html`<span class="tag">${w.job_title.charAt(0) + w.job_title.slice(1).toLowerCase()}</span>` : ''}${w.site_name ? html`<span class="tag">${w.site_name}</span>` : ''}</div></div>
      ${ring(prog.pct)}
    </header>
    <div class="wk-stats">
      <span class="ok"><b>${prog.ok}</b> vigentes</span><span class="warn"><b>${prog.warn}</b> por vencer</span><span class="crit"><b>${prog.crit}</b> faltan</span>
    </div>
    <div class="wk-actions"><a class="btn primary" href="#/perfil?id=${w.id}" id="go-profile">👤 Perfil completo</a><a class="btn" href="/api/reports/ficha/${w.id}" target="_blank" rel="noopener">🖨️ Ficha PDF</a>${writable ? html`<button class="btn" type="button" id="doc-up">⬆️ Subir documento</button>` : ''}</div>

    <section class="wk-sec">
      <div class="wk-sec-h"><h4>Documentación</h4>
        <div class="seg sm" id="doc-filter">${[['all', 'Todos'], ['crit', 'Faltan'], ['warn', 'Por vencer'], ['ok', 'Vigentes']].map(([k, l], i) => html`<button type="button" data-f="${k}" aria-selected="${i === 0}">${l}</button>`)}</div></div>
      ${CATS.map((c) => { const items = docRows.filter((d) => catOf(d.name) === c.key); if (!items.length) return '';
        return html`<div class="dgroup"><div class="dgroup-h">${c.icon} ${c.label}<span class="mono">${items.filter((d) => d.light === 'verde' || d.light === 'amarillo' || d.optional).length}/${items.length}</span></div>
        ${items.map((d) => { const s = d.optional ? { cls: 'info', icon: '✓', label: 'Cargado (opcional)' } : STATUS[d.light];
          return html`<div class="drow" data-state="${d.optional ? 'ok' : s.cls}">
            <span class="st lg ${s.cls}">${s.icon}</span>
            <div class="drow-t"><b>${d.name}</b><small>${s.label} · ${dueText(d)}</small></div>
            <div class="drow-a">${d.file_id ? html`<a class="btn small ghost" href="/api/files/${d.file_id}" target="_blank" rel="noopener">Ver</a>` : ''}${writable && !d.optional ? html`<button class="btn small ${d.light === 'rojo' ? 'primary' : 'ghost'}" type="button" data-up="${d.type_id}">${d.file_id ? 'Actualizar' : 'Subir'}</button>` : ''}</div>
          </div>`; })}</div>`; })}
    </section>
    ${writable ? html`
      <section class="wk-sec"><div class="wk-sec-h"><h4>Entrega de EPP</h4></div>
      <form class="form" id="epp-form">
        <div class="row2"><label for="e-item">Elemento<select id="e-item" required>${state.config.epp_items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select></label>
          <label for="e-qty">Cantidad<input id="e-qty" type="number" min="1" max="100" value="1"></label></div>
        <div class="row2"><label for="e-talla">Talla (opcional)<input id="e-talla" maxlength="20" placeholder="Ej: L, 42"></label>
          <label for="e-motivo">Motivo<select id="e-motivo">${EPP_MOTIVOS.map((m) => html`<option>${m}</option>`)}</select></label></div>
        <div class="field">Firma del trabajador<div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div></div>
        <p class="hint gps-line" data-gps role="status">📍 La ubicación GPS se registra al hacer la entrega.</p>
        <div class="actions"><button class="btn small" type="button" id="e-clear">Borrar firma</button><button class="btn primary" type="submit">Registrar entrega</button></div>
      </form></section>` : ''}
    ${w.history?.length ? html`<details class="wk-more"><summary>Historial de documentos <span class="pill mute">${w.history.length}</span></summary>
      <ul class="timeline">${w.history.map((d) => html`<li><b>${d.type_name}</b>${d.superseded ? html` <span class="pill mute">reemplazado</span>` : ''} · subido ${fmtDate(d.created_at.slice(0, 10))}${d.expires_on ? ` · vence ${fmtDate(d.expires_on)}` : ''}
        ${d.signed ? html` · <span class="pill ok">✍️ firmado</span>` : ''}${d.url ? html` · <a href="/api/worker-documents/${d.id}/pdf" target="_blank" rel="noopener">📄 abrir PDF</a>` : ''} ${writable ? deleteButton('documento', d.id, 'Eliminar') : ''}</li>`)}</ul></details>` : ''}
    <h4 class="wk-h">EPP entregado</h4>
    ${w.epp.length ? html`<ul class="timeline">${w.epp.map((e) => html`<li><b>${e.item_name}</b> ×${e.quantity} · ${fmtDate(e.delivered_on)}${e.delivered_by_name ? ` · ${e.delivered_by_name}` : ''} · <span class="pill ok">✍️ firmada</span> ${gpsLink(e)} ${writable ? deleteButton('entrega_epp', e.id, 'Eliminar') : ''}</li>`)}</ul>
      <div class="actions" style="flex-wrap:wrap">${eppDocButtons(w.id, form)}</div>` : html`<p class="hint">Sin entregas registradas.</p>`}
    <h4 class="wk-h">Charlas recientes</h4>
    ${w.charlas.length ? html`<ul class="timeline">${w.charlas.map((c) => html`<li><b>${KIND[c.kind]}</b> · ${c.topic} · ${fmtShort(c.performed_at)}</li>`)}</ul>` : html`<p class="hint">Sin charlas registradas.</p>`}
    ${writable ? html`<div class="del-zone">${deleteButton('trabajador', w.id, 'Eliminar trabajador')}<span class="hint">Solo si se ingresó por error. Si dejó de trabajar, mejor márcalo como inactivo.</span></div>` : ''}`);

  $('#go-profile', drawer)?.addEventListener('click', () => closeDrawer());
  $('#doc-filter', drawer)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    drawer.querySelectorAll('#doc-filter [data-f]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    drawer.querySelectorAll('.dgroup').forEach((g) => {
      let shown = 0;
      g.querySelectorAll('.drow').forEach((r) => { const on = b.dataset.f === 'all' || r.dataset.state === b.dataset.f; r.hidden = !on; shown += on; });
      g.hidden = !shown;
    });
  });
  drawer.addEventListener('click', (e) => {
    const del = e.target.closest('[data-del-entity]');
    if (!del) return;
    const whole = del.dataset.delEntity === 'trabajador';
    deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: () => { onChange(); if (whole) closeDrawer(); else openWorker(w.id, onChange); } });
  });
  if (!writable) return;
  const pad = createSigPad($('canvas', drawer));
  $('#e-clear', drawer).addEventListener('click', () => pad.clear());
  // GPS de la entrega: se pide al empezar a llenar el formulario (no al solo mirar la ficha).
  let gps = null;
  const eppForm = $('#epp-form', drawer);
  const wakeGps = () => { if (!gps) { gps = startGps(eppForm); gps.paint(); } };
  eppForm.addEventListener('pointerdown', wakeGps);
  eppForm.addEventListener('focusin', wakeGps);

  const upload = (typeId = null) => openDocUpload({ worker: w, docTypes: state.config.doc_types, typeId, onDone: () => { onChange(); openWorker(w.id, onChange); } });
  $('#doc-up', drawer)?.addEventListener('click', () => upload());
  drawer.addEventListener('click', (e) => { const b = e.target.closest('[data-up]'); if (b) upload(b.dataset.up); });

  $('#epp-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (pad.isEmpty()) { toast('Falta la firma del trabajador.', 'err'); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        await api.post(`/api/workers/${w.id}/epp`, { item_id: $('#e-item', drawer).value, quantity: Number($('#e-qty', drawer).value), talla: $('#e-talla', drawer).value.trim() || undefined, motivo: $('#e-motivo', drawer).value, delivered_on: todayISO(), signature: pad.toDataURL(), ...(gps?.fields() ?? {}) });
        toast('Entrega registrada.');
        closeDrawer();
        onChange();
      } catch (err) { showError(err); }
    });
  });
}

function openNewWorker(onCreated, sizeKinds = {}) {
  const drawer = openDrawer(html`
    ${closeButton}<h3>Agregar trabajador</h3>
    <form class="form" id="w-form">
      <label for="w-rut">RUT<input id="w-rut" required placeholder="12.345.678-5" autocomplete="off"></label>
      <div class="hint" id="w-rut-msg"></div>
      <label for="w-name">Nombre completo<input id="w-name" required maxlength="200"></label>
      <label for="w-job">Cargo<input id="w-job" maxlength="200"></label>
      <label for="w-site">Obra<select id="w-site"><option value="">Sin obra asignada</option>${siteOptions(state.siteFilter)}</select></label>
      <details class="fx-sec" open><summary><b>🩺 Datos para una emergencia</b> <span class="hint">contactos, grupo sanguíneo, alergias, previsión</span></summary>
        <p class="hint">Se usan si el trabajador sufre un accidente: salen en su ficha y en la alerta de emergencia (solo para el equipo interno).</p>
        ${emergencyFields({})}</details>
      ${Object.keys(sizeKinds).length ? html`<details class="fx-sec"><summary><b>👕 Tallas</b> <span class="hint">para la entrega de EPP y ropa</span></summary>${sizeFields(sizeKinds)}</details>` : ''}
      <button class="btn primary" type="submit">Guardar trabajador</button>
    </form>`);
  bindEmergency(drawer);
  $('#w-rut', drawer).addEventListener('input', (e) => {
    const value = e.target.value.trim();
    $('#w-rut-msg', drawer).textContent = !value ? '' : isValidRut(value) ? 'RUT válido.' : 'El RUT no es válido. Revisa el dígito verificador.';
  });
  $('#w-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isValidRut($('#w-rut', drawer).value)) { toast('El RUT no es válido.', 'err'); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const res = await api.post('/api/workers', { rut: normalizeRut($('#w-rut', drawer).value), full_name: $('#w-name', drawer).value, job_title: $('#w-job', drawer).value, site_id: $('#w-site', drawer).value || undefined });
        // Datos de emergencia y tallas, si se llenaron.
        const h = readEmergency(drawer);
        const extras = [];
        if (hasEmergency(h)) extras.push(api.put(`/api/workers/${res.id}/health`, h).catch((err) => { showError(err); }));
        const sz = readSizes(drawer);
        if (Object.keys(sz).length) extras.push(api.put(`/api/workers/${res.id}/sizes`, sz).catch(() => {}));
        await Promise.all(extras);
        toast('Trabajador agregado. Ahora puedes subir su documentación desde su perfil.');
        closeDrawer();
        onCreated();
        location.hash = `#/perfil?id=${res.id}&tab=docs&subir=1`;
      } catch (err) { showError(err); }
    });
  });
}

function openImport(onDone) {
  const drawer = openDrawer(html`
    ${closeButton}<h3>Importar desde Excel</h3>
    <p class="hint">Sube tu planilla de Excel (.xlsx) o un CSV. Debe tener una fila de títulos; el <b>RUT</b> es obligatorio porque identifica a cada persona.</p>
    <p><a class="btn small" href="/api/workers/import/template">📥 Descargar planilla con tus usuarios</a><br><small class="hint">Trae nombre y cargo de las cuentas que aún no están en Personas: solo falta escribir el RUT y subirla.</small></p>
    <form class="form" id="i-form">
      <label for="i-kind">Qué vas a importar
        <select id="i-kind"><option value="workers">Trabajadores (RUT, nombre, cargo, obra)</option><option value="documents">Documentos (RUT, tipo, vence, emite)</option></select></label>
      <label for="i-file">Planilla<input id="i-file" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label>
      <button class="btn primary" type="submit">Importar</button>
    </form>
    <div id="i-result"></div>`);
  $('#i-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const file = $('#i-file', drawer).files[0];
        const body = /\.xlsx$/i.test(file.name) ? { data_url: await readFileAsDataUrl(file) } : { csv: await file.text() };
        const path = $('#i-kind', drawer).value === 'workers' ? '/api/workers/import' : '/api/workers/documents/import';
        const res = await api.post(path, body);
        mount($('#i-result', drawer), html`<div class="panel" style="margin-top:16px">
          <p><b>${res.created}</b> registro(s) creado(s)${res.skipped ? `, ${res.skipped} ya existían` : ''}.</p>
          ${res.errors.length ? html`<p class="form-error">${res.errors.length} fila(s) con problemas:</p><ul class="timeline">${res.errors.slice(0, 20).map((x) => html`<li>Fila ${x.row}: ${x.message}</li>`)}</ul>` : ''}</div>`);
        onDone();
      } catch (err) { showError(err); }
    });
  });
}
