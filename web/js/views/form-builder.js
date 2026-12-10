// Editor de formularios de la empresa: checklists de inspección, permisos de trabajo y registros.
// Los formularios de fábrica no se pierden: cada cambio se puede restablecer.
import { $, $$, html, mount, raw, readFileAsDataUrl } from '../util.js';
import { api, clearCache } from '../api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask } from '../delete.js';
import { hasModule } from '../state.js';
import { openFormatSlot } from '../forms-editor.js';

const SEV = [['critico', 'Crítico'], ['grave', 'Grave'], ['leve', 'Leve']];
const TYPE_LABEL = { text: 'Texto corto', textarea: 'Texto largo', select: 'Lista de opciones', number: 'Número', date: 'Fecha' };
let data = null;
let host = null;

const loadAll = async () => {
  data = await api.get('/api/form-custom');
  // Formatos preestablecidos (Word de la empresa) de cada formulario.
  data.forms = hasModule('formatos') ? (await api.get('/api/forms').catch(() => ({ forms: [] }))).forms : null;
};
// Botón "📎 Formato" de un formulario: muestra si ya tiene uno cargado.
const fmtOf = (kind, { templateId = null, permitType = null } = {}) => (data.forms ?? []).find((f) => f.kind === kind && f.active && (kind === 'inspeccion' ? f.inspection_template_id === templateId : kind === 'permiso' ? f.permit_type === permitType : true));
const fmtBtn = (attrs, kind, opts) => {
  if (!data.forms) return html`<button class="btn small" type="button" disabled title="Los formatos propios están disponibles desde el plan Profesional">📎 Formato</button>`;
  const f = fmtOf(kind, opts);
  return html`<button class="btn small ${f ? 'fmt-on' : ''}" type="button" ${raw(attrs)} title="${f ? `Formato en uso: ${f.name}` : 'Cargar formato preestablecido (Word)'}">📎 ${f ? 'Formato ✔' : 'Formato'}</button>`;
};
// Vista previa del formato cargado, lleno con datos de ejemplo, lista para imprimir o guardar como PDF.
// Sin Word propio, muestra el checklist con el diseño de Prevenzo.
const prevBtn = (f, templateId) => html`<a class="btn small" href="${f ? `/api/forms/${f.id}/sample` : `/api/reports/plantilla/${templateId}`}" target="_blank" rel="noopener" title="${f ? 'Ver tu formato Word lleno (PDF)' : 'Ver el checklist con el diseño de Prevenzo (PDF). Para usar tu Word, cárgalo en 📎 Formato.'}">👁️ Vista previa</a>`;
export async function renderFormBuilder(el) {
  host = el;
  await loadAll();
  paint();
}
const reload = async () => { clearCache(); await loadAll(); paint(); };

// Eliminados: se pueden restaurar.
const removedBox = (list, attr, keyOf) => (list.length ? html`<details style="margin-top:10px"><summary class="hint" style="cursor:pointer">Eliminados (${list.length})</summary>
  <div class="list">${list.map((x) => html`<div class="item" style="cursor:default"><span class="t" style="opacity:.7">${x.name}</span><span class="actions"><button class="btn small" type="button" ${raw(`${attr}="${String(keyOf(x)).replace(/[^\w-]/g, '')}"`)}>↩️ Restaurar</button></span></div>`)}</div></details>` : '');

function paint() {
  const groups = {};
  for (const r of data.registers) (groups[r.group] ??= []).push(r);
  mount(host, html`
    <p class="hint" style="max-width:820px">Adapta los formularios de Prevenzo a tu empresa: cambia preguntas, agrega opciones a las listas, renombra campos o crea campos propios. Lo original no se pierde: cada formulario tiene <b>Restablecer</b>.</p>
    <div class="grid g2e">
      <section class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">📋 Checklist en terreno <b>${data.templates.filter((t) => !t.archived).length}</b></h2><span class="actions"><button class="btn small" type="button" data-tpl-word title="Sube un Word (.docx) con tu checklist y Prevenzo arma las preguntas">📄 Desde Word</button><button class="btn small primary" type="button" data-tpl-new>Nuevo checklist</button></span></div>
        <p class="hint" style="margin:0 0 8px">Asigna cada checklist a los cargos que lo hacen. Sin cargos, lo hace cualquiera; prevención y administración siempre pueden.</p>
        <div class="list">${data.templates.filter((t) => !t.archived).map((t) => html`<div class="item" style="cursor:default"><span><span class="t">${t.name}</span><br><span class="m">${t.items.length} pregunta(s)${t.used ? ` · usado ${t.used} vez(ces)` : ''} · ${t.cargos?.length ? `Cargos: ${t.cargos.map((id) => data.cargos?.find((c) => c.id === id)?.name ?? '?').join(', ')}` : 'Todos los cargos'}</span></span>
          <span class="actions"><button class="btn small" type="button" data-tpl="${t.id}">Editar</button>${fmtBtn(`data-fmt-tpl="${t.id}"`, 'inspeccion', { templateId: t.id })}${prevBtn(fmtOf('inspeccion', { templateId: t.id }), t.id)}<button class="btn small" type="button" data-dup="${t.id}">Duplicar</button><button class="btn small" type="button" data-tpl-del="${t.id}" title="Eliminar" aria-label="Eliminar ${t.name}">🗑️</button></span></div>`)}</div>
        ${removedBox(data.templates.filter((t) => t.archived), 'data-tpl-restore', (t) => t.id)}</section>
      ${data.permits ? html`<section class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">🦺 Permisos de trabajo <b>${data.permits.filter((p) => !p.removed).length}</b></h2><button class="btn small primary" type="button" data-permit-new>Nuevo tipo de permiso</button></div>
        <div class="list">${data.permits.filter((p) => !p.removed).map((p) => html`<div class="item" style="cursor:default"><span><span class="t">${p.name}</span> ${p.disabled ? html`<span class="pill mute">desactivado</span>` : ''}${p.customized && p.builtin ? html`<span class="pill info">personalizado</span>` : ''}${!p.builtin ? html`<span class="pill ok">propio</span>` : ''}<br><span class="m">${p.checklist.length} verificación(es)${p.measurements.length ? ` · ${p.measurements.length} medición(es)` : ''}${p.requiredDoc ? ` · exige ${p.requiredDoc}` : ''}${(p.checklists ?? []).map((c) => ` · checklist ${({ 1: 'diario', 7: 'semanal', 15: 'quincenal', 30: 'mensual' })[c.days] ?? `cada ${c.days} días`}: ${data.templates.find((t) => t.id === c.template_id)?.name ?? '?'}`).join('')}</span></span>
          <span class="actions"><button class="btn small" type="button" data-permit="${p.key}">Editar</button>${fmtBtn(`data-fmt-permit="${String(p.key).replace(/[^\w-]/g, '')}"`, 'permiso', { permitType: p.key })}<button class="btn small" type="button" data-permit-del="${p.key}" title="Eliminar" aria-label="Eliminar ${p.name}">🗑️</button></span></div>`)}</div>
        ${removedBox(data.permits.filter((p) => p.removed), 'data-permit-restore', (p) => p.key)}</section>` : ''}
    </div>
    <div class="grid g2e" style="margin-top:16px">
      <section class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">🦺 Formato AST/ART ${data.ast_template.customized ? html`<span class="pill info">personalizado</span>` : ''}</h2><span class="actions"><button class="btn small" type="button" data-ast-tpl>Editar</button>${fmtBtn('data-fmt="ast"', 'ast')}</span></div>
        <p class="m hint">Descripción mínima de ${data.ast_template.min_description} caracteres · ${data.ast_template.require_responsible ? 'responsable obligatorio' : 'responsable opcional'} ·${data.ast_template.guide ? ` AST guiada (${(data.ast_guides ?? []).find((g) => g.key === data.ast_template.guide)?.name ?? ''}) ·` : ''} ${data.ast_template.default_steps.length} paso(s) por defecto · ${data.ast_template.extra.length} campo(s) propio(s) · ${data.ast_template.hazards.length} peligro(s) en la biblioteca propia${data.ast_template.routine_requires_auth ? ' · también las rutinarias se autorizan' : ''}.</p></section>
      <section class="panel"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">🗣️ Temas de charlas de 5 minutos <b>${data.charla_topics.topics.length}</b></h2><span class="actions"><button class="btn small" type="button" data-topics>Editar</button>${fmtBtn('data-fmt="asistencia"', 'asistencia')}</span></div>
        <p class="m hint">Temas propios que aparecen como opciones al registrar una charla${data.charla_topics.hide_builtin ? ' (la biblioteca de Prevenzo está oculta)' : ', junto a la biblioteca de Prevenzo'}.</p></section>
    </div>
    <section class="panel" style="margin-top:16px"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">🦺 Entrega de EPP</h2>${fmtBtn('data-fmt="epp"', 'epp')}</div>
      <p class="m hint">Formato de entrega de EPP por trabajador, con la firma de cada entrega.</p></section>
    ${data.permit_doc_rules ? html`<section class="panel" style="margin-top:16px"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">📄 Documentos exigidos para cualquier permiso</h2><button class="btn small" type="button" data-pdocs>Editar</button></div>
      <p class="hint">Sin estos documentos al día, prevención no puede aprobar el permiso: ${data.permit_doc_rules.all ? 'todos los documentos obligatorios' : data.permit_doc_rules.general_docs.join(', ') || 'ninguno'}. Además se exigen los propios de cada tipo de permiso.</p></section>` : ''}
    ${data.permit_checklist_rules ? html`<section class="panel" style="margin-top:16px"><div class="top" style="margin:0 0 8px"><h2 style="margin:0">✅ Checklists exigidos antes de pedir un permiso</h2><button class="btn small" type="button" data-pchk>Editar</button></div>
      <p class="hint">${data.permit_checklist_rules.templates.length ? html`Para solicitar un permiso, hoy y en la misma obra deben estar hechos: <b>${data.permit_checklist_rules.templates.map((t) => t.name).join(' · ')}</b>, además de la AST y la charla de 5 minutos.` : 'Ninguno: basta con la AST y la charla de 5 minutos del día.'}</p></section>` : ''}
    <section class="panel" style="margin-top:16px"><h2>📋 Registros</h2><p class="hint">Agrega opciones a las listas, cambia el nombre de los campos, oculta los que no uses o crea campos propios. Se aplica en la pantalla, en el Excel y en la carga de planillas.</p>
      ${Object.entries(groups).map(([g, list]) => html`<h4>${g}</h4><div class="fb-regs">${list.map((r) => html`<button class="fb-reg" type="button" data-reg="${r.key}"><span>${r.label}</span>${r.custom ? html`<span class="pill info">personalizado</span>` : ''}</button>`)}</div>`)}
    </section>`);
  host.onclick = async (e) => {
    const t = e.target.closest('[data-tpl]'); if (t) return openTemplate(data.templates.find((x) => x.id === t.dataset.tpl));
    if (e.target.closest('[data-tpl-new]')) return openTemplate(null);
    const w = e.target.closest('[data-tpl-word]'); if (w) return pickWord(w);
    const d = e.target.closest('[data-dup]');
    if (d) return busy(d, async () => { const r = await api.post(`/api/templates/${d.dataset.dup}/duplicate`, {}).catch(showError); if (r) { toast(`Creado: ${r.name}. Edítalo a tu medida.`); reload(); } });
    const td = e.target.closest('[data-tpl-del]');
    if (td) {
      const x = data.templates.find((y) => y.id === td.dataset.tplDel);
      if (!(await ask(x.used ? `Ya se usó en ${x.used} inspección(es): no se borra, queda eliminado de la lista y las inspecciones hechas lo conservan. Lo puedes restaurar.` : 'Esta acción no se puede deshacer.', { title: `¿Eliminar el checklist «${x.name}»?`, confirmLabel: 'Eliminar', danger: true }))) return undefined;
      return api.del(`/api/templates/${x.id}`).then(() => { toast('Checklist eliminado.'); reload(); }).catch(showError);
    }
    const pd = e.target.closest('[data-permit-del]');
    if (pd) {
      const x = data.permits.find((y) => y.key === pd.dataset.permitDel);
      if (!(await ask('No se podrá solicitar más. Los permisos ya emitidos de este tipo se conservan. Lo puedes restaurar cuando quieras.', { title: `¿Eliminar el permiso «${x.name}»?`, confirmLabel: 'Eliminar', danger: true }))) return undefined;
      return api.del(`/api/form-custom/permits/${encodeURIComponent(x.key)}`).then(() => { toast('Tipo de permiso eliminado.'); reload(); }).catch(showError);
    }
    const tr = e.target.closest('[data-tpl-restore]');
    if (tr) return api.post(`/api/templates/${tr.dataset.tplRestore}/restore`, {}).then(() => { toast('Checklist restaurado.'); reload(); }).catch(showError);
    const pr = e.target.closest('[data-permit-restore]');
    if (pr) return api.post(`/api/form-custom/permits/${encodeURIComponent(pr.dataset.permitRestore)}/restore`, {}).then(() => { toast('Tipo de permiso restaurado.'); reload(); }).catch(showError);
    const p = e.target.closest('[data-permit]'); if (p) return openPermit(data.permits.find((x) => x.key === p.dataset.permit));
    if (e.target.closest('[data-permit-new]')) return openPermit(null);
    const r = e.target.closest('[data-reg]'); if (r) return openRegister(data.registers.find((x) => x.key === r.dataset.reg));
    if (e.target.closest('[data-ast-tpl]')) return openAstTemplate();
    if (e.target.closest('[data-topics]')) return openTopics();
    if (e.target.closest('[data-pdocs]')) return openPermitDocs();
    if (e.target.closest('[data-pchk]')) return openPermitChecklists();
    const slot = (opts) => openFormatSlot({ ...opts, forms: data.forms ?? [], templates: data.templates.filter((t) => !t.archived), onChange: reload });
    const ft = e.target.closest('[data-fmt-tpl]'); if (ft) { const t = data.templates.find((x) => x.id === ft.dataset.fmtTpl); return slot({ kind: 'inspeccion', title: t.name, templateId: t.id }); }
    const fp = e.target.closest('[data-fmt-permit]'); if (fp) { const p = data.permits.find((x) => x.key === fp.dataset.fmtPermit); return slot({ kind: 'permiso', title: p.name, permitType: p.key }); }
    const fk = e.target.closest('[data-fmt]'); if (fk) return slot({ kind: fk.dataset.fmt, title: { ast: 'AST/ART', asistencia: 'Registro de asistencia (charlas)', epp: 'Entrega de EPP' }[fk.dataset.fmt] });
    return undefined;
  };
}

// Lista editable de filas (texto + extra), con subir, bajar y quitar.
function rowsEditor(rows, extra = null) {
  return html`<div class="fb-rows">${rows.map((r, i) => html`<div class="fb-row" data-id="${r.id ?? ''}">
    <span class="fb-n">${i + 1}</span><input class="fb-t" value="${r.text ?? ''}" maxlength="300" aria-label="Texto ${i + 1}">
    ${extra ? extra(r) : ''}
    <span class="fb-b"><button class="btn small" type="button" data-up title="Subir">↑</button><button class="btn small" type="button" data-down title="Bajar">↓</button><button class="btn small" type="button" data-rm title="Quitar">✕</button></span></div>`)}</div>`;
}
function bindRows(box, extraTpl) {
  box.addEventListener('click', (e) => {
    const row = e.target.closest('.fb-row');
    if (e.target.closest('[data-add-row]')) {
      const list = $('.fb-rows', box);
      const div = document.createElement('div');
      div.innerHTML = rowsEditor([{ text: '' }], extraTpl).s;
      list.appendChild($('.fb-row', div));
      renumber(box);
      $$('.fb-t', list).at(-1).focus();
      return;
    }
    if (!row) return;
    if (e.target.closest('[data-rm]')) row.remove();
    else if (e.target.closest('[data-up]') && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
    else if (e.target.closest('[data-down]') && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
    renumber(box);
  });
}
const renumber = (box) => $$('.fb-n', box).forEach((n, i) => { n.textContent = i + 1; });

// Word → checklist: el servidor lee las preguntas y se abre "Nuevo checklist" ya lleno para revisar y guardar.
const SRC = { tabla: 'de la tabla del Word', lista: 'de la lista del Word', ia: 'con IA a partir del texto del Word', ninguna: 'del Word' };
function pickWord(btn) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { toast(/\.doc$/i.test(file.name) ? 'Es un Word antiguo (.doc): ábrelo en Word y guárdalo como .docx.' : 'Sube un archivo Word (.docx).', 'err'); return; }
    busy(btn, async () => {
      try {
        const data_url = (await readFileAsDataUrl(file)).replace(/^data:[^;]*;/, 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;');
        const r = await api.post('/api/templates/from-docx', { data_url, filename: file.name });
        const nf = r.fields?.length ?? 0;
        openTemplate(null, { name: r.name, items: r.items, fields: r.fields ?? [], data_url, filename: file.name, note: `Se leyeron ${r.items.length} pregunta(s) ${SRC[r.source] ?? 'del Word'}${r.truncated ? ` (el Word tenía ${r.truncated}; se tomaron las primeras 100)` : ''}${nf ? ` y ${nf} dato(s) que pide el formato${r.fields_source === 'ia' ? ', revisados con IA' : ''}` : ''}. Revisa, quita lo que no corresponda y guarda.` });
      } catch (err) { showError(err); }
    });
  });
  input.click();
}

// Datos que pide el checklist además de sus preguntas (patente, kilometraje, resultado, firma…).
const FIELD_TYPES = [['text', 'Texto'], ['number', 'Número'], ['textarea', 'Texto largo'], ['select', 'Opciones'], ['signature', 'Firma']];
const fieldRow = (f = {}) => html`<div class="ff-row" data-k="${f.k ?? ''}" data-word="${f.word ?? ''}" data-place="${f.place ?? ''}">
  <input class="ff-l" value="${f.label ?? ''}" maxlength="80" placeholder="Ej.: Patente del vehículo" aria-label="Nombre del dato">
  <select class="ff-t" aria-label="Tipo de dato">${FIELD_TYPES.map(([k, l]) => html`<option value="${k}" ${(f.type ?? 'text') === k ? 'selected' : ''}>${l}</option>`)}</select>
  <label class="chk"><input type="checkbox" class="ff-r" ${f.required ? 'checked' : ''}> Obligatorio</label>
  <button class="btn small" type="button" data-ff-rm title="Quitar dato">✕</button>
  <input class="ff-o" value="${(f.options ?? []).join(' | ')}" placeholder="Opciones separadas por |  (ej.: Apto | No apto)" aria-label="Opciones" ${f.type === 'select' ? '' : 'hidden'}></div>`;
const readFields = (root) => $$('.ff-row', root).map((r) => {
  const type = $('.ff-t', r).value;
  // Si cambia el tipo, el dato deja de ir al mismo lugar del Word.
  const same = r.dataset.place && ((type === 'select') === (r.dataset.place === 'boxes')) && ((type === 'signature') === (r.dataset.place === 'sign')) && ((type === 'textarea') === (r.dataset.place === 'rows'));
  return { k: r.dataset.k || undefined, label: $('.ff-l', r).value.trim(), type, required: $('.ff-r', r).checked, options: $('.ff-o', r).value.split('|').map((o) => o.trim()).filter(Boolean), word: r.dataset.word || undefined, place: same ? r.dataset.place : undefined };
}).filter((f) => f.label);

function openTemplate(t, draft = null) {
  const sevSel = (r) => html`<select class="fb-sev" aria-label="Criticidad">${SEV.map(([k, l]) => html`<option value="${k}" ${(r.severity ?? 'grave') === k ? 'selected' : ''}>${l}</option>`)}</select>`;
  const drawer = openDrawer(html`${closeButton}<h3>${t ? 'Editar checklist' : 'Nuevo checklist'}</h3>
    ${draft?.note ? html`<p class="pill info" style="display:block;white-space:normal;padding:8px 10px;border-radius:6px">📄 ${draft.note}</p>` : ''}<p class="hint">Cada pregunta se responde Cumple / No cumple / No aplica. Un "no cumple" crea un hallazgo con la criticidad que elijas aquí.${t?.used ? ' Las inspecciones ya hechas conservan sus respuestas.' : ''}</p>
    <form class="form" id="tf"><label>Nombre<input id="tf-name" required maxlength="120" value="${t?.name ?? draft?.name ?? ''}"></label>
      <div id="tf-rows">${rowsEditor(t?.items ?? draft?.items ?? [{ text: '' }], sevSel)}<button class="btn small" type="button" data-add-row>+ Agregar pregunta</button></div>
      <fieldset><legend>Datos que se piden al llenar</legend>
        <p class="hint">Además de las preguntas: patente, kilometraje, resultado, firma… Si el checklist viene de un Word, cada dato se escribe en su recuadro del formato.</p>
        <div id="tf-fields">${(t?.fields ?? draft?.fields ?? []).map(fieldRow)}</div>
        <div class="actions"><button class="btn small" type="button" data-ff-add>+ Agregar dato</button>
          ${t && data.forms?.some((f) => f.kind === 'inspeccion' && f.active && f.inspection_template_id === t.id) ? html`<button class="btn small" type="button" data-ff-read title="Lee del Word del formato los recuadros que hay que llenar">📄 Leer datos del formato</button>` : ''}</div></fieldset>
      <fieldset><legend>Cargos que hacen este checklist</legend>
        ${(data.cargos ?? []).map((g) => html`<label class="chk"><input type="checkbox" class="tf-cargo" value="${g.id}" ${t?.cargos?.includes(g.id) ? 'checked' : ''}> ${g.name}</label>`)}
        <p class="hint">Si no marcas ninguno, lo puede hacer cualquier usuario con permiso de terreno.</p></fieldset>
      <p class="form-error" id="tf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${t && !t.used ? html`<button class="btn danger" type="button" data-del>Eliminar</button>` : ''}</div></form>`);
  drawer.classList.add('wide');
  bindRows($('#tf-rows', drawer), sevSel);
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('[data-ff-add]')) { const div = document.createElement('div'); div.innerHTML = fieldRow().s; $('#tf-fields', drawer).appendChild(div.firstElementChild); $$('.ff-l', drawer).at(-1).focus(); }
    else if (e.target.closest('[data-ff-rm]')) e.target.closest('.ff-row').remove();
    else if (e.target.closest('[data-ff-read]')) {
      busy(e.target.closest('[data-ff-read]'), async () => {
        try {
          const r = await api.post(`/api/templates/${t.id}/read-fields`, {});
          // Se agregan los que no estén ya en la lista (por su recuadro en el Word).
          const have = new Set($$('.ff-row', drawer).map((row) => (row.dataset.word || $('.ff-l', row).value).trim().toLowerCase()));
          const fresh = r.fields.filter((f) => !have.has((f.word ?? f.label).toLowerCase()));
          for (const f of fresh) { const div = document.createElement('div'); div.innerHTML = fieldRow(f).s; $('#tf-fields', drawer).appendChild(div.firstElementChild); }
          toast(fresh.length ? `Se agregaron ${fresh.length} dato(s) del formato${r.source === 'ia' ? ', revisados con IA' : ''}. Revisa y guarda.` : 'El formato no pide más datos que los que ya están.');
        } catch (err) { showError(err); }
      });
    }
  });
  drawer.addEventListener('change', (e) => { if (e.target.classList.contains('ff-t')) $('.ff-o', e.target.closest('.ff-row')).hidden = e.target.value !== 'select'; });
  $('#tf', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const items = $$('.fb-row', drawer).map((r) => ({ id: r.dataset.id || undefined, text: $('.fb-t', r).value.trim(), severity: $('.fb-sev', r).value })).filter((x) => x.text);
    try {
      const cargos = $$('.tf-cargo:checked', drawer).map((i) => i.value);
      const fields = readFields(drawer);
      if (t) await api.put(`/api/templates/${t.id}`, { name: $('#tf-name', drawer).value, items, cargos, fields });
      else {
        const r = await api.post('/api/templates', { name: $('#tf-name', drawer).value, items, cargos, fields });
        // Desde Word: el mismo Word queda como formato del checklist, para descargar cada inspección sobre él.
        if (draft?.data_url && data.forms && r?.id) {
          const f = await api.post('/api/forms', { data_url: draft.data_url, filename: draft.filename, kind: 'inspeccion', inspection_template_id: r.id, create_template: false }).catch(() => null);
          toast(f ? 'Checklist guardado con tu Word como formato. Toca 👁️ Vista previa para ver cómo queda.' : 'Checklist guardado. No se pudo dejar el Word como formato: cárgalo con 📎 Formato.');
          closeDrawer(); reload(); return;
        }
      }
      toast('Checklist guardado.'); closeDrawer(); reload();
    } catch (err) { $('#tf-err', drawer).textContent = err.message; }
  });
  $('[data-del]', drawer)?.addEventListener('click', async () => { if (await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar este checklist?', confirmLabel: 'Eliminar', danger: true })) await api.del(`/api/templates/${t.id}`).then(() => { closeDrawer(); reload(); }).catch(showError); });
}

// Ítem de checklist de permiso: obligatorio u opcional, si admite "No aplica" y opciones predefinidas.
const permitItemExtra = (r) => html`<span class="fb-x" style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;grid-column:2/-1;grid-row:2">
  <select class="fb-req" aria-label="Clasificación"><option value="1" ${r.required !== false ? 'selected' : ''}>Obligatorio</option><option value="0" ${r.required === false ? 'selected' : ''}>Opcional</option></select>
  <label class="chk"><input type="checkbox" class="fb-na" ${r.allow_na !== false ? 'checked' : ''}> admite N/A</label>
  <input class="fb-opts" placeholder="Opciones predefinidas, separadas por coma (opcional)" value="${(r.options ?? []).join(', ')}" style="flex:1;min-width:160px" aria-label="Opciones"></span>`;
const readPermitItems = (root) => $$(':scope > .fb-rows > .fb-row', root).map((r) => ({ id: r.dataset.id || undefined, text: $('.fb-t', r).value.trim(), required: $('.fb-req', r).value === '1', allow_na: $('.fb-na', r).checked, options: $('.fb-opts', r).value.split(',').map((o) => o.trim()).filter(Boolean) })).filter((x) => x.text);
const sectionBox = (sec = {}) => html`<div class="fb-box fb-sec" data-sid="${sec.id ?? ''}" style="border:1px dashed var(--line);border-radius:6px;padding:10px;margin:8px 0">
  <div class="row2"><label>Nombre del checklist<input class="fs-name" maxlength="120" value="${sec.name ?? ''}" placeholder="Ej.: Checklist de andamio"></label>
  <label>Clasificación<select class="fs-req"><option value="1" ${sec.required !== false ? 'selected' : ''}>Obligatorio (sin él no se aprueba)</option><option value="0" ${sec.required === false ? 'selected' : ''}>Opcional</option></select></label></div>
  ${rowsEditor(sec.items ?? [{ text: '' }], permitItemExtra)}<div class="actions"><button class="btn small" type="button" data-add-row>+ Agregar pregunta</button><button class="btn small danger-ghost" type="button" data-sec-rm>Quitar checklist</button></div></div>`;

function openPermit(p) {
  const docs = new Set(p?.requiredDocs ?? (p?.requiredDoc ? [p.requiredDoc] : []));
  const drawer = openDrawer(html`${closeButton}<h3>${p ? p.name : 'Nuevo tipo de permiso'}</h3>
    <p class="hint">Cada verificación se responde Sí / No / No aplica (con opciones y nota). Las <b>obligatorias</b> con "No" impiden solicitar el permiso; las opcionales quedan como observación. Los checklists adicionales obligatorios deben estar completos y conformes para aprobar.${p?.measurements.length ? ' Las mediciones de gases y sus límites legales no se modifican.' : ''}</p>
    <form class="form" id="pf"><label>Nombre<input id="pf-name" required maxlength="80" value="${p?.name ?? ''}"></label>
      <div><b>Documentos que deben tener al día los ejecutantes</b> <span class="hint">(además de los exigidos para todo permiso)</span>
        <div class="fb-chips" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">${data.doc_types.map((d) => html`<label class="chk"><input type="checkbox" class="pf-doc" value="${d}" ${docs.has(d) ? 'checked' : ''}> ${d}</label>`)}</div></div>
      <label class="chk"><input type="checkbox" id="pf-ast" ${p?.requiresAst === false ? '' : 'checked'}> Exige la AST/ART del trabajo para solicitar y aprobar</label>
      <label class="chk"><input type="checkbox" id="pf-charla" ${p?.requiresCharla === false ? '' : 'checked'}> Exige la charla de 5 minutos del día firmada por los ejecutantes</label>
      ${data.templates.some((t) => !t.archived) ? html`<div class="fb-box"><h4>Checklist en terreno que exige este permiso</h4><p class="hint">Sin ese checklist hecho por quien solicita o por la cuadrilla, en el plazo elegido, no se puede pedir el permiso.</p>
        ${data.templates.filter((t) => !t.archived).map((t) => { const cur = (p?.checklists ?? []).find((x) => x.template_id === t.id)?.days ?? 0; return html`<label class="pf-chk-row" style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span>${t.name}</span><select class="pf-chk" data-tid="${t.id}" aria-label="Frecuencia de ${t.name}">${[[0, 'No lo exige'], [1, 'Cada día'], [7, '1 vez a la semana'], [15, 'Cada 15 días'], [30, '1 vez al mes']].map(([v, l]) => html`<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`)}</select></label>`; })}</div>` : ''}
      <div id="pf-rows" class="fb-box"><h4>Verificaciones previas</h4>${rowsEditor(p?.checklist ?? [{ text: '' }], permitItemExtra)}<button class="btn small" type="button" data-add-row>+ Agregar verificación</button></div>
      <h4>Checklists adicionales</h4><p class="hint">Por ejemplo: checklist de equipo de soldadura, de andamio o de grúa. Se pueden llenar al solicitar o después, antes de aprobar.</p>
      <div id="pf-secs">${(p?.sections ?? []).map((sec) => sectionBox(sec))}</div>
      <button class="btn small" type="button" data-sec-add>+ Agregar checklist</button>
      ${p ? html`<label class="chk"><input type="checkbox" id="pf-off" ${p.disabled ? 'checked' : ''}> Desactivar este tipo de permiso (no aparece al solicitar)</label>` : ''}
      <p class="form-error" id="pf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${p?.builtin && p.customized ? html`<button class="btn" type="button" data-reset>Restablecer original</button>` : ''}</div></form>`);
  drawer.classList.add('wide');
  bindRows($('#pf-rows', drawer), permitItemExtra);
  $$('.fb-sec', drawer).forEach((b) => bindRows(b, permitItemExtra));
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('[data-sec-add]')) {
      const div = document.createElement('div');
      div.innerHTML = sectionBox().s;
      const box = div.firstElementChild;
      $('#pf-secs', drawer).appendChild(box);
      bindRows(box, permitItemExtra);
      $('.fs-name', box).focus();
    }
    if (e.target.closest('[data-sec-rm]')) e.target.closest('.fb-sec').remove();
  });
  $('#pf', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      name: $('#pf-name', drawer).value, requiredDocs: $$('.pf-doc:checked', drawer).map((i) => i.value), requiresAst: $('#pf-ast', drawer).checked, requiresCharla: $('#pf-charla', drawer).checked,
      disabled: $('#pf-off', drawer)?.checked ?? false, checklist: readPermitItems($('#pf-rows', drawer)),
      checklists: $$('.pf-chk', drawer).filter((x) => Number(x.value) > 0).map((x) => ({ template_id: x.dataset.tid, days: Number(x.value) })),
      sections: $$('.fb-sec', drawer).map((b) => ({ id: b.dataset.sid || undefined, name: $('.fs-name', b).value.trim(), required: $('.fs-req', b).value === '1', items: readPermitItems(b) })).filter((x) => x.name),
    };
    try {
      if (p) await api.put(`/api/form-custom/permits/${p.key}`, body); else await api.post('/api/form-custom/permits', body);
      toast('Permiso guardado.'); closeDrawer(); reload();
    } catch (err) { $('#pf-err', drawer).textContent = err.message; }
  });
  $('[data-reset]', drawer)?.addEventListener('click', async () => { if (await ask('Se reemplazarán tus cambios por las verificaciones originales.', { title: '¿Volver a las verificaciones originales de Prevenzo?', confirmLabel: 'Restablecer', danger: true })) await api.put(`/api/form-custom/permits/${p.key}`, { reset: true }).then(() => { closeDrawer(); reload(); }).catch(showError); });
}

function openPermitChecklists() {
  const sel = new Set(data.permit_checklist_rules.templates.map((t) => t.id));
  const drawer = openDrawer(html`${closeButton}<h3>Checklists exigidos antes de pedir un permiso</h3>
    <p class="hint">Quien solicita el permiso (o alguien de la cuadrilla con usuario) debe haber hecho estos checklists hoy en la misma obra. Si falta alguno, Prevenzo no deja solicitar el permiso y dice cuál falta.</p>
    <form class="form" id="pc"><div style="display:flex;flex-direction:column;gap:4px">${data.templates.map((t) => html`<label class="chk"><input type="checkbox" class="pc-t" value="${t.id}" ${sel.has(t.id) ? 'checked' : ''}> ${t.name}</label>`)}</div>
      <p class="form-error" id="pc-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button></div></form>`);
  $('#pc', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put('/api/form-custom/permit-checklists', { template_ids: $$('.pc-t:checked', drawer).map((i) => i.value) }); toast('Guardado.'); closeDrawer(); reload(); } catch (err) { $('#pc-err', drawer).textContent = err.message; }
  });
}

function openPermitDocs() {
  const r = data.permit_doc_rules;
  const drawer = openDrawer(html`${closeButton}<h3>Documentos exigidos para cualquier permiso</h3>
    <p class="hint">"Sin la documentación al día no se da permiso de trabajo": si un ejecutante tiene vencido o le falta alguno de estos documentos, prevención no puede aprobar el permiso.</p>
    <form class="form" id="pd"><label class="chk"><input type="checkbox" id="pd-all" ${r.all ? 'checked' : ''}> Todos los documentos obligatorios de Personas</label>
      <div id="pd-list" style="display:flex;flex-direction:column;gap:4px">${data.doc_types.map((d) => html`<label class="chk"><input type="checkbox" class="pd-doc" value="${d}" ${r.all || r.general_docs.includes(d) ? 'checked' : ''}> ${d}</label>`)}</div>
      <p class="form-error" id="pd-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${r.customized ? html`<button class="btn" type="button" data-reset>Restablecer</button>` : ''}</div></form>`);
  $('#pd', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put('/api/form-custom/permit-docs', { all: $('#pd-all', drawer).checked, general_docs: $$('.pd-doc:checked', drawer).map((i) => i.value) }); toast('Guardado.'); closeDrawer(); reload(); } catch (err) { $('#pd-err', drawer).textContent = err.message; }
  });
  $('[data-reset]', drawer)?.addEventListener('click', () => api.put('/api/form-custom/permit-docs', { reset: true }).then(() => { closeDrawer(); reload(); }).catch(showError));
}

function openAstTemplate() {
  const t = data.ast_template;
  const acts = data.ast_activities;
  const extraRow = (x = {}) => html`<div class="fb-extra" data-k="${x.k ?? ''}">
    <input class="fx-label" placeholder="Nombre del campo" maxlength="120" value="${x.label ?? ''}" aria-label="Nombre del campo">
    <select class="fx-type">${[['text', 'Texto corto'], ['textarea', 'Texto largo'], ['select', 'Lista de opciones']].map(([k, l]) => html`<option value="${k}" ${(x.type ?? 'text') === k ? 'selected' : ''}>${l}</option>`)}</select>
    <input class="fx-opts" placeholder="Opciones separadas por coma" value="${(x.options ?? []).join(', ')}" ${x.type === 'select' ? '' : 'hidden'} aria-label="Opciones">
    <label class="chk"><input type="checkbox" class="fx-req" ${x.required ? 'checked' : ''}> obligatorio</label><button class="btn small" type="button" data-x-rm>✕</button></div>`;
  const hazRow = (h = {}) => html`<div class="fb-haz" style="border-left:3px solid var(--line);padding-left:8px;margin:8px 0;display:grid;gap:4px">
    <select class="fh-act" aria-label="Actividad"><option value="">Cualquier actividad</option>${acts.map((a) => html`<option value="${a.key}" ${h.activity === a.key ? 'selected' : ''}>${a.name}</option>`)}</select>
    <input class="fh-haz" placeholder="Peligro" maxlength="300" value="${h.hazard ?? ''}" aria-label="Peligro"><input class="fh-risk" placeholder="Riesgo" maxlength="300" value="${h.risk ?? ''}" aria-label="Riesgo">
    <textarea class="fh-ctrl" rows="2" placeholder="Medidas de control (una por línea)" aria-label="Medidas de control">${(h.controls ?? []).join('\n')}</textarea><button class="btn small" type="button" data-h-rm>Quitar</button></div>`;
  const drawer = openDrawer(html`${closeButton}<h3>Formato AST/ART</h3>
    <p class="hint">Define qué exige la AST de tu empresa. Lo que se registra antes de un cambio conserva su formato.</p>
    <form class="form" id="af">
      <label>Caracteres mínimos de la descripción del trabajo<input id="af-min" type="number" min="10" max="500" value="${t.min_description}"></label>
      <label class="chk"><input type="checkbox" id="af-resp" ${t.require_responsible ? 'checked' : ''}> Cada medida de control con responsable (obligatorio)</label>
      <label class="chk"><input type="checkbox" id="af-area" ${t.require_area ? 'checked' : ''}> Área o sector obligatorio</label>
      <label class="chk"><input type="checkbox" id="af-auth" ${t.routine_requires_auth ? 'checked' : ''}> También los trabajos rutinarios requieren autorización</label>
      <label>Forma de llenar la AST en terreno<select id="af-guide"><option value="">Completa: se escriben los pasos con peligro, riesgo y control</option>${(data.ast_guides ?? []).map((g) => html`<option value="${g.key}" ${t.guide === g.key ? 'selected' : ''}>Guiada · ${g.name} (${g.format_code}): se marcan casillas y Prevenzo propone riesgos, medidas y pasos</option>`)}</select></label>
      <p class="hint" style="margin-top:-6px">En la guiada, el trabajador marca el tipo de trabajo y las condiciones del lugar; el sistema propone los riesgos de la matriz, las medidas de control, el EPP y los pasos, y puede revisarlos con IA. Un «No» en la verificación deja el trabajo detenido hasta que supervisión o prevención lo autorice.</p>
      <div id="af-steps" class="fb-box"><h4>Pasos con que parte cada AST</h4>${rowsEditor(t.default_steps.map((x) => ({ text: x })))}<button class="btn small" type="button" data-add-row>+ Agregar paso</button></div>
      <label>Opciones de EPP <span class="hint">una por línea</span><textarea id="af-epp" rows="5">${t.epp_options.join('\n')}</textarea></label>
      <h4>Campos propios</h4><p class="hint">Por ejemplo: "N° de OT", "Turno" o "Empresa contratista".</p>
      <div id="af-extra">${t.extra.map(extraRow)}</div><button class="btn small" type="button" data-x-add>+ Agregar campo propio</button>
      <h4>Biblioteca propia de peligros</h4><p class="hint">Se suman a la biblioteca de Prevenzo y a la matriz IPER como opciones al llenar la AST y en el asistente. ¿Tienes tu IPER en Excel? <a href="#/iper">Impórtala en Matriz IPER</a> y sus peligros y controles se agregan aquí solos, con la actividad detectada.</p>
      <div id="af-haz">${t.hazards.map(hazRow)}</div><button class="btn small" type="button" data-h-add>+ Agregar peligro</button>
      <p class="form-error" id="af-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${t.customized ? html`<button class="btn" type="button" data-reset>Restablecer original</button>` : ''}</div></form>`);
  drawer.classList.add('wide');
  bindRows($('#af-steps', drawer));
  drawer.addEventListener('change', (e) => { if (e.target.matches('.fx-type')) $('.fx-opts', e.target.closest('.fb-extra')).hidden = e.target.value !== 'select'; });
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('[data-x-add]')) $('#af-extra', drawer).insertAdjacentHTML('beforeend', extraRow().s);
    if (e.target.closest('[data-x-rm]')) e.target.closest('.fb-extra').remove();
    if (e.target.closest('[data-h-add]')) $('#af-haz', drawer).insertAdjacentHTML('beforeend', hazRow().s);
    if (e.target.closest('[data-h-rm]')) e.target.closest('.fb-haz').remove();
  });
  $('#af', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      min_description: Number($('#af-min', drawer).value), require_responsible: $('#af-resp', drawer).checked, require_area: $('#af-area', drawer).checked, routine_requires_auth: $('#af-auth', drawer).checked, guide: $('#af-guide', drawer).value || null,
      default_steps: $$('#af-steps .fb-t', drawer).map((i) => i.value.trim()).filter(Boolean),
      epp_options: $('#af-epp', drawer).value.split('\n').map((x) => x.trim()).filter(Boolean),
      extra: $$('.fb-extra', drawer).map((x) => ({ k: x.dataset.k || undefined, label: $('.fx-label', x).value, type: $('.fx-type', x).value, options: $('.fx-opts', x).value.split(',').map((o) => o.trim()).filter(Boolean), required: $('.fx-req', x).checked })),
      hazards: $$('.fb-haz', drawer).map((h) => ({ activity: $('.fh-act', h).value || null, hazard: $('.fh-haz', h).value, risk: $('.fh-risk', h).value, controls: $('.fh-ctrl', h).value.split('\n').map((x) => x.trim()).filter(Boolean) })).filter((h) => h.hazard.trim() || h.risk.trim()),
    };
    try { await api.put('/api/form-custom/ast', body); toast('Formato AST guardado.'); closeDrawer(); reload(); } catch (err) { $('#af-err', drawer).textContent = err.message; }
  });
  $('[data-reset]', drawer)?.addEventListener('click', async () => { if (await ask('Se vuelve al formato AST de Prevenzo. Las AST ya registradas no cambian.', { title: '¿Restablecer el formato AST?', confirmLabel: 'Restablecer', danger: true })) await api.put('/api/form-custom/ast', { reset: true }).then(() => { closeDrawer(); reload(); }).catch(showError); });
}

function openTopics() {
  const t = data.charla_topics;
  const pointsExtra = (r) => html`<textarea class="ft-pts" rows="2" placeholder="Puntos a tratar (uno por línea, opcional)" style="width:100%;grid-column:2/-1;grid-row:2" aria-label="Puntos a tratar">${(r.points ?? []).join('\n')}</textarea>`;
  const drawer = openDrawer(html`${closeButton}<h3>Temas de charlas de 5 minutos</h3>
    <p class="hint">Temas propios de la empresa. Al registrar una charla aparecen como opciones con sus puntos a tratar.</p>
    <form class="form" id="tf2"><div id="tp-rows" class="fb-box">${rowsEditor(t.topics.length ? t.topics.map((x) => ({ text: x.topic, points: x.points })) : [{ text: '' }], pointsExtra)}<button class="btn small" type="button" data-add-row>+ Agregar tema</button></div>
      <label class="chk"><input type="checkbox" id="tp-hide" ${t.hide_builtin ? 'checked' : ''}> Ocultar la biblioteca de charlas de Prevenzo (mostrar solo los temas de la empresa)</label>
      <p class="form-error" id="tp-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button></div></form>`);
  drawer.classList.add('wide');
  bindRows($('#tp-rows', drawer), pointsExtra);
  $('#tf2', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const topics = $$('#tp-rows .fb-row', drawer).map((r) => ({ topic: $('.fb-t', r).value.trim(), points: $('.ft-pts', r).value.split('\n').map((x) => x.trim()).filter(Boolean) })).filter((x) => x.topic);
    try { await api.put('/api/form-custom/charla-topics', { topics, hide_builtin: $('#tp-hide', drawer).checked }); toast('Temas guardados.'); closeDrawer(); reload(); } catch (err) { $('#tp-err', drawer).textContent = err.message; }
  });
}

function openRegister(r) {
  const c = r.custom ?? {};
  const hidden = new Set(c.hidden ?? []);
  const extraRow = (x = {}) => html`<div class="fb-extra" data-k="${x.k ?? ''}">
    <input class="fx-label" placeholder="Nombre del campo" maxlength="120" value="${x.label ?? ''}" aria-label="Nombre del campo">
    <select class="fx-type">${Object.entries(TYPE_LABEL).map(([k, l]) => html`<option value="${k}" ${(x.type ?? 'text') === k ? 'selected' : ''}>${l}</option>`)}</select>
    <input class="fx-opts" placeholder="Opciones separadas por coma" value="${(x.options ?? []).join(', ')}" ${x.type === 'select' ? '' : 'hidden'} aria-label="Opciones">
    <label class="chk"><input type="checkbox" class="fx-req" ${x.required ? 'checked' : ''}> obligatorio</label>
    <button class="btn small" type="button" data-x-rm>✕</button></div>`;
  const drawer = openDrawer(html`${closeButton}<h3>${r.label}</h3><p class="hint">${r.group}</p>
    <form class="form" id="rf">
      <h4>Campos del formulario</h4>
      ${r.fields.map((f) => html`<div class="fb-field">
        <label>Nombre que verá tu equipo <span class="hint">(original: ${f.label}${f.required ? ', obligatorio' : ''})</span><input data-label="${f.k}" maxlength="120" value="${c.labels?.[f.k] ?? f.label}"></label>
        ${f.type === 'select' ? html`<label>Opciones de la lista <span class="hint">una por línea</span><textarea data-opts="${f.k}" rows="${Math.min(8, (c.options?.[f.k] ?? f.options).length + 1)}">${(c.options?.[f.k] ?? f.options).join('\n')}</textarea></label>` : ''}
        ${f.required ? '' : html`<label class="chk"><input type="checkbox" data-hide="${f.k}" ${hidden.has(f.k) ? 'checked' : ''}> Ocultar este campo</label>`}
      </div>`)}
      <h4>Campos propios</h4><p class="hint">Por ejemplo: "Turno", "Centro de costo" o "N° de OT".</p>
      <div id="rf-extra">${(c.extra ?? []).map(extraRow)}</div>
      <button class="btn small" type="button" data-x-add>+ Agregar campo propio</button>
      <p class="form-error" id="rf-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>${r.custom ? html`<button class="btn" type="button" data-reset>Restablecer original</button>` : ''}</div>
      <p class="hint">Las opciones originales que quites siguen siendo válidas en los registros antiguos. Algunas revisiones automáticas usan opciones como "Cumplido" o "Abierta": si las renombras, el corrector puede dejar de reconocerlas.</p>
    </form>`);
  drawer.classList.add('wide');
  drawer.addEventListener('change', (e) => { if (e.target.matches('.fx-type')) $('.fx-opts', e.target.closest('.fb-extra')).hidden = e.target.value !== 'select'; });
  drawer.addEventListener('click', (e) => {
    if (e.target.closest('[data-x-add]')) { $('#rf-extra', drawer).insertAdjacentHTML('beforeend', extraRow().s); return; }
    if (e.target.closest('[data-x-rm]')) e.target.closest('.fb-extra').remove();
  });
  $('#rf', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      labels: Object.fromEntries($$('[data-label]', drawer).map((i) => [i.dataset.label, i.value])),
      options: Object.fromEntries($$('[data-opts]', drawer).map((t) => [t.dataset.opts, t.value.split('\n').map((x) => x.trim()).filter(Boolean)])),
      hidden: $$('[data-hide]:checked', drawer).map((i) => i.dataset.hide),
      extra: $$('.fb-extra', drawer).map((x) => ({ k: x.dataset.k || undefined, label: $('.fx-label', x).value, type: $('.fx-type', x).value, options: $('.fx-opts', x).value.split(',').map((o) => o.trim()).filter(Boolean), required: $('.fx-req', x).checked })),
    };
    try { await api.put(`/api/form-custom/registers/${r.key}`, body); toast('Formulario guardado.'); closeDrawer(); reload(); } catch (err) { $('#rf-err', drawer).textContent = err.message; }
  });
  $('[data-reset]', drawer)?.addEventListener('click', async () => { if (await ask('Los datos de los campos propios se conservan en los registros, pero dejarán de mostrarse.', { title: '¿Volver al formulario original?', confirmLabel: 'Restablecer', danger: true })) await api.put(`/api/form-custom/registers/${r.key}`, { reset: true }).then(() => { closeDrawer(); reload(); }).catch(showError); });
}

