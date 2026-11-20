// Ley Karin, protocolos MINSAL y DS 44: tablero de avance, encuesta de aplicabilidad, implementación,
// registros, documentos editables, kits de charlas y organismo administrador.
import { $, $$, html, mount, fmtDate } from '../util.js';
import { api } from '../api.js';
import { can } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { pageHead } from './shared.js';
import { md, openRecord, openDoc, excelButtons, importExcel } from './sgi.js';
import { openNew as openCharla } from './charlas.js';

const ui = { program: null, tab: 'resumen' };
const TABS = [['resumen', 'Resumen'], ['encuesta', '¿Aplica?'], ['implementacion', 'Implementación'], ['registros', 'Registros'], ['documentos', 'Documentos'], ['charlas', 'Charlas'], ['organismo', 'Organismo administrador']];
const APPLY = { true: ['Aplica', 'warn'], false: ['No aplica', 'mute'], null: ['Por confirmar', 'info'] };
const TONE = { ok: 'ok', warn: 'warn', crit: 'crit', info: 'info' };

let base = null; // GET /api/programs
let host = null;
let scope = 'minsal';

export const ring = (pct, color, size = 86, label = '') => html`<div class="pg-ring" style="--p:${pct};--c:${color};--s:${size}px"><span>${pct}%</span>${label ? html`<small>${label}</small>` : ''}</div>`;
const env = () => ({ norms: base.norms, doc_kinds: base.doc_kinds, full: true });
const applyPill = (p) => { const [l, t] = APPLY[String(p.applies)]; return html`<span class="pill ${t}">${p.always ? 'Obligatorio' : p.surveyed ? l : 'Sin encuesta'}</span>`; };

function readHash() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  ui.program = q.get('p') || null;
  ui.tab = q.get('t') || 'resumen';
}
function nav(program, tab = 'resumen') {
  const route = location.hash.replace(/^#\/?/, '').split('?')[0];
  const q = new URLSearchParams();
  if (program) q.set('p', program);
  if (tab && program) q.set('t', tab);
  const next = `#/${route}${q.toString() ? `?${q}` : ''}`;
  if (location.hash === next) refresh(); else location.hash = next;
}

async function refresh() {
  base = await api.get('/api/programs');
  paint();
}

export async function render(el, which) {
  host = el;
  scope = which;
  readHash();
  base = await api.get('/api/programs');
  if (scope === 'karin') ui.program = 'karin';
  paint();
}

function paint() {
  if (!host?.isConnected) return;
  const list = base.programs.filter((p) => p.module === scope);
  if (ui.program && list.some((p) => p.key === ui.program)) return paintDetail();
  ui.program = null;
  paintDashboard(list);
}

// ───────────── Tablero de protocolos ─────────────
function paintDashboard(list) {
  const applicable = list.filter((p) => p.applies === true);
  const avg = applicable.length ? Math.round(applicable.reduce((s, p) => s + p.pct, 0) / applicable.length) : 0;
  const o = base.organismo;
  const g = base.general;
  mount(host, html`
    ${pageHead('Protocolos MINSAL', 'Vigilancia ambiental y de salud con tu organismo administrador, integrada a ISO 45001', html`<a class="btn" href="/api/programs/report" target="_blank" rel="noopener">Informe de avance</a>`)}
    <div class="grid g2" style="margin-bottom:16px">
      <section class="panel"><h2>Avance general de los protocolos que aplican</h2>
        <div class="sgi-ring-row">${ring(avg, 'var(--accent)', 120, 'general')}
          <div class="pg-legend">
            <p><b>${applicable.length}</b> protocolo(s) aplican · <b>${list.filter((p) => p.applies === false).length}</b> no aplican · <b>${list.filter((p) => p.surveyed && p.applies === null).length}</b> por confirmar · <b>${list.filter((p) => !p.surveyed).length}</b> sin encuesta</p>
            <p class="hint">Responde la encuesta de cada protocolo para saber si aplica a tu empresa. Los que no aplican quedan fuera del cálculo, con la justificación guardada para la fiscalización.</p>
          </div></div>
      </section>
      <section class="panel pg-oa"><h2>Organismo administrador</h2>
        ${g.mutual ? html`<p><b>${g.mutual}</b>${g.adherente ? html` · adherente N° ${g.adherente}` : ''}<br><span class="hint">${g.experto ? `Experto asignado: ${g.experto}` : 'Sin experto asignado'}${g.contacto ? ` · ${g.contacto}` : ''}</span></p>` : html`<p class="hint">Indica tu mutualidad (ACHS, Mutual de Seguridad, IST o ISL) para coordinar evaluaciones, informes y vigilancia de salud.</p>`}
        <div class="pg-kpis"><div><b>${o.visits}</b><span>visitas</span></div><div><b>${o.reports}</b><span>informes</span></div><div><b class="${o.pending ? 'warn' : ''}">${o.pending}</b><span>compromisos abiertos</span></div><div><b>${o.last_visit ? fmtDate(o.last_visit) : '—'}</b><span>última visita</span></div></div>
        <div class="actions"><button class="btn small primary" type="button" data-oa="visita">Registrar visita</button><button class="btn small" type="button" data-oa="informe">Subir informe</button><button class="btn small" type="button" data-oa="ver">Ver todo</button>${base.can_edit ? html`<button class="btn small" type="button" data-oa="datos">Datos del organismo</button>` : ''}</div>
      </section>
    </div>
    <div class="pg-grid">${list.map((p) => html`
      <button class="panel pg-card ${p.applies === false ? 'off' : ''}" type="button" data-p="${p.key}" style="--c:${p.color}">
        <span class="pg-top"><span class="pg-icon" aria-hidden="true">${p.icon}</span>${applyPill(p)}</span>
        <span class="pg-name">${p.label}</span><span class="hint">${p.short}</span>
        <span class="pg-foot">${p.applies === false ? html`<span class="hint">Fuera del cálculo</span>` : html`${ring(p.pct, p.color, 64)}<span class="hint">${p.done} de ${p.total} pasos</span>`}</span>
      </button>`)}</div>`);
  host.onclick = (e) => {
    const c = e.target.closest('[data-p]');
    if (c) { nav(c.dataset.p, c.closest('.off') || !base.programs.find((p) => p.key === c.dataset.p).surveyed ? 'encuesta' : 'resumen'); return; }
    const oa = e.target.closest('[data-oa]');
    if (oa) organismoAction(oa.dataset.oa, null, refresh);
  };
}

function organismoAction(what, programLabel, onDone) {
  const defs = base.definitions;
  if (what === 'visita') openRecord(defs.oa_visitas, null, onDone, { fecha: new Date().toISOString().slice(0, 10) }, env());
  else if (what === 'informe') openRecord(defs.oa_informes, null, onDone, { fecha: new Date().toISOString().slice(0, 10), ...(programLabel ? { programa: programLabel } : {}) }, env());
  else if (what === 'datos') openGeneral(onDone);
  else if (what === 'ver') openOrganismo(onDone);
}

function openGeneral(onDone) {
  const g = base.general;
  const drawer = openDrawer(html`${closeButton}<h3>Organismo administrador</h3>
    <p class="hint">Tu mutualidad evalúa los agentes de riesgo, entrega los informes técnicos y hace la vigilancia de salud de los expuestos.</p>
    <form class="form" id="g-form">
      <label>Organismo<select id="g-mutual"><option value="">—</option>${base.mutuales.map((m) => html`<option ${m === g.mutual ? 'selected' : ''}>${m}</option>`)}</select></label>
      <label>N° de adherente<input id="g-adh" maxlength="60" value="${g.adherente ?? ''}"></label>
      <label>Experto asignado<input id="g-exp" maxlength="120" value="${g.experto ?? ''}"></label>
      <label>Contacto (correo o teléfono)<input id="g-con" maxlength="200" value="${g.contacto ?? ''}"></label>
      <p class="form-error" id="g-err" role="alert"></p>
      <button class="btn primary" type="submit">Guardar</button>
    </form>`);
  $('#g-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/programs/general', { mutual: $('#g-mutual', drawer).value, adherente: $('#g-adh', drawer).value, experto: $('#g-exp', drawer).value, contacto: $('#g-con', drawer).value });
      toast('Datos guardados.'); closeDrawer(); onDone();
    } catch (err) { $('#g-err', drawer).textContent = err.message; }
  });
}

async function openOrganismo(onDone, programLabel = null) {
  const drawer = openDrawer(html`${closeButton}<h3>Organismo administrador</h3><div id="oa-body"><p class="empty">Cargando…</p></div>`);
  drawer.classList.add('wide');
  const box = $('#oa-body', drawer);
  const paintOa = async () => {
    const [v, r] = await Promise.all([api.get('/api/sgi/records?register=oa_visitas'), api.get('/api/sgi/records?register=oa_informes')]);
    const reports = r.records.filter((x) => !programLabel || x.data.programa === programLabel || x.data.programa === 'General');
    mount(box, html`<p class="hint">${programLabel ? `Informes de ${programLabel} y generales.` : 'Visitas e informes técnicos de todos los protocolos.'}</p>
      <div class="actions"><button class="btn small primary" type="button" data-oa="visita">Registrar visita</button><button class="btn small primary" type="button" data-oa="informe">Subir informe</button>${excelButtons(base.definitions.oa_visitas, base.can_edit)}</div>
      <h4>Informes (${reports.length})</h4>
      ${reports.length ? html`<div class="list">${reports.map((x) => html`<button class="item" type="button" data-rec="oa_informes:${x.id}"><span><span class="t">${x.data.titulo}</span><br><span class="m">${x.data.programa ?? ''} · ${fmtDate(x.data.fecha)}${x.data.recomendaciones ? ' · con recomendaciones' : ''}</span></span><span class="r">${x.data.archivo ? html`<a class="btn small" href="/api/files/${x.data.archivo}" target="_blank" rel="noopener">📎 Abrir</a>` : ''}${x.warnings.length ? html` <span class="pill warn">⚠ ${x.warnings.length}</span>` : ''}</span></button>`)}</div>` : html`<p class="hint">Aún no hay informes. Sube los PDF que te entrega tu mutualidad: quedan ordenados por protocolo.</p>`}
      <h4>Visitas (${v.records.length})</h4>
      ${v.records.length ? html`<div class="list">${v.records.map((x) => html`<button class="item" type="button" data-rec="oa_visitas:${x.id}"><span><span class="t">${x.data.motivo ?? 'Visita'}</span><br><span class="m">${fmtDate(x.data.fecha)}${x.data.profesional ? ` · ${x.data.profesional}` : ''}${x.data.compromisos ? ` · compromisos: ${x.data.compromisos.slice(0, 80)}` : ''}</span></span><span class="r"><span class="pill ${x.data.estado === 'Cumplido' ? 'ok' : x.data.compromisos ? 'warn' : 'mute'}">${x.data.estado || 'Sin estado'}</span></span></button>`)}</div>` : html`<p class="hint">Registra cada visita del experto: motivo, hallazgos y compromisos con plazo.</p>`}`);
  };
  const again = async () => { await paintOa(); onDone(); };
  drawer.addEventListener('click', async (e) => {
    if (e.target.closest('a')) return;
    const oa = e.target.closest('[data-oa]');
    if (oa) { closeDrawer(); organismoAction(oa.dataset.oa, programLabel, onDone); return; }
    const rec = e.target.closest('[data-rec]');
    if (rec) {
      const [reg, id] = rec.dataset.rec.split(':');
      const { records } = await api.get(`/api/sgi/records?register=${reg}`);
      openRecord(base.definitions[reg], records.find((x) => x.id === id), onDone, null, env());
    }
  });
  drawer.addEventListener('change', (e) => { if (e.target.matches('[data-xlsx]')) importExcel(e.target, again); });
  await paintOa();
}

// ───────────── Detalle de un programa ─────────────
let detail = null;
async function paintDetail() {
  detail = await api.get(`/api/programs/${ui.program}`);
  if (!host?.isConnected) return;
  renderDetail(host, detail, { back: scope !== 'karin', onChange: () => paintDetail() });
}

// También la usa la pantalla del DS 44 (pestaña Documentos y charlas).
export function renderDetail(el, d, { back = false, tabs = null, onChange, headless = false } = {}) {
  const shown = (tabs ?? TABS.map(([k]) => k)).filter((k) => k !== 'organismo' || d.module === 'minsal').filter((k) => k !== 'registros' || d.registers.length).filter((k) => k !== 'encuesta' || !d.always);
  if (!shown.includes(ui.tab)) ui.tab = shown[0];
  const tabList = TABS.filter(([k]) => shown.includes(k));
  mount(el, html`
    ${headless ? '' : pageHead(html`<span aria-hidden="true">${d.icon}</span> ${d.label}`, d.short, html`${back ? html`<button class="btn" type="button" data-back>← Todos los protocolos</button>` : ''}<button class="btn" type="button" data-ask>Preguntar al asistente</button>`)}
    <div class="pg-head panel" style="--c:${d.color}">
      ${ring(d.applies === false ? 0 : d.pct, d.color, 96, d.applies === false ? 'no aplica' : 'avance')}
      <div><p style="margin:0 0 6px">${applyPill(d)} <span class="hint">${d.done} de ${d.total} pasos · ${d.charlas_total} charla(s) dictadas</span></p>
        <p class="hint" style="margin:0">${d.norma}</p></div>
      ${d.can_edit && d.documents.some((x) => !x.doc) ? html`<button class="btn primary" type="button" data-activate>Preparar todo el material</button>` : ''}
    </div>
    <div class="tabs" role="tablist">${tabList.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${ui.tab === k}">${l}</button>`)}</div>
    <div id="pg-body"></div>`);
  const body = $('#pg-body', el);
  const views = { resumen: tabResumen, encuesta: tabEncuesta, implementacion: tabImpl, registros: tabRegistros, documentos: tabDocs, charlas: tabCharlas, organismo: tabOrganismo };
  views[ui.tab](body, d, onChange);
  el.onclick = async (e) => {
    const t = e.target.closest('[data-tab]');
    if (t && t.closest('.tabs')) { ui.tab = t.dataset.tab; if (headless) renderDetail(el, d, { back, tabs, onChange, headless }); else nav(d.key, ui.tab); return; }
    if (e.target.closest('[data-back]')) { nav(null); return; }
    if (e.target.closest('[data-ask]')) { location.hash = '#/sgi?t=asistente'; return; }
    const act = e.target.closest('[data-activate]');
    if (act) await busy(act, async () => {
      const r = await api.post(`/api/programs/${d.key}/activate`, {}).catch(showError);
      if (r) { toast(`Listo: ${r.docs} documento(s) y charla(s) creados${r.legal ? ` y ${r.legal} requisito(s) legal(es) cargados` : ''}. Revísalos y apruébalos.`); onChange(); }
    });
  };
}

function tabResumen(el, d) {
  mount(el, html`<div class="grid g2">
    <section class="panel"><h2>Qué es</h2><p>${d.que}</p><h2 style="margin-top:14px">Qué te exige</h2><div class="sgi-preview">${md(d.obligaciones.map((o) => `- ${o}`).join('\n'))}</div></section>
    <section class="panel"><h2>Cómo cumple ISO 45001</h2><p class="hint">Lo que haces en este programa sirve como evidencia ante el auditor:</p>
      <ul class="ds-ms">${d.iso.map(([c, t]) => html`<li><span>${t}</span><span class="pill info">ISO ${c}</span></li>`)}</ul>
      <p class="hint">Los requisitos legales ${d.legal_loaded ? html`<span class="pill ok">ya están</span>` : html`<span class="pill warn">aún no están</span>`} en tu matriz legal del SGI.</p></section>
  </div>`);
}

function tabEncuesta(el, d, onChange) {
  const a = d.answers ?? {};
  const opts = [['si', 'Sí'], ['no', 'No'], ['nose', 'No sé']];
  mount(el, html`<section class="panel" style="max-width:820px">
    <h2>¿Este protocolo aplica a tu empresa?</h2>
    <p class="hint">Responde pensando en todas tus obras. Con un <b>sí</b> el protocolo aplica; si todo es <b>no</b>, queda fuera con la justificación guardada; con <b>no sé</b> queda por confirmar con tu organismo administrador.</p>
    <form id="sv" class="pg-survey">${d.questions.map((q, i) => html`<fieldset><legend>${i + 1}. ${q.text}</legend>
      <div class="seg">${opts.map(([v, l]) => html`<label><input type="radio" name="${q.id}" value="${v}" ${a[q.id] === v ? 'checked' : ''} ${d.can_edit ? '' : 'disabled'}>${l}</label>`)}</div></fieldset>`)}
      <label>Nota o justificación (opcional)<textarea id="sv-note" rows="2" maxlength="1000" ${d.can_edit ? '' : 'disabled'}>${a._nota ?? ''}</textarea></label>
      <p class="form-error" id="sv-err" role="alert"></p>
      ${d.can_edit ? html`<button class="btn primary" type="submit">Guardar respuesta</button>` : ''}
      ${d.survey_at ? html`<p class="hint">Última respuesta: ${fmtDate(d.survey_at)}</p>` : ''}
    </form></section>`);
  $('#sv', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const answers = Object.fromEntries(d.questions.map((q) => [q.id, $(`input[name="${q.id}"]:checked`, el)?.value]));
    try {
      const r = await api.put(`/api/programs/${d.key}/survey`, { answers, nota: $('#sv-note', el).value });
      toast(r.applies === true ? 'Aplica: sigue con la implementación.' : r.applies === false ? 'No aplica: quedó registrada la justificación.' : 'Por confirmar: consúltalo con tu organismo administrador.');
      ui.tab = r.applies === false ? 'encuesta' : 'implementacion';
      onChange();
    } catch (err) { $('#sv-err', el).textContent = err.message; }
  });
}

function tabImpl(el, d, onChange) {
  mount(el, html`<section class="panel"><h2>Pasos para cumplir</h2>
    <ul class="sgi-tasks">${d.steps.map((s) => html`<li class="${s.done ? 'done' : ''}">
      ${s.auto ? html`<span class="sgi-check" aria-label="${s.done ? 'Cumplido' : 'Pendiente'}">${s.done ? '✓' : ''}</span>` : html`<input type="checkbox" class="sgi-manual" data-step="${s.id}" ${s.done ? 'checked' : ''} ${d.can_edit ? '' : 'disabled'} aria-label="${s.text}">`}
      <span class="sgi-task-t">${s.text}<br><span class="hint">${s.auto ? `Automático: ${s.evidence || 'pendiente'}` : s.done ? 'Marcado como hecho' : 'Marca la casilla cuando esté hecho'}</span></span><span></span><span></span></li>`)}</ul>
    <p class="hint">Los pasos automáticos se cumplen solos cuando apruebas el documento, registras la evaluación, subes el informe o dictas la charla.</p></section>`);
  el.onchange = async (e) => {
    const box = e.target.closest('[data-step]');
    if (!box) return;
    try { await api.put(`/api/programs/${d.key}/tasks/${box.dataset.step}`, { done: box.checked }); onChange(); } catch (err) { showError(err); box.checked = !box.checked; }
  };
}

async function tabRegistros(el, d, onChange) {
  const defs = base.definitions;
  const regs = d.registers.filter((r) => defs[r]);
  mount(el, html`${regs.map((r) => html`<section class="panel" style="margin-bottom:12px" id="reg-${r}"><p class="empty">Cargando…</p></section>`)}`);
  for (const r of regs) {
    const def = defs[r];
    const box = $(`#reg-${r}`, el);
    let records;
    try { ({ records } = await api.get(`/api/sgi/records?register=${r}`)); } catch (err) { mount(box, html`<p class="hint">${err.message}</p>`); continue; }
    const shown = records;
    const writable = def.confidential ? can('karin.cases') : base.can_edit;
    const fieldOf = (k) => def.fields.find((f) => f.k === k);
    const cell = (rec, k) => {
      if (def.computed && k === def.computed.k) return rec.computed ? html`<span class="pill ${TONE[rec.computed.tone]}">${rec.computed.unit ? rec.computed.label : `${rec.computed.value} · ${rec.computed.label}`}</span>` : '—';
      const f = fieldOf(k); const v = rec.data[k];
      if (!f || v === undefined || v === '') return '—';
      if (f.type === 'user') return rec.user_names[k] ?? '';
      if (f.type === 'date') return fmtDate(v);
      if (f.type === 'file') return html`<a href="/api/files/${v}" target="_blank" rel="noopener">📎</a>`;
      return String(v).length > 90 ? `${String(v).slice(0, 90)}…` : String(v);
    };
    mount(box, html`<div class="top" style="margin:0 0 8px"><div><h2 style="margin:0">${def.label}${def.confidential ? html` <span class="pill crit">confidencial</span>` : ''}</h2><div class="hint">${def.que}</div></div>
      <div class="actions">${writable ? html`<button class="btn small primary" type="button" data-new="${r}">Nuevo</button>${def.has_examples ? html`<button class="btn small" type="button" data-ex="${r}">Ejemplo</button>` : ''}` : ''}${excelButtons(def, writable)}</div></div>
      ${shown.length ? html`<div class="tw"><table class="sgi-table"><thead><tr><th>N°</th>${def.columns.map((k) => html`<th>${def.computed?.k === k ? def.computed.label : fieldOf(k)?.label}</th>`)}<th>Revisión</th></tr></thead><tbody>
        ${shown.map((rec) => html`<tr tabindex="0" data-rec="${r}:${rec.id}"><td class="mono">${rec.number}</td>${def.columns.map((k) => html`<td>${cell(rec, k)}</td>`)}<td>${rec.warnings.length ? html`<span class="pill warn" title="${rec.warnings.join(' ')}">⚠ ${rec.warnings.length}</span><div class="hint sgi-w1">${rec.warnings[0]}</div>` : html`<span class="pill ok">OK</span>`}</td></tr>`)}
      </tbody></table></div>` : html`<p class="hint">Sin registros todavía. ${def.tip}</p>`}`);
    box.onclick = async (e) => {
      if (e.target.closest('a')) return;
      const n = e.target.closest('[data-new]');
      if (n) { openRecord(def, null, onChange, null, env()); return; }
      const ex = e.target.closest('[data-ex]');
      if (ex) { await busy(ex, async () => { const x = await api.post('/api/sgi/records/examples', { register: r }).catch(showError); if (x) { toast('Ejemplo cargado: adáptalo a tu realidad.'); onChange(); } }); return; }
      const row = e.target.closest('[data-rec]');
      if (row) openRecord(def, shown.find((x) => x.id === row.dataset.rec.split(':')[1]), onChange, null, env());
    };
    box.onchange = (e) => { if (e.target.matches('[data-xlsx]')) importExcel(e.target, onChange); };
  }
}

const DOC_STATUS = { borrador: ['Borrador', 'mute'], en_revision: ['En revisión', 'info'], aprobado: ['Aprobado', 'ok'], obsoleto: ['Obsoleto', 'crit'] };
function docRow(x, extra = '') {
  return html`<div class="item pg-doc"><span><span class="t"><span class="mono">${x.code}</span> ${x.title}</span><br><span class="m">${x.why ?? ''}</span></span>
    <span class="r">${x.doc ? html`<span class="pill ${DOC_STATUS[x.doc.status][1]}">${DOC_STATUS[x.doc.status][0]}${x.doc.version ? ` v${x.doc.version}` : ''}</span>
      <span class="actions"><button class="btn small" type="button" data-doc="${x.doc.id}">Abrir y editar</button><a class="btn small" href="/api/sgi/documents/${x.doc.id}/download?format=docx" title="Descarga en Word, edítalo y vuelve a cargarlo desde Abrir">⬇ Word</a><a class="btn small" href="/api/sgi/documents/${x.doc.id}/download" target="_blank" rel="noopener">PDF</a></span>`
      : base.can_edit ? html`<button class="btn small primary" type="button" data-create="${x.template}">Crear desde plantilla</button>` : html`<span class="pill mute">sin crear</span>`}${extra}</span></div>`;
}

function tabDocs(el, d, onChange) {
  mount(el, html`<section class="panel"><h2>Documentos editables</h2>
    <p class="hint">Cada documento se crea con el nombre de tu empresa. Edítalo aquí o descárgalo en Word, modifícalo y vuelve a cargarlo (botón <b>Cargar Word editado</b> al abrirlo). Al aprobarlo queda con versión y control de lectura.</p>
    <div class="list">${d.documents.map((x) => docRow(x))}</div></section>`);
  docClicks(el, onChange);
}

function docClicks(el, onChange) {
  el.addEventListener('click', async (e) => {
    const o = e.target.closest('[data-doc]');
    if (o) { openDoc(o.dataset.doc, onChange, env()); return; }
    const c = e.target.closest('[data-create]');
    if (c) await busy(c, async () => {
      const r = await api.post('/api/sgi/documents', { template: c.dataset.create }).catch(showError);
      if (r) { onChange(); openDoc(r.id, onChange, env()); }
    });
  });
}

function tabCharlas(el, d, onChange) {
  mount(el, html`<section class="panel"><h2>Kits de charlas</h2>
    <p class="hint">Cada kit trae el material para una charla de 5 a 10 minutos. Con <b>Dictar esta charla</b> se abre el registro con el tema listo: tomas las firmas y queda contabilizada automáticamente en este programa y en Charlas y AST.</p>
    <div class="pg-talks">${d.talks.map((t) => html`<article class="pg-talk" style="--c:${d.color}">
      <h3>${t.title.replace(/^Charla:\s*/i, '')}</h3>
      <p class="hint"><span class="mono">${t.code}</span> · ${t.n ? `dictada ${t.n} vez(es), ${t.people ?? 0} asistente(s), última ${fmtDate(t.last)}` : 'aún no dictada'}</p>
      <div class="actions">
        ${can('charlas.write') ? html`<button class="btn small primary" type="button" data-talk="${t.template}">Dictar esta charla</button>` : ''}
        ${t.doc ? html`<button class="btn small" type="button" data-doc="${t.doc.id}">Ver material</button><a class="btn small" href="/api/sgi/documents/${t.doc.id}/download?format=docx">⬇ Word</a>` : base.can_edit ? html`<button class="btn small" type="button" data-create="${t.template}">Crear material editable</button>` : ''}
      </div></article>`)}</div></section>`);
  docClicks(el, onChange);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-talk]');
    if (!b) return;
    const t = d.talks.find((x) => x.template === b.dataset.talk);
    openCharla(onChange, { topic: t.title.replace(/^Charla:\s*/i, '').slice(0, 200), notes: `Material de apoyo ${t.code} · ${d.label}`, program: d.key, material: t.template, program_label: d.label, duration: 10 });
  });
}

function tabOrganismo(el, d, onChange) {
  mount(el, html`<section class="panel"><h2>Trabajo con el organismo administrador</h2>
    <p class="hint">Solicita la evaluación cuantitativa, registra la visita del experto y sube el informe técnico de ${d.label}: el paso "Informe técnico cargado" se cumple solo.</p>
    <div class="actions"><button class="btn primary" type="button" data-oa="informe">Subir informe de ${d.label}</button><button class="btn" type="button" data-oa="visita">Registrar visita</button><button class="btn" type="button" data-oa="ver">Ver informes y visitas</button></div>
    <p class="hint">Informes cargados: ${d.register_counts.oa_informes} · visitas: ${d.register_counts.oa_visitas}</p></section>`);
  el.onclick = (e) => {
    const oa = e.target.closest('[data-oa]');
    if (!oa) return;
    if (oa.dataset.oa === 'ver') openOrganismo(onChange, d.label);
    else organismoAction(oa.dataset.oa, d.label, onChange);
  };
}

export const setProgramTab = (t) => { ui.tab = t; };
export async function loadBase() { base = await api.get('/api/programs'); return base; }
void $$;
