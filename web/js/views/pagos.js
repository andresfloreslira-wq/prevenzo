// Configuración → Plan y pagos (administrador de la empresa): plan, estado de la cuenta, cobros y tarjeta.
import { $, html, mount, fmtDate } from '../util.js';
import { api } from '../api.js';
import { busy, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';

const clp = (n) => `$${Math.round(n ?? 0).toLocaleString('es-CL')}`;
const uf = (n) => `${Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
const PILL = { pendiente: 'warn', pagado: 'ok', rechazado: 'crit', anulado: 'mute' };
const ST = { al_dia: 'ok', atrasado: 'warn', solo_lectura: 'crit', suspendido: 'crit' };

export async function renderBillingPanel(body) {
  const b = await api.get('/api/billing');
  if (b.trial && b.trial.status !== 'convertida') { await renderConvert(body, b); return; }
  const due = b.invoices.filter((i) => i.can_pay);
  mount(body, html`
    <div class="grid g2e">
      <section class="panel"><h2>Tu plan</h2>
        <dl class="kv"><dt>Plan</dt><dd><b>${b.plan?.name ?? '—'}</b></dd><dt>Modalidad</dt><dd>${b.billing_label}</dd>
          <dt>Valor</dt><dd>${uf(b.billing === 'anual' ? b.period_uf : b.monthly_uf)} + IVA ${b.billing === 'anual' ? 'al año' : 'al mes'} <span class="hint">(≈ ${clp((b.billing === 'anual' ? b.period_uf : b.monthly_uf) * b.uf.value * 1.19)} con IVA)</span></dd>
          <dt>Inicio</dt><dd>${b.started_on ? fmtDate(b.started_on) : '—'}</dd>
          <dt>Estado</dt><dd><span class="pill ${ST[b.status]}">${b.status_label}</span></dd>
          <dt>Correo de cobro</dt><dd>${b.email ?? '—'} <button class="btn small" type="button" id="bl-mail">Cambiar</button></dd>
          <dt>Código de descuento</dt><dd>${b.coupon ? html`🏷️ <b>${b.coupon.code}</b>: ${b.coupon.offer}${b.coupon.until ? html` <span class="hint">(hasta el ${fmtDate(b.coupon.until)})</span>` : ''}`
            : html`<form id="bl-cp" style="display:flex;gap:6px;flex-wrap:wrap"><input id="bl-cp-in" placeholder="¿Tienes un código?" maxlength="30" style="text-transform:uppercase;max-width:220px" aria-label="Código de descuento"><button class="btn small primary" type="submit">Aplicar</button></form>`}</dd></dl>
        ${b.status !== 'al_dia' ? html`<div class="banner" role="alert"><span>${b.status === 'atrasado' ? `Tienes un pago vencido. Si pasan ${b.rules.readonly_days} días desde el vencimiento, la cuenta queda en solo lectura.` : b.status === 'solo_lectura' ? 'Tu cuenta está en solo lectura por pagos pendientes: puedes ver y descargar, pero no registrar.' : 'Tu cuenta está suspendida por pagos pendientes.'} Al pagar se restablece de inmediato.</span></div>` : ''}
      </section>
      <section class="panel"><h2>Pago automático</h2>
        ${b.online ? (b.card ? html`<p>💳 <b>${b.card.brand} terminada en ${b.card.last4}</b><br><span class="hint">Inscrita el ${fmtDate(b.card.at)}. Cada cobro se carga solo a esta tarjeta y te llega el comprobante por correo.</span></p>
            <div class="btns"><button class="btn" type="button" id="bl-card">Cambiar tarjeta</button><button class="btn" type="button" id="bl-uncard">Quitar tarjeta</button></div>`
          : html`<p>Inscribe una tarjeta de crédito o débito y olvídate de pagar cada mes: el cobro se hace solo en su fecha. La inscripción es en la página segura de Flow; Prevenzo nunca ve los datos de tu tarjeta.</p>
            <button class="btn primary" type="button" id="bl-card">Inscribir tarjeta</button>`)
        : html`<p class="hint">El pago en línea aún no está habilitado.${b.bank_info ? '' : ' Te enviaremos las instrucciones de pago por correo.'}</p>`}
        ${b.bank_info ? html`<h3 style="font-size:14px">Transferencia</h3><p class="hint" style="white-space:pre-line">${b.bank_info}</p>` : ''}
      </section>
    </div>
    <section class="panel" style="margin-top:12px"><h2>Cobros ${due.length ? html`<b>${due.length} por pagar</b>` : ''}</h2>
      <div class="tw"><table><thead><tr><th>Detalle</th><th>Emitido</th><th>Vence</th><th class="num">Monto con IVA</th><th>Estado</th><th></th></tr></thead><tbody>
        ${b.invoices.map((i) => html`<tr><td>${i.description}<div class="hint">${uf(i.amount_uf)} a ${clp(i.uf_value)} · neto ${clp(i.net_clp)} + IVA ${clp(i.iva_clp)}</div></td>
          <td class="mono">${fmtDate(i.issued_on)}</td><td class="mono">${fmtDate(i.due_on)}</td><td class="num"><b>${clp(i.total_clp)}</b></td>
          <td><span class="pill ${PILL[i.status]}">${i.status_label}</span>${i.paid_at ? html`<div class="hint">${fmtDate(i.paid_at)}</div>` : ''}${i.last_error && i.status !== 'pagado' ? html`<div class="hint">${i.last_error}</div>` : ''}</td>
          <td>${i.can_pay && b.online ? html`<button class="btn small primary" type="button" data-pay="${i.id}">Pagar ahora</button>` : ''}</td></tr>`)}
        ${b.invoices.length ? '' : html`<tr><td colspan="6" class="empty">Aún no hay cobros.</td></tr>`}
      </tbody></table></div>
      ${b.contracts?.length ? html`<h3 style="font-size:14px">Tu contrato</h3><p>${b.contracts.map((c) => html`<a href="/firmar.html#v=${c.verify_code}" target="_blank" rel="noopener">${c.number}</a> <span class="hint">firmado el ${fmtDate(c.signed_at)}</span> `)}</p>` : ''}
      <p class="hint">Pagos procesados por Flow (Webpay, tarjetas, transferencia y otros medios). La factura electrónica se envía al correo de cobro.</p>
    </section>`);

  renderReferral(body);
  $('#bl-cp', body)?.addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#bl-cp-in', body).value.trim();
    if (!code) return;
    busy(e.target.querySelector('button'), async () => {
      try {
        const r = await api.post('/api/billing/coupon', { code });
        toast(`Código aplicado: ${r.offer}, desde el cobro del ${fmtDate(r.from)}.`);
        renderBillingPanel(body);
      } catch (err) { showError(err); }
    });
  });
  const go = (url) => { window.location.href = url; };
  $('#bl-card', body)?.addEventListener('click', (e) => busy(e.target, async () => { try { go((await api.post('/api/billing/card', {})).url); } catch (err) { showError(err); } }));
  $('#bl-uncard', body)?.addEventListener('click', async (e) => {
    if (!(await ask('Los próximos cobros llegarán con un enlace de pago.', { title: '¿Quitar la tarjeta?', confirmLabel: 'Quitar', danger: true }))) return;
    busy(e.target, async () => { try { await api.del('/api/billing/card'); toast('Tarjeta quitada.'); renderBillingPanel(body); } catch (err) { showError(err); } });
  });
  $('#bl-mail', body).addEventListener('click', async (e) => {
    const v = await askText('Correo que recibe los cobros y comprobantes:', b.email ?? '', { title: 'Correo de cobro', confirmLabel: 'Guardar', type: 'email' });
    if (!v) return;
    busy(e.target, async () => { try { await api.put('/api/billing/email', { email: v }); toast('Correo de cobro actualizado.'); renderBillingPanel(body); } catch (err) { showError(err); } });
  });
  body.querySelectorAll('[data-pay]').forEach((btn) => btn.addEventListener('click', () => busy(btn, async () => {
    try { go((await api.post(`/api/billing/invoices/${btn.dataset.pay}/pay`, {})).url); } catch (err) { showError(err); }
  })));
}


// ───────── Contratar después de la prueba gratis ─────────
const MODE = { mensual: 'Mensual sin permanencia', anual_mensual: 'Anual con pago mensual', anual: 'Anual adelantado' };
async function renderConvert(body, b) {
  const o = await api.get('/api/billing/convert');
  const t = o.trial;
  const sel = { plan: o.plans.find((p) => p.key === o.current)?.key ?? o.plans[0]?.key, billing: 'mensual' };
  const price = (p, mode) => {
    const m = Math.round(p.monthly_uf * (1 - (mode === 'anual_mensual' ? p.commit_pct : 0) / 100) * 100) / 100;
    return mode === 'anual' ? { label: `${uf(m * p.annual_months)} + IVA al año`, note: `${p.annual_months} meses de precio por 12 de servicio` } : { label: `${uf(m)} + IVA al mes`, note: mode === 'anual_mensual' ? `compromiso de 12 meses, ${p.commit_pct}% menos` : 'sin permanencia, cancelas cuando quieras' };
  };
  const draw = () => {
    const p = o.plans.find((x) => x.key === sel.plan);
    if (!p.modes.includes(sel.billing)) sel.billing = 'mensual';
    const pr = price(p, sel.billing);
    mount(body, html`<section class="panel convert">
      <div class="trial-banner ${t.status === 'prueba' ? '' : 'end'}" style="margin:0 0 14px"><span>${t.status === 'prueba' ? `🎁 Estás en tu prueba gratis hasta el ${fmtDate(t.until)}. Si contratas ahora, los días gratis que te quedan se respetan.` : '⏳ Tu prueba gratis terminó. Contrata y vuelves a registrar al tiro, con todo lo que ya tenías.'}</span></div>
      <h2 style="font-size:24px;margin:0 0 4px;color:#1c5a4c;text-transform:none;letter-spacing:0">¿Quieres seguir con Prevenzo? 🚀</h2>
      <p class="hint" style="margin:0 0 14px">Elige tu plan, acepta el contrato en línea e inscribe tu tarjeta en Flow. Tu cuenta pasa al plan elegido sin perder nada.</p>
      <div class="cv-plans">${o.plans.map((x) => html`<label class="cv-plan ${x.key === sel.plan ? 'on' : ''}"><input type="radio" name="cv-plan" value="${x.key}" ${x.key === sel.plan ? 'checked' : ''}>
        <b>${x.name}</b><span class="cv-price">${uf(x.monthly_uf)} <small>+ IVA/mes</small></span>${x.list_uf > x.monthly_uf ? html`<span class="hint"><s>${uf(x.list_uf)}</s> ${o.promo?.label ?? ''}</span>` : ''}
        <span class="hint">${x.max_workers ? `Hasta ${x.max_workers} trabajadores` : 'Trabajadores sin límite'} · ${x.max_sites ? `${x.max_sites} ${x.key === 'asesor' ? 'clientes' : 'obras'}` : `${x.key === 'asesor' ? 'clientes' : 'obras'} sin límite`} · ${x.max_users ? `${x.max_users} usuarios` : 'usuarios sin límite'}</span>
        ${x.setup_uf ? html`<span class="hint">Implementación ${uf(x.setup_uf)} + IVA (pago único)</span>` : ''}</label>`)}</div>
      ${p.modes.length > 1 ? html`<div class="seg" style="margin:12px 0">${p.modes.map((m) => html`<label><input type="radio" name="cv-mode" value="${m}" ${m === sel.billing ? 'checked' : ''}>${MODE[m]}</label>`)}</div>` : ''}
      <div class="cv-sum"><b>${pr.label}</b><span class="hint">${pr.note}${p.setup_uf ? ` · implementación ${uf(p.setup_uf)} + IVA` : ''} · ≈ ${clp((sel.billing === 'anual' ? p.monthly_uf * p.annual_months : p.monthly_uf) * o.uf * 1.19)} con IVA</span></div>
      <form class="form" id="cv-f" style="margin-top:14px">
        <h3 style="font-size:15px;margin:0">Datos para el contrato y la factura</h3>
        <div class="row2"><label>${o.current === 'asesor' ? 'Tu nombre o el de tu consultora' : 'Razón social'}<input id="cv-name" required value="${o.prefill.name}"></label><label>RUT de facturación<input id="cv-rut" required value="${o.prefill.rut ?? ''}"></label></div>
        <div class="row2"><label>Giro (opcional)<input id="cv-giro"></label><label>Dirección<input id="cv-addr" required placeholder="Calle, número, comuna"></label></div>
        <div class="row2"><label>Representante (quien acepta)<input id="cv-rep" required value="${o.prefill.rep_name}"></label><label>RUT del representante<input id="cv-reprut" required></label></div>
        <label>Cargo<input id="cv-role" placeholder="Gerente, dueño, asesor independiente…"></label>
        <label>Código de descuento (opcional)<input id="cv-coupon" value="${o.coupon ?? ''}" style="text-transform:uppercase"></label>
        <label class="check"><input type="checkbox" id="cv-t1"> <span>Acepto el <a href="/api/public/signup/${p.key}/terms" target="_blank" rel="noopener">contrato de suscripción y los Términos y condiciones</a> (${o.terms_version}).</span></label>
        <label class="check"><input type="checkbox" id="cv-t2"> Acepto el tratamiento de datos personales (Anexo B del contrato).</label>
        <label class="check"><input type="checkbox" id="cv-t3"> ${o.current === 'asesor' ? 'Declaro que contrato a mi nombre o en representación de mi consultora.' : 'Declaro que puedo contratar en nombre de esta empresa.'}</label>
        <p class="hint">${sel.billing === 'mensual' ? 'Sin permanencia: cancelas cuando quieras.' : 'Compromiso de 12 meses.'} Tienes 10 días de retracto. Tu aceptación queda registrada electrónicamente (Ley 19.799).</p>
        <button class="btn primary" type="submit" style="font-size:16px;padding:12px 22px">Contratar Prevenzo ${p.name}</button>
      </form></section>`);
  };
  draw();
  body.onchange = (e) => {
    if (e.target.name === 'cv-plan') { sel.plan = e.target.value; draw(); }
    if (e.target.name === 'cv-mode') { sel.billing = e.target.value; draw(); }
  };
  body.onsubmit = async (e) => {
    e.preventDefault();
    const v = (id) => $(`#${id}`, body).value.trim();
    if (!$('#cv-t1', body).checked || !$('#cv-t2', body).checked || !$('#cv-t3', body).checked) { toast('Debes aceptar el contrato, el tratamiento de datos y la declaración.', 'err'); return; }
    await busy(e.target.querySelector('[type=submit]'), async () => {
      try {
        const r = await api.post('/api/billing/convert', { plan: sel.plan, billing: sel.billing, coupon: v('cv-coupon') || undefined, role: v('cv-role'), accept_terms: true, accept_data: true, authority: true,
          client: { name: v('cv-name'), rut: v('cv-rut'), giro: v('cv-giro'), address: v('cv-addr'), rep_name: v('cv-rep'), rep_rut: v('cv-reprut') } });
        toast(`¡Listo! Contrato ${r.contract} aceptado. Ahora inscribe tu tarjeta.`);
        if (b.online) {
          try { const c = await api.post('/api/billing/card', {}); window.location.href = c.url; return; } catch { /* sigue abajo */ }
        }
        window.location.reload();
      } catch (err) { showError(err); }
    });
  };
}

// Recomienda y gana: el código y enlace de la empresa para compartir.
async function renderReferral(body) {
  let r;
  try { r = await api.get('/api/referrals'); } catch { return; }
  if (!r.active) return;
  const text = `Te recomiendo Prevenzo para la prevención de riesgos: hallazgos, charlas, AST, permisos y emergencias desde el celular. Con mi código ${r.code} tienes ${r.offer}. Pruébala 10 días gratis: ${r.link}`;
  const sec = document.createElement('section');
  sec.className = 'panel'; sec.style.marginTop = '12px';
  mount(sec, html`<h2>🎁 Recomienda y gana</h2>
    <p>Comparte tu código con otras empresas o asesores: ellos obtienen <b>${r.offer}</b> y tú ganas <b>${r.reward}</b> por cada empresa que contrate. Se aplica solo en tu próximo cobro.</p>
    <p style="font-size:20px;margin:8px 0"><b class="mono">${r.code}</b></p>
    <div class="btns">
      <a class="btn primary" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">Compartir por WhatsApp</a>
      <a class="btn" href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(r.link)}" target="_blank" rel="noopener">Compartir en LinkedIn</a>
      <button class="btn" type="button" id="rf-copy">Copiar enlace</button>
    </div>
    ${r.referred.length ? html`<h3 style="font-size:14px;margin-top:12px">Tus recomendados</h3><ul>${r.referred.map((x) => html`<li>${x.name} · <span class="hint">${x.status}</span></li>`)}</ul>` : html`<p class="hint">Aún no hay empresas registradas con tu código.</p>`}`);
  body.append(sec);
  $('#rf-copy', sec).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(r.link); toast('Enlace copiado.'); } catch { toast(r.link); }
  });
}
