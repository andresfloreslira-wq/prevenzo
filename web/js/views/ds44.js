// DS 44: qué me aplica, Comité Paritario y Delegado de SST, elecciones con votación online, sesiones y material.
import { $, $$, html, mount, raw, fmtDate, fmtDateTime, normalizeRut, isValidRut } from '../util.js';
import { api, cachedGet } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead, siteOptions } from './shared.js';
import { md, dataUrlOf } from './sgi.js';
import { qrSvg } from '../qr.js';
import { ring, renderDetail, loadBase } from './programas.js';
import { renderBallot } from '../ballot.js';

const ui = { tab: 'aplica', filter: 'aplican' };
const TABS = [['aplica', 'Qué me aplica'], ['comite', 'Comité y delegados'], ['elecciones', 'Elecciones'], ['sesiones', 'Sesiones y acuerdos'], ['material', 'Documentos y charlas']];
const ST = { cumple: ['Cumple', 'ok'], en_proceso: ['En proceso', 'info'], no_cumple: ['No cumple', 'crit'], no_aplica: ['No aplica', 'mute'] };
const EL_ST = { preparacion: ['En preparación', 'info'], abierta: ['Votación abierta', 'warn'], cerrada: ['Cerrada', 'ok'] };
const GENDER = { F: 'Mujer', M: 'Hombre', X: 'Otro / prefiere no decir' };

let data = null;
let host = null;
const manage = () => data?.can_manage;

function readHash() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (q.get('t')) ui.tab = q.get('t');
}
const setTab = (t) => { ui.tab = t; history.replaceState(null, '', `#/ds44?t=${t}`); paint(); };

async function reload() { data = await api.get('/api/ds44'); paint(); }

export async function render(el) {
  host = el;
  readHash();
  data = await api.get('/api/ds44');
  paint();
}

function paint() {
  if (!host?.isConnected) return;
  mount(host, html`
    ${pageHead('DS 44 y Comité Paritario', 'Gestión preventiva de los riesgos laborales: qué te aplica, tu comité, elecciones online y material listo', html`<a class="btn" href="/api/ds44/report" target="_blank" rel="noopener">Informe de cumplimiento</a>`)}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${ui.tab === k}">${l}</button>`)}</div>
    <div id="ds-body"></div>`);
  $('.tabs', host).onclick = (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); };
  const body = $('#ds-body', host);
  const views = { aplica: paintAplica, comite: paintComite, elecciones: paintElecciones, sesiones: paintSesiones, material: paintMaterial };
  Promise.resolve((views[ui.tab] ?? paintAplica)(body)).catch(showError);
}

// ───────────── Qué me aplica ─────────────
function paintAplica(el) {
  // Respuestas efectivas: incluye lo respondido en el perfil de la matriz legal (preguntas compartidas).
  const p = { ...data.profile, ...(data.profile_effective ?? {}) };
  const depOf = (q) => q.dep ?? q.depends ?? null;
  const groups = [...new Set(data.items.map((i) => i.group))];
  const F = { aplican: (i) => i.applies, pendientes: (i) => i.applies && i.status !== 'cumple', cumple: (i) => i.status === 'cumple', no_aplican: (i) => !i.applies, todas: () => true };
  const shown = data.items.filter(F[ui.filter]);
  mount(el, html`
    <div class="grid g2" style="margin-bottom:16px">
      <section class="panel"><h2>Cumplimiento DS 44</h2>
        <div class="sgi-ring-row">${ring(data.pct, 'var(--accent)', 120, 'cumplimiento')}
          <div class="pg-legend"><p><b>${data.applicable}</b> obligaciones te aplican · <b>${data.cumple}</b> cumplidas · <b>${data.items.length - data.applicable}</b> no aplican</p>
          <p class="hint">${data.surveyed ? `Filtro respondido el ${fmtDate(data.surveyed_at)}.` : 'Responde el filtro para saber exactamente qué te exige el DS 44.'} La evidencia se toma sola de Prevenzo (matriz IPER, documentos aprobados, charlas, simulacros, comité); puedes ajustar cada estado.</p></div></div>
      </section>
      <section class="panel"><h2>Filtro: tu empresa</h2>
        <form id="pf" class="form">
          ${data.profile_questions.map((q) => q.type === 'number'
            ? html`<label ${depOf(q) ? raw(`data-dep="${depOf(q)}"`) : ''}>${q.text}<input type="number" min="0" data-q="${q.id}" value="${p[q.id] ?? ''}" ${manage() ? '' : 'disabled'}></label>`
            : html`<fieldset class="seg-q" ${depOf(q) ? raw(`data-dep="${depOf(q)}"`) : ''}><legend>${q.text}</legend><div class="seg">${[['si', 'Sí'], ['no', 'No']].map(([v, l]) => html`<label><input type="radio" name="${q.id}" value="${v}" ${p[q.id] === v ? 'checked' : ''} ${manage() ? '' : 'disabled'}>${l}</label>`)}</div></fieldset>`)}
          ${manage() ? html`<button class="btn primary" type="submit">Guardar y calcular</button>` : ''}
        </form>
      </section>
    </div>
    <section class="panel" style="margin-bottom:16px"><h2>Órgano de participación por obra</h2>
      <p class="hint">La dotación se cuenta por obra, faena o sucursal con los trabajadores activos de Personas. Si el número real es otro (por ejemplo, personal sin cargar), corrígelo aquí.</p>
      ${data.sites.length ? html`<div class="ds-sites">${data.sites.map((s) => html`<div class="ds-site ${s.need}"><b>${s.name}</b>
        <span>${s.count} persona(s)${s.override ? html` <span class="pill info">ajustado</span>` : html` <span class="hint">según Personas</span>`}</span>
        <span class="pill ${s.need === 'comite' ? 'ok' : s.need === 'delegado' ? 'info' : 'mute'}">${s.label}</span><span class="hint">${s.why}</span>
        ${manage() ? html`<label class="hint">Dotación real<input type="number" min="0" data-site="${s.id}" value="${s.override ? s.count : ''}" placeholder="${s.workers}"></label>` : ''}</div>`)}</div>` : html`<p class="hint">Crea tus obras en Configuración para calcular el comité o delegado de cada una.</p>`}
    </section>
    <section class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">Obligaciones</h2>
      <div class="ds-filter" role="group" aria-label="Filtrar">${[['aplican', 'Me aplican'], ['pendientes', 'Pendientes'], ['cumple', 'Cumplidas'], ['no_aplican', 'No me aplican'], ['todas', 'Todas']].map(([k, l]) => html`<button type="button" data-f="${k}" aria-pressed="${ui.filter === k}">${l} (${data.items.filter(F[k]).length})</button>`)}</div></div>
      ${groups.filter((g) => shown.some((i) => i.group === g)).map((g) => html`<div class="ds-group"><h4>${g}</h4>
        ${shown.filter((i) => i.group === g).map((i) => html`<div class="ds-item ${i.applies ? '' : 'off'}">
          <span class="art">${i.art}</span>
          <span><b>${i.title}</b><div class="sgi-preview sm">${md(i.detail)}</div>
            ${i.auto ? html`<span class="hint">Evidencia en Prevenzo: ${i.auto.evidence}</span>` : ''}${i.note ? html`<br><span class="hint">Nota: ${i.note}</span>` : ''}
            ${i.link ? html` <a class="linkbtn" href="#/${i.link}">Ir</a>` : ''}</span>
          <span>${i.applies ? (manage() ? html`<select data-item="${i.id}" aria-label="Estado de ${i.title}">
              <option value="auto" ${!i.manual ? 'selected' : ''}>${i.auto ? `Automático (${ST[i.auto.done ? 'cumple' : 'no_cumple'][0]})` : 'Sin evaluar'}</option>
              ${Object.entries(ST).map(([k, [l]]) => html`<option value="${k}" ${i.manual && i.status === k ? 'selected' : ''}>${l}</option>`)}</select>
              <span class="pill ${ST[i.status][1]}" style="margin-top:6px">${ST[i.status][0]}</span>` : html`<span class="pill ${ST[i.status][1]}">${ST[i.status][0]}</span>`) : html`<span class="pill mute">No aplica</span>`}</span>
        </div>`)}</div>`)}
      ${shown.length ? '' : html`<p class="hint">Nada en este filtro.</p>`}
    </section>`);
  // style.display (no el atributo hidden): las etiquetas del formulario tienen display:flex.
  const dep = () => { $$('[data-dep]', el).forEach((x) => { x.style.display = $(`input[name="${x.dataset.dep}"]:checked`, el)?.value === 'si' ? '' : 'none'; }); };
  dep();
  $('#pf', el).addEventListener('change', dep);
  $('#pf', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const profile = {};
    for (const q of data.profile_questions) profile[q.id] = q.type === 'number' ? $(`[data-q="${q.id}"]`, el).value : $(`input[name="${q.id}"]:checked`, el)?.value ?? '';
    const sites = Object.fromEntries($$('[data-site]', el).map((i) => [i.dataset.site, i.value]));
    await api.put('/api/ds44/profile', { profile, sites }).then(() => { toast('Filtro guardado: estas son tus obligaciones.'); reload(); }).catch(showError);
  });
  el.addEventListener('change', async (e) => {
    const s = e.target.closest('[data-site]');
    if (s) {
      const sites = Object.fromEntries($$('[data-site]', el).map((i) => [i.dataset.site, i.value]));
      const profile = Object.fromEntries(data.profile_questions.map((q) => [q.id, data.profile[q.id] ?? '']));
      await api.put('/api/ds44/profile', { profile, sites }).then(reload).catch(showError);
      return;
    }
    const it = e.target.closest('[data-item]');
    if (!it) return;
    let note = '';
    if (it.value !== 'auto') { note = await askText('Nota o evidencia (opcional):', data.items.find((x) => x.id === it.dataset.item)?.note ?? '', { confirmLabel: 'Guardar' }) ?? ''; }
    await api.put(`/api/ds44/items/${it.dataset.item}`, { status: it.value === 'auto' ? null : it.value, note }).then(reload).catch(showError);
  });
  el.onclick = (e) => { const f = e.target.closest('[data-f]'); if (f) { ui.filter = f.dataset.f; paintAplica(el); } };
}

// ───────────── Comités y delegados ─────────────
function paintComite(el) {
  const list = data.committees;
  const need = data.sites.filter((s) => s.need !== 'ninguno');
  mount(el, html`
    <div class="top" style="margin:0 0 12px"><p class="hint" style="margin:0;max-width:760px">Cada obra con más de 25 personas tiene su Comité Paritario (3 + 3 titulares y sus suplentes, 2 años). Entre 10 y 25 personas, un Delegado de SST. Prevenzo te avisa cuándo convocar, cuándo votar y cuándo registrar en la Dirección del Trabajo.</p>
      ${manage() ? html`<div class="actions"><button class="btn primary" type="button" data-new-el>Nueva elección</button><button class="btn" type="button" data-new-c>Registrar comité existente</button></div>` : ''}</div>
    ${need.length ? html`<section class="panel" style="margin-bottom:12px"><h2>Cobertura por obra</h2><div class="ds-sites">${need.map((s) => {
      const c = list.find((k) => k.site_id === s.id && k.vigente) ?? (s.need === 'comite' ? list.find((k) => !k.site_id && k.kind !== 'delegado' && k.vigente) : null);
      return html`<div class="ds-site ${s.need}"><b>${s.name}</b><span class="hint">${s.count} personas · requiere ${s.label}</span>${c ? html`<span class="pill ok">✓ ${c.kind === 'delegado' ? 'Delegado vigente' : 'Comité vigente'}</span>` : html`<span class="pill crit">Falta ${s.label}</span>${manage() ? html`<button class="btn small" type="button" data-new-el data-site="${s.id}" data-kind="${s.need === 'comite' ? 'cphs' : 'delegado'}">Convocar elección</button>` : ''}`}</div>`;
    })}</div></section>` : ''}
    ${list.length ? html`<div class="pg-grid">${list.map((c) => html`<button class="panel pg-card" type="button" data-c="${c.id}" style="--c:${c.kind === 'delegado' ? 'var(--info)' : 'var(--accent)'}">
      <span class="pg-top"><span class="pg-icon" aria-hidden="true">${c.kind === 'delegado' ? '🦺' : '👥'}</span><span class="pill ${c.vigente ? 'ok' : 'crit'}">${c.vigente ? 'Vigente' : 'Vencido'}</span></span>
      <span class="pg-name">${c.kind_label}</span><span class="hint">${c.site_name} · ${fmtDate(c.start_date)} al ${fmtDate(c.end_date)}</span>
      <span class="hint">${c.members.filter((m) => m.active).length} miembro(s) · ${c.sessions.length} sesión(es) · ${c.dt_registered_at ? 'registrado en la DT' : 'sin registro DT'}</span>
      <span class="pg-foot">${c.warnings.length ? html`<span class="pill warn">⚠ ${c.warnings.length} pendiente(s)</span>` : html`<span class="pill ok">Al día</span>`}</span></button>`)}</div>`
      : html`<div class="panel empty"><p>Aún no hay comités ni delegados.</p><p class="hint">Si ya tienes un comité en funciones, regístralo con sus miembros. Si toca renovarlo o constituirlo, crea una elección: Prevenzo arma la convocatoria, el padrón, las credenciales con QR y el acta.</p></div>`}`);
  el.onclick = (e) => {
    const c = e.target.closest('[data-c]');
    if (c) { openCommittee(c.dataset.c); return; }
    const n = e.target.closest('[data-new-el]');
    if (n) { newElection(n.dataset.site, n.dataset.kind); return; }
    if (e.target.closest('[data-new-c]')) newCommittee();
  };
}

function newCommittee() {
  const today = new Date().toISOString().slice(0, 10);
  const drawer = openDrawer(html`${closeButton}<h3>Registrar comité o delegado</h3>
    <form class="form" id="nc">
      <label>Tipo<select id="nc-kind">${Object.entries(data.kinds).map(([k, l]) => html`<option value="${k}">${l}</option>`)}</select></label>
      <label>Obra<select id="nc-site"><option value="">Toda la empresa (comité permanente)</option>${siteOptions(state.siteFilter)}</select></label>
      <div class="row2"><label>Inicio del periodo<input type="date" id="nc-start" value="${today}" required></label><label>Término (2 años)<input type="date" id="nc-end"></label></div>
      <p class="hint">Si dejas el término vacío se calcula a 2 años (art. 43).</p>
      <p class="form-error" id="nc-err" role="alert"></p><button class="btn primary" type="submit">Crear</button></form>`);
  $('#nc', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/api/committees', { kind: $('#nc-kind', drawer).value, site_id: $('#nc-site', drawer).value || null, start_date: $('#nc-start', drawer).value, end_date: $('#nc-end', drawer).value || undefined });
      await reload(); openCommittee(r.id);
    } catch (err) { $('#nc-err', drawer).textContent = err.message; }
  });
}

async function openCommittee(id) {
  let c;
  try { c = await api.get(`/api/committees/${id}`); } catch (err) { showError(err); return; }
  const m = manage();
  const active = c.members.filter((x) => x.active);
  const opt = (sel) => html`<option value="">—</option>${active.map((x) => html`<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${x.full_name}</option>`)}`;
  const memberList = (side) => {
    const list = active.filter((x) => x.side === side);
    return html`<div><h4>${side === 'empresa' ? 'Representantes de la empresa (designados)' : c.kind === 'delegado' ? 'Delegado' : 'Representantes de los trabajadores (elegidos)'}</h4>
      ${list.length ? list.map((x) => html`<div class="ds-mem"><span><b>${x.full_name}</b> <span class="pill ${x.role === 'titular' ? 'ok' : 'mute'}">${x.role}</span>${x.id === c.aforado_id ? html` <span class="pill warn">aforado</span>` : ''}${x.id === c.president_id ? html` <span class="pill info">presidente</span>` : ''}${x.id === c.secretary_id ? html` <span class="pill info">secretario</span>` : ''}<br>
        <span class="hint">${x.rut_fmt}${x.job_title ? ` · ${x.job_title}` : ''}${x.votes !== null && x.votes !== undefined ? ` · ${x.votes} votos` : ''} · orientación: ${x.course_orientation ? fmtDate(x.course_orientation) : html`<b style="color:var(--warn)">pendiente</b>`}${x.course_20h ? ` · 20 h: ${fmtDate(x.course_20h)}` : ''}</span></span>
        ${m ? html`<button class="btn small" type="button" data-mem="${x.id}">Editar</button>` : ''}</div>`) : html`<p class="hint">Sin miembros.</p>`}
      ${m ? html`<button class="btn small" type="button" data-add="${side}">+ Agregar</button>` : ''}</div>`;
  };
  const drawer = openDrawer(html`${closeButton}<h3>${c.kind_label}</h3><p class="hint">${c.site_name} · periodo ${fmtDate(c.start_date)} al ${fmtDate(c.end_date)}</p>
    ${c.warnings.length ? html`<div class="sgi-warn"><b>Pendiente:</b><ul>${c.warnings.map((w) => html`<li>${w}</li>`)}</ul></div>` : html`<div class="part-ok">✓ El comité está al día.</div>`}
    <div class="actions" style="margin:10px 0"><a class="btn small" href="/api/committees/${c.id}/acta" target="_blank" rel="noopener">${c.kind === 'delegado' ? 'Acta del delegado' : 'Acta de constitución'}</a>
      <button class="btn small" type="button" data-dt>Datos para registrar en la DT</button>
      ${m ? html`<button class="btn small" type="button" data-renew>Convocar renovación</button>` : ''}</div>
    ${c.milestones.length ? html`<h4>Plazos</h4><ul class="ds-ms">${c.milestones.map((x) => html`<li class="${x.late ? 'late' : ''}"><span>${x.label}</span><b>${fmtDate(x.date)}</b></li>`)}</ul>` : ''}
    <div class="ds-members">${c.kind === 'delegado' ? '' : memberList('empresa')}${memberList('trabajadores')}</div>
    ${m ? html`<h4>Datos del comité</h4><form class="form" id="cf">
      <div class="row2"><label>Inicio<input type="date" id="cf-start" value="${c.start_date ?? ''}"></label><label>Término<input type="date" id="cf-end" value="${c.end_date ?? ''}"></label></div>
      ${c.kind === 'delegado' ? '' : html`<div class="row2"><label>Presidente<select id="cf-pres">${opt(c.president_id)}</select></label><label>Secretario<select id="cf-sec">${opt(c.secretary_id)}</select></label></div>
      <label>Representante aforado (lo designan los titulares de los trabajadores)<select id="cf-afo">${opt(c.aforado_id)}</select></label>`}
      <div class="row2"><label>Registrado en la DT el<input type="date" id="cf-dt" value="${c.dt_registered_at ?? ''}"></label><label>Folio o comprobante DT<input id="cf-folio" maxlength="60" value="${c.dt_folio ?? ''}"></label></div>
      <div class="sgi-file"><span class="lbl">Acta firmada (PDF o foto)</span><span class="sgi-file-now">${c.acta_file_id ? html`<a href="/api/files/${c.acta_file_id}" target="_blank" rel="noopener">📎 Ver acta</a>` : html`<span class="hint">Sin archivo</span>`}</span>
        <label class="btn small">Adjuntar<input type="file" id="cf-file" accept=".pdf,image/*" hidden></label></div>
      <p class="form-error" id="cf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button><button class="btn danger" type="button" data-archive>Archivar</button></div></form>` : ''}`);
  drawer.classList.add('wide');
  let actaId = c.acta_file_id;
  $('#cf-file', drawer)?.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { const r = await api.post('/api/sgi/files', { file: await dataUrlOf(f), filename: f.name }); actaId = r.id; mount($('.sgi-file-now', drawer), html`<span class="pill ok">📎 ${f.name}</span>`); } catch (err) { showError(err); }
  });
  $('#cf', drawer)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = { start_date: $('#cf-start', drawer).value || null, end_date: $('#cf-end', drawer).value || null, dt_registered_at: $('#cf-dt', drawer).value || null, dt_folio: $('#cf-folio', drawer).value, acta_file_id: actaId || null };
    if (c.kind !== 'delegado') Object.assign(b, { president_id: $('#cf-pres', drawer).value || null, secretary_id: $('#cf-sec', drawer).value || null, aforado_id: $('#cf-afo', drawer).value || null });
    try { await api.put(`/api/committees/${c.id}`, b); toast('Comité actualizado.'); await reload(); openCommittee(c.id); } catch (err) { $('#cf-err', drawer).textContent = err.message; }
  });
  drawer.addEventListener('click', async (e) => {
    if (e.target.closest('[data-archive]')) {
      if (!(await ask('El comité dejará de aparecer como vigente; sus actas y sesiones se conservan.', { title: '¿Archivar?', confirmLabel: 'Archivar', danger: true }))) return;
      await api.del(`/api/committees/${c.id}`).then(() => { closeDrawer(); reload(); }).catch(showError);
    }
    const add = e.target.closest('[data-add]');
    if (add) openMember(c, null, add.dataset.add);
    const mem = e.target.closest('[data-mem]');
    if (mem) openMember(c, c.members.find((x) => x.id === mem.dataset.mem));
    if (e.target.closest('[data-dt]')) openDtData(c);
    if (e.target.closest('[data-renew]')) newElection(c.site_id, c.kind, c.id);
  });
}

async function openMember(c, mem, side = mem?.side) {
  const { workers } = await cachedGet('/api/workers').catch(() => ({ workers: [] }));
  const drawer = openDrawer(html`${closeButton}<h3>${mem ? 'Editar miembro' : 'Agregar miembro'}</h3>
    <form class="form" id="mf">
      ${mem ? '' : html`<label>Desde Personas (opcional)<select id="mf-w"><option value="">—</option>${workers.map((w) => html`<option value="${w.id}">${w.full_name} · ${w.rut_fmt ?? w.rut}</option>`)}</select></label>`}
      <label>Nombre<input id="mf-name" maxlength="120" value="${mem?.full_name ?? ''}"></label>
      <div class="row2"><label>RUT<input id="mf-rut" value="${mem?.rut_fmt ?? ''}"></label><label>Cargo en la empresa<input id="mf-job" maxlength="120" value="${mem?.job_title ?? ''}"></label></div>
      <div class="row2"><label>Representa<select id="mf-side">${[['empresa', 'Empresa'], ['trabajadores', 'Trabajadores']].map(([k, l]) => html`<option value="${k}" ${side === k ? 'selected' : ''}>${l}</option>`)}</select></label>
        <label>Calidad<select id="mf-role">${['titular', 'suplente'].map((k) => html`<option ${mem?.role === k ? 'selected' : ''}>${k}</option>`)}</select></label></div>
      <label>Sexo (para la equidad de género del art. 29)<select id="mf-g"><option value="">—</option>${Object.entries(GENDER).map(([k, l]) => html`<option value="${k}" ${mem?.gender === k ? 'selected' : ''}>${l}</option>`)}</select></label>
      <div class="row2"><label>Curso de orientación (fecha)<input type="date" id="mf-co" value="${mem?.course_orientation ?? ''}"></label><label>Curso de 20 horas (fecha)<input type="date" id="mf-20" value="${mem?.course_20h ?? ''}"></label></div>
      <p class="form-error" id="mf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${mem ? html`<button class="btn" type="button" data-cease>Cesar en el cargo</button><button class="btn danger" type="button" data-del>Eliminar</button>` : ''}</div>
    </form>`);
  $('#mf-w', drawer)?.addEventListener('change', (e) => {
    const w = workers.find((x) => x.id === e.target.value); if (!w) return;
    $('#mf-name', drawer).value = w.full_name; $('#mf-rut', drawer).value = w.rut_fmt ?? w.rut; $('#mf-job', drawer).value = w.job_title ?? '';
  });
  $('#mf', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = { full_name: $('#mf-name', drawer).value, rut: $('#mf-rut', drawer).value || null, job_title: $('#mf-job', drawer).value, side: $('#mf-side', drawer).value, role: $('#mf-role', drawer).value, gender: $('#mf-g', drawer).value || null, course_orientation: $('#mf-co', drawer).value || null, course_20h: $('#mf-20', drawer).value || null };
    const w = $('#mf-w', drawer)?.value; if (w) b.worker_id = w;
    try {
      if (mem) await api.put(`/api/committees/${c.id}/members/${mem.id}`, b); else await api.post(`/api/committees/${c.id}/members`, b);
      await reload(); openCommittee(c.id);
    } catch (err) { $('#mf-err', drawer).textContent = err.message; }
  });
  drawer.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cease]')) {
      const why = await askText('Motivo (dejó la empresa, 2 inasistencias seguidas sin causa, renuncia):', 'Dejó de trabajar en la empresa', { title: 'Cesar en el cargo', confirmLabel: 'Cesar' });
      if (why === null) return;
      await api.put(`/api/committees/${c.id}/members/${mem.id}`, { active: false, end_reason: why }).then(async () => { toast('Cesó en el cargo: promueve a su suplente como titular.'); await reload(); openCommittee(c.id); }).catch(showError);
    }
    if (e.target.closest('[data-del]')) {
      if (!(await ask('Para conservar el historial, usa Cesar en el cargo.', { title: '¿Eliminar a esta persona del comité?', confirmLabel: 'Eliminar', danger: true }))) return;
      await api.del(`/api/committees/${c.id}/members/${mem.id}`).then(async () => { await reload(); openCommittee(c.id); }).catch(showError);
    }
  });
}

// La Dirección del Trabajo no ofrece integración automática: Prevenzo deja los datos listos para copiar en su sitio.
function openDtData(c) {
  const active = c.members.filter((x) => x.active);
  const nameOf = (id) => active.find((x) => x.id === id)?.full_name ?? 'pendiente';
  const lines = [
    `Empresa: ${state.org.name}${state.org.rut ? ` · RUT ${state.org.rut}` : ''}`,
    `Tipo: ${c.kind_label}`, `Lugar: ${c.site_name}`, `Periodo: ${fmtDate(c.start_date)} al ${fmtDate(c.end_date)}`,
    ...(c.kind === 'delegado' ? [] : [`Presidente: ${nameOf(c.president_id)}`, `Secretario: ${nameOf(c.secretary_id)}`, `Aforado: ${nameOf(c.aforado_id)}`]),
    '', ...active.map((x) => `${x.side === 'empresa' ? 'Empresa' : 'Trabajadores'} · ${x.role} · ${x.full_name} · ${x.rut_fmt || 'sin RUT'}${x.votes != null ? ` · ${x.votes} votos` : ''}`),
  ].join('\n');
  const drawer = openDrawer(html`${closeButton}<h3>Registro en la Dirección del Trabajo</h3>
    <p>El acta de constitución se registra en el sitio web de la Dirección del Trabajo <b>dentro de 15 días hábiles</b> desde la elección (DS 44, art. 36). La DT no tiene una conexión automática para otros sistemas, así que Prevenzo te deja todo listo:</p>
    <ol><li>Descarga el <a href="/api/committees/${c.id}/acta" target="_blank" rel="noopener">acta de constitución</a> y el acta de elección, y fírmalas.</li>
      <li>Entra a <b>dt.gob.cl</b> (Mi DT) con la Clave Única del representante legal o de quien tenga poder.</li>
      <li>Busca el trámite de registro del Comité Paritario (o del Delegado de SST) y copia estos datos:</li></ol>
    <textarea class="mono" rows="${Math.min(18, lines.split('\n').length + 1)}" readonly id="dt-t">${lines}</textarea>
    <div class="actions"><button class="btn primary small" type="button" id="dt-copy">Copiar datos</button></div>
    <ol start="4"><li>Adjunta las actas firmadas y envía.</li><li>Vuelve aquí y anota la fecha y el folio en <b>Datos del comité</b>: el pendiente se cierra solo.</li></ol>
    <p class="hint">Con el asistente del SGI puedes resolver dudas del trámite o de la fiscalización.</p>`);
  $('#dt-copy', drawer).addEventListener('click', async () => { try { await navigator.clipboard.writeText(lines); toast('Datos copiados.'); } catch { $('#dt-t', drawer).select(); } });
}

// ───────────── Elecciones ─────────────
function paintElecciones(el) {
  const list = data.elections;
  mount(el, html`
    <section class="panel" style="margin-bottom:12px"><div class="top" style="margin:0"><div><h2 style="margin:0">Votación online segura</h2>
      <p class="hint" style="max-width:760px">Cada persona del padrón recibe una <b>credencial con código y QR</b> (o vota en la <b>mesa</b> con su cédula en una tablet). El voto se guarda separado de la identidad, con comprobante para verificar que fue contado y registro de auditoría. Al cerrar, Prevenzo hace el escrutinio con las reglas del DS 44 (3 titulares, 3 suplentes, equidad de género y sorteo de empates) y genera el acta.</p></div>
      ${manage() ? html`<button class="btn primary" type="button" data-new-el>Nueva elección</button>` : ''}</div></section>
    ${list.length ? html`<div class="list">${list.map((e) => html`<button class="item" type="button" data-el="${e.id}"><span><span class="t">${e.title}</span><br><span class="m">${e.kind_label} · ${e.site_name}${e.opens_at ? ` · ${fmtDateTime(e.opens_at)}` : ''}${e.closes_at ? ` → ${fmtDateTime(e.closes_at)}` : ''}</span></span>
      <span class="r"><span class="pill ${EL_ST[e.status][1]}">${EL_ST[e.status][0]}</span><br><span class="hint">${e.voters.v ?? 0} de ${e.voters.n} votaron</span></span></button>`)}</div>`
      : html`<div class="panel empty"><p>Sin elecciones todavía.</p></div>`}`);
  el.onclick = (e) => {
    const x = e.target.closest('[data-el]');
    if (x) openElection(x.dataset.el);
    if (e.target.closest('[data-new-el]')) newElection();
  };
}

function newElection(siteId = '', kind = 'cphs', committeeId = '') {
  const today = new Date();
  const iso = (d) => d.toISOString().slice(0, 10);
  const plus = (n) => { const d = new Date(today); d.setDate(d.getDate() + n); return d; };
  const drawer = openDrawer(html`${closeButton}<h3>Nueva elección</h3>
    <p class="hint">La convocatoria se publica con <b>al menos 15 días</b> de anticipación (art. 27) y, si renuevas un comité, la votación debe ser al menos 5 días antes de su término (art. 28).</p>
    <form class="form" id="ne">
      <label>Elección de<select id="ne-kind"><option value="cphs" ${kind === 'cphs' ? 'selected' : ''}>Comité Paritario (3 titulares y 3 suplentes)</option><option value="faena" ${kind === 'faena' ? 'selected' : ''}>Comité Paritario de Faena</option><option value="delegado" ${kind === 'delegado' ? 'selected' : ''}>Delegado de SST</option></select></label>
      <label>Obra<select id="ne-site"><option value="">Toda la empresa</option>${siteOptions(siteId || '')}</select></label>
      <div class="row2"><label>Fecha de convocatoria<input type="date" id="ne-conv" value="${iso(today)}"></label><label>Convoca<input id="ne-by" maxlength="160" placeholder="Presidente del comité saliente / sindicato"></label></div>
      <div class="row2"><label>Abre la votación<input type="datetime-local" id="ne-open" value="${iso(plus(15))}T08:00"></label><label>Cierra la votación<input type="datetime-local" id="ne-close" value="${iso(plus(15))}T18:00"></label></div>
      <label>Preferencias por votante<input type="number" id="ne-vpv" min="1" max="6" value="1"></label>
      <p class="form-error" id="ne-err" role="alert"></p><button class="btn primary" type="submit">Crear elección</button></form>`);
  $('#ne', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = (v) => (v ? new Date(v).toISOString() : null);
    try {
      const r = await api.post('/api/elections', { kind: $('#ne-kind', drawer).value, site_id: $('#ne-site', drawer).value || null, committee_id: committeeId || null, convened_on: $('#ne-conv', drawer).value, convened_by: $('#ne-by', drawer).value, opens_at: d($('#ne-open', drawer).value), closes_at: d($('#ne-close', drawer).value), votes_per_voter: Number($('#ne-vpv', drawer).value) });
      await reload(); openElection(r.id);
    } catch (err) { $('#ne-err', drawer).textContent = err.message; }
  });
}

async function openElection(id) {
  let e;
  try { e = await api.get(`/api/elections/${id}`); } catch (err) { showError(err); return; }
  const m = manage();
  const url = `${location.origin}${e.public_url}`;
  const r = e.results;
  const prep = e.status === 'preparacion';
  const local = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  const drawer = openDrawer(html`${closeButton}<h3>${e.title}</h3>
    <p><span class="pill ${EL_ST[e.status][1]}">${EL_ST[e.status][0]}</span> <span class="hint">${e.kind_label} · ${e.site_name}</span></p>
    ${e.warnings.length ? html`<div class="sgi-warn"><b>Revisa:</b><ul>${e.warnings.map((w) => html`<li>${w}</li>`)}</ul></div>` : ''}
    <div class="grid g4" style="margin:12px 0"><div class="kpi"><span class="v">${e.voters_total}</span><span class="l">en el padrón</span></div><div class="kpi"><span class="v">${e.voted}</span><span class="l">votaron</span></div><div class="kpi"><span class="v">${e.participation}%</span><span class="l">participación</span></div><div class="kpi"><span class="v">${e.candidates.length}</span><span class="l">candidatos</span></div></div>
    <div class="actions"><a class="btn small" href="/api/elections/${e.id}/convocatoria" target="_blank" rel="noopener">📄 Convocatoria</a>
      ${e.status === 'cerrada' ? html`<a class="btn small" href="/api/elections/${e.id}/acta" target="_blank" rel="noopener">📄 Acta de elección</a>` : ''}
      ${m && prep ? html`<button class="btn small primary" type="button" data-open>▶ Abrir votación</button><button class="btn small danger" type="button" data-del>Eliminar</button>` : ''}
      ${m && e.status === 'abierta' ? html`<button class="btn small primary" type="button" data-mesa>🗳 Mesa de votación</button><button class="btn small" type="button" data-paper>Votos en papel</button><button class="btn small danger" type="button" data-close-v>■ Cerrar y escrutar</button>` : ''}</div>

    ${r ? html`<h4>Resultados</h4>
      ${r.ties.length ? html`<div class="sgi-warn"><b>Empate:</b> ${r.ties.map((t) => `${t.names.join(', ')} con ${t.votes} votos`).join(' · ')}. El DS 44 lo resuelve por sorteo.${m ? html` <button class="btn small" type="button" data-sorteo>Realizar sorteo</button>` : ''}</div>` : ''}
      <table class="sgi-table ds-res"><thead><tr><th>Lugar</th><th>Candidato</th><th>Votos</th><th>Resultado</th></tr></thead><tbody>${r.table.map((t) => html`<tr><td>${t.position}</td><td>${t.full_name}${t.gender ? html` <span class="hint">(${t.gender})</span>` : ''}</td><td class="mono">${t.votes}</td><td class="${['Titular', 'Suplente'].includes(t.result) ? 'win' : ''}">${t.result}</td></tr>`)}</tbody></table>
      <p class="hint">${r.online} voto(s) electrónicos · ${r.paper} en papel · ${r.blank} en blanco.${r.gender_note ? ` ${r.gender_note}` : ''}${r.tie_break ? ` Sorteo realizado el ${fmtDateTime(r.tie_break.at)} por ${r.tie_break.by}.` : ''}</p>
      ${m && !r.ties.length ? html`<div class="actions"><button class="btn primary" type="button" data-apply>Conformar el ${e.kind === 'delegado' ? 'delegado' : 'comité'} con estos resultados</button></div><p class="hint">Crea el comité del nuevo periodo (2 años) con los titulares y suplentes electos. Luego agrega a los representantes de la empresa y designa al aforado.</p>` : ''}` : ''}

    ${e.status === 'abierta' || (prep && e.voters_total) ? html`<h4>Enlace de votación</h4><div class="sgi-qr" style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div style="width:120px">${raw(qrSvg(url))}</div><div><p class="mono" style="word-break:break-all">${url}</p><p class="hint">Este enlace solo sirve con la credencial personal (RUT + código). Publícalo junto a la convocatoria.</p></div></div>` : ''}

    ${m && e.status !== 'cerrada' ? html`<h4>Datos</h4><form class="form" id="ef">
      <div class="row2"><label>Convocatoria<input type="date" id="ef-conv" value="${e.convened_on ?? ''}"></label><label>Convoca<input id="ef-by" value="${e.convened_by ?? ''}" maxlength="160"></label></div>
      <div class="row2"><label>Abre<input type="datetime-local" id="ef-open" value="${local(e.opens_at)}"></label><label>Cierra<input type="datetime-local" id="ef-close" value="${local(e.closes_at)}"></label></div>
      ${prep ? html`<div class="row2"><label>Titulares<input type="number" id="ef-t" min="1" max="6" value="${e.seats_titular}"></label><label>Suplentes<input type="number" id="ef-s" min="0" max="6" value="${e.seats_suplente}"></label></div><label>Preferencias por votante<input type="number" id="ef-v" min="1" max="6" value="${e.votes_per_voter}"></label>` : ''}
      <p class="form-error" id="ef-err" role="alert"></p><button class="btn small" type="submit">Guardar datos</button></form>` : ''}

    <h4>Candidatos (${e.candidates.length})</h4>
    ${e.candidates.length ? html`<div class="list">${e.candidates.map((c) => html`<div class="item" style="cursor:default"><span><span class="t">${c.full_name}</span> ${c.gender ? html`<span class="pill mute">${GENDER[c.gender]}</span>` : html`<span class="pill warn">indica sexo</span>`}<br>
      <span class="m">${c.rut_fmt}${c.job_title ? ` · ${c.job_title}` : ''} · requisitos: ${['edad', 'lectura', 'antiguedad', 'curso'].map((k) => `${{ edad: '+18', lectura: 'lee/escribe', antiguedad: '1 año', curso: 'curso' }[k]} ${c.checks[k] === true ? '✓' : c.checks[k] === false ? '✗' : '?'}`).join(' · ')}</span></span>
      ${m && e.status !== 'cerrada' ? html`<span class="r"><button class="btn small" type="button" data-cand="${c.id}">Editar</button></span>` : ''}</div>`)}</div>` : html`<p class="hint">Inscribe a quienes postulan. Sus nombres aparecen en la convocatoria y en la papeleta.</p>`}
    ${m && prep ? html`<button class="btn small" type="button" data-cand-new>+ Inscribir candidato</button>` : ''}

    <h4>Padrón (${e.voters_total})</h4>
    ${m && e.status !== 'cerrada' ? html`<div class="actions"><button class="btn small" type="button" data-padron>Cargar desde Personas${e.site_id ? ' de la obra' : ''}</button>${e.site_id ? html`<button class="btn small" type="button" data-padron-all>De todas las obras</button>` : ''}<button class="btn small" type="button" data-voter-new>+ Agregar persona</button>
      ${e.voters_total ? html`<button class="btn small primary" type="button" data-cred="missing">🎫 Credenciales nuevas (${e.voters.filter((v) => !v.has_code && !v.voted_at).length})</button><button class="btn small" type="button" data-cred="all">Reemitir todas</button>` : ''}</div>` : ''}
    ${e.voters_total ? html`<input type="search" id="vq" placeholder="Buscar en el padrón" aria-label="Buscar en el padrón" style="margin:8px 0;width:100%">
      <div class="tw" style="max-height:340px;overflow:auto"><table class="sgi-table"><thead><tr><th>Nombre</th><th>RUT</th><th>Credencial</th><th>Votó</th><th></th></tr></thead><tbody>${e.voters.map((v) => html`<tr data-vrow="${v.full_name.toLowerCase()} ${v.rut}"><td>${v.full_name}</td><td class="mono">${v.rut_fmt}</td><td>${v.voted_at ? '—' : v.has_code ? html`<span class="pill ok">entregada</span>` : html`<span class="pill mute">sin emitir</span>`}</td><td>${v.voted_at ? html`<span class="pill ok">✓ ${v.channel}</span>` : ''}</td>
        <td>${m && !v.voted_at && e.status !== 'cerrada' ? html`<button class="linkbtn" type="button" data-cred-one="${v.rut}">credencial</button> · <button class="linkbtn" type="button" data-vdel="${v.rut}">quitar</button>` : ''}</td></tr>`)}</tbody></table></div>` : html`<p class="hint">Carga el padrón desde Personas: todos los trabajadores activos pueden votar (art. 27).</p>`}

    ${e.log.length ? html`<details><summary>Registro de auditoría (${e.log.length})</summary><ul class="ds-ms">${e.log.map((l) => html`<li><span>${l.event}${l.full_name ? html` <span class="hint">· ${l.full_name}</span>` : ''}</span><span class="hint">${fmtDateTime(l.at)}</span></li>`)}</ul></details>` : ''}`);
  drawer.classList.add('wide');
  const again = async () => { await reload(); openElection(e.id); };
  $('#vq', drawer)?.addEventListener('input', (ev) => { const q = ev.target.value.toLowerCase(); $$('[data-vrow]', drawer).forEach((tr) => { tr.hidden = q && !tr.dataset.vrow.includes(q); }); });
  $('#ef', drawer)?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const d = (v) => (v ? new Date(v).toISOString() : null);
    const b = { convened_on: $('#ef-conv', drawer).value || null, convened_by: $('#ef-by', drawer).value, opens_at: d($('#ef-open', drawer).value), closes_at: d($('#ef-close', drawer).value) };
    if (prep) Object.assign(b, { seats_titular: Number($('#ef-t', drawer).value), seats_suplente: Number($('#ef-s', drawer).value), votes_per_voter: Number($('#ef-v', drawer).value) });
    await api.put(`/api/elections/${e.id}`, b).then(() => { toast('Guardado.'); again(); }).catch((err) => { $('#ef-err', drawer).textContent = err.message; });
  });
  drawer.addEventListener('click', async (ev) => {
    const t = ev.target;
    const act = async (fn, msg) => { try { await fn(); if (msg) toast(msg); again(); } catch (err) { showError(err); } };
    if (t.closest('[data-open]')) { if (await ask('Al abrir la votación ya no se pueden cambiar los candidatos ni el número de cargos.', { title: '¿Abrir?', confirmLabel: 'Abrir votación' })) await act(() => api.post(`/api/elections/${e.id}/open`, {}), 'Votación abierta.'); }
    else if (t.closest('[data-close-v]')) { if (await ask('Se cerrará la votación y se hará el escrutinio. Las credenciales dejarán de funcionar.', { title: '¿Cerrar?', confirmLabel: 'Cerrar votación', danger: true })) await act(() => api.post(`/api/elections/${e.id}/close`, {}), 'Votación cerrada: revisa los resultados y el acta.'); }
    else if (t.closest('[data-del]')) { if (await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar esta elección?', confirmLabel: 'Eliminar', danger: true })) { await api.del(`/api/elections/${e.id}`).then(() => { closeDrawer(); reload(); }).catch(showError); } }
    else if (t.closest('[data-sorteo]')) await act(() => api.post(`/api/elections/${e.id}/sorteo`, {}), 'Sorteo realizado y registrado en el acta.');
    else if (t.closest('[data-apply]')) {
      try { const x = await api.post(`/api/elections/${e.id}/apply`, {}); toast('Comité conformado: agrega a los representantes de la empresa y designa al aforado.'); closeDrawer(); await reload(); openCommittee(x.committee_id); } catch (err) { showError(err); }
    }
    else if (t.closest('[data-padron]')) await act(async () => { const x = await api.post(`/api/elections/${e.id}/voters`, { from: 'workers' }); toast(`${x.added} persona(s) agregadas al padrón.`); });
    else if (t.closest('[data-padron-all]')) await act(async () => { const x = await api.post(`/api/elections/${e.id}/voters`, { from: 'workers', all_sites: true }); toast(`${x.added} persona(s) agregadas al padrón.`); });
    else if (t.closest('[data-voter-new]')) {
      const name = await askText('Nombre completo:', '', { title: 'Agregar al padrón', confirmLabel: 'Continuar' }); if (!name) return;
      const rut = await askText('RUT:', '', { title: 'Agregar al padrón', confirmLabel: 'Agregar' }); if (!rut) return;
      if (!isValidRut(rut)) { showError(new Error('El RUT no es válido.')); return; }
      await act(() => api.post(`/api/elections/${e.id}/voters`, { voters: [{ full_name: name, rut: normalizeRut(rut) }] }), 'Agregado al padrón.');
    } else if (t.closest('[data-vdel]')) await act(() => api.del(`/api/elections/${e.id}/voters/${encodeURIComponent(t.closest('[data-vdel]').dataset.vdel)}`), 'Quitado del padrón.');
    else if (t.closest('[data-cred]')) {
      const all = t.closest('[data-cred]').dataset.cred === 'all';
      if (all && !(await ask('Se generarán códigos nuevos para todo el padrón y los anteriores dejarán de servir.', { title: '¿Continuar?', confirmLabel: 'Sí, generar', danger: true }))) return;
      try { const x = await api.post(`/api/elections/${e.id}/credentials`, { missing_only: !all }); printCredentials(e, x.credentials); again(); } catch (err) { showError(err); }
    } else if (t.closest('[data-cred-one]')) {
      const rut = t.closest('[data-cred-one]').dataset.credOne;
      if (!(await ask('Se generará un código nuevo para esta persona y el anterior dejará de servir.', { title: '¿Continuar?', confirmLabel: 'Sí, generar', danger: true }))) return;
      try { const x = await api.post(`/api/elections/${e.id}/credentials`, { ruts: [rut] }); printCredentials(e, x.credentials); again(); } catch (err) { showError(err); }
    } else if (t.closest('[data-cand-new]')) openCandidate(e, null);
    else if (t.closest('[data-cand]')) openCandidate(e, e.candidates.find((c) => c.id === t.closest('[data-cand]').dataset.cand));
    else if (t.closest('[data-mesa]')) openMesa(e);
    else if (t.closest('[data-paper]')) openPaper(e);
  });
}

async function openCandidate(e, c) {
  const { workers } = await cachedGet('/api/workers').catch(() => ({ workers: [] }));
  const ck = c?.checks ?? {};
  const tri = (k, label) => html`<label>${label}<select data-ck="${k}"><option value="">Sin verificar</option><option value="1" ${ck[k] === true ? 'selected' : ''}>Cumple</option><option value="0" ${ck[k] === false ? 'selected' : ''}>No cumple</option></select></label>`;
  const drawer = openDrawer(html`${closeButton}<h3>${c ? 'Candidatura' : 'Inscribir candidato'}</h3>
    <form class="form" id="cf">
      ${c ? '' : html`<label>Desde Personas<select id="cf-w"><option value="">—</option>${workers.map((w) => html`<option value="${w.id}">${w.full_name}</option>`)}</select></label><p class="hint">O escribe los datos si no está en Personas.</p>`}
      <label>Nombre<input id="cf-name" maxlength="120" value="${c?.full_name ?? ''}" ${c && e.status !== 'preparacion' ? 'disabled' : ''}></label>
      <div class="row2"><label>RUT<input id="cf-rut" value="${c?.rut_fmt ?? ''}" ${c ? 'disabled' : ''}></label><label>Cargo<input id="cf-job" maxlength="120" value="${c?.job_title ?? ''}"></label></div>
      <label>Sexo (para la equidad de género)<select id="cf-g"><option value="">—</option>${Object.entries(GENDER).map(([k, l]) => html`<option value="${k}" ${c?.gender === k ? 'selected' : ''}>${l}</option>`)}</select></label>
      <h4>Requisitos (art. 32)</h4>
      <div class="row2">${tri('edad', 'Mayor de 18 años')}${tri('lectura', 'Sabe leer y escribir')}</div>
      <div class="row2">${tri('antiguedad', '1 año en la empresa')}${tri('curso', 'Curso de orientación (o lo hará)')}</div>
      <p class="form-error" id="cf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${c && e.status === 'preparacion' ? html`<button class="btn danger" type="button" data-rm>Retirar candidatura</button>` : ''}</div>
    </form>`);
  $('#cf-w', drawer)?.addEventListener('change', (ev) => { const w = workers.find((x) => x.id === ev.target.value); if (w) { $('#cf-name', drawer).value = w.full_name; $('#cf-rut', drawer).value = w.rut_fmt ?? w.rut; $('#cf-job', drawer).value = w.job_title ?? ''; } });
  $('#cf', drawer).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const checks = Object.fromEntries($$('[data-ck]', drawer).map((s) => [s.dataset.ck, s.value === '1' ? true : s.value === '0' ? false : null]));
    const b = { full_name: $('#cf-name', drawer).value, job_title: $('#cf-job', drawer).value, gender: $('#cf-g', drawer).value || null, checks };
    if (!c) { b.rut = $('#cf-rut', drawer).value || undefined; b.worker_id = $('#cf-w', drawer).value || undefined; }
    try {
      if (c) await api.put(`/api/elections/${e.id}/candidates/${c.id}`, b); else await api.post(`/api/elections/${e.id}/candidates`, b);
      await reload(); openElection(e.id);
    } catch (err) { $('#cf-err', drawer).textContent = err.message; }
  });
  $('[data-rm]', drawer)?.addEventListener('click', async () => { if (await ask('La persona dejará de aparecer en la papeleta.', { title: '¿Retirar esta candidatura?', confirmLabel: 'Retirar', danger: true })) await api.del(`/api/elections/${e.id}/candidates/${c.id}`).then(async () => { await reload(); openElection(e.id); }).catch(showError); });
}

// Credenciales imprimibles: se muestran una sola vez (Prevenzo guarda solo su huella).
function printCredentials(e, creds) {
  if (!creds.length) { toast('No hay credenciales nuevas que emitir.'); return; }
  const base = `${location.origin}${e.public_url}`;
  const cards = creds.map((c) => `<div class="cred"><div class="q">${qrSvg(`${base}.${c.code.replace('-', '')}`)}</div><div><b>${escHtml(c.full_name)}</b><br><span>${c.rut_fmt}</span><br><span class="code">${c.code}</span><br><small>${escHtml(e.title)}<br>Escanea el QR o entra a ${escHtml(location.host)}/votar.html e ingresa tu RUT y este código. Es personal y secreto.</small></div></div>`).join('');
  const w = window.open('', '_blank');
  if (!w) { toast('Permite las ventanas emergentes para imprimir las credenciales.', 'err'); return; }
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Credenciales de votación</title><style>
    body{font:12px system-ui,sans-serif;margin:16px;color:#17211e} h1{font-size:16px} .grid{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
    .cred{display:flex;gap:10px;border:1.5px dashed #1c5a4c;border-radius:8px;padding:10px;break-inside:avoid} .q{width:110px;flex-shrink:0} .q svg{width:110px;height:110px}
    .code{font:700 20px ui-monospace,monospace;letter-spacing:.12em;color:#1c5a4c} small{color:#5b6b66} @media print{.no{display:none}}
  </style></head><body><p class="no"><b>Imprime y recorta</b> (Ctrl+P). Estas credenciales no se vuelven a mostrar: si alguien pierde la suya, reemítela desde el padrón.</p><h1>${escHtml(e.title)}</h1><div class="grid">${cards}</div></body></html>`);
  w.document.close();
  toast(`${creds.length} credencial(es) emitidas.`);
}
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Mesa de votación en tablet: la persona a cargo verifica la cédula y habilita; el votante marca en la misma pantalla.
async function openMesa(e) {
  const info = await fetch(`/api/public/vote/${encodeURIComponent(e.token)}`).then((x) => x.json());
  const overlay = document.createElement('div');
  overlay.className = 'mesa';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  document.body.appendChild(overlay);
  const close = () => { overlay.remove(); openElection(e.id); };
  const step1 = (msg = '') => {
    mount(overlay, html`<div class="part-card panel"><div class="top" style="margin:0"><h2 style="margin:0">🗳 Mesa de votación</h2><button class="btn small" type="button" data-x>Salir de la mesa</button></div>
      <p class="hint">${e.title}. Verifica la cédula de identidad de la persona e ingresa su RUT. Luego entrégale la pantalla para que vote en privado.</p>
      ${msg ? html`<div class="part-ok" role="status">${msg}</div>` : ''}
      <form class="form" id="m1"><label>RUT del votante<input id="m-rut" required autocomplete="off" placeholder="12.345.678-5" autofocus></label><p class="form-error" id="m-err" role="alert"></p><button class="btn primary" type="submit">Habilitar voto</button></form></div>`);
    $('[data-x]', overlay).onclick = close;
    $('#m1', overlay).addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const t = await api.post(`/api/elections/${e.id}/mesa`, { rut: $('#m-rut', overlay).value });
        mount(overlay, html`<div class="part-card panel"><p class="hint">Votante: <b>${t.full_name}</b></p><div id="m-bal"></div></div>`);
        renderBallot($('#m-bal', overlay), info, { rut: t.rut, ticket: t.ticket }, { token: e.token, onDone: (r) => step1(`✓ Voto registrado (comprobante ${r.receipt}). Siguiente votante.`) });
      } catch (err) { $('#m-err', overlay).textContent = err.message; }
    });
  };
  step1();
}

function openPaper(e) {
  const drawer = openDrawer(html`${closeButton}<h3>Votos en papel</h3>
    <p class="hint">Si parte de la votación se hizo con papeletas, registra aquí el conteo de la mesa antes de cerrar. Se suma al escrutinio electrónico.</p>
    <form class="form" id="pp">${e.candidates.map((c) => html`<label>${c.full_name}<input type="number" min="0" data-pc="${c.id}" value="${c.paper_votes}"></label>`)}
      <div class="row2"><label>Votos en blanco o nulos<input type="number" min="0" id="pp-b" value="${e.paper_blank}"></label><label>Total de personas que votaron en papel<input type="number" min="0" id="pp-v" value="${e.paper_voters}"></label></div>
      <label>RUT de quienes votaron en papel (uno por línea, para marcarlos en el padrón)<textarea id="pp-r" rows="4" placeholder="12.345.678-5"></textarea></label>
      <p class="form-error" id="pp-err" role="alert"></p><button class="btn primary" type="submit">Guardar conteo</button></form>`);
  $('#pp', drawer).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const counts = Object.fromEntries($$('[data-pc]', drawer).map((i) => [i.dataset.pc, Number(i.value || 0)]));
    const ruts = $('#pp-r', drawer).value.split(/\s+/).map((x) => x.trim()).filter(Boolean);
    try { await api.post(`/api/elections/${e.id}/paper`, { counts, blank: Number($('#pp-b', drawer).value || 0), voters: Number($('#pp-v', drawer).value || 0), ruts }); toast('Conteo en papel guardado.'); await reload(); openElection(e.id); } catch (err) { $('#pp-err', drawer).textContent = err.message; }
  });
}

// ───────────── Sesiones y acuerdos ─────────────
function paintSesiones(el) {
  const list = data.committees.filter((c) => c.kind !== 'delegado');
  if (!list.length) { mount(el, html`<div class="panel empty"><p>Primero registra o conforma un Comité Paritario.</p></div>`); return; }
  ui.committee = list.some((c) => c.id === ui.committee) ? ui.committee : list[0].id;
  const c = list.find((x) => x.id === ui.committee);
  const late = c.agreements.filter((a) => a.late);
  mount(el, html`
    <div class="filters">${list.length > 1 ? html`<select id="ss-c" aria-label="Comité">${list.map((x) => html`<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${x.name}</option>`)}</select>` : html`<b>${c.name}</b>`}
      ${manage() ? html`<button class="btn primary" type="button" data-ses-new>Nueva sesión</button>` : ''}</div>
    <div class="grid g2">
      <section class="panel"><h2>Sesiones (${c.sessions.length})</h2><p class="hint">Ordinaria una vez al mes; extraordinaria tras un accidente grave o fatal o un riesgo grave e inminente (art. 39).</p>
        ${c.sessions.length ? html`<div class="list">${c.sessions.map((s) => html`<button class="item" type="button" data-ses="${s.id}"><span><span class="t">Sesión N° ${s.number} · ${s.kind}</span><br><span class="m">${fmtDate(s.held_on)} · ${s.modality ?? ''}</span></span><span class="r"><a class="btn small" href="/api/committees/${c.id}/sessions/${s.id}/acta" target="_blank" rel="noopener">Acta</a></span></button>`)}</div>` : html`<p class="hint">Aún no hay sesiones.</p>`}</section>
      <section class="panel"><h2>Acuerdos ${late.length ? html`<span class="pill crit">${late.length} vencido(s)</span>` : ''}</h2>
        ${c.agreements.length ? html`<table class="sgi-table"><thead><tr><th>Acuerdo</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr></thead><tbody>${c.agreements.map((a) => html`<tr><td>${a.texto}<br><span class="hint">Sesión ${a.session_number}</span></td><td>${a.responsable}</td><td class="${a.late ? 'crit' : ''}">${fmtDate(a.plazo)}</td>
          <td>${manage() ? html`<select data-ag="${a.session_id}:${a.index}">${['Pendiente', 'En curso', 'Cumplido'].map((s) => html`<option ${a.estado === s ? 'selected' : ''}>${s}</option>`)}</select>` : a.estado}</td></tr>`)}</tbody></table>` : html`<p class="hint">Los acuerdos de cada sesión se siguen aquí con responsable y plazo.</p>`}</section>
    </div>`);
  $('#ss-c', el)?.addEventListener('change', (e) => { ui.committee = e.target.value; paintSesiones(el); });
  el.onclick = (e) => {
    if (e.target.closest('a')) return;
    if (e.target.closest('[data-ses-new]')) openSession(c, null);
    const s = e.target.closest('[data-ses]');
    if (s) openSession(c, s.dataset.ses);
  };
  el.onchange = async (e) => {
    const s = e.target.closest('[data-ag]');
    if (!s) return;
    const [sid, idx] = s.dataset.ag.split(':');
    try {
      const ses = await api.get(`/api/committees/${c.id}/sessions/${sid}`);
      ses.agreements[Number(idx)].estado = s.value;
      await api.put(`/api/committees/${c.id}/sessions/${sid}`, { held_on: ses.held_on, kind: ses.kind, modality: ses.modality, attendees: ses.attendees, topics: ses.topics, agreements: ses.agreements });
      toast('Acuerdo actualizado.'); reload();
    } catch (err) { showError(err); }
  };
}

async function openSession(c, sid) {
  const s = sid ? await api.get(`/api/committees/${c.id}/sessions/${sid}`).catch(showError) : { held_on: new Date().toISOString().slice(0, 10), kind: 'ordinaria', modality: 'presencial', attendees: [], topics: 'Lectura del acta anterior y seguimiento de acuerdos.\nAccidentes e incidentes del mes.\nInspecciones realizadas por el comité.\nAvance del programa de trabajo preventivo.', agreements: [] };
  if (!s) return;
  const active = c.members.filter((m) => m.active);
  const agRow = (a = {}) => html`<div class="row2 ag" style="grid-template-columns:2fr 1fr 1fr 1fr;align-items:end"><label>Acuerdo<input data-a="texto" value="${a.texto ?? ''}" maxlength="600"></label><label>Responsable<input data-a="responsable" value="${a.responsable ?? ''}" maxlength="120"></label><label>Plazo<input type="date" data-a="plazo" value="${a.plazo ?? ''}"></label><label>Estado<select data-a="estado">${['Pendiente', 'En curso', 'Cumplido'].map((x) => html`<option ${a.estado === x ? 'selected' : ''}>${x}</option>`)}</select></label></div>`;
  const drawer = openDrawer(html`${closeButton}<h3>${sid ? `Sesión N° ${s.number}` : 'Nueva sesión'}</h3>
    <form class="form" id="sf">
      <div class="row2"><label>Fecha<input type="date" id="sf-d" value="${s.held_on}" required></label><label>Tipo<select id="sf-k">${['ordinaria', 'extraordinaria'].map((k) => html`<option ${s.kind === k ? 'selected' : ''}>${k}</option>`)}</select></label></div>
      <label>Modalidad<select id="sf-m">${['presencial', 'remota', 'mixta'].map((k) => html`<option ${s.modality === k ? 'selected' : ''}>${k}</option>`)}</select></label>
      <fieldset><legend>Asistencia</legend>${active.map((m) => html`<label class="chk"><input type="checkbox" value="${m.id}" ${s.attendees.includes(m.id) ? 'checked' : ''}> ${m.full_name} <span class="hint">(${m.side === 'empresa' ? 'empresa' : 'trabajadores'}, ${m.role})</span></label>`)}</fieldset>
      <label>Temas tratados<textarea id="sf-t" rows="6" maxlength="8000">${s.topics ?? ''}</textarea></label>
      <h4>Acuerdos</h4><div id="ags">${(s.agreements.length ? s.agreements : [{}]).map(agRow)}</div>
      <button class="btn small" type="button" data-ag-add>+ Otro acuerdo</button>
      <p class="form-error" id="sf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar sesión</button>${sid ? html`<a class="btn" href="/api/committees/${c.id}/sessions/${sid}/acta" target="_blank" rel="noopener">Acta para firmar</a><button class="btn danger" type="button" data-sdel>Eliminar</button>` : ''}</div>
    </form>`);
  drawer.classList.add('wide');
  $('[data-ag-add]', drawer).addEventListener('click', () => $('#ags', drawer).insertAdjacentHTML('beforeend', agRow().s));
  $('[data-sdel]', drawer)?.addEventListener('click', async () => { if (await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar esta sesión?', confirmLabel: 'Eliminar', danger: true })) await api.del(`/api/committees/${c.id}/sessions/${sid}`).then(() => { closeDrawer(); reload(); }).catch(showError); });
  $('#sf', drawer).addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const agreements = $$('.ag', drawer).map((r) => Object.fromEntries($$('[data-a]', r).map((i) => [i.dataset.a, i.value]))).filter((a) => a.texto.trim());
    const b = { held_on: $('#sf-d', drawer).value, kind: $('#sf-k', drawer).value, modality: $('#sf-m', drawer).value, attendees: $$('fieldset input:checked', drawer).map((i) => i.value), topics: $('#sf-t', drawer).value, agreements };
    try {
      if (sid) await api.put(`/api/committees/${c.id}/sessions/${sid}`, b); else await api.post(`/api/committees/${c.id}/sessions`, b);
      toast('Sesión guardada.'); closeDrawer(); reload();
    } catch (err) { $('#sf-err', drawer).textContent = err.message; }
  });
}

// ───────────── Documentos y charlas (programa DS 44) ─────────────
async function paintMaterial(el) {
  await loadBase();
  const d = await api.get('/api/programs/ds44');
  const draw = async () => { const fresh = await api.get('/api/programs/ds44'); renderDetail(el, fresh, { tabs: ['implementacion', 'documentos', 'charlas', 'resumen'], headless: true, onChange: draw }); };
  renderDetail(el, d, { tabs: ['implementacion', 'documentos', 'charlas', 'resumen'], headless: true, onChange: draw });
}

void busy;
