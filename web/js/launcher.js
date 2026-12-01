// Menú inicial didáctico: tarjetas grandes por grupo, con lo que se hace en cada sección.
// Se arma con las mismas secciones del menú lateral (solo las que el usuario puede ver).
import { $$, html, mount } from './util.js';

const HELP = {
  clientes: 'Tus clientes con semáforo, visitas, informes y cotizaciones.',
  hallazgos: 'Registra condiciones inseguras con foto y GPS, y síguelas hasta cerrarlas.',
  charlas: 'Charlas de 5 minutos y AST con la firma de cada asistente.',
  inspecciones: 'Checklists en terreno: lo que no cumple se vuelve hallazgo solo.',
  permisos: 'Permisos para trabajos de alto riesgo, con firmas y aprobación.',
  accidentes: 'Accidentes e incidentes, investigación e índices de frecuencia y gravedad.',
  personas: 'Trabajadores y su semáforo de documentos al día.',
  epp: 'Entregas de EPP firmadas e inventario de bodega.',
  turnos: 'Turnos de cada cuadrilla (4x4, 7x7 o desde Excel): el control diario avisa si alguien en turno no tiene charla o AST.',
  ausentismo: 'Licencias y ausencias con sus días perdidos.',
  iper: 'Peligros y riesgos de cada tarea, con sus medidas de control.',
  plano: 'Plano del lugar con riesgos, señalética y vías de evacuación para imprimir.',
  emergencia: 'Plan de emergencia, brigadas, extintores y simulacros.',
  mapa: 'Los hallazgos en el mapa, según dónde se tomaron.',
  legal: 'Qué te exige cada ley y artículo, y cómo vas cumpliendo.',
  ds44: 'Checklist del DS 44, Comité Paritario y elecciones en línea.',
  karin: 'Prevención del acoso y la violencia: protocolo, denuncias y charlas.',
  protocolos: 'Protocolos MINSAL: ruido, sílice, psicosocial, TMERT y más.',
  sgi: 'ISO 9001, 14001 y 45001 con documentos, registros y asistente.',
  indicadores: 'Indicadores para tu gerencia y el mandante.',
  informes: 'Informes listos para imprimir o enviar en PDF.',
  config: 'Obras, usuarios, logo, plazos, avisos y tu plan.',
};
const GROUP_HELP = {
  terreno: 'Lo que pasa todos los días en la obra',
  personas: 'Tu gente y su protección',
  riesgos: 'Prevenir y estar preparados',
  cumplimiento: 'Lo que exige la ley, ordenado',
  reportes: 'Para mostrar resultados',
};
const KEY = 'hseq.guia';

export function renderLauncher(box) {
  if (!box) return;
  let hidden = false;
  try { hidden = localStorage.getItem(KEY) === 'oculta'; } catch { /* sin almacenamiento */ }
  const groups = [...document.querySelectorAll('#nav details.ngroup')].map((d) => ({
    key: d.dataset.group, color: d.style.getPropertyValue('--gc'), label: d.querySelector('summary .nl')?.textContent ?? '', icon: d.querySelector('summary .ni')?.textContent ?? '',
    items: [...d.querySelectorAll('a[data-route]')].map((a) => ({ route: a.dataset.route, label: a.querySelector('.nl')?.textContent ?? '', icon: a.querySelector('.ni')?.textContent ?? '' })),
  }));
  if (!groups.length) { box.innerHTML = ''; return; }
  if (hidden) {
    mount(box, html`<div style="margin:-4px 0 12px"><button class="btn small" type="button" data-guia="ver">🧭 Ver el menú de inicio</button></div>`);
  } else {
    mount(box, html`<section class="launch">
      <div class="launch-head"><div><h2>🧭 ¿Qué quieres hacer hoy?</h2><span class="hint">Todo Prevenzo, ordenado. Toca una sección para entrar.</span></div>
        <button class="btn small" type="button" data-guia="ocultar">Ocultar</button></div>
      <div class="launch-grid">${groups.map((g) => html`<article class="lg" style="--gc:${g.color}">
        <header><span class="lg-ico">${g.icon}</span><div><b>${g.label}</b><small>${GROUP_HELP[g.key] ?? ''}</small></div></header>
        <div class="lg-items">${g.items.map((i) => html`<a href="#/${i.route}" class="li"><span class="li-ico">${i.icon}</span><span><b>${i.label}</b><small>${HELP[i.route] ?? ''}</small></span><span class="li-go">→</span></a>`)}</div>
      </article>`)}</div>
    </section>`);
  }
  box.onclick = (e) => {
    const b = e.target.closest('[data-guia]'); if (!b) return;
    try { localStorage.setItem(KEY, b.dataset.guia === 'ocultar' ? 'oculta' : 'visible'); } catch { /* sin almacenamiento */ }
    renderLauncher(box);
  };
}
// Para quien quiera reutilizarlo: rutas visibles en el menú.
export const visibleRoutes = () => $$('#nav a[data-route]').map((a) => a.dataset.route);
