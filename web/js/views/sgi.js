import { $, $$, html, mount, raw, esc, fmtDate, fmtDateTime } from '../util.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead, siteOptions, userOptions } from './shared.js';
import { qrSvg } from '../qr.js';

// ───────────── Estado de la pantalla ─────────────
const ui = { tab: 'ruta', reg: 'contexto', open: null, pending: null, docFilter: '' };
const TABS = [
  ['ruta', 'Ruta de implementación'], ['registros', 'Registros'], ['documentos', 'Documentos'],
  ['participacion', 'Participación'], ['asistente', 'Asistente IA'], ['ajustes', 'Ajustes'],
];
const TONE = { ok: 'ok', warn: 'warn', crit: 'crit', info: 'info' };
const DOC_STATUS = { borrador: ['Borrador', 'mute'], en_revision: ['En revisión', 'info'], aprobado: ['Aprobado', 'ok'], obsoleto: ['Obsoleto', 'crit'] };
const PART_TONE = { Recibida: 'warn', 'En análisis': 'info', Respondida: 'ok', Implementada: 'ok', Descartada: 'mute' };
const ACTIONABLE = new Set(['nc', 'riesgos', 'legal', 'participacion', 'aspectos', 'proveedores', 'emergencias']);
const QUICK = ['¿Qué hago ahora?', '¿Qué me exige la DT por el DS 44 y cómo lo regularizo?', 'Propón metas con mis datos', 'Revisa mis registros', '¿Cómo hago participar a la operación?', 'Ordena mis documentos', '¿Qué falta para certificar?'];
const PROVIDERS = { google_drive: 'Google Drive', sharepoint: 'SharePoint', onedrive: 'OneDrive', otro: 'Otro' };

let data = null;
let host = null;

const normChips = (list) => (list ?? []).map((n) => html`<span class="pill info">ISO ${n}</span> `);
const clauseChips = (list) => (list ?? []).map((c) => html`<span class="pill mute">${c}</span> `);
const pct = (n) => html`<div class="bar" role="progressbar" aria-valuenow="${n}" aria-valuemin="0" aria-valuemax="100"><i style="width:${n}%"></i></div>`;

// Texto con **negritas**, _cursivas_ y viñetas → HTML seguro.
export function md(text) {
  const out = [];
  let list = false;
  const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|\s)_([^_]+)_(?=\s|$|[.,;:])/g, '$1<i>$2</i>');
  for (const line of String(text ?? '').split('\n')) {
    const b = /^\s*[-•*] (.*)$/.exec(line);
    if (b) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(b[1])}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    if (!line.trim()) continue;
    if (line.startsWith('## ')) out.push(`<h4>${inline(line.slice(3))}</h4>`);
    else if (line.startsWith('# ')) out.push(`<h3>${inline(line.slice(2))}</h3>`);
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return raw(out.join(''));
}

function readHash() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (q.get('t') && TABS.some(([k]) => k === q.get('t'))) ui.tab = q.get('t');
  if (q.get('r')) ui.reg = q.get('r');
}
function setTab(tab, extra = {}) {
  Object.assign(ui, { tab }, extra);
  try { history.replaceState(null, '', `#/sgi?t=${tab}${tab === 'registros' ? `&r=${ui.reg}` : ''}`); } catch { /* sin historial */ }
  paint();
}

// Navega a lo que indica una tarea o una propuesta: reg:x, doc:plantilla, tab:x, route:x, ajustes.
async function go(link) {
  if (!link) return;
  closeDrawer();
  const [kind, target] = link.split(':');
  if (kind === 'reg') setTab('registros', { reg: target });
  else if (kind === 'tab') setTab(target);
  else if (kind === 'ajustes') setTab('ajustes');
  else if (kind === 'route') location.hash = `#/${target}`;
  else if (kind === 'doc') {
    setTab('documentos');
    const docs = (await api.get('/api/sgi/documents')).documents;
    const doc = docs.find((d) => d.template === target);
    if (doc) openDoc(doc.id);
    else if (can('sgi.write')) {
      const tpl = data.templates.find((x) => x.key === target);
      if (tpl && await ask(`Aún no existe "${tpl.code} ${tpl.title}".`, { title: '¿Crearlo desde la plantilla?', confirmLabel: 'Crear' })) {
        const r = await api.post('/api/sgi/documents', { template: target }).catch(showError);
        if (r) { await reload(); openDoc(r.id); }
      }
    }
  }
}

export function askAssistant(message) {
  ui.pending = message;
  setTab('asistente');
}

async function reload() {
  data = await api.get('/api/sgi');
  paint();
}

export async function render(el) {
  host = el;
  readHash();
  data = await api.get('/api/sgi');
  if (!data.full) ui.tab = ['participacion', 'documentos'].includes(ui.tab) ? ui.tab : 'participacion';
  paint();
}

function paint() {
  if (!host?.isConnected) return;
  const full = data.full;
  const tabs = full ? TABS.filter(([k]) => k !== 'ajustes' || can('sgi.write')) : [['participacion', 'Participar'], ['documentos', 'Documentos vigentes']];
  if (!tabs.some(([k]) => k === ui.tab)) ui.tab = tabs[0][0];
  mount(host, html`
    ${pageHead('Sistema de gestión integrado', full ? 'ISO 9001 · ISO 14001 · ISO 45001 — implementación guiada hacia la certificación' : 'Participa en el sistema de gestión de tu empresa', full ? html`
      <a class="btn" href="/api/sgi/master">Listado maestro (Excel)</a>
      <a class="btn" href="/api/sgi/export" title="Todos los documentos y registros ordenados por capítulo de la norma, listos para subir a Google Drive o SharePoint">Descargar carpetas del SGI</a>
      <button class="btn primary" type="button" id="sgi-ask">Hablar con el asistente</button>` : '')}
    <div class="tabs" role="tablist">${tabs.map(([k, label]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${ui.tab === k}">${label}${k === 'participacion' && full && data.counts.participacion.warnings ? html` <span class="pill warn">${data.counts.participacion.warnings}</span>` : ''}</button>`)}</div>
    <div id="sgi-body"></div>`);
  $('#sgi-ask', host)?.addEventListener('click', () => setTab('asistente'));
  $('.tabs', host).onclick = (e) => { const t = e.target.closest('[data-tab]'); if (t) setTab(t.dataset.tab); };
  const body = $('#sgi-body', host);
  const views = { ruta: paintRoadmap, registros: paintRegisters, documentos: paintDocuments, participacion: paintParticipation, asistente: paintAssistant, ajustes: paintSettings };
  Promise.resolve(views[ui.tab](body)).catch(showError);
}

// ───────────── Ruta de implementación ─────────────
function paintRoadmap(el) {
  const st = data.status;
  const next = st.steps.find((s) => s.id === st.next?.step);
  const write = can('sgi.write');
  mount(el, html`
    <div class="grid g2" style="margin-bottom:16px">
      <section class="panel"><h2>Avance hacia la certificación <b>${st.overall}%</b></h2>
        <div class="sgi-ring-row">
          <div class="sgi-ring" style="--p:${st.overall}"><span>${st.overall}%</span><small>general</small></div>
          <div class="prog" style="flex:1">${Object.entries(st.byNorm).map(([n, b]) => html`<div><div class="row"><span>${b.label}</span><b>${b.pct}%</b></div>${pct(b.pct)}<div class="hint">${b.done} de ${b.total} requisitos cumplidos</div></div>`)}</div>
        </div>
        <p class="hint" style="margin:12px 0 0">El avance se calcula solo con lo que registras en Prevenzo (registros, documentos, charlas, inspecciones, IPER, permisos) y con las tareas que marcas como hechas.</p>
      </section>
      <section class="panel sgi-next"><h2>Siguiente paso</h2>
        ${next ? html`<p class="sgi-next-t">${next.title}</p>
          ${st.next.task ? html`<p><b>Ahora:</b> ${st.next.task.text}${st.next.task.evidence ? html` <span class="hint">(${st.next.task.evidence})</span>` : ''}</p>` : ''}
          <p class="hint">${next.como}</p>
          <div class="actions">${st.next.task?.link ? html`<button class="btn primary small" type="button" data-go="${st.next.task.link}">Ir a hacerlo</button>` : ''}
            <button class="btn small" type="button" data-ask="Explícame el paso &quot;${next.title}&quot; con ejemplos para mi empresa y dime qué hago primero.">Que el asistente me guíe</button>
            <button class="btn small" type="button" data-open-step="${next.id}">Ver el paso</button></div>` : html`<p>¡Completaste la ruta! Revisa el paso de certificación.</p>`}
      </section>
    </div>
    <div class="sgi-steps">${st.steps.map((s, i) => html`
      <section class="panel sgi-step ${ui.open === s.id ? 'open' : ''}" id="step-${s.id}">
        <button class="sgi-step-h" type="button" data-step="${s.id}" aria-expanded="${ui.open === s.id}">
          <span class="sgi-num ${s.pct === 100 ? 'done' : ''}">${s.pct === 100 ? '✓' : i + 1}</span>
          <span class="sgi-step-t"><b>${s.title}</b><span class="hint">${s.clauses.length ? html`Cláusulas ${s.clauses.join(' · ')} · ` : ''}${s.norms.map((n) => `ISO ${n}`).join(' · ')}</span></span>
          <span class="sgi-step-p"><span class="mono">${s.done}/${s.total}</span>${pct(s.pct)}</span>
        </button>
        ${ui.open === s.id ? html`<div class="sgi-step-b">
          <div class="sgi-explain">
            <div><h4>Qué pide la norma</h4><p>${s.que}</p></div>
            <div><h4>Cómo hacerlo en Prevenzo</h4><p>${s.como}</p></div>
            <div><h4>Qué revisará el auditor</h4><p>${s.auditor}</p></div>
          </div>
          <ul class="sgi-tasks">${s.tasks.map((t) => html`<li class="${t.done ? 'done' : ''}">
            ${t.auto ? html`<span class="sgi-check" aria-label="${t.done ? 'Cumplido' : 'Pendiente'}">${t.done ? '✓' : ''}</span>`
              : html`<input type="checkbox" class="sgi-manual" data-task="${t.id}" ${t.done ? 'checked' : ''} ${write ? '' : 'disabled'} aria-label="${t.text}">`}
            <span class="sgi-task-t">${t.text}<br><span class="hint">${t.auto ? (t.evidence ? `Automático: ${t.evidence}` : 'Automático') : (t.done ? 'Marcado como hecho' : 'Marca la casilla cuando esté hecho')}</span></span>
            <span class="sgi-task-n">${normChips(t.norms.length === 3 ? [] : t.norms)}</span>
            ${t.link ? html`<button class="btn small" type="button" data-go="${t.link}">${t.done ? 'Ver' : 'Ir'}</button>` : ''}
          </li>`)}</ul>
          <div class="actions"><button class="btn small" type="button" data-ask="Estoy en el paso &quot;${s.title}&quot;. Revisa lo que llevo, corrígeme y dime qué falta.">Pedir revisión al asistente</button></div>
        </div>` : ''}
      </section>`)}</div>`);
  el.onclick = async (e) => {
    const step = e.target.closest('[data-step]');
    if (step) { ui.open = ui.open === step.dataset.step ? null : step.dataset.step; paintRoadmap(el); return; }
    const openStep = e.target.closest('[data-open-step]');
    if (openStep) { ui.open = openStep.dataset.openStep; paintRoadmap(el); $(`#step-${ui.open}`, el)?.scrollIntoView({ behavior: 'smooth' }); return; }
    const g = e.target.closest('[data-go]');
    if (g) { go(g.dataset.go); return; }
    const a = e.target.closest('[data-ask]');
    if (a) askAssistant(a.dataset.ask);
  };
  el.onchange = async (e) => {
    const box = e.target.closest('.sgi-manual');
    if (!box) return;
    try {
      await api.put(`/api/sgi/tasks/${box.dataset.task}`, { done: box.checked });
      data = await api.get('/api/sgi');
      paintRoadmap(el);
    } catch (err) { showError(err); box.checked = !box.checked; }
  };
}

// ───────────── Registros ─────────────
async function paintRegisters(el) {
  const defs = data.definitions;
  if (!defs[ui.reg] || defs[ui.reg].program) ui.reg = 'contexto';
  const def = defs[ui.reg];
  const groups = {};
  // Los registros de Ley Karin y protocolos MINSAL viven en sus propias pantallas.
  for (const d of Object.values(defs).filter((x) => !x.program)) (groups[data.chapters[Number(d.clause.split('.')[0])]] ??= []).push(d);
  mount(el, html`<div class="sgi-regs">
    <nav class="panel sgi-reglist" aria-label="Registros">${Object.entries(groups).sort().map(([chapter, list]) => html`
      <h4>${chapter}</h4>${list.map((d) => html`<button type="button" data-reg="${d.key}" class="${d.key === ui.reg ? 'on' : ''}">
        <span>${d.label}</span><span>${data.counts[d.key].warnings ? html`<span class="pill warn" title="Con observaciones">${data.counts[d.key].warnings}</span> ` : ''}<span class="mono">${data.counts[d.key].total}</span></span></button>`)}`)}
    </nav>
    <div id="reg-body" style="min-width:0"><p class="empty">Cargando…</p></div>
  </div>`);
  $('.sgi-reglist', el).onclick = (e) => { const b = e.target.closest('[data-reg]'); if (b) setTab('registros', { reg: b.dataset.reg }); };
  const { records } = await api.get(`/api/sgi/records?register=${ui.reg}`);
  const body = $('#reg-body', el);
  if (!body) return;
  const write = can('sgi.write');
  const fieldOf = (k) => def.fields.find((f) => f.k === k);
  const cellValue = (r, k) => {
    if (def.computed && k === def.computed.k) return r.computed ? html`<span class="pill ${TONE[r.computed.tone]}">${r.computed.unit ? r.computed.label : `${r.computed.value} · ${r.computed.label}`}</span>` : html`<span class="hint">—</span>`;
    const f = fieldOf(k);
    const v = r.data[k];
    if (!f || v === undefined || v === '') return html`<span class="hint">—</span>`;
    if (f.type === 'user') return r.user_names[k] ?? '';
    if (f.type === 'date') return fmtDate(v);
    if (f.type === 'norms') return normChips(v);
    const s = String(v);
    return s.length > 110 ? `${s.slice(0, 110)}…` : s;
  };
  mount(body, html`
    <section class="panel sgi-reghead">
      <div class="top" style="margin:0 0 10px"><div><h2 style="margin:0">${def.label}</h2><div class="hint">Cláusula ${def.clause} · ${def.norms.map((n) => `ISO ${n}`).join(' · ')}</div></div>
        <div class="actions">
          ${write ? html`<button class="btn primary small" type="button" id="r-new">Nuevo</button>` : ''}
          ${write && def.has_examples ? html`<button class="btn small" type="button" id="r-ex">Cargar ejemplos</button>` : ''}
          ${excelButtons(def, write)}
          <button class="btn small" type="button" id="r-ask">Revisar con el asistente</button>
        </div></div>
      <div class="sgi-explain sm">
        <div><h4>Qué es</h4><p>${def.que}</p></div>
        <div><h4>Para qué sirve</h4><p>${def.para}</p></div>
        <div><h4>Consejo</h4><p>${def.tip}</p></div>
      </div>
    </section>
    ${records.length ? html`<div class="tw" style="margin-top:12px"><table class="sgi-table"><thead><tr><th>N°</th>${def.columns.map((k) => html`<th>${def.computed?.k === k ? def.computed.label : fieldOf(k)?.label}</th>`)}<th>Revisión</th></tr></thead><tbody>
      ${records.map((r) => html`<tr tabindex="0" data-rec="${r.id}"><td class="mono">${r.number}${r.source === 'ejemplo' ? html`<br><span class="pill mute" title="Ejemplo: adáptalo a tu empresa">ejemplo</span>` : r.source === 'asistente' ? html`<br><span class="pill info">asistente</span>` : r.source === 'publico' ? html`<br><span class="pill info">enlace</span>` : ''}</td>
        ${def.columns.map((k) => html`<td class="${fieldOf(k)?.type === 'textarea' ? 'sgi-wide' : ''}">${cellValue(r, k)}</td>`)}
        <td>${r.warnings.length ? html`<span class="pill warn" title="${r.warnings.join(' ')}">⚠ ${r.warnings.length}</span><div class="hint sgi-w1">${r.warnings[0]}</div>` : html`<span class="pill ok">OK</span>`}${r.actions.length ? html`<br><span class="pill info">${r.actions.length} acción(es)</span>` : ''}</td></tr>`)}
    </tbody></table></div>` : html`<div class="panel empty" style="margin-top:12px"><p>Aún no hay registros.</p>${write && def.has_examples ? html`<p>Parte rápido con <b>Cargar ejemplos</b> y luego adapta cada uno a tu empresa.</p>` : ''}</div>`}`);
  const reloadRegs = async () => { data = await api.get('/api/sgi'); paintRegisters(el); };
  $('#r-new', body)?.addEventListener('click', () => openRecord(def, null, reloadRegs));
  $('#r-ex', body)?.addEventListener('click', (e) => busy(e.target, async () => {
    const r = await api.post('/api/sgi/records/examples', { register: def.key }).catch(showError);
    if (r) { toast(`${r.added} ejemplo(s) cargados. Ábrelos y adáptalos a tu realidad.`); reloadRegs(); }
  }));
  $('#r-ask', body).addEventListener('click', () => askAssistant(`Revisa mi registro de ${def.label}: dime qué está mal o incompleto, cómo corregirlo y qué agregarías.`));
  body.onclick = (e) => { const row = e.target.closest('[data-rec]'); if (row) openRecord(def, records.find((r) => r.id === row.dataset.rec), reloadRegs); };
  body.onchange = (e) => { if (e.target.matches('[data-xlsx]')) importExcel(e.target, reloadRegs); };
  body.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-rec]')) e.target.click(); };
}

export function fieldInput(f, value, env = data) {
  const id = `f-${f.k}`;
  const v = value ?? '';
  const help = f.help ? html`<span class="hint">${f.help}</span>` : '';
  const label = html`${f.label}${f.required ? ' *' : ''}`;
  if (f.type === 'textarea') return html`<label for="${id}">${label}<textarea id="${id}" data-k="${f.k}" rows="${f.rows ?? 3}" placeholder="${f.placeholder ?? ''}">${v}</textarea>${help}</label>`;
  if (f.type === 'select') return html`<label for="${id}">${label}<select id="${id}" data-k="${f.k}"><option value="">—</option>${f.options.map((o) => html`<option ${o === v ? 'selected' : ''}>${o}</option>`)}</select>${help}</label>`;
  if (f.type === 'user') return html`<label for="${id}">${label}<select id="${id}" data-k="${f.k}"><option value="">—</option>${userOptions(v)}</select></label>`;
  if (f.type === 'norms') return html`<fieldset class="sgi-norms" data-k="${f.k}" data-type="norms"><legend>${f.label}</legend>${Object.keys(env.norms).map((n) => html`<label class="chk"><input type="checkbox" value="${n}" ${(v || []).includes(n) ? 'checked' : ''}> ISO ${n}</label>`)}</fieldset>`;
  if (f.type === 'file') return html`<div class="sgi-file" data-file="${f.k}"><span class="lbl">${label}</span>
    <input type="hidden" data-k="${f.k}" value="${v}">
    <span class="sgi-file-now">${v ? html`<a href="/api/files/${v}" target="_blank" rel="noopener">📎 Ver archivo adjunto</a>` : html`<span class="hint">Sin archivo</span>`}</span>
    <label class="btn small">${v ? 'Reemplazar' : 'Adjuntar'} (PDF, Word, Excel o foto)<input type="file" data-upload="${f.k}" accept=".pdf,.docx,.xlsx,image/*" hidden></label>${help}</div>`;
  return html`<label for="${id}">${label}<input id="${id}" data-k="${f.k}" type="${f.type === 'number' ? 'text' : f.type === 'date' ? 'date' : 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${v}">${help}</label>`;
}

function readForm(root) {
  const out = {};
  for (const el of $$('[data-k]', root)) {
    if (el.dataset.type === 'norms') out[el.dataset.k] = $$('input:checked', el).map((c) => c.value);
    else out[el.dataset.k] = el.value;
  }
  return out;
}

// Cálculo en vivo (mismo criterio que el servidor).
function liveComputed(spec, d) {
  if (!spec) return null;
  const n = (v) => (v === undefined || v === '' ? null : Number(String(v).replace(',', '.')));
  if (spec.type === 'product') {
    const a = n(d[spec.of[0]]); const b = n(d[spec.of[1]]);
    if (a === null || b === null) return null;
    const v = a * b; const band = spec.bands.find(([max]) => v <= max) ?? spec.bands.at(-1);
    return { text: `${v} · ${band[1]}`, tone: band[2] };
  }
  if (spec.type === 'threshold') {
    const v = n(d[spec.of]); if (v === null) return null;
    const band = spec.bands.find(([min]) => v >= min) ?? spec.bands.at(-1);
    return { text: band[1], tone: band[2] };
  }
  if (spec.type === 'progress') {
    const base = n(d.linea_base); const goal = n(d.meta); const now = n(d.valor_actual);
    if (goal === null || now === null) return null;
    const down = d.sentido === 'Disminuir';
    let p;
    if (d.sentido === 'Mantener') p = (down ? now <= goal : now >= goal) ? 100 : Math.round((100 * now) / (goal || 1));
    else if (base !== null && base !== goal) p = Math.round((100 * (now - base)) / (goal - base));
    else p = down ? (now <= goal ? 100 : Math.round((100 * goal) / (now || 1))) : Math.round((100 * now) / (goal || 1));
    p = Math.max(0, Math.min(100, p));
    return { text: `${p}% de avance`, tone: p >= 100 ? 'ok' : p >= 60 ? 'info' : 'warn' };
  }
  return null;
}

export function openRecord(def, rec, onDone, preset = null, env = data) {
  const write = def.perm ? can(def.perm) : can('sgi.write');
  const d = rec?.data ?? preset ?? {};
  const drawer = openDrawer(html`${closeButton}<h3>${rec ? `${def.label} #${rec.number}` : `Nuevo: ${def.label}`}</h3>
    ${rec?.warnings.length ? html`<div class="sgi-warn"><b>Corrector:</b><ul>${rec.warnings.map((w) => html`<li>${w}</li>`)}</ul></div>` : ''}
    ${def.key === 'revision' && write ? html`<button class="btn small" type="button" id="r-inputs" style="margin-top:8px">Generar entradas con los datos del sistema</button>` : ''}
    <form class="form sgi-form" id="r-form">
      ${def.computed ? html`<div class="sgi-computed" id="r-comp"></div>` : ''}
      ${def.fields.map((f) => fieldInput(f, d[f.k], env))}
      <p class="form-error" id="r-err" role="alert"></p>
      ${write ? html`<div class="actions"><button class="btn primary" type="submit">Guardar</button>
        ${rec && ACTIONABLE.has(def.key) && can('findings.create') ? html`<button class="btn" type="button" id="r-action">Crear acción en Hallazgos</button>` : ''}
        ${rec ? html`<button class="btn danger" type="button" id="r-del">Eliminar</button>` : ''}</div>` : ''}
    </form>
    ${rec ? html`<p class="hint">Creado ${fmtDateTime(rec.created_at)}${rec.created_by_name ? ` por ${rec.created_by_name}` : ''}${rec.updated_by_name ? ` · última edición ${fmtDateTime(rec.updated_at)} por ${rec.updated_by_name}` : ''}</p>
      ${rec.actions.length ? html`<p class="hint">Acciones en Hallazgos: ${rec.actions.map((a) => html`<a href="#/hallazgos?f=${a.id}">H-${String(a.number).padStart(4, '0')}</a> (${a.status}) `)}</p>` : ''}` : ''}`);
  drawer.classList.add('wide');
  if (!write) $$('input,select,textarea', drawer).forEach((x) => { x.disabled = true; });
  const form = $('#r-form', drawer);
  const comp = $('#r-comp', drawer);
  const refresh = () => {
    if (!comp) return;
    const c = liveComputed(def.computed, readForm(form));
    mount(comp, c ? html`<span>${def.computed.label}:</span> <span class="pill ${TONE[c.tone]}">${c.text}</span>` : html`<span class="hint">${def.computed.label}: completa los campos para calcularlo.</span>`);
  };
  refresh();
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  // Adjuntos: se suben al elegirlos y el registro guarda la referencia.
  form.addEventListener('change', async (e) => {
    const inp = e.target.closest('[data-upload]');
    if (!inp?.files[0]) return;
    const file = inp.files[0];
    const box = inp.closest('.sgi-file');
    if (file.size > 8 * 1024 * 1024) { showError(new Error('El archivo supera 8 MB.')); return; }
    mount($('.sgi-file-now', box), html`<span class="hint">Subiendo ${file.name}…</span>`);
    try {
      const r = await api.post('/api/sgi/files', { file: await dataUrlOf(file), filename: file.name });
      $('[data-k]', box).value = r.id;
      mount($('.sgi-file-now', box), html`<span class="pill ok">📎 ${file.name}</span>`);
    } catch (err) { mount($('.sgi-file-now', box), html`<span class="form-error">${err.message}</span>`); }
  });
  $('#r-inputs', drawer)?.addEventListener('click', (e) => busy(e.target, async () => {
    const r = await api.post('/api/sgi/review-inputs', {}).catch(showError);
    if (r) { $('#f-entradas', drawer).value = r.text; if (!$('#f-fecha', drawer).value) $('#f-fecha', drawer).value = new Date().toISOString().slice(0, 10); toast('Entradas generadas: revísalas y registra las decisiones.'); }
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button[type="submit"]', form);
    await busy(btn, async () => {
      try {
        const payload = readForm(form);
        if (rec) await api.put(`/api/sgi/records/${rec.id}`, { data: payload });
        else await api.post('/api/sgi/records', { register: def.key, data: payload });
        toast('Guardado.');
        closeDrawer();
        onDone();
      } catch (err) { $('#r-err', drawer).textContent = err.message; }
    });
  });
  $('#r-del', drawer)?.addEventListener('click', async () => {
    if (!(await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar este registro?', confirmLabel: 'Eliminar', danger: true }))) return;
    await api.del(`/api/sgi/records/${rec.id}`).then(() => { closeDrawer(); onDone(); }).catch(showError);
  });
  $('#r-action', drawer)?.addEventListener('click', () => openAction(rec, def, onDone));
}

function openAction(rec, def, onDone) {
  const text = rec.data.accion || rec.data.descripcion || rec.title;
  const drawer = openDrawer(html`${closeButton}<h3>Crear acción en Hallazgos</h3>
    <p class="hint">La acción queda en Hallazgos con responsable, plazo, avisos y foto de cierre, vinculada a ${def.label} #${rec.number}.</p>
    <form class="form" id="a-form">
      <label>Obra<select id="a-site" required>${siteOptions(state.siteFilter)}</select></label>
      <label>Acción<textarea id="a-desc" required>${text}</textarea></label>
      <label>Criticidad<select id="a-sev"><option value="leve">Leve</option><option value="grave" selected>Grave</option><option value="critico">Crítico</option></select></label>
      <label>Responsable<select id="a-user"><option value="">—</option>${userOptions(rec.data.responsable ?? '')}</select></label>
      <p class="form-error" id="a-err" role="alert"></p>
      <button class="btn primary" type="submit">Crear acción</button>
    </form>`);
  $('#a-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api.post(`/api/sgi/records/${rec.id}/action`, { site_id: $('#a-site', drawer).value, description: $('#a-desc', drawer).value, severity: $('#a-sev', drawer).value, assignee_id: $('#a-user', drawer).value || null });
      toast(`Acción ${r.code} creada en Hallazgos.`);
      closeDrawer();
      onDone();
    } catch (err) { $('#a-err', drawer).textContent = err.message; }
  });
}

// ───────────── Documentos ─────────────
async function paintDocuments(el) {
  const { documents } = await api.get('/api/sgi/documents');
  const write = can('sgi.write');
  const full = data.full;
  const q = ui.docFilter.toLowerCase();
  const shown = documents.filter((d) => !q || `${d.code} ${d.title}`.toLowerCase().includes(q));
  const folders = {};
  for (const d of shown) (folders[d.folder] ??= []).push(d);
  const repo = data.settings.repo_url;
  const pending = documents.filter((d) => d.status === 'en_revision');
  mount(el, html`
    ${full ? html`<section class="panel sgi-repo">
      <div><b>Repositorio documental</b><br><span class="hint">Prevenzo ordena cada documento con su código y lo guarda en la carpeta del capítulo de la norma, con versiones, aprobación y registro de lectura.
        ${repo ? html`Copia en la nube: <a href="${repo}" target="_blank" rel="noopener">${PROVIDERS[data.settings.repo_provider] ?? 'Carpeta'} ↗</a>.` : html`Conecta tu carpeta de Google Drive o SharePoint en <button class="linkbtn" type="button" data-go="ajustes">Ajustes</button>.`}</span></div>
      ${write ? html`<div class="actions">
        <label class="btn primary small sgi-upload">Subir documentos<input type="file" id="d-up" accept=".pdf,.docx,.xlsx,application/pdf" multiple hidden></label>
        <button class="btn small" type="button" id="d-tpl">Desde plantilla</button>
        <button class="btn small" type="button" id="d-new">Nuevo en blanco</button></div>` : ''}
    </section>` : html`<p class="hint">Estos son los documentos vigentes del sistema. Ábrelos y confirma que los leíste.</p>`}
    ${pending.length && can('sgi.approve') ? html`<div class="banner" role="status"><span>${pending.length} documento(s) esperan tu aprobación: ${pending.map((d) => d.code).join(', ')}.</span></div>` : ''}
    <div id="d-progress"></div>
    <div class="filters"><input type="search" id="d-q" placeholder="Buscar por código o título" value="${ui.docFilter}" aria-label="Buscar documentos">
      <span class="hint">${documents.length} documento(s) · ${documents.filter((d) => d.status === 'aprobado').length} aprobados</span></div>
    ${Object.keys(folders).length ? Object.values(data.chapters).filter((c) => folders[c]).map((chapter) => html`
      <section class="panel sgi-folder"><h2><span>📁 ${chapter}</span><b>${folders[chapter].length}</b></h2>
        <div class="list">${folders[chapter].map((d) => html`<button class="item" type="button" data-doc="${d.id}">
          <span><span class="t"><span class="mono">${d.code}</span> ${d.title}</span><br>
            <span class="m">${d.kind_label} · cláusula ${d.clauses.join(', ')}${d.version ? ` · versión ${d.version}` : ''}${d.owner_name ? ` · ${d.owner_name}` : ''}${d.has_file ? ' · archivo adjunto' : ''}${d.external_url ? ' · ☁ en la nube' : ''}</span></span>
          <span class="r"><span class="pill ${DOC_STATUS[d.status][1]}">${DOC_STATUS[d.status][0]}</span>
            ${d.version ? html`<br><span class="hint">${full ? `${d.reads}/${d.users_total} leído` : d.read_by_me ? '✓ leído' : 'por leer'}</span>` : ''}
            ${d.review_due && d.review_due < new Date().toISOString().slice(0, 10) ? html`<br><span class="pill warn">revisión vencida</span>` : ''}</span>
        </button>`)}</div>
      </section>`) : html`<div class="panel empty"><p>${documents.length ? 'Ningún documento coincide con la búsqueda.' : full ? 'Aún no hay documentos. Sube los que ya tienes (Prevenzo los clasifica y ordena solo) o parte desde las plantillas.' : 'No hay documentos vigentes todavía.'}</p></div>`}`);
  let timer;
  $('#d-q', el).addEventListener('input', (e) => { clearTimeout(timer); timer = setTimeout(() => { ui.docFilter = e.target.value; paintDocuments(el).then(() => { const i = $('#d-q', el); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }); }, 300); });
  $('#d-tpl', el)?.addEventListener('click', () => openTemplates(el));
  $('#d-new', el)?.addEventListener('click', () => openNewDoc(el));
  $('#d-up', el)?.addEventListener('change', (e) => uploadDocs([...e.target.files], el));
  el.onclick = (e) => {
    const d = e.target.closest('[data-doc]');
    if (d) openDoc(d.dataset.doc, () => paintDocuments(el));
    const g = e.target.closest('[data-go]');
    if (g) go(g.dataset.go);
  };
}

const readFile = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('No se pudo leer el archivo.'));
  r.readAsDataURL(file);
});

const MIME = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
// Algunos navegadores no informan el tipo de .docx o .xlsx: se corrige por la extensión.
export async function dataUrlOf(file) {
  const mime = MIME[file.name.split('.').pop().toLowerCase()];
  const url = await readFile(file);
  return mime ? url.replace(/^data:[^;]*;/, `data:${mime};`) : url;
}

// Excel: descargar la planilla, completarla o corregirla y volver a cargarla.
export function excelButtons(def, writable) {
  return html`<a class="btn small" href="/api/sgi/records/export?register=${def.key}" title="Descarga los registros en Excel">⬇ Excel</a>
    ${writable ? html`<a class="btn small" href="/api/sgi/records/template?register=${def.key}" title="Planilla vacía con las columnas correctas">Planilla vacía</a>
    <label class="btn small" title="Carga la planilla completada: las filas con N° actualizan, las sin N° se agregan">⬆ Cargar Excel<input type="file" data-xlsx="${def.key}" accept=".xlsx" hidden></label>` : ''}`;
}
export async function importExcel(input, onDone) {
  const file = input.files[0];
  if (!file) return;
  try {
    const r = await api.post('/api/sgi/records/import', { register: input.dataset.xlsx, file: await dataUrlOf(file) });
    toast(`Planilla cargada: ${r.added} nuevo(s), ${r.updated} actualizado(s)${r.skipped_total ? `, ${r.skipped_total} fila(s) omitida(s)` : ''}.`);
    if (r.skipped_total) openDrawer(html`${closeButton}<h3>Filas que no se cargaron</h3><p class="hint">Corrígelas en el Excel y vuelve a cargarlo; las demás ya quedaron guardadas.</p><ul>${r.skipped.map((x) => html`<li>${x}</li>`)}</ul>`);
    onDone();
  } catch (err) { showError(err); }
  input.value = '';
}

async function uploadDocs(files, el) {
  const box = $('#d-progress', el);
  const results = [];
  for (const [i, file] of files.entries()) {
    mount(box, html`<div class="banner" role="status"><span>Clasificando y guardando ${i + 1} de ${files.length}: ${file.name}…</span></div>`);
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('supera 8 MB');
      let dataUrl = await readFile(file);
      // Algunos navegadores no informan el tipo de .docx o .xlsx.
      const ext = file.name.split('.').pop().toLowerCase();
      const mime = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[ext];
      if (mime) dataUrl = dataUrl.replace(/^data:[^;]*;/, `data:${mime};`);
      const r = await api.post('/api/sgi/documents', { file: dataUrl, filename: file.name });
      results.push({ ok: true, name: file.name, ...r });
    } catch (err) { results.push({ ok: false, name: file.name, error: err.message }); }
  }
  await reload();
  const body = $('#sgi-body');
  if (ui.tab !== 'documentos' || !body) return;
  const drawer = openDrawer(html`${closeButton}<h3>Documentos ordenados</h3>
    <p class="hint">Así quedaron clasificados. Si algo no calza, abre el documento y cambia su tipo o cláusula.</p>
    <div class="list">${results.map((r) => html`<div class="item" style="cursor:default"><span>${r.ok ? html`<span class="t"><span class="mono">${r.code}</span> ${r.title}</span><br><span class="m">📁 ${r.folder} · ${data.doc_kinds[r.kind]?.label} · cláusula ${r.clauses.join(', ')} · ${r.classified_by === 'ia' ? 'clasificado con IA' : 'clasificado por nombre y contenido'}</span>` : html`<span class="t">${r.name}</span><br><span class="m" style="color:var(--crit)">${r.error}</span>`}</span></div>`)}</div>`);
  drawer.classList.add('wide');
}

function openTemplates(el) {
  const drawer = openDrawer(html`${closeButton}<h3>Plantillas de documentos</h3>
    <p class="hint">Documentos base del sistema, con el nombre de tu empresa y tu alcance. Créalos y edítalos a tu medida.</p>
    <div class="list">${data.templates.map((t) => html`<div class="item" style="cursor:default"><span><span class="t"><span class="mono">${t.code}</span> ${t.title}</span><br><span class="m">${t.why}</span><br>${normChips(t.norms)}</span>
      <span class="r">${t.created ? html`<span class="pill ok">creado</span>` : html`<button class="btn small primary" type="button" data-tpl="${t.key}">Crear</button>`}</span></div>`)}</div>`);
  drawer.classList.add('wide');
  drawer.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-tpl]');
    if (!b) return;
    await busy(b, async () => {
      const r = await api.post('/api/sgi/documents', { template: b.dataset.tpl }).catch(showError);
      if (r) { await reload(); openDoc(r.id); }
    });
  });
}

function openNewDoc(el) {
  const drawer = openDrawer(html`${closeButton}<h3>Nuevo documento</h3>
    <form class="form" id="n-form">
      <label>Título<input id="n-title" required maxlength="160"></label>
      <label>Tipo<select id="n-kind">${Object.entries(data.doc_kinds).map(([k, v]) => html`<option value="${k}" ${k === 'procedimiento' ? 'selected' : ''}>${v.label} (${v.prefix})</option>`)}</select></label>
      <label>Cláusula principal<select id="n-clause">${[['4.1', 'Contexto'], ['4.3', 'Alcance'], ['5.2', 'Política'], ['5.3', 'Roles'], ['5.4', 'Participación'], ['6.1', 'Riesgos, aspectos y requisitos legales'], ['6.2', 'Objetivos'], ['7.2', 'Competencia'], ['7.4', 'Comunicación'], ['7.5', 'Información documentada'], ['8.1', 'Control operacional'], ['8.2', 'Emergencias'], ['8.4', 'Proveedores'], ['9.1', 'Seguimiento y medición'], ['9.2', 'Auditoría interna'], ['9.3', 'Revisión por la dirección'], ['10.2', 'No conformidades']].map(([c, l]) => html`<option value="${c}">${c} · ${l}</option>`)}</select></label>
      <p class="hint">El código se asigna solo (por ejemplo PRO-14) y el documento queda en la carpeta del capítulo.</p>
      <p class="form-error" id="n-err" role="alert"></p>
      <button class="btn primary" type="submit">Crear</button>
    </form>`);
  $('#n-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/api/sgi/documents', { title: $('#n-title', drawer).value, kind: $('#n-kind', drawer).value, clauses: [$('#n-clause', drawer).value] });
      await reload();
      openDoc(r.id);
    } catch (err) { $('#n-err', drawer).textContent = err.message; }
  });
}

export async function openDoc(id, onDone = () => reload(), env = data) {
  let d;
  try { d = await api.get(`/api/sgi/documents/${id}`); } catch (err) { showError(err); return; }
  const full = env.full;
  const write = can('sgi.write') && d.status !== 'obsoleto';
  const approve = can('sgi.approve');
  const [stLabel, stTone] = DOC_STATUS[d.status];
  const editable = write && full;
  const drawer = openDrawer(html`${closeButton}<h3><span class="mono">${d.code}</span> ${d.title}</h3>
    <p><span class="pill ${stTone}">${stLabel}</span> ${d.version ? html`<span class="hint">Versión vigente ${d.version}, aprobada el ${fmtDate(d.approved_at)}${d.approved_by_name ? ` por ${d.approved_by_name}` : ''}</span>` : html`<span class="hint">Aún sin versión aprobada</span>`}</p>
    <p class="hint">📁 ${d.folder} · ${d.kind_label}${d.review_due ? ` · próxima revisión ${fmtDate(d.review_due)}` : ''}</p>
    <div class="actions">
      ${d.has_content ? html`<a class="btn small" href="/api/sgi/documents/${d.id}/download" target="_blank" rel="noopener">Ver e imprimir (PDF)</a><a class="btn small" href="/api/sgi/documents/${d.id}/download?format=docx">Word</a>` : ''}
      ${d.has_file ? html`<a class="btn small" href="/api/sgi/documents/${d.id}/download?format=file">Descargar archivo</a>` : ''}
      ${d.external_url ? html`<a class="btn small" href="${d.external_url}" target="_blank" rel="noopener">Abrir en la nube ↗</a>` : ''}
      ${d.has_content && editable ? html`<label class="btn small" title="¿Editaste el Word descargado? Cárgalo y su texto pasa a ser el nuevo borrador">⬆ Cargar Word editado<input type="file" id="dd-word" accept=".docx" hidden></label>` : ''}
      ${d.version && !d.read_by_me ? html`<button class="btn small primary" type="button" id="dd-read">He leído y entendido</button>` : d.version ? html`<span class="pill ok">✓ Leído por ti</span>` : ''}
    </div>
    ${editable ? html`<form class="form" id="dd-form">
      <div class="row2"><label>Código<input id="dd-code" value="${d.code}" maxlength="20"></label><label>Tipo<select id="dd-kind">${Object.entries(env.doc_kinds).map(([k, v]) => html`<option value="${k}" ${k === d.kind ? 'selected' : ''}>${v.label}</option>`)}</select></label></div>
      <label>Título<input id="dd-title" value="${d.title}" maxlength="160"></label>
      <div class="row2"><label>Cláusulas (separadas por coma)<input id="dd-clauses" value="${d.clauses.join(', ')}"></label>
        <label>Responsable<select id="dd-owner"><option value="">—</option>${userOptions(d.owner_id ?? '')}</select></label></div>
      <div class="row2"><label>Revisar cada (meses)<input id="dd-review" type="number" min="1" max="60" value="${d.review_months}"></label>
        <label>Enlace en Google Drive o SharePoint<input id="dd-url" type="url" placeholder="https://…" value="${d.external_url ?? ''}"></label></div>
      ${d.has_content || !d.has_file ? html`<label>Contenido <span class="hint"># título · ## subtítulo · - viñeta · **negrita**</span>
        <textarea id="dd-content" rows="18" class="mono-ish">${d.content ?? ''}</textarea></label>
        <details><summary>Vista previa</summary><div class="sgi-preview" id="dd-prev"></div></details>` : ''}
      ${d.has_file ? html`<label>Reemplazar el archivo (nueva versión)<input type="file" id="dd-file" accept=".pdf,.docx,.xlsx"></label>` : ''}
      <p class="form-error" id="dd-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button>
        ${d.status === 'borrador' ? html`<button class="btn" type="button" id="dd-submit">Enviar a aprobación</button>` : ''}
        ${approve && ['borrador', 'en_revision'].includes(d.status) ? html`<button class="btn" type="button" id="dd-approve">Aprobar versión ${d.version + 1}</button>` : ''}
        ${approve && d.version ? html`<button class="btn" type="button" id="dd-obs">Marcar obsoleto</button>` : ''}
        ${!d.version ? html`<button class="btn danger" type="button" id="dd-del">Eliminar</button>` : ''}</div>
      ${d.status !== 'aprobado' && d.version ? html`<p class="hint">Estás editando el borrador de la versión ${d.version + 1}. La operación sigue viendo la versión ${d.version} hasta que se apruebe.</p>` : ''}
    </form>` : html`${d.content ? html`<div class="sgi-preview">${md(d.content)}</div>` : d.has_file ? html`<p class="hint">Este documento es un archivo adjunto: descárgalo para leerlo.</p>` : ''}
      ${approve && d.status === 'obsoleto' ? html`<button class="btn" type="button" id="dd-obs">Reactivar</button>` : ''}`}
    ${full && d.versions.length ? html`<h4>Historial de versiones</h4><div class="list">${d.versions.map((v) => html`<div class="item" style="cursor:default"><span><span class="t">Versión ${v.version}</span> · ${v.change_note ?? ''}<br><span class="m">${fmtDateTime(v.approved_at)}${v.approved_by_name ? ` · aprobó ${v.approved_by_name}` : ''}</span></span>
      <span class="r"><a class="linkbtn" href="/api/sgi/documents/${d.id}/download?version=${v.version}${v.has_file && !d.has_content ? '&format=file' : ''}" target="_blank" rel="noopener">ver</a></span></div>`)}</div>` : ''}
    ${full && d.version ? html`<h4>Toma de conocimiento (versión ${d.version}) · ${d.reads.length}</h4><p class="hint">${d.reads.length ? d.reads.map((r) => `${r.full_name} (${fmtDate(r.read_at)})`).join(' · ') : 'Nadie ha confirmado la lectura todavía.'}</p>` : ''}`);
  drawer.classList.add('wide');
  const prev = $('#dd-prev', drawer);
  const content = $('#dd-content', drawer);
  if (prev && content) { const p = () => mount(prev, md(content.value)); p(); content.addEventListener('input', p); }
  const after = async (msg) => { if (msg) toast(msg); closeDrawer(); if (env === data) await reload(); else await onDone(); };
  $('#dd-word', drawer)?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      await api.post(`/api/sgi/documents/${d.id}/import`, { file: await dataUrlOf(file) });
      toast('Word cargado: su texto quedó como borrador. Revísalo y envíalo a aprobación.');
      closeDrawer();
      openDoc(d.id, onDone, env);
    } catch (err) { showError(err); }
  });
  $('#dd-read', drawer)?.addEventListener('click', (e) => busy(e.target, async () => { await api.post(`/api/sgi/documents/${d.id}/read`, {}).catch(showError); after('Lectura registrada. ¡Gracias!'); }));
  $('#dd-form', drawer)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#dd-err', drawer);
    try {
      const body = {
        code: $('#dd-code', drawer).value, kind: $('#dd-kind', drawer).value, title: $('#dd-title', drawer).value,
        clauses: $('#dd-clauses', drawer).value.split(/[,;\s]+/).filter(Boolean), owner_id: $('#dd-owner', drawer).value || null,
        review_months: Number($('#dd-review', drawer).value), external_url: $('#dd-url', drawer).value.trim() || null,
      };
      if (content) body.content = content.value;
      const file = $('#dd-file', drawer)?.files[0];
      if (file) {
        const ext = file.name.split('.').pop().toLowerCase();
        const mime = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[ext];
        body.file = (await readFile(file)).replace(/^data:[^;]*;/, `data:${mime ?? file.type};`);
        body.filename = file.name;
      }
      await api.put(`/api/sgi/documents/${d.id}`, body);
      after('Documento guardado.');
    } catch (ex) { err.textContent = ex.message; }
  });
  $('#dd-submit', drawer)?.addEventListener('click', (e) => busy(e.target, async () => { await api.post(`/api/sgi/documents/${d.id}/submit`, {}).then(() => after('Enviado a aprobación: se avisó a la gerencia.')).catch(showError); }));
  $('#dd-approve', drawer)?.addEventListener('click', async () => {
    const note = await askText('Motivo del cambio (queda en el historial):', d.version ? 'Actualización' : 'Emisión inicial', { title: 'Aprobar y publicar', confirmLabel: 'Aprobar' });
    if (note === null) return;
    await api.post(`/api/sgi/documents/${d.id}/approve`, { change_note: note }).then((r) => after(`Versión ${r.version} aprobada y publicada.`)).catch(showError);
  });
  $('#dd-obs', drawer)?.addEventListener('click', async () => {
    if (d.status !== 'obsoleto' && !(await ask('El documento dejará de estar vigente, pero se conservará su historial.', { title: '¿Continuar?', confirmLabel: 'Dejar obsoleto', danger: true }))) return;
    await api.post(`/api/sgi/documents/${d.id}/obsolete`, {}).then(() => after()).catch(showError);
  });
  $('#dd-del', drawer)?.addEventListener('click', async () => {
    if (!(await ask('Esta acción no se puede deshacer.', { title: '¿Eliminar este borrador?', confirmLabel: 'Eliminar', danger: true }))) return;
    await api.del(`/api/sgi/documents/${d.id}`).then(() => after('Borrador eliminado.')).catch(showError);
  });
  void onDone;
}

// ───────────── Participación de la operación ─────────────
const publicLink = () => (data.settings.public_token ? `${location.origin}/participa.html#${data.settings.public_token}` : null);

async function paintParticipation(el) {
  const { records } = await api.get('/api/sgi/records?register=participacion');
  const write = can('sgi.write');
  const def = data.definitions.participacion;
  const types = def.fields.find((f) => f.k === 'tipo').options;
  const link = publicLink();
  const by = (s) => records.filter((r) => (r.data.estado || 'Recibida') === s).length;
  mount(el, html`
    <div class="grid ${write ? 'g2' : ''}" style="margin-bottom:16px">
      ${write && link ? html`<section class="panel sgi-share"><h2>Enlace para la operación</h2>
        <div class="sgi-share-b"><div class="sgi-qr" aria-label="Código QR del enlace de participación">${raw(qrSvg(link))}</div>
        <div><p>Los trabajadores escanean el código o abren el enlace en su celular y envían <b>sugerencias, reportes de peligro, consultas o ideas de metas</b>, sin cuenta y de forma anónima si quieren. Cada aporte te llega como aviso.</p>
          <input class="sgi-link" readonly value="${link}" aria-label="Enlace de participación">
          <div class="actions" style="margin-top:8px"><button class="btn small primary" type="button" id="p-copy">Copiar enlace</button>
            <a class="btn small" href="https://wa.me/?text=${encodeURIComponent(`Ayúdanos a trabajar más seguros. Envía tus sugerencias o reporta un peligro (puede ser anónimo): ${link}`)}" target="_blank" rel="noopener">Compartir por WhatsApp</a>
            <button class="btn small" type="button" id="p-print">Imprimir afiche</button>
            <button class="btn small" type="button" id="p-rotate" title="El enlace anterior deja de funcionar">Cambiar enlace</button></div></div></div>
      </section>` : ''}
      <section class="panel"><h2>${write ? 'Enviar un aporte' : 'Tu voz cuenta'}</h2>
        ${write ? '' : html`<p class="hint">Cuéntale a prevención un peligro que viste, una idea para trabajar mejor o una meta que propongas. Te responderán en menos de 15 días.</p>`}
        <form class="form" id="p-form" style="margin-top:0">
          <label>Tipo<select id="p-type">${types.map((t) => html`<option>${t}</option>`)}</select></label>
          <label>¿Qué quieres contar?<textarea id="p-desc" required minlength="5" maxlength="2000"></textarea></label>
          <label>Obra o área<select id="p-site"><option value="">—</option>${state.sites.filter((s) => s.active).map((s) => html`<option>${s.name}</option>`)}</select></label>
          <p class="form-error" id="p-err" role="alert"></p>
          <button class="btn primary" type="submit">Enviar</button>
        </form>
      </section>
    </div>
    <section class="panel"><h2>Aportes de la operación <b>${records.length}</b></h2>
      <div class="chips" style="margin-bottom:10px">${Object.keys(PART_TONE).map((s) => html`<span class="pill ${PART_TONE[s]}">${s}: ${by(s)}</span> `)}</div>
      ${records.length ? html`<div class="sgi-cards">${records.map((r) => html`<article class="sgi-card ${r.warnings.length ? 'late' : ''}">
        <header><span class="pill ${PART_TONE[r.data.estado || 'Recibida']}">${r.data.estado || 'Recibida'}</span> <b>${r.data.tipo}</b> <span class="hint">#${r.number} · ${fmtDate(r.created_at)}${r.source === 'publico' ? ' · por enlace' : ''}</span></header>
        <p>${r.data.descripcion}</p>
        <p class="hint">${r.data.obra || 'Sin obra'} · ${r.data.autor || 'Anónimo'}</p>
        ${r.data.respuesta ? html`<p class="sgi-answer"><b>Respuesta:</b> ${r.data.respuesta}</p>` : ''}
        ${r.warnings.length && write ? html`<p class="hint" style="color:var(--warn)">${r.warnings.join(' ')}</p>` : ''}
        ${write ? html`<div class="actions"><button class="btn small" type="button" data-resp="${r.id}">Responder</button>
          ${r.data.tipo === 'Idea de meta u objetivo' ? html`<button class="btn small" type="button" data-goal="${r.id}">Convertir en objetivo</button>` : ''}
          ${can('findings.create') ? html`<button class="btn small" type="button" data-act="${r.id}">Crear acción</button>` : ''}</div>` : ''}
      </article>`)}</div>` : html`<p class="empty">Todavía no hay aportes. ${write ? 'Comparte el enlace en la próxima charla.' : ''}</p>`}
    </section>`);
  const again = async () => { data = await api.get('/api/sgi'); paint(); };
  $('#p-copy', el)?.addEventListener('click', async () => { try { await navigator.clipboard.writeText(link); toast('Enlace copiado.'); } catch { $('.sgi-link', el).select(); } });
  $('#p-print', el)?.addEventListener('click', () => printPoster(link));
  $('#p-rotate', el)?.addEventListener('click', async () => {
    if (!(await ask('El enlace y los afiches actuales dejarán de funcionar.', { title: '¿Generar uno nuevo?', confirmLabel: 'Sí, generar', danger: true }))) return;
    await api.post('/api/sgi/settings/token', {}).then(again).catch(showError);
  });
  $('#p-form', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.post('/api/sgi/records', { register: 'participacion', data: { tipo: $('#p-type', el).value, descripcion: $('#p-desc', el).value, obra: $('#p-site', el).value } });
      toast('¡Gracias! Tu aporte fue enviado a prevención.');
      again();
    } catch (err) { $('#p-err', el).textContent = err.message; }
  });
  el.onclick = (e) => {
    const resp = e.target.closest('[data-resp]');
    if (resp) openRecord(def, records.find((r) => r.id === resp.dataset.resp), again);
    const act = e.target.closest('[data-act]');
    if (act) openAction(records.find((r) => r.id === act.dataset.act), def, again);
    const goal = e.target.closest('[data-goal]');
    if (goal) {
      const r = records.find((x) => x.id === goal.dataset.goal);
      openRecord(data.definitions.objetivos, null, again, { objetivo: r.data.descripcion, normas: ['45001'], acciones: `Propuesta por la operación (${r.data.autor || 'anónimo'}, aporte #${r.number}).` });
    }
  };
}

function printPoster(link) {
  const w = window.open('', '_blank');
  if (!w) { toast('Permite las ventanas emergentes para imprimir el afiche.', 'err'); return; }
  w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Afiche de participación</title>
<style>body{font-family:Segoe UI,Arial,sans-serif;text-align:center;color:#17211e;padding:40px}h1{font-size:42px;margin:0 0 8px;color:#1c5a4c;text-transform:uppercase}p{font-size:20px;margin:6px 0}.qr svg{width:360px;height:360px;margin:24px auto;display:block}.small{font-size:13px;color:#5b6b66;word-break:break-all}ul{display:inline-block;text-align:left;font-size:20px}@media print{.no{display:none}}</style></head>
<body><button class="no" onclick="print()">Imprimir</button><h1>Tu voz cuenta</h1><p><b>${esc(state.org.name)}</b></p><p>Escanea el código y cuéntanos:</p>
<ul><li>Un peligro que viste</li><li>Una idea para trabajar mejor</li><li>Una meta que propongas</li></ul>
<div class="qr">${qrSvg(link)}</div><p>Puede ser anónimo. Te responderemos en menos de 15 días.</p><p class="small">${esc(link)}</p></body></html>`);
  w.document.close();
}

// ───────────── Asistente ─────────────
async function paintAssistant(el) {
  const { messages, ai } = await api.get('/api/sgi/chat');
  const write = can('sgi.write');
  const proposalCard = (m, p, i) => html`<div class="sgi-prop ${p.applied ? 'applied' : ''}">
    <div><b>${p.label}</b>${p.why ? html`<br><span class="hint">${p.why}</span>` : ''}
      ${p.type === 'registro' && p.register === 'objetivos' ? html`<br><span class="hint">Indicador: ${p.data.indicador ?? '—'} · Línea base: ${p.data.linea_base || '—'} · Meta: ${p.data.meta || '—'} ${p.data.unidad ?? ''} · Plazo: ${p.data.plazo ? fmtDate(p.data.plazo) : '—'}</span>` : ''}</div>
    ${p.applied ? html`<span class="pill ok">Agregado</span>` : write ? html`<button class="btn small primary" type="button" data-apply="${m.id}:${i}">Agregar</button>` : ''}
  </div>`;
  const bubble = (m) => html`<div class="sgi-msg ${m.role}">
    <div class="sgi-bubble">${m.role === 'assistant' ? md(m.content) : m.content}</div>
    ${m.proposals?.length ? html`<div class="sgi-props">${m.proposals.map((p, i) => proposalCard(m, p, i))}</div>` : ''}
  </div>`;
  mount(el, html`<div class="sgi-chat-wrap">
    <section class="panel sgi-chat">
      <header class="sgi-chat-h"><div><b>Asistente del sistema de gestión</b><br><span class="hint">${ai ? 'IA activada: conversa libremente. Te orienta, corrige y propone metas con los datos de tu empresa.' : 'Modo orientador: responde con reglas y tus datos. Con la IA activada en el servidor, la conversación es libre.'}</span></div>
        ${messages.length ? html`<button class="btn small" type="button" id="c-clear">Nueva conversación</button>` : ''}</header>
      <div class="sgi-msgs" id="c-msgs" aria-live="polite">
        ${messages.length ? messages.map(bubble) : html`<div class="sgi-msg assistant"><div class="sgi-bubble"><p>Hola ${state.me.full_name.split(' ')[0]}. Soy tu asistente para implementar el sistema de gestión integrado y llegar a la certificación.</p><p>Vas en <b>${data.status.overall}%</b>. Puedo decirte qué hacer ahora, revisar y corregir tus registros, proponerte metas con tus datos reales, ayudarte a que la operación participe y ordenar tus documentos.</p></div></div>`}
      </div>
      <div class="chips sgi-quick">${QUICK.map((q) => html`<button class="btn small" type="button" data-q="${q}">${q}</button>`)}</div>
      <form class="sgi-input" id="c-form"><textarea id="c-text" rows="2" placeholder="Escribe tu pregunta… (Enter para enviar)" maxlength="4000" aria-label="Mensaje"></textarea><button class="btn primary" type="submit">Enviar</button></form>
    </section>
    <aside class="panel sgi-chat-side"><h2>Cómo te ayuda</h2>
      <ul class="sgi-help"><li><b>Orienta:</b> te dice el siguiente paso según tu avance real.</li><li><b>Corrige:</b> revisa objetivos, riesgos, no conformidades y requisitos legales como lo haría un auditor.</li><li><b>Propone metas:</b> con tu índice de frecuencia, cierre de hallazgos, charlas e inspecciones.</li><li><b>Involucra a la operación:</b> usa los aportes de los trabajadores y sugiere cómo hacerlos participar.</li><li><b>Ordena documentos:</b> te dice qué falta y lo crea con un clic.</li></ul>
      <p class="hint">Todo lo que propone queda como sugerencia: tú decides qué agregar.</p>
    </aside>
  </div>`);
  const msgs = $('#c-msgs', el);
  msgs.scrollTop = msgs.scrollHeight;
  const form = $('#c-form', el);
  const text = $('#c-text', el);
  const send = async (message) => {
    if (!message.trim()) return;
    const btn = $('button[type="submit"]', form);
    btn.disabled = true; text.disabled = true;
    msgs.insertAdjacentHTML('beforeend', html`<div class="sgi-msg user"><div class="sgi-bubble">${message}</div></div><div class="sgi-msg assistant" id="c-wait"><div class="sgi-bubble sgi-typing">Pensando<span>.</span><span>.</span><span>.</span></div></div>`.s);
    msgs.scrollTop = msgs.scrollHeight;
    try {
      await api.post('/api/sgi/chat', { message });
      text.value = '';
      await paintAssistant(el);
      $('#c-text', el)?.focus();
    } catch (err) {
      $('#c-wait', el)?.remove();
      showError(err);
      btn.disabled = false; text.disabled = false;
    }
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); send(text.value); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text.value); } });
  $('#c-clear', el)?.addEventListener('click', async () => { if (await ask('Se borrará la conversación actual.', { title: '¿Empezar una conversación nueva?', confirmLabel: 'Empezar de nuevo', danger: true })) { await api.del('/api/sgi/chat').catch(showError); paintAssistant(el); } });
  el.onclick = async (e) => {
    const q = e.target.closest('[data-q]');
    if (q) { send(q.dataset.q); return; }
    const ap = e.target.closest('[data-apply]');
    if (ap) {
      const [mid, idx] = ap.dataset.apply.split(':');
      await busy(ap, async () => {
        try {
          const r = await api.post(`/api/sgi/chat/${mid}/apply`, { index: Number(idx) });
          data = await api.get('/api/sgi');
          toast(r.added ? `${r.added} ejemplo(s) agregados.` : r.code ? `Documento ${r.code} creado.` : 'Agregado al sistema.');
          ap.replaceWith(Object.assign(document.createElement('span'), { className: 'pill ok', textContent: 'Agregado' }));
        } catch (err) { showError(err); }
      });
    }
  };
  if (ui.pending) { const m = ui.pending; ui.pending = null; send(m); }
}

// ───────────── Ajustes ─────────────
function paintSettings(el) {
  const s = data.settings;
  mount(el, html`<div class="grid g2">
    <section class="panel"><h2>Sistema de gestión</h2>
      <form class="form" id="s-form" style="margin-top:0">
        <fieldset class="sgi-norms"><legend>Normas que vas a implementar</legend>${Object.entries(data.norms).map(([n, l]) => html`<label class="chk"><input type="checkbox" name="norm" value="${n}" ${s.norms.includes(n) ? 'checked' : ''}> ${l}</label>`)}</fieldset>
        <label>Alcance del sistema<textarea id="s-scope" rows="4" placeholder="Ej.: Servicios de montaje industrial y mantención eléctrica en faenas mineras de la Región de Antofagasta, desde la oficina central y las obras activas.">${s.scope}</textarea>
          <span class="hint">Qué servicios, sedes y obras cubre. Aparece en la política y en el manual.</span></label>
        <h4 style="margin:8px 0 0">Repositorio en la nube</h4>
        <div class="row2"><label>Servicio<select id="s-prov"><option value="">—</option>${Object.entries(PROVIDERS).map(([k, l]) => html`<option value="${k}" ${s.repo_provider === k ? 'selected' : ''}>${l}</option>`)}</select></label>
          <label>Enlace de la carpeta principal<input id="s-url" type="url" placeholder="https://drive.google.com/drive/folders/…" value="${s.repo_url}"></label></div>
        <p class="form-error" id="s-err" role="alert"></p>
        <button class="btn primary" type="submit">Guardar</button>
      </form>
    </section>
    <section class="panel"><h2>Cómo conectar Google Drive o SharePoint</h2>
      <ol class="sgi-help">
        <li>Crea una carpeta "Sistema de gestión" en Google Drive (o una biblioteca en SharePoint) y pega aquí su enlace.</li>
        <li>Pulsa <b>Descargar carpetas del SGI</b>: recibirás un .zip con todo ordenado por capítulo de la norma (01 Contexto … 07 Mejora), los documentos en Word y los registros en Excel, más el listado maestro.</li>
        <li>Descomprime y arrastra la carpeta a tu unidad. Drive y SharePoint mantienen la estructura.</li>
        <li>En cada documento de Prevenzo pega su enlace de la nube: el listado maestro y el botón "Abrir en la nube" quedan apuntando ahí.</li>
        <li>Repite la descarga cuando apruebes versiones nuevas. Prevenzo sigue siendo el control oficial: versiones, aprobaciones y lecturas.</li>
      </ol>
      <p class="hint">La sincronización automática con Google Drive o SharePoint requiere registrar Prevenzo como aplicación en Google o Microsoft y queda para una próxima etapa.</p>
    </section>
  </div>`);
  $('#s-form', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/sgi/settings', { norms: $$('input[name="norm"]:checked', el).map((c) => c.value), scope: $('#s-scope', el).value, repo_provider: $('#s-prov', el).value || null, repo_url: $('#s-url', el).value.trim() || null });
      toast('Ajustes guardados.');
      await reload();
    } catch (err) { $('#s-err', el).textContent = err.message; }
  });
}
