// Panel del asesor: clientes con semáforo, agenda con recordatorios, bitácora de visitas firmada,
// informe mensual por cliente, biblioteca de charlas por rubro y cotizaciones.
import { renderOnboarding } from '../onboarding.js';
import { renderLauncher } from '../launcher.js';
import { $, html, mount, fmtDate, todayISO, readFileAsDataUrl } from '../util.js';
import { imageToJpeg } from '../img.js';
import { api } from '../api.js';
import { can, state } from '../state.js';
import { busy, closeButton, closeDrawer, gpsLink, openDrawer, showError, startGps, toast } from '../ui.js';
import { ask, askText } from '../delete.js';
import { pageHead } from './shared.js';
import { createSigPad } from '../sigpad.js';
import { openNew as newCharla } from './charlas.js';
import { loadRefs } from '../refs.js';

const TABS = [['clientes', 'Mis clientes'], ['agenda', 'Agenda'], ['visitas', 'Visitas'], ['charlas', 'Charlas por rubro'], ['cotizaciones', 'Cotizaciones']];
const LIGHT = { ok: ['ok', 'En orden'], warn: ['warn', 'Atención'], crit: ['crit', 'Prioridad'] };
let tab = 'clientes';
let base = null;
const clp = (n) => `$${Math.round(n ?? 0).toLocaleString('es-CL')}`;
const prevMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };

export async function render(el) {
  base = await api.get('/api/advisor/clients');
  const crit = base.clients.filter((c) => c.metrics.light === 'crit').length;
  mount(el, html`
    ${pageHead('Mis clientes', `${base.clients.length} cliente(s)${base.plan.max_sites ? ` de ${base.plan.max_sites} en tu plan` : ''} · ${base.month_label}${crit ? ` · ${crit} con prioridad` : ''}`, html`
      <button class="btn" type="button" data-act="agendar">📅 Agendar visita</button>
      <button class="btn primary" type="button" data-act="visita">✍️ Registrar visita</button>`)}
    <div id="onb"></div>
    <div id="launch"></div>
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`)}</div>
    <div id="as-body"></div>
    <details class="fb-box"><summary>💡 ¿Qué te ayudaría a trabajar mejor? Envíanos una sugerencia</summary>
      <form id="fb"><textarea id="fb-msg" rows="3" maxlength="2000" placeholder="Ej.: me gustaría poder… / me cuesta… / sería útil un formato de…" required></textarea><button class="btn small primary" type="submit">Enviar</button></form></details>`);
  renderOnboarding(el.querySelector('#onb'));
  renderLauncher(el.querySelector('#launch'));
  $('#fb', el).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => { try { await api.post('/api/feedback', { message: $('#fb-msg', el).value, page: `asesor/${tab}` }); $('#fb-msg', el).value = ''; e.target.closest('details').open = false; toast('¡Gracias! Tu sugerencia llegó al equipo de Prevenzo.'); } catch (err) { showError(err); } });
  });
  el.onclick = (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; render(el).catch(showError); return; }
    const a = e.target.closest('[data-act]');
    if (a?.dataset.act === 'visita') openVisit(null, () => render(el));
    if (a?.dataset.act === 'agendar') openAgenda(null, () => render(el));
  };
  await PANELS[tab]($('#as-body', el), () => render(el).catch(showError));
}

const siteOptions = (sel) => base.clients.map((c) => html`<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${c.client_name || c.name}${c.client_name && c.client_name !== c.name ? ` · ${c.name}` : ''}</option>`);

const PANELS = {
  async clientes(body, reload) {
    if (!base.clients.length) {
      mount(body, html`<section class="panel"><h2>Agrega tu primer cliente</h2><p>Cada cliente es una <b>obra</b> en Prevenzo: sus trabajadores, charlas, inspecciones y hallazgos quedan separados y tienen su propio informe mensual. Créalo en <a href="#/config">Configuración → Obras</a> o acepta una cotización desde la pestaña Cotizaciones.</p></section>`);
      return;
    }
    mount(body, html`<div class="as-grid">${base.clients.map((c) => { const m = c.metrics; const l = LIGHT[m.light]; return html`
      <article class="panel as-card ${l[0]}">
        <header><div><b>${c.client_name || c.name}</b>${c.client_name && c.client_name !== c.name ? html`<span class="hint">${c.name}</span>` : ''}</div><span class="pill ${l[0]}">${l[1]}</span></header>
        ${m.issues.length || m.behind.length ? html`<p class="as-why">${[...m.issues, ...m.behind].join(' · ')}</p>` : html`<p class="as-why ok">Todo al día este mes ✓</p>`}
        <div class="as-kpis">
          <div><b>${m.charlas}${m.charla_target ? html`<small>/${m.charla_target}</small>` : ''}</b><span>charlas</span></div>
          <div><b>${m.inspections}${m.insp_target ? html`<small>/${m.insp_target}</small>` : ''}</b><span>inspecciones</span></div>
          <div><b>${m.findings_open}</b><span>hallazgos abiertos${m.findings_overdue ? ` · ${m.findings_overdue} venc.` : ''}</span></div>
          <div><b>${m.visits}</b><span>visitas · ${m.hours} h</span></div>
          <div><b>${m.workers}</b><span>trabajadores</span></div>
          <div><b>${m.docs_expired}</b><span>docs vencidos${m.docs_soon ? ` · ${m.docs_soon} por vencer` : ''}</span></div>
        </div>
        <p class="hint">Última visita: ${m.last_visit ? fmtDate(m.last_visit) : 'sin registro'} · ${c.contact_email ? html`Informe automático ${c.report_auto ? html`<b>activo</b>` : 'apagado'} → ${c.contact_email}` : 'Sin correo del contacto'}</p>
        <div class="btns">
          <button class="btn small primary" type="button" data-visit="${c.id}">Registrar visita</button>
          <a class="btn small" href="/api/advisor/report?site=${c.id}&month=${base.month}" target="_blank" rel="noopener">Informe del mes</a>
          <a class="btn small" href="/api/advisor/report?site=${c.id}&month=${prevMonth()}" target="_blank" rel="noopener">Mes anterior</a>
          <button class="btn small" type="button" data-send="${c.id}">Enviar informe</button>
          <button class="btn small" type="button" data-client="${c.id}">Contacto y logo</button>
        </div>
      </article>`; })}</div>
      <p class="hint">Semáforo: rojo con hallazgos o documentos vencidos, hallazgos críticos abiertos o accidentes con tiempo perdido; amarillo si va bajo la meta mensual de charlas o inspecciones (Configuración → Plazos y metas, por cliente), con documentos por vencer o más de 30 días sin visita.</p>`);
    body.onclick = async (e) => {
      const t = e.target;
      if (t.dataset.visit) openVisit(t.dataset.visit, reload);
      if (t.dataset.client) openClient(t.dataset.client, reload);
      if (t.dataset.send) {
        const month = await askText('¿Qué mes envías? (AAAA-MM)', prevMonth(), { title: 'Enviar informe', confirmLabel: 'Enviar' });
        if (!month) return;
        busy(t, async () => { try { const r = await api.post('/api/advisor/report/send', { site_id: t.dataset.send, month }); toast(`Informe enviado a ${r.to}.`); } catch (err) { showError(err); } });
      }
    };
  },

  async agenda(body, reload) {
    const { agenda } = await api.get('/api/advisor/agenda');
    const today = todayISO();
    const pend = agenda.filter((a) => a.status === 'pendiente');
    mount(body, html`<section class="panel"><h2>Próximas visitas <b>${pend.length}</b></h2>
      <div class="list">${pend.map((a) => html`<div class="item" style="cursor:default"><span><span class="t">${fmtDate(a.date)}${a.time ? ` · ${a.time}` : ''} — ${a.client_name || a.site_name}</span><br><span class="m">${a.purpose}${a.notify_client ? ' · se avisa al cliente' : ''}${a.date < today ? ' · ⚠️ atrasada' : ''}</span></span>
        <span class="actions"><button class="btn small primary" type="button" data-done="${a.id}" data-site="${a.site_id}" data-purpose="${a.purpose}">Realizada</button><button class="btn small" type="button" data-move="${a.id}">Cambiar fecha</button><button class="btn small" type="button" data-cancel="${a.id}">Cancelar</button></span></div>`)}
      ${pend.length ? '' : html`<p class="empty">Sin visitas agendadas. Usa "Agendar visita".</p>`}</div>
      <p class="hint">Recibes un recordatorio por correo el día anterior. Si marcas "avisar al cliente", a su contacto le llega la confirmación de la visita.</p></section>`);
    body.onclick = async (e) => {
      const t = e.target;
      if (t.dataset.done) openVisit(t.dataset.site, reload, { agendaId: t.dataset.done, activities: t.dataset.purpose });
      if (t.dataset.move) {
        const date = await askText('Nueva fecha (AAAA-MM-DD):', today, { title: 'Cambiar fecha', confirmLabel: 'Guardar' });
        if (date) busy(t, async () => { try { await api.patch(`/api/advisor/agenda/${t.dataset.move}`, { date }); toast('Visita reprogramada.'); reload(); } catch (err) { showError(err); } });
      }
      if (t.dataset.cancel && await ask('La visita quedará cancelada.', { title: '¿Cancelar esta visita?', confirmLabel: 'Cancelar visita', danger: true })) busy(t, async () => { try { await api.patch(`/api/advisor/agenda/${t.dataset.cancel}`, { status: 'cancelada' }); reload(); } catch (err) { showError(err); } });
    };
  },

  async visitas(body, reload) {
    const { visits } = await api.get('/api/advisor/visits');
    mount(body, html`<section class="panel"><h2>Bitácora de visitas <b>${visits.length}</b></h2><div class="tw"><table><thead><tr><th>Fecha</th><th>Cliente</th><th class="num">Horas</th><th>Actividades</th><th>Recibió</th><th></th></tr></thead><tbody>
      ${visits.map((v) => html`<tr><td class="mono">${fmtDate(v.visit_date)}</td><td>${v.client_name || v.site_name}</td><td class="num">${v.hours ?? '—'}</td><td>${v.activities}<br>${gpsLink(v)}</td><td>${v.contact_name ?? '—'}${v.signed ? ' ✍️' : ''}</td>
        <td class="actions"><a class="btn small" href="/api/advisor/visits/${v.id}/acta" target="_blank" rel="noopener">Acta</a>${can('config.write') ? html`<button class="btn small" type="button" data-del="${v.id}">Borrar</button>` : ''}</td></tr>`)}
      ${visits.length ? '' : html`<tr><td colspan="6" class="empty">Aún no registras visitas.</td></tr>`}</tbody></table></div>
      <p class="hint">Las horas de cada mes se suman en el informe del cliente: te sirven de respaldo para tu boleta o factura.</p></section>`);
    body.onclick = async (e) => {
      const t = e.target;
      if (t.dataset.del && await ask('Se borrará de la bitácora.', { title: '¿Borrar esta visita?', confirmLabel: 'Borrar', danger: true })) busy(t, async () => { try { await api.del(`/api/advisor/visits/${t.dataset.del}`); reload(); } catch (err) { showError(err); } });
    };
  },

  async charlas(body) {
    const { rubros, talks } = await api.get('/api/advisor/talks');
    let rubro = 'general';
    const draw = () => mount(body, html`<section class="panel"><h2>Biblioteca de charlas de 5 minutos</h2>
      <div class="chips">${Object.entries(rubros).map(([k, l]) => html`<button type="button" class="chip ${rubro === k ? 'on' : ''}" data-rubro="${k}">${l}</button>`)}</div>
      <div class="as-talks">${talks.filter((t) => t.rubro === rubro || (rubro !== 'general' && false)).map((t) => html`<article class="as-talk"><h3>${t.topic}</h3><p class="hint">${t.objective}</p><ul>${t.points.map((p) => html`<li>${p}</li>`)}</ul>
        <p class="hint"><b>Preguntas:</b> ${t.questions.join(' · ')}</p><button class="btn small primary" type="button" data-use="${t.id}">Dictar y registrar firmas</button></article>`)}</div>
      <p class="hint">Contenido de referencia: adáptalo a cada faena. Al dictarla queda registrada con firmas en el cliente que elijas y suma al informe mensual.</p></section>`);
    draw();
    body.onclick = async (e) => {
      const r = e.target.dataset.rubro; if (r) { rubro = r; draw(); return; }
      const u = e.target.dataset.use;
      if (u !== undefined) { const t = talks[Number(u)]; await loadRefs(); newCharla(() => toast('Charla registrada.'), { topic: t.topic, notes: t.notes }); }
    };
  },

  async cotizaciones(body, reload) {
    const { quotes } = await api.get('/api/advisor/quotes');
    const P = { borrador: 'mute', enviada: 'info', aceptada: 'ok', rechazada: 'crit' };
    mount(body, html`<section class="panel"><h2>Cotizaciones <b>${quotes.length}</b> <button class="btn small primary" type="button" id="q-new" style="float:right">Nueva cotización</button></h2>
      <div class="tw"><table><thead><tr><th>N°</th><th>Cliente</th><th class="num">Neto</th><th>Estado</th><th></th></tr></thead><tbody>
      ${quotes.map((q) => html`<tr><td class="mono">${q.number}<div class="hint">${fmtDate(q.created_at)}</div></td><td>${q.client_name}<div class="hint">${q.contact_email ?? ''}</div></td><td class="num">${q.currency === 'UF' ? `${q.net} UF` : clp(q.net)}</td><td><span class="pill ${P[q.status]}">${q.status_label}</span></td>
        <td class="actions"><a class="btn small" href="/api/advisor/quotes/${q.id}/view" target="_blank" rel="noopener">Ver / PDF</a>${q.contact_email ? html`<button class="btn small" type="button" data-qsend="${q.id}">Enviar</button>` : ''}
        ${q.status !== 'aceptada' ? html`<button class="btn small" type="button" data-qok="${q.id}">Aceptada</button><button class="btn small" type="button" data-qno="${q.id}">Rechazada</button>` : q.site_id ? html`<span class="hint">cliente creado</span>` : ''}</td></tr>`)}
      ${quotes.length ? '' : html`<tr><td colspan="5" class="empty">Arma tu primera cotización: visitas mensuales, asesoría DS 44, comité paritario, capacitaciones…</td></tr>`}</tbody></table></div></section>`);
    $('#q-new', body).addEventListener('click', () => openQuote(reload));
    body.onclick = async (e) => {
      const t = e.target;
      if (t.dataset.qsend) busy(t, async () => { try { await api.post(`/api/advisor/quotes/${t.dataset.qsend}/send`, {}); toast('Cotización enviada.'); reload(); } catch (err) { showError(err); } });
      if (t.dataset.qok) {
        const create = await ask('¿Creo este cliente en "Mis clientes" para empezar a trabajar?', { title: '¡Bien!', confirmLabel: 'Crear cliente' });
        busy(t, async () => { try { await api.patch(`/api/advisor/quotes/${t.dataset.qok}`, { status: 'aceptada', create_client: create }); toast(create ? 'Cliente creado.' : 'Marcada como aceptada.'); await loadRefs(); reload(); } catch (err) { showError(err); } });
      }
      if (t.dataset.qno) busy(t, async () => { try { await api.patch(`/api/advisor/quotes/${t.dataset.qno}`, { status: 'rechazada' }); reload(); } catch (err) { showError(err); } });
    };
  },
};

function openVisit(siteId, onDone, { agendaId = null, activities = '' } = {}) {
  if (!base.clients.length) { toast('Primero agrega un cliente (obra).'); return; }
  const drawer = openDrawer(html`${closeButton}<h3>Registrar visita</h3>
    <form class="form" id="vf">
      <label>Cliente<select id="v-site">${siteOptions(siteId)}</select></label>
      <div class="row2"><label>Fecha<input id="v-date" type="date" value="${todayISO()}" required></label><label>Horas en terreno<input id="v-hours" type="number" step="0.5" min="0.5" max="24" placeholder="Ej. 3"></label></div>
      <label>Actividades realizadas<textarea id="v-act" rows="4" required placeholder="Ej.: Charla de trabajo en altura (12 personas), inspección de andamios, revisión de documentación DS 44.">${activities}</textarea></label>
      <label>Observaciones y compromisos (opcional)<textarea id="v-obs" rows="3" placeholder="Ej.: Reponer extintor bodega antes del 30/10."></textarea></label>
      <label>Recibe por el cliente<input id="v-contact" placeholder="Nombre de quien recibe"></label>
      <div><span class="hint">Firma de quien recibe (opcional)</span><canvas class="sign-pad" id="v-pad" style="height:130px"></canvas><button class="btn small" type="button" id="v-clr">Borrar firma</button></div>
      <div data-gps-slot></div>
      <p class="form-error" id="v-e"></p><button class="btn primary" type="submit">Guardar visita</button></form>`);
  const site = base.clients.find((c) => c.id === (siteId ?? base.clients[0].id));
  if (site?.contact_name) $('#v-contact', drawer).value = site.contact_name;
  const pad = createSigPad($('#v-pad', drawer));
  $('#v-clr', drawer).addEventListener('click', () => pad.clear());
  // GPS de la visita: solo si se registra el mismo día (registrada después, desde la oficina, no correspondería).
  const gps = startGps(drawer);
  mount($('[data-gps-slot]', drawer), gps.line());
  $('#v-date', drawer).addEventListener('change', (e) => { gps.off = e.target.value !== todayISO(); gps.paint(); });
  $('#vf', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button[type=submit]', drawer), async () => {
      try {
        const r = await api.post('/api/advisor/visits', { site_id: $('#v-site', drawer).value, visit_date: $('#v-date', drawer).value, hours: $('#v-hours', drawer).value, activities: $('#v-act', drawer).value, observations: $('#v-obs', drawer).value, contact_name: $('#v-contact', drawer).value, contact_signature: pad.isEmpty() ? null : pad.toDataURL(), ...gps.fields() });
        if (agendaId) await api.patch(`/api/advisor/agenda/${agendaId}`, { status: 'realizada', visit_id: r.id });
        closeDrawer();
        toast('Visita registrada.');
        if (await ask('Puedes imprimirla o compartirla.', { title: '¿Abrir el acta de visita?', confirmLabel: 'Abrir' })) window.open(`/api/advisor/visits/${r.id}/acta`, '_blank', 'noopener');
        onDone();
      } catch (err) { $('#v-e', drawer).textContent = err.message; }
    });
  });
}

function openAgenda(siteId, onDone) {
  if (!base.clients.length) { toast('Primero agrega un cliente (obra).'); return; }
  const drawer = openDrawer(html`${closeButton}<h3>Agendar visita</h3>
    <form class="form" id="af"><label>Cliente<select id="a-site">${siteOptions(siteId)}</select></label>
      <div class="row2"><label>Fecha<input id="a-date" type="date" required value="${todayISO()}"></label><label>Hora (opcional)<input id="a-time" type="time"></label></div>
      <label>Objetivo<input id="a-purpose" required placeholder="Ej.: Visita mensual: charla, inspección de andamios y reunión de comité"></label>
      <label class="check"><input type="checkbox" id="a-notify"> Avisar al contacto del cliente el día anterior</label>
      <p class="form-error" id="a-e"></p><button class="btn primary" type="submit">Agendar</button></form>`);
  $('#af', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try { await api.post('/api/advisor/agenda', { site_id: $('#a-site', drawer).value, date: $('#a-date', drawer).value, time: $('#a-time', drawer).value, purpose: $('#a-purpose', drawer).value, notify_client: $('#a-notify', drawer).checked }); toast('Visita agendada: te recordaremos el día anterior.'); closeDrawer(); onDone(); } catch (err) { $('#a-e', drawer).textContent = err.message; }
    });
  });
}

function openClient(id, onDone) {
  const c = base.clients.find((x) => x.id === id);
  const drawer = openDrawer(html`${closeButton}<h3>${c.client_name || c.name}</h3>
    <form class="form" id="cf"><label>Nombre del cliente (empresa)<input id="c-cl" value="${c.client_name ?? ''}"></label>
      <div class="row2"><label>Contacto<input id="c-cn" value="${c.contact_name ?? ''}"></label><label>Correo del contacto<input id="c-ce" type="email" value="${c.contact_email ?? ''}"></label></div>
      <label class="check"><input type="checkbox" id="c-auto" ${c.report_auto ? 'checked' : ''}> Enviar automáticamente el informe del mes anterior cada día 1</label>
      <label>Logo del cliente (PNG o JPG, máx. 500 KB) ${c.has_logo ? html`<span class="pill ok">cargado</span>` : ''}<input id="c-logo" type="file" accept="image/png,image/jpeg"><span class="hint">Sale junto a tu logo en sus informes, actas, charlas y registros impresos. Tu propio logo se carga en Configuración → Mi cuenta.</span></label>
      ${c.has_logo ? html`<button class="btn small" type="button" id="c-logo-x">Quitar logo del cliente</button>` : ''}
      <p class="form-error" id="c-e"></p><button class="btn primary" type="submit">Guardar</button></form>`);
  $('#c-logo-x', drawer)?.addEventListener('click', (e) => busy(e.target, async () => { try { await api.put(`/api/sites/${id}/logo`, { data_url: null }); toast('Logo quitado.'); closeDrawer(); onDone(); } catch (err) { showError(err); } }));
  $('#cf', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    busy($('button', e.target), async () => {
      try {
        await api.put(`/api/advisor/clients/${id}`, { client_name: $('#c-cl', drawer).value, contact_name: $('#c-cn', drawer).value, contact_email: $('#c-ce', drawer).value, report_auto: $('#c-auto', drawer).checked });
        const file = $('#c-logo', drawer).files[0];
        if (file) await api.put(`/api/sites/${id}/logo`, { data_url: file.type === 'image/png' ? await readFileAsDataUrl(file) : await imageToJpeg(file) });
        toast('Cliente actualizado.'); closeDrawer(); onDone();
      } catch (err) { $('#c-e', drawer).textContent = err.message; }
    });
  });
}

const QUOTE_ITEMS = [
  ['Asesoría mensual en prevención de riesgos (visitas en terreno)', 'mes', 350000],
  ['Charla o capacitación (hasta 20 personas)', 'sesión', 80000],
  ['Elaboración de Reglamento Interno de Orden, Higiene y Seguridad', 'documento', 250000],
  ['Matriz IPER y procedimientos de trabajo seguro', 'documento', 300000],
  ['Conformación y asesoría del Comité Paritario (DS 44)', 'mes', 120000],
  ['Implementación del protocolo Ley Karin', 'servicio', 200000],
];
function openQuote(onDone) {
  const row = (d = '', u = '', q = 1, p = '') => html`<tr><td><input data-q="desc" value="${d}" placeholder="Servicio" aria-label="Servicio"></td><td><input data-q="qty" type="number" min="0.5" step="0.5" value="${q}" style="width:70px" aria-label="Cantidad"></td><td><input data-q="unit" value="${u}" style="width:90px" aria-label="Unidad"></td><td><input data-q="price" type="number" min="0" value="${p}" style="width:110px" aria-label="Precio"></td></tr>`;
  const drawer = openDrawer(html`${closeButton}<h3>Nueva cotización</h3>
    <form class="form" id="qf"><div class="row2"><label>Cliente<input id="q-cl" required></label><label>RUT (opcional)<input id="q-rut"></label></div>
      <div class="row2"><label>Contacto<input id="q-cn"></label><label>Correo<input id="q-ce" type="email"></label></div>
      <label>Agregar servicio frecuente<select id="q-pick"><option value="">— elige para agregar —</option>${QUOTE_ITEMS.map((it, i) => html`<option value="${i}">${it[0]}</option>`)}</select></label>
      <div class="tw"><table id="q-items"><thead><tr><th>Servicio</th><th>Cant.</th><th>Unidad</th><th>Precio $</th></tr></thead><tbody>${row()}</tbody></table></div>
      <button class="btn small" type="button" id="q-add">+ Línea</button>
      <div class="row2"><label>Moneda<select id="q-cur"><option>CLP</option><option>UF</option></select></label><label>Válida por (días)<input id="q-days" type="number" value="15" min="1" max="120"></label></div>
      <label>Condiciones<textarea id="q-notes" rows="3">Valores netos, más IVA si corresponde. Forma de pago: mensual, a 30 días. Incluye informe mensual de gestión y acceso a la plataforma Prevenzo para seguimiento de hallazgos.</textarea></label>
      <p class="hint" id="q-sum"></p><p class="form-error" id="q-e"></p><button class="btn primary" type="submit">Crear cotización</button></form>`);
  const tbody = $('#q-items tbody', drawer);
  const sum = () => { const t = [...tbody.rows].reduce((s, r) => s + Number(r.querySelector('[data-q=qty]').value || 0) * Number(r.querySelector('[data-q=price]').value || 0), 0); $('#q-sum', drawer).textContent = `Neto: ${clp(t)}`; };
  const add = (...a) => { tbody.insertAdjacentHTML('beforeend', row(...a).s ?? String(row(...a))); sum(); };
  $('#q-add', drawer).addEventListener('click', () => add());
  $('#q-pick', drawer).addEventListener('change', (e) => {
    const it = QUOTE_ITEMS[Number(e.target.value)]; if (!it) return;
    const first = tbody.rows[0];
    if (tbody.rows.length === 1 && !first.querySelector('[data-q=desc]').value) first.remove();
    add(it[0], it[1], 1, it[2]); e.target.value = '';
  });
  drawer.addEventListener('input', sum);
  $('#qf', drawer).addEventListener('submit', (e) => {
    e.preventDefault();
    const items = [...tbody.rows].map((r) => Object.fromEntries([...r.querySelectorAll('[data-q]')].map((i) => [i.dataset.q, i.value]))).filter((i) => i.desc.trim());
    busy($('button[type=submit]', drawer), async () => {
      try { await api.post('/api/advisor/quotes', { client_name: $('#q-cl', drawer).value, client_rut: $('#q-rut', drawer).value, contact_name: $('#q-cn', drawer).value, contact_email: $('#q-ce', drawer).value, items, currency: $('#q-cur', drawer).value, valid_days: $('#q-days', drawer).value, notes: $('#q-notes', drawer).value }); toast('Cotización creada.'); closeDrawer(); onDone(); } catch (err) { $('#q-e', drawer).textContent = err.message; }
    });
  });
  void state;
}
