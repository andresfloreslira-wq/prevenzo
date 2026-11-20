import { $, html, mount } from '../util.js';
import { api } from '../api.js';
import { busy } from '../ui.js';
import { showDeviceButton } from '../panic.js';

export function render(root, onSuccess) {
  mount(root, shell(html`
      <form id="login-form" class="panel login-card">
        <div class="login-brand">
          <img src="/logo-horizontal.svg" alt="Prevenzo, prevención que se ve. Un producto de AFL Solutions" width="300" height="79">
        </div>
        <label for="email">Correo
          <input id="email" name="email" type="email" required autocomplete="username" autofocus>
        </label>
        <label for="password">Contraseña
          <input id="password" name="password" type="password" required autocomplete="current-password">
        </label>
        <p id="login-error" class="form-error" role="alert" hidden></p>
        <button class="btn primary" type="submit">Entrar</button>
        <button class="linkbtn" type="button" id="forgot" style="align-self:center">¿Olvidaste tu contraseña?</button>
        <a class="linkbtn" href="/manuales/usuario.html" target="_blank" rel="noopener" style="align-self:center">📘 Manual de usuario</a>
      </form>
      <p class="login-signup">¿No tienes cuenta? <a href="/suscribir.html?plan=pyme">Prueba gratis 10 días</a></p>`));
  startBanners(root);
  showDeviceButton(); // celular con el botón de emergencia activo: "🚨 EMERGENCIA" sin iniciar sesión

  $('#forgot').addEventListener('click', () => renderForgot(root, onSuccess, $('#email').value));

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const error = $('#login-error');
    error.hidden = true;
    const button = $('button[type="submit"]', e.target);
    try {
      const r = await busy(button, () => api.post('/api/auth/login', { email: $('#email').value, password: $('#password').value }));
      if (r?.mfa_required) { renderMfa(root, onSuccess, r.mfa_token); return; }
      await onSuccess();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
  });
}

// Segundo paso: código de la app autenticadora (o un código de respaldo).
function renderMfa(root, onSuccess, token) {
  mount(root, shell(html`
      <form id="mfa-form" class="panel login-card">
        <div class="login-brand"><img src="/logo-horizontal.svg" alt="Prevenzo" width="300" height="79"></div>
        <h2 style="margin:0;font-size:18px">🔐 Verificación en dos pasos</h2>
        <p class="hint" style="margin:0">Abre tu app autenticadora (Google Authenticator, Microsoft Authenticator, Authy…) y escribe el código de 6 dígitos de Prevenzo.</p>
        <label for="mfa-code">Código<input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="11" required autofocus style="font-size:24px;letter-spacing:.3em;text-align:center"></label>
        <p id="mfa-error" class="form-error" role="alert" hidden></p>
        <button class="btn primary" type="submit">Verificar</button>
        <p class="hint" style="margin:0;text-align:center">¿Perdiste el celular? Escribe uno de tus <b>códigos de respaldo</b> (formato ABCDE-FGHIJ).</p>
        <button class="linkbtn" type="button" id="mfa-back" style="align-self:center">Volver</button>
      </form>`));
  startBanners(root);
  $('#mfa-back').addEventListener('click', () => render(root, onSuccess));
  $('#mfa-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#mfa-error'); err.hidden = true;
    try {
      await busy($('button[type="submit"]', e.target), () => api.post('/api/auth/mfa', { mfa_token: token, code: $('#mfa-code').value }));
      await onSuccess();
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
      if (ex.status === 401) setTimeout(() => render(root, onSuccess), 2500);
    }
  });
}

function renderForgot(root, onSuccess, email = '') {
  mount(root, shell(html`
      <form id="forgot-form" class="panel login-card">
        <div class="login-brand">
          <img src="/logo-horizontal.svg" alt="Prevenzo" width="300" height="79">
        </div>
        <h2 style="margin:0;font-size:18px">Recuperar contraseña</h2>
        <p class="hint" style="margin:0">Escribe tu correo y te enviaremos un enlace para crear una contraseña nueva. El enlace dura 1 hora.</p>
        <label for="f-email">Correo
          <input id="f-email" type="email" required autocomplete="username" value="${email}" autofocus>
        </label>
        <p id="f-msg" class="hint" role="status" hidden></p>
        <p id="f-error" class="form-error" role="alert" hidden></p>
        <button class="btn primary" type="submit">Enviar enlace</button>
        <button class="linkbtn" type="button" id="back" style="align-self:center">Volver a entrar</button>
      </form>`));
  startBanners(root);
  $('#back').addEventListener('click', () => render(root, onSuccess));
  $('#forgot-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#f-error');
    err.hidden = true;
    try {
      const r = await busy($('button[type="submit"]', e.target), () => api.post('/api/auth/forgot', { email: $('#f-email').value }));
      const msg = $('#f-msg');
      msg.textContent = r.message;
      msg.hidden = false;
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}

// Primer ingreso con clave temporal: la persona crea su propia contraseña antes de usar el sistema.
export function renderMustChange(root, user, onDone, onLogout) {
  mount(root, html`
    <div class="login">
      <form id="mc-form" class="panel login-card">
        <div class="login-brand">
          <img src="/logo-horizontal.svg" alt="Prevenzo" width="300" height="79">
        </div>
        <h2 style="margin:0;font-size:18px">Hola ${user.full_name.split(' ')[0]}, crea tu contraseña</h2>
        <p class="hint" style="margin:0">Entraste con una contraseña temporal. Por seguridad, crea una propia de al menos 10 caracteres.</p>
        <label for="mc-cur">Contraseña temporal
          <input id="mc-cur" type="password" required autocomplete="current-password">
        </label>
        <label for="mc-new">Contraseña nueva
          <input id="mc-new" type="password" required minlength="10" autocomplete="new-password">
        </label>
        <label for="mc-rep">Repite la contraseña nueva
          <input id="mc-rep" type="password" required minlength="10" autocomplete="new-password">
        </label>
        <p id="mc-error" class="form-error" role="alert" hidden></p>
        <button class="btn primary" type="submit">Guardar y entrar</button>
        <button class="linkbtn" type="button" id="mc-out" style="align-self:center">Cerrar sesión</button>
      </form>
    </div>`);
  $('#mc-out').addEventListener('click', onLogout);
  $('#mc-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#mc-error');
    err.hidden = true;
    if ($('#mc-new').value !== $('#mc-rep').value) { err.textContent = 'Las contraseñas nuevas no coinciden.'; err.hidden = false; return; }
    try {
      await busy($('button[type="submit"]', e.target), () => api.post('/api/auth/password', { current: $('#mc-cur').value, next: $('#mc-new').value }));
      await onDone();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  });
}

// ───────── Banners de la pantalla de ingreso ─────────
// Panel con diapositivas que la plataforma edita en Plataforma → "Banners del login".
// Si la consulta falla (sin señal, servidor caído) se muestra una diapositiva fija: el ingreso nunca se bloquea.
const STATIC_SLIDE = { id: 'fija', title: 'Prevención que se ve', text: 'Hallazgos, charlas, inspecciones, permisos y emergencias de tus obras en un solo lugar, desde el celular.', style: 'verde', image: null, cta_label: null, cta_url: null };
const ROTATE_MS = 6000;
const STYLES = ['verde', 'naranjo', 'oscuro'];
let bannersReq = null; // una sola consulta por carga de página (se reutiliza al ir a "Olvidé mi contraseña")
let rotateTimer = null;

const loadBanners = () => {
  bannersReq ??= fetch('/api/public/login-banners', { cache: 'no-store', headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((d) => (Array.isArray(d.banners) && d.banners.length ? d.banners : [STATIC_SLIDE]))
    .catch(() => { bannersReq = null; return [STATIC_SLIDE]; });
  return bannersReq;
};

// Pantalla dividida: banners a la izquierda (arriba en el celular) y el formulario a la derecha.
function shell(form) {
  return html`<div class="login login-split">
    <section class="lb" aria-roledescription="carrusel" aria-label="Novedades de Prevenzo">
      <div class="lb-brand" aria-hidden="true"><img src="/logo.svg" alt="" width="40" height="40"><span>PREVENZO</span></div>
      <div class="lb-track" aria-live="off">${slideTpl(STATIC_SLIDE, 0, 1)}</div>
      <div class="lb-dots" role="group" aria-label="Elegir diapositiva"></div>
    </section>
    <div class="login-side">${form}</div>
  </div>`;
}

const safeUrl = (u) => (typeof u === 'string' && (/^\/(?![/\\])/.test(u) || /^https:\/\//i.test(u)) ? u : null);
export function slideTpl(b, i = 0, n = 1) {
  const style = STYLES.includes(b.style) ? b.style : 'verde';
  const url = b.cta_label ? safeUrl(b.cta_url) : null;
  const ext = url && /^https:/i.test(url);
  return html`<article class="lb-slide lb-${style}${b.image ? ' has-img' : ''}${i ? '' : ' on'}" role="group" aria-roledescription="diapositiva" aria-label="${i + 1} de ${n}: ${b.title}" data-i="${i}" ${i ? 'hidden' : ''}>
    ${b.image ? html`<img class="lb-img" src="${b.image}" alt="" loading="${i ? 'lazy' : 'eager'}">` : ''}
    <div class="lb-body">
      <h2 class="lb-title">${b.title}</h2>
      ${b.text ? html`<p class="lb-text">${b.text}</p>` : ''}
      ${url ? html`<a class="lb-cta" href="${url}" ${ext ? html`target="_blank" rel="noopener"` : ''}>${b.cta_label} →</a>` : ''}
    </div>
  </article>`;
}

async function startBanners(root) {
  clearInterval(rotateTimer);
  const box = $('.lb', root);
  if (!box) return;
  const slides = await loadBanners();
  if (!box.isConnected) return; // la persona ya cambió de pantalla
  const track = $('.lb-track', box);
  const dots = $('.lb-dots', box);
  mount(track, html`${slides.map((b, i) => slideTpl(b, i, slides.length))}`);
  const items = [...track.querySelectorAll('.lb-slide')];
  // Las diapositivas se ven con un fundido; las ocultas no reciben foco.
  items.forEach((el, i) => { el.hidden = false; el.classList.toggle('on', i === 0); el.inert = i !== 0; el.setAttribute('aria-hidden', String(i !== 0)); });
  if (slides.length < 2) { dots.hidden = true; return; }
  mount(dots, html`${slides.map((b, i) => html`<button type="button" class="lb-dot" data-i="${i}" aria-label="Ver diapositiva ${i + 1}: ${b.title}" ${i === 0 ? html`aria-current="true"` : ''}></button>`)}`);
  let cur = 0;
  const show = (i) => {
    cur = (i + slides.length) % slides.length;
    items.forEach((el, k) => { el.classList.toggle('on', k === cur); el.inert = k !== cur; el.setAttribute('aria-hidden', String(k !== cur)); });
    dots.querySelectorAll('.lb-dot').forEach((d, k) => (k === cur ? d.setAttribute('aria-current', 'true') : d.removeAttribute('aria-current')));
  };
  dots.addEventListener('click', (e) => { const d = e.target.closest('.lb-dot'); if (d) show(Number(d.dataset.i)); });
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduced) { track.setAttribute('aria-live', 'polite'); return; }
  let paused = false;
  const pause = (v) => { paused = v; track.setAttribute('aria-live', v ? 'polite' : 'off'); };
  box.addEventListener('mouseenter', () => pause(true));
  box.addEventListener('mouseleave', () => pause(box.contains(document.activeElement)));
  box.addEventListener('focusin', () => pause(true));
  box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) pause(box.matches(':hover')); });
  rotateTimer = setInterval(() => {
    if (!box.isConnected) { clearInterval(rotateTimer); return; }
    if (!paused && !document.hidden) show(cur + 1);
  }, ROTATE_MS);
}
