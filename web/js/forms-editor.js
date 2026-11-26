// Formatos propios (Word): lista, carga y editor de campos. Lo usan Configuración (empresa) y Plataforma.
// base: '/api/forms' o '/api/platform/orgs/<id>/forms'.
import { $, html, mount, fmtDate, readFileAsDataUrl, raw } from './util.js';
import { api } from './api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from './ui.js';
import { askText } from './delete.js';

const KIND = { asistencia: 'Registro de asistencia (charlas)', ast: 'AST', inspeccion: 'Checklist en terreno', epp: 'Entrega de EPP (por trabajador)', permiso: 'Permiso de trabajo' };
const CHARLA_KINDS = { charla5: 'Charla de 5 minutos', ast: 'AST' };

export async function renderFormsPanel(body, base, { templates = [] } = {}) {
  const { forms } = await api.get(base);
  mount(body, html`<div class="grid g2e">
    <section class="panel"><h2>Formatos de la empresa <b>${forms.length}</b></h2>
      <p class="hint">Sube el Word de su sistema de gestión (registro de asistencia, AST, inspecciones, entrega de EPP). Prevenzo detecta solo qué rellenar y cada registro se descarga sobre ese formato, con su logo y código, en Word o PDF.</p>
      <div class="list">${forms.length ? forms.map((f) => html`<div class="item" style="cursor:default">
        <span><span class="t">${f.name}</span> ${f.active ? html`<span class="pill ok">en uso</span>` : html`<span class="pill mute">inactivo</span>`}<br>
          <span class="m">${KIND[f.kind]}${f.code ? ` · ${f.code}` : ''} · ${f.fields} campo(s)${f.has_attendees ? ' · tabla de asistentes' : ''}${f.has_epp_rows ? ' · tabla de entregas con firma' : ''}${f.checklist_items ? ` · ${f.checklist_items} preguntas` : ''} · ${fmtDate(f.updated_at)}</span></span>
        <span class="actions"><button class="btn small" type="button" data-edit="${f.id}">Revisar campos</button>
          <button class="btn small" type="button" data-toggle="${f.id}" data-active="${f.active}">${f.active ? 'Desactivar' : 'Usar'}</button></span></div>`)
        : html`<p class="empty">Aún no hay formatos. Mientras tanto, los registros se imprimen con el diseño de Prevenzo.</p>`}</div>
    </section>
    <section class="panel"><h2>Subir formato</h2>
      <form class="form" id="form-upload">
        <label for="fu-file">Archivo Word (.docx)<input id="fu-file" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required></label>
        <label for="fu-kind">Tipo<select id="fu-kind"><option value="">Detectar automáticamente</option>${Object.entries(KIND).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>
        <label for="fu-name">Nombre (opcional)<input id="fu-name" maxlength="160" placeholder="Se toma del código y título del formato"></label>
        <p class="hint">Si el archivo es .doc antiguo, ábrelo en Word y guárdalo como .docx. Para una inspección se crea también su plantilla de checklist con las mismas preguntas.</p>
        <button class="btn primary" type="submit">Subir y detectar campos</button>
      </form></section>
  </div>`);
  const reload = () => renderFormsPanel(body, base, { templates });
  body.onsubmit = async (e) => {
    if (e.target.id !== 'form-upload') return;
    e.preventDefault();
    const file = $('#fu-file', body).files[0];
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { toast('Sube un archivo .docx (Word).', 'err'); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const data_url = (await readFileAsDataUrl(file)).replace(/^data:[^;]*;/, 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;');
        const r = await api.post(base, { data_url, filename: file.name, kind: $('#fu-kind', body).value || undefined, name: $('#fu-name', body).value || undefined });
        const d = r.detected;
        toast(`Formato cargado: ${d.fields} campo(s)${d.attendees ? ', tabla de asistentes' : ''}${d.epp_rows ? ', tabla de entregas de EPP con firma' : ''}${d.checklist ? `, ${d.checklist} preguntas` : ''}. Revisa que todo calce.`);
        await reload();
        openEditor(base, r.id, reload, templates);
      } catch (err) { showError(err); }
    });
  };
  body.onclick = async (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) { openEditor(base, ed.dataset.edit, reload, templates); return; }
    const tg = e.target.closest('[data-toggle]');
    if (tg) {
      await busy(tg, async () => {
        try { await api.patch(`${base}/${tg.dataset.toggle}`, { active: tg.dataset.active !== 'true' }); await reload(); } catch (err) { showError(err); }
      });
    }
  };
}

export async function openEditor(base, id, onChange = () => {}, templates = []) {
  let d;
  try { d = await api.get(`${base}/${id}`); } catch (err) { showError(err); return; }
  let mapping = structuredClone(d.mapping);
  const keyLabel = (k) => d.field_defs[k.replace(/_\d+$/, '').replace(/^firma_.*/, 'firma')] ?? k;
  const FIELD_OPTIONS = [...Object.entries(d.field_defs).filter(([k]) => k !== 'firma'), ['firma_relator', 'Firma del relator'], ['firma_evaluador', 'Firma del evaluador'], ['firma_responsable', 'Firma del responsable']];
  const drawer = openDrawer(html``);
  drawer.classList.add('wide');

  const paint = () => {
    mount(drawer, html`${closeButton}<h3>${d.name}</h3>
      <div class="hint">${KIND[d.kind]}${d.code ? ` · ${d.code}` : ''}</div>
      ${d.guide ? html`<p class="hint">Así sale una AST llenada en terreno (ejemplo). <b>No hay nada que asignar:</b> Prevenzo ubica cada casilla y cada dato por su texto.</p>`
        : html`<p class="hint">Las etiquetas verdes muestran dónde va cada dato. <b>Toca cualquier celda</b> para asignarle otro dato o quitarlo. Los textos «entre comillas» son solo de muestra.</p>`}
      <div class="form-editor">
        <div class="docwrap">${raw(d.preview_html)}</div>
        ${d.guide ? html`<aside>
          <div class="banner ok">✅ <b>Lo llena la AST guiada</b> · ${d.guide.name}</div>
          <h2 class="hint" style="margin-top:12px">Se llena solo</h2>
          <ul class="fieldlist">
            <li><b>Datos del trabajo</b> <span class="hint">fecha, hora, OT, dirección, poste, patente, supervisor, turno y clima</span></li>
            <li><b>Casillas</b> <span class="hint">tipo de trabajo, condiciones del lugar y EPP</span></li>
            <li><b>Riesgos</b> <span class="hint">cada riesgo marcado con sus medidas de control</span></li>
            <li><b>Verificación</b> <span class="hint">SÍ, NO o N/A de cada pregunta</span></li>
            <li><b>Pasos de la tarea</b> <span class="hint">se agregan filas si faltan</span></li>
            <li><b>Detenerse</b> <span class="hint">motivo, lo corregido y quién autoriza reanudar</span></li>
            <li><b>Cuadrilla</b> <span class="hint">nombre, RUT, cargo y firma de cada persona</span></li>
          </ul>
          <div class="actions" style="margin-top:14px;flex-wrap:wrap">
            ${base === '/api/forms' ? html`<a class="btn primary" href="${base}/${id}/sample" target="_blank" rel="noopener">👁️ Vista previa (PDF)</a>
            <a class="btn" href="${base}/${id}/original">Descargar original</a>` : ''}
          </div>
        </aside>` : html`<aside>
          <h2 class="hint">Campos (${mapping.fields.length})</h2>
          <ul class="fieldlist">${mapping.fields.map((f) => html`<li><b>${keyLabel(f.key)}</b> <span class="hint mono">${f.label ? `junto a "${f.label.slice(0, 30)}"` : `celda ${f.at.t}.${f.at.r}.${f.at.c}`}</span></li>`)}</ul>
          ${mapping.attendees ? html`<p class="hint">Tabla de asistentes: ${mapping.attendees.rows.length} fila(s) en el formato; si hay más personas se agregan filas iguales.</p>` : ''}
          ${mapping.checklist ? html`<p class="hint">Checklist: ${mapping.checklist.items.length} preguntas; se marca X en SI, NO o N/A.</p>` : ''}
          ${['asistencia', 'ast'].includes(d.kind) && mapping.marks.length ? html`<h2 class="hint">Casillas a marcar con X</h2>
            ${Object.entries(CHARLA_KINDS).map(([k, label]) => html`<div class="hint" style="margin-top:6px">${label}:</div>
              <div class="chips">${mapping.marks.map((m) => html`<label class="chk"><input type="checkbox" data-rule="${k}" value="${m.key}" ${(mapping.rules?.[k] ?? []).includes(m.key) ? 'checked' : ''}> ${m.label}</label>`)}</div>`)}` : ''}
          ${d.kind === 'inspeccion' ? html`<label class="field" for="fe-tpl" style="margin-top:12px">Plantilla de inspección que usa este formato
            <select id="fe-tpl"><option value="">— Ninguna —</option>${templates.map((t) => html`<option value="${t.id}" ${t.id === d.inspection_template_id ? 'selected' : ''}>${t.name}</option>`)}</select></label>` : ''}
          <div class="actions" style="margin-top:14px;flex-wrap:wrap">
            <button class="btn primary" type="button" id="fe-save">Guardar</button>
            ${base === '/api/forms' ? html`<button class="btn" type="button" id="fe-review" title="Llena el formato con el último registro real y la IA revisa que cada dato quede en su celda">🤖 Vista previa con IA</button>` : ''}
            <button class="btn" type="button" id="fe-ai" title="Usa IA para proponer los campos de formatos poco comunes">Detectar campos con IA</button>
            ${base === '/api/forms' ? html`<a class="btn" href="${base}/${id}/original">Descargar original</a>` : ''}
          </div>
        </aside>`}
      </div>`);
  };
  paint();

  // Asignar un dato a la celda tocada.
  drawer.addEventListener('click', async (e) => {
    const td = e.target.closest('td[data-ref]');
    // Formato que llena la AST guiada: no hay celdas que asignar.
    if (td && drawer.contains(td) && d.guide) return;
    if (td && drawer.contains(td)) {
      const [t, r, c] = td.dataset.ref.split('.').map(Number);
      const current = mapping.fields.find((f) => f.at.t === t && f.at.r === r && f.at.c === c);
      const mark = mapping.marks.find((m) => m.at.t === t && m.at.r === r && m.at.c === c);
      $('.cellmenu', drawer)?.remove();
      const menu = document.createElement('div');
      menu.className = 'cellmenu';
      mount(menu, html`<label class="field">¿Qué va en esta celda?<select id="cm-key">
        <option value="">— Nada (se deja como está) —</option>
        ${FIELD_OPTIONS.map(([k, label]) => html`<option value="${k}" ${current?.key.replace(/_\d+$/, '') === k || current?.key === k ? 'selected' : ''}>${label}</option>`)}
        <option value="__mark" ${mark ? 'selected' : ''}>Casilla para marcar con X</option></select></label>
        <div class="actions"><button class="btn small primary" type="button" id="cm-ok">Aplicar</button><button class="btn small" type="button" id="cm-cancel">Cancelar</button></div>`);
      td.style.position = 'relative';
      drawer.querySelector('.docwrap').appendChild(menu);
      const rect = td.getBoundingClientRect();
      const wrap = drawer.querySelector('.docwrap').getBoundingClientRect();
      menu.style.top = `${rect.bottom - wrap.top + drawer.querySelector('.docwrap').scrollTop + 4}px`;
      menu.style.left = `${Math.max(0, rect.left - wrap.left)}px`;
      $('#cm-cancel', menu).onclick = () => menu.remove();
      $('#cm-ok', menu).onclick = async () => {
        const key = $('#cm-key', menu).value;
        mapping.fields = mapping.fields.filter((f) => !(f.at.t === t && f.at.r === r && f.at.c === c));
        mapping.marks = mapping.marks.filter((m) => !(m.at.t === t && m.at.r === r && m.at.c === c));
        if (key === '__mark') {
          const label = await askText('Nombre de la casilla (ej. CHARLA, CAPACITACIÓN):', '', { confirmLabel: 'Aplicar' }) ?? '';
          if (label.trim()) mapping.marks.push({ key: label.trim().toLowerCase(), label: label.trim(), at: { t, r, c } });
        } else if (key) {
          mapping.fields = mapping.fields.filter((f) => f.key !== key); // cada dato va en una sola celda
          mapping.fields.push({ key, label: '', at: { t, r, c } });
        }
        await save(false);
      };
      return;
    }
    if (e.target.id === 'fe-save') await save(true, e.target);
    if (e.target.id === 'fe-review') { await busy(e.target, () => openReview()); return; }
    if (e.target.id === 'fe-ai') {
      await busy(e.target, async () => {
        try {
          const r = await api.post(`${base}/${id}/ai`, {});
          toast(`La IA propuso ${r.fields} campo(s) y ${r.marks} casilla(s). Revísalos.`);
          d = await api.get(`${base}/${id}`); mapping = structuredClone(d.mapping); paint();
        } catch (err) { showError(err); }
      });
    }
  });

  // Vista previa con el último registro real; la IA revisa celda por celda y propone ajustes que se aplican con un toque.
  async function openReview() {
    let r;
    try { r = await api.post(`${base}/${id}/review`, {}); } catch (err) { showError(err); return; }
    const ai = r.ai;
    const view = document.createElement('div');
    view.className = 'review-pane';
    mount(view, html`<div class="review-head"><h2 style="margin:0">🤖 Vista previa ${r.record ? html`con <b>${r.record}</b>` : 'con datos de ejemplo'}</h2><button class="btn small" type="button" data-rv-close>Volver al editor</button></div>
      ${ai ? html`<div class="banner ${ai.ok && !ai.moves.length && !ai.clear.length ? 'ok' : 'warn'}"><b>${ai.ok && !ai.moves.length && !ai.clear.length ? '✔ La IA revisó el formato y los datos calzan.' : 'La IA sugiere estos ajustes:'}</b>
          ${ai.notes.length ? html`<ul>${ai.notes.map((n) => html`<li>${n}</li>`)}</ul>` : ''}
          ${ai.moves.length || ai.clear.length ? html`<div class="rv-list">${ai.moves.map((m, i) => html`<label class="chk"><input type="checkbox" data-mv="${i}" checked> Mover <b>${m.label}</b> a la celda ${m.cell ? `"${m.cell.slice(0, 30)}"` : `${m.t}.${m.r}.${m.c}`}<span class="hint"> · ${m.reason}</span></label>`)}
            ${ai.clear.map((m, i) => html`<label class="chk"><input type="checkbox" data-cl="${i}" checked> Quitar <b>${m.label}</b><span class="hint"> · ${m.reason}</span></label>`)}</div>
            <button class="btn primary small" type="button" data-rv-apply>Aplicar ajustes marcados</button>` : ''}</div>`
        : html`<p class="hint">${r.ai_error ?? ''}</p>`}
      <div class="docwrap">${raw(r.preview_html)}</div>`);
    drawer.appendChild(view);
    view.querySelector('[data-rv-close]').onclick = () => view.remove();
    const apply = view.querySelector('[data-rv-apply]');
    if (apply) apply.onclick = async () => {
      for (const c of view.querySelectorAll('[data-mv]:checked')) {
        const m = ai.moves[Number(c.dataset.mv)];
        mapping.fields = mapping.fields.filter((f) => f.key !== m.key && !(f.at.t === m.t && f.at.r === m.r && f.at.c === m.c));
        mapping.fields.push({ key: m.key, label: '', at: { t: m.t, r: m.r, c: m.c } });
      }
      for (const c of view.querySelectorAll('[data-cl]:checked')) { const m = ai.clear[Number(c.dataset.cl)]; mapping.fields = mapping.fields.filter((f) => f.key !== m.key); }
      await busy(apply, async () => { await save(false); toast('Ajustes aplicados. Vuelve a revisar la vista previa.'); });
      view.remove();
      await openReview();
    };
  }

  async function save(close, button) {
    const rules = {};
    drawer.querySelectorAll('[data-rule]').forEach((c) => { if (c.checked) (rules[c.dataset.rule] ??= []).push(c.value); });
    const body = { mapping: { fields: mapping.fields, marks: mapping.marks, rules: Object.keys(rules).length || drawer.querySelector('[data-rule]') ? rules : mapping.rules } };
    if ($('#fe-tpl', drawer)) body.inspection_template_id = $('#fe-tpl', drawer).value || null;
    const run = async () => {
      try {
        await api.patch(`${base}/${id}`, body);
        if (close) { toast('Formato guardado.'); closeDrawer(); onChange(); return; }
        d = await api.get(`${base}/${id}`); mapping = structuredClone(d.mapping); paint();
      } catch (err) { showError(err); }
    };
    if (button) await busy(button, run); else await run();
  }
}

// Botones "Word / PDF" en el formato de la empresa para un registro (charla o inspección).
export function formButtons(forms, { kind, templateId = null, permitType = null }, query) {
  const form = kind === 'inspeccion'
    ? forms.find((f) => f.kind === 'inspeccion' && f.active && f.inspection_template_id === templateId)
    : kind === 'permiso' ? forms.find((f) => f.kind === 'permiso' && f.active && f.permit_type === permitType)
    : forms.find((f) => f.kind === kind && f.active) ?? forms.find((f) => f.kind === 'asistencia' && f.active);
  if (!form) return '';
  return html`<div class="formbtns"><span class="hint">Formato de la empresa${form.code ? ` (${form.code})` : ''}:</span>
    <a class="btn small" href="/api/forms/${form.id}/fill?${query}&format=docx">Word</a>
    <a class="btn small" href="/api/forms/${form.id}/fill?${query}" target="_blank" rel="noopener">PDF</a></div>`;
}

// Formato propio de un formulario (AST, charlas, un checklist, un tipo de permiso o entrega de EPP):
// si ya hay uno, se revisa, se ve con IA, se reemplaza o se quita; si no, se carga el Word.
export async function openFormatSlot({ kind, title, templateId = null, permitType = null, forms = [], templates = [], onChange = () => {} }) {
  const current = forms.find((f) => f.kind === kind && f.active && (kind === 'inspeccion' ? f.inspection_template_id === templateId : kind === 'permiso' ? f.permit_type === permitType : true));
  const d = openDrawer(html`${closeButton}<h3>📎 Formato preestablecido · ${title}</h3>
    <p class="hint">Sube el Word de tu sistema de gestión. Prevenzo detecta qué rellenar y cada registro se descarga sobre tu formato (con tu logo y código) en Word o PDF.</p>
    ${current ? html`<div class="panel" style="margin:8px 0"><b>${current.name}</b> <span class="pill ok">en uso</span><div class="hint">${current.code ?? ''} · ${current.fields} campo(s)${current.has_attendees ? ' · tabla de firmas' : ''}${current.checklist_items ? ` · ${current.checklist_items} preguntas` : ''}</div>
        <div class="actions" style="margin-top:8px;flex-wrap:wrap"><a class="btn" href="/api/forms/${current.id}/sample" target="_blank" rel="noopener">👁️ Vista previa (PDF)</a><button class="btn primary" type="button" data-fs-edit>Revisar campos y vista previa con IA</button><button class="btn danger" type="button" data-fs-off>Quitar formato</button></div></div>
      <h4>Reemplazar por otro Word</h4>` : ''}
    <form class="form" id="fs-up"><label>Archivo Word (.docx)<input id="fs-file" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required></label>
      <p class="hint">Si es un .doc antiguo, ábrelo en Word y guárdalo como .docx.</p>
      <button class="btn ${current ? '' : 'primary'}" type="submit">Cargar formato</button></form>`);
  d.querySelector('[data-fs-edit]')?.addEventListener('click', () => openEditor('/api/forms', current.id, onChange, templates));
  d.querySelector('[data-fs-off]')?.addEventListener('click', async (e) => {
    await busy(e.target, async () => { try { await api.patch(`/api/forms/${current.id}`, { active: false }); toast('Formato quitado: se usa el diseño de Prevenzo.'); closeDrawer(); onChange(); } catch (err) { showError(err); } });
  });
  $('#fs-up', d).addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = $('#fs-file', d).files[0];
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { toast('Sube un archivo .docx (Word).', 'err'); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const data_url = (await readFileAsDataUrl(file)).replace(/^data:[^;]*;/, 'data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;');
        const r = await api.post('/api/forms', { data_url, filename: file.name, kind, inspection_template_id: templateId ?? undefined, permit_type: permitType ?? undefined, create_template: false });
        const x = r.detected;
        toast(`Formato cargado: ${x.fields} campo(s)${x.attendees ? ', tabla de firmas' : ''}${x.checklist ? `, ${x.checklist} preguntas` : ''}. Revisa la vista previa.`);
        onChange();
        openEditor('/api/forms', r.id, onChange, templates);
      } catch (err) { showError(err); }
    });
  });
}
