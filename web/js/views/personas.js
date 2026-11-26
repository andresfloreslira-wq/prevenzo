import { $, html, mount, LIGHT, LIGHT_CLASS, KIND, fmtDate, fmtShort, isValidRut, normalizeRut, readFileAsDataUrl, todayISO } from '../util.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { createSigPad } from '../sigpad.js';
import { pageHead, siteOptions } from './shared.js';
import { EPP_MOTIVOS, companyEppForm, eppDocButtons } from '../epp-docs.js';
import { bindEmergency, emergencyFields, hasEmergency, openDocUpload, readEmergency, readSizes, sizeFields } from '../worker-forms.js';

const filters = { q: '', alerts: false };

export async function render(el) {
  mount(el, html`
    ${pageHead('Personas', 'Documentos, exámenes y EPP con semáforo de vigencia',
      can('people.write') ? html`<button class="btn" id="import" type="button">Importar Excel</button><button class="btn primary" id="new-worker" type="button">Agregar trabajador</button>` : '')}
    <div class="filters">
      <input id="q" type="search" placeholder="Buscar nombre o RUT" aria-label="Buscar" value="${filters.q}">
      <label class="chk"><input type="checkbox" id="alerts" ${filters.alerts ? 'checked' : ''}> Solo con vencimientos o faltantes</label>
    </div>
    <div class="legend"><span><i class="dot ok"></i>Vigente</span><span><i class="dot warn"></i>Vence en el plazo de aviso</span><span><i class="dot crit"></i>Vencido o falta</span></div>
    <div id="people-list"><p class="empty">Cargando…</p></div>`);

  const reload = () => load().catch(showError);
  let timer;
  $('#q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { filters.q = e.target.value.trim(); reload(); }, 300); });
  $('#alerts').addEventListener('change', (e) => { filters.alerts = e.target.checked; reload(); });
  $('#new-worker')?.addEventListener('click', async () => {
    let kinds = {};
    try { kinds = (await api.get('/api/workers')).size_kinds ?? {}; } catch { /* sin tallas */ }
    openNewWorker(reload, kinds);
  });
  $('#import')?.addEventListener('click', () => openImport(reload));
  el.onclick = (e) => { const row = e.target.closest('[data-worker]'); if (row) openWorker(row.dataset.worker, reload); };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-worker]')) e.target.click(); };
  await load();
}

let loadSeq = 0;
async function load() {
  const params = new URLSearchParams();
  if (state.siteFilter) params.set('site', state.siteFilter);
  if (filters.q) params.set('q', filters.q);
  if (filters.alerts) params.set('alerts', '1');
  const mine = ++loadSeq;
  const { workers, doc_types: types } = await api.get(`/api/workers?${params}`);
  const box = $('#people-list');
  if (!box || mine !== loadSeq) return;
  mount(box, html`<div class="tw"><table style="min-width:760px"><thead><tr><th>Trabajador</th><th>Cargo</th>${types.map((t) => html`<th style="text-align:center">${t.name}</th>`)}</tr></thead><tbody>
    ${workers.map((w) => html`<tr tabindex="0" data-open data-worker="${w.id}">
      <td><b>${w.full_name}</b><div class="hint mono">${w.rut_fmt}${w.site_name ? ` · ${w.site_name}` : ''}</div></td><td>${w.job_title ?? '—'}</td>
      ${w.docs.map((d) => d.light === 'na' ? html`<td style="text-align:center" class="hint" title="No se pide a su cargo">—</td>` : html`<td style="text-align:center"><i class="dot ${LIGHT_CLASS[d.light]}" title="${LIGHT[d.light]}${d.expires_on ? ` (${fmtDate(d.expires_on)})` : ''}"></i><span class="sr">${LIGHT[d.light]}</span></td>`)}
    </tr>`)}
    ${workers.length ? '' : html`<tr><td colspan="${types.length + 2}" class="empty">No hay trabajadores que mostrar.${can('people.write') && !filters.q && !filters.alerts ? html`<br><small>Las cuentas de usuario no aparecen aquí: Personas es la nómina con RUT (firma charlas y AST, recibe EPP y documentos). Cárgala con <b>Importar Excel</b>.</small>` : ''}</td></tr>`}
  </tbody></table></div>`);
}


async function openWorker(id, onChange) {
  let w;
  try { w = await api.get(`/api/workers/${id}`); } catch (err) { showError(err); return; }
  const writable = can('people.write');
  const form = await companyEppForm();
  const drawer = openDrawer(html`
    ${closeButton}<h3>${w.full_name}</h3>
    <div class="hint mono">${w.rut_fmt} · ${w.job_title ?? 'Sin cargo'}${w.site_name ? ` · ${w.site_name}` : ''}</div>
    <div class="actions" style="margin:8px 0;flex-wrap:wrap"><a class="btn small primary" href="#/perfil?id=${w.id}" id="go-profile">👤 Ver perfil completo</a><a class="btn small" href="/api/reports/ficha/${w.id}" target="_blank" rel="noopener">🖨️ Ficha (PDF)</a></div>
    <dl class="kv">${w.docs.filter((d) => d.light !== 'na').map((d) => html`<dt>${d.name}</dt><dd><i class="dot ${LIGHT_CLASS[d.light]}"></i> ${LIGHT[d.light]}${d.expires_on ? ` · vence ${fmtDate(d.expires_on)}` : ''}
      ${d.file_id ? html` · <a href="/api/files/${d.file_id}" target="_blank" rel="noopener">ver archivo</a>` : ''}</dd>`)}</dl>
    ${writable ? html`
      <h2 class="hint" style="margin:18px 0 0;text-transform:uppercase;letter-spacing:.08em">Documentación</h2>
      <p class="hint" style="margin:4px 0 8px">IRL, ODI, reglamento interno, exámenes con su vigencia y toda la documentación firmada. Sube un PDF o fotografía las páginas: queda en su perfil como PDF.</p>
      <button class="btn primary" type="button" id="doc-up">⬆️ Subir documento</button>
      <h2 class="hint" style="margin:18px 0 0;text-transform:uppercase;letter-spacing:.08em">Entrega de EPP</h2>
      <form class="form" id="epp-form">
        <div class="row2"><label for="e-item">Elemento<select id="e-item" required>${state.config.epp_items.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</select></label>
          <label for="e-qty">Cantidad<input id="e-qty" type="number" min="1" max="100" value="1"></label></div>
        <div class="row2"><label for="e-talla">Talla (opcional)<input id="e-talla" maxlength="20" placeholder="Ej: L, 42"></label>
          <label for="e-motivo">Motivo<select id="e-motivo">${EPP_MOTIVOS.map((m) => html`<option>${m}</option>`)}</select></label></div>
        <div class="field">Firma del trabajador<div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div></div>
        <p class="hint gps-line" data-gps role="status">📍 La ubicación GPS se registra al hacer la entrega.</p>
        <div class="actions"><button class="btn small" type="button" id="e-clear">Borrar firma</button><button class="btn primary" type="submit">Registrar entrega</button></div>
      </form>` : ''}
    ${w.history?.length ? html`<h2 class="hint" style="margin:18px 0 4px;text-transform:uppercase;letter-spacing:.08em">Documentos subidos</h2>
      <ul class="timeline">${w.history.map((d) => html`<li><b>${d.type_name}</b>${d.superseded ? html` <span class="pill mute">reemplazado</span>` : ''} · subido ${fmtDate(d.created_at.slice(0, 10))}${d.expires_on ? ` · vence ${fmtDate(d.expires_on)}` : ''}
        ${d.signed ? html` · <span class="pill ok">✍️ firmado</span>` : ''}${d.url ? html` · <a href="/api/worker-documents/${d.id}/pdf" target="_blank" rel="noopener">📄 abrir PDF</a>` : ''} ${writable ? deleteButton('documento', d.id, 'Eliminar') : ''}</li>`)}</ul>` : ''}
    <h2 class="hint" style="margin:18px 0 4px;text-transform:uppercase;letter-spacing:.08em">EPP entregado</h2>
    ${w.epp.length ? html`<ul class="timeline">${w.epp.map((e) => html`<li><b>${e.item_name}</b> ×${e.quantity} · ${fmtDate(e.delivered_on)}${e.delivered_by_name ? ` · ${e.delivered_by_name}` : ''} · <span class="pill ok">✍️ firmada</span> ${gpsLink(e)} ${writable ? deleteButton('entrega_epp', e.id, 'Eliminar') : ''}</li>`)}</ul>
      <div class="actions" style="flex-wrap:wrap">${eppDocButtons(w.id, form)}</div>` : html`<p class="hint">Sin entregas registradas.</p>`}
    <h2 class="hint" style="margin:18px 0 4px;text-transform:uppercase;letter-spacing:.08em">Charlas recientes</h2>
    ${w.charlas.length ? html`<ul class="timeline">${w.charlas.map((c) => html`<li><b>${KIND[c.kind]}</b> · ${c.topic} · ${fmtShort(c.performed_at)}</li>`)}</ul>` : html`<p class="hint">Sin charlas registradas.</p>`}
    ${writable ? html`<div class="del-zone">${deleteButton('trabajador', w.id, 'Eliminar trabajador')}<span class="hint">Solo si se ingresó por error. Si dejó de trabajar, mejor márcalo como inactivo.</span></div>` : ''}`);

  $('#go-profile', drawer)?.addEventListener('click', () => closeDrawer());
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

  $('#doc-up', drawer)?.addEventListener('click', () => openDocUpload({ worker: w, docTypes: state.config.doc_types, onDone: () => { onChange(); openWorker(w.id, onChange); } }));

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
