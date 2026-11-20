// Crear la contraseña desde el correo de bienvenida o recuperar una olvidada (enlace de un solo uso).
import { $, html, mount } from './util.js';

const token = location.hash.slice(1);
// El enlace no debe quedar en el historial ni viajar a otras páginas.
try { history.replaceState(null, '', location.pathname); } catch { /* sin historial */ }
const root = $('#root');

async function call(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar. Inténtalo de nuevo.');
  return data;
}

const brand = html`<div class="login-brand"><img src="/logo-horizontal.svg" alt="Prevenzo, prevención que se ve" width="300" height="79"></div>`;

function fail(message) {
  mount(root, html`<div class="panel login-card">${brand}<h2 style="margin:0;font-size:18px">Enlace no disponible</h2><p>${message}</p>
    <a class="btn primary" href="/">Ir a Prevenzo</a></div>`);
}

function form(info) {
  const welcome = info.purpose === 'welcome';
  mount(root, html`<form class="panel login-card" id="f">${brand}
    <h2 style="margin:0;font-size:18px">${welcome ? `¡Bienvenido, ${info.name.split(' ')[0]}!` : 'Crea una contraseña nueva'}</h2>
    <p class="hint" style="margin:0">${welcome ? `${info.org} te dio acceso a Prevenzo. Crea tu contraseña para entrar.` : 'Elige una contraseña que no uses en otros sitios.'}</p>
    <label>Tu usuario<input type="email" value="${info.email}" readonly autocomplete="username"></label>
    <label for="p1">Contraseña nueva<input id="p1" type="password" required minlength="10" autocomplete="new-password" autofocus></label>
    <label for="p2">Repite la contraseña<input id="p2" type="password" required minlength="10" autocomplete="new-password"></label>
    <p class="hint" style="margin:0">Mínimo 10 caracteres. Una frase corta funciona bien, por ejemplo "casco naranjo en obra 7".</p>
    <p id="e" class="form-error" role="alert" hidden></p>
    <button class="btn primary" type="submit">${welcome ? 'Crear contraseña y entrar' : 'Guardar contraseña'}</button>
  </form>`);
  $('#f').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const err = $('#e');
    err.hidden = true;
    if ($('#p1').value !== $('#p2').value) { err.textContent = 'Las contraseñas no coinciden.'; err.hidden = false; return; }
    const btn = $('#f button[type="submit"]');
    btn.disabled = true;
    try {
      await call('/api/auth/reset', { token, password: $('#p1').value });
      mount(root, html`<div class="panel login-card">${brand}<h2 style="margin:0;font-size:18px">¡Listo! ✅</h2>
        <p>Tu contraseña quedó guardada. Ya puedes entrar con tu correo <b>${info.email}</b>.</p>
        <a class="btn primary" href="/">Entrar a Prevenzo</a>
        <a class="linkbtn" href="/manuales/usuario.html" target="_blank" rel="noopener" style="align-self:center">📘 Ver el manual de usuario</a></div>`);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.disabled = false;
    }
  });
}

if (!token) fail('Falta el código del enlace. Abre el enlace completo desde tu correo.');
else call('/api/auth/reset/check', { token }).then(form).catch((e) => fail(e.message));
