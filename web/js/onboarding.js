// Bienvenida guiada: tarjeta de "Primeros pasos" para cuentas nuevas (se oculta sola al completar).
import { html, mount } from './util.js';
import { api } from './api.js';
import { showError } from './ui.js';
import { can, state } from './state.js';

// Quien no administra la cuenta oculta la tarjeta solo para sí (en este dispositivo).
const hideKey = () => `hseq.onb.${state.me?.id ?? ''}`;

export async function renderOnboarding(box) {
  if (!box) return;
  let d;
  try { d = await api.get('/api/onboarding'); } catch { return; }
  let hiddenHere = false;
  try { hiddenHere = localStorage.getItem(hideKey()) === '1'; } catch { /* sin almacenamiento */ }
  if (!d.show || hiddenHere) { box.innerHTML = ''; return; }
  const pct = Math.round((d.done / d.total) * 100);
  const next = d.steps.find((s) => !s.done);
  mount(box, html`<section class="panel onb">
    <div class="onb-head"><div><h2 style="margin:0">👋 Primeros pasos en Prevenzo</h2><span class="hint">${d.done} de ${d.total} listos · te toma unos 10 minutos</span></div>
      <button class="btn small" type="button" data-onb-hide title="Ocultar">Ocultar</button></div>
    <div class="bar" role="progressbar" aria-valuenow="${pct}" aria-valuemax="100" style="margin:10px 0 12px"><i style="width:${pct}%"></i></div>
    <ol class="onb-steps">${d.steps.map((s, i) => html`<li class="${s.done ? 'done' : s === next ? 'next' : ''}">
      <span class="onb-n">${s.done ? '✓' : i + 1}</span>
      <span class="onb-t"><b>${s.label}</b>${s.optional ? html` <span class="hint">(opcional)</span>` : ''}<br><span class="hint">${s.hint}</span></span>
      ${s.done ? html`<span class="pill ok">Listo</span>` : html`<a class="btn small ${s === next ? 'primary' : ''}" href="${s.href}">${s === next ? 'Empezar' : 'Ir'}</a>`}</li>`)}</ol>
  </section>`);
  box.querySelector('[data-onb-hide]').addEventListener('click', async () => {
    if (!can('config.write')) { try { localStorage.setItem(hideKey(), '1'); } catch { /* sin almacenamiento */ } box.innerHTML = ''; return; }
    try { await api.post('/api/onboarding/dismiss', {}); box.innerHTML = ''; } catch (err) { showError(err); }
  });
}
