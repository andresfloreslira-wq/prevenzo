// Canal de participación para la operación: sin cuenta, desde el celular (enlace o QR).
import { $, html, mount } from './util.js';

const token = location.hash.slice(1);
const root = $('#root');
const url = `/api/public/participa/${encodeURIComponent(token)}`;

async function call(method, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo enviar. Inténtalo de nuevo.');
  return data;
}

function form(info, sent = null) {
  mount(root, html`<div class="part-card panel">
    <div class="part-brand"><img src="/logo.svg" alt="" width="40" height="40"><div><b>${info.org}</b><br><span class="hint">Seguridad, calidad y medio ambiente</span></div></div>
    <h1>Tu voz cuenta</h1>
    ${sent ? html`<div class="part-ok" role="status"><b>¡Gracias!</b> Recibimos tu aporte N° ${sent}. Prevención lo revisará y responderá en menos de 15 días.</div>` : html`<p>Cuéntanos un peligro que viste, una idea para trabajar mejor, una duda o una meta que propongas. <b>Puedes hacerlo de forma anónima.</b></p>`}
    <form class="form" id="f">
      <fieldset class="part-types"><legend>¿Qué quieres contar?</legend>${info.types.map((t, i) => html`<label class="chk"><input type="radio" name="tipo" value="${t}" ${i === 0 ? 'checked' : ''}> ${t}</label>`)}</fieldset>
      <label>Cuéntanos<textarea id="d" required minlength="5" maxlength="2000" rows="5" placeholder="Ej.: la escalera del acceso norte tiene un peldaño suelto"></textarea></label>
      <label>Obra o lugar<select id="o"><option value="">Prefiero no decir</option>${info.sites.map((s) => html`<option>${s}</option>`)}</select></label>
      <label>Tu nombre (opcional)<input id="n" maxlength="120" autocomplete="name" placeholder="Déjalo en blanco para enviarlo anónimo"></label>
      <p class="form-error" id="e" role="alert"></p>
      <button class="btn primary" type="submit">Enviar</button>
    </form>
    <p class="hint">Si ves un riesgo grave e inminente, detén el trabajo y avisa de inmediato a tu supervisor.</p>
  </div>`);
  $('#f').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = $('#f button[type="submit"]');
    btn.disabled = true;
    try {
      const r = await call('POST', { tipo: $('input[name="tipo"]:checked').value, descripcion: $('#d').value, obra: $('#o').value, autor: $('#n').value });
      form(info, r.number);
      window.scrollTo(0, 0);
    } catch (err) {
      $('#e').textContent = err.message;
      btn.disabled = false;
    }
  });
}

call('GET').then((info) => form(info)).catch((err) => mount(root, html`<div class="part-card panel"><h1>Enlace no disponible</h1><p>${err.message}</p><p class="hint">Pide a prevención de riesgos el enlace actualizado.</p></div>`));
