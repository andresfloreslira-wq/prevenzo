// Perfil del técnico: todo lo de un trabajador en un solo lugar (documentos en línea, EPP firmado,
// charlas y AST, permisos, accidentes, ausencias y alertas), con su ficha y formato de EPP en PDF.
import { $, html, mount, fmtDate, fmtShort } from '../util.js';
import { api } from '../api.js';
import { busy, gpsLink, showError, toast } from '../ui.js';
import { can } from '../state.js';
import { companyEppForm, eppDocButtons } from '../epp-docs.js';
import { openEppDelivery } from '../epp-delivery.js';
import { bindEmergency, emergencyFields, openDocUpload, readEmergency } from '../worker-forms.js';

const TABS = [['salud_em', '🩺 Emergencia'], ['tallas', '👕 Tallas'], ['docs', '📄 Documentos'], ['epp', '🦺 EPP'], ['charlas', '🗣️ Charlas y AST'], ['permisos', '📝 Permisos'], ['salud', '🚑 Accidentes y ausencias'], ['alertas', '🚨 Alertas']];
let tab = 'salud_em';
const pill = (cls, text) => html`<span class="pill ${cls}">${text}</span>`;
const DOC_PILL = { vigente: 'ok', vencido: 'crit', reemplazado: 'mute' };

export async function render(el) {
  const qs = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const id = qs.get('id');
  if (qs.get('tab') && TABS.some(([k]) => k === qs.get('tab'))) tab = qs.get('tab');
  if (!id) { mount(el, html`<p class="empty">Elige un trabajador desde <a href="#/personas">Personas</a>.</p>`); return; }
  let p;
  try { p = await api.get(`/api/workers/${encodeURIComponent(id)}/profile`); } catch (err) { showError(err); mount(el, html`<p class="empty">No se pudo abrir el perfil. <a href="#/personas">Volver a Personas</a></p>`); return; }
  const form = await companyEppForm();
  const w = p.worker; const t = p.today ?? {}; const n = p.totals;
  const card = (title, ok, text) => html`<div class="pf-card ${ok === true ? 'ok' : ok === false ? 'bad' : ''}"><span class="hint">${title}</span><b>${text}</b></div>`;
  const h = p.health;
  const count = { tallas: Object.keys(w.sizes ?? {}).length ? '✓' : '!', salud_em: h.complete ? '✓' : '!', docs: n.documents, epp: n.epp, charlas: n.charlas + n.ast, permisos: n.permits, salud: n.accidents + p.absences.length, alertas: n.alerts };

  mount(el, html`
    <style>
      .pf-head{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
      .pf-av{width:64px;height:64px;border-radius:50%;background:var(--accent);color:#fff;display:grid;place-items:center;font-size:26px;font-weight:700;flex:none}
      .pf-head h1{margin:0;font-size:24px}.pf-head .hint{display:block}
      .pf-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:12px 0}
      .pf-card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--card)}
      .pf-card b{display:block;font-size:15px;margin-top:2px}.pf-card.ok{border-color:#2fbf8f}.pf-card.bad{border-color:var(--crit)}
      .pf-btns{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 12px}
    </style>
    <p><a href="#/personas">← Personas</a></p>
    <div class="pf-head">
      <div class="pf-av" aria-hidden="true">${(w.full_name || '?').trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</div>
      <div><h1>${w.full_name}</h1><span class="hint mono">${w.rut_fmt ?? ''} · ${w.job_title ?? 'Sin cargo'}${w.site_name ? ` · ${w.site_name}` : ''}</span>
        ${w.active ? pill('ok', 'Activo') : pill('mute', 'Inactivo')}</div>
    </div>
    <div class="pf-btns">
      ${can('epp.deliver') ? html`<button class="btn small primary" type="button" id="pf-give-top">🦺 + Entregar EPP</button>` : ''}
      <a class="btn small" href="/api/reports/ficha/${w.id}" target="_blank" rel="noopener">🖨️ Ficha completa (PDF)</a>
      ${eppDocButtons(w.id, form)}
    </div>
    <div class="pf-cards">
      ${card('Documentos', t.docs_ok, t.docs_ok ? 'Al día ✅' : `Faltan ${t.docs_missing?.length ?? 0}`)}
      ${card('Charla de hoy', t.charla_today, t.charla_today ? 'Hecha ✅' : 'Pendiente')}
      ${card('AST de hoy', t.ast_today ? t.ast_today.ok : null, t.ast_today ? t.ast_today.status : 'Sin AST')}
      ${card('Permiso de trabajo', t.permit_active ? t.permit_active.status === 'vigente' : null, t.permit_active ? `${t.permit_active.code} · ${t.permit_active.status}` : 'Sin permiso')}
      ${card('EPP entregado', n.epp_unsigned ? false : n.epp ? true : null, n.epp ? `${n.epp} entregas${n.epp_unsigned ? ` · ${n.epp_unsigned} sin firma` : ' · todas firmadas'}` : 'Sin entregas')}
    </div>
    ${h.allergies ? html`<div class="banner" role="alert"><span>⚠️ <b>Alergias:</b> ${h.allergies}${h.blood_type ? ` · 🩸 Sangre ${h.blood_type}` : ''}</span></div>` : ''}
    ${t.docs_missing?.length ? html`<div class="banner" role="alert"><span>⚠️ Documentos faltantes o vencidos: ${t.docs_missing.join(', ')}.</span></div>` : ''}
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${l} <span class="hint">${count[k]}</span></button>`)}</div>
    <section class="panel" id="pf-body"></section>`);

  $('#pf-give-top', el)?.addEventListener('click', () => openEppDelivery({ worker: w, onDone: () => { tab = 'epp'; render(el); } }));
  const body = $('#pf-body', el);
  const paint = () => {
    for (const b of el.querySelectorAll('[role=tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    if (tab === 'salud_em') {
      const write = can('people.write');
      const c = [0, 1, 2].map((i) => h.contacts[i] ?? { name: '', phone: '', relation: '' });
      mount(body, html`<p class="hint" style="margin-top:0">🔒 Datos sensibles de salud: solo los ve quien puede ver Personas. Se incluyen en los avisos del botón de emergencia de este trabajador para que prevención actúe rápido.</p>
        <div class="pf-cards">
          <div class="pf-card"><span class="hint">Grupo sanguíneo</span><b>${h.blood_type ?? '—'}</b></div>
          <div class="pf-card ${h.allergies ? 'bad' : ''}"><span class="hint">Alergias</span><b>${h.allergies ?? 'Sin alergias informadas'}</b></div>
          <div class="pf-card"><span class="hint">Previsión de salud</span><b>${h.health_system_label ? `${h.health_system_label}${h.isapre ? ` · ${h.isapre}` : ''}` : '—'}</b></div>
          <div class="pf-card"><span class="hint">Contacto principal</span><b>${h.contacts[0] ? html`${h.contacts[0].name} · <a href="tel:${h.contacts[0].phone.replace(/[^+\d]/g, '')}">${h.contacts[0].phone}</a>` : '—'}</b></div>
        </div>
        <div class="banner" role="note" style="display:block"><b>¿A dónde se deriva?</b><br>🏭 ${h.derivation.work}<br>🏥 Otra urgencia: ${h.derivation.common ?? 'completa la previsión de salud para saberlo.'}</div>
        ${write ? html`<form class="form" id="hl-f" style="margin-top:12px">
          ${emergencyFields(h)}
          <button class="btn primary" type="submit">Guardar datos de emergencia</button>
        </form>` : ''}`);
      bindEmergency(body);
      $('#hl-f', body)?.addEventListener('submit', (e) => {
        e.preventDefault();
        busy(e.target.querySelector('button[type=submit]'), async () => {
          try {
            p.health = await api.put(`/api/workers/${w.id}/health`, readEmergency(body));
            toast('Datos de emergencia guardados.');
            render(el);
          } catch (err) { showError(err); }
        });
      });
    } else if (tab === 'tallas') {
      const write = can('people.write') || can('bodega.write');
      const kinds = Object.entries(p.size_kinds ?? {});
      mount(body, html`<p class="hint" style="margin-top:0">Con sus tallas, cada entrega de EPP o ropa toma la talla sola y la bodega calcula qué comprar por talla.</p>
        <form class="form" id="sz-f"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px">
          ${kinds.map(([k, l]) => html`<label>${l}<input data-k="${k}" value="${w.sizes?.[k] ?? ''}" maxlength="12" style="text-transform:uppercase" ${write ? '' : 'disabled'} placeholder="${k === 'calzado' ? 'Ej: 42' : k === 'pantalon' ? 'Ej: 44' : 'Ej: L'}"></label>`)}
        </div>${write ? html`<button class="btn primary" type="submit" style="margin-top:10px">Guardar tallas</button>` : ''}</form>`);
      $('#sz-f', body)?.addEventListener('submit', (e) => {
        e.preventDefault();
        const data = Object.fromEntries([...body.querySelectorAll('[data-k]')].map((x) => [x.dataset.k, x.value.trim()]));
        busy(e.target.querySelector('button'), async () => { try { w.sizes = (await api.put(`/api/workers/${w.id}/sizes`, data)).sizes; toast('Tallas guardadas.'); } catch (err) { showError(err); } });
      });
    } else if (tab === 'docs') {
      const up = can('people.write');
      const days = (d) => (d.days_left === null || d.superseded ? '' : d.days_left < 0 ? html`<div class="hint" style="color:var(--crit)">vencido hace ${-d.days_left} día(s)</div>` : d.days_left <= 30 ? html`<div class="hint" style="color:var(--warn,#b7791f)">vence en ${d.days_left} día(s)</div>` : '');
      mount(body, html`<div class="actions" style="justify-content:space-between;flex-wrap:wrap;margin-bottom:10px"><span class="hint">IRL, ODI, reglamento interno, exámenes y toda la documentación firmada del trabajador. Cualquiera con acceso a su perfil la puede abrir en PDF.</span>
        ${up ? html`<button class="btn primary" type="button" id="doc-up">⬆️ Subir documento</button>` : ''}</div>
        <div class="tw"><table><thead><tr><th>Documento</th><th>Fecha</th><th>Vigente hasta</th><th>Estado</th><th></th></tr></thead><tbody>
        ${p.documents.map((d) => html`<tr style="${d.superseded ? 'opacity:.6' : ''}"><td><b>${d.type_name}</b>${d.required ? '' : html` <span class="hint">(opcional)</span>`}
            ${d.signed ? html` <span class="pill ok">✍️ firmado</span>` : ''}${d.note ? html`<div class="hint">${d.note}</div>` : ''}${d.uploaded_by_name ? html`<div class="hint">Subió ${d.uploaded_by_name} · ${fmtDate(d.created_at.slice(0, 10))}</div>` : ''}</td>
          <td class="mono">${d.issued_on ? fmtDate(d.issued_on) : '—'}</td>
          <td class="mono">${d.expires_on ? fmtDate(d.expires_on) : 'No vence'}${days(d)}</td><td>${pill(DOC_PILL[d.state], d.state)}</td>
          <td>${d.pdf_url ? html`<a class="btn small primary" href="${d.pdf_url}" target="_blank" rel="noopener">📄 Abrir PDF</a>` : html`<span class="hint">sin archivo</span>`}</td></tr>`)}
        ${p.documents.length ? '' : html`<tr><td colspan="5" class="empty">Sin documentos cargados.${up ? ' Usa "Subir documento".' : ''}</td></tr>`}</tbody></table></div>`);
      $('#doc-up', body)?.addEventListener('click', () => openDocUpload({ worker: w, onDone: () => render(el) }));
      // Recién creado desde Personas: abre directo la subida de documentos (una sola vez).
      if (up && qs.get('subir') === '1') { history.replaceState(null, '', `#/perfil?id=${w.id}&tab=docs`); qs.delete('subir'); openDocUpload({ worker: w, onDone: () => render(el) }); }
    } else if (tab === 'epp') {
      mount(body, html`<h3 style="margin-top:0">Resumen por elemento</h3>
        <div class="tw"><table><thead><tr><th>Elemento</th><th class="num">Total</th><th class="num">Entregas</th><th>Última</th></tr></thead><tbody>
          ${p.epp_by_item.map((e) => html`<tr><td>${e.item_name}</td><td class="num">${e.total}</td><td class="num">${e.deliveries}</td><td class="mono">${fmtDate(e.last)}</td></tr>`)}
          ${p.epp_by_item.length ? '' : html`<tr><td colspan="4" class="empty">Sin entregas.</td></tr>`}</tbody></table></div>
        <h3>Bitácora de entregas</h3>
        <div class="tw"><table><thead><tr><th>Fecha</th><th>Elemento</th><th class="num">Cant.</th><th>Talla</th><th>Motivo</th><th>Entregó</th><th>Firma</th><th>GPS</th></tr></thead><tbody>
          ${p.epp.map((e) => html`<tr><td class="mono">${fmtDate(e.delivered_on)}</td><td>${e.item_name}</td><td class="num">${e.quantity}</td><td>${e.talla ?? '—'}</td><td>${e.motivo ?? '—'}</td>
            <td>${e.delivered_by_name ?? '—'}</td><td>${e.signed ? pill('ok', '✍️ firmada') : pill('crit', 'sin firma')}</td><td>${gpsLink(e)}</td></tr>`)}
          ${p.epp.length ? '' : html`<tr><td colspan="8" class="empty">Sin entregas. Se registran con firma desde la ficha en Personas.</td></tr>`}</tbody></table></div>
        <div class="pf-btns">${can('epp.deliver') ? html`<button class="btn small primary" type="button" id="pf-give">🦺 + Entregar EPP</button>` : ''}${eppDocButtons(w.id, form)}</div>`);
      $('#pf-give', body)?.addEventListener('click', () => openEppDelivery({ worker: w, onDone: () => render(el) }));
    } else if (tab === 'charlas') {
      mount(body, html`<div class="tw"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Tema</th><th>Obra</th><th></th></tr></thead><tbody>
        ${p.charlas.map((c) => html`<tr><td class="mono">${fmtShort(c.performed_at)}</td><td>${c.kind === 'ast' ? 'AST' : 'Charla'}</td><td>${c.topic}</td><td>${c.site_name ?? ''}</td>
          <td><a class="btn small" href="/api/reports/${c.kind === 'ast' ? 'ast' : 'charla'}/${c.id}" target="_blank" rel="noopener">PDF</a></td></tr>`)}
        ${p.charlas.length ? '' : html`<tr><td colspan="5" class="empty">Sin charlas ni AST.</td></tr>`}</tbody></table></div>`);
    } else if (tab === 'permisos') {
      mount(body, html`<div class="tw"><table><thead><tr><th>Permiso</th><th>Tipo</th><th>Estado</th><th>Desde</th><th>Hasta</th></tr></thead><tbody>
        ${p.permits.map((x) => html`<tr><td class="mono">${x.code}</td><td>${x.type}</td><td>${x.status}</td><td class="mono">${fmtShort(x.starts_at)}</td><td class="mono">${fmtShort(x.ends_at)}</td></tr>`)}
        ${p.permits.length ? '' : html`<tr><td colspan="5" class="empty">Sin permisos de trabajo.</td></tr>`}</tbody></table></div>`);
    } else if (tab === 'salud') {
      mount(body, html`<h3 style="margin-top:0">Accidentes</h3>
        ${p.accidents.length ? html`<ul class="timeline">${p.accidents.map((a) => html`<li><b>${fmtDate(a.occurred_at.slice(0, 10))}</b> · ${a.kind} · ${a.status}<br><span class="hint">${a.description}</span></li>`)}</ul>` : html`<p class="hint">Sin accidentes registrados.</p>`}
        <h3>Ausencias (${n.absence_days} días)</h3>
        ${p.absences.length ? html`<ul class="timeline">${p.absences.map((a) => html`<li><b>${fmtDate(a.start_date)} al ${fmtDate(a.end_date)}</b> · ${a.cause} · ${a.days} días</li>`)}</ul>` : html`<p class="hint">Sin ausencias registradas.</p>`}`);
    } else {
      mount(body, html`${p.alerts.length ? html`<ul class="timeline">${p.alerts.map((a) => html`<li><b>${fmtShort(a.created_at)}</b> · ${a.type} · ${a.severity} · ${a.status}</li>`)}</ul>` : html`<p class="hint">Sin alertas de emergencia asociadas.</p>`}`);
    }
  };
  el.onclick = (e) => { const b = e.target.closest('[role=tab][data-tab]'); if (b) { tab = b.dataset.tab; paint(); } };
  paint();
}
