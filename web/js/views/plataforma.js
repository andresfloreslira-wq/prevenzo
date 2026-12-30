import { $, html, mount, raw, ROLE, fmtDate, fmtDateTime, isValidRut, readFileAsDataUrl } from '../util.js';
import { api } from '../api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from '../ui.js';
import { pageHead } from './shared.js';
import { state } from '../state.js';
import { renderFormsPanel } from '../forms-editor.js';
import { openCoupons } from './cupones.js';
import { ask, confirmDanger } from '../delete.js';
import { slideTpl } from './login.js';

const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;
const ufFmt = (n) => `${Number(n ?? 0).toLocaleString('es-CL', { maximumFractionDigits: 2 })} UF`;
const mb = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const uptime = (s) => (s >= 86400 ? `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);

let data = null;

export async function render(el) {
  data = await api.get('/api/platform/overview');
  const { orgs, system: sys, modules } = data;
  const active = orgs.filter((o) => o.active);
  mount(el, html`
    ${pageHead('Plataforma', 'Empresas clientes, sus usuarios y módulos, y el estado del sistema', html`
      <button class="btn" id="p-run" type="button">Revisar avisos ahora</button>
      <a class="btn" href="/manuales/superadmin.html" target="_blank" rel="noopener">📘 Manual</a>
      <a class="btn" href="/api/platform/backup" download>Descargar respaldo</a>
      <button class="btn" id="p-visits" type="button">📈 Visitas web</button>
      <button class="btn" id="p-leads" type="button">📨 Solicitudes web${data.leads_new ? html` <span class="pill warn">${data.leads_new}</span>` : ''}</button>
      <button class="btn" id="p-plans" type="button">💼 Planes y precios</button>
      <button class="btn" id="p-cp" type="button">🏷️ Códigos de descuento</button>
      <button class="btn" id="p-ref" type="button">🤝 Referidos</button>
      <button class="btn" id="p-lb" type="button">🖼️ Banners del login</button>
      <button class="btn" id="p-fb" type="button">💡 Sugerencias</button>
      <button class="btn" id="p-ai" type="button">🤖 Inteligencia artificial <span class="pill mute" id="p-ai-st">…</span></button>
      <button class="btn primary" id="p-new" type="button">Nueva empresa</button>`)}
    <div id="p-cap"></div>
    <section class="panel pl-bill" style="margin-bottom:16px">
      <div><span class="hint">Ingreso mensual recurrente</span><b>${ufFmt(data.billing.mrr_uf)}</b><span>${clp(data.billing.mrr_clp)} al mes · ${clp(data.billing.arr_clp)} al año</span></div>
      <div><span class="hint">Empresas que pagan</span><b>${data.billing.paying}</b><span>${data.billing.by_plan.filter((p) => p.n).map((p) => `${p.name}: ${p.n}`).join(' · ') || 'Sin empresas aún'}</span></div>
      <div><span class="hint">Valor UF</span><b>${clp(data.uf.value)}</b><span>${data.uf.source}${data.uf.date ? ` · ${fmtDate(data.uf.date)}` : ''}</span></div>
    </section>
    <div class="grid g4" style="margin-bottom:16px">
      <div class="panel kpi"><span class="v">${active.length}</span><span class="l">Empresas activas${orgs.length > active.length ? html`<br><small>${orgs.length - active.length} suspendida(s)</small>` : ''}</span></div>
      <div class="panel kpi"><span class="v">${sys.totals.users}</span><span class="l">Usuarios activos (todas las empresas)</span></div>
      <div class="panel kpi"><span class="v">${sys.totals.findings}</span><span class="l">Hallazgos registrados</span></div>
      <div class="panel kpi"><span class="v">${mb(sys.db_bytes + sys.uploads_bytes)}</span><span class="l">Espacio usado<br><small>base ${mb(sys.db_bytes)} · fotos y archivos ${mb(sys.uploads_bytes)}</small></span></div>
    </div>
    <section class="panel" style="margin-bottom:16px"><h2>Empresas <b>${orgs.length}</b></h2>
      <div class="tw"><table><thead><tr><th>Empresa</th><th>Plan</th><th class="num">Mensual</th><th>Módulos</th><th class="num">Usuarios</th><th class="num">Obras</th><th class="num">Actividad 30 días</th><th>Último ingreso</th><th>Estado</th></tr></thead><tbody>
        ${orgs.map((o) => html`<tr tabindex="0" data-open data-org="${o.id}">
          <td><b>${o.name}</b><div class="hint mono">${o.rut}</div></td>
          <td>${o.plan_name}${o.billing === 'anual' ? html`<br><span class="pill info">anual</span>` : o.billing === 'anual_mensual' ? html`<br><span class="pill info">anual · pago mensual</span>` : ''}</td>
          <td class="num">${o.monthly_uf ? html`${ufFmt(o.monthly_uf)}<br><span class="hint">${clp(o.monthly_uf * data.uf.value)}</span>${o.discount_pct ? html`<br><span class="pill ok">-${o.discount_pct}%</span>` : ''}` : html`<span class="hint">—</span>`}</td>
          <td>${o.modules.length === Object.keys(modules).length ? html`<span class="pill ok">todos</span>` : o.modules.length ? o.modules.map((m) => html`<span class="pill info" style="margin:1px">${modules[m]}</span>`) : html`<span class="pill mute">solo núcleo</span>`}</td>
          <td class="num">${o.users}${o.max_users ? html`<span class="hint"> / ${o.max_users}</span>` : ''}</td>
          <td class="num">${o.sites}${o.max_sites ? html`<span class="hint"> / ${o.max_sites}</span>` : ''}</td>
          <td class="num">${o.findings_30d} hall. · ${o.charlas_30d} charlas</td>
          <td class="mono">${o.last_login ? fmtDateTime(o.last_login) : '—'}</td>
          <td>${o.deleted_at ? html`<span class="pill mute">🗑️ Eliminada</span>` : html`<span class="pill ${o.active ? 'ok' : 'crit'}">${o.active ? 'Activa' : 'Suspendida'}</span>`}${trialPill(o)}</td></tr>`)}
        ${orgs.length ? '' : html`<tr><td colspan="9" class="empty">Aún no hay empresas. Crea la primera con "Nueva empresa".</td></tr>`}
      </tbody></table></div>
    </section>
    <section class="panel"><h2>Sistema</h2>
      <dl class="kv">
        <dt>Node.js</dt><dd class="mono">${sys.node}</dd>
        <dt>Servidor</dt><dd>${sys.platform}</dd>
        <dt>En marcha desde</dt><dd>${fmtDateTime(sys.started_at)} · ${uptime(sys.uptime_s)}</dd>
        <dt>Memoria</dt><dd>${sys.memory_mb} MB</dd>
        <dt>Datos</dt><dd class="mono">${sys.data_dir}</dd>
        <dt>Correo plataforma</dt><dd>${sys.platform_mail ? html`<span class="pill ok">listo</span>` : html`<span class="pill warn">sin configurar</span> <span class="hint">(variables HSEQ_MAIL_*)</span>`} <button class="btn small" type="button" id="p-mailtest">Probar correo</button></dd>
        <dt>Avisos por correo</dt><dd>${outbox(sys.outbox, 'email')}</dd>
        <dt>WhatsApp</dt><dd>${outbox(sys.outbox, 'whatsapp')}</dd>
      </dl>
      ${sys.outbox_errors?.length ? html`<h3 style="font-size:15px">Avisos que no se pudieron enviar <span class="hint">(últimos 7 días)</span> <button class="btn small" type="button" id="p-clearfail">Limpiar fallidos</button></h3><div class="list">${sys.outbox_errors.map((x) => html`<div class="item" style="cursor:default"><span><span class="t">${x.org} · ${x.channel}</span><br><span class="m">${x.error}</span></span><span class="r"><span class="pill warn">${x.n}</span></span></div>`)}</div>` : ''}
      ${sys.mail_recent?.length ? html`<h3 style="font-size:15px;display:flex;justify-content:space-between;align-items:center;gap:8px">Últimos 5 correos <button class="btn small" type="button" id="p-maillog">Ver todos y filtrar (${sys.mail_total})</button></h3><div class="list">${sys.mail_recent.map((m) => html`<div class="item" style="cursor:default"><span><span class="t">${m.subject}</span><br><span class="m">${m.recipient} · ${m.kind}${m.error ? ` · ${m.error}` : ''}</span></span><span class="r"><span class="pill ${m.status === 'enviado' ? 'ok' : m.status === 'pendiente' ? 'info' : 'warn'}">${m.status}</span></span></div>`)}</div>` : ''}
      <p class="hint">El respaldo descarga la base de datos completa. Las fotos y archivos están en la carpeta "uploads" dentro de la carpeta de datos: respáldala también desde el cPanel (Administrador de archivos → Comprimir).</p>
    </section>`);

  const reload = () => render(el).catch(showError);
  capacityCard($('#p-cap', el));
  api.get('/api/auth/2fa').then((t) => {
    if (t.enabled) return;
    $('#p-cap', el).insertAdjacentHTML('beforebegin', '<div class="banner" role="alert" style="margin:0 0 12px"><span>🔐 <b>Activa la verificación en dos pasos</b> en tu cuenta: proteges las llaves de cobro y los datos de todos los clientes.</span><a class="btn small primary" href="#/config">Activar ahora</a></div>');
  }).catch(() => {});
  $('#p-new', el).addEventListener('click', () => openNewOrg(reload));
  $('#p-plans', el).addEventListener('click', () => openPlans(reload));
  $('#p-leads', el).addEventListener('click', () => openLeads(reload));
  $('#p-visits', el).addEventListener('click', () => openVisits(30));
  $('#p-ref', el).addEventListener('click', () => openReferrals());
  $('#p-lb', el).addEventListener('click', () => openLoginBanners());
  $('#p-ai', el).addEventListener('click', () => openAi());
  paintAiPill();
  $('#p-cp', el).addEventListener('click', () => openCoupons());
  $('#p-fb', el).addEventListener('click', async () => {
    const { feedback } = await api.get('/api/platform/feedback');
    const ST = ['nueva', 'revisada', 'planificada', 'hecha', 'descartada'];
    const drawer = openDrawer(html`${closeButton}<h3>Sugerencias de los usuarios <b>${feedback.length}</b></h3><div class="list">${feedback.map((f) => html`<div class="item" style="cursor:default;align-items:flex-start"><span><span class="t">${f.org_name} · ${f.full_name ?? ''}</span><br><span class="m">${fmtDateTime(f.created_at)} · ${f.plan}${f.page ? ` · ${f.page}` : ''}</span><p style="margin:6px 0 0;white-space:pre-line">${f.message}</p></span>
      <span class="r" style="display:flex;flex-direction:column;gap:4px"><select data-fb="${f.id}" aria-label="Estado">${ST.map((s) => html`<option ${f.status === s ? 'selected' : ''}>${s}</option>`)}</select><button class="btn small danger-ghost" type="button" data-delfb="${f.id}">🗑️ Eliminar</button></span></div>`)}${feedback.length ? '' : html`<p class="empty">Aún no hay sugerencias.</p>`}</div>`);
    drawer.addEventListener('change', async (e) => { if (e.target.dataset.fb) { await api.patch(`/api/platform/feedback/${e.target.dataset.fb}`, { status: e.target.value }); toast('Estado actualizado.'); } });
    drawer.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-delfb]'); if (!b) return;
      if (!(await confirmDanger({ title: '¿Eliminar esta sugerencia?', confirmLabel: 'Eliminar' }))) return;
      try { await api.del(`/api/platform/feedback/${b.dataset.delfb}`); b.closest('.item').remove(); toast('Sugerencia eliminada.'); } catch (err) { showError(err); }
    });
  });
  $('#p-maillog', el)?.addEventListener('click', () => openMailLog());
  $('#p-clearfail', el)?.addEventListener('click', async (e) => {
    if (!(await ask('Se quitan de la lista los avisos que ya no se van a reintentar. No afecta a los hallazgos ni a los avisos dentro de la app.', { title: '¿Limpiar avisos fallidos?', confirmLabel: 'Limpiar' }))) return;
    busy(e.target, async () => { try { const r = await api.post('/api/platform/outbox/clear-failed', {}); toast(`${r.removed} aviso(s) fallido(s) quitados.`); reload(); } catch (err) { showError(err); } });
  });
  $('#p-mailtest', el).addEventListener('click', () => {
    const drawer = openDrawer(html`${closeButton}<h3>Probar el correo de la plataforma</h3>
      <p class="hint">Enviaremos un correo de prueba desde notificaciones@prevenzo.cl. Si falla, verás el error exacto y qué revisar.</p>
      <form class="form" id="mt-form"><label>Enviar a<input id="mt-to" type="email" required value="${state.me.email}"></label>
      <button class="btn primary" type="submit">Enviar prueba</button></form><div id="mt-out"></div>`);
    $('#mt-form', drawer).addEventListener('submit', async (e) => {
      e.preventDefault();
      const out = $('#mt-out', drawer);
      mount(out, html`<p class="hint">Conectando con el servidor de correo…</p>`);
      try {
        const r = await busy($('button', e.target), () => api.post('/api/platform/mail-test', { to: $('#mt-to', drawer).value }));
        const cfg = r.config ? html`<dl class="kv"><dt>Servidor</dt><dd class="mono">${r.config.host}:${r.config.port} (${r.config.security})</dd><dt>Usuario</dt><dd class="mono">${r.config.user}</dd><dt>Remitente</dt><dd class="mono">${r.config.from}</dd><dt>Contraseña</dt><dd>${r.config.pass}</dd></dl>` : '';
        mount(out, r.ok ? html`<div class="banner ok" role="status"><span>✅ Enviado. Revisa la bandeja (y spam) de ${$('#mt-to', drawer).value}.</span></div>${cfg}`
          : html`<div class="banner" role="alert" style="border-color:var(--crit)"><span><b>No se pudo enviar.</b> ${r.error}<br>👉 ${r.hint}</span></div>${cfg}`);
      } catch (err) { mount(out, html`<p class="form-error">${err.message}</p>`); }
    });
  });
  $('#p-run', el).addEventListener('click', (e) => busy(e.target, async () => {
    try { const r = await api.post('/api/platform/notifications/run', {}); toast(`${r.created} aviso(s) nuevo(s), ${r.sent} enviado(s)${r.failed ? `, ${r.failed} con error` : ''}.`); } catch (err) { showError(err); }
  }));
  el.onclick = (e) => { const row = e.target.closest('[data-org]'); if (row) openOrg(row.dataset.org, reload); };
  el.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr[data-org]')) e.target.click(); };
}

// Resumen de capacidad: semáforo y fecha para migrar (el detalle está en Capacidad y velocidad).
async function capacityCard(box) {
  try {
    const c = await api.get('/api/platform/capacity');
    const cls = { ok: 'ok', atento: 'info', planificar: 'warn', migrar: 'crit' }[c.level];
    const disk = c.resources.find((r) => r.key === 'disk');
    mount(box, html`<a class="panel pl-cap ${cls}" href="#/capacidad" style="text-decoration:none;color:inherit">
      <span style="font-size:30px" aria-hidden="true">${{ ok: '✅', atento: '👀', planificar: '📅', migrar: '🚨' }[c.level]}</span>
      <div><b>Capacidad del servidor: ${c.label}</b><br><span class="hint">Disco ${disk ? `${disk.pct}%` : '—'} · ${c.migrate_by ? `migrar antes del ${fmtDate(c.migrate_by)}` : 'sin fecha de migración en el horizonte'}${c.recommendation ? ` · recomendado: Hosty ${c.recommendation.name}` : ''} · archivos protegidos ${c.archive.configured ? `${c.archive.protected_pct}%` : 'sin repositorio'}</span></div>
      <span class="btn small">Ver relojes y línea de tiempo →</span></a>`);
  } catch { /* el panel principal funciona igual */ }
}

// Historial de correos con filtros.
async function openMailLog() {
  const f = { q: '', status: '', kind: '', from: '', to: '', page: 0 };
  const ST = { enviado: 'ok', pendiente: 'info', error: 'warn', omitido: 'mute' };
  const drawer = openDrawer(html`${closeButton}<h3>Historial de correos</h3>
    <form class="form" id="ml-f" style="gap:8px">
      <input id="ml-q" type="search" placeholder="Buscar por destinatario o asunto" aria-label="Buscar">
      <div class="row2"><label>Estado<select id="ml-st"><option value="">Todos</option><option value="enviado">Enviados</option><option value="error">Con error</option><option value="omitido">Omitidos</option><option value="pendiente">Pendientes</option></select></label>
        <label>Tipo<select id="ml-kind"><option value="">Todos</option></select></label></div>
      <div class="row2"><label>Desde<input id="ml-from" type="date"></label><label>Hasta<input id="ml-to" type="date"></label></div>
    </form><div id="ml-out"><p class="empty">Cargando…</p></div>`);
  drawer.classList.add('wide');
  let kindsLoaded = false;
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v !== null)).toString();
    let r;
    try { r = await api.get(`/api/platform/mail-log?${qs}`); } catch (err) { showError(err); return; }
    if (!kindsLoaded) { $('#ml-kind', drawer).insertAdjacentHTML('beforeend', r.kinds.map((k) => `<option value="${k.kind}">${k.kind} (${k.n})</option>`).join('')); kindsLoaded = true; }
    const pages = Math.ceil(r.total / 50);
    mount($('#ml-out', drawer), html`<p class="hint">${r.total} correo(s)</p><div class="list">${r.items.map((m) => html`<div class="item" style="cursor:default"><span><span class="t">${m.subject}</span><br>
      <span class="m">${m.recipient} · ${m.kind} · ${fmtDateTime(m.created_at)}${m.error ? ` · ${m.error}` : ''}</span></span><span class="r"><span class="pill ${ST[m.status] ?? 'mute'}">${m.status}</span></span></div>`)}
      ${r.items.length ? '' : html`<p class="empty">No hay correos con estos filtros.</p>`}</div>
      ${pages > 1 ? html`<div class="actions" style="justify-content:center;margin-top:10px"><button class="btn small" type="button" data-pg="-1" ${f.page === 0 ? 'disabled' : ''}>← Anteriores</button><span class="hint">Página ${f.page + 1} de ${pages}</span><button class="btn small" type="button" data-pg="1" ${f.page + 1 >= pages ? 'disabled' : ''}>Siguientes →</button></div>` : ''}`);
  };
  let t;
  drawer.addEventListener('input', (e) => {
    const map = { 'ml-q': 'q', 'ml-st': 'status', 'ml-kind': 'kind', 'ml-from': 'from', 'ml-to': 'to' };
    if (!map[e.target.id]) return;
    f[map[e.target.id]] = e.target.value; f.page = 0;
    clearTimeout(t); t = setTimeout(load, 300);
  });
  drawer.addEventListener('click', (e) => { const b = e.target.closest('[data-pg]'); if (b) { f.page += Number(b.dataset.pg); load(); } });
  drawer.addEventListener('submit', (e) => e.preventDefault());
  load();
}

const trialPill = (o) => {
  if (!o.trial_status) return '';
  if (o.trial_status === 'convertida') return html` <span class="pill ok" title="Contrató después de la prueba">🎉 Contrató</span>`;
  if (o.trial_status === 'prueba') { const left = Math.max(0, Math.round((Date.parse(`${o.trial_until}T12:00:00`) - Date.now()) / 86400000) + 1); return html` <span class="pill info">🎁 Prueba · ${left} día${left === 1 ? '' : 's'}</span>`; }
  return html` <span class="pill warn">${o.trial_status === 'vencida' ? '⏳ Prueba terminada' : '⛔ Prueba suspendida'}</span>`;
};

function outbox(list, ch) {
  const o = list.find((x) => x.channel === ch);
  if (!o) return html`<span class="hint">Sin envíos</span>`;
  return html`${o.sent} enviados · ${o.pending} en cola${o.failed ? html` · <span class="pill crit">${o.failed} fallidos</span>` : ''}`;
}

const moduleChecks = (selected) => html`<fieldset style="border:0;padding:0;margin:0"><legend class="hint" style="padding:0 0 4px">Módulos contratados (el núcleo siempre está: hallazgos, personas, charlas, inspecciones e informes)</legend>
  <div class="pick">${Object.entries(data.modules).map(([k, v]) => html`<label><input type="checkbox" name="mod" value="${k}" ${selected.includes(k) ? 'checked' : ''}> ${v}</label>`)}</div></fieldset>`;
const planSelect = (id, value) => html`<select id="${id}">${data.plans.filter((p) => p.active || p.key === value).map((p) => html`<option value="${p.key}" ${value === p.key ? 'selected' : ''}>${p.name} · ${p.price_uf ? `${ufFmt(p.price_uf)}/mes` : 'gratis'}</option>`)}</select>`;
// Al elegir un plan se proponen sus módulos y límites (se pueden ajustar a mano).
function bindPlan(drawer, sel) {
  $(sel, drawer).addEventListener('change', (e) => {
    const p = data.plans.find((x) => x.key === e.target.value);
    if (!p) return;
    drawer.querySelectorAll('input[name="mod"]').forEach((i) => { i.checked = p.modules.includes(i.value); });
    for (const [k, v] of [['sites', p.max_sites], ['users', p.max_users], ['workers', p.max_workers]]) { const i = drawer.querySelector(`[data-lim="${k}"]`); if (i) i.value = v ?? ''; }
    const pr = drawer.querySelector('[data-price]'); if (pr) pr.placeholder = `${p.price_uf} (precio del plan)`;
    toast(`Plan ${p.name}: módulos y límites propuestos. Ajústalos si quieres.`);
  });
}
const billingFields = (o = {}) => html`<div class="row2"><label>Precio mensual propio en UF (vacío = el del plan)<input data-price type="number" step="0.01" min="0" value="${o.price_uf ?? ''}" placeholder="${data.plans.find((p) => p.key === (o.plan ?? 'pyme'))?.price_uf ?? ''} (precio del plan)"></label>
  <label>Descuento %${!o.id && data.promo.live ? html` <span class="pill warn">${data.promo.label}</span>` : ''}<input data-disc type="number" min="0" max="100" value="${o.discount_pct ?? (data.promo.live ? data.promo.pct : 0)}"></label></div>
  <div class="row2"><label>Facturación<select data-bill><option value="mensual" ${!o.billing || o.billing === 'mensual' ? 'selected' : ''}>Mensual sin permanencia</option><option value="anual_mensual" ${o.billing === 'anual_mensual' ? 'selected' : ''}>Anual con pago mensual (descuento por compromiso)</option><option value="anual" ${o.billing === 'anual' ? 'selected' : ''}>Anual adelantado (paga menos meses)</option></select></label>
  <label>Inicio del servicio<input data-start type="date" value="${o.started_on ?? ''}"></label></div>`;
const billingBody = (drawer) => ({ price_uf: drawer.querySelector('[data-price]').value || null, discount_pct: Number(drawer.querySelector('[data-disc]').value || 0), billing: drawer.querySelector('[data-bill]').value, started_on: drawer.querySelector('[data-start]').value || null, max_workers: drawer.querySelector('[data-lim="workers"]').value || null });
const checkedModules = (root) => [...root.querySelectorAll('input[name="mod"]:checked')].map((i) => i.value);

// Muestra la contraseña temporal una sola vez, con botón para copiar.
function showPassword(title, email, pass, after, welcome = false) {
  const drawer = openDrawer(html`${closeButton}<h3>${title}</h3>
    ${welcome ? html`<div class="banner ok" role="status"><span>✉️ Le enviamos un correo de bienvenida desde el correo de la plataforma, con un enlace para crear su contraseña y el manual.</span></div>` : ''}
    <p>Entrega estos datos al cliente. La contraseña temporal no se vuelve a mostrar; al entrar se le pedirá crear una propia.</p>
    <dl class="kv"><dt>Correo</dt><dd class="mono">${email}</dd><dt>Contraseña</dt><dd class="mono" id="tmp-pass">${pass}</dd><dt>Entrar en</dt><dd class="mono">${location.origin}</dd></dl>
    <div class="actions"><button class="btn primary" type="button" id="copy">Copiar datos</button><button class="btn" type="button" data-close>Listo</button></div>`);
  $('#copy', drawer).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(`Acceso al sistema de prevención\n${location.origin}\nCorreo: ${email}\nContraseña: ${pass}`); toast('Copiado.'); } catch { toast('Selecciona y copia el texto.', 'err'); }
  });
  drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) after?.(); });
}

function openNewOrg(onDone, preset = {}) {
  const drawer = openDrawer(html`${closeButton}<h3>Nueva empresa</h3>
    <form class="form" id="org-form">
      <label for="o-name">Razón social<input id="o-name" required maxlength="160" placeholder="Montajes del Norte SpA" value="${preset.company ?? ''}"></label>
      <div class="row2"><label for="o-rut">RUT empresa<input id="o-rut" required placeholder="76.123.456-7"></label>
      <label for="o-plan">Plan${planSelect('o-plan', 'pyme')}</label></div>
      <div class="row2"><label for="o-admin">Nombre del administrador<input id="o-admin" required maxlength="160" value="${preset.name ?? ''}"></label>
      <label for="o-email">Correo del administrador<input id="o-email" type="email" required value="${preset.email ?? ''}"></label></div>
      ${moduleChecks(data.plans.find((p) => p.key === 'pyme')?.modules ?? Object.keys(data.modules))}
      <div class="row2"><label for="o-sites">Máximo de obras (vacío = sin límite)<input id="o-sites" data-lim="sites" type="number" min="1" value="${data.plans.find((p) => p.key === 'pyme')?.max_sites ?? ''}"></label>
      <label for="o-users">Máximo de usuarios (vacío = sin límite)<input id="o-users" data-lim="users" type="number" min="1" value="${data.plans.find((p) => p.key === 'pyme')?.max_users ?? ''}"></label></div>
      <label>Máximo de trabajadores (referencial)<input data-lim="workers" type="number" min="1" value="${data.plans.find((p) => p.key === 'pyme')?.max_workers ?? ''}"></label>
      ${billingFields({ plan: 'pyme' })}
      <label for="o-notes">Notas internas<textarea id="o-notes" maxlength="2000" placeholder="Contacto, condiciones comerciales, fecha de inicio…">${preset.notes ?? ''}</textarea></label>
      <button class="btn primary" type="submit">Crear empresa y su administrador</button>
    </form>`);
  bindPlan(drawer, '#o-plan');
  $('#org-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isValidRut($('#o-rut', drawer).value)) { toast('El RUT no es válido.', 'err'); return; }
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const r = await api.post('/api/platform/orgs', {
          name: $('#o-name', drawer).value, rut: $('#o-rut', drawer).value, plan: $('#o-plan', drawer).value,
          admin_name: $('#o-admin', drawer).value, admin_email: $('#o-email', drawer).value, modules: checkedModules(drawer),
          max_sites: $('#o-sites', drawer).value || null, max_users: $('#o-users', drawer).value || null, notes: $('#o-notes', drawer).value, ...billingBody(drawer),
        });
        if (preset.lead_id) await api.patch(`/api/platform/leads/${preset.lead_id}`, { status: 'demo creada', org_id: r.id }).catch(() => {});
        showPassword('Empresa creada', r.admin_email, r.temp_password, onDone, r.welcome_email);
        onDone();
      } catch (err) { showError(err); }
    });
  });
}

// Al abrir la ficha, el interruptor de emergencias se guarda en el acto.
function openOrgDrawer(content) {
  const drawer = openDrawer(content);
  const chk = drawer.querySelector('#org-emerg');
  chk?.addEventListener('change', async () => {
    try { await api.put(`/api/platform/orgs/${chk.dataset.org}/emergency`, { enabled: chk.checked }); toast(chk.checked ? 'Emergencias activas aunque la cuenta esté bloqueada.' : 'Emergencias desactivadas cuando la cuenta esté bloqueada.'); }
    catch (err) { chk.checked = !chk.checked; showError(err); }
  });
  return drawer;
}

async function openOrg(id, onChange) {
  let org;
  let users;
  try { [org, { users }] = await Promise.all([api.get(`/api/platform/orgs/${id}`), api.get(`/api/platform/orgs/${id}/users`)]); } catch (err) { showError(err); return; }
  const drawer = openOrgDrawer(html`${closeButton}
    ${org.deleted_at ? html`<span class="pill mute">🗑️ Eliminada</span>` : html`<span class="pill ${org.active ? 'ok' : 'crit'}">${org.active ? 'Activa' : 'Suspendida'}</span>`}
    <h3>${org.name}</h3><div class="hint mono">${org.rut} · creada ${fmtDate(org.created_at)}</div>
    ${org.trial_status && org.trial_status !== 'convertida' ? html`<div class="banner" role="status" style="margin-top:10px"><span>${trialPill(org)} Prueba del plan ${org.trial_plan ?? org.plan} hasta el ${fmtDate(org.trial_until)}.</span>
      <span class="actions"><button class="btn small" type="button" data-ext="7">+7 días</button><button class="btn small" type="button" data-ext="15">+15 días</button></span></div>` : ''}
    <label class="chk" style="margin:10px 0" title="Prueba terminada o pagos pendientes"><input type="checkbox" id="org-emerg" data-org="${org.id}" ${org.emergency_when_blocked ? 'checked' : ''}> 🚨 Botón de emergencia activo aunque la cuenta esté en solo lectura o suspendida</label>
    ${org.trial_status === 'convertida' ? html`<p class="hint">🎉 Contrató el ${fmtDate(org.converted_at.slice(0, 10))} después de la prueba gratis.</p>` : ''}
    ${org.deleted_at ? html`<div class="banner" role="status" style="margin-top:10px"><span>Eliminada el ${fmtDate(org.deleted_at.slice(0, 10))}${org.deleted_reason ? ` (${org.deleted_reason})` : ''}. Nadie puede entrar y no se cobra. Sus datos se conservan hasta que la borres definitivamente.</span></div>
      <div class="actions" style="margin:10px 0"><button class="btn primary" type="button" id="org-restore">Recuperar empresa</button><button class="btn danger-ghost" type="button" id="org-purge">Borrar definitivamente…</button></div>` : ''}
    <form class="form" id="edit-form">
      <div class="row2"><label for="e-name">Razón social<input id="e-name" required maxlength="160" value="${org.name}"></label>
      <label for="e-plan">Plan${planSelect('e-plan', org.plan)}</label></div>
      ${moduleChecks(org.modules)}
      <div class="row2"><label for="e-sites">Máximo de obras<input id="e-sites" data-lim="sites" type="number" min="1" value="${org.max_sites ?? ''}"></label>
      <label for="e-users">Máximo de usuarios<input id="e-users" data-lim="users" type="number" min="1" value="${org.max_users ?? ''}"></label></div>
      <label>Máximo de trabajadores (referencial)<input data-lim="workers" type="number" min="1" value="${org.max_workers ?? ''}"></label>
      ${billingFields(org)}
      <label for="e-notes">Notas internas<textarea id="e-notes" maxlength="2000">${org.notes ?? ''}</textarea></label>
      <div class="actions"><button class="btn primary" type="submit">Guardar cambios</button>
        <button class="btn ${org.active ? 'danger' : ''}" type="button" id="toggle">${org.active ? 'Suspender empresa' : 'Reactivar empresa'}</button>
        <button class="btn" type="button" id="forms">Formatos de la empresa</button></div>
    </form>
    <h2 class="hint" style="margin:18px 0 4px;text-transform:uppercase;letter-spacing:.08em">Usuarios <b>${users.length}</b></h2>
    <div class="list">${users.map((u) => html`<div class="item" style="cursor:default">
      <span><span class="t">${u.full_name}</span> ${u.active ? '' : html`<span class="pill mute">inactivo</span>`}<br><span class="m">${u.email} · ${ROLE[u.role]} · último ingreso ${u.last_login_at ? fmtDateTime(u.last_login_at) : 'nunca'}</span></span>
      <span class="actions"><button class="btn small" type="button" data-reset="${u.id}" data-email="${u.email}">Nueva clave</button>
        <button class="btn small" type="button" data-active="${u.id}" data-to="${!u.active}">${u.active ? 'Desactivar' : 'Activar'}</button></span></div>`)}</div>
    <form class="form" id="user-form">
      <h2 class="hint" style="margin:8px 0 0;text-transform:uppercase;letter-spacing:.08em">Agregar usuario</h2>
      <div class="row2"><label for="u-name">Nombre<input id="u-name" required maxlength="160"></label><label for="u-email">Correo<input id="u-email" type="email" required></label></div>
      <label for="u-role">Rol<select id="u-role">${Object.entries(ROLE).map(([k, v]) => html`<option value="${k}" ${k === 'prevencionista' ? 'selected' : ''}>${v}</option>`)}</select></label>
      <button class="btn" type="submit">Crear usuario</button>
    </form>
    ${org.deleted_at ? '' : html`<div class="del-zone"><button class="btn small danger-ghost" type="button" id="org-del">🗑️ Eliminar empresa</button><span class="hint">Se oculta y nadie puede entrar. Se puede recuperar; los datos se borran solo si después eliges "Borrar definitivamente".</span></div>`}`);

  const refresh = () => { onChange(); openOrg(id, onChange); };
  drawer.addEventListener('click', async (e) => {
    const x = e.target.closest('[data-ext]'); if (!x) return;
    busy(x, async () => { try { const r = await api.post(`/api/platform/orgs/${id}/trial`, { days: Number(x.dataset.ext) }); toast(`Prueba extendida hasta el ${fmtDate(r.until)}.`); refresh(); } catch (err) { showError(err); } });
  });
  $('#org-del', drawer)?.addEventListener('click', async () => {
    const r = await confirmDanger({ title: '¿Eliminar esta empresa?', text: `${org.name} · ${users.length} usuario(s)`, items: ['Acceso de todos sus usuarios (se cierran sus sesiones)', 'Cobros automáticos'], note: 'Sus datos no se borran todavía: puedes recuperarla desde esta misma ficha.', askReason: true, typeWord: 'ELIMINAR', confirmLabel: 'Eliminar empresa' });
    if (!r) return;
    try { await api.post(`/api/platform/orgs/${id}/delete`, { reason: r.reason }); toast('Empresa eliminada. Puedes recuperarla desde su ficha.'); refresh(); } catch (err) { showError(err); }
  });
  $('#org-restore', drawer)?.addEventListener('click', async (e) => busy(e.target, async () => {
    try { await api.post(`/api/platform/orgs/${id}/restore`, {}); toast('Empresa recuperada: sus usuarios ya pueden entrar.'); refresh(); } catch (err) { showError(err); }
  }));
  $('#org-purge', drawer)?.addEventListener('click', async () => {
    const r = await confirmDanger({ title: '¿Borrar definitivamente todos los datos?', text: org.name, warning: 'Se borran para siempre sus usuarios, obras, trabajadores, hallazgos, charlas, firmas, fotos, documentos y cobros. No se puede deshacer. Si tiene contratos firmados, descarga una copia antes.', typeWord: org.name, confirmLabel: 'Borrar todo' });
    if (!r) return;
    try {
      await api.post(`/api/platform/orgs/${id}/purge`, { confirm_name: org.name });
    } catch (err) {
      if (!/contratos firmados/.test(err.message)) { showError(err); return; }
      const again = await confirmDanger({ title: 'Tiene contratos firmados', text: err.message, warning: 'Al continuar también se borran los contratos y su constancia de firma.', typeWord: 'BORRAR CONTRATOS', confirmLabel: 'Borrar igual' });
      if (!again) return;
      try { await api.post(`/api/platform/orgs/${id}/purge`, { confirm_name: org.name, include_contracts: true }); } catch (err2) { showError(err2); return; }
    }
    toast('Empresa borrada definitivamente.'); closeDrawer(); onChange();
  });
  bindPlan(drawer, '#e-plan');
  $('#edit-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        await api.patch(`/api/platform/orgs/${id}`, { name: $('#e-name', drawer).value, plan: $('#e-plan', drawer).value, modules: checkedModules(drawer), max_sites: $('#e-sites', drawer).value || null, max_users: $('#e-users', drawer).value || null, notes: $('#e-notes', drawer).value, ...billingBody(drawer) });
        toast('Empresa actualizada.');
        refresh();
      } catch (err) { showError(err); }
    });
  });
  $('#forms', drawer).addEventListener('click', async () => {
    const d2 = openDrawer(html`${closeButton}<h3>Formatos · ${org.name}</h3><div id="pf-body"></div>`);
    d2.classList.add('wide');
    try { await renderFormsPanel($('#pf-body', d2), `/api/platform/orgs/${id}/forms`); } catch (err) { showError(err); }
  });
  $('#toggle', drawer).addEventListener('click', async (e) => {
    if (org.active && !(await ask('Su gente no podrá entrar hasta que la reactives. Los datos se conservan.', { title: `¿Suspender "${org.name}"?`, confirmLabel: 'Suspender', danger: true }))) return;
    await busy(e.target, async () => {
      try { await api.patch(`/api/platform/orgs/${id}`, { active: !org.active }); toast(org.active ? 'Empresa suspendida.' : 'Empresa reactivada.'); refresh(); } catch (err) { showError(err); }
    });
  });
  $('#user-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const email = $('#u-email', drawer).value;
        const r = await api.post(`/api/platform/orgs/${id}/users`, { full_name: $('#u-name', drawer).value, email, role: $('#u-role', drawer).value });
        onChange();
        showPassword('Usuario creado', email.trim().toLowerCase(), r.temp_password, () => openOrg(id, onChange), r.welcome_email);
      } catch (err) { showError(err); }
    });
  });
  drawer.addEventListener('click', async (e) => {
    const reset = e.target.closest('[data-reset]');
    if (reset) {
      if (!(await ask('La actual dejará de servir.', { title: `¿Generar una contraseña nueva para ${reset.dataset.email}?`, confirmLabel: 'Sí, generar', danger: true }))) return;
      try { const r = await api.patch(`/api/platform/users/${reset.dataset.reset}`, { reset_password: true }); showPassword('Contraseña nueva', reset.dataset.email, r.temp_password, () => openOrg(id, onChange)); } catch (err) { showError(err); }
      return;
    }
    const act = e.target.closest('[data-active]');
    if (act) {
      try { await api.patch(`/api/platform/users/${act.dataset.active}`, { active: act.dataset.to === 'true' }); toast('Usuario actualizado.'); refresh(); } catch (err) { showError(err); }
    }
  });

}

// ───────────── Planes y precios ─────────────
async function editTrial(onDone) {
  let t;
  try { t = await api.get('/api/platform/trial'); } catch (err) { showError(err); return; }
  const s = t.settings;
  const drawer = openDrawer(html`${closeButton}<h3>🎁 Pruebas gratis</h3>
    <p class="hint">Cualquier persona puede crear una cuenta de prueba desde prevenzo.cl (empresas y asesores), sin tarjeta. Al terminar se le pregunta si quiere contratar; si no, queda en solo lectura, luego suspendida y al final se elimina (puedes recuperarla desde su ficha).</p>
    <div class="pl-bill" style="margin:8px 0 14px"><div><span class="hint">En prueba</span><b>${t.stats.active ?? 0}</b></div><div><span class="hint">Contrataron</span><b>${t.stats.converted ?? 0}</b></div><div><span class="hint">No contrataron</span><b>${t.stats.expired ?? 0}</b></div></div>
    <form class="form" id="tr-f">
      <label class="chk"><input type="checkbox" id="tr-on" ${s.active ? 'checked' : ''}> Pruebas gratis abiertas en prevenzo.cl</label>
      <div class="row2"><label>Días de prueba<input id="tr-days" type="number" min="3" max="60" value="${s.days}"></label><label>Días en solo lectura después<input id="tr-ro" type="number" min="1" max="90" value="${s.readonly_days}"></label></div>
      <label>Eliminar la cuenta a los (días desde que terminó)<input id="tr-del" type="number" min="7" max="365" value="${s.delete_days}"></label>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#tr-f', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api.put('/api/platform/trial', { active: $('#tr-on', drawer).checked, days: $('#tr-days', drawer).value, readonly_days: $('#tr-ro', drawer).value, delete_days: $('#tr-del', drawer).value }); toast('Pruebas gratis actualizadas.'); onDone(); openPlans(onDone); } catch (err) { showError(err); }
  });
}

function openPlans(onDone) {
  const uf = data.uf.value;
  const drawer = openDrawer(html`${closeButton}<h3>Planes y precios</h3>
    <p class="hint">Estos planes los usas al crear o editar una empresa: al elegir uno se proponen sus módulos y límites. Los precios están en UF; el valor en pesos se calcula con la UF del día.</p>
    <section class="pl-promo ${data.promo.live ? 'on' : ''}"><div><b>🎉 ${data.promo.label}: ${data.promo.pct}% en la mensualidad${data.promo.setup_pct ? ` y ${data.promo.setup_pct}% en la implementación` : ''}</b><br>
      <span class="hint">${data.promo.live ? `Activa${data.promo.until ? ` hasta el ${fmtDate(data.promo.until)}` : ''}: se muestra en prevenzo.cl con guirnaldas y se propone al crear empresas.` : 'Desactivada.'}</span></div>
      <button class="btn small" type="button" data-promo>Configurar</button></section>
    <section class="pl-promo on" style="background:#e2f7f0"><div><b>🎁 Pruebas gratis</b><br><span class="hint" id="tr-sum">Cargando…</span></div>
      <button class="btn small" type="button" data-trial>Configurar</button></section>
    <div class="pl-grid">${data.plans.map((p) => html`<article class="pl-card ${p.active ? '' : 'off'}">
      <header><b>${p.name}</b>${p.active ? '' : html` <span class="pill mute">oculto</span>`}</header>
      <div class="pl-price">${p.price_uf ? html`${data.promo.live ? html`<s class="hint">${ufFmt(p.price_uf)}</s> ${ufFmt(Math.round(p.price_uf * (100 - data.promo.pct)) / 100)}` : ufFmt(p.price_uf)}<small>/mes</small>` : 'Gratis'}</div>
      <div class="hint">${p.price_uf ? `${clp(p.price_uf * uf)} al mes · anual con pago mensual ${clp(p.price_uf * (1 - (p.commit_pct ?? 5) / 100) * uf)} al mes (-${p.commit_pct ?? 5}%) · anual adelantado ${clp(p.price_uf * p.annual_months * uf)} (${p.annual_months} meses)` : ''}${p.setup_uf ? ` · implementación ${ufFmt(p.setup_uf)} (${clp(p.setup_uf * uf)})${data.promo.live && data.promo.setup_pct ? ` → lanzamiento ${ufFmt(Math.round(p.setup_uf * (100 - data.promo.setup_pct)) / 100)}` : ''}` : ''}</div>
      <p>${p.description}</p>
      <ul>${(p.features ?? '').split('\n').filter(Boolean).map((f) => html`<li>${f}</li>`)}</ul>
      <p class="hint">${p.max_workers ? `Hasta ${p.max_workers} trabajadores` : 'Trabajadores sin límite'} · ${p.max_sites ? `${p.max_sites} obras` : 'obras sin límite'} · ${p.max_users ? `${p.max_users} usuarios` : 'usuarios sin límite'}</p>
      <p class="hint">${data.orgs.filter((o) => o.plan === p.key).length} empresa(s) con este plan</p>
      <button class="btn small" type="button" data-plan="${p.key}">Editar</button></article>`)}</div>
    <div class="actions" style="margin-top:12px"><button class="btn primary" type="button" data-plan-new>Nuevo plan</button><button class="btn" type="button" data-uf>Valor UF: ${clp(uf)}</button></div>`);
  drawer.classList.add('wide');
  api.get('/api/platform/trial').then((t) => { const el = $('#tr-sum', drawer); if (el) el.textContent = `${t.settings.active ? `Abiertas: ${t.settings.days} días sin tarjeta` : 'Cerradas'} · ${t.stats.active ?? 0} en prueba · ${t.stats.converted ?? 0} contrataron.`; }).catch(() => {});
  drawer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-plan]'); if (b) editPlan(data.plans.find((p) => p.key === b.dataset.plan), onDone);
    if (e.target.closest('[data-plan-new]')) editPlan(null, onDone);
    if (e.target.closest('[data-uf]')) editUf(onDone);
    if (e.target.closest('[data-trial]')) { editTrial(onDone); return; }
    if (e.target.closest('[data-promo]')) editPromo(onDone);
  });
}

function editPlan(p, onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>${p ? `Plan ${p.name}` : 'Nuevo plan'}</h3>
    <form class="form" id="pl-form">
      <div class="row2"><label>Nombre<input id="pl-name" required maxlength="60" value="${p?.name ?? ''}"></label><label>Orden en la lista<input id="pl-sort" type="number" min="0" max="99" value="${p?.sort ?? 5}"></label></div>
      <label>Descripción (para la propuesta y la página web)<textarea id="pl-desc" rows="2" maxlength="500">${p?.description ?? ''}</textarea></label>
      <div class="row2"><label>Precio mensual (UF)<input id="pl-price" type="number" step="0.01" min="0" value="${p?.price_uf ?? 0}"></label><label>Implementación, una vez (UF)<input id="pl-setup" type="number" step="0.01" min="0" value="${p?.setup_uf ?? 0}"></label></div>
      <div class="row2"><label>Anual adelantado: cuántos meses paga<input id="pl-annual" type="number" min="1" max="12" value="${p?.annual_months ?? 11}"><span class="hint">11 = un mes de regalo</span></label>
      <label>Anual con pago mensual: descuento %<input id="pl-commit" type="number" min="0" max="50" value="${p?.commit_pct ?? 5}"><span class="hint">Compromiso de 12 meses, cobro mes a mes</span></label></div>
      <div class="row2"><label>Máximo de trabajadores<input id="pl-w" type="number" min="1" value="${p?.max_workers ?? ''}" placeholder="sin límite"></label><label>Máximo de obras<input id="pl-s" type="number" min="1" value="${p?.max_sites ?? ''}" placeholder="sin límite"></label></div>
      <label>Máximo de usuarios<input id="pl-u" type="number" min="1" value="${p?.max_users ?? ''}" placeholder="sin límite"></label>
      <div class="row2"><label>Público (etiqueta en la web)<input id="pl-aud" maxlength="80" value="${p?.audience ?? ''}" placeholder="Ej.: Para asesores en prevención"></label>
        <label>Días de prueba gratis<input id="pl-trial" type="number" min="0" max="60" value="${p?.trial_days ?? 0}"></label></div>
      <label class="check"><input type="checkbox" id="pl-self" ${p?.self_signup ? 'checked' : ''}> Suscripción en línea (el cliente se inscribe y paga solo, sin contrato en papel)</label>
      ${moduleChecks(p?.modules ?? [])}
      <label>Qué incluye (una línea por punto)<textarea id="pl-feat" rows="4" maxlength="2000">${p?.features ?? ''}</textarea></label>
      <label class="chk"><input type="checkbox" id="pl-active" ${p?.active === false ? '' : 'checked'}> Disponible para nuevas empresas</label>
      ${p ? html`<label class="chk"><input type="checkbox" id="pl-apply"> Aplicar módulos y límites a las ${data.orgs.filter((o) => o.plan === p.key).length} empresa(s) que ya tienen este plan</label>` : ''}
      <p class="form-error" id="pl-err" role="alert"></p>
      <div class="actions"><button class="btn primary" type="submit">Guardar plan</button>${p && !data.orgs.some((o) => o.plan === p.key) ? html`<button class="btn danger" type="button" data-del>Eliminar</button>` : ''}</div>
    </form>`);
  drawer.classList.add('wide');
  $('#pl-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = { name: $('#pl-name', drawer).value, sort: Number($('#pl-sort', drawer).value || 0), description: $('#pl-desc', drawer).value, price_uf: $('#pl-price', drawer).value || 0, setup_uf: $('#pl-setup', drawer).value || 0,
      annual_months: Number($('#pl-annual', drawer).value || 11), commit_pct: Number($('#pl-commit', drawer).value || 0), audience: $('#pl-aud', drawer).value, trial_days: Number($('#pl-trial', drawer).value || 0), self_signup: $('#pl-self', drawer).checked, max_workers: $('#pl-w', drawer).value || null, max_sites: $('#pl-s', drawer).value || null, max_users: $('#pl-u', drawer).value || null,
      modules: checkedModules(drawer), features: $('#pl-feat', drawer).value, active: $('#pl-active', drawer).checked, apply_to_orgs: $('#pl-apply', drawer)?.checked ?? false };
    try {
      const r = p ? await api.put(`/api/platform/plans/${p.key}`, body) : await api.post('/api/platform/plans', body);
      toast(r.applied ? `Plan guardado y aplicado a ${r.applied} empresa(s).` : 'Plan guardado.');
      data = await api.get('/api/platform/overview'); onDone(); openPlans(onDone);
    } catch (err) { $('#pl-err', drawer).textContent = err.message; }
  });
  $('[data-del]', drawer)?.addEventListener('click', async () => {
    if (!(await ask('Esta acción no se puede deshacer.', { title: `¿Eliminar el plan ${p.name}?`, confirmLabel: 'Eliminar', danger: true }))) return;
    try { await api.del(`/api/platform/plans/${p.key}`); data = await api.get('/api/platform/overview'); onDone(); openPlans(onDone); } catch (err) { showError(err); }
  });
}

function editUf(onDone) {
  const drawer = openDrawer(html`${closeButton}<h3>Valor de la UF</h3>
    <p class="hint">Prevenzo consulta la UF del día en mindicador.cl. Si el servidor no tiene conexión, puedes fijarla a mano.</p>
    <form class="form" id="uf-form"><label>Valor de la UF en pesos<input id="uf-v" type="number" step="0.01" min="10000" value="${data.uf.value}"></label>
      <div class="actions"><button class="btn primary" type="submit">Fijar este valor</button><button class="btn" type="button" data-auto>Volver a automático</button></div></form>`);
  const done = async () => { data = await api.get('/api/platform/overview'); onDone(); openPlans(onDone); };
  $('#uf-form', drawer).addEventListener('submit', async (e) => { e.preventDefault(); try { await api.put('/api/platform/uf', { value: $('#uf-v', drawer).value }); toast('UF actualizada.'); done(); } catch (err) { showError(err); } });
  $('[data-auto]', drawer).addEventListener('click', async () => { try { await api.put('/api/platform/uf', { manual: false }); done(); } catch (err) { showError(err); } });
}

// ───────────── Solicitudes desde la página prevenzo.cl ─────────────
// ───────────── Visitas a prevenzo.cl ─────────────
const SRC_COLOR = { instagram: '#e1306c', facebook: '#1877f2', linkedin: '#0a66c2', google: '#f28c28', whatsapp: '#25d366', directo: '#5b6b66' };
const srcColor = (k) => SRC_COLOR[k] ?? '#9b6dff';
async function openReferrals() {
  let d;
  try { d = await api.get('/api/platform/referrals'); } catch (err) { showError(err); return; }
  const c = d.settings;
  const drawer = openDrawer(html`${closeButton}<h3>🤝 Programa de referidos</h3>
    <p class="hint">Cada empresa cliente tiene su código y enlace (en Plan y pagos). Quien se registra con él recibe un descuento; cuando contrata, la empresa que lo recomendó gana su premio automáticamente y a ti te llega un aviso.</p>
    <form id="rf-form" class="grid g2">
      <label style="grid-column:1/-1"><input type="checkbox" id="rf-on" ${c.active ? 'checked' : ''}> Programa activo</label>
      <label>Descuento para el recomendado (%)<input id="rf-pct" type="number" min="1" max="100" value="${c.pct}"></label>
      <label>Por cuántos meses<input id="rf-m" type="number" min="1" max="12" value="${c.months}"></label>
      <label>Premio para quien recomienda (%)<input id="rf-rp" type="number" min="1" max="100" value="${c.reward_pct}"></label>
      <label>Meses de premio<input id="rf-rm" type="number" min="1" max="12" value="${c.reward_months}"></label>
      <div class="actions" style="grid-column:1/-1"><button class="btn primary" type="submit">Guardar</button></div>
    </form>
    <h3 style="font-size:14px;margin-top:16px">Códigos de las empresas</h3>
    <div class="tw"><table><thead><tr><th>Empresa</th><th>Código</th><th class="num">Registrados</th><th class="num">Contrataron</th></tr></thead><tbody>
      ${d.codes.map((r) => html`<tr><td>${r.org}</td><td class="mono">${r.code}</td><td class="num">${r.referred}</td><td class="num"><b>${r.converted}</b></td></tr>`)}
      ${d.codes.length ? '' : html`<tr><td colspan="4" class="empty">Aún no hay códigos: se crean cuando una empresa contrata o abre Plan y pagos.</td></tr>`}
    </tbody></table></div>`);
  $('#rf-form', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => $(id, drawer).value;
    busy(e.target.querySelector('button'), async () => {
      try { await api.put('/api/platform/referrals', { active: $('#rf-on', drawer).checked, pct: v('#rf-pct'), months: v('#rf-m'), reward_pct: v('#rf-rp'), reward_months: v('#rf-rm') }); toast('Programa de referidos guardado.'); closeDrawer(); openReferrals(); } catch (err) { showError(err); }
    });
  });
}

async function openVisits(days) {
  let d;
  try { d = await api.get(`/api/platform/site-stats?days=${days}`); } catch (err) { showError(err); return; }
  const max = Math.max(1, ...d.daily.map((x) => x.visits));
  const W = 640, H = 200, bw = W / d.daily.length;
  const order = d.sources.map((s) => s.key);
  const bars = d.daily.map((x, i) => {
    let y = H; const parts = [];
    for (const k of order) { const v = x.sources[k] ?? 0; if (!v) continue; const h = (v / max) * (H - 20); y -= h; parts.push(`<rect x="${(i * bw + 1).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="${srcColor(k)}"><title>${fmtDate(x.day)} · ${k}: ${v}</title></rect>`); }
    if (x.trials) parts.push(`<circle cx="${(i * bw + bw / 2).toFixed(1)}" cy="${Math.max(8, y - 8).toFixed(1)}" r="5" fill="#2fbf8f"><title>${x.trials} prueba(s) gratis</title></circle>`);
    return parts.join('');
  }).join('');
  const labels = d.daily.map((x, i) => (i % Math.ceil(d.daily.length / 8) === 0 ? `<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H + 14}" font-size="10" text-anchor="middle" fill="currentColor" opacity=".6">${x.day.slice(8)}/${x.day.slice(5, 7)}</text>` : '')).join('');
  const t = d.totals;
  const drawer = openDrawer(html`${closeButton}<h3>📈 Visitas a prevenzo.cl</h3>
    <p class="hint">Personas que entran al sitio cada día y de dónde vienen (Instagram, Facebook, Google, directo…). Se cuenta una visita por pestaña y día, sin cookies ni datos personales. Los puntos verdes son pruebas gratis creadas ese día.</p>
    <div class="actions" style="margin:6px 0 12px">${[7, 30, 90].map((n) => html`<button class="btn small ${n === days ? 'primary' : ''}" type="button" data-days="${n}">${n} días</button>`)}</div>
    <div class="pl-bill" style="margin-bottom:14px"><div><span class="hint">Hoy</span><b>${t.today}</b></div><div><span class="hint">Visitas (${days} d)</span><b>${t.visits}</b></div><div><span class="hint">Pruebas gratis</span><b>${t.trials}</b></div><div><span class="hint">📣 Desde publicidad</span><b>${t.ad_trials}</b></div><div><span class="hint">Conversión</span><b>${t.conversion}%</b></div><div><span class="hint">Solicitudes</span><b>${t.leads}</b></div></div>
    ${(() => { const f = d.funnel ?? {}; const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—'); return html`<h4 style="margin:4px 0 6px">🧭 Embudo de la página de prueba gratis</h4>
      <div class="pl-bill" style="margin-bottom:6px"><div><span class="hint">Entraron</span><b>${f.views ?? 0}</b></div><div><span class="hint">Empezaron el formulario</span><b>${f.started ?? 0}</b> <span class="hint">${pct(f.started, f.views)}</span></div><div><span class="hint">Apretaron "Empezar"</span><b>${f.submitted ?? 0}</b></div><div><span class="hint">Con error</span><b>${f.errors ?? 0}</b></div><div><span class="hint">✅ Cuenta creada</span><b>${f.ok ?? 0}</b> <span class="hint">${pct(f.ok, f.views)}</span></div></div>
      <p class="hint" style="margin:0 0 12px">Si muchos entran y pocos empiezan, el problema es el anuncio o la primera pantalla; si empiezan y no terminan, es el formulario.</p>`; })()}
    <form class="actions" id="px-f" style="margin:0 0 14px;flex-wrap:wrap;align-items:flex-end"><label style="flex:1;min-width:220px">Píxel de Meta (número)<input id="px-id" inputmode="numeric" value="${d.meta_pixel_id ?? ''}" placeholder="Ej: 1234567890123456"></label><button class="btn small" type="submit">Guardar píxel</button>
      <span class="hint" style="flex-basis:100%">Lo encuentras en Meta → Administrador de eventos → tu conjunto de datos (píxel). Con él, Meta sabe quién se inscribe y busca más personas parecidas.</span></form>
    <svg viewBox="0 0 ${W} ${H + 18}" style="width:100%;height:auto;display:block" role="img" aria-label="Visitas diarias">${raw(bars + labels)}</svg>
    <div style="display:flex;flex-wrap:wrap;gap:10px;margin:10px 0 16px">${d.sources.map((s) => html`<span class="hint" style="display:inline-flex;align-items:center;gap:6px"><i style="width:12px;height:12px;border-radius:3px;background:${srcColor(s.key)};display:inline-block"></i>${s.key} · <b>${s.visits}</b></span>`)}</div>
    ${d.campaigns.length ? html`<h4 style="margin:8px 0">Campañas</h4><table class="tbl"><thead><tr><th>Campaña</th><th>Visitas</th></tr></thead><tbody>${d.campaigns.map((c) => html`<tr><td>${c.key}</td><td>${c.visits}</td></tr>`)}</tbody></table>` : ''}
    <h4 style="margin:14px 0 8px">📣 ¿De dónde llegan los que se registran?</h4>
    <p class="hint">Solo personas que crearon su prueba gratis (dieron sus datos y aceptaron los términos). Te muestra qué publicidad y qué público trae clientes de verdad.</p>
    ${d.signup_sources.length ? html`<table class="tbl"><thead><tr><th>Origen</th><th>Pruebas</th><th>Contrataron</th></tr></thead><tbody>${d.signup_sources.map((x) => html`<tr><td>${x.key}</td><td><b>${x.trials}</b></td><td>${x.converted}</td></tr>`)}</tbody></table>
      <table class="tbl" style="margin-top:10px"><thead><tr><th>Día</th><th>Empresa / persona</th><th>Plan</th><th>Origen</th><th>Estado</th></tr></thead><tbody>${d.signups.map((x) => html`<tr><td>${fmtDate(x.day)}</td><td>${x.name}</td><td>${x.plan ?? ''}</td><td>${x.source}${x.campaign ? ` · ${x.campaign}` : ''}</td><td>${x.status ?? ''}</td></tr>`)}</tbody></table>` : html`<p class="hint">Aún no hay registros en este período.</p>`}
    <h4 style="margin:14px 0 8px">Día a día</h4>
    <table class="tbl"><thead><tr><th>Día</th><th>Visitas</th><th>Instagram</th><th>Pruebas</th><th>📣 Publicidad</th><th>Solicitudes</th></tr></thead><tbody>${[...d.daily].reverse().filter((x) => x.visits || x.trials || x.leads).map((x) => html`<tr><td>${fmtDate(x.day)}</td><td><b>${x.visits}</b></td><td>${x.sources.instagram ?? 0}</td><td>${x.trials}</td><td>${x.ad_trials}</td><td>${x.leads}</td></tr>`)}</tbody></table>
    ${t.visits === 0 ? html`<p class="hint" style="margin-top:10px">Aún no hay visitas registradas. Empiezan a contarse desde que se publica el contador en prevenzo.cl.</p>` : ''}`);
  drawer.classList.add('wide');
  drawer.addEventListener('click', (e) => { const b = e.target.closest('[data-days]'); if (b) openVisits(Number(b.dataset.days)); });
  drawer.querySelector('#px-f')?.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => { try { await api.put('/api/platform/site-pixel', { pixel_id: drawer.querySelector('#px-id').value }); toast('Píxel guardado: la página de prueba ya lo usa.'); } catch (err) { showError(err); } });
  });
}

async function openLeads(onDone) {
  let d;
  try { d = await api.get('/api/platform/leads'); } catch (err) { showError(err); return; }
  const tone = { nueva: 'warn', contactada: 'info', 'demo creada': 'info', ganada: 'ok', perdida: 'mute' };
  const drawer = openDrawer(html`${closeButton}<h3>Solicitudes desde prevenzo.cl</h3>
    <p class="hint">Llegan del formulario "Solicita tu demo" de la página. Con <b>Crear empresa</b> abres la ficha ya completada (plan Demo) y le llega el correo de bienvenida.</p>
    ${d.leads.length ? html`<div class="list">${d.leads.map((l) => html`<div class="item" style="cursor:default;align-items:flex-start"><span><span class="t">${l.company || 'Sin empresa'} · ${l.name}</span> <span class="pill ${tone[l.status]}">${l.status}</span><br>
      <span class="m">${l.email}${l.phone ? ` · ${l.phone}` : ''} · ${fmtDateTime(l.created_at)}${l.plan ? ` · interés: ${l.plan}` : ''}</span>${l.message ? html`<br><span class="m">“${l.message}”</span>` : ''}</span>
      <span class="actions" style="flex-direction:column;align-items:flex-end"><select data-lead="${l.id}" aria-label="Estado">${d.statuses.map((s) => html`<option ${s === l.status ? 'selected' : ''}>${s}</option>`)}</select>
        ${l.org_id ? html`<span class="hint">empresa creada</span>` : html`<button class="btn small primary" type="button" data-mk="${l.id}">Crear empresa</button>`}
        <a class="btn small" href="mailto:${l.email}?subject=${encodeURIComponent('Tu demo de Prevenzo')}">Responder</a>
        <button class="btn small danger-ghost" type="button" data-dellead="${l.id}" data-label="${l.company || l.name} · ${l.email}">🗑️ Eliminar</button></span></div>`)}</div>`
      : html`<p class="hint">Aún no llegan solicitudes.</p>`}`);
  drawer.classList.add('wide');
  drawer.addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-lead]'); if (!sel) return;
    try { await api.patch(`/api/platform/leads/${sel.dataset.lead}`, { status: sel.value }); toast('Estado actualizado.'); onDone(); } catch (err) { showError(err); }
  });
  drawer.addEventListener('click', async (e) => {
    const dl = e.target.closest('[data-dellead]');
    if (dl) {
      const ok = await confirmDanger({ title: '¿Eliminar esta solicitud?', text: dl.dataset.label, note: 'Se borra de la lista (por ejemplo, si es spam o una prueba). No afecta a ninguna empresa.', confirmLabel: 'Eliminar' });
      if (!ok) return;
      try { await api.del(`/api/platform/leads/${dl.dataset.dellead}`); toast('Solicitud eliminada.'); onDone(); openLeads(onDone); } catch (err) { showError(err); }
      return;
    }
    const b = e.target.closest('[data-mk]'); if (!b) return;
    const l = d.leads.find((x) => x.id === b.dataset.mk);
    openNewOrg(onDone, { company: l.company ?? '', name: l.name, email: l.email, lead_id: l.id, notes: [l.phone && `Teléfono: ${l.phone}`, l.message && `Mensaje: ${l.message}`, `Solicitud web del ${fmtDate(l.created_at)}`].filter(Boolean).join('\n') });
  });
}

function editPromo(onDone) {
  const p = data.promo;
  const drawer = openDrawer(html`${closeButton}<h3>Promoción de lanzamiento</h3>
    <p class="hint">El descuento se muestra en los planes de prevenzo.cl (precio tachado, guirnaldas y botón de lanzamiento) y se propone al crear una empresa nueva. No cambia el precio de las empresas que ya existen.</p>
    <form class="form" id="pr-form">
      <label class="chk"><input type="checkbox" id="pr-on" ${p.active ? 'checked' : ''}> Promoción activa</label>
      <div class="row2"><label>Descuento en la mensualidad %<input id="pr-pct" type="number" min="1" max="90" value="${p.pct}"></label><label>Descuento en la implementación %<input id="pr-setup" type="number" min="0" max="100" value="${p.setup_pct ?? 0}"></label></div>
      <label>Válida hasta (opcional)<input id="pr-until" type="date" value="${p.until ?? ''}"></label>
      <label>Condiciones (una por línea; se muestran en la página)<textarea id="pr-cond" rows="6" maxlength="2000">${p.conditions ?? ''}</textarea></label>
      <label>Texto del botón y la etiqueta<input id="pr-label" maxlength="60" value="${p.label}"></label>
      <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#pr-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api.put('/api/platform/promo', { active: $('#pr-on', drawer).checked, pct: Number($('#pr-pct', drawer).value), setup_pct: Number($('#pr-setup', drawer).value || 0), conditions: $('#pr-cond', drawer).value, label: $('#pr-label', drawer).value, until: $('#pr-until', drawer).value || null });
      toast('Promoción guardada: la página se actualiza sola.');
      data = await api.get('/api/platform/overview'); onDone(); openPlans(onDone);
    } catch (err) { showError(err); }
  });
}

// ───────── Banners de la pantalla de ingreso ─────────
const LB_STYLES = { verde: 'Verde Prevenzo', naranjo: 'Naranjo', oscuro: 'Oscuro' };
const LB_STATE = { activo: ['ok', 'En el login'], programado: ['info', 'Programado'], terminado: ['mute', 'Terminado'], apagado: ['warn', 'Apagado'] };
const lbPreview = (b) => html`<div class="lb lb-preview" aria-label="Vista previa"><div class="lb-track">${slideTpl({ ...b, title: b.title || 'Título del banner' }, 0, 1)}</div></div>`;

async function openLoginBanners() {
  let d;
  try { d = await api.get('/api/platform/login-banners'); } catch (err) { showError(err); return; }
  const live = d.banners.filter((b) => b.state === 'activo');
  const drawer = openDrawer(html`${closeButton}<h3>🖼️ Banners del login</h3>
    <p class="hint">Diapositivas que se turnan cada 6 segundos en la pantalla de ingreso (a la izquierda en el computador, como franja arriba en el celular). Se muestran las activas y vigentes, en el orden indicado. Si no hay ninguna, se ve un mensaje fijo de Prevenzo.</p>
    <div class="actions" style="margin:10px 0 14px"><button class="btn primary" type="button" id="lb-new">Nuevo banner</button><button class="btn" type="button" id="lb-prev" ${live.length ? '' : 'disabled'}>Vista previa del carrusel (${live.length})</button></div>
    <div id="lb-carousel"></div>
    <div class="list">${d.banners.map((b) => html`<div class="item lb-row" style="cursor:default;align-items:center">
        <span class="lb-thumb lb-${b.style}">${b.image ? html`<img src="${b.image}" alt="">` : ''}</span>
        <span style="flex:1;min-width:0"><span class="t">${b.title}</span><br><span class="m">#${b.sort} · ${LB_STYLES[b.style] ?? b.style}${b.starts_on || b.ends_on ? ` · ${b.starts_on ? fmtDate(b.starts_on) : '…'} → ${b.ends_on ? fmtDate(b.ends_on) : '…'}` : ''}${b.cta_label ? ` · botón “${b.cta_label}”` : ''}</span><br><span class="pill ${LB_STATE[b.state]?.[0] ?? 'mute'}">${LB_STATE[b.state]?.[1] ?? b.state}</span></span>
        <span class="actions" style="flex:none"><button class="btn small" type="button" data-edit="${b.id}">Editar</button><button class="btn small danger" type="button" data-del="${b.id}" aria-label="Eliminar ${b.title}">🗑️</button></span>
      </div>`)}
      ${d.banners.length ? '' : html`<p class="empty hint">No hay banners. El login muestra el mensaje fijo de Prevenzo.</p>`}
    </div>`);
  $('#lb-new', drawer).addEventListener('click', () => editLoginBanner(null));
  $('#lb-prev', drawer).addEventListener('click', () => {
    const box = $('#lb-carousel', drawer);
    if (box.childElementCount) { mount(box, ''); return; }
    let i = 0;
    const paint = () => mount(box, html`${lbPreview(live[i])}<div class="actions" style="justify-content:center;margin:8px 0 14px"><button class="btn small" type="button" data-step="-1" aria-label="Anterior">←</button><span class="hint">${i + 1} de ${live.length}</span><button class="btn small" type="button" data-step="1" aria-label="Siguiente">→</button></div>`);
    box.onclick = (e) => { const s = e.target.closest('[data-step]'); if (s) { i = (i + Number(s.dataset.step) + live.length) % live.length; paint(); } };
    paint();
  });
  drawer.addEventListener('click', async (e) => {
    const ed = e.target.closest('[data-edit]');
    if (ed) { editLoginBanner(d.banners.find((b) => b.id === ed.dataset.edit)); return; }
    const del = e.target.closest('[data-del]');
    if (!del) return;
    const b = d.banners.find((x) => x.id === del.dataset.del);
    if (!(await confirmDanger({ title: '¿Eliminar este banner?', text: b.title, note: 'Deja de mostrarse en el login de inmediato. Si solo quieres pausarlo, edítalo y desmarca "Activo".', confirmLabel: 'Eliminar' }))) return;
    try { await api.del(`/api/platform/login-banners/${b.id}`); toast('Banner eliminado.'); openLoginBanners(); } catch (err) { showError(err); }
  });
}

// Imagen del banner: PNG, JPG o WebP de hasta 600 KB. Si pesa más, se achica a JPEG.
const LB_MAX = 600 * 1024;
async function bannerImage(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('La imagen debe ser PNG, JPG o WebP.');
  if (file.size <= LB_MAX) return readFileAsDataUrl(file);
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode().catch(() => { throw new Error('No se pudo leer la imagen.'); });
  URL.revokeObjectURL(img.src);
  for (const [side, q] of [[1600, 0.85], [1400, 0.78], [1200, 0.72], [1000, 0.65]]) {
    const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length * 0.75 <= LB_MAX) return url;
  }
  throw new Error('La imagen es demasiado pesada aun achicándola. Usa una más liviana.');
}

function editLoginBanner(b) {
  const cur = b ?? { title: '', text: '', cta_label: '', cta_url: '', style: 'verde', active: true, starts_on: null, ends_on: null, sort: null, image: null };
  let image; // undefined = sin cambio · null = quitar · data URL = nueva
  const drawer = openDrawer(html`${closeButton}<h3>${b ? 'Editar banner' : 'Nuevo banner'}</h3>
    <div id="lbf-prev" style="margin-top:8px"></div>
    <form class="form" id="lbf">
      <label>Título<input id="lbf-title" maxlength="90" required value="${cur.title}" placeholder="🎁 Recomienda Prevenzo y gana"></label>
      <label>Texto<textarea id="lbf-text" rows="3" maxlength="300">${cur.text}</textarea></label>
      <div class="row2"><label>Texto del botón (opcional)<input id="lbf-cl" maxlength="40" value="${cur.cta_label ?? ''}" placeholder="Probar gratis"></label>
        <label>Enlace del botón<input id="lbf-cu" maxlength="500" value="${cur.cta_url ?? ''}" placeholder="/suscribir.html?plan=asesor"></label></div>
      <p class="hint" style="margin:-6px 0 0">El enlace debe empezar con <b>/</b> (página de Prevenzo) o con <b>https://</b>.</p>
      <div class="row2"><label>Fondo<select id="lbf-style">${Object.entries(LB_STYLES).map(([k, v]) => html`<option value="${k}" ${cur.style === k ? 'selected' : ''}>${v}</option>`)}</select></label>
        <label>Orden<input id="lbf-sort" type="number" min="0" max="9999" value="${cur.sort ?? ''}" placeholder="al final"></label></div>
      <div class="row2"><label>Desde (opcional)<input id="lbf-from" type="date" value="${cur.starts_on ?? ''}"></label><label>Hasta (opcional)<input id="lbf-to" type="date" value="${cur.ends_on ?? ''}"></label></div>
      <label class="chk"><input type="checkbox" id="lbf-on" ${cur.active ? 'checked' : ''}> Activo (se muestra en el login)</label>
      <fieldset style="border:1px solid var(--line);border-radius:6px;padding:10px;margin:0"><legend class="hint">Imagen de fondo (opcional)</legend>
        <p class="hint" style="margin:0 0 6px">PNG, JPG o WebP, hasta 600 KB (si pesa más se achica). Se oscurece abajo para que el texto se lea.</p>
        <div id="lbf-img" class="actions" style="margin-bottom:6px">${cur.image ? html`<button class="btn small" type="button" id="lbf-rm">Quitar imagen</button>` : ''}</div>
        <input type="file" id="lbf-file" accept="image/png,image/jpeg,image/webp"></fieldset>
      <div class="actions"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="lbf-back">Volver a la lista</button></div>
    </form>`);
  const f = $('#lbf', drawer);
  const v = (id) => $(id, f).value;
  const values = () => ({ title: v('#lbf-title').trim(), text: v('#lbf-text').trim(), cta_label: v('#lbf-cl').trim() || null, cta_url: v('#lbf-cu').trim() || null, style: v('#lbf-style'), sort: v('#lbf-sort') === '' ? null : Number(v('#lbf-sort')), starts_on: v('#lbf-from') || null, ends_on: v('#lbf-to') || null, active: $('#lbf-on', f).checked });
  const paint = () => mount($('#lbf-prev', drawer), lbPreview({ ...values(), image: image === undefined ? cur.image : image }));
  f.addEventListener('input', paint);
  f.addEventListener('change', paint);
  paint();
  $('#lbf-back', f).addEventListener('click', () => openLoginBanners());
  const rmBtn = () => { mount($('#lbf-img', f), html`<button class="btn small" type="button" id="lbf-rm">Quitar imagen</button>`); };
  f.addEventListener('click', (e) => {
    if (!e.target.closest('#lbf-rm')) return;
    image = null; $('#lbf-file', f).value = '';
    mount($('#lbf-img', f), html`<span class="hint">Sin imagen${cur.image ? ' (se quita al guardar)' : ''}.</span>`); paint();
  });
  $('#lbf-file', f).addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { image = await bannerImage(file); rmBtn(); paint(); } catch (err) { e.target.value = ''; showError(err); }
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const body = { ...values(), ...(image !== undefined ? { image } : {}) };
    busy(e.submitter ?? $('button[type="submit"]', f), async () => {
      try {
        if (b) await api.put(`/api/platform/login-banners/${b.id}`, body);
        else await api.post('/api/platform/login-banners', body);
        toast(b ? 'Banner guardado.' : 'Banner creado.');
        openLoginBanners();
      } catch (err) { showError(err); }
    });
  });
}

// ───────────── Inteligencia artificial: clave de Anthropic, modelo y prueba de conexión ─────────────
function paintAiPill(st) {
  const pill = document.getElementById('p-ai-st');
  if (!pill) return;
  const put = (x) => { pill.className = `pill ${x.broken ? 'warn' : x.enabled ? 'ok' : 'mute'}`; pill.textContent = x.broken ? 'revisar' : x.enabled ? 'activa' : 'sin clave'; };
  if (st) { put(st); return; }
  api.get('/api/platform/ai').then(put).catch(() => { pill.textContent = '—'; });
}

async function openAi(result = null) {
  let d;
  try { d = await api.get('/api/platform/ai'); } catch (err) { showError(err); return; }
  paintAiPill(d);
  const models = d.models.some((m) => m.id === d.model) ? d.models : [...d.models, { id: d.model, label: `${d.model} · configurado en el servidor` }];
  const origin = d.source === 'panel' ? `guardada en este panel${d.updated_by ? ` por ${d.updated_by}` : ''}${d.updated_at ? ` el ${fmtDateTime(d.updated_at)}` : ''}`
    : d.source === 'env' ? 'tomada de la variable HSEQ_ANTHROPIC_API_KEY del servidor' : '';
  const drawer = openDrawer(html`${closeButton}<h3>🤖 Inteligencia artificial</h3>
    <p class="hint">Activa el asistente del SGI, la detección de formatos Word, las sugerencias de charlas, planes de riesgo y emergencia. Usa la API de Anthropic (Claude): se cobra por uso a tu cuenta de Anthropic, no a los clientes.</p>
    ${d.broken ? html`<div class="banner" role="alert" style="margin:10px 0"><span>⚠️ <b>La clave guardada no se pudo leer</b> (el servidor cambió o falta el archivo de seguridad en la carpeta de datos). Ingrésala de nuevo.</span></div>` : ''}
    <div class="banner ${d.enabled ? 'ok' : ''}" style="margin:10px 0 14px"><span>${d.enabled
      ? html`✅ <b>IA activa</b> · clave terminada en <b>…${d.last4}</b>, ${origin}.`
      : html`⚪ <b>IA sin configurar.</b> El asistente responde en modo orientador (sin IA) y «Detectar con IA» no está disponible.`}</span></div>
    <form class="form" id="ai-form" autocomplete="off">
      <label>Clave de la API de Anthropic
        <input type="password" id="ai-key" name="ai-key" autocomplete="new-password" spellcheck="false" placeholder="${d.source === 'panel' ? 'Déjala vacía para mantener la guardada' : 'sk-ant-…'}">
      </label>
      <p class="hint" style="margin:-4px 0 8px">Se crea en <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com → API Keys</a>. Se guarda cifrada y nunca vuelve a mostrarse completa. Pon un límite de gasto mensual en Settings → Limits.</p>
      <label>Modelo
        <select id="ai-model">${models.map((m) => html`<option value="${m.id}" ${m.id === d.model ? 'selected' : ''}>${m.label}</option>`)}</select>
      </label>
      <div class="actions" style="margin-top:12px;flex-wrap:wrap">
        <button class="btn primary" type="submit" id="ai-save">Guardar y probar</button>
        <button class="btn" type="button" id="ai-test">Probar conexión</button>
        ${d.source === 'panel' ? html`<button class="btn danger-ghost" type="button" id="ai-clear">Quitar la clave</button>` : ''}
      </div>
    </form>
    <div id="ai-result" style="margin-top:14px" aria-live="polite"></div>
    ${d.source === 'panel' && d.env_key ? html`<p class="hint" style="margin-top:12px">El servidor también tiene la variable HSEQ_ANTHROPIC_API_KEY: mientras haya una clave guardada aquí, se usa la de este panel.</p>` : ''}`);
  const box = $('#ai-result', drawer);
  const show = (r) => mount(box, r.ok
    ? html`<div class="banner ok" style="margin:0"><span>✅ <b>Conexión correcta.</b> Respondió el modelo <b>${r.model}</b> en ${r.ms} ms${r.reply ? html` («${r.reply}»)` : ''}. La IA quedó lista para todas las empresas.</span></div>`
    : html`<div class="banner" role="alert" style="margin:0"><span>❌ <b>No funcionó.</b> ${r.error}${r.status ? ` (código ${r.status})` : ''}<br>${r.hint ?? ''}</span></div>`);
  if (result) show(result);
  const key = () => $('#ai-key', drawer).value.trim();
  const model = () => $('#ai-model', drawer).value;

  // Guardar y probar: primero se prueba la clave nueva; solo se guarda si responde bien.
  $('#ai-form', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('#ai-save', drawer), async () => {
      try {
        mount(box, html`<p class="hint">Probando la conexión con Anthropic…</p>`);
        const k = key();
        if (!k && !d.enabled) { show({ ok: false, error: 'Pega la clave de Anthropic.', hint: 'Empieza con «sk-ant-».' }); return; }
        const r = await api.post('/api/platform/ai/test', k ? { key: k, model: model() } : { model: model() });
        if (!r.ok) { show(r); return; }
        await api.put('/api/platform/ai', k ? { key: k, model: model() } : { model: model() });
        toast('Inteligencia artificial configurada.');
        openAi(r);
      } catch (err) { mount(box, ''); showError(err); }
    });
  });
  // Probar: usa la clave escrita (sin guardarla) o, si el campo está vacío, la que ya está configurada.
  $('#ai-test', drawer).addEventListener('click', (e) => busy(e.currentTarget, async () => {
    try {
      mount(box, html`<p class="hint">Probando la conexión con Anthropic…</p>`);
      const k = key();
      show(await api.post('/api/platform/ai/test', k ? { key: k, model: model() } : { model: model() }));
    } catch (err) { mount(box, ''); showError(err); }
  }));
  $('#ai-clear', drawer)?.addEventListener('click', async () => {
    if (!(await confirmDanger({ title: '¿Quitar la clave de IA?', text: `Clave terminada en …${d.last4}`, note: d.env_key ? 'Se seguirá usando la clave de la variable HSEQ_ANTHROPIC_API_KEY del servidor.' : 'El asistente vuelve al modo orientador y «Detectar con IA» deja de estar disponible para todas las empresas.', confirmLabel: 'Quitar' }))) return;
    try { await api.put('/api/platform/ai', { clear_key: true }); toast('Clave de IA quitada.'); openAi(); } catch (err) { showError(err); }
  });
}
