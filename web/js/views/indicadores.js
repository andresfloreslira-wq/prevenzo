// Indicadores ejecutivos de seguridad y cumplimiento, listos para presentar a la gerencia o al mandante.
import { $, html, mount, fmtDate } from '../util.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { showError } from '../ui.js';
import { pageHead } from './shared.js';
import { ring } from './programas.js';

const ui = { months: 12 };
const MONTH = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const mLabel = (m) => `${MONTH[Number(m.slice(5)) - 1]}`;
const LIGHT = { ok: 'Cumple', warn: 'En riesgo', crit: 'No cumple', mute: 'Sin datos' };
const qs = () => `months=${ui.months}${state.siteFilter ? `&site=${encodeURIComponent(state.siteFilter)}` : ''}`;
const fmtV = (k) => (k.value === null || k.value === undefined ? '—' : `${typeof k.value === 'number' ? k.value.toLocaleString('es-CL') : k.value}${k.unit}`);

function bars(series, key, color, title) {
  const max = Math.max(1, ...series.map((s) => s[key] ?? 0));
  return html`<figure class="kp-chart"><figcaption>${title}</figcaption><div class="kp-bars">${series.map((s) => html`<div class="kp-col" title="${s.month}: ${s[key] ?? 0}"><span class="kp-v">${s[key] || ''}</span><i style="height:${Math.round(((s[key] ?? 0) / max) * 100)}%;background:${color}"></i><span class="kp-m">${mLabel(s.month)}</span></div>`)}</div></figure>`;
}

export async function render(el) {
  const k = await api.get(`/api/kpi?${qs()}`);
  const site = state.siteFilter ? state.sites.find((s) => s.id === state.siteFilter)?.name : 'Todas las obras';
  const groups = [...new Set(k.kpis.map((x) => x.group))];
  const idxColor = k.index === null ? 'var(--muted)' : k.index >= 85 ? 'var(--ok)' : k.index >= 65 ? 'var(--warn)' : 'var(--crit)';
  mount(el, html`
    ${pageHead('Indicadores', `${site} · ${fmtDate(k.period.from)} al ${fmtDate(k.period.to)}`, html`
      <select id="kp-m" aria-label="Período">${[3, 6, 12, 24].map((m) => html`<option value="${m}" ${ui.months === m ? 'selected' : ''}>Últimos ${m} meses</option>`)}</select>
      <a class="btn primary" href="/api/reports/kpi?${qs()}" target="_blank" rel="noopener">Informe para presentar</a>
      <a class="btn" href="/api/kpi/excel?${qs()}">Excel</a>`)}
    <section class="panel kp-hero">
      ${ring(k.index ?? 0, idxColor, 130, 'cumplimiento')}
      <div><h2 style="margin:0 0 4px">Índice de cumplimiento en seguridad</h2>
        <p class="hint" style="margin:0 0 8px">Reúne la gestión preventiva, las personas, los riesgos y el cumplimiento legal y normativo (DS 44, Ley Karin, protocolos MINSAL, ISO). Ideal para la reunión con la gerencia o el mandante: usa <b>Informe para presentar</b> y guárdalo como PDF.</p>
        ${k.accidents ? html`<div class="kp-strip"><div><b>${k.accidents.days_without ?? '—'}</b><span>días sin accidentes con tiempo perdido</span></div><div><b>${k.accidents.lost_time}</b><span>con tiempo perdido</span></div><div><b>${k.accidents.serious}</b><span>graves o fatales</span></div><div><b>${k.accidents.incidents}</b><span>incidentes reportados</span></div></div>` : ''}
      </div>
    </section>
    ${groups.map((g) => html`<h2 class="kp-g">${g}</h2><div class="kp-cards">${k.kpis.filter((x) => x.group === g).map((x) => html`<div class="panel kp-card ${x.light}">
      <span class="kp-val">${fmtV(x)}</span><b>${x.label}</b><span class="hint">Meta ${x.lower ? '≤' : '≥'} ${x.goal}${x.unit} · ${x.help}</span><span class="pill ${x.light}">${LIGHT[x.light]}</span></div>`)}</div>`)}
    ${k.compliance.length ? html`<h2 class="kp-g">Cumplimiento legal y normativo</h2><section class="panel"><div class="kp-comp">${k.compliance.map((c) => html`<div><div class="row"><span><b>${c.label}</b> <span class="hint">${c.detail}</span></span><b>${c.pct}%</b></div><div class="bar"><i style="width:${c.pct}%"></i></div></div>`)}</div></section>` : ''}
    <h2 class="kp-g">Tendencia mensual</h2>
    <div class="grid g2">
      ${k.accidents ? html`<section class="panel">${bars(k.series, 'accidents', 'var(--crit)', 'Accidentes con tiempo perdido')}</section>` : ''}
      <section class="panel">${bars(k.series, 'charlas', 'var(--accent)', 'Charlas')}</section>
      <section class="panel">${bars(k.series, 'inspections', 'var(--info)', 'Inspecciones realizadas')}</section>
      <section class="panel">${bars(k.series, 'findings_closed', 'var(--ok)', 'Hallazgos cerrados')}</section>
    </div>
    <section class="panel" style="margin-top:16px"><h2>Actividad del período</h2><div class="kp-strip">
      <div><b>${k.activity.charlas}</b><span>charlas</span></div><div><b>${k.activity.training_hours}</b><span>horas de capacitación</span></div><div><b>${k.activity.trained}/${k.activity.workers}</b><span>personas capacitadas</span></div>
      <div><b>${k.activity.inspections}</b><span>inspecciones</span></div><div><b>${k.activity.findings_created}</b><span>hallazgos levantados</span></div><div><b>${k.activity.findings_closed}</b><span>cerrados</span></div>
      <div><b>${k.activity.avg_close_days ?? '—'}</b><span>días promedio de cierre</span></div><div><b>${k.activity.permits}</b><span>permisos de trabajo</span></div></div>
      ${k.accidents?.missing_hours?.length ? html`<p class="hint" style="color:var(--warn)">Faltan las horas hombre de ${k.accidents.missing_hours.length} mes(es): ingrésalas en Accidentes e índices para calcular la frecuencia y la gravedad.</p>` : ''}</section>`);
  $('#kp-m', el).addEventListener('change', (e) => { ui.months = Number(e.target.value); render(el).catch(showError); });
}
