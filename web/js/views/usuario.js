// Perfil de usuario del sistema: datos, obras, pendientes, lo que ha hecho y su ficha de trabajador vinculada.
import { $, html, mount, fmtDate, fmtShort, ROLE } from '../util.js';
import { api } from '../api.js';
import { busy, showError, toast } from '../ui.js';
import { can } from '../state.js';

const KIND = { hallazgo: ['🔎', 'Hallazgo'], charla: ['🗣️', 'Charla'], ast: ['📋', 'AST'], inspeccion: ['✅', 'Inspección'], permiso: ['📝', 'Permiso'], epp: ['🦺', 'Entrega EPP'] };
const LINK = { charla: (id) => `/api/reports/charla/${id}`, ast: (id) => `/api/reports/ast/${id}`, inspeccion: (id) => `/api/reports/inspeccion/${id}` };
const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export async function render(el) {
  const id = new URLSearchParams(location.hash.split('?')[1] ?? '').get('id') || 'me';
  let p;
  try { p = await api.get(`/api/users/${encodeURIComponent(id)}/profile`); } catch (err) { showError(err); mount(el, html`<p class="empty">No se pudo abrir el perfil.</p>`); return; }
  const u = p.user; const t = p.totals;
  const kpi = (label, value, cls = '') => html`<div class="pf-card ${cls}"><span class="hint">${label}</span><b>${value}</b></div>`;
  const max = Math.max(1, ...p.months.map((m) => m.total));
  let workers = [];
  if (p.can_admin) { try { const r = await api.get('/api/workers'); workers = r.workers ?? r; } catch { workers = []; } }

  mount(el, html`
    <style>
      .pf-head{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-bottom:12px}
      .pf-av{width:64px;height:64px;border-radius:50%;background:#1c5a4c;color:#fff;display:grid;place-items:center;font-size:26px;font-weight:700;flex:none}
      .pf-head h1{margin:0;font-size:24px}
      .pf-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:12px 0}
      .pf-card{border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--card)}
      .pf-card b{display:block;font-size:18px;margin-top:2px}.pf-card.ok{border-color:#2fbf8f}.pf-card.bad{border-color:var(--crit)}
      .pf-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
      .pf-bars{display:flex;gap:10px;align-items:flex-end;height:130px;padding-top:8px}
      .pf-bars div{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;justify-content:flex-end}
      .pf-bars i{display:block;width:100%;max-width:42px;background:var(--accent);border-radius:6px 6px 0 0;min-height:2px}
    </style>
    ${p.self ? '' : html`<p><a href="#/config?tab=users">← Usuarios</a></p>`}
    <div class="pf-head">
      <div class="pf-av" aria-hidden="true">${u.full_name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]).join('').toUpperCase()}</div>
      <div><h1>${u.full_name}${p.self ? html` <span class="hint" style="font-size:14px">(tú)</span>` : ''}</h1>
        <span class="hint">${ROLE[u.role] ?? u.role}${u.cargo_name ? ` · Cargo: ${u.cargo_name}` : ''} · ${u.email}${u.phone ? ` · ${u.phone}` : ''}</span><br>
        <span class="pill ${u.active ? 'ok' : 'mute'}">${u.active ? 'Activo' : 'Inactivo'}</span>
        <span class="pill ${u.totp_enabled ? 'ok' : 'warn'}">${u.totp_enabled ? '🔐 Verificación en dos pasos' : 'Sin verificación en dos pasos'}</span>
        <span class="hint"> · Último ingreso: ${u.last_login_at ? fmtShort(u.last_login_at) : 'nunca'} · Desde ${fmtDate(u.created_at.slice(0, 10))}</span></div>
    </div>
    <p class="hint">🏗️ Obras: ${p.sites ? (p.sites.length ? p.sites.map((s) => s.name).join(', ') : 'ninguna asignada') : 'todas las obras de la empresa'}${p.self ? html` · <a href="#/config?tab=account">Cambiar contraseña y avisos</a>` : ''}</p>

    <div class="pf-cards">
      ${kpi('Hallazgos asignados abiertos', t.findings_assigned_open, t.findings_overdue ? 'bad' : '')}
      ${kpi('Vencidos', t.findings_overdue, t.findings_overdue ? 'bad' : 'ok')}
      ${kpi('Cerrados a tiempo', t.on_time_pct === null ? '—' : `${t.on_time_pct}%`, t.on_time_pct !== null && t.on_time_pct >= 80 ? 'ok' : '')}
      ${kpi('Hallazgos reportados', t.findings_reported)}
      ${kpi('Charlas / AST', `${t.charlas} / ${t.ast}`)}
      ${kpi('Inspecciones', t.inspections)}
      ${kpi('Permisos pedidos / aprobados', `${t.permits_requested} / ${t.permits_approved}`)}
      ${kpi('Entregas de EPP', t.epp_delivered)}
    </div>

    <div class="pf-grid">
      <section class="panel"><h2>📌 Pendientes</h2>
        ${t.permits_to_approve ? html`<p><a href="#/permisos">📝 ${t.permits_to_approve} permiso(s) de trabajo por aprobar</a></p>` : ''}
        ${p.pending.length ? html`<div class="list">${p.pending.map((f) => html`<a class="item" href="#/hallazgos?f=${f.id}"><span><span class="t">${f.code} · ${f.description}</span><br><span class="m">${f.site_name} · ${f.severity}</span></span>
          <span class="r"><span class="pill ${f.overdue ? 'crit' : 'warn'}">${f.overdue ? 'vencido' : 'vence'} ${fmtDate(f.due_on)}</span></span></a>`)}</div>` : html`<p class="hint">Sin hallazgos asignados abiertos. 🎉</p>`}
        ${p.scheduled.length ? html`<h3>Inspecciones programadas</h3><ul class="timeline">${p.scheduled.map((i) => html`<li><b>${i.scheduled_for ? fmtDate(i.scheduled_for) : 'Sin fecha'}</b> · ${i.template_name} · ${i.site_name}</li>`)}</ul>` : ''}
      </section>
      <section class="panel"><h2>📈 Actividad de los últimos 6 meses</h2>
        <div class="pf-bars">${p.months.map((m) => html`<div title="${m.total} registros"><span class="hint">${m.total}</span><i style="height:${Math.round((m.total / max) * 100)}%"></i><span class="hint">${MON[Number(m.month.slice(5)) - 1]}</span></div>`)}</div>
        <p class="hint">Hallazgos reportados, charlas, AST, inspecciones, permisos y entregas de EPP.</p>
      </section>
    </div>

    <section class="panel" style="margin-top:12px"><h2>🕒 Lo último que hizo</h2>
      ${p.recent.length ? html`<ul class="timeline">${p.recent.map((r) => html`<li><b>${KIND[r.kind]?.[0] ?? '•'} ${KIND[r.kind]?.[1] ?? r.kind}</b> · ${fmtShort(r.at)} · ${r.text}
        ${LINK[r.kind] ? html` · <a href="${LINK[r.kind](r.id)}" target="_blank" rel="noopener">PDF</a>` : ''}</li>`)}</ul>` : html`<p class="hint">Aún no hay registros.</p>`}
    </section>

    <section class="panel" style="margin-top:12px"><h2>👷 Ficha de trabajador</h2>
      ${p.worker ? html`<p>Vinculado a <b>${p.worker.full_name}</b>${p.worker.job_title ? ` · ${p.worker.job_title}` : ''}. Ahí están sus documentos, EPP y datos de emergencia.</p>
        ${can('people.read') ? html`<a class="btn small" href="#/perfil?id=${p.worker.id}">👤 Abrir ficha de trabajador</a>` : ''}`
        : html`<p class="hint">Este usuario no está vinculado a una ficha de trabajador. Vincúlalo para tener sus documentos, EPP y datos de emergencia (grupo sanguíneo, alergias, contactos) en caso de emergencia.</p>`}
      ${p.can_admin ? html`<form class="form" id="lk-f" style="margin-top:8px;max-width:520px"><label>Ficha vinculada<select id="lk-w"><option value="">— Sin vincular —</option>${workers.map((w) => html`<option value="${w.id}" ${p.worker?.id === w.id ? 'selected' : ''}>${w.full_name} · ${w.rut_fmt ?? ''}</option>`)}</select></label>
        <button class="btn small primary" type="submit">Guardar vínculo</button></form>` : ''}
    </section>`);

  $('#lk-f', el)?.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(e.target.querySelector('button'), async () => {
      try { await api.put(`/api/users/${u.id}/worker`, { worker_id: $('#lk-w', el).value || null }); toast('Vínculo guardado.'); render(el); } catch (err) { showError(err); }
    });
  });
}
