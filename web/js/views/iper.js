import { $, html, mount, SEVERITY, fmtDate } from '../util.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask } from '../delete.js';
import { pageHead, siteOptions, siteParam, userOptions, downloadUrl } from './shared.js';

const PROB = { 1: 'Baja', 2: 'Media', 4: 'Alta' };
const CONS = { 1: 'Ligeramente dañino', 2: 'Dañino', 4: 'Extremadamente dañino' };
const LEVEL = { tolerable: 'Tolerable', moderado: 'Moderado', importante: 'Importante', intolerable: 'Intolerable' };
const LEVEL_CLASS = { tolerable: 'ok', moderado: 'info', importante: 'warn', intolerable: 'crit' };
const ACTION = {
  tolerable: 'Mantener los controles existentes.',
  moderado: 'Reducir el riesgo en un plazo definido.',
  importante: 'No iniciar el trabajo hasta reducir el riesgo.',
  intolerable: 'No iniciar ni continuar el trabajo hasta reducir el riesgo.',
};
const CTRL = { eliminacion: 'Eliminación', sustitucion: 'Sustitución', ingenieria: 'Ingeniería', administrativo: 'Administrativo', epp: 'EPP' };
const level = (p, c) => { const v = p * c; return v <= 2 ? 'tolerable' : v === 4 ? 'moderado' : v === 8 ? 'importante' : 'intolerable'; };
const SCALE = [1, 2, 4];

const filters = { level: '', q: '' };

export async function render(el) {
  const data = await api.get(`/api/iper${siteParam()}`);
  const write = can('iper.write');
  const rows = data.rows.filter((r) => (!filters.level || r.level === filters.level)
    && (!filters.q || `${r.process} ${r.activity} ${r.hazard} ${r.risk}`.toLowerCase().includes(filters.q.toLowerCase())));
  mount(el, html`
    ${pageHead('Matriz IPER', 'Identificación de peligros y evaluación de riesgos por obra, con sus medidas de control', html`
      <a class="btn" href="${downloadUrl('/api/reports/iper', { site: state.siteFilter })}" target="_blank" rel="noopener">Imprimir (PDF)</a>
      <a class="btn" href="${downloadUrl('/api/reports/iper', { site: state.siteFilter, format: 'xlsx' })}">Excel</a>
      ${write ? html`<button class="btn" id="i-import" type="button">⬆ Importar desde Excel</button><button class="btn" id="i-copy" type="button">Copiar de otra obra</button><button class="btn primary" id="i-new" type="button">Nueva fila</button>` : ''}`)}
    <div class="grid g2" style="margin-bottom:16px">
      <section class="panel"><h2>Resumen</h2>
        <div class="grid g4">${Object.keys(LEVEL).map((l) => html`<button class="kpi lvl-btn ${filters.level === l ? 'on' : ''}" type="button" data-level="${l}"><span class="v" style="color:var(--${LEVEL_CLASS[l] === 'ok' ? 'ok' : LEVEL_CLASS[l] === 'info' ? 'info' : LEVEL_CLASS[l] === 'warn' ? 'warn' : 'crit'})">${data.counts[l]}</span><span class="l">${LEVEL[l]}</span></button>`)}</div>
        ${data.without_controls ? html`<p class="hint" style="margin-top:12px"><span class="pill warn">${data.without_controls}</span> riesgo(s) sobre tolerable sin medidas de control.</p>` : ''}
        ${data.critical_without_residual ? html`<p class="hint"><span class="pill crit">${data.critical_without_residual}</span> riesgo(s) importante(s) o intolerable(s) sin evaluación residual.</p>` : ''}
      </section>
      <section class="panel"><h2>Matriz de riesgo</h2>
        <table class="riskgrid"><thead><tr><th>P \\ C</th>${SCALE.map((c) => html`<th>${c}<br><small>${CONS[c]}</small></th>`)}</tr></thead><tbody>
          ${[...SCALE].reverse().map((p) => html`<tr><th>${p}<br><small>${PROB[p]}</small></th>${SCALE.map((c) => html`<td class="lv-${level(p, c)}">${data.matrix[SCALE.indexOf(p)][SCALE.indexOf(c)] || ''}<small>${p * c}</small></td>`)}</tr>`)}
        </tbody></table>
      </section>
    </div>
    <div class="filters"><input id="i-q" type="search" placeholder="Buscar proceso, tarea o peligro" value="${filters.q}" aria-label="Buscar">
      ${filters.level ? html`<button class="btn small" type="button" data-level="">Quitar filtro: ${LEVEL[filters.level]}</button>` : ''}</div>
    <div class="tw"><table><thead><tr><th>Proceso / actividad</th><th>Peligro</th><th>Riesgo</th><th>P×C</th><th>Nivel</th><th>Controles</th><th>Residual</th></tr></thead><tbody>
      ${rows.map((r) => html`<tr tabindex="0" data-open data-row="${r.id}">
        <td><b>${r.process}</b><div class="hint">${r.activity}${state.siteFilter ? '' : ` · ${r.site_name}`}${r.routine ? '' : ' · no rutinaria'}</div></td>
        <td>${r.hazard}</td><td>${r.risk}</td><td class="mono">${r.probability}×${r.consequence}=${r.value}</td>
        <td><span class="pill ${LEVEL_CLASS[r.level]}">${LEVEL[r.level]}</span></td>
        <td>${r.controls.length ? html`${r.controls.length} medida(s)` : html`<span class="hint">sin controles</span>`}${r.open_actions ? html`<br><span class="pill warn">${r.open_actions} acción(es) abierta(s)</span>` : ''}</td>
        <td>${r.residual_level ? html`<span class="pill ${LEVEL_CLASS[r.residual_level]}">${LEVEL[r.residual_level]}</span>` : html`<span class="hint">—</span>`}</td></tr>`)}
      ${rows.length ? '' : html`<tr><td colspan="7" class="empty">${data.rows.length ? 'Ninguna fila coincide con el filtro.' : 'La matriz está vacía. Impórtala desde tu Excel, agrega la primera fila o cópiala de otra obra.'}</td></tr>`}
    </tbody></table></div>`);

  const reload = () => render(el).catch(showError);
  let timer;
  $('#i-q', el).addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { filters.q = e.target.value; reload(); }, 300); });
  $('#i-new', el)?.addEventListener('click', () => openRow(null, reload));
  $('#i-copy', el)?.addEventListener('click', () => openCopy(reload));
  $('#i-import', el)?.addEventListener('click', () => openImport(reload));
  el.onclick = (e) => {
    const lv = e.target.closest('[data-level]');
    if (lv) { filters.level = filters.level === lv.dataset.level ? '' : lv.dataset.level; reload(); return; }
    const row = e.target.closest('[data-row]');
    if (row) openRow(data.rows.find((r) => r.id === row.dataset.row), reload);
  };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-row]')) e.target.click(); };
}

const scaleSelect = (id, labels, value, optional = false) => html`<select id="${id}">${optional ? html`<option value="">—</option>` : ''}${SCALE.map((v) => html`<option value="${v}" ${Number(value) === v ? 'selected' : ''}>${v} · ${labels[v]}</option>`)}</select>`;

function openRow(row, onDone) {
  const write = can('iper.write');
  const r = row ?? { site_id: state.siteFilter || state.sites.find((s) => s.active)?.id, routine: true, probability: 2, consequence: 2, controls: [] };
  let controlsDraft = [...r.controls];
  const drawer = openDrawer(html``);
  function paint() {
    const lvl = level(Number($('#r-p', drawer)?.value ?? r.probability), Number($('#r-c', drawer)?.value ?? r.consequence));
    mount(drawer, html`${closeButton}<h3>${row ? 'Fila de la matriz' : 'Nueva fila'}</h3>
      <form class="form" id="row-form">
        <fieldset ${write ? '' : 'disabled'} style="border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:12px">
        <label for="r-site">Obra<select id="r-site">${siteOptions(r.site_id)}</select></label>
        <div class="row2"><label for="r-proc">Proceso<input id="r-proc" required maxlength="200" value="${r.process ?? ''}" placeholder="Ej. Montaje estructural"></label>
        <label for="r-act">Actividad o tarea<input id="r-act" required maxlength="300" value="${r.activity ?? ''}" placeholder="Ej. Izaje de vigas"></label></div>
        <label class="chk"><input type="checkbox" id="r-rut" ${r.routine ? 'checked' : ''}> Actividad rutinaria</label>
        <div class="row2"><label for="r-haz">Peligro<input id="r-haz" required maxlength="300" value="${r.hazard ?? ''}" placeholder="Ej. Carga suspendida"></label>
        <label for="r-risk">Riesgo<input id="r-risk" required maxlength="300" value="${r.risk ?? ''}" placeholder="Ej. Golpeado por carga"></label></div>
        <div class="row2"><label for="r-p">Probabilidad${scaleSelect('r-p', PROB, r.probability)}</label><label for="r-c">Consecuencia${scaleSelect('r-c', CONS, r.consequence)}</label></div>
        <div class="banner lvl-${lvl}" id="r-level"><b>${LEVEL[lvl]}</b> · ${ACTION[lvl]}</div>
        <div><div class="hint" style="margin-bottom:6px">Medidas de control (de la más a la menos eficaz)</div>
          <div class="list">${controlsDraft.map((c, i) => html`<div class="item" style="cursor:default"><span><span class="pill mute">${CTRL[c.type]}</span> ${c.text}</span>${write ? html`<button class="btn small" type="button" data-rm="${i}">Quitar</button>` : ''}</div>`)}</div>
          ${write ? html`<div class="row2" style="margin-top:8px"><select id="c-type" aria-label="Tipo de control">${Object.entries(CTRL).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select>
            <div style="display:flex;gap:6px"><input id="c-text" maxlength="500" placeholder="Describe la medida" style="flex:1"><button class="btn small" type="button" id="c-add">Agregar</button></div></div>` : ''}</div>
        <div class="row2"><label for="r-resp">Responsable<select id="r-resp"><option value="">—</option>${userOptions(r.responsible_id)}</select></label>
        <label for="r-due">Plazo de implementación<input id="r-due" type="date" value="${r.due_on ?? ''}"></label></div>
        <div class="row2"><label for="r-rp">Probabilidad residual${scaleSelect('r-rp', PROB, r.residual_probability, true)}</label><label for="r-rc">Consecuencia residual${scaleSelect('r-rc', CONS, r.residual_consequence, true)}</label></div>
        </fieldset>
        ${write ? html`<div class="actions"><button class="btn primary" type="submit">Guardar</button>${row ? html`<button class="btn danger" type="button" id="r-del">Eliminar fila</button>` : ''}</div>` : ''}
      </form>
      ${row && write ? html`<form class="form" id="act-form"><h2 class="hint" style="margin:8px 0 0;text-transform:uppercase;letter-spacing:.08em">Crear acción para implementar un control</h2>
        <input id="a-desc" required maxlength="1500" placeholder="Ej. Instalar barrera física en zona de izaje">
        <div class="row2"><select id="a-sev" aria-label="Criticidad">${Object.entries(SEVERITY).map(([k, v]) => html`<option value="${k}" ${k === ((r.level === 'intolerable' || r.level === 'importante') ? 'critico' : 'grave') ? 'selected' : ''}>${v}</option>`)}</select>
        <select id="a-user" aria-label="Responsable"><option value="">Responsable de la fila</option>${userOptions()}</select></div>
        <button class="btn" type="submit">Crear acción (se sigue en Hallazgos)</button></form>` : ''}
      ${row ? html`<p class="hint" style="margin-top:12px">Última actualización: ${row.updated_by_name ?? '—'} · ${fmtDate(row.updated_at)}</p>` : ''}`);
  }
  // Conserva lo escrito al redibujar (agregar o quitar controles).
  const snapshot = () => {
    if (!$('#r-proc', drawer)) return;
    Object.assign(r, {
      site_id: $('#r-site', drawer).value, process: $('#r-proc', drawer).value, activity: $('#r-act', drawer).value, routine: $('#r-rut', drawer).checked,
      hazard: $('#r-haz', drawer).value, risk: $('#r-risk', drawer).value, probability: Number($('#r-p', drawer).value), consequence: Number($('#r-c', drawer).value),
      responsible_id: $('#r-resp', drawer).value || null, due_on: $('#r-due', drawer).value || null,
      residual_probability: $('#r-rp', drawer).value ? Number($('#r-rp', drawer).value) : null, residual_consequence: $('#r-rc', drawer).value ? Number($('#r-rc', drawer).value) : null,
    });
  };
  paint();
  drawer.addEventListener('change', (e) => {
    if (e.target.id === 'r-p' || e.target.id === 'r-c') {
      const lvl = level(Number($('#r-p', drawer).value), Number($('#r-c', drawer).value));
      const box = $('#r-level', drawer);
      box.className = `banner lvl-${lvl}`;
      box.innerHTML = `<b>${LEVEL[lvl]}</b> · ${ACTION[lvl]}`;
    }
  });
  drawer.addEventListener('click', async (e) => {
    if (e.target.id === 'c-add') {
      const text = $('#c-text', drawer).value.trim();
      if (!text) return;
      snapshot();
      controlsDraft.push({ type: $('#c-type', drawer).value, text });
      paint();
      return;
    }
    const rm = e.target.closest('[data-rm]');
    if (rm) { snapshot(); controlsDraft = controlsDraft.filter((_, i) => i !== Number(rm.dataset.rm)); paint(); return; }
    if (e.target.id === 'r-del') {
      if (!(await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar esta fila de la matriz?', confirmLabel: 'Eliminar', danger: true }))) return;
      try { await api.del(`/api/iper/${row.id}`); closeDrawer(); toast('Fila eliminada.'); onDone(); } catch (err) { showError(err); }
    }
  });
  drawer.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', e.target);
    if (e.target.id === 'act-form') {
      await busy(btn, async () => {
        try {
          const res = await api.post(`/api/iper/${row.id}/action`, { description: $('#a-desc', drawer).value, severity: $('#a-sev', drawer).value, assignee_id: $('#a-user', drawer).value || undefined });
          toast(`Acción ${res.code} creada.`);
          closeDrawer(); onDone();
        } catch (err) { showError(err); }
      });
      return;
    }
    snapshot();
    await busy(btn, async () => {
      try {
        const body = { ...r, controls: controlsDraft };
        delete body.id;
        if (row) await api.patch(`/api/iper/${row.id}`, body); else await api.post('/api/iper', body);
        toast('Fila guardada.');
        closeDrawer(); onDone();
      } catch (err) { showError(err); }
    });
  });
}

function openCopy(onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>Copiar matriz de otra obra</h3>
    <p class="hint">Copia todas las filas (peligros, evaluación y controles) como punto de partida. Después ajústalas a la nueva faena.</p>
    <form class="form" id="copy-form"><label for="cp-from">Desde<select id="cp-from">${siteOptions()}</select></label>
    <label for="cp-to">Hacia<select id="cp-to">${siteOptions(state.siteFilter)}</select></label>
    <button class="btn primary" type="submit">Copiar</button></form>`);
  $('#copy-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button', e.target), async () => {
      try {
        const r = await api.post('/api/iper/copy', { from_site_id: $('#cp-from', drawer).value, to_site_id: $('#cp-to', drawer).value });
        toast(`${r.copied} fila(s) copiadas.`); closeDrawer(); onDone();
      } catch (err) { showError(err); }
    });
  });
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const fileUrl = (file) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).replace(/^data:[^;]*;/, `data:${XLSX_TYPE};`));
  fr.onerror = () => reject(new Error('No se pudo leer el archivo.'));
  fr.readAsDataURL(file);
});

// Importar la matriz IPER de la empresa desde Excel: primero muestra lo que reconoció y luego carga.
function openImport(onDone) {
  const lib = can('config.write');
  let file = null, centros = null;
  const drawer = openDrawer(html`${closeButton}<h3>Importar matriz IPER desde Excel</h3>
    <p class="hint">Sube tu matriz en Excel (.xlsx). Prevenzo busca la hoja con las columnas de proceso, tarea, peligro, P, C y medidas de control. Si tu archivo es .xls, ábrelo en Excel y guárdalo como .xlsx.</p>
    <form class="form" id="imp-form">
      <label for="imp-site">Obra donde se cargará<select id="imp-site">${siteOptions(state.siteFilter)}</select></label>
      <label for="imp-file">Planilla<input id="imp-file" type="file" accept=".xlsx" required></label>
      ${lib ? html`<label class="chk"><input type="checkbox" id="imp-lib" checked> Agregar los peligros y controles a la biblioteca de la AST (el asistente los propondrá al llenar la AST)</label>` : ''}
      <div id="imp-result"></div>
    </form>`);
  const body = () => ({ site_id: $('#imp-site', drawer).value, library: lib ? $('#imp-lib', drawer).checked : false, centros: centros ? [...centros] : undefined });
  async function preview() {
    const box = $('#imp-result', drawer);
    if (!file) { box.innerHTML = ''; return; }
    box.innerHTML = '<p class="hint">Leyendo la planilla…</p>';
    try {
      const r = await api.post('/api/iper/import', { ...body(), file, dry_run: true });
      if (!centros) centros = new Set(r.centros.map((c) => c.name));
      mount(box, html`<div class="banner"><span>Hoja <b>${r.sheet}</b> · títulos en la fila ${r.header_row} · <b>${r.total}</b> fila(s) reconocidas</span></div>
        ${r.centros.length > 1 ? html`<fieldset style="border:0;padding:0;margin:8px 0"><div class="hint" style="margin-bottom:4px">Centros de trabajo de la planilla (elige cuáles cargar en esta obra)</div>
          ${r.centros.map((c) => html`<label class="chk"><input type="checkbox" data-centro="${c.name}" ${centros.has(c.name) ? 'checked' : ''}> ${c.name || '(sin centro)'} <span class="hint">· ${c.count}</span></label>`)}</fieldset>` : ''}
        <div class="grid g4" style="margin:8px 0">${Object.keys(LEVEL).map((l) => html`<div class="kpi"><span class="v">${r.levels[l]}</span><span class="l">${LEVEL[l]}</span></div>`)}</div>
        <p>${r.will_add} fila(s) nuevas${r.will_update ? html` · ${r.will_update} ya existen y se actualizarán` : ''}.
          ${r.library ? html`<br>Biblioteca de la AST: ${r.library.new} peligro(s) nuevo(s)${r.library.repeated ? `, ${r.library.repeated} ya estaban` : ''}${r.library.over_limit ? `, ${r.library.over_limit} no caben (máx. 200)` : ''}.` : ''}</p>
        <div class="tw"><table><thead><tr><th>Proceso / tarea</th><th>Peligro</th><th>Riesgo</th><th>P×C</th><th>Controles</th></tr></thead><tbody>
          ${r.preview.map((p) => html`<tr><td><b>${p.process}</b><div class="hint">${p.activity}</div></td><td>${p.hazard}</td><td>${p.risk}</td>
            <td><span class="pill ${LEVEL_CLASS[p.level]}">${p.probability}×${p.consequence}</span></td><td>${p.controls}</td></tr>`)}
        </tbody></table></div>
        ${r.selected > r.preview.length ? html`<p class="hint">… y ${r.selected - r.preview.length} fila(s) más.</p>` : ''}
        ${r.skipped.length ? html`<details style="margin-top:8px"><summary>${r.skipped.length} fila(s) no se cargarán</summary><ul>${r.skipped.map((x) => html`<li>Fila ${x.row}: ${x.reason}</li>`)}</ul></details>` : ''}
        <div class="actions"><button class="btn primary" type="submit" ${r.selected ? '' : 'disabled'}>Importar ${r.selected} fila(s)</button></div>`);
    } catch (err) { box.innerHTML = ''; showError(err); }
  }
  drawer.addEventListener('change', async (e) => {
    if (e.target.id === 'imp-file') {
      const f = e.target.files[0];
      centros = null;
      file = f ? await fileUrl(f) : null;
      preview();
    } else if (e.target.matches('[data-centro]')) {
      if (e.target.checked) centros.add(e.target.dataset.centro); else centros.delete(e.target.dataset.centro);
      preview();
    } else if (e.target.id === 'imp-site' || e.target.id === 'imp-lib') preview();
  });
  $('#imp-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!file) return;
    await busy($('button[type="submit"]', drawer), async () => {
      try {
        const r = await api.post('/api/iper/import', { ...body(), file });
        toast(`Matriz importada: ${r.added} fila(s) nuevas, ${r.updated} actualizada(s)${r.library_added ? `, ${r.library_added} peligro(s) a la biblioteca de la AST` : ''}.`);
        closeDrawer(); onDone();
      } catch (err) { showError(err); }
    });
  });
}
