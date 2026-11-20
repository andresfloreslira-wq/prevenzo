// Votación online del Comité Paritario o del Delegado de SST: credencial personal (RUT + código) desde el celular.
import { $, html, mount } from './util.js';
import { renderBallot } from './ballot.js';

const [token, presetCode = ''] = location.hash.slice(1).split('.');
const root = $('#root');
const card = (inner) => mount(root, html`<div class="part-card panel">
  <div class="part-brand"><img src="/logo.svg" alt="" width="40" height="40"><div><b>Votación en línea</b><br><span class="hint">Secreta, segura y auditable · Prevenzo</span></div></div>${inner}</div>`);
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' }) : '');

function login(info) {
  card(html`<p class="hint">${info.org}</p><h1>${info.title}</h1>
    ${info.open ? html`<p>Ingresa tu RUT y el código de tu credencial.${info.closes_at ? html` La votación cierra el <b>${fmtDT(info.closes_at)}</b>.` : ''}</p>
      <form class="form" id="f">
        <label>RUT<input id="rut" required inputmode="text" autocomplete="off" placeholder="12.345.678-5"></label>
        <label>Código de tu credencial<input id="code" required autocomplete="off" placeholder="ABCD-1234" value="${presetCode ? `${presetCode.slice(0, 4)}-${presetCode.slice(4)}` : ''}" style="text-transform:uppercase;letter-spacing:.1em"></label>
        <p class="form-error" id="e" role="alert"></p>
        <button class="btn primary" type="submit">Continuar</button>
      </form>
      <p class="hint">¿No tienes credencial o la perdiste? Pídela a prevención de riesgos o vota en la mesa con tu cédula.</p>`
      : html`<div class="part-ok" role="status">${info.status === 'cerrada' ? 'La votación ya cerró. Gracias por participar.' : info.opens_at ? `La votación abre el ${fmtDT(info.opens_at)}.` : 'La votación aún no está abierta.'}</div>`}`);
  $('#f')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const auth = { rut: $('#rut').value.trim(), code: $('#code').value.trim() };
    if (!auth.rut || !auth.code) return;
    const box = document.createElement('div');
    card(html`<div id="b"></div>`);
    renderBallot($('#b'), info, auth, { token, onDone: done });
    void box;
  });
}

function done(r) {
  card(html`<h1>¡Voto registrado!</h1><div class="part-ok" role="status">Gracias por participar. Tu comprobante es <b class="mono" style="font-size:16px">${r.receipt}</b>.</div>
    <p class="hint">Guárdalo: con él puedes comprobar que tu voto fue contado, sin que nadie sepa por quién votaste.</p>
    <button class="btn" type="button" id="chk">Comprobar ahora</button><p id="chk-r" class="hint"></p>`);
  $('#chk').addEventListener('click', async () => {
    const res = await fetch(`/api/public/vote/${encodeURIComponent(token)}/receipt/${encodeURIComponent(r.receipt)}`).then((x) => x.json()).catch(() => ({}));
    $('#chk-r').textContent = res.counted ? '✓ Tu voto está en la urna electrónica.' : 'No encontramos ese comprobante.';
  });
}

fetch(`/api/public/vote/${encodeURIComponent(token)}`).then(async (res) => {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Enlace no disponible.');
  login(data);
}).catch((err) => card(html`<h1>Enlace no disponible</h1><p>${err.message}</p>`));
