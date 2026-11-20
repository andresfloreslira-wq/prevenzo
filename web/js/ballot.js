// Papeleta de votación: la usan la página pública (credencial personal) y la mesa de votación (tablet).
import { $, $$, html, mount } from './util.js';
import { ask } from './delete.js';

export async function castVote(token, body) {
  const res = await fetch(`/api/public/vote/${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo registrar el voto. Inténtalo de nuevo.');
  return data;
}

// info: { org, title, kind, votes_per_voter, candidates }. auth: { rut, code } o { rut, ticket }.
export function renderBallot(root, info, auth, { token, onDone }) {
  const many = info.votes_per_voter > 1;
  mount(root, html`<div class="ds-bal">
    <p class="hint">${info.org}</p>
    <h2 style="margin:0">${info.title}</h2>
    <p>${many ? html`Marca <b>hasta ${info.votes_per_voter}</b> preferencias.` : html`Marca <b>una</b> preferencia.`} Tu voto es <b>secreto</b>: queda registrado que votaste, pero no por quién.</p>
    <form id="bal" class="ds-bal">
      ${info.candidates.map((c) => html`<label class="ds-cand"><input type="${many ? 'checkbox' : 'radio'}" name="c" value="${c.id}"><span><b>${c.full_name}</b>${c.job_title ? html`<br><span class="hint">${c.job_title}</span>` : ''}</span></label>`)}
      <label class="ds-cand"><input type="${many ? 'checkbox' : 'radio'}" name="c" value="" data-blank><span>Voto en blanco</span></label>
      <p class="form-error" id="bal-err" role="alert"></p>
      <button class="btn primary" type="submit" style="font-size:17px;padding:14px">Emitir mi voto</button>
    </form></div>`);
  const form = $('#bal', root);
  form.addEventListener('change', (e) => {
    if (!many) return;
    if (e.target.dataset.blank !== undefined && e.target.checked) $$('input[name="c"]:not([data-blank])', form).forEach((i) => { i.checked = false; });
    else if (e.target.checked) $('input[data-blank]', form).checked = false;
    const n = $$('input[name="c"]:checked:not([data-blank])', form).length;
    if (n > info.votes_per_voter) { e.target.checked = false; $('#bal-err', form).textContent = `Máximo ${info.votes_per_voter} preferencias.`; } else $('#bal-err', form).textContent = '';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const picked = $$('input[name="c"]:checked', form);
    if (!picked.length) { $('#bal-err', form).textContent = 'Elige una opción (o voto en blanco).'; return; }
    const choices = picked.map((i) => i.value).filter(Boolean);
    const names = choices.map((id) => info.candidates.find((c) => c.id === id)?.full_name);
    if (!(await ask(`¿Confirmas tu voto${names.length ? ` por ${names.join(', ')}` : ' en blanco'}? No se puede cambiar.`, { title: 'Emitir voto', confirmLabel: 'Sí, votar' }))) return;
    const btn = $('button[type="submit"]', form);
    btn.disabled = true;
    try {
      const r = await castVote(token, { ...auth, choices });
      onDone(r);
    } catch (err) {
      $('#bal-err', form).textContent = err.message;
      btn.disabled = false;
    }
  });
}
