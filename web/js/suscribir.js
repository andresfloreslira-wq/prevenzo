// Prueba gratis de Prevenzo (empresas y asesores): se crea la cuenta al tiro, sin tarjeta.
// Al terminar la prueba, se contrata desde la misma app (Configuración → Plan y pagos).
import { $, html, mount, isValidRut, normalizeRut } from './util.js';

const root = $('#root');
const params = new URLSearchParams(location.search);
const key = (location.hash.slice(1) || params.get('plan') || 'asesor').replace(/[^a-z0-9_-]/gi, '');
const codeParam = (params.get('codigo') || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;
const uf = (n) => `${Number(n).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
const fmt = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
const brand = html`<a href="https://prevenzo.cl" class="part-brand" style="text-decoration:none;color:inherit"><img src="/logo.svg" alt="" width="40" height="40"><div><b>Prevenzo</b><br><span class="hint">Prevención que se ve</span></div></a>`;

// Origen del anuncio (utm): viene en el enlace o se recuerda en esta pestaña.
for (const k of ['utm_source', 'utm_campaign']) { const v = params.get(k); if (v) { try { sessionStorage.setItem('pz.' + k, v); } catch { /* sin almacenamiento */ } } }
const utm = () => { const get = (k) => params.get(k) || (() => { try { return sessionStorage.getItem('pz.' + k); } catch { return null; } })(); return { utm_source: get('utm_source') || undefined, utm_campaign: get('utm_campaign') || undefined }; };
// Embudo anónimo (sin datos personales): vio la página, empezó el formulario, lo envió, error o cuenta creada.
const sent = new Set();
function step(page, once = true) {
  if (once && sent.has(page)) return;
  sent.add(page);
  try { fetch('/api/public/site/visit', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify({ page, referrer: document.referrer, ...utm() }) }).catch(() => {}); } catch { /* sin red */ }
}
// Píxel de Meta (solo si está configurado en Plataforma): mide qué anuncios traen inscripciones.
let pixelReady = false;
function pixel(ev, data) { try { if (pixelReady) window.fbq('track', ev, data); } catch { /* sin píxel */ } }
fetch('/api/public/site/pixel').then((r) => r.json()).then(({ pixel_id: id }) => {
  if (!id) return;
  /* eslint-disable */
  !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');
  /* eslint-enable */
  window.fbq('init', id); window.fbq('track', 'PageView'); pixelReady = true;
}).catch(() => {});

function page(p) {
  step('/suscribir');
  const form = p.open ? html`<form class="form" id="f" novalidate>
      <input name="website" id="hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px" aria-hidden="true">
      <label>Nombre completo<input id="name" required autocomplete="name" placeholder="Ej: Camila Rojas"></label>
      <label>Correo<input id="email" type="email" required autocomplete="email" inputmode="email" placeholder="tu@empresa.cl"><span class="hint">Aquí te llega el enlace para crear tu contraseña.</span></label>
      <label>WhatsApp<input id="phone" type="tel" required autocomplete="tel" inputmode="tel" placeholder="+56 9 1234 5678"><span class="hint">Para ayudarte a dejar tu cuenta lista.</span></label>
      ${p.advisor ? '' : html`<label>Nombre de la empresa<input id="company" required autocomplete="organization"></label>`}
      <label>${p.advisor ? 'Tu RUT' : 'RUT de la empresa'}<input id="rut" required inputmode="text" placeholder="${p.advisor ? '12.345.678-5' : '76.123.456-7'}"></label>
      ${p.advisor ? html`<label>Nombre de tu consultora (opcional)<input id="company" autocomplete="organization"></label>` : ''}
      ${codeParam ? html`<p class="hint">🏷️ Tu código <b>${codeParam}</b> queda guardado: se aplica cuando contrates.</p>` : ''}
      <label class="check"><input type="checkbox" id="t1"> <span>Acepto los <a href="/api/public/signup/${p.key}/terms" target="_blank" rel="noopener">términos y condiciones</a> y el tratamiento de mis datos para usar la prueba (Ley 21.719).</span></label>
      <p class="form-error" id="e" role="alert"></p>
      <button class="btn primary sub-cta" type="submit" id="go">Empezar mis ${p.trial_days} días gratis</button>
      <p class="hint" style="text-align:center">Sin tarjeta · cuenta lista al instante · cancelas cuando quieras</p>
    </form>` : html`<div class="banner" role="status"><span>Las pruebas gratis se reabren muy pronto. Escríbenos a <a href="mailto:ventas@prevenzo.cl">ventas@prevenzo.cl</a> y te activamos una.</span></div>`;
  mount(root, html`${brand}
    <section class="sub-hero">
      <span class="tag">🎁 ${p.trial_days} días gratis · sin tarjeta</span>
      <h1>${p.advisor ? 'Maneja a todos tus clientes desde el celular' : 'La prevención de tu empresa, al día y desde el celular'}</h1>
      <p>${p.advisor ? 'Agenda de visitas, informes con tu logo, charlas, AST y documentos de cada cliente en un solo lugar.' : 'Charlas y AST firmadas, permisos de trabajo, EPP firmado, documentos de cada trabajador y DS 44 — todo listo para una fiscalización.'}</p>
    </section>
    <div class="sub-grid sub-grid-form">
      <section class="panel sub-form">
        <h2 style="margin-top:0">Crea tu cuenta en 1 minuto</h2>
        ${form}
        <p class="hint">¿Ya tienes cuenta? <a href="/">Inicia sesión</a></p>
      </section>
      <aside class="sub-plan">
        <h2>Plan ${p.name}</h2>
        ${p.others.length > 1 ? html`<label class="hint" style="display:block;margin:-4px 0 8px">Cambiar plan <select id="plan-sel" style="margin-left:6px;color:#1b1b1b;background:#fff">${p.others.map((o) => html`<option value="${o.key}" style="color:#1b1b1b;background:#fff" ${o.key === p.key ? 'selected' : ''}>${o.name}</option>`)}</select></label>` : ''}
        <p style="margin:0">${p.description}</p>
        <ul>${p.features.map((f) => html`<li>${f}</li>`)}</ul>
        <div class="trial-steps"><b>Cómo funciona</b><ol><li>Creas tu cuenta y entras al tiro: la usas completa por ${p.trial_days} días${p.advisor ? ', con tu panel de asesor' : ', con tu equipo y tus obras'}.</li><li>Te avisamos antes de que termine.</li><li>Si te gusta, contratas desde la app y sigues con todo lo que registraste.</li></ol></div>
        <div class="sub-price"><span class="hint">Después de la prueba</span><div><b>${uf(p.final_uf)}</b> + IVA / mes ${p.promo ? html`<span class="old">${uf(p.price_uf)}</span> -${p.promo.pct}%` : ''}</div><span class="hint">≈ ${clp(p.final_clp)} al mes con IVA${p.setup_uf ? ` · implementación ${uf(p.setup_uf)} + IVA` : ''}. Si no contratas, no pagas nada.</span></div>
      </aside>
    </div>
    <div class="banner" role="note" style="margin:16px 0 0;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <span>${p.advisor ? html`🏢 <b>¿Eres una empresa?</b> Prueba el plan Pyme para tu equipo y tus obras.` : html`👷 <b>¿Eres prevencionista o asesor independiente?</b> Tu plan es Asesor: manejas a todos tus clientes desde una cuenta.`}</span>
      <button class="btn small" type="button" id="switch-aud">${p.advisor ? 'Soy empresa' : 'Soy prevencionista'}</button>
    </div>`);
  $('#plan-sel')?.addEventListener('change', (e) => { location.hash = e.target.value; load(); });
  $('#switch-aud')?.addEventListener('click', () => { location.hash = p.advisor ? 'pyme' : 'asesor'; load(); window.scrollTo(0, 0); });
  $('#f')?.addEventListener('focusin', () => step('/suscribir/form'));
  $('#f')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    step('/suscribir/envio', false);
    const err = $('#e'); err.textContent = '';
    const v = (id) => ($(`#${id}`)?.value ?? '').trim();
    const bad = (msg, id) => { err.textContent = msg; $(`#${id}`)?.focus(); step('/suscribir/error', false); };
    if (v('name').length < 5) return bad('Escribe tu nombre completo.', 'name');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v('email'))) return bad('Revisa tu correo.', 'email');
    if (v('phone').replace(/\D/g, '').length < 8) return bad('Escribe tu WhatsApp para ayudarte a partir.', 'phone');
    if (!p.advisor && v('company').length < 3) return bad('Escribe el nombre de tu empresa.', 'company');
    if (!isValidRut(normalizeRut(v('rut')) ?? '')) return bad('El RUT no es válido. Revisa el dígito verificador.', 'rut');
    if (!$('#t1').checked) return bad('Marca la casilla para aceptar los términos.', 't1');
    const btn = $('#go'); btn.disabled = true; btn.textContent = 'Creando tu cuenta…';
    try {
      const res = await fetch('/api/public/trial', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify({
        plan: p.key, name: v('name'), email: v('email'), rut: v('rut'), phone: v('phone'), company: v('company'), coupon: codeParam || undefined, accept_terms: true, website: $('#hp').value, ...utm(),
      }) });
      const r = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(r.error || 'No se pudo crear la cuenta.');
      step('/suscribir/ok', false);
      pixel('CompleteRegistration', { content_name: p.key }); pixel('StartTrial', { value: 0, currency: 'CLP', predicted_ltv: Math.round(p.final_clp * 12) });
      done(p, r);
    } catch (ex) { step('/suscribir/error', false); err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Intentar de nuevo'; }
  });
}

function done(p, r) {
  mount(root, html`${brand}<section class="panel" style="max-width:620px;margin:24px auto">
    <h1 style="margin-top:0">¡Tu prueba de Prevenzo empezó! 🎉</h1>
    <div class="part-ok" role="status">Te enviamos un correo a <b>${r.email}</b> para que crees tu contraseña (revisa también spam o promociones).</div>
    <p>Tienes el plan <b>${p.name}</b> completo hasta el <b>${fmt(r.until)}</b>. Al entrar te guiamos paso a paso: ${p.advisor ? 'tu logo, tus clientes, tu agenda de visitas y tu primer informe' : 'tu logo, tu primera obra, tus trabajadores, tu equipo y tu primer registro'}.</p>
    <p class="hint">Antes de que termine te avisamos. Si te gusta, contratas desde la app (Configuración → Plan y pagos) y sigues con todo lo que registraste.</p>
    <a class="btn primary" href="/">Ir a Prevenzo</a>
  </section>`);
  window.scrollTo(0, 0);
}

function load() {
  const k = (location.hash.slice(1) || key).replace(/[^a-z0-9_-]/gi, '');
  fetch(`/api/public/trial/${encodeURIComponent(k)}`).then(async (res) => {
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || 'Plan no disponible.');
    page(d);
  }).catch((err) => mount(root, html`${brand}<section class="panel" style="max-width:560px;margin:24px auto"><h1>Plan no disponible</h1><p>${err.message}</p><a class="btn" href="https://prevenzo.cl/#planes">Ver planes</a></section>`));
}
load();
