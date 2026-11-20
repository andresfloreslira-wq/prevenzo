// Plataforma → Cobros: conexión con Flow, regla de cobro y corte, estado de cada empresa y cobros emitidos.
import { $, html, mount, fmtDate } from '../util.js';
import { api } from '../api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead } from './shared.js';

const clp = (n) => `$${Math.round(n ?? 0).toLocaleString('es-CL')}`;
const uf = (n) => `${Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
const IP = { pendiente: 'warn', pagado: 'ok', rechazado: 'crit', anulado: 'mute' };
const SP = { al_dia: 'ok', atrasado: 'warn', solo_lectura: 'crit', suspendido: 'crit' };
let d = null;

export async function render(el) {
  d = await api.get('/api/platform/billing');
  const f = d.flow; const r = d.rules;
  mount(el, html`
    ${pageHead('Cobros', 'Mensualidades automáticas con Flow, recordatorios y corte por no pago', html`
      <button class="btn" id="cb-flow" type="button">🔑 Conexión con Flow</button>
      <button class="btn" id="cb-rules" type="button">⚙️ Regla de cobro</button>
      <button class="btn" id="cb-sync" type="button" ${f.configured ? '' : 'disabled'}>Consultar pagos en Flow</button>
      <button class="btn" id="cb-run" type="button" ${r.active ? '' : 'disabled'}>Ejecutar ciclo ahora</button>`)}
    <section class="panel pl-bill" style="margin-bottom:12px">
      <div><span class="hint">Cobrado este mes</span><b>${clp(d.summary.paid_month)}</b><span>IVA incluido</span></div>
      <div><span class="hint">Por cobrar (al día)</span><b>${clp(d.summary.pending)}</b><span>cobros aún no vencidos</span></div>
      <div><span class="hint">Vencido</span><b style="color:${d.summary.overdue ? 'var(--crit)' : 'inherit'}">${clp(d.summary.overdue)}</b><span>${d.summary.overdue_orgs} empresa(s) con atraso</span></div>
    </section>
    <section class="panel" style="margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
      <span>Flow: ${f.configured ? html`<span class="pill ok">conectado · ${f.env === 'production' ? 'PRODUCCIÓN' : 'SANDBOX (pruebas)'}</span> <span class="hint mono">${f.api_key}</span>` : html`<span class="pill warn">sin conectar</span>`}</span>
      <span>Cobro automático: ${r.active ? html`<span class="pill ok">activo desde ${fmtDate(r.since)}</span>` : html`<span class="pill mute">apagado</span>`}</span>
      <span class="hint">Vence a los ${r.due_days} días · recordatorios ${r.reminder_days.join(', ')} días después · solo lectura a los ${r.readonly_days} · suspensión a los ${r.suspend_days}</span>
    </section>
    <section class="panel" style="margin-bottom:12px"><h2>Empresas</h2><div class="tw"><table><thead><tr><th>Empresa</th><th>Modalidad</th><th class="num">Valor</th><th>Próximo período</th><th>Pago</th><th>Estado</th><th></th></tr></thead><tbody>
      ${d.orgs.map((o) => html`<tr><td><b>${o.name}</b><div class="hint">${o.billing_email || o.contact_email || 'sin correo de cobro'}</div></td>
        <td>${d.billing[o.billing] ?? o.billing}</td><td class="num">${o.period_uf ? uf(o.period_uf) : html`<span class="hint">sin precio</span>`}<div class="hint">${o.period_uf ? clp(o.period_uf * d.uf.value * 1.19) + ' c/IVA' : ''}</div>${o.coupon_code && (!o.discount_until || o.discount_until > new Date().toISOString().slice(0, 10)) ? html`<div class="hint">🏷️ ${o.coupon_code}${o.discount_until ? ` hasta ${fmtDate(o.discount_until)}` : ''} <button class="btn small" type="button" data-uncp="${o.id}" title="Quitar código">×</button></div>` : ''}</td>
        <td>${o.started_on ? (o.next ? o.next.label : `desde ${fmtDate(o.started_on)}`) : html`<span class="hint">sin fecha de inicio</span>`}</td>
        <td>${o.card_last4 ? html`💳 ${o.card_brand} ·${o.card_last4}` : html`<span class="hint">enlace por correo</span>`}</td>
        <td><span class="pill ${SP[o.billing_status]}">${o.status_label}</span></td>
        <td class="actions"><button class="btn small" type="button" data-inv="${o.id}">Emitir cobro</button><button class="btn small" type="button" data-cp="${o.id}" data-name="${o.name}">🏷️ Código</button></td></tr>`)}
    </tbody></table></div></section>
    <section class="panel"><h2>Cobros emitidos</h2><div class="tw"><table><thead><tr><th>Empresa</th><th>Detalle</th><th>Emitido</th><th>Vence</th><th class="num">Total</th><th>Medio</th><th>Estado</th><th></th></tr></thead><tbody>
      ${d.invoices.map((i) => html`<tr><td><b>${i.org_name}</b><div class="hint mono">${i.commerce_order}</div></td><td>${i.description}<div class="hint">${uf(i.amount_uf)} · neto ${clp(i.net_clp)}</div></td>
        <td class="mono">${fmtDate(i.issued_on)}</td><td class="mono">${fmtDate(i.due_on)}</td><td class="num"><b>${clp(i.total_clp)}</b></td>
        <td>${i.method ?? '—'}${i.attempts > 1 ? html`<div class="hint">${i.attempts} intentos</div>` : ''}</td>
        <td><span class="pill ${IP[i.status]}">${i.status_label}</span>${i.last_error && i.status !== 'pagado' ? html`<div class="hint">${i.last_error}</div>` : ''}${i.note ? html`<div class="hint">${i.note}</div>` : ''}</td>
        <td class="actions">${i.can_pay ? html`<button class="btn small" type="button" data-paid="${i.id}">Pagado</button><button class="btn small" type="button" data-retry="${i.id}">Reintentar</button><button class="btn small" type="button" data-cancel="${i.id}">Anular</button>` : ''}</td></tr>`)}
      ${d.invoices.length ? '' : html`<tr><td colspan="8" class="empty">Aún no hay cobros emitidos.</td></tr>`}
    </tbody></table></div>
    <p class="hint">La factura electrónica del SII se emite aparte. Flow cobra y deposita en tu cuenta. Cada pago se confirma consultando a Flow antes de marcarlo como pagado.</p></section>`);

  const reload = () => render(el).catch(showError);
  $('#cb-flow', el).addEventListener('click', () => openFlow(reload));
  $('#cb-rules', el).addEventListener('click', () => openRules(reload));
  $('#cb-sync', el).addEventListener('click', (e) => busy(e.target, async () => {
    try { const x = await api.post('/api/platform/billing/sync', {}); toast(`${x.checked} cobro(s) consultados en Flow, ${x.paid} pagado(s).`); reload(); } catch (err) { showError(err); }
  }));
  $('#cb-run', el).addEventListener('click', (e) => busy(e.target, async () => {
    try { const x = await api.post('/api/platform/billing/run', {}); toast(`Ciclo listo: ${x.created ?? 0} cobro(s) emitidos, ${x.reminders ?? 0} recordatorio(s).${x.errors?.length ? ` Errores: ${x.errors.join('; ')}` : ''}`); reload(); } catch (err) { showError(err); }
  }));
  el.onclick = async (e) => {
    const t = e.target;
    if (t.dataset.inv) openInvoice(t.dataset.inv, reload);
    else if (t.dataset.cp) {
      const code = await askText(`Código de descuento para ${t.dataset.name}. Si ya tiene uno vigente, se reemplaza. Si el cobro de este período ya salió, rige desde el próximo.`, '', { title: 'Aplicar código', confirmLabel: 'Aplicar' });
      if (!code) return;
      busy(t, async () => { try { const r = await api.post(`/api/platform/billing/orgs/${t.dataset.cp}/coupon`, { code }); toast(`Aplicado ${r.code}: ${r.offer}, desde ${fmtDate(r.from)}.`); reload(); } catch (err) { showError(err); } });
    } else if (t.dataset.uncp) {
      if (!(await ask('Desde el próximo cobro paga el precio normal.', { title: '¿Quitar el código de descuento de esta empresa?', confirmLabel: 'Quitar', danger: true }))) return;
      busy(t, async () => { try { await api.del(`/api/platform/billing/orgs/${t.dataset.uncp}/coupon`); toast('Código quitado.'); reload(); } catch (err) { showError(err); } });
    }
    else if (t.dataset.paid) {
      const note = await askText('¿Cómo pagó? (ej.: transferencia Banco Estado 15-10)', 'Transferencia', { title: 'Marcar como pagado', confirmLabel: 'Guardar' });
      if (note === null) return;
      busy(t, async () => { try { await api.post(`/api/platform/invoices/${t.dataset.paid}/paid`, { method: 'transferencia', note }); toast('Marcado como pagado.'); reload(); } catch (err) { showError(err); } });
    } else if (t.dataset.retry) busy(t, async () => { try { const x = await api.post(`/api/platform/invoices/${t.dataset.retry}/retry`, {}); toast(x.charge.mode === 'error' ? `Error: ${x.charge.error}` : `Cobro enviado (${x.charge.mode}).`); reload(); } catch (err) { showError(err); } });
    else if (t.dataset.cancel) {
      const reason = await askText('Motivo de la anulación:', '', { title: 'Anular cobro', confirmLabel: 'Anular' });
      if (reason === null) return;
      busy(t, async () => { try { await api.post(`/api/platform/invoices/${t.dataset.cancel}/cancel`, { reason }); toast('Cobro anulado.'); reload(); } catch (err) { showError(err); } });
    }
  };
}

function openFlow(onDone) {
  const f = d.flow;
  const drawer = openDrawer(html`${closeButton}<h3>Conexión con Flow</h3>
    <p class="hint">Copia las llaves desde tu cuenta de Flow → <b>Integraciones</b> y pégalas aquí. Usa primero las de <b>sandbox</b> (pruebas, sin dinero real). La clave secreta queda guardada en el servidor y no se vuelve a mostrar.</p>
    ${f.source === 'variables' ? html`<div class="banner" role="status"><span>Las llaves vienen de las variables del servidor (HSEQ_FLOW_*); lo que guardes aquí no las reemplaza.</span></div>` : ''}
    <form class="form" id="fl">
      <label>Ambiente<select id="fl-env"><option value="sandbox" ${f.env !== 'production' ? 'selected' : ''}>Sandbox (pruebas)</option><option value="production" ${f.env === 'production' ? 'selected' : ''}>Producción (cobros reales)</option></select></label>
      <label>API key<input id="fl-key" autocomplete="off" spellcheck="false" placeholder="${f.api_key || 'Pega aquí tu API key'}"></label>
      <label>Secret key<input id="fl-secret" type="password" autocomplete="new-password" spellcheck="false" placeholder="${f.has_secret ? '•••••••• (guardada; escribe otra para cambiarla)' : 'Pega aquí tu secret key'}"></label>
      <p class="form-error" id="fl-e"></p>
      <div class="btns"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="fl-test">Probar conexión</button></div>
    </form><div id="fl-out"></div>
    <h4>En Flow configura</h4>
    <p class="hint">Si Flow te pide URLs de tu comercio, usa:<br>Confirmación: <span class="mono">${d.return_urls.confirm}</span><br>Retorno: <span class="mono">${d.return_urls.back}</span><br>Prevenzo también las envía en cada cobro.</p>`);
  $('#fl', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { env: $('#fl-env', drawer).value };
    if ($('#fl-key', drawer).value.trim()) body.api_key = $('#fl-key', drawer).value.trim();
    if ($('#fl-secret', drawer).value.trim()) body.secret = $('#fl-secret', drawer).value.trim();
    if (body.env === 'production' && f.env !== 'production' && !(await ask('Desde ahora los cobros serán reales.', { title: '¿Pasar a PRODUCCIÓN?', confirmLabel: 'Pasar a producción', danger: true }))) return;
    busy($('button[type=submit]', drawer), async () => {
      try { await api.put('/api/platform/billing/flow', body); $('#fl-secret', drawer).value = ''; $('#fl-key', drawer).value = ''; toast('Llaves guardadas.'); onDone(); closeDrawer(); } catch (err) { $('#fl-e', drawer).textContent = err.message; }
    });
  });
  $('#fl-test', drawer).addEventListener('click', (e) => busy(e.target, async () => {
    const t = await api.post('/api/platform/billing/flow/test', {});
    mount($('#fl-out', drawer), t.ok ? html`<div class="banner ok" role="status"><span>✅ Conectado con Flow ${t.env === 'production' ? 'PRODUCCIÓN' : 'SANDBOX'}.${t.customers !== null ? ` Clientes registrados: ${t.customers}.` : ''}</span></div>`
      : html`<div class="banner" role="alert" style="border-color:var(--crit)"><span><b>No se pudo conectar.</b> ${t.error}</span></div>`);
  }));
}

function openRules(onDone) {
  const r = d.rules;
  const drawer = openDrawer(html`${closeButton}<h3>Regla de cobro y corte</h3>
    <form class="form" id="rl">
      <label class="check"><input type="checkbox" id="rl-on" ${r.active ? 'checked' : ''}> Cobro automático activo <span class="hint">(al activarlo se cobra desde el próximo período de cada empresa; no se cobran meses anteriores)</span></label>
      <div class="row2"><label>Días para pagar cada cobro<input id="rl-due" type="number" min="0" max="60" value="${r.due_days}"></label>
        <label>Recordatorios (días después del vencimiento)<input id="rl-rem" value="${r.reminder_days.join(', ')}"></label></div>
      <div class="row2"><label>Solo lectura a los (días de atraso)<input id="rl-ro" type="number" min="1" max="120" value="${r.readonly_days}"></label>
        <label>Suspensión a los (días de atraso)<input id="rl-sus" type="number" min="1" max="365" value="${r.suspend_days}"></label></div>
      <label class="check"><input type="checkbox" id="rl-retry" ${r.retry_card ? 'checked' : ''}> Reintentar el cargo a la tarjeta en cada recordatorio</label>
      <label>Datos para transferencia (opcional, se muestran al cliente)<textarea id="rl-bank" rows="4" placeholder="AFL Solutions SpA · RUT … · Banco … · Cuenta corriente N° … · correo de aviso">${r.bank_info}</textarea></label>
      <p class="hint">Solo lectura: pueden ver y descargar todo, pero no registrar. Suspendido: solo pueden entrar a pagar. Al pagar se restablece al instante. Nunca se borran datos. Así lo dice la cláusula de pago del contrato.</p>
      <p class="form-error" id="rl-e"></p><button class="btn primary" type="submit">Guardar</button></form>`);
  $('#rl', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try {
        await api.put('/api/platform/billing/rules', { active: $('#rl-on', drawer).checked, due_days: $('#rl-due', drawer).value, reminder_days: $('#rl-rem', drawer).value, readonly_days: $('#rl-ro', drawer).value, suspend_days: $('#rl-sus', drawer).value, retry_card: $('#rl-retry', drawer).checked, bank_info: $('#rl-bank', drawer).value });
        toast('Regla guardada.'); closeDrawer(); onDone();
      } catch (err) { $('#rl-e', drawer).textContent = err.message; }
    });
  });
}

function openInvoice(orgId, onDone) {
  const o = d.orgs.find((x) => x.id === orgId);
  const drawer = openDrawer(html`${closeButton}<h3>Emitir cobro · ${o.name}</h3>
    <form class="form" id="iv">
      <label>Tipo<select id="iv-k"><option value="mensualidad">${o.billing === 'anual' ? 'Anualidad' : 'Mensualidad'} del período actual (${uf(o.period_uf)})</option><option value="implementacion">Implementación</option><option value="otro">Otro cobro</option></select></label>
      <div id="iv-x" hidden><div class="row2"><label>Monto en UF (+ IVA)<input id="iv-uf" type="number" step="0.01" min="0"></label><label>Descripción<input id="iv-desc" placeholder="Ej.: Capacitación en terreno"></label></div></div>
      <label>Correo de cobro<input id="iv-mail" type="email" value="${o.billing_email || o.contact_email || ''}"></label>
      <p class="hint">${d.flow.configured ? 'Se envía a Flow: si tiene tarjeta inscrita se carga solo; si no, le llega el enlace de pago por correo.' : 'Flow no está conectado: el cobro queda pendiente para pago por transferencia.'}</p>
      <p class="form-error" id="iv-e"></p><button class="btn primary" type="submit">Emitir y cobrar</button></form>`);
  $('#iv-k', drawer).addEventListener('change', (e) => { $('#iv-x', drawer).hidden = e.target.value === 'mensualidad'; });
  $('#iv', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try {
        const mail = $('#iv-mail', drawer).value.trim();
        if (mail && mail !== (o.billing_email || o.contact_email)) await api.put(`/api/platform/billing/orgs/${o.id}`, { billing_email: mail });
        const x = await api.post(`/api/platform/billing/orgs/${o.id}/invoice`, { kind: $('#iv-k', drawer).value, amount_uf: $('#iv-uf', drawer).value, description: $('#iv-desc', drawer).value });
        toast(x.charge.mode === 'error' ? `Cobro creado, pero Flow respondió: ${x.charge.error}` : x.charge.mode === 'manual' ? 'Cobro creado (pago por transferencia).' : x.charge.mode === 'tarjeta' ? 'Cobro cargado a la tarjeta.' : 'Cobro enviado: le llegará el enlace de pago por correo.');
        closeDrawer(); onDone();
      } catch (err) { $('#iv-e', drawer).textContent = err.message; }
    });
  });
}
