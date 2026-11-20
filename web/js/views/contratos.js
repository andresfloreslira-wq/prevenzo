// Plataforma → Contratos: armar el contrato de cada cliente, firmarlo y enviarlo por enlace para su firma en línea.
import { $, html, mount, fmtDate, fmtDateTime, isValidRut } from '../util.js';
import { api } from '../api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead } from './shared.js';
import { createSigPad } from '../sigpad.js';

const PILL = { borrador: 'mute', enviado: 'info', firmado: 'ok', rechazado: 'crit', anulado: 'mute', vencido: 'warn' };
const BILL = { mensual: 'Mensual sin permanencia', anual_mensual: 'Anual con pago mensual', anual: 'Anual adelantado' };
const ufFmt = (n) => `${Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
let data = null;

export async function render(el) {
  data = await api.get('/api/platform/contracts');
  const pv = data.provider;
  const pvOk = pv.rut && pv.address && pv.rep_rut;
  mount(el, html`
    ${pageHead('Contratos', 'Contrato de suscripción con términos y condiciones, firmado en línea por ambas partes', html`
      <button class="btn" id="ct-pv" type="button">🏢 Datos del Proveedor</button>
      <button class="btn primary" id="ct-new" type="button">Nuevo contrato</button>`)}
    ${pvOk ? '' : html`<div class="banner" role="status"><span><b>Completa los datos del Proveedor</b> (RUT, domicilio y RUT del representante) antes de enviar el primer contrato.</span><button class="btn small" type="button" data-pv>Completar</button></div>`}
    <section class="panel" style="margin-bottom:12px"><div class="ct-steps">
      <span class="pill info">1 · Crear desde la empresa</span><span class="pill info">2 · Revisar datos y precio</span><span class="pill info">3 · Firmas tú y se envía</span><span class="pill info">4 · El cliente revisa, verifica su correo y firma</span><span class="pill ok">5 · Ambos reciben la copia firmada</span></div>
      <p class="hint" style="margin:0">El contrato incluye el Anexo A (Términos y condiciones ${data.terms_version}) y el Anexo B (datos personales), que se aceptan y firman juntos. Firma electrónica simple según la Ley 19.799, con constancia: código al correo, IP, fecha y huella digital. Es un modelo de referencia: revísalo con tu abogado antes del primer uso.${data.mail ? '' : ' ⚠️ El correo de la plataforma no está configurado: el cliente firmará sin código de verificación y tendrás que mandarle el enlace tú.'}</p></section>
    <section class="panel"><div class="tw"><table><thead><tr><th>N°</th><th>Cliente</th><th>Plan y modalidad</th><th class="num">Mensual</th><th>Estado</th><th>Enviado</th><th>Firmado</th></tr></thead><tbody>
      ${data.contracts.map((c) => html`<tr tabindex="0" data-ct="${c.id}">
        <td class="mono"><b>${c.number}</b></td><td><b>${c.data.client.name || '(sin nombre)'}</b><div class="hint mono">${c.data.client.rut}</div></td>
        <td>${c.data.plan.name}<br><span class="hint">${BILL[c.data.plan.billing] ?? c.data.plan.billing}</span></td>
        <td class="num">${ufFmt(monthly(c.data.plan))}</td>
        <td><span class="pill ${PILL[c.status]}">${c.status_label}</span></td>
        <td class="mono">${c.sent_at ? fmtDate(c.sent_at) : '—'}</td><td class="mono">${c.signed_at ? fmtDate(c.signed_at) : '—'}</td></tr>`)}
      ${data.contracts.length ? '' : html`<tr><td colspan="7" class="empty">Aún no hay contratos. Crea el primero con "Nuevo contrato".</td></tr>`}
    </tbody></table></div></section>`);
  const reload = () => render(el).catch(showError);
  $('#ct-pv', el).addEventListener('click', () => openProvider(reload));
  el.querySelector('[data-pv]')?.addEventListener('click', () => openProvider(reload));
  $('#ct-new', el).addEventListener('click', () => openNew(reload));
  el.onclick = (e) => { const row = e.target.closest('[data-ct]'); if (row) openContract(row.dataset.ct, reload); };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-ct]')) e.target.click(); };
}

const monthly = (p) => Math.round(p.price_uf * (1 - (p.discount_pct ?? 0) / 100) * (1 - (p.billing === 'anual_mensual' ? (p.commit_pct ?? 5) : 0) / 100) * 100) / 100;

function openProvider(onDone) {
  const p = data.provider;
  const f = (k, label, extra = '') => html`<label>${label}<input data-k="${k}" value="${p[k] ?? ''}" ${extra}></label>`;
  const drawer = openDrawer(html`${closeButton}<h3>Datos del Proveedor</h3><p class="hint">Aparecen en todos los contratos como la parte que presta el servicio.</p>
    <form class="form" id="pv">${f('name', 'Razón social', 'required')}<div class="row2">${f('rut', 'RUT', 'placeholder="76.123.456-7"')}${f('city', 'Ciudad (domicilio y tribunales)')}</div>
      ${f('address', 'Domicilio')}<div class="row2">${f('rep_name', 'Representante legal')}${f('rep_rut', 'RUT del representante')}</div>${f('email', 'Correo para contratos y avisos', 'type="email"')}
      <p class="form-error" id="pv-e"></p><button class="btn primary" type="submit">Guardar</button></form>`);
  $('#pv', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    const body = Object.fromEntries([...drawer.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value.trim()]));
    for (const k of ['rut', 'rep_rut']) if (body[k] && !isValidRut(body[k])) { $('#pv-e', drawer).textContent = `El ${k === 'rut' ? 'RUT' : 'RUT del representante'} no es válido.`; return; }
    busy($('button[type=submit]', drawer), async () => {
      try { await api.put('/api/platform/contracts/provider', body); toast('Datos del Proveedor guardados.'); closeDrawer(); onDone(); } catch (err) { $('#pv-e', drawer).textContent = err.message; }
    });
  });
}

function openNew(onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>Nuevo contrato</h3>
    <form class="form" id="nw"><label>Empresa cliente<select id="nw-org"><option value="">Cliente nuevo (aún no creado en la plataforma)</option>${data.orgs.map((o) => html`<option value="${o.id}">${o.name} · ${o.rut}</option>`)}</select></label>
    <p class="hint">Se propone el plan, precio, descuentos, modalidad y promoción vigentes de esa empresa. Luego puedes ajustarlos.</p>
    <button class="btn primary" type="submit">Crear borrador</button></form>`);
  $('#nw', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try { const c = await api.post('/api/platform/contracts', { org_id: $('#nw-org', drawer).value || null }); onDone(); openContract(c.id, onDone); } catch (err) { showError(err); }
    });
  });
}

async function openContract(id, onDone) {
  const c = await api.get(`/api/platform/contracts/${id}`).catch((err) => { showError(err); return null; });
  if (!c) return;
  if (c.status === 'borrador') return editDraft(c, onDone);
  const EV = { creado: 'Creado', editado: 'Editado', enviado: 'Firmado por ti y enviado', abierto: 'El cliente abrió el enlace', codigo: 'Código enviado al correo', codigo_ok: 'Correo verificado', firmado: 'Firmado por el cliente', rechazado: 'Rechazado', anulado: 'Anulado', reenviado: 'Enlace renovado', vencido: 'Enlace vencido' };
  const drawer = openDrawer(html`${closeButton}<h3>Contrato ${c.number}</h3>
    <p><span class="pill ${PILL[c.status]}">${c.status_label}</span> ${c.data.client.name} · ${c.data.plan.name} · ${BILL[c.data.plan.billing]}</p>
    ${c.status === 'rechazado' ? html`<div class="banner" role="status"><span><b>Motivo del rechazo:</b> ${c.rejected_reason}</span></div>` : ''}
    ${c.status === 'firmado' ? html`<div class="banner ok" role="status"><span>Firmado por ${c.signer.name} (${c.signer.role}) el ${fmtDateTime(c.signed_at)}${c.signer.otp_verified ? ' · correo verificado' : ''}${c.signer.matches_contract ? '' : ' · ⚠️ el RUT del firmante es distinto al del representante indicado'}.<br>Código de verificación: <b class="mono">${c.verify_code}</b></span></div>` : ''}
    <div class="btns"><a class="btn primary" href="/api/platform/contracts/${c.id}/view" target="_blank" rel="noopener">${c.status === 'firmado' ? 'Ver contrato firmado (PDF)' : 'Ver contrato'}</a>
      ${['enviado', 'vencido'].includes(c.status) ? html`<button class="btn" type="button" id="ct-relink">Nuevo enlace</button>` : ''}
      ${['enviado', 'vencido', 'rechazado'].includes(c.status) ? html`<button class="btn" type="button" id="ct-cancel">Anular</button>` : ''}</div>
    <div id="ct-link"></div>
    <h4>Registro</h4><ol class="cap-ms">${c.events.map((e) => html`<li class="${e.event === 'firmado' ? 'hoy' : e.event === 'rechazado' || e.event === 'anulado' ? 'migrar' : 'aviso'}"><time>${fmtDateTime(e.at)}</time><span>${EV[e.event] ?? e.event}${e.detail ? ` · ${e.detail}` : ''}${e.ip ? ` · IP ${e.ip}` : ''}</span></li>`)}</ol>
    <p class="hint mono" style="word-break:break-all">Huella del texto: ${c.body_hash ?? '—'}${c.final_hash ? html`<br>Huella final: ${c.final_hash}` : ''}</p>`);
  $('#ct-relink', drawer)?.addEventListener('click', (e) => busy(e.target, async () => {
    try { const r = await api.post(`/api/platform/contracts/${c.id}/relink`, {}); showLink(drawer, r.link, c, false); onDone(); } catch (err) { showError(err); }
  }));
  $('#ct-cancel', drawer)?.addEventListener('click', async (e) => {
    const reason = await askText('Motivo de la anulación (opcional):', '', { title: 'Anular contrato', confirmLabel: 'Anular' });
    if (reason === null) return;
    busy(e.target, async () => { try { await api.post(`/api/platform/contracts/${c.id}/cancel`, { reason }); toast('Contrato anulado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
}

function showLink(drawer, link, c, emailed) {
  const msg = `Hola ${c.data.client.rep_name}, te envío el contrato de Prevenzo (${c.number}) para revisarlo y firmarlo en línea: ${link}`;
  mount($('#ct-link', drawer), html`<div class="banner ok" role="status" style="margin-top:10px"><span>${emailed ? `✅ Enviado por correo a ${c.data.client.rep_email}. ` : ''}Enlace de firma (vence en 30 días):<br><span class="mono" style="word-break:break-all;font-size:12px">${link}</span></span></div>
    <div class="btns"><button class="btn small" type="button" id="cp">Copiar enlace</button><a class="btn small" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Enviar por WhatsApp</a></div>`);
  $('#cp', drawer).addEventListener('click', async () => { try { await navigator.clipboard.writeText(link); toast('Enlace copiado.'); } catch { toast('Selecciónalo y cópialo a mano.'); } });
}

function editDraft(c, onDone) {
  const d = c.data; const cl = d.client; const p = d.plan;
  const i = (k, label, v, extra = '') => html`<label>${label}<input data-f="${k}" value="${v ?? ''}" ${extra}></label>`;
  const drawer = openDrawer(html`${closeButton}<h3>Contrato ${c.number} · borrador</h3>
    <form class="form" id="ed">
      <h4>Cliente</h4>
      ${i('client.name', 'Razón social', cl.name)}<div class="row2">${i('client.rut', 'RUT', cl.rut)}${i('client.giro', 'Giro', cl.giro)}</div>
      ${i('client.address', 'Domicilio', cl.address)}
      <div class="row2">${i('client.rep_name', 'Representante legal (quien firma)', cl.rep_name)}${i('client.rep_rut', 'RUT del representante', cl.rep_rut)}</div>
      ${i('client.rep_email', 'Correo del representante (recibe el enlace y el código)', cl.rep_email, 'type="email"')}
      <h4>Plan y precio</h4>
      <div class="row2">${i('plan.name', 'Plan', p.name)}${i('plan.start_date', 'Inicio del servicio', p.start_date, 'type="date"')}</div>
      <label>Módulos (uno por línea)<textarea data-f="plan.modules" rows="3">${(p.modules ?? []).join('\n')}</textarea></label>
      <div class="row2">${i('plan.max_workers', 'Máx. trabajadores (vacío = sin límite)', p.max_workers, 'type="number" min="1"')}${i('plan.max_sites', 'Máx. obras', p.max_sites, 'type="number" min="1"')}</div>
      ${i('plan.max_users', 'Máx. usuarios', p.max_users, 'type="number" min="1"')}
      <label>Modalidad<select data-f="plan.billing">${Object.entries(BILL).map(([k, v]) => html`<option value="${k}" ${p.billing === k ? 'selected' : ''}>${v}</option>`)}</select></label>
      <div class="row2">${i('plan.price_uf', 'Precio mensual de lista (UF)', p.price_uf, 'type="number" step="0.01" min="0"')}${i('plan.discount_pct', 'Descuento %', p.discount_pct, 'type="number" min="0" max="100"')}</div>
      <div class="row2">${i('plan.discount_label', 'Nombre del descuento', p.discount_label)}${i('plan.commit_pct', 'Descuento anual con pago mensual %', p.commit_pct ?? 5, 'type="number" min="0" max="50"')}</div>
      <div class="row2">${i('plan.annual_months', 'Anual adelantado: meses que paga', p.annual_months, 'type="number" min="1" max="12"')}${i('plan.term_months', 'Plazo inicial (meses)', p.term_months, 'type="number" min="1" max="60"')}</div>
      <div class="row2">${i('plan.setup_uf', 'Implementación (UF)', p.setup_uf, 'type="number" step="0.01" min="0"')}${i('plan.setup_discount_pct', 'Descuento implementación %', p.setup_discount_pct, 'type="number" min="0" max="100"')}</div>
      ${i('plan.coupon_code', 'Código de descuento (opcional)', p.coupon_code ?? '', 'placeholder="Ej.: BIENVENIDO-AB12CD" style="text-transform:uppercase"')}
      ${p.coupon ? html`<p class="hint">🏷️ ${p.coupon.offer}</p>` : ''}
      <label>Condiciones de la promoción<textarea data-f="plan.promo_conditions" rows="3">${p.promo_conditions}</textarea></label>
      <p class="hint" id="ed-sum"></p>
      <h4>Otros</h4>
      ${i('payment_days', 'Días para pagar cada factura', d.payment_days, 'type="number" min="0" max="120"')}
      <label>Alcance adicional acordado (opcional)<textarea data-f="extra_scope" rows="2">${d.extra_scope}</textarea></label>
      <label>Declaraciones especiales (opcional)<textarea data-f="declarations" rows="3" placeholder="Ej.: El representante del Proveedor declara que mantiene una relación laboral con el Cliente y que este contrato es independiente de ella; el Cliente lo conoce y lo acepta.">${d.declarations}</textarea>
        <span class="hint">Úsalo para transparentar conflictos de interés, como una relación laboral con el cliente.</span></label>
      <p class="form-error" id="ed-e"></p>
      <div class="btns"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="ed-view">Guardar y ver contrato</button><button class="btn" type="button" id="ed-del">Borrar borrador</button></div>
    </form>
    <section class="panel" style="margin-top:14px"><h4 style="margin-top:0">Firmar y enviar</h4>
      <div id="ed-miss"></div>
      <p class="hint">Al enviar, el texto queda congelado con su huella digital y ya no se puede editar.</p>
      <label class="hint">Tu firma (representante del Proveedor)</label><canvas class="sign-pad" id="ed-pad" aria-label="Recuadro para tu firma"></canvas>
      <div class="btns"><button class="btn small" type="button" id="ed-clr">Borrar firma</button></div>
      <label class="check" style="font-size:13px;margin:8px 0"><input type="checkbox" id="ed-mail" ${data.mail ? 'checked' : 'disabled'}> Enviar el enlace por correo al representante del cliente</label>
      <button class="btn primary" type="button" id="ed-send">Firmar y enviar a firma</button><div id="ct-link"></div></section>`);
  const pad = createSigPad($('#ed-pad', drawer));
  const missing = (list) => mount($('#ed-miss', drawer), list.length ? html`<div class="banner" role="status"><span><b>Antes de enviar falta:</b> ${list.join(', ')}.</span></div>` : html`<div class="banner ok" role="status"><span>✓ Todo listo para firmar y enviar.</span></div>`);
  missing(c.missing);
  const collect = () => {
    const out = { client: {}, plan: {} };
    for (const el of drawer.querySelectorAll('[data-f]')) {
      const [a, b] = el.dataset.f.split('.');
      const v = el.dataset.f === 'plan.modules' ? el.value.split('\n').map((x) => x.trim()).filter(Boolean) : el.value;
      if (b) out[a][b] = v; else out[a] = v;
    }
    return out;
  };
  const sum = () => {
    const b = collect().plan;
    const m = monthly({ price_uf: Number(b.price_uf || 0), discount_pct: Number(b.discount_pct || 0), billing: b.billing, commit_pct: Number(b.commit_pct || 0) });
    $('#ed-sum', drawer).textContent = `Precio a pagar: ${ufFmt(m)} + IVA al mes${b.billing === 'anual' ? ` · ${ufFmt(m * Number(b.annual_months || 11))} + IVA por año` : ''}${Number(b.setup_uf) ? ` · implementación ${ufFmt(Number(b.setup_uf) * (1 - Number(b.setup_discount_pct || 0) / 100))} + IVA` : ''}.`;
  };
  drawer.addEventListener('input', (e) => { if (e.target.dataset.f?.startsWith('plan.')) sum(); });
  sum();
  const save = async () => { const r = await api.put(`/api/platform/contracts/${c.id}`, collect()); missing(r.missing); return r; };
  $('#ed', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button[type=submit]', drawer), async () => { try { await save(); $('#ed-e', drawer).textContent = ''; toast('Borrador guardado.'); onDone(); } catch (err) { $('#ed-e', drawer).textContent = err.message; } });
  });
  $('#ed-view', drawer).addEventListener('click', (e) => {
    const w = window.open('about:blank', '_blank');
    busy(e.target, async () => { try { await save(); if (w) w.location = `/api/platform/contracts/${c.id}/view`; } catch (err) { w?.close(); $('#ed-e', drawer).textContent = err.message; } });
  });
  $('#ed-del', drawer).addEventListener('click', async (e) => {
    if (!(await ask('Esta acción no se puede deshacer.', { title: '¿Borrar este borrador?', confirmLabel: 'Borrar', danger: true }))) return;
    busy(e.target, async () => { try { await api.del(`/api/platform/contracts/${c.id}`); toast('Borrador eliminado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } });
  });
  $('#ed-clr', drawer).addEventListener('click', () => pad.clear());
  $('#ed-send', drawer).addEventListener('click', (e) => busy(e.target, async () => {
    try {
      await save();
      if (pad.isEmpty()) throw new Error('Dibuja tu firma en el recuadro.');
      const r = await api.post(`/api/platform/contracts/${c.id}/send`, { signature: pad.toDataURL(), email: $('#ed-mail', drawer).checked });
      e.target.hidden = true;
      showLink(drawer, r.link, { ...c, data: collect() }, r.emailed);
      toast('Contrato firmado por ti y enviado.');
      onDone();
    } catch (err) { showError(err); }
  }));
}
