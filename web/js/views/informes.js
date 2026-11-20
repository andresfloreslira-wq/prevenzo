import { $, html, mount, STATUS, todayISO } from '../util.js';
import { can, hasModule, state } from '../state.js';
import { pageHead, siteOptions, downloadUrl } from './shared.js';

const REPORTS = [
  { id: 'findings', title: 'Informe de hallazgos', text: 'Hallazgos con fotos, responsables y plazos, listo para presentar al mandante.', path: '/api/reports/findings', filters: ['site', 'dates', 'status'], csv: true },
  { id: 'nomina', title: 'Nómina de acreditación', text: 'Trabajadores con el estado de cada documento obligatorio.', path: '/api/reports/nomina', filters: ['site'], csv: true },
  { id: 'mensual', title: 'Informe mensual de gestión', text: 'Indicadores del período: cierres a tiempo, programa y alertas de personas.', path: '/api/reports/mensual', filters: ['site'], csv: true },
  { id: 'accidentabilidad', title: 'Informe de accidentabilidad', text: 'Índices de frecuencia y gravedad, tasas de accidentabilidad y siniestralidad de los últimos 12 meses, con los eventos del período.', path: '/api/reports/accidentabilidad', filters: ['site'], csv: true, perm: 'accidents.read', module: 'accidentes' },
  { id: 'riesgo', title: 'Mapa de riesgo por zona', text: 'Hallazgos por zona y mes de los últimos 6 meses, con su tendencia. Para ver el mapa, entra a Mapa de riesgo.', path: '/api/reports/riesgo', filters: ['site'], csv: true, onlyExcel: true, module: 'mapa' },
];

export async function render(el) {
  mount(el, html`
    ${pageHead('Informes', 'El informe se abre en una pestaña nueva: usa "Imprimir o guardar como PDF" para obtener el PDF con tu logo, tus fotos y las firmas. "Descargar Excel" baja una planilla .xlsx.')}
    <div class="grid g2e">
      ${REPORTS.filter((r) => (!r.perm || can(r.perm)) && (!r.module || hasModule(r.module))).map((r) => html`<section class="panel" data-report="${r.id}">
        <h2>${r.title}</h2><p class="hint">${r.text}</p>
        <div class="form">
          ${r.filters.includes('site') ? html`<label for="${r.id}-site">Obra<select id="${r.id}-site"><option value="">Todas las obras</option>${siteOptions(state.siteFilter)}</select></label>` : ''}
          ${r.filters.includes('dates') ? html`<div class="row2"><label for="${r.id}-from">Desde<input id="${r.id}-from" type="date"></label><label for="${r.id}-to">Hasta<input id="${r.id}-to" type="date" max="${todayISO()}"></label></div>` : ''}
          ${r.filters.includes('status') ? html`<label for="${r.id}-status">Estado<select id="${r.id}-status"><option value="">Todos</option>${Object.entries(STATUS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label>` : ''}
          <div class="actions">
            ${r.onlyExcel ? '' : html`<button class="btn primary" type="button" data-open="${r.id}">Abrir informe (PDF)</button>`}
            ${r.csv ? html`<button class="btn ${r.onlyExcel ? 'primary' : ''}" type="button" data-open="${r.id}" data-format="xlsx">Descargar Excel</button>` : ''}
          </div>
        </div>
      </section>`)}
      <section class="panel"><h2>Registros firmados</h2>
        <p class="hint">Las charlas y AST se imprimen desde <a href="#/charlas">Charlas y AST</a>. El registro de entrega de EPP se imprime desde la ficha de cada trabajador en <a href="#/personas">Personas</a>.</p>
      </section>
    </div>`);

  el.onclick = (e) => {
    const button = e.target.closest('[data-open]');
    if (!button) return;
    const report = REPORTS.find((r) => r.id === button.dataset.open);
    const value = (suffix) => $(`#${report.id}-${suffix}`, el)?.value ?? '';
    const url = downloadUrl(report.path, { site: value('site'), from: value('from'), to: value('to'), status: value('status'), format: button.dataset.format });
    window.open(url, '_blank', 'noopener');
  };
}
