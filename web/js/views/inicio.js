import { html, mount, SEVERITY, fmtShort, sevClass } from '../util.js';
import { api } from '../api.js';
import { showError } from '../ui.js';
import { pageHead, siteParam } from './shared.js';
import { openFinding } from './hallazgos.js';
import { renderOnboarding } from '../onboarding.js';
import { renderLauncher } from '../launcher.js';

const strip = (f) => html`
  <button class="item" type="button" data-finding="${f.id}">
    <span><span class="t">${f.description}</span><br><span class="m">${f.code} · ${f.area ?? f.site_name} · ${f.assignee_name ?? 'Sin responsable'}</span></span>
    <span class="r"><span class="pill ${sevClass(f.severity)}">${SEVERITY[f.severity]}</span><br>${f.days_left < 0 ? `vencido hace ${-f.days_left} d` : f.days_left === 0 ? 'vence hoy' : `en ${f.days_left} d`}</span>
  </button>`;

const panel = (cls, title, items, emptyText) => html`
  <section class="panel stripe ${cls}"><h2>${title} <b>${items.length}</b></h2>
    <div class="list">${items.length ? items.map(strip) : html`<div class="empty">${emptyText}</div>`}</div>
  </section>`;

const progress = (label, done, target) => html`
  <div><div class="row"><span>${label}</span><b>${done} / ${target}</b></div>
    <div class="bar" role="progressbar" aria-label="${label}" aria-valuenow="${done}" aria-valuemax="${target}"><i style="width:${target ? Math.min(100, (done / target) * 100) : 0}%"></i></div></div>`;

export async function render(el) {
  const d = await api.get(`/api/dashboard${siteParam()}`);
  const { counts, indicators: ind, people, program } = d;
  const today = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });

  mount(el, html`
    ${pageHead('Inicio', `Lo que requiere atención hoy, ${today}`)}
    <div id="onb"></div>
    <div id="launch"></div>
    <div class="grid g3" style="margin-bottom:16px">
      <div class="panel kpi"><span class="v" style="color:var(--crit)">${counts.overdue}</span><span class="l">Acciones vencidas</span></div>
      <div class="panel kpi"><span class="v">${counts.soon}</span><span class="l">Vencen en los próximos 7 días</span></div>
      <div class="panel kpi"><span class="v" style="color:var(--warn)">${people.with_issues}</span><span class="l">Trabajadores con documentos por vencer o faltantes</span></div>
    </div>
    <div class="grid g2">
      <div class="grid" style="align-content:start">
        ${panel('crit', 'Vencidos', d.overdue, 'Sin acciones vencidas.')}
        ${panel('warn', 'Por vencer en 7 días', d.soon, 'Nada por vencer esta semana.')}
        ${panel('info', 'Por verificar', d.to_verify, 'No hay cierres pendientes de revisión.')}
      </div>
      <div class="grid" style="align-content:start">
        <section class="panel"><h2>Programa del mes</h2>
          <div class="prog">
            ${progress('Inspecciones realizadas', program.inspections_done, program.inspections_target)}
            ${progress('Charlas y AST', program.charlas_done, program.charlas_target)}
            <div class="hint">${program.inspections_pending} inspección(es) programada(s) pendientes este mes.</div>
          </div>
        </section>
        <section class="panel"><h2>Indicadores</h2>
          <dl class="kv" style="grid-template-columns:1fr auto;margin:0">
            <dt>Acciones cerradas a tiempo</dt><dd><b>${ind.compliance_pct === null ? 'Sin datos' : `${ind.compliance_pct}%`}</b></dd>
            <dt>Tiempo medio de cierre</dt><dd><b>${ind.avg_close_days === null ? 'Sin datos' : `${ind.avg_close_days} días`}</b></dd>
            <dt>Abiertos críticos</dt><dd><span class="pill crit">${ind.open_by_severity.critico}</span></dd>
            <dt>Abiertos graves</dt><dd><span class="pill warn">${ind.open_by_severity.grave}</span></dd>
            <dt>Abiertos leves</dt><dd><span class="pill info">${ind.open_by_severity.leve}</span></dd>
          </dl>
          ${ind.top_areas.length ? html`<h2 style="margin-top:16px">Áreas con más hallazgos</h2>
            <div class="prog">${ind.top_areas.map((a) => progress(a.area, a.count, ind.top_areas[0].count))}</div>` : ''}
        </section>
        <section class="panel"><h2>Personas con alertas <b>${people.at_risk.length}</b></h2>
          <div class="list">${people.at_risk.length ? people.at_risk.map((w) => html`
            <button class="item" type="button" data-go="#/personas">
              <span><span class="t">${w.full_name}</span><br><span class="m">${w.problems.map((p) => p.name).join(', ')}</span></span>
              <span class="r"><span class="pill ${w.worst === 'rojo' ? 'crit' : 'warn'}">${w.worst === 'rojo' ? 'Vencido o falta' : 'Por vencer'}</span><br>${w.problems[0]?.expires_on ? fmtShort(w.problems[0].expires_on) : ''}</span>
            </button>`) : html`<div class="empty">Toda la documentación está al día.</div>`}</div>
        </section>
      </div>
    </div>`);
  renderOnboarding(el.querySelector('#onb'));
  renderLauncher(el.querySelector('#launch'));

  el.onclick = (e) => {
    const f = e.target.closest('[data-finding]');
    if (f) openFinding(f.dataset.finding, () => render(el).catch(showError));
    const go = e.target.closest('[data-go]');
    if (go) location.hash = go.dataset.go;
  };
}
