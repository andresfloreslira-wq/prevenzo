// Plan de emergencia por obra: DS 44 arts. 18-20, DS 594 (extintores, vías de evacuación, calor), DS 132 y guía SENAPRED (ACCEDER).
import { $, $$, html, mount, fmtDate, todayISO } from '../util.js';
import { api } from '../api.js';
import { can } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead } from './shared.js';

const TABS = [['resumen', 'Resumen'], ['organizacion', 'Organización'], ['amenazas', 'Amenazas y respuesta'], ['recursos', 'Recursos y extintores'], ['simulacros', 'Simulacros'], ['directorio', 'Directorio'], ['mas', 'Más']];
const CHECK = { ok: ['Cumple', 'ok', '✓'], warn: ['Atención', 'warn', '!'], crit: ['Pendiente', 'crit', '✕'], pending: ['Por verificar', 'info', '?'] };
const CHECK_TAB = { plan: 'resumen', revision: 'resumen', simulacro: 'simulacros', extintores: 'recursos', capacitacion: 'resumen', directorio: 'directorio', coordinador: 'organizacion', brigadas: 'organizacion', amenazas: 'amenazas', rescate: 'organizacion', coordinacion: 'mas', acciones: 'amenazas' };
const RES_STATE = { vencido: ['Vencido', 'crit'], por_vencer: ['Por vencer', 'warn'], vigente: ['Al día', 'ok'], sin_fecha: ['Sin fecha', 'crit'], sin_control: ['Sin control', 'mute'] };
const PRIORITY = { alta: 'crit', media: 'warn', baja: 'info' };
const ACTION_ST = { pendiente: ['Pendiente', 'mute'], en_curso: ['En curso', 'info'], terminada: ['Terminada', 'ok'] };
const RATING_CLASS = { bueno: 'ok', regular: 'warn', deficiente: 'crit', no_aplica: 'mute' };
const LEVEL_CLASS = { ninguna: 'ok', temprana_preventiva: 'info', alerta: 'warn', alarma: 'crit' };
const HEAT_HINT = {
  ninguna: '',
  temprana_preventiva: 'Agua fresca disponible, charla de inicio sobre calor, revisar sombra y horarios.',
  alerta: 'Hidratación cada 15-20 min, pausas en sombra, tareas pesadas temprano, vigilar síntomas.',
  alarma: 'Suspender tareas no esenciales al sol en horas críticas, pausas frecuentes, rotación, supervisión de síntomas.',
};
const LIKE = [['', '—'], ['1', 'Baja'], ['2', 'Media'], ['3', 'Alta']];
const IMPACT = [['', '—'], ['1', 'Leve'], ['2', 'Moderado'], ['3', 'Grave']];

const ui = { site: '', tab: 'resumen', reserved: false };
let host = null;
let cat = null;
let sites = [];
let data = null;
let workers = null;

const edit = () => data?.can_edit;
const drill = () => data?.can_drill;
const siteUrl = (p = '') => `/api/emergency/sites/${ui.site}${p}`;
const threatName = (k) => data?.threats.find((t) => t.threat_key === k)?.name ?? cat.threats.find((t) => t.key === k)?.name ?? '';
const mmss = (s) => (s === null || s === undefined ? '—' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
const tel = (p) => (p ? html`<a href="tel:${String(p).replace(/[^0-9+]/g, '')}">${p}</a>` : html`<span class="pill warn">sin teléfono</span>`);

// ───────────── Estilos propios del módulo ─────────────
const CSS = `
.emg-bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
.emg-bar select{padding:8px;border:1px solid var(--line);border-radius:4px;background:var(--surface);min-width:220px;max-width:100%}
.emg-hero{display:grid;grid-template-columns:auto minmax(0,1fr);gap:20px;align-items:center}
.emg-ring{--p:0;--c:var(--accent);width:118px;height:118px;border-radius:50%;background:conic-gradient(var(--c) calc(var(--p)*1%),var(--surface-2) 0);display:grid;place-items:center;position:relative}
.emg-ring::before{content:"";position:absolute;inset:12px;border-radius:50%;background:var(--surface)}
.emg-ring div{position:relative;text-align:center}.emg-ring b{display:block;font:700 28px/1 var(--f-display)}.emg-ring span{font-size:11px;color:var(--muted)}
.emg-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 10px}
.emg-meta div{border:1px solid var(--line);border-radius:4px;padding:6px 9px;min-width:0}.emg-meta b{display:block;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:600}
.emg-checks{display:flex;flex-direction:column}
.emg-check{all:unset;box-sizing:border-box;display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:10px;align-items:start;padding:10px 0;border-top:1px solid var(--line);cursor:pointer;width:100%}
.emg-check:first-child{border-top:0}.emg-check:hover .t{text-decoration:underline}.emg-check:focus-visible{outline:2px solid var(--accent)}
.emg-ico{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px}
.emg-ico.ok{background:var(--ok-soft);color:var(--ok)}.emg-ico.warn{background:var(--warn-soft);color:var(--warn)}.emg-ico.crit{background:var(--crit-soft);color:var(--crit)}.emg-ico.info{background:var(--info-soft);color:var(--info)}
.emg-check .t{font-weight:500}.emg-check .m{font-size:12px;color:var(--muted)}
.emg-row{display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid var(--line)}
.emg-row:first-child{border-top:0}.emg-row .m{font-size:12px;color:var(--muted)}.emg-row .r{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;flex-shrink:0}
.emg-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.emg-person{border:1px solid var(--line);border-radius:6px;padding:12px;background:var(--surface)}
.emg-person.main{border-color:var(--accent);background:var(--accent-soft)}
.emg-person h4{margin:0 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.emg-person .n{font-weight:600;font-size:15px}
.emg-sec{margin-bottom:16px}
.emg-sec>h3{font:700 16px/1.2 var(--f-display);text-transform:uppercase;margin:0 0 8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.emg-threat{display:grid;grid-template-columns:auto minmax(0,1fr) auto 118px 136px;gap:8px 10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.emg-threat:first-of-type{border-top:0}.emg-threat .sel{display:flex;gap:4px}.emg-threat select{padding:5px;border:1px solid var(--line);border-radius:4px;background:var(--bg);font-size:12px}
.emg-threat.off .nm{color:var(--muted)}.emg-threat input[type=checkbox]{width:18px;height:18px}
.emg-q{display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:10px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.emg-q:first-child{border-top:0}.emg-q .seg label{padding:6px 4px;font-size:12px}
.emg-phone{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}
.emg-phone:first-child{border-top:0}.emg-phone .num{font:700 20px/1 var(--f-display);letter-spacing:.02em}.emg-phone .num a{color:var(--fg);text-decoration:none}
.emg-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}
.emg-kpis .panel{padding:12px}.emg-kpis b{display:block;font:700 28px/1 var(--f-display)}.emg-kpis span{font-size:12px;color:var(--muted)}
.emg-kpis .crit b{color:var(--crit)}.emg-kpis .warn b{color:var(--warn)}.emg-kpis .ok b{color:var(--ok)}
.emg-calc table,.emg-tbl{width:100%;border-collapse:collapse;font-size:13px}
.emg-calc th,.emg-calc td,.emg-tbl th,.emg-tbl td{text-align:left;padding:6px;border-bottom:1px solid var(--line)}
.emg-calc th,.emg-tbl th{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.emg-verdict{padding:8px 10px;border-radius:4px;margin-top:8px;font-size:13px}.emg-verdict.ok{background:var(--ok-soft);color:var(--ok)}.emg-verdict.crit{background:var(--crit-soft);color:var(--crit)}
.emg-conf{background:var(--warn-soft);color:var(--warn);padding:8px 10px;border-radius:4px;font-size:12px;margin-bottom:10px}
.emg-empty{text-align:center;padding:28px 16px}.emg-empty h2{justify-content:center}
.emg-acc label{font-weight:600;color:var(--fg)}.emg-acc textarea{min-height:90px}
.emg-impr{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr) 140px auto;gap:6px;align-items:end}
.emg-rate{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:8px;align-items:center;padding:4px 0}
.emg-rate .seg label{padding:6px 2px;font-size:12px}
.emg-times{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.emg-time{display:flex;gap:6px;align-items:center}.emg-time input{width:80px!important}
.emg-pills{display:flex;gap:4px;flex-wrap:wrap}
@media (max-width:860px){
  .emg-hero{grid-template-columns:minmax(0,1fr);justify-items:start}
  .emg-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}
  .emg-threat{grid-template-columns:auto minmax(0,1fr)}
  .emg-threat>span:not(.nm){grid-column:2}
  .emg-threat .sel select{flex:1;min-width:0}
  .emg-threat>span:empty{display:none}
  .emg-q,.emg-rate{grid-template-columns:minmax(0,1fr)}
  .emg-impr{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
  .emg-times{grid-template-columns:minmax(0,1fr)}
  .emg-row{flex-direction:column}.emg-row .r{justify-content:flex-start}
}`;
function injectCss() {
  if (document.getElementById('emg-css')) return;
  const s = document.createElement('style');
  s.id = 'emg-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

// ───────────── Carga y navegación ─────────────
function readHash() {
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (q.get('site')) ui.site = q.get('site');
  if (q.get('t') && TABS.some(([k]) => k === q.get('t'))) ui.tab = q.get('t');
}
const writeHash = () => history.replaceState(null, '', `#/emergencia?site=${encodeURIComponent(ui.site)}&t=${ui.tab}`);

export async function render(el) {
  host = el;
  injectCss();
  readHash();
  const list = await api.get('/api/emergency');
  cat = list.catalogs;
  sites = list.sites;
  loadWorkers();
  if (!sites.length) {
    mount(el, html`${pageHead('Plan de emergencia', 'Gestión, reducción y respuesta ante emergencias por obra')}
      <div class="panel empty"><p>No hay obras para mostrar.</p><p class="hint">Crea tus obras o centros de trabajo en Configuración para armar el plan de cada una.</p></div>`);
    return;
  }
  if (!sites.some((s) => s.id === ui.site)) ui.site = (sites.find((s) => s.has_plan) ?? sites[0]).id;
  await load();
}

async function load() {
  data = await api.get(siteUrl());
  const s = sites.find((x) => x.id === ui.site);
  if (s) Object.assign(s, { has_plan: data.status.has_plan, score: data.status.score });
  paint();
}
const reload = () => load().catch(showError);

function paint() {
  if (!host?.isConnected) return;
  writeHash();
  const st = data.status;
  mount(host, html`
    ${pageHead('Plan de emergencia', 'Gestión, reducción y respuesta ante emergencias · DS 44, DS 594 y guía SENAPRED', data.plan ? html`
      <a class="btn" href="${siteUrl('/poster')}" target="_blank" rel="noopener">🪧 Ficha para muro</a>
      <a class="btn primary" href="${siteUrl('/print')}${ui.reserved ? '?reservado=1' : ''}" target="_blank" rel="noopener">🖨️ Informe del plan</a>` : '')}
    <div class="emg-bar"><label class="sr" for="emg-site">Obra</label>
      <select id="emg-site">${sites.map((s) => html`<option value="${s.id}" ${s.id === ui.site ? 'selected' : ''}>${s.name}${s.has_plan ? ` · ${s.score}%` : ' · sin plan'}</option>`)}</select>
      ${data.plan ? html`<span class="pill ${st.plan_approved ? 'ok' : 'warn'}">Versión ${data.plan.version} · ${st.plan_approved ? 'aprobada' : 'por aprobar'}</span>
        <span class="pill ${st.drill_within_year ? 'ok' : 'crit'}">${st.last_drill ? `Último simulacro ${fmtDate(st.last_drill)}` : 'Sin simulacros'}</span>
        ${st.extinguishers_overdue ? html`<span class="pill crit">${st.extinguishers_overdue} extintor(es) vencido(s)</span>` : ''}` : ''}
    </div>
    ${data.plan ? html`<div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${ui.tab === k}">${l}</button>`)}</div>` : ''}
    <div id="emg-body"></div>`);
  $('#emg-site', host).onchange = (e) => { ui.site = e.target.value; load().catch(showError); };
  const tabs = $('.tabs', host);
  if (tabs) tabs.onclick = (e) => { const t = e.target.closest('[data-tab]'); if (t) { ui.tab = t.dataset.tab; paint(); } };
  const body = $('#emg-body', host);
  if (!data.plan) { paintStart(body); return; }
  const views = { resumen: paintResumen, organizacion: paintOrg, amenazas: paintThreats, recursos: paintResources, simulacros: paintDrills, directorio: paintDirectory, mas: paintMore };
  Promise.resolve((views[ui.tab] ?? paintResumen)(body)).catch(showError);
}
const goTab = (t) => { ui.tab = t; paint(); window.scrollTo?.(0, 0); };

// ───────────── Formularios en el panel lateral ─────────────
// Campo: { k, label, type, options, req, hint, ph, max } ; un arreglo de 2 campos va en una fila.
function fieldTpl(f, v) {
  const val = v ?? '';
  const common = { name: f.k, id: `ef-${f.k.replace('.', '-')}` };
  if (f.type === 'check') return html`<label class="check"><input type="checkbox" name="${common.name}" ${v === true || v === 1 ? 'checked' : ''}> ${f.label}</label>`;
  if (f.type === 'textarea') return html`<label>${f.label}<textarea name="${common.name}" rows="${f.rows ?? 3}" maxlength="${f.max ?? 3000}" placeholder="${f.ph ?? ''}" ${f.req ? 'required' : ''}>${val}</textarea>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</label>`;
  if (f.type === 'select' || f.type === 'yesno') {
    const opts = f.type === 'yesno' ? [['', 'Sin indicar'], ['si', 'Sí'], ['no', 'No']] : f.options;
    const cur = f.type === 'yesno' ? (v === true || v === 1 ? 'si' : v === false || v === 0 ? 'no' : '') : String(val);
    return html`<label>${f.label}<select name="${common.name}" ${f.req ? 'required' : ''}>${opts.map(([o, l]) => html`<option value="${o}" ${String(o) === cur ? 'selected' : ''}>${l}</option>`)}</select>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</label>`;
  }
  return html`<label>${f.label}<input name="${common.name}" type="${f.type ?? 'text'}" value="${val}" ${f.list ? html`list="${f.list}"` : ''} maxlength="${f.max ?? 300}" placeholder="${f.ph ?? ''}" ${f.step ? html`step="${f.step}"` : ''} ${f.req ? 'required' : ''}>${f.hint ? html`<span class="hint">${f.hint}</span>` : ''}</label>`;
}
const getPath = (o, k) => k.split('.').reduce((a, p) => a?.[p], o);
function formTpl(fields, values) {
  return fields.map((f) => (Array.isArray(f) ? html`<div class="row2">${f.map((x) => fieldTpl(x, getPath(values, x.k)))}</div>` : fieldTpl(f, getPath(values, f.k))));
}
function readForm(form, fields) {
  const out = {};
  for (const f of fields.flat()) {
    const el = form.elements[f.k];
    if (!el) continue;
    let v = f.type === 'check' ? el.checked : el.value;
    if (f.type === 'yesno') v = v === 'si' ? true : v === 'no' ? false : null;
    const parts = f.k.split('.');
    if (parts.length === 2) { out[parts[0]] = out[parts[0]] ?? {}; out[parts[0]][parts[1]] = v; } else out[f.k] = v;
  }
  return out;
}

function formDrawer({ title, intro = '', fields, values = {}, submit = 'Guardar', onSubmit, onDelete = null, extra = '', wide = false, after = null }) {
  const drawer = openDrawer(html`${closeButton}<h3>${title}</h3>${intro ? html`<p class="hint">${intro}</p>` : ''}
    <form class="form" id="emg-f">${formTpl(fields, values)}${extra}
      <p class="form-error" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">${submit}</button>${onDelete ? html`<button class="btn danger" type="button" data-del>Eliminar</button>` : ''}</div></form>
    ${workerList()}`);
  if (wide) drawer.classList.add('wide');
  const form = $('#emg-f', drawer);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    $('.form-error', form).textContent = '';
    busy($('button[type=submit]', form), async () => {
      try { await onSubmit(readForm(form, fields), form); } catch (err) { $('.form-error', form).textContent = err.message; }
    });
  });
  $('[data-del]', form)?.addEventListener('click', onDelete);
  after?.(drawer, form);
  return drawer;
}

async function removeRow(entity, id, what) {
  if (!(await ask(`Se eliminará ${what}. Esta acción no se puede deshacer.`, { title: '¿Eliminar?', confirmLabel: 'Eliminar', danger: true }))) return;
  try { await api.del(`/api/emergency/${entity}/${id}`); closeDrawer(); toast('Eliminado.'); reload(); } catch (err) { showError(err); }
}
const saveRow = async (entity, existing, body, msg = 'Guardado.') => {
  if (existing) await api.put(`/api/emergency/${entity}/${existing.id}`, body);
  else await api.post(siteUrl(`/${entity}`), body);
  closeDrawer(); toast(msg); await reload();
};

// Sugerencias de nombres desde Personas (si el usuario puede verlas).
async function loadWorkers() {
  if (workers !== null || !can('people.read')) return;
  try { workers = (await api.get('/api/workers')).workers ?? []; } catch { workers = []; }
}
const workerList = () => html`<datalist id="emg-workers">${(workers ?? []).filter((w) => w.active !== 0 && (!w.site_id || w.site_id === ui.site)).map((w) => html`<option value="${w.full_name}">${w.job_title ?? ''}</option>`)}</datalist>`;

// ───────────── Sin plan ─────────────
function paintStart(el) {
  if (!edit()) {
    mount(el, html`<div class="panel emg-empty"><h2>Esta obra aún no tiene plan de emergencia</h2><p class="hint">Cuando prevención lo elabore, aquí verás la organización, las amenazas, los teléfonos de emergencia y los simulacros.</p></div>`);
    return;
  }
  mount(el, html`<div class="grid g2">
    <section class="panel"><h2>Crear el plan de emergencia de ${data.site.name}</h2>
      <p>El DS 44 (art. 19) exige un plan de gestión, reducción y respuesta ante emergencias para cada centro de trabajo, ensayado al menos una vez al año. Prevenzo lo arma contigo, paso a paso.</p>
      <form class="form" id="emg-init">
        <label>¿Qué se hace en esta obra?<input name="activity" maxlength="300" placeholder="Ej.: construcción de edificio de 8 pisos, bodega de distribución, faena minera"></label>
        <div class="row2"><label>Dotación aproximada<input name="headcount" type="number" min="0" max="100000"></label><label>Dirección<input name="address" maxlength="300" value="${data.site.address ?? ''}"></label></div>
        <label class="check"><input type="checkbox" name="hazmat"> Se almacenan o usan sustancias peligrosas (combustibles, gases, químicos)</label>
        <label class="check"><input type="checkbox" name="is_mining"> Es una faena minera (DS 132)</label>
        <label class="check"><input type="checkbox" name="underground"> Tiene trabajos subterráneos</label>
        <button class="btn primary" type="submit">Crear plan</button></form></section>
    <section class="panel"><h2>Qué queda listo al crearlo</h2><ul>
      <li>Las <b>5 amenazas obligatorias</b> de la guía SENAPRED (sismo, corte de agua, corte de energía, incendio estructural, robo o asalto) y el resto del catálogo para marcar.</li>
      <li><b>Planes de respuesta ACCEDER</b> con texto sugerido para cada amenaza, que puedes editar.</li>
      <li>Procedimientos de <b>evacuación y traslado de afectados</b>, <b>riesgo grave e inminente</b> (DS 44 art. 18) y <b>accidente grave o fatal</b>.</li>
      <li><b>Directorio</b> con SAMU 131, Bomberos 132, Carabineros 133, PDI 134 y el 600 42 000 22.</li>
      <li>Inventario de extintores con <b>calculadora del DS 594</b> y avisos de mantención.</li></ul></section></div>`);
  $('#emg-init', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    busy($('button', e.target), async () => {
      try {
        await api.post(siteUrl('/init'), { activity: f.activity.value, headcount: f.headcount.value, address: f.address.value, hazmat: f.hazmat.checked, is_mining: f.is_mining.checked, underground: f.underground.checked });
        toast('Plan creado. Revisa cada pestaña y completa los datos de tu obra.');
        ui.tab = 'resumen';
        await reload();
      } catch (err) { showError(err); }
    });
  });
}

// ───────────── Resumen ─────────────
function ring(p) {
  const c = p >= 85 ? 'var(--ok)' : p >= 60 ? 'var(--warn)' : 'var(--crit)';
  return html`<div class="emg-ring" style="--p:${p};--c:${c}"><div><b>${p}%</b><span>cumplimiento</span></div></div>`;
}

function paintResumen(el) {
  const p = data.plan;
  const st = data.status;
  const reasons = cat.revision_reasons;
  mount(el, html`
    <section class="panel emg-sec"><div class="emg-hero">${ring(st.score)}
      <div><div class="emg-meta">
        <div><b>Versión</b>${p.version}</div><div><b>Vigente desde</b>${fmtDate(p.valid_from)}</div>
        <div><b>Aprobado por</b>${p.approved_by_name ? html`${p.approved_by_name}${p.approved_by_role ? ` (${p.approved_by_role})` : ''} · ${fmtDate(p.approved_on)}` : html`<span style="color:var(--warn)">Pendiente</span>`}</div>
        <div><b>Próxima revisión</b>${st.next_review ? html`<span style="color:${st.reviewed_within_year ? 'inherit' : 'var(--crit)'}">${fmtDate(st.next_review)}</span>` : '—'}</div>
        <div><b>Último simulacro</b>${st.last_drill ? fmtDate(st.last_drill) : html`<span style="color:var(--crit)">Ninguno</span>`}</div>
        <div><b>Punto de encuentro</b>${p.meeting_point || html`<span style="color:var(--warn)">Sin definir</span>`}</div></div>
        ${edit() ? html`<div class="actions">${p.approved_by_name ? '' : html`<button class="btn primary small" type="button" id="emg-approve">✍️ Registrar aprobación</button>`}
          <button class="btn small" type="button" id="emg-rev">Registrar revisión</button><button class="btn small" type="button" id="emg-head">Editar datos de la obra</button></div>`
          : html`<p class="hint">Solo administración y prevención pueden modificar el plan.</p>`}</div></div></section>
    <div class="grid g2">
      <section class="panel"><h2>Cumplimiento normativo <b>${st.checks.filter((c) => c.state === 'ok').length}/${st.checks.length}</b></h2>
        <div class="emg-checks">${st.checks.map((c) => html`<button class="emg-check" type="button" data-go="${CHECK_TAB[c.key] ?? 'resumen'}" data-key="${c.key}">
          <span class="emg-ico ${CHECK[c.state][1]}" aria-hidden="true">${CHECK[c.state][2]}</span>
          <span><span class="t">${c.label}</span><br><span class="m">${c.detail}</span><br><span class="m">${c.norm}</span></span>
          <span class="pill ${CHECK[c.state][1]}">${CHECK[c.state][0]}</span></button>`)}</div></section>
      <div>
        <section class="panel emg-sec"><h2>Datos de la obra</h2><dl class="kv">
          <dt>Actividad</dt><dd>${p.activity || '—'}</dd><dt>Dotación</dt><dd>${p.headcount ?? '—'}</dd><dt>Turnos</dt><dd>${p.shifts || '—'}</dd>
          <dt>Dirección</dt><dd>${p.address || data.site.address || '—'}</dd><dt>Superficie</dt><dd>${p.surface_m2 ? `${p.surface_m2} m²` : '—'}</dd>
          <dt>Señal de alarma</dt><dd>${p.alarm_signal || '—'}</dd>
          <dt>Características</dt><dd>${[p.hazmat && 'Sustancias peligrosas', p.is_mining && 'Faena minera (DS 132)', p.underground && 'Trabajo subterráneo'].filter(Boolean).join(' · ') || '—'}</dd>
          <dt>Capacitación</dt><dd>${st.training.manual_on ? `Verificada el ${fmtDate(st.training.manual_on)}${p.training_note ? ` · ${p.training_note}` : ''}` : st.training.total ? `${st.training.trained} de ${st.training.total} trabajadores con charla de emergencia (2 años)` : 'Pendiente de verificar'}</dd></dl></section>
        <section class="panel"><h2>Historial de revisiones</h2>
          ${data.revisions.map((r) => html`<div class="emg-row"><span><b>v${r.version}</b> · ${reasons[r.reason] ?? r.reason}<br><span class="m">${fmtDate(r.revised_on)}${r.user_name ? ` · ${r.user_name}` : ''}${r.description ? ` · ${r.description}` : ''}</span>
            ${r.previous_approver ? html`<br><span class="m">Versión anterior aprobada por ${r.previous_approver}</span>` : ''}</span></div>`)}</section>
      </div></div>`);
  el.onclick = (e) => {
    const g = e.target.closest('[data-go]');
    if (!g) return;
    if (g.dataset.go !== 'resumen') { goTab(g.dataset.go); return; }
    if (!edit()) return;
    ({ plan: p.approved_by_name ? editHeader : approve, revision: () => addRevision() }[g.dataset.key] ?? editHeader)();
  };
  $('#emg-approve', el)?.addEventListener('click', (e) => { e.stopPropagation(); approve(); });
  $('#emg-rev', el)?.addEventListener('click', (e) => { e.stopPropagation(); addRevision(); });
  $('#emg-head', el)?.addEventListener('click', (e) => { e.stopPropagation(); editHeader(); });
}

function approve() {
  formDrawer({
    title: 'Aprobación del plan', intro: `Versión ${data.plan.version}. El plan lo aprueba el representante legal de la empresa; esta constancia queda en el informe impreso, donde puede firmarlo.`,
    fields: [{ k: 'approved_by_name', label: 'Nombre del representante legal', req: true, max: 120 }, [{ k: 'approved_by_role', label: 'Cargo', ph: 'Gerente general', max: 120 }, { k: 'approved_on', label: 'Fecha de aprobación', type: 'date', req: true }]],
    values: { approved_on: todayISO(), approved_by_name: data.revisions.find((r) => r.previous_approver)?.previous_approver?.replace(/\s*\(.*$/, '') ?? '' },
    submit: 'Registrar aprobación',
    onSubmit: async (b) => { await api.post(siteUrl('/approve'), b); closeDrawer(); toast('Aprobación registrada.'); await reload(); },
  });
}

function addRevision(preset = {}) {
  const reasons = Object.entries(cat.revision_reasons).filter(([k]) => k !== 'inicial');
  formDrawer({
    title: 'Registrar revisión del plan', intro: 'Revisa el plan cada año, al cambiar procesos, instalaciones o dotación, después de cada simulacro o emergencia real, y cuando se constate un riesgo grave e inminente (DS 44 art. 19). Se crea una nueva versión que debe volver a aprobarse.',
    fields: [{ k: 'reason', label: 'Motivo', type: 'select', options: reasons, req: true }, { k: 'revised_on', label: 'Fecha', type: 'date', req: true }, { k: 'description', label: 'Qué se cambió', type: 'textarea', max: 1000, ph: 'Ej.: se agrega la escalera norte como vía de evacuación' }],
    values: { revised_on: todayISO(), reason: 'anual', ...preset },
    submit: 'Registrar revisión',
    onSubmit: async (b) => {
      const r = await api.post(siteUrl('/revisions'), { ...b, drill_id: preset.drill_id });
      closeDrawer(); toast(`Revisión registrada: versión ${r.version}. Recuerda informar los cambios a los trabajadores y al Comité Paritario.`); await reload();
    },
  });
}

function editHeader() {
  const p = data.plan;
  formDrawer({
    title: 'Datos de la obra', intro: 'Estos datos salen en el informe y en la ficha de emergencia para el muro.',
    fields: [
      { k: 'activity', label: 'Actividad', max: 300 }, [{ k: 'headcount', label: 'Dotación', type: 'number' }, { k: 'shifts', label: 'Turnos', max: 120, ph: 'Ej.: día 08:00-18:00' }],
      { k: 'address', label: 'Dirección', max: 300 }, [{ k: 'surface_m2', label: 'Superficie a proteger (m²)', type: 'number', step: 'any' }, { k: 'valid_from', label: 'Vigente desde', type: 'date' }],
      { k: 'meeting_point', label: 'Punto de encuentro (zona de seguridad)', max: 300, ph: 'Ej.: estacionamiento norte, frente a portería' },
      { k: 'alarm_signal', label: 'Señal de alarma de evacuación', max: 200, ph: 'Ej.: sirena continua de 1 minuto o 3 toques largos de pito' },
      { k: 'hazmat', label: 'Se almacenan o usan sustancias peligrosas (DS 594 art. 42)', type: 'check' },
      { k: 'is_mining', label: 'Faena minera (DS 132)', type: 'check' }, { k: 'underground', label: 'Trabajos subterráneos (exige brigada de rescate minero)', type: 'check' },
      [{ k: 'training_verified_on', label: 'Capacitación en emergencias verificada el', type: 'date', hint: 'Si todo el personal fue informado y capacitado en el plan y en el uso de extintores (DS 44 arts. 15-16, DS 594 art. 48).' }, { k: 'training_note', label: 'Evidencia', max: 300, ph: 'Ej.: registro de capacitación del organismo administrador' }],
      { k: 'notes', label: 'Notas', type: 'textarea', max: 3000 },
    ],
    values: p,
    onSubmit: async (b) => { await api.put(siteUrl('/plan'), b); closeDrawer(); toast('Datos guardados.'); await reload(); },
  });
}

// ───────────── Organización ─────────────
const BRIGADES = ['brigada_incendio', 'brigada_primeros_auxilios', 'brigada_evacuacion', 'brigada_comunicaciones'];
const BRIGADE_HINT = {
  brigada_incendio: 'Usa extintores y red húmeda en amagos, corta energía y gas, recibe a Bomberos.',
  brigada_primeros_auxilios: 'Atiende a lesionados, usa el botiquín y el DEA, coordina el traslado.',
  brigada_evacuacion: 'Guía la salida por las vías señalizadas, revisa que no quede nadie y hace el conteo.',
  brigada_comunicaciones: 'Llama a los servicios externos, mantiene el contacto por radio e informa a la jefatura.',
  brigada_rescate: 'Rescate en interior mina, refugios y autorrescatadores (DS 132 arts. 75 y 100).',
};

async function paintOrg(el) {
  await loadWorkers();
  const roles = data.roles;
  const by = (k) => roles.filter((r) => r.kind === k);
  const person = (r) => html`<div class="emg-row"><span><b>${r.name}</b>${r.role_title ? html` · <span class="m">${r.role_title}</span>` : ''}<br>
    <span class="m">${[r.area, r.phone, r.trained_on ? `capacitado ${fmtDate(r.trained_on)}` : ''].filter(Boolean).join(' · ') || 'Sin datos de contacto'}</span></span>
    ${edit() ? html`<span class="r"><button class="btn small" type="button" data-role="${r.id}">Editar</button></span>` : ''}</div>`;
  const addBtn = (kind, label = '+ Agregar') => (edit() ? html`<button class="btn small" type="button" data-add-role="${kind}">${label}</button>` : '');
  const main = (k, title) => {
    const r = by(k)[0];
    return html`<div class="emg-person ${k === 'coordinador' ? 'main' : ''}"><h4>${title}</h4>${r ? html`<div class="n">${r.name}</div><div class="hint">${r.role_title ?? ''}</div><div>${tel(r.phone)}</div>
      ${edit() ? html`<button class="btn small" type="button" data-role="${r.id}" style="margin-top:8px">Editar</button>` : ''}` : html`<p class="hint">Sin asignar.</p>${addBtn(k, 'Asignar')}`}</div>`;
  };
  const brigades = [...BRIGADES, ...(data.plan.is_mining || data.plan.underground || by('brigada_rescate').length ? ['brigada_rescate'] : [])];
  mount(el, html`
    <section class="emg-sec"><h3>Coordinación de la emergencia</h3>
      <div class="emg-cards">${main('coordinador', 'Coordinador(a) de emergencia')}${main('suplente', 'Suplente')}</div>
      <p class="hint">El coordinador dirige la respuesta, decide la evacuación y es el enlace con Bomberos, SAMU y Carabineros. El suplente lo reemplaza en su ausencia y en otros turnos.</p></section>
    <section class="panel emg-sec"><h2>Comité de emergencia (CGRD) ${addBtn('comite')}</h2>
      <p class="hint">Según la guía SENAPRED, el Comité para la Gestión del Riesgo de Desastres se escala con el tamaño: gerencia o representante, jefe de obra o faena, recursos humanos, prevención, Comité Paritario o Delegado de SST, sindicato, jefe de emergencia y apoyos externos.</p>
      ${by('comite').length ? by('comite').map(person) : html`<p class="hint">Sin integrantes.</p>`}</section>
    <section class="emg-sec"><h3>Brigadas</h3><div class="emg-cards">${brigades.map((k) => html`<div class="panel"><h2>${cat.role_kinds[k]} ${addBtn(k)}</h2>
      <p class="hint">${BRIGADE_HINT[k]}</p>${by(k).length ? by(k).map(person) : html`<p class="pill ${k === 'brigada_rescate' && data.plan.underground ? 'crit' : 'warn'}">Sin integrantes</p>`}</div>`)}</div></section>
    <section class="panel"><h2>Líderes por área o piso ${addBtn('lider_area')}</h2>
      <p class="hint">Cada área, piso o frente de trabajo tiene un líder que guía la evacuación de su gente y la cuenta en el punto de encuentro.</p>
      ${by('lider_area').length ? by('lider_area').map(person) : html`<p class="hint">Sin líderes asignados.</p>`}</section>`);
  el.onclick = (e) => {
    const a = e.target.closest('[data-add-role]');
    if (a) { roleForm(null, a.dataset.addRole); return; }
    const r = e.target.closest('[data-role]');
    if (r) roleForm(roles.find((x) => x.id === r.dataset.role));
  };
}

function roleForm(r, kind) {
  const k = r?.kind ?? kind;
  const committee = k === 'comite';
  formDrawer({
    title: r ? 'Editar integrante' : `Agregar: ${cat.role_kinds[k]}`,
    fields: [
      { k: 'kind', label: 'Rol', type: 'select', options: Object.entries(cat.role_kinds), req: true },
      { k: 'name', label: 'Nombre', req: true, max: 120, list: 'emg-workers', ph: workers?.length ? 'Escribe o elige de Personas' : '' },
      [{ k: 'role_title', label: committee ? 'Rol en el comité' : 'Cargo o función', max: 120, list: committee ? 'emg-cgrd' : undefined }, { k: 'phone', label: 'Teléfono', type: 'tel', max: 40, ph: '+56 9 ...' }],
      [{ k: 'area', label: 'Área, piso o turno', max: 120 }, { k: 'trained_on', label: 'Capacitado el', type: 'date' }],
      { k: 'notes', label: 'Notas', type: 'textarea', rows: 2, max: 500 },
    ],
    values: r ?? { kind: k },
    extra: html`<datalist id="emg-cgrd">${['Gerencia o representante de la empresa', 'Jefe de obra o faena', 'Recursos humanos', 'Prevención de riesgos', 'Comité Paritario o Delegado de SST', 'Representante del sindicato', 'Jefe de emergencia', 'Apoyo externo'].map((x) => html`<option value="${x}"></option>`)}</datalist>`,
    onSubmit: (b) => saveRow('roles', r, b),
    onDelete: r ? () => removeRow('roles', r.id, `a ${r.name}`) : null,
  });
}

// ───────────── Amenazas, respuesta y plan de acción ─────────────
function paintThreats(el) {
  const p = data.plan;
  const groups = Object.entries(cat.threat_groups).filter(([g]) => g !== 'mineria' || p.is_mining || p.underground || data.threats.some((t) => t.grp === 'mineria' && t.selected));
  const custom = data.threats.filter((t) => t.custom);
  const row = (t) => html`<div class="emg-threat ${t.selected ? '' : 'off'}">
    <input type="checkbox" data-sel="${t.id}" ${t.selected ? 'checked' : ''} ${t.mandatory || !edit() ? 'disabled' : ''} aria-label="Aplica ${t.name}">
    <span class="nm"><b>${t.name}</b>${t.mandatory ? html` <span class="pill info">obligatoria</span>` : ''}${t.notes ? html`<br><span class="hint">${t.notes}</span>` : ''}</span>
    <span class="sel"><select data-like="${t.id}" aria-label="Probabilidad" ${edit() && t.selected ? '' : 'disabled'}>${LIKE.map(([v, l]) => html`<option value="${v}" ${String(t.likelihood ?? '') === v ? 'selected' : ''}>${v ? `Prob. ${l.toLowerCase()}` : 'Probabilidad'}</option>`)}</select>
      <select data-imp="${t.id}" aria-label="Impacto" ${edit() && t.selected ? '' : 'disabled'}>${IMPACT.map(([v, l]) => html`<option value="${v}" ${String(t.impact ?? '') === v ? 'selected' : ''}>${v ? `Impacto ${l.toLowerCase()}` : 'Impacto'}</option>`)}</select></span>
    <span>${t.selected && t.priority ? html`<span class="pill ${PRIORITY[t.priority]}">Prioridad ${t.priority}</span>` : ''}</span>
    <span>${t.selected ? html`<button class="btn small" type="button" data-resp="${t.id}">Plan de respuesta</button>` : ''}</span></div>`;
  const ans = p.checklist ?? {};
  mount(el, html`
    <section class="panel emg-sec"><h2>Diagnóstico: amenazas de la obra ${edit() ? html`<button class="btn small" type="button" id="emg-add-threat">+ Otra amenaza</button>` : ''}</h2>
      <p class="hint">Marca las amenazas que pueden afectar a esta obra y califica su probabilidad e impacto: así se priorizan (vida y salud primero, luego estructuras, continuidad y factibilidad). Las 5 obligatorias de la guía SENAPRED no se pueden quitar. Considera también los riesgos altos de tu matriz IPER.</p>
      ${groups.map(([g, label]) => {
        const list = data.threats.filter((t) => t.grp === g);
        return list.length ? html`<h4 style="margin:14px 0 4px">${label}</h4>${list.map(row)}` : '';
      })}
      ${custom.length ? html`<h4 style="margin:14px 0 4px">Otras amenazas de la obra</h4>${custom.map(row)}` : ''}</section>
    <section class="panel emg-sec"><h2>Procedimientos generales</h2>
      ${cat.procedures.map(([k, l]) => html`<div class="emg-row"><span><b>${l}</b><br><span class="m">${(p.procedures[k] ?? '').slice(0, 160)}…</span></span><span class="r"><button class="btn small" type="button" data-proc="${k}">${edit() ? 'Ver y editar' : 'Ver'}</button></span></div>`)}</section>
    <section class="panel emg-sec"><h2>Lista de verificación de recursos y vulnerabilidades</h2>
      <p class="hint">Cada "No" es una vulnerabilidad: genera una medida en el plan de acción.</p>
      <form id="emg-chk">${cat.checklist.map(([k, q]) => html`<div class="emg-q"><span>${q}</span><div class="seg" role="radiogroup" aria-label="${q}">
        ${[['si', 'Sí'], ['no', 'No'], ['na', 'No aplica']].map(([v, l]) => html`<label class="${v === 'no' ? 'no' : ''}"><input type="radio" name="${k}" value="${v}" ${ans[k] === v ? 'checked' : ''} ${edit() ? '' : 'disabled'}>${l}</label>`)}</div></div>`)}
      ${edit() ? html`<div class="actions" style="margin-top:12px"><button class="btn primary" type="submit">Guardar respuestas</button><button class="btn" type="button" id="emg-gen">Crear medidas para los "No"</button></div>` : ''}</form></section>
    <section class="panel"><h2>Plan de acción de reducción del riesgo ${edit() ? html`<button class="btn small" type="button" id="emg-add-act">+ Medida</button>` : ''}</h2>
      ${data.actions.length ? data.actions.map((a) => html`<div class="emg-row"><span><b>${a.measure}</b><br><span class="m">${[threatName(a.threat_key), a.owner ? `Resp.: ${a.owner}` : '', a.due_on ? `Plazo ${fmtDate(a.due_on)}` : 'Sin plazo', a.budget ? 'Requiere presupuesto' : '', a.source === 'simulacro' ? 'Mejora de simulacro' : a.source === 'checklist' ? 'De la lista de verificación' : ''].filter(Boolean).join(' · ')}</span></span>
        <span class="r"><span class="pill ${PRIORITY[a.priority]}">${a.priority}</span>${a.overdue ? html`<span class="pill crit">Vencida</span>` : html`<span class="pill ${ACTION_ST[a.status][1]}">${ACTION_ST[a.status][0]}</span>`}${edit() ? html`<button class="btn small" type="button" data-act="${a.id}">Editar</button>` : ''}</span></div>`)
        : html`<p class="hint">Sin medidas. Agrega las acciones para reducir las amenazas priorizadas: medida, responsable, plazo y si requiere presupuesto.</p>`}</section>`);

  el.onchange = async (e) => {
    const s = e.target.closest('[data-sel]');
    const l = e.target.closest('[data-like]');
    const i = e.target.closest('[data-imp]');
    try {
      if (s) await api.put(`/api/emergency/threats/${s.dataset.sel}`, { selected: s.checked });
      else if (l) await api.put(`/api/emergency/threats/${l.dataset.like}`, { likelihood: l.value });
      else if (i) await api.put(`/api/emergency/threats/${i.dataset.imp}`, { impact: i.value });
      else return;
      await reload();
    } catch (err) { showError(err); reload(); }
  };
  el.onclick = (e) => {
    const r = e.target.closest('[data-resp]');
    if (r) { responseDrawer(data.threats.find((t) => t.id === r.dataset.resp)); return; }
    const pr = e.target.closest('[data-proc]');
    if (pr) { procedureDrawer(pr.dataset.proc); return; }
    const a = e.target.closest('[data-act]');
    if (a) { actionForm(data.actions.find((x) => x.id === a.dataset.act)); return; }
    if (e.target.closest('#emg-add-act')) actionForm(null);
    else if (e.target.closest('#emg-add-threat')) customThreat();
    else if (e.target.closest('#emg-gen')) {
      busy(e.target, async () => {
        try {
          await api.put(siteUrl('/plan'), { checklist: checklistValues(el) });
          const r2 = await api.post(siteUrl('/checklist/actions'), {});
          toast(r2.created ? `Se crearon ${r2.created} medida(s). Asigna responsable y plazo.` : 'No hay respuestas "No" nuevas.');
          await reload();
        } catch (err) { showError(err); }
      });
    }
  };
  $('#emg-chk', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put(siteUrl('/plan'), { checklist: checklistValues(el) }); toast('Respuestas guardadas.'); await reload(); } catch (err) { showError(err); }
  });
}
const checklistValues = (el) => Object.fromEntries(cat.checklist.map(([k]) => [k, $(`input[name="${k}"]:checked`, el)?.value ?? null]));

function responseDrawer(t) {
  const fields = cat.acceder.map(([k, l]) => ({ k: `response.${k}`, label: l, type: 'textarea', rows: k === 'instrucciones' ? 6 : 4, max: 6000 }));
  const hint = { instrucciones: 'Lo que cualquier trabajador debe hacer. Sale en la ficha para el muro (sismo e incendio).' };
  const drawer = openDrawer(html`${closeButton}<h3>${t.name}</h3>
    <p class="hint">Plan de respuesta según la metodología ACCEDER de la guía SENAPRED: Alerta, Alarma, Comunicaciones, Coordinación, Evaluación primaria, Decisiones, Evaluación secundaria y Readecuación. El texto sugerido es un punto de partida: ajústalo a tu obra.</p>
    <form class="form emg-acc" id="emg-resp">${fields.map((f) => html`${fieldTpl({ ...f, hint: hint[f.k.split('.')[1]] }, t.response[f.k.split('.')[1]])}`)}
      ${fieldTpl({ k: 'notes', label: 'Observaciones del diagnóstico', type: 'textarea', rows: 2, max: 1000 }, t.notes)}
      ${fieldTpl({ k: 'history', label: 'Antecedentes (eventos anteriores en la obra o la zona)', type: 'textarea', rows: 2, max: 1000 }, t.history)}
      <p class="form-error" role="alert"></p>
      ${edit() ? html`<div class="actions"><button class="btn primary" type="submit">Guardar</button>
        <button class="btn" type="button" data-ai>${data.ai ? '✨ Proponer con IA' : '💡 Usar texto sugerido'}</button>
        ${t.custom ? html`<button class="btn danger" type="button" data-del>Eliminar amenaza</button>` : ''}</div>` : ''}</form>`);
  drawer.classList.add('wide');
  const form = $('#emg-resp', drawer);
  if (!edit()) $$('textarea', form).forEach((x) => { x.readOnly = true; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const b = readForm(form, [...fields, { k: 'notes' }, { k: 'history' }]);
    busy($('button[type=submit]', form), async () => {
      try { await api.put(`/api/emergency/threats/${t.id}`, b); closeDrawer(); toast('Plan de respuesta guardado.'); await reload(); } catch (err) { $('.form-error', form).textContent = err.message; }
    });
  });
  $('[data-ai]', form)?.addEventListener('click', (e) => busy(e.target, async () => {
    if (!data.ai && !(await ask('Se reemplazará el texto del formulario por el texto sugerido de Prevenzo. No se guarda hasta que presiones Guardar.', { title: 'Usar texto sugerido', confirmLabel: 'Reemplazar' }))) return;
    try {
      const r = await api.post(`/api/emergency/threats/${t.id}/ai`, {});
      for (const [k] of cat.acceder) { const ta = form.elements[`response.${k}`]; if (ta && r.response[k]) ta.value = r.response[k]; }
      toast(r.engine === 'ia' ? 'Propuesta lista. Revísala y ajústala antes de guardar.' : 'Texto sugerido cargado. Revísalo y guarda.');
    } catch (err) { showError(err); }
  }));
  $('[data-del]', form)?.addEventListener('click', () => removeRow('threats', t.id, `la amenaza "${t.name}" y su plan de respuesta`));
}

function procedureDrawer(k) {
  const label = cat.procedures.find(([x]) => x === k)[1];
  const intro = { evacuacion: 'Incluye las zonas de seguridad, el conteo de personas y el traslado de afectados (DS 44 art. 19).', riesgo_grave: 'DS 44 art. 18: informar, suspender, evacuar y avisar a la Inspección del Trabajo.', accidente_grave: 'Suspender la faena, avisar al 600 42 000 22 y enviar la DIAT indicando que es grave.' }[k];
  if (!edit()) {
    openDrawer(html`${closeButton}<h3>${label}</h3><p class="hint">${intro}</p><div style="white-space:pre-line">${data.plan.procedures[k]}</div>`);
    return;
  }
  formDrawer({
    title: label, intro, wide: true,
    fields: [{ k: `procedures.${k}`, label: 'Procedimiento', type: 'textarea', rows: 16, max: 8000 }],
    values: { procedures: data.plan.procedures },
    onSubmit: async (b) => { await api.put(siteUrl('/plan'), b); closeDrawer(); toast('Procedimiento guardado.'); await reload(); },
  });
}

function customThreat() {
  formDrawer({
    title: 'Otra amenaza', intro: 'Agrega una amenaza propia de tu obra (por ejemplo, caída de grúa, colapso de excavación o falla de represa). Parte con un plan de respuesta genérico que puedes completar.',
    fields: [{ k: 'name', label: 'Nombre de la amenaza', req: true, max: 120 }, [{ k: 'likelihood', label: 'Probabilidad', type: 'select', options: LIKE }, { k: 'impact', label: 'Impacto', type: 'select', options: IMPACT }], { k: 'notes', label: 'Observaciones', type: 'textarea', rows: 2, max: 1000 }],
    onSubmit: (b) => saveRow('threats', null, b, 'Amenaza agregada. Completa su plan de respuesta.'),
  });
}

function actionForm(a) {
  const threats = [['', 'Sin amenaza específica'], ...data.threats.filter((t) => t.selected).map((t) => [t.threat_key, t.name])];
  formDrawer({
    title: a ? 'Editar medida' : 'Nueva medida de reducción',
    fields: [
      { k: 'measure', label: 'Medida', type: 'textarea', rows: 2, req: true, max: 500 },
      [{ k: 'threat_key', label: 'Amenaza', type: 'select', options: threats }, { k: 'priority', label: 'Prioridad', type: 'select', options: [['alta', 'Alta'], ['media', 'Media'], ['baja', 'Baja']] }],
      [{ k: 'owner', label: 'Responsable', max: 120, list: 'emg-workers' }, { k: 'status', label: 'Estado', type: 'select', options: Object.entries(ACTION_ST).map(([k, [l]]) => [k, l]) }],
      [{ k: 'start_on', label: 'Inicio', type: 'date' }, { k: 'due_on', label: 'Plazo', type: 'date' }],
      { k: 'budget', label: 'Requiere presupuesto', type: 'check' },
      { k: 'verification', label: 'Cómo se verifica', max: 500, ph: 'Ej.: foto de la señalética instalada' },
    ],
    values: a ?? { priority: 'media', status: 'pendiente', start_on: todayISO() },
    onSubmit: (b) => saveRow('actions', a, b),
    onDelete: a ? () => removeRow('actions', a.id, 'esta medida') : null,
  });
}

// ───────────── Recursos y extintores ─────────────
function calcLocal(surface) {
  const s = Number(String(surface).replace(',', '.'));
  if (!Number.isFinite(s) || s <= 0) return null;
  const ext = data.resources.filter((r) => r.kind === 'extintor' && r.active);
  const rating = (p) => Number(/(\d+)\s*A/i.exec(String(p ?? ''))?.[1] ?? 0);
  const cover = (p) => [...cat.ext_table].reverse().find((t) => rating(p) >= t.rating)?.coverage ?? 0;
  const rows = cat.ext_table.map((t) => ({ ...t, required: Math.ceil(s / t.coverage), registered: ext.filter((e) => rating(e.details.potential) >= t.rating).length }));
  const covered = ext.reduce((n, e) => n + cover(e.details.potential), 0);
  return { surface: s, rows, covered, enough: covered >= s, registered: ext.length };
}
function calcTpl(c) {
  if (!c) return html`<p class="hint">Ingresa la superficie para calcular.</p>`;
  return html`<div style="overflow-x:auto"><table><thead><tr><th>Potencial</th><th>Cubre hasta</th><th>Traslado máx.</th><th>Mínimo</th><th>Tienes (≥)</th></tr></thead>
    <tbody>${c.rows.map((r) => html`<tr><td><b>${r.potential}</b></td><td>${r.coverage} m²</td><td>${r.distance} m</td><td><b>${r.required}</b></td><td>${r.registered}</td></tr>`)}</tbody></table></div>
    <p class="hint">"Mínimo": cuántos extintores de ese potencial necesitas si todos fueran de ese tipo. "Tienes": extintores registrados de ese potencial o mayor.</p>
    <div class="emg-verdict ${c.enough ? 'ok' : 'crit'}">${c.enough ? '✓' : '✕'} Tus ${c.registered} extintor(es) activos cubren ${c.covered} m² de ${c.surface} m²${c.enough ? '.' : `: faltan ${Math.ceil(c.surface - c.covered)} m² por cubrir.`}</div>`;
}

function paintResources(el) {
  const res = data.resources;
  const ext = res.filter((r) => r.kind === 'extintor');
  const activeExt = ext.filter((r) => r.active);
  const other = res.filter((r) => r.kind !== 'extintor');
  const overdue = activeExt.filter((r) => r.state === 'vencido' || r.state === 'sin_fecha').length;
  const soon = activeExt.filter((r) => r.state === 'por_vencer').length;
  const calc = calcLocal(data.plan.surface_m2);
  const extRow = (r) => html`<div class="emg-row" style="${r.active ? '' : 'opacity:.6'}"><span><b>${r.code || 'Sin código'}</b> · ${r.location || 'Sin ubicación'}${r.active ? '' : ' · inactivo'}<br>
      <span class="m">${[cat.ext_agents[r.details.agent] ?? '', r.details.potential, r.details.capacity_kg ? `${r.details.capacity_kg} kg` : '', r.details.service_company].filter(Boolean).join(' · ') || 'Sin detalle'}</span><br>
      <span class="m">Última mantención: ${fmtDate(r.last_service)} · Próxima: <b>${fmtDate(r.next_service)}</b>${r.days_left !== null ? ` (${r.days_left < 0 ? `venció hace ${-r.days_left} d` : `en ${r.days_left} d`})` : ''}</span>
      <span class="emg-pills">${r.details.height_ok === 0 ? html`<span class="pill crit">sobre 1,30 m</span>` : ''}${r.details.signage_ok === 0 ? html`<span class="pill crit">sin señalizar</span>` : ''}${r.details.accessible_ok === 0 ? html`<span class="pill crit">obstruido</span>` : ''}</span></span>
    <span class="r"><span class="pill ${RES_STATE[r.state][1]}">${RES_STATE[r.state][0]}</span>${edit() ? html`<button class="btn small" type="button" data-svc="${r.id}">Registrar mantención</button><button class="btn small" type="button" data-res="${r.id}">Editar</button>` : ''}</span></div>`;
  const kinds = [...new Set(other.map((r) => r.kind))];
  mount(el, html`
    <div class="emg-kpis">
      <div class="panel"><b>${activeExt.length}</b><span>extintores activos</span></div>
      <div class="panel ${overdue ? 'crit' : 'ok'}"><b>${overdue}</b><span>vencidos o sin fecha</span></div>
      <div class="panel ${soon ? 'warn' : 'ok'}"><b>${soon}</b><span>vencen en 30 días</span></div>
      <div class="panel ${calc ? (calc.enough ? 'ok' : 'crit') : ''}"><b>${calc ? (calc.enough ? 'Sí' : 'No') : '—'}</b><span>cubren la superficie</span></div></div>
    <div class="grid g2">
      <section class="panel"><h2>Extintores ${edit() ? html`<button class="btn small primary" type="button" data-new="extintor">+ Extintor</button>` : ''}</h2>
        <p class="hint">DS 594: a 1,30 m o menos del suelo (a la base), señalizados, a mano y sin obstáculos; mantención anual por un servicio técnico, anotada en la etiqueta. Todo el personal debe saber usarlos. Mientras uno está en mantención, deja otro en su lugar.</p>
        ${ext.length ? ext.map(extRow) : html`<p class="hint">Sin extintores registrados.</p>`}</section>
      <section class="panel emg-calc"><h2>Calculadora DS 594 art. 46</h2>
        <form class="form" id="emg-calc" style="margin-top:0"><div class="row2"><label>Superficie a proteger (m²)<input name="surface" type="number" min="1" step="any" value="${data.plan.surface_m2 ?? ''}"></label>
          <span style="align-self:end" class="actions"><button class="btn" type="submit">Calcular</button>${edit() ? html`<button class="btn small" type="button" id="emg-save-surf">Guardar en el plan</button>` : ''}</span></div></form>
        <div id="emg-calc-out">${calcTpl(calc)}</div>
        <p class="hint">N° de extintores = superficie ÷ superficie máxima por extintor, redondeado hacia arriba. Riesgo de clase B: potencial mínimo 10B (40B donde se almacenan combustibles). Distribúyelos para que nadie camine más que la distancia máxima de traslado.</p></section></div>
    <section class="panel" style="margin-top:16px"><h2>Otros recursos para emergencias ${edit() ? html`<button class="btn small" type="button" data-new="otro">+ Recurso</button>` : ''}</h2>
      <p class="hint">Salidas y vías de evacuación señalizadas y sin obstáculos, con puertas que abren hacia afuera (DS 594 art. 37); zonas de seguridad, punto de encuentro, alarmas, luces de emergencia, botiquines, camillas, DEA, duchas, lavaojos y kits antiderrame.</p>
      ${kinds.length ? kinds.map((k) => html`<h4 style="margin:12px 0 2px">${cat.resource_kinds[k]}</h4>${other.filter((r) => r.kind === k).map((r) => html`<div class="emg-row" style="${r.active ? '' : 'opacity:.6'}"><span><b>${r.code || cat.resource_kinds[k]}</b> · ${r.location || 'Sin ubicación'}<br>
        <span class="m">${[r.details.quantity ? `Cantidad: ${r.details.quantity}` : '', r.details.capacity, r.details.notes, r.next_service ? `Próximo control ${fmtDate(r.next_service)}` : ''].filter(Boolean).join(' · ') || '—'}</span></span>
        <span class="r">${r.next_service ? html`<span class="pill ${RES_STATE[r.state][1]}">${RES_STATE[r.state][0]}</span>` : ''}${edit() ? html`<button class="btn small" type="button" data-res="${r.id}">Editar</button>` : ''}</span></div>`)}`)
        : html`<p class="hint">Sin recursos registrados. Empieza por el punto de encuentro, las salidas de emergencia y los botiquines.</p>`}</section>`);
  const out = $('#emg-calc-out', el);
  $('#emg-calc', el).addEventListener('submit', (e) => { e.preventDefault(); mount(out, calcTpl(calcLocal(e.target.elements.surface.value))); });
  $('#emg-calc', el).addEventListener('input', (e) => { mount(out, calcTpl(calcLocal(e.target.form.elements.surface.value))); });
  $('#emg-save-surf', el)?.addEventListener('click', async (e) => {
    try { await busy(e.target, () => api.put(siteUrl('/plan'), { surface_m2: $('#emg-calc', el).elements.surface.value })); toast('Superficie guardada.'); await reload(); } catch (err) { showError(err); }
  });
  el.onclick = (e) => {
    const n = e.target.closest('[data-new]');
    if (n) { resourceForm(null, n.dataset.new === 'extintor' ? 'extintor' : 'punto_encuentro'); return; }
    const r = e.target.closest('[data-res]');
    if (r) { resourceForm(res.find((x) => x.id === r.dataset.res)); return; }
    const s = e.target.closest('[data-svc]');
    if (s) serviceForm(res.find((x) => x.id === s.dataset.svc));
  };
}

function resourceForm(r, kind) {
  const k = r?.kind ?? kind;
  const isExt = k === 'extintor';
  const kinds = Object.entries(cat.resource_kinds).filter(([x]) => (isExt ? x === 'extintor' : x !== 'extintor'));
  const fields = isExt ? [
    [{ k: 'code', label: 'Código o N° de serie', max: 40, ph: 'EXT-01' }, { k: 'location', label: 'Ubicación', max: 200, ph: 'Ej.: acceso bodega, piso 2' }],
    [{ k: 'details.agent', label: 'Agente', type: 'select', options: [['', 'Elige'], ...Object.entries(cat.ext_agents)] }, { k: 'details.potential', label: 'Potencial de extinción (rótulo)', max: 30, ph: '4A:20B:C', list: 'emg-pot' }],
    [{ k: 'details.capacity_kg', label: 'Capacidad (kg)', type: 'number', step: 'any' }, { k: 'details.service_company', label: 'Empresa de servicio técnico', max: 120 }],
    [{ k: 'last_service', label: 'Última mantención', type: 'date' }, { k: 'next_service', label: 'Próxima mantención', type: 'date', hint: 'Si la dejas vacía, se calcula a 12 meses.' }],
    [{ k: 'details.height_ok', label: 'Altura ≤ 1,30 m', type: 'yesno' }, { k: 'details.signage_ok', label: 'Señalizado', type: 'yesno' }],
    [{ k: 'details.accessible_ok', label: 'Accesible, sin obstáculos', type: 'yesno' }, { k: 'details.certification', label: 'Certificación', max: 80, ph: 'Sello o N° de certificado' }],
    { k: 'details.notes', label: 'Notas', type: 'textarea', rows: 2, max: 300 },
    { k: 'active', label: 'Activo (desmarca si se dio de baja)', type: 'check' },
  ] : [
    { k: 'kind', label: 'Tipo de recurso', type: 'select', options: kinds, req: true },
    [{ k: 'code', label: 'Código o nombre', max: 40 }, { k: 'location', label: 'Ubicación', max: 200 }],
    [{ k: 'details.quantity', label: 'Cantidad', type: 'number' }, { k: 'details.capacity', label: 'Capacidad o detalle', max: 80, ph: 'Ej.: 120 personas' }],
    [{ k: 'last_service', label: 'Última revisión', type: 'date' }, { k: 'next_service', label: 'Próxima revisión', type: 'date' }],
    [{ k: 'lat', label: 'Latitud (opcional)', type: 'number', step: 'any' }, { k: 'lon', label: 'Longitud (opcional)', type: 'number', step: 'any' }],
    { k: 'details.notes', label: 'Notas', type: 'textarea', rows: 2, max: 500 },
    { k: 'active', label: 'Activo', type: 'check' },
  ];
  formDrawer({
    title: r ? `Editar ${cat.resource_kinds[k].toLowerCase()}` : isExt ? 'Nuevo extintor' : 'Nuevo recurso',
    fields, values: r ?? { kind: k, active: 1 },
    extra: html`<datalist id="emg-pot">${['4A:20B:C', '6A:40B:C', '10A:60B:C', '10A:80B:C', '20A:120B:C', '5B:C', '10B:C', '2A:K'].map((x) => html`<option value="${x}"></option>`)}</datalist>`,
    onSubmit: (b) => saveRow('resources', r, isExt ? { ...b, kind: 'extintor' } : b),
    onDelete: r ? () => removeRow('resources', r.id, `el recurso ${r.code || cat.resource_kinds[k]}`) : null,
  });
}

function serviceForm(r) {
  formDrawer({
    title: `Mantención de ${r.code || 'extintor'}`, intro: 'Registra la mantención anual hecha por el servicio técnico. La próxima queda a 12 meses si no indicas otra fecha.',
    fields: [[{ k: 'service_on', label: 'Fecha de la mantención', type: 'date', req: true }, { k: 'next_service', label: 'Próxima (opcional)', type: 'date' }], { k: 'service_company', label: 'Empresa de servicio técnico', max: 120 }],
    values: { service_on: todayISO(), service_company: r.details.service_company ?? '' },
    submit: 'Registrar',
    onSubmit: async (b) => { const x = await api.post(`/api/emergency/resources/${r.id}/service`, b); closeDrawer(); toast(`Mantención registrada. Próxima: ${fmtDate(x.next_service)}.`); await reload(); },
  });
}

// ───────────── Simulacros ─────────────
function paintDrills(el) {
  const st = data.status;
  const list = data.drills;
  const items = cat.drill_items;
  mount(el, html`
    <div class="emg-kpis">
      <div class="panel ${st.drill_within_year ? 'ok' : 'crit'}"><b>${st.last_drill ? fmtDate(st.last_drill) : '—'}</b><span>último simulacro</span></div>
      <div class="panel ${st.drill_within_year ? 'ok' : 'crit'}"><b>${st.next_drill_due ? fmtDate(st.next_drill_due) : 'Ya'}</b><span>próximo exigido (anual, DS 44)</span></div>
      <div class="panel ${st.drill_within_semester ? 'ok' : 'warn'}"><b>${st.last_drill ? (st.drill_within_semester ? 'Al día' : 'Toca') : '—'}</b><span>recomendado cada 6 meses</span></div>
      <div class="panel ${st.overdue_scheduled_drills ? 'warn' : ''}"><b>${st.next_drill_scheduled ? fmtDate(st.next_drill_scheduled) : '—'}</b><span>${st.overdue_scheduled_drills ? `${st.overdue_scheduled_drills} programado(s) atrasado(s)` : 'próximo programado'}</span></div></div>
    <section class="panel"><h2>Ejercicios ${drill() ? html`<span class="actions"><button class="btn small" type="button" id="emg-sched">Programar</button><button class="btn small primary" type="button" id="emg-rec">Registrar simulacro realizado</button></span>` : ''}</h2>
      <p class="hint">El plan se ensaya al menos una vez al año simulando una emergencia real (DS 44 art. 19); la guía SENAPRED recomienda cada 6 meses. Puede ser un simulacro en terreno o una simulación de gabinete (sobre la mesa, con el equipo de emergencia). Después de cada ejercicio, revisa el plan.</p>
      ${list.length ? list.map((d) => {
        const late = d.status === 'programado' && d.scheduled_on < todayISO();
        const ev = items.filter(([k]) => d.evaluation[k] && d.evaluation[k] !== 'no_aplica');
        return html`<div class="emg-row"><span><b>${fmtDate(d.held_on ?? d.scheduled_on)}${d.held_time ? ` ${d.held_time}` : ''}</b> · ${d.kind === 'gabinete' ? 'Simulación de gabinete' : 'Simulacro en terreno'}${d.threat_key ? ` · ${threatName(d.threat_key)}` : ''}<br>
          <span class="m">${d.status === 'realizado' ? [d.scope ? `Alcance ${d.scope}` : '', d.participants !== null ? `${d.participants} participantes` : '', d.total_evac_s !== null ? `evacuación ${mmss(d.total_evac_s)}` : '', d.count_complete === null ? '' : d.count_complete ? 'conteo completo' : 'conteo incompleto'].filter(Boolean).join(' · ') : (d.scenario || 'Programado')}</span>
          ${ev.length ? html`<br><span class="emg-pills">${ev.map(([k, l]) => html`<span class="pill ${RATING_CLASS[d.evaluation[k]]}">${l}: ${cat.drill_ratings[d.evaluation[k]]}</span>`)}</span>` : ''}</span>
          <span class="r">${d.status === 'realizado' ? html`<span class="pill ok">Realizado</span>` : html`<span class="pill ${late ? 'crit' : 'info'}">${late ? 'Atrasado' : 'Programado'}</span>`}
            <a class="btn small" href="/api/emergency/drills/${d.id}/print" target="_blank" rel="noopener">Registro</a>
            ${drill() ? html`<button class="btn small ${d.status === 'programado' ? 'primary' : ''}" type="button" data-drill="${d.id}">${d.status === 'programado' ? 'Registrar resultado' : 'Editar'}</button>` : ''}</span></div>`;
      }) : html`<p class="hint">Aún no hay simulacros. Programa el primero: puedes partir con una simulación de gabinete de sismo.</p>`}</section>`);
  $('#emg-sched', el)?.addEventListener('click', () => drillForm(null, 'programado'));
  $('#emg-rec', el)?.addEventListener('click', () => drillForm(null, 'realizado'));
  el.onclick = (e) => { const d = e.target.closest('[data-drill]'); if (d) drillForm(list.find((x) => x.id === d.dataset.drill), 'realizado'); };
}

function drillForm(d, mode) {
  const done = mode === 'realizado';
  const threats = [['', 'Elige la amenaza'], ...data.threats.filter((t) => t.selected).map((t) => [t.threat_key, t.name])];
  const v = d ?? { kind: 'terreno', status: mode, scheduled_on: todayISO() };
  const split = (s) => (s === null || s === undefined ? ['', ''] : [Math.floor(s / 60), s % 60]);
  const [am, as] = split(v.alarm_to_evac_s);
  const [tm, ts] = split(v.total_evac_s);
  const sel = (name, opts, cur) => html`<select name="${name}">${opts.map(([o, l]) => html`<option value="${o}" ${String(cur ?? '') === String(o) ? 'selected' : ''}>${l}</option>`)}</select>`;
  const yn = (name, cur) => sel(name, [['', 'Sin indicar'], ['si', 'Sí'], ['no', 'No']], cur === true ? 'si' : cur === false ? 'no' : '');
  const improvementRow = (x = {}) => html`<div class="emg-impr" data-impr><label>Mejora<input data-i="measure" maxlength="500" value="${x.measure ?? ''}" placeholder="Ej.: instalar repetidor de sirena"></label>
    <label>Responsable<input data-i="owner" maxlength="120" value="${x.owner ?? ''}" list="emg-workers"></label><label>Plazo<input data-i="due_on" type="date" value="${x.due_on ?? ''}"></label>
    <button class="btn small" type="button" data-rm-impr aria-label="Quitar">✕</button></div>`;
  const prevImpr = d ? data.actions.filter((a) => a.source === 'simulacro' && a.source_ref === d.id) : [];
  const drawer = openDrawer(html`${closeButton}<h3>${done ? (d?.status === 'realizado' ? 'Editar simulacro' : 'Registrar simulacro') : 'Programar simulacro'}</h3>
    <form class="form" id="emg-drill">
      <div class="row2"><label>Tipo de ejercicio${sel('kind', [['terreno', 'Simulacro en terreno'], ['gabinete', 'Simulación de gabinete']], v.kind)}</label><label>Amenaza o escenario${sel('threat_key', threats, v.threat_key)}</label></div>
      <label>Descripción del escenario<textarea name="scenario" rows="2" maxlength="3000" placeholder="Ej.: sismo 7,5 a las 10:30 con corte de energía y un lesionado en el piso 3">${v.scenario ?? ''}</textarea></label>
      ${done ? html`
        <div class="row2"><label>Fecha de realización<input type="date" name="held_on" value="${v.held_on ?? todayISO()}" max="${todayISO()}" required></label><label>Hora<input type="time" name="held_time" value="${v.held_time ?? ''}"></label></div>
        <div class="row2"><label>Alcance${sel('scope', [['', 'Sin indicar'], ['parcial', 'Parcial (un sector)'], ['total', 'Total (toda la obra)']], v.scope)}</label><label>¿Hubo aviso previo?${yn('announced', v.announced)}</label></div>
        <div class="row2"><label>N° de participantes<input type="number" min="0" name="participants" value="${v.participants ?? ''}"></label><label>Organismos o participantes externos<input name="externals" maxlength="300" value="${v.externals ?? ''}" placeholder="Ej.: Bomberos, mutualidad"></label></div>
        <h4 style="margin:6px 0 0">Tiempos</h4>
        <div class="emg-times"><label>Desde la alarma hasta que empieza la evacuación<span class="emg-time"><input type="number" min="0" name="am" value="${am}" aria-label="minutos"> min <input type="number" min="0" max="59" name="as" value="${as}" aria-label="segundos"> s</span></label>
          <label>Tiempo total de evacuación (hasta el conteo)<span class="emg-time"><input type="number" min="0" name="tm" value="${tm}" aria-label="minutos"> min <input type="number" min="0" max="59" name="ts" value="${ts}" aria-label="segundos"> s</span></label></div>
        <div class="row2"><label>¿Se completó el conteo de personas?${yn('count_complete', v.count_complete)}</label><label>Personas sin ubicar<input type="number" min="0" name="missing_people" value="${v.missing_people ?? ''}"></label></div>
        <h4 style="margin:6px 0 0">Pauta de evaluación</h4>
        ${cat.drill_items.map(([k, l]) => html`<div class="emg-rate"><span>${l}</span><div class="seg" role="radiogroup" aria-label="${l}">${Object.entries(cat.drill_ratings).map(([r, rl]) => html`<label class="${r === 'deficiente' ? 'no' : ''}"><input type="radio" name="ev-${k}" value="${r}" ${v.evaluation?.[k] === r ? 'checked' : ''}>${rl}</label>`)}</div></div>`)}
        <label>Hallazgos<textarea name="findings" rows="3" maxlength="5000" placeholder="Qué falló o se puede mejorar: alarma no audible, vías obstruidas, personas que no evacuaron…">${v.findings ?? ''}</textarea></label>
        <label>Conclusiones<textarea name="conclusions" rows="2" maxlength="5000">${v.conclusions ?? ''}</textarea></label>
        <label>Observadores o evaluadores<input name="observers" maxlength="300" value="${v.observers ?? ''}"></label>
        <h4 style="margin:6px 0 0">Plan de mejora</h4>
        ${prevImpr.length ? html`<p class="hint">Ya registradas: ${prevImpr.map((a) => a.measure).join(' · ')}</p>` : ''}
        <div id="emg-imprs">${improvementRow()}</div><button class="btn small" type="button" id="emg-add-impr">+ Otra mejora</button>`
        : html`<label>Fecha programada<input type="date" name="scheduled_on" value="${v.scheduled_on ?? ''}" required></label>`}
      ${done ? html`<div data-gps-slot>${d && d.lat !== null && d.lat !== undefined ? html`<p class="hint">${gpsLink(d)}</p>` : ''}</div>` : ''}
      <p class="form-error" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">${done ? 'Guardar simulacro' : 'Programar'}</button>${d ? html`<button class="btn danger" type="button" data-del>Eliminar</button>` : ''}</div></form>
    ${workerList()}`);
  drawer.classList.add('wide');
  const form = $('#emg-drill', drawer);
  // GPS automático al registrar en terreno un simulacro de hoy (si ya tenía ubicación, se conserva).
  const gps = done && !(d && d.lat !== null && d.lat !== undefined) ? startGps(drawer) : null;
  if (gps) {
    const slot = $('[data-gps-slot]', form);
    mount(slot, gps.line());
    const sync = () => { gps.off = form.elements.held_on.value !== todayISO(); gps.paint(); };
    form.elements.held_on.addEventListener('change', sync);
    sync();
  }
  $('#emg-add-impr', form)?.addEventListener('click', () => $('#emg-imprs', form).insertAdjacentHTML('beforeend', improvementRow().s));
  form.addEventListener('click', (e) => { const x = e.target.closest('[data-rm-impr]'); if (x) x.closest('[data-impr]').remove(); });
  $('[data-del]', form)?.addEventListener('click', () => removeRow('drills', d.id, 'este simulacro (sus mejoras quedan en el plan de acción)'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const f = form.elements;
    const secs = (m, s) => (f[m].value === '' && f[s].value === '' ? null : Number(f[m].value || 0) * 60 + Number(f[s].value || 0));
    const yv = (n) => (f[n].value === 'si' ? true : f[n].value === 'no' ? false : null);
    const body = { status: done ? 'realizado' : 'programado', kind: f.kind.value, threat_key: f.threat_key.value, scenario: f.scenario.value };
    if (done) {
      Object.assign(body, {
        held_on: f.held_on.value, held_time: f.held_time.value, scope: f.scope.value, announced: yv('announced'), participants: f.participants.value, externals: f.externals.value,
        alarm_to_evac_s: secs('am', 'as'), total_evac_s: secs('tm', 'ts'), count_complete: yv('count_complete'), missing_people: f.missing_people.value,
        findings: f.findings.value, conclusions: f.conclusions.value, observers: f.observers.value,
        evaluation: Object.fromEntries(cat.drill_items.map(([k]) => [k, $(`input[name="ev-${k}"]:checked`, form)?.value ?? null])),
        improvements: $$('[data-impr]', form).map((row) => Object.fromEntries($$('[data-i]', row).map((i) => [i.dataset.i, i.value]))).filter((x) => x.measure.trim()),
      });
      if (d?.scheduled_on) body.scheduled_on = d.scheduled_on;
      if (gps) Object.assign(body, gps.fields());
    } else body.scheduled_on = f.scheduled_on.value;
    $('.form-error', form).textContent = '';
    busy($('button[type=submit]', form), async () => {
      try {
        const r = d ? await api.put(`/api/emergency/drills/${d.id}`, body) : await api.post(siteUrl('/drills'), body);
        closeDrawer();
        toast(done ? `Simulacro guardado${r.improvements ? ` con ${r.improvements} mejora(s) en el plan de acción` : ''}.` : 'Simulacro programado.');
        await reload();
        if (r.suggest_revision && (edit() || drill())) {
          const yes = await ask('Después de cada simulacro corresponde revisar el plan de emergencia con lo aprendido. ¿Quieres registrar ahora la revisión "post simulacro"? Se creará una nueva versión del plan.', { title: 'Revisar el plan', confirmLabel: 'Registrar revisión' });
          if (yes) {
            const desc = await askText('¿Qué se cambia en el plan? (opcional)', '', { title: 'Revisión post simulacro', confirmLabel: 'Registrar' });
            if (desc !== null) {
              const rev = await api.post(siteUrl('/revisions'), { reason: 'post_simulacro', drill_id: d?.id ?? r.id, description: desc || 'Revisión después del simulacro' });
              toast(`Revisión registrada: versión ${rev.version}.`);
              await reload();
            }
          }
        }
      } catch (err) { $('.form-error', form).textContent = err.message; }
    });
  });
}

// ───────────── Directorio ─────────────
function paintDirectory(el) {
  const internalRoles = data.roles.filter((r) => ['coordinador', 'suplente', ...BRIGADES, 'brigada_rescate'].includes(r.kind));
  const internal = data.contacts.filter((c) => c.scope === 'interno');
  const external = data.contacts.filter((c) => c.scope !== 'interno');
  const missing = data.status.directory_missing;
  const contact = (c) => html`<div class="emg-phone"><span><b>${c.name}</b>${c.organization ? html` · ${c.organization}` : ''}<br>
      ${c.notes ? html`<span class="hint">${c.notes}</span>` : ''}${c.alt_phone ? html`<br><span class="hint">Otro: ${c.alt_phone}</span>` : ''}</span>
    <span style="text-align:right"><span class="num">${tel(c.phone)}</span>${edit() ? html`<br><button class="btn small" type="button" data-ct="${c.id}" style="margin-top:4px">Editar</button>` : ''}</span></div>`;
  mount(el, html`
    ${missing.length ? html`<div class="emg-conf">Para completar el directorio falta: ${missing.join(' · ')}.</div>` : ''}
    <div class="grid g2">
      <section class="panel"><h2>Servicios externos ${edit() ? html`<button class="btn small" type="button" data-new-ct="externo">+ Contacto</button>` : ''}</h2>
        <p class="hint">Completa el número de rescate de tu organismo administrador y el centro asistencial más cercano a la obra. Verifica los números una vez al año.</p>
        ${external.map(contact)}</section>
      <div>
        <section class="panel emg-sec"><h2>Equipo de emergencia</h2>
          ${internalRoles.length ? internalRoles.map((r) => html`<div class="emg-phone"><span><b>${r.name}</b><br><span class="hint">${cat.role_kinds[r.kind]}${r.area ? ` · ${r.area}` : ''}</span></span><span class="num">${tel(r.phone)}</span></div>`)
            : html`<p class="hint">Asigna el coordinador y las brigadas en la pestaña Organización.</p>`}
          <button class="linkbtn" type="button" data-go="organizacion">Editar en Organización →</button></section>
        <section class="panel"><h2>Otros contactos internos ${edit() ? html`<button class="btn small" type="button" data-new-ct="interno">+ Contacto</button>` : ''}</h2>
          ${internal.length ? internal.map(contact) : html`<p class="hint">Por ejemplo: portería, jefatura de turno, mantención eléctrica, administración del edificio.</p>`}</section>
      </div></div>`);
  el.onclick = (e) => {
    if (e.target.closest('[data-go]')) { goTab('organizacion'); return; }
    const n = e.target.closest('[data-new-ct]');
    if (n) { contactForm(null, n.dataset.newCt); return; }
    const c = e.target.closest('[data-ct]');
    if (c) contactForm(data.contacts.find((x) => x.id === c.dataset.ct));
  };
}

function contactForm(c, scope) {
  formDrawer({
    title: c ? `Editar: ${c.name}` : 'Nuevo contacto',
    fields: [
      { k: 'scope', label: 'Tipo', type: 'select', options: [['externo', 'Servicio externo'], ['interno', 'Contacto interno']] },
      { k: 'name', label: 'Nombre o servicio', req: true, max: 150 }, { k: 'organization', label: 'Institución o detalle', max: 150, ph: 'Ej.: Hospital Regional, Mutual de Seguridad' },
      [{ k: 'phone', label: 'Teléfono', type: 'tel', max: 40 }, { k: 'alt_phone', label: 'Otro teléfono', type: 'tel', max: 40 }],
      { k: 'notes', label: 'Notas', type: 'textarea', rows: 2, max: 500 },
    ],
    values: c ?? { scope },
    onSubmit: (b) => saveRow('contacts', c, b),
    onDelete: c ? () => removeRow('contacts', c.id, `el contacto ${c.name}`) : null,
  });
}

// ───────────── Más: vulnerables, calor, coordinación e informes ─────────────
function paintMore(el) {
  const heat = data.heat;
  const today = todayISO();
  const todayLog = heat.find((h) => h.log_date === today);
  const heatSelected = data.threats.some((t) => t.threat_key === 'calor_extremo' && t.selected);
  mount(el, html`
    <div class="grid g2">
      <section class="panel"><h2>Bitácora de calor extremo</h2>
        <p class="hint">DS 594 art. 98 bis: revisa cada día los avisos y alertas de calor de la Dirección Meteorológica de Chile y de SENAPRED, y activa las medidas del plan de calor.${heatSelected ? '' : ' (Marca "Calor extremo" en Amenazas si aplica a esta obra.)'}</p>
        ${drill() ? html`<form class="form" id="emg-heat">
          <div class="row2"><label>Fecha<input type="date" name="log_date" value="${today}" max="${today}"></label><label>Temperatura máxima pronosticada (°C)<input type="number" step="0.1" name="max_temp" value="${todayLog?.max_temp ?? ''}"></label></div>
          <fieldset class="seg-q" style="border:0;padding:0;margin:0"><legend class="hint">Nivel de alerta</legend><div class="seg">${Object.entries(cat.heat_levels).map(([k, l]) => html`<label class="${k === 'alarma' ? 'no' : ''}"><input type="radio" name="level" value="${k}" ${(todayLog?.level ?? 'ninguna') === k ? 'checked' : ''}>${l}</label>`)}</div></fieldset>
          <label>Fuente<input name="source" maxlength="120" value="${todayLog?.source ?? 'DMC / SENAPRED'}"></label>
          <label>Medidas activadas<textarea name="measures" rows="2" maxlength="1500" placeholder="Obligatorio si hay alerta">${todayLog?.measures ?? ''}</textarea></label>
          <button class="btn primary" type="submit">${todayLog ? 'Actualizar registro de hoy' : 'Registrar'}</button></form>` : ''}
        <div style="margin-top:12px">${heat.length ? heat.slice(0, 14).map((h) => html`<div class="emg-row"><span><b>${fmtDate(h.log_date)}</b>${h.max_temp !== null ? ` · ${h.max_temp} °C` : ''}<br><span class="m">${h.measures || 'Sin medidas especiales'}${h.user_name ? ` · ${h.user_name}` : ''}</span></span>
          <span class="r"><span class="pill ${LEVEL_CLASS[h.level]}">${cat.heat_levels[h.level]}</span>${drill() ? html`<button class="btn small" type="button" data-heat-del="${h.id}" aria-label="Eliminar">✕</button>` : ''}</span></div>`) : html`<p class="hint">Sin registros.</p>`}</div></section>
      <div>
        <section class="panel emg-sec"><h2>Informes para imprimir</h2>
          <div class="emg-row"><span><b>Plan de emergencia completo</b><br><span class="m">Todas las secciones, listo para firmar por el representante legal y guardar como PDF.</span></span>
            <span class="r"><a class="btn small primary" href="${siteUrl('/print')}${ui.reserved ? '?reservado=1' : ''}" target="_blank" rel="noopener">Abrir</a></span></div>
          ${data.can_reserved ? html`<label class="check" style="font-size:12px;display:flex;gap:6px;align-items:center;margin:4px 0 8px"><input type="checkbox" id="emg-resv" ${ui.reserved ? 'checked' : ''}> Incluir la nómina reservada de personas que requieren asistencia (solo para el coordinador)</label>` : ''}
          <div class="emg-row"><span><b>Ficha de emergencia</b><br><span class="m">Una hoja para el muro: teléfonos, punto de encuentro y qué hacer en sismo, incendio y accidente grave.</span></span>
            <span class="r"><a class="btn small" href="${siteUrl('/poster')}" target="_blank" rel="noopener">Abrir</a></span></div>
          <div class="emg-row"><span><b>Registro de simulacro</b><br><span class="m">Desde la pestaña Simulacros, botón "Registro" de cada ejercicio.</span></span><span class="r"><button class="btn small" type="button" data-go="simulacros">Ir</button></span></div></section>
        <section class="panel"><h2>Otras empresas en el mismo lugar ${edit() ? html`<button class="btn small" type="button" id="emg-add-co">+ Empresa</button>` : ''}</h2>
          <p class="hint">DS 44 art. 20: si hay contratistas, subcontratistas u otras empresas en el mismo lugar, deben informarse mutuamente sus planes de emergencia y coordinarse (también en simulacros conjuntos).</p>
          ${data.coordination.length ? data.coordination.map((c) => html`<div class="emg-row"><span><b>${c.employer_name}</b>${c.relation ? ` · ${cat.coord_relations[c.relation]}` : ''}<br>
            <span class="m">${[c.contact_name, c.phone, c.joint_drill_on ? `Simulacro conjunto ${fmtDate(c.joint_drill_on)}` : ''].filter(Boolean).join(' · ') || '—'}</span></span>
            <span class="r">${c.plan_exchanged_on ? html`<span class="pill ok">Plan intercambiado ${fmtDate(c.plan_exchanged_on)}</span>` : html`<span class="pill warn">Sin intercambio</span>`}${edit() ? html`<button class="btn small" type="button" data-co="${c.id}">Editar</button>` : ''}</span></div>`)
            : html`<p class="hint">Sin otras empresas registradas.</p>`}</section>
      </div></div>
    ${data.can_reserved ? html`<section class="panel" style="margin-top:16px"><h2>Personas que requieren asistencia en una evacuación <button class="btn small" type="button" id="emg-add-vul">+ Persona</button></h2>
      <div class="emg-conf">🔒 Información reservada (Código del Trabajo art. 154 bis). Solo la ven administración y prevención. Úsala únicamente para planificar la evacuación: embarazadas, personas con discapacidad o movilidad reducida, menores de edad, personas que no hablan español o que usan ayudas técnicas.</div>
      ${data.vulnerable.length ? data.vulnerable.map((v) => html`<div class="emg-row"><span><b>${v.full_name}</b> · ${cat.vulnerable_conditions[v.condition]}${v.area ? ` · ${v.area}` : ''}<br>
        <span class="m">${[v.needs, v.helper_name ? `Asiste: ${v.helper_name}` : 'Sin asistente asignado', v.accessible_route ? `Ruta: ${v.accessible_route}` : ''].filter(Boolean).join(' · ')}</span></span>
        <span class="r">${v.helper_name ? '' : html`<span class="pill warn">Falta asistente</span>`}<button class="btn small" type="button" data-vul="${v.id}">Editar</button></span></div>`) : html`<p class="hint">Nadie registrado.</p>`}</section>` : ''}`);

  $('#emg-resv', el)?.addEventListener('change', (e) => { ui.reserved = e.target.checked; paint(); });
  const hf = $('#emg-heat', el);
  if (hf) {
    hf.addEventListener('change', (e) => {
      if (e.target.name !== 'level') return;
      const m = hf.elements.measures;
      if (!m.value.trim() && HEAT_HINT[e.target.value]) m.value = HEAT_HINT[e.target.value];
    });
    hf.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = hf.elements;
      busy($('button[type=submit]', hf), async () => {
        try { await api.post(siteUrl('/heat'), { log_date: f.log_date.value, max_temp: f.max_temp.value, level: f.level.value, source: f.source.value, measures: f.measures.value }); toast('Registro de calor guardado.'); await reload(); } catch (err) { showError(err); }
      });
    });
  }
  el.onclick = async (e) => {
    const g = e.target.closest('[data-go]');
    if (g) { goTab(g.dataset.go); return; }
    const hd = e.target.closest('[data-heat-del]');
    if (hd) { removeRow('heat', hd.dataset.heatDel, 'este registro de calor'); return; }
    if (e.target.closest('#emg-add-co')) { coordForm(null); return; }
    const co = e.target.closest('[data-co]');
    if (co) { coordForm(data.coordination.find((x) => x.id === co.dataset.co)); return; }
    if (e.target.closest('#emg-add-vul')) { vulnerableForm(null); return; }
    const vu = e.target.closest('[data-vul]');
    if (vu) vulnerableForm(data.vulnerable.find((x) => x.id === vu.dataset.vul));
  };
}

function coordForm(c) {
  formDrawer({
    title: c ? c.employer_name : 'Otra empresa en el lugar',
    fields: [
      { k: 'employer_name', label: 'Empresa', req: true, max: 150 }, [{ k: 'rut', label: 'RUT', max: 20 }, { k: 'relation', label: 'Relación', type: 'select', options: [['', 'Elige'], ...Object.entries(cat.coord_relations)] }],
      [{ k: 'contact_name', label: 'Contacto de emergencia', max: 120 }, { k: 'phone', label: 'Teléfono', type: 'tel', max: 40 }],
      [{ k: 'plan_exchanged_on', label: 'Plan intercambiado el', type: 'date' }, { k: 'joint_drill_on', label: 'Simulacro conjunto el', type: 'date' }],
      { k: 'notes', label: 'Acuerdos de coordinación', type: 'textarea', rows: 3, max: 1000 },
    ],
    values: c ?? {},
    onSubmit: (b) => saveRow('coordination', c, b),
    onDelete: c ? () => removeRow('coordination', c.id, `a ${c.employer_name}`) : null,
  });
}

function vulnerableForm(v) {
  formDrawer({
    title: v ? v.full_name : 'Persona que requiere asistencia', intro: 'Información reservada (art. 154 bis del Código del Trabajo). Registra solo lo necesario para asistir a la persona en una evacuación y con su conocimiento.',
    fields: [
      { k: 'full_name', label: 'Nombre', req: true, max: 120, list: 'emg-workers' }, [{ k: 'condition', label: 'Condición', type: 'select', options: Object.entries(cat.vulnerable_conditions), req: true }, { k: 'area', label: 'Área o puesto', max: 120 }],
      { k: 'needs', label: 'Qué asistencia necesita', type: 'textarea', rows: 2, max: 500 },
      [{ k: 'helper_name', label: 'Persona asignada para asistirle', max: 120, list: 'emg-workers' }, { k: 'accessible_route', label: 'Ruta accesible', max: 300 }],
      { k: 'notes', label: 'Notas', type: 'textarea', rows: 2, max: 500 },
    ],
    values: v ?? { condition: 'movilidad' },
    onSubmit: (b) => saveRow('vulnerable', v, b),
    onDelete: v ? () => removeRow('vulnerable', v.id, `a ${v.full_name} de la nómina`) : null,
  });
}
