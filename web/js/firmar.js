// Firma en línea del contrato de Prevenzo (firma electrónica simple, Ley 19.799).
// #<token> → revisar y firmar · #v=<código> → verificar un contrato firmado.
import { $, html, mount, raw, isValidRut, normalizeRut } from './util.js';
import { createSigPad } from './sigpad.js';

const root = $('#root');
const hash = location.hash.slice(1);
const fmtDT = (iso) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'long', timeStyle: 'short' }) : '');
const brand = html`<div class="part-brand"><img src="/logo.svg" alt="" width="40" height="40"><div><b>Firma electrónica de contrato</b><br><span class="hint">Prevenzo · Ley 19.799 sobre firma electrónica</span></div></div>`;
const card = (inner) => mount(root, html`<div class="part-card panel">${brand}${inner}</div>`);
const post = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo completar. Inténtalo de nuevo.');
  return data;
};

async function verify(code) {
  try {
    const res = await fetch(`/api/public/contract-verify/${encodeURIComponent(code)}`);
    const v = await res.json();
    if (!res.ok) throw new Error(v.error);
    card(html`<h1>Contrato verificado ✓</h1>
      <div class="part-ok" role="status">El contrato <b>${v.number}</b> existe y está <b>${v.status.toLowerCase()}</b> por ambas partes.</div>
      <dl class="kv"><dt>Proveedor</dt><dd>${v.provider}</dd><dt>Cliente</dt><dd>${v.client}</dd><dt>Firmó por el Cliente</dt><dd>${v.signer}</dd>
        <dt>Firma del Proveedor</dt><dd>${fmtDT(v.provider_signed_at)}</dd><dt>Firma del Cliente</dt><dd>${fmtDT(v.signed_at)}</dd>
        <dt>Términos</dt><dd>${v.terms_version}</dd><dt>Huella del documento</dt><dd class="mono" style="word-break:break-all;font-size:11px">${v.final_hash}</dd></dl>
      <a class="btn primary" href="/api/public/contract-verify/${encodeURIComponent(code)}/document" target="_blank" rel="noopener">Ver y descargar el contrato firmado</a>`);
  } catch (err) {
    card(html`<h1>No se pudo verificar</h1><p>${err.message}</p>`);
  }
}

function signed(token, info, r) {
  card(html`<h1>¡Contrato firmado!</h1>
    <div class="part-ok" role="status">El contrato <b>${info.number}</b> quedó firmado por ambas partes. Te enviamos una copia por correo.</div>
    <p>Código de verificación: <b class="mono" style="font-size:16px">${r.verify_code}</b></p>
    <p class="hint">Con este código cualquiera puede comprobar que el contrato es auténtico y no fue modificado.</p>
    <a class="btn primary" href="/api/public/contract/${encodeURIComponent(token)}/document" target="_blank" rel="noopener">Ver y descargar el contrato firmado (PDF)</a>`);
}

function review(token, info) {
  if (info.status !== 'enviado') {
    card(html`<p class="hint">${info.provider} · ${info.client}</p><h1>Contrato ${info.number}</h1>
      <div class="${info.status === 'firmado' ? 'part-ok' : 'banner'}" role="status">Este contrato está <b>${info.status_label.toLowerCase()}</b>.${info.status === 'vencido' ? ' Pide un enlace nuevo a quien te lo envió.' : ''}</div>
      ${info.status === 'firmado' ? html`<a class="btn primary" href="/api/public/contract/${encodeURIComponent(token)}/document" target="_blank" rel="noopener">Ver el contrato firmado</a>` : ''}`);
    return;
  }
  mount(root, html`<div class="part-card panel">${brand}
    <p class="hint" style="margin-top:12px">${info.provider} te envía para firma</p>
    <h1 style="margin-top:2px">Contrato ${info.number} · ${info.client}</h1>
    <p>Lee el contrato completo, con sus Términos y condiciones (Anexo A) y el anexo de datos personales (Anexo B). Al final podrás firmarlo aquí mismo. El enlace vence el ${fmtDT(info.expires_at)}</p>
    <div class="sign-doc" id="doc" tabindex="0" aria-label="Texto del contrato">${raw(info.body_html)}</div>
    <p class="hint" id="scroll-hint">↓ Desplázate hasta el final del documento para habilitar la firma.</p>
    <form class="form" id="f" hidden>
      <h2 style="margin:6px 0 0">Firma del representante del Cliente</h2>
      <div class="row2"><label>Nombre completo<input id="n" required autocomplete="name" value="${info.signer.name ?? ''}"></label>
        <label>RUT<input id="r" required value="${info.signer.rut ?? ''}" placeholder="12.345.678-5"></label></div>
      <label>Cargo<input id="c" required placeholder="Gerente general, representante legal…"></label>
      <label class="check"><input type="checkbox" id="a1"> He leído y acepto el contrato de suscripción y prestación de servicios.</label>
      <label class="check"><input type="checkbox" id="a2"> Acepto los Términos y condiciones de uso (Anexo A, ${info.terms_version}).</label>
      <label class="check"><input type="checkbox" id="a3"> Acepto el Anexo B de tratamiento de datos personales.</label>
      <label class="check"><input type="checkbox" id="a4"> Declaro tener facultades suficientes para representar y obligar a ${info.client}.</label>
      <div><span class="hint">Firma con el dedo, el lápiz o el mouse</span>
        <canvas class="sign-pad" id="pad" aria-label="Recuadro para firmar"></canvas>
        <button class="btn small" type="button" id="clr">Borrar firma</button></div>
      ${info.needs_otp ? html`<div class="sign-otp"><span>Para confirmar tu identidad te enviaremos un código a <b>${info.signer.email_masked}</b>.</span>
        <div class="row2"><button class="btn" type="button" id="otp-send">Enviarme el código</button><input id="otp" inputmode="numeric" maxlength="6" placeholder="Código de 6 dígitos" aria-label="Código de verificación" autocomplete="one-time-code"></div><span class="hint" id="otp-msg"></span></div>` : ''}
      <p class="form-error" id="e" role="alert"></p>
      <button class="btn primary" type="submit" id="go">Firmar contrato</button>
      <p class="hint">Al firmar quedará registrado tu nombre, RUT, cargo, la fecha y hora, tu dirección IP y la huella digital del documento (<span class="mono">${info.body_hash.slice(0, 16)}…</span>). Tendrá la misma validez que tu firma en papel.</p>
    </form>
    <details style="margin-top:14px"><summary>No estoy de acuerdo con el contrato</summary>
      <form class="form" id="rej"><label>Cuéntanos qué hay que corregir<textarea id="why" rows="3" required></textarea></label><p class="form-error" id="rej-e" role="alert"></p><button class="btn" type="submit">Rechazar y avisar</button></form></details>
  </div>`);

  const doc = $('#doc');
  const form = $('#f');
  let pad = null;
  const unlock = () => {
    if (!form.hidden) return;
    form.hidden = false;
    $('#scroll-hint').textContent = '✓ Llegaste al final. Completa tus datos y firma.';
    pad = createSigPad($('#pad'));
  };
  doc.addEventListener('scroll', () => { if (doc.scrollTop + doc.clientHeight >= doc.scrollHeight - 30) unlock(); });
  if (doc.scrollHeight <= doc.clientHeight + 30) unlock();
  $('#clr').addEventListener('click', () => pad?.clear());
  $('#otp-send')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try { const r = await post(`/api/public/contract/${encodeURIComponent(token)}/otp`, {}); $('#otp-msg').textContent = `Código enviado a ${r.to}. Vence en ${r.minutes} minutos. Revisa también spam.`; $('#otp').focus(); }
    catch (err) { $('#otp-msg').textContent = err.message; }
    setTimeout(() => { e.target.disabled = false; }, 30000);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#e');
    err.textContent = '';
    const rut = normalizeRut($('#r').value);
    if (!rut || !isValidRut(rut)) { err.textContent = 'El RUT no es válido.'; return; }
    if (!['#a1', '#a2', '#a3', '#a4'].every((id) => $(id).checked)) { err.textContent = 'Marca las cuatro aceptaciones para firmar.'; return; }
    if (!pad || pad.isEmpty()) { err.textContent = 'Dibuja tu firma en el recuadro.'; return; }
    if (info.needs_otp && !/^\d{6}$/.test($('#otp').value.trim())) { err.textContent = 'Ingresa el código de 6 dígitos que te enviamos al correo.'; return; }
    const btn = $('#go');
    btn.disabled = true; btn.textContent = 'Firmando…';
    try {
      const r = await post(`/api/public/contract/${encodeURIComponent(token)}/sign`, {
        name: $('#n').value.trim(), rut, role: $('#c').value.trim(), otp: $('#otp')?.value.trim() ?? '', signature: pad.toDataURL(), hash: info.body_hash,
        accept_contract: true, accept_terms: true, accept_data: true, authority: true,
      });
      signed(token, info, r);
      window.scrollTo(0, 0);
    } catch (ex) {
      err.textContent = ex.message; btn.disabled = false; btn.textContent = 'Firmar contrato';
    }
  });
  $('#rej').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await post(`/api/public/contract/${encodeURIComponent(token)}/reject`, { reason: $('#why').value }); card(html`<h1>Contrato rechazado</h1><div class="part-ok" role="status">Avisamos a ${info.provider} con tu comentario. Te enviarán una versión corregida.</div>`); }
    catch (ex) { $('#rej-e').textContent = ex.message; }
  });
}

if (hash.startsWith('v=')) verify(decodeURIComponent(hash.slice(2)));
else if (!hash) card(html`<h1>Enlace incompleto</h1><p>Abre el enlace completo que recibiste por correo o WhatsApp.</p>`);
else {
  fetch(`/api/public/contract/${encodeURIComponent(hash)}`).then(async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Enlace no disponible.');
    review(hash, data);
  }).catch((err) => card(html`<h1>Enlace no disponible</h1><p>${err.message}</p>`));
}
