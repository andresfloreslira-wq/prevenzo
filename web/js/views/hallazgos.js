import { $, html, mount, SEVERITY, STATUS, dueText, fmtDate, fmtDateTime, fmtShort, newId, sevClass, statusClass, statusLabel } from '../util.js';
import { ApiError, NetworkError, api } from '../api.js';
import { submit } from '../offline.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, startGps, toast } from '../ui.js';
import { photosFromInput } from '../img.js';
import { deleteButton, deleteRecord } from '../delete.js';
import { areaDatalist, pageHead, photoField, siteOptions, userOptions } from './shared.js';

const filters = { status: '', severity: '', q: '' };

export async function render(el) {
  mount(el, html`
    ${pageHead('Hallazgos y acciones', 'Seguimiento de cada desviación hasta su cierre verificado',
      can('findings.create') ? html`<button class="btn primary" id="new-finding" type="button">Nuevo hallazgo</button>` : '')}
    <div class="filters">
      <select id="f-status" aria-label="Estado">
        <option value="">Todos los estados</option>
        ${[['vencido', 'Vencidos'], ...Object.entries(STATUS)].map(([k, v]) => html`<option value="${k}" ${filters.status === k ? 'selected' : ''}>${v}</option>`)}
      </select>
      <select id="f-sev" aria-label="Criticidad">
        <option value="">Toda criticidad</option>
        ${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${filters.severity === k ? 'selected' : ''}>${v}</option>`)}
      </select>
      <input id="f-q" type="search" placeholder="Buscar texto o área" aria-label="Buscar" value="${filters.q}">
    </div>
    <div id="findings-list"><p class="empty">Cargando…</p></div>`);

  const reload = () => load().catch(showError);
  $('#f-status').addEventListener('change', (e) => { filters.status = e.target.value; reload(); });
  $('#f-sev').addEventListener('change', (e) => { filters.severity = e.target.value; reload(); });
  let timer;
  $('#f-q').addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { filters.q = e.target.value.trim(); reload(); }, 300); });
  $('#new-finding')?.addEventListener('click', () => openNew(reload));
  el.onclick = (e) => {
    const row = e.target.closest('[data-finding]');
    if (row) openFinding(row.dataset.finding, reload);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-finding]')) e.target.click(); };
  await load();
  // Enlace directo desde un aviso: #/hallazgos?f=<id>
  const focus = new URLSearchParams(location.hash.split('?')[1] ?? '').get('f');
  if (focus) openFinding(focus, reload);
}

let loadSeq = 0;
async function load() {
  const params = new URLSearchParams();
  if (state.siteFilter) params.set('site', state.siteFilter);
  for (const [k, v] of Object.entries({ status: filters.status, severity: filters.severity, q: filters.q })) if (v) params.set(k, v);
  const mine = ++loadSeq;
  const { findings } = await api.get(`/api/findings?${params}`);
  const box = $('#findings-list');
  if (!box || mine !== loadSeq) return; // llegó una respuesta más nueva: esta ya no sirve
  mount(box, html`<div class="tw"><table><thead><tr><th>N°</th><th>Hallazgo</th><th>Criticidad</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr></thead><tbody>
    ${findings.map((f) => html`<tr tabindex="0" data-open data-finding="${f.id}">
      <td class="mono">${f.code}</td>
      <td>${f.description}<div class="hint">${f.site_name}${f.area ? ` · ${f.area}` : ''}${f.media_count ? ` · ${f.media_count} foto(s)` : ''}</div></td>
      <td><span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span></td>
      <td>${f.assignee_name ?? '—'}</td>
      <td class="mono">${fmtShort(f.due_on)}<div class="hint">${dueText(f)}</div></td>
      <td><span class="pill ${statusClass(f)}">${statusLabel(f)}</span></td></tr>`)}
    ${findings.length ? '' : html`<tr><td colspan="6" class="empty">Ningún hallazgo coincide con los filtros.</td></tr>`}
  </tbody></table></div>`);
}

function actionsFor(f) {
  const verify = can('findings.verify');
  const mine = can('findings.advance') && f.assignee_id === state.me.id;
  if (f.status === 'abierto' && (verify || mine)) return [{ to: 'en_ejecucion', label: 'Iniciar acción', primary: true }];
  if (f.status === 'en_ejecucion' && (verify || mine)) return [{ to: 'por_verificar', label: 'Enviar a verificación', primary: true }];
  if (f.status === 'por_verificar' && verify) return [{ to: 'cerrado', label: 'Verificar y cerrar', primary: true }, { to: 'en_ejecucion', label: 'Rechazar', danger: true }];
  if (f.status === 'cerrado' && verify) return [{ to: 'abierto', label: 'Reabrir', danger: true }];
  return [];
}

export async function openFinding(id, onChange = () => {}) {
  let f;
  try { f = await api.get(`/api/findings/${id}`); } catch (err) { showError(err); return; }
  const actions = actionsFor(f);
  const order = ['abierto', 'en_ejecucion', 'por_verificar', 'cerrado'];
  const needsPhoto = f.status === 'en_ejecucion' || f.status === 'por_verificar';

  const drawer = openDrawer(html`
    ${closeButton}
    <span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span> <span class="pill ${statusClass(f)}">${statusLabel(f)}</span>
    <h3>${f.description}</h3><div class="hint mono">${f.code}</div>
    <div class="steps">${order.map((s, i) => html`<div class="${i <= order.indexOf(f.status) ? 'done' : ''}">${STATUS[s]}</div>`)}</div>
    ${f.media.length ? html`<div class="gallery evidence">${f.media.map((m) => html`<figure>
      <a href="${m.url}" target="_blank" rel="noopener"><img src="${m.url}" alt="Foto ${m.kind === 'cierre' ? 'de cierre' : 'del hallazgo'}" loading="lazy"><span>${m.kind === 'cierre' ? 'Cierre' : 'Hallazgo'}</span></a>
      <figcaption>${fmtDateTime(m.taken_at ?? m.created_at)}${m.taken_by_name ? ` · ${m.taken_by_name}` : ''}<br>${m.lat !== null && m.lat !== undefined ? html`<span class="mono">GPS ${m.lat}, ${m.lon}</span> · <a href="#/mapa?f=${f.id}">ver en mapa</a>` : 'Sin GPS'}${can('findings.advance') ? html`<br>${deleteButton('foto_hallazgo', m.id, 'Quitar foto')}` : ''}</figcaption>
    </figure>`)}</div>` : html`<p class="hint">Sin fotos.</p>`}
    <dl class="kv">
      <dt>Obra</dt><dd>${f.site_name}</dd>
      <dt>Área</dt><dd>${f.area ?? '—'}</dd>
      <dt>Detectado por</dt><dd>${f.reported_by_name} · ${fmtDate(f.created_at)}</dd>
      <dt>Responsable</dt><dd>${f.assignee_name ?? 'Sin asignar'}</dd>
      <dt>Plazo</dt><dd>${fmtDate(f.due_on)} <span class="hint">${dueText(f)}</span></dd>
      ${f.lat !== null && f.lat !== undefined ? html`<dt>Ubicación GPS</dt><dd><span class="mono">${f.lat}, ${f.lon}</span>${f.gps_accuracy ? html` <span class="hint">±${Math.round(f.gps_accuracy)} m</span>` : ''} · <a href="#/mapa?f=${f.id}">ver en el mapa de riesgo</a> · <a href="https://www.google.com/maps?q=${f.lat},${f.lon}" target="_blank" rel="noopener">📍 Google Maps</a></dd>` : ''}
      ${f.closed_at ? html`<dt>Cierre</dt><dd>${fmtDate(f.closed_at)} · verificó ${f.verified_by_name ?? '—'}</dd>` : ''}
    </dl>
    <h2 class="hint" style="margin:16px 0 4px;text-transform:uppercase;letter-spacing:.08em">Historial</h2>
    <ul class="timeline">${f.events.map((ev) => html`<li><b>${ev.to_status ? STATUS[ev.to_status] : ''}</b> · ${ev.actor_name} · ${fmtDateTime(ev.at)}${ev.note ? html`<br>${ev.note}` : ''}</li>`)}</ul>
    ${actions.length ? html`<form class="form" id="act-form">
      <label for="act-note">Nota ${f.status === 'por_verificar' || f.status === 'cerrado' ? '(obligatoria para rechazar o reabrir)' : '(opcional)'}<textarea id="act-note" maxlength="1000"></textarea></label>
      ${needsPhoto ? photoField('act-photos', f.status === 'en_ejecucion' ? 'Foto de evidencia del cierre (obligatoria)' : 'Agregar foto de evidencia') : ''}
      <div class="actions">${actions.map((a) => html`<button class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}" type="button" data-to="${a.to}">${a.label}</button>`)}</div>
    </form>` : ''}
    ${can('findings.verify') && f.status !== 'cerrado' ? html`<details style="margin-top:16px"><summary class="linkbtn">Cambiar responsable o plazo</summary>
      <form class="form" id="reassign-form">
        <label for="re-user">Responsable<select id="re-user"><option value="">Mantener</option>${userOptions(f.assignee_id)}</select></label>
        <label for="re-date">Nuevo plazo<input id="re-date" type="date" value="${f.due_on}"></label>
        <label for="re-note">Motivo (obligatorio)<input id="re-note" maxlength="1000"></label>
        <button class="btn" type="submit">Guardar cambio</button>
      </form></details>` : ''}
    ${can('findings.verify') ? html`<div class="del-zone">${deleteButton('hallazgo', f.id, 'Eliminar hallazgo')}<span class="hint">¿Se registró por error o está duplicado?</span></div>` : ''}`);

  drawer.addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del-entity]');
    if (del) {
      const photo = del.dataset.delEntity === 'foto_hallazgo';
      deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: () => { onChange(); if (photo) openFinding(f.id, onChange); else closeDrawer(); } });
      return;
    }
    const button = e.target.closest('[data-to]');
    if (!button) return;
    const all = [...drawer.querySelectorAll('[data-to]')];
    all.forEach((b) => { b.disabled = true; }); // un solo cambio de estado a la vez
    try {
      const photos = await photosFromInput($('#act-photos', drawer)?.files ?? []);
      await api.post(`/api/findings/${f.id}/transition`, { to: button.dataset.to, note: $('#act-note', drawer).value, photos });
      closeDrawer();
      toast('Estado actualizado.');
      onChange();
    } catch (err) {
      showError(err instanceof NetworkError ? new Error('Sin conexión: este cambio necesita internet.') : err);
      all.forEach((b) => { b.disabled = false; });
    }
  });
  $('#reassign-form', drawer)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button', e.target), async () => {
      try {
        await api.post(`/api/findings/${f.id}/reassign`, { assignee_id: $('#re-user', drawer).value || undefined, due_on: $('#re-date', drawer).value, note: $('#re-note', drawer).value });
        closeDrawer();
        toast('Cambio guardado.');
        onChange();
      } catch (err) { showError(err); }
    });
  });
}

async function openNew(onCreated) {
  const policies = state.config.policies;
  const drawer = openDrawer(html`
    ${closeButton}<h3>Nuevo hallazgo</h3>
    <form class="form" id="new-form">
      <label for="n-site">Obra<select id="n-site" required>${siteOptions(state.siteFilter)}</select></label>
      <label for="n-desc">Qué se observó<textarea id="n-desc" required maxlength="2000"></textarea></label>
      <label for="n-area">Área o lugar<input id="n-area" maxlength="200" placeholder="Ej. Molienda" list="areas-list"></label>${areaDatalist()}
      <fieldset style="border:0;padding:0;margin:0">
        <legend class="hint" style="padding:0 0 4px">Criticidad</legend>
        <div class="seg">${Object.entries(SEVERITY).map(([k, v]) => html`<label class="${k === 'critico' ? 'no' : ''}"><input type="radio" name="sev" value="${k}" ${k === 'grave' ? 'checked' : ''}>${v}</label>`)}</div>
      </fieldset>
      <div class="hint" id="n-plazo"></div>
      <label for="n-user">Responsable<select id="n-user"><option value="">Sin asignar</option>${userOptions()}</select></label>
      ${photoField('n-photos', 'Fotos (hasta 4)')}
      <div data-gps-slot></div>
      <button class="btn primary" type="submit">Guardar hallazgo</button>
    </form>`);

  const plazo = () => {
    const sev = $('input[name="sev"]:checked', drawer).value;
    const days = policies[sev] ?? { critico: 1, grave: 7, leve: 30 }[sev];
    $('#n-plazo', drawer).textContent = `Plazo para corregir: ${days} ${days === 1 ? 'día' : 'días'}.`;
  };
  drawer.addEventListener('change', (e) => { if (e.target.name === 'sev') plazo(); });
  plazo();
  const gps = startGps(drawer);
  mount($('[data-gps-slot]', drawer), gps.line());

  $('#new-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const photos = await photosFromInput($('#n-photos', drawer).files, 4, gps.pos ?? (gps.done ? null : undefined));
        const body = {
          id: newId(), site_id: $('#n-site', drawer).value, description: $('#n-desc', drawer).value, area: $('#n-area', drawer).value,
          severity: $('input[name="sev"]:checked', drawer).value, assignee_id: $('#n-user', drawer).value || undefined, photos, ...gps.fields(),
        };
        const res = await submit('/api/findings', body, `Hallazgo: ${body.description.slice(0, 40)}`);
        closeDrawer();
        toast(res.queued ? 'Sin conexión: guardado en el teléfono. Se enviará solo.' : `Hallazgo ${res.data.code} creado.`);
        onCreated();
      } catch (err) { showError(err instanceof ApiError || err instanceof Error ? err : new Error('No se pudo guardar.')); }
    });
  });
}
