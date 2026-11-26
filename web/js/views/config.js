import { $, html, mount, raw, ROLE, SEVERITY, readFileAsDataUrl } from '../util.js';
import { api } from '../api.js';
import { can, hasModule, state } from '../state.js';
import { busy, closeButton, closeDrawer, getPosition, openDrawer, showError, toast } from '../ui.js';
import { loadRefs } from '../refs.js';
import { imageToJpeg } from '../img.js';
import { pageHead } from './shared.js';
import { renderFormsPanel } from '../forms-editor.js';
import { renderFormBuilder } from './form-builder.js';
import { TileMap } from '../map.js';
import { renderBillingPanel } from './pagos.js';
import { qrSvg } from '../qr.js';
import { ask, deleteButton, deleteRecord, confirmDanger } from '../delete.js';
import { deniedHelpText, disablePush, enablePush, pushHelpText, pushStatus } from '../push.js';

// La cuenta de plataforma no opera una empresa: solo ve "Mi cuenta".
const op = () => !state.org?.is_platform;
const TABS = [
  ['sites', 'Obras', () => op() && can('config.write')],
  ['users', 'Usuarios', () => op() && can('users.admin')],
  ['rules', 'Plazos y metas', () => op() && can('config.write')],
  ['docs', 'Documentos y EPP', () => op() && can('config.write')],
  ['templates', 'Formularios', () => op() && can('config.write')],
  ['notify', 'Avisos', () => op() && can('config.write') && hasModule('avisos')],
  ['integrations', 'Integraciones', () => op() && can('config.write')],
  ['billing', 'Plan y pagos', () => op() && can('users.admin')],
  ['trash', '🗑️ Papelera', () => op() && can('config.write')],
  ['account', 'Mi cuenta', () => true],
];
let tab = null;

export async function render(el) {
  const visible = TABS.filter(([, , ok]) => ok());
  // Vuelta desde Flow (pago o inscripción de tarjeta).
  const q = new URLSearchParams(location.hash.split('?')[1] ?? '');
  if (q.get('tab') && TABS.some(([k]) => k === q.get('tab'))) { tab = q.get('tab'); history.replaceState(null, '', '#/config'); }
  if (q.has('pago') || q.has('tarjeta')) {
    tab = 'billing';
    const P = { pagado: '✅ Pago recibido. ¡Gracias!', pendiente: 'El pago quedó pendiente de confirmación.', rechazado: 'El pago fue rechazado. Puedes intentarlo de nuevo.', anulado: 'El pago fue anulado.' };
    toast(q.has('pago') ? (P[q.get('pago')] ?? 'Estamos revisando tu pago.') : q.get('tarjeta') === 'ok' ? '✅ Tarjeta inscrita: los próximos cobros se harán solos.' : 'No se pudo inscribir la tarjeta.', q.get('pago') === 'rechazado' || q.get('tarjeta') === 'error' ? 'err' : '');
    history.replaceState(null, '', '#/config');
  }
  if (!tab || !visible.some(([k]) => k === tab)) tab = visible[0][0];
  mount(el, html`${pageHead('Configuración')}
    <div class="tabs" role="tablist">${visible.map(([k, label]) => html`<button role="tab" type="button" data-tab="${k}" aria-selected="${tab === k}">${label}</button>`)}</div>
    <div id="tab-body"></div>`);
  el.onclick = (e) => { const t = e.target.closest('[data-tab]'); if (t) { tab = t.dataset.tab; render(el); } };
  await panels[tab]($('#tab-body', el));
}

async function save(button, action, okMessage) {
  return busy(button, async () => {
    try {
      const result = await action();
      await loadRefs();
      if (okMessage) toast(okMessage);
      return result ?? true;
    } catch (err) { showError(err); return undefined; }
  });
}

const panels = {
  billing: (body) => renderBillingPanel(body),
  async trash(body) {
    const draw = async () => {
      const { items, keep_days: days } = await api.get('/api/trash');
      const pending = items.filter((t) => !t.restored_at && !t.purged_at);
      mount(body, html`<section class="panel"><h2>Papelera <b>${pending.length}</b></h2>
        <p class="hint">Lo que se elimina queda aquí ${days} días: puedes recuperarlo tal como estaba, con sus fotos, firmas y archivos. Después se borra definitivamente.</p>
        <div class="tw"><table><thead><tr><th>Qué</th><th>Eliminó</th><th>Fecha</th><th>Estado</th><th></th></tr></thead><tbody>
          ${items.map((t) => html`<tr><td><b>${t.label}</b><div class="hint">${t.name}${t.reason ? ` · motivo: ${t.reason}` : ''}</div></td>
            <td>${t.deleted_by_name ?? '—'}</td><td class="mono">${t.deleted_at.slice(0, 10).split('-').reverse().join('-')}</td>
            <td>${t.restored_at ? html`<span class="pill ok">Recuperado</span>` : t.purged_at ? html`<span class="pill mute">Borrado definitivo</span>` : html`<span class="pill warn">Se borra el ${t.until.split('-').reverse().join('-')}</span>`}</td>
            <td class="actions">${!t.restored_at && !t.purged_at ? html`<button class="btn small primary" type="button" data-restore="${t.id}">Recuperar</button><button class="btn small danger-ghost" type="button" data-purge="${t.id}" data-label="${t.label}">Borrar ya</button>` : ''}</td></tr>`)}
          ${items.length ? '' : html`<tr><td colspan="5" class="empty">La papelera está vacía.</td></tr>`}
        </tbody></table></div></section>`);
    };
    await draw();
    body.onclick = async (e) => {
      const r = e.target.closest('[data-restore]');
      if (r) { await busy(r, async () => { try { const x = await api.post(`/api/trash/${r.dataset.restore}/restore`, {}); await loadRefs(); toast(`Recuperado: ${x.label}.`); await draw(); } catch (err) { showError(err); } }); return; }
      const p = e.target.closest('[data-purge]');
      if (!p) return;
      const ok = await confirmDanger({ title: '¿Borrar definitivamente?', text: p.dataset.label, warning: 'Esto no se puede deshacer: se borran también sus fotos y archivos.', typeWord: 'BORRAR', confirmLabel: 'Borrar definitivamente' });
      if (!ok) return;
      try { await api.del(`/api/trash/${p.dataset.purge}`); toast('Borrado definitivamente.'); await draw(); } catch (err) { showError(err); }
    };
  },
  async formats(body) {
    const { templates } = await api.get('/api/templates');
    await renderFormsPanel(body, '/api/forms', { templates });
  },

  async sites(body) {
    await loadRefs();
    const draw = () => mount(body, html`
      <div class="grid g2e">
        <section class="panel"><h2>Obras <b>${state.sites.length}</b></h2><div class="list">
          ${state.sites.map((s) => html`<div class="item" style="cursor:default"><span><span class="t">${s.name}</span><br><span class="m">${s.client_name ?? 'Sin mandante'}${s.address ? ` · ${s.address}` : ''}</span>
            <br><span class="m">${s.lat !== null && s.lat !== undefined ? html`<span class="mono">${s.lat}, ${s.lon}</span>` : 'Sin ubicación en el mapa'}</span></span>
            <span class="actions"><button class="btn small" type="button" data-locate-site="${s.id}">Ubicación</button>
            <button class="btn small" type="button" data-toggle-site="${s.id}" data-active="${s.active}">${s.active ? 'Desactivar' : 'Activar'}</button>
            ${deleteButton('obra', s.id, 'Eliminar')}</span></div>`)}
        </div></section>
        <section class="panel"><h2>Agregar obra</h2>
          <form class="form" id="site-form">
            <label for="s-name">Nombre<input id="s-name" required maxlength="160"></label>
            <label for="s-client">Mandante (cliente)<input id="s-client" maxlength="160"></label>
            <label for="s-addr">Dirección o ciudad<input id="s-addr" maxlength="240"></label>
            <button class="btn primary" type="submit">Agregar</button>
          </form></section>
      </div>`);
    draw();
    body.onclick = async (e) => {
      const loc = e.target.closest('[data-locate-site]');
      if (loc) { openSiteLocation(state.sites.find((s) => s.id === loc.dataset.locateSite), draw); return; }
      const del = e.target.closest('[data-del-entity]');
      if (del) { deleteRecord(del.dataset.delEntity, del.dataset.delId, { onDone: async () => { await loadRefs(); draw(); } }); return; }
      const b = e.target.closest('[data-toggle-site]');
      if (!b) return;
      await save(b, () => api.patch(`/api/sites/${b.dataset.toggleSite}`, { active: b.dataset.active !== 'true' }));
      draw();
    };
    body.onsubmit = async (e) => {
      e.preventDefault();
      await save($('button', e.target), () => api.post('/api/sites', { name: $('#s-name').value, client_name: $('#s-client').value, address: $('#s-addr').value }), 'Obra agregada.');
      draw();
    };
  },

  async users(body) {
    let cargos = [];
    // Un solo menú: los cargos de la empresa (los estándar primero) y, al final, crear uno nuevo.
    const cargoSelect = ({ id = '', access = '', label = 'Cargo' }, selected) => html`<select class="cargo-sel" ${id ? html`id="${id}" required` : ''} ${access ? html`data-access="${access}"` : ''} aria-label="${label}">
      ${!selected ? html`<option value="" selected disabled>Elige un cargo…</option>` : ''}
      ${[['Cargos estándar', cargos.filter((c) => c.standard)], ['Cargos de tu empresa', cargos.filter((c) => !c.standard)]].map(([g, list]) => (list.length ? html`<optgroup label="${g}">${list.map((c) => html`<option value="cargo:${c.id}" ${selected === c.id ? 'selected' : ''}>${c.name}${c.base_role === 'mandante' ? ' (cliente)' : ''}</option>`)}</optgroup>` : ''))}
      <option value="__new">+ Crear cargo nuevo…</option></select>`;
    const draw = async () => {
      const [{ users }, cg] = await Promise.all([api.get('/api/users?full=1'), api.get('/api/cargos').catch(() => ({ cargos: [] }))]);
      cargos = cg.cargos;
      const nameOf = (u) => cargos.find((c) => c.id === u.cargo_id)?.name ?? ROLE[u.role] ?? u.role;
      mount(body, html`
        <div id="temp-pass"></div>
        <div class="cg-bar" style="display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:10px"><span class="hint">El <b>cargo</b> define qué funciones ve cada persona. Puedes editar o eliminar cualquier cargo, también los estándar.</span><span class="actions"><button class="btn" type="button" data-users-import>📥 Cargar desde Excel</button><button class="btn" type="button" data-cargos>🧩 Cargos y permisos</button></span></div>
        <div class="tw"><table class="users-t"><thead><tr><th>Usuario</th><th>Cargo</th><th>Estado</th><th></th></tr></thead><tbody>
          ${users.map((u) => html`<tr class="${u.active ? '' : 'off'}"><td><b>${u.full_name}</b>${u.id === state.me.id ? html` <span class="pill mute">Tú</span>` : ''}<div class="hint">${u.email}</div></td>
            <td>${u.id === state.me.id ? html`<span class="pill info" title="No puedes cambiar tu propio cargo">${nameOf(u)}</span>`
              : cargoSelect({ access: u.id, label: `Cargo de ${u.full_name}` }, u.cargo_id ?? cargos.find((c) => c.standard && c.base_role === u.role)?.id)}</td>
            <td><span class="pill ${u.active ? 'ok' : 'mute'}">${u.active ? 'Activo' : 'Inactivo'}</span></td>
            <td class="actions"><a class="btn small" href="#/usuario?id=${u.id}">👤 Perfil</a>${u.id === state.me.id ? '' : html`<button class="btn small" type="button" data-active="${u.id}" data-value="${u.active}">${u.active ? 'Desactivar' : 'Activar'}</button><button class="btn small" type="button" data-reset="${u.id}">Restablecer clave</button>`}
              ${u.role === 'mandante' ? html`<button class="btn small" type="button" data-sites="${u.id}">Obras visibles</button>` : ''}</td></tr>`)}
        </tbody></table></div>
        <section class="panel" style="margin-top:16px"><h2>Agregar usuario</h2>
          <form class="form" id="user-form">
            <div class="row2"><label for="u-name">Nombre<input id="u-name" required maxlength="160"></label><label for="u-email">Correo<input id="u-email" type="email" required></label></div>
            <label for="u-cargo">Cargo${cargoSelect({ id: 'u-cargo' }, cargos.find((c) => c.standard && c.base_role === 'supervisor')?.id ?? cargos[0]?.id)}</label>
            <p class="hint">Se genera una contraseña temporal que verás una sola vez.</p>
            <button class="btn primary" type="submit">Crear usuario</button>
          </form></section>`);
    };
    // "+ Crear cargo nuevo…": abre el formulario y, al crearlo, lo asigna a quien se estaba editando.
    const newCargo = async (sel) => {
      const prev = sel.dataset.prev ?? '';
      sel.value = prev;
      (await import('../cargos-ui.js')).openCargos(() => {}, {
        startNew: true,
        onCreated: async (c) => {
          if (sel.dataset.access) await save(sel, () => api.put(`/api/users/${sel.dataset.access}/access`, { access: `cargo:${c.id}` }), `Cargo «${c.name}» creado y asignado.`);
          await draw();
          if (!sel.dataset.access) { const u = $('#u-cargo', body); if (u) u.value = `cargo:${c.id}`; }
        },
      });
    };
    const showTemp = (email, pass, welcome) => mount($('#temp-pass', body), html`<div class="banner ok" role="status"><span>Contraseña temporal de <b>${email}</b>: <code class="mono">${pass}</code>. Cópiala ahora; no se vuelve a mostrar. Al entrar se le pedirá crear su propia contraseña.${welcome ? ' También le enviamos un correo de bienvenida con un enlace para crear su contraseña y el manual de usuario.' : ''}</span></div>`);
    await draw();

    body.onfocusin = (e) => { if (e.target.matches?.('.cargo-sel')) e.target.dataset.prev = e.target.value; };
    body.onchange = async (e) => {
      const sel = e.target;
      if (!sel.matches?.('.cargo-sel')) return;
      if (sel.value === '__new') { await newCargo(sel); return; }
      if (!sel.dataset.access) return;
      await save(sel, () => api.put(`/api/users/${sel.dataset.access}/access`, { access: sel.value }), 'Cargo actualizado.');
      draw();
    };
    body.onclick = async (e) => {
      const act = e.target.closest('[data-active]');
      const reset = e.target.closest('[data-reset]');
      const sites = e.target.closest('[data-sites]');
      if (e.target.closest('[data-cargos]')) { (await import('../cargos-ui.js')).openCargos(() => draw()); return; }
      if (e.target.closest('[data-users-import]')) { (await import('../users-import.js')).openUsersImport(() => draw()); return; }
      if (act) { await save(act, () => api.patch(`/api/users/${act.dataset.active}`, { active: act.dataset.value !== 'true' }), 'Usuario actualizado.'); draw(); }
      if (reset) {
        await save(reset, async () => {
          const res = await api.patch(`/api/users/${reset.dataset.reset}`, { reset_password: true });
          showTemp(reset.closest('tr').querySelector('.hint').textContent, res.temp_password);
        });
      }
      if (sites) openSiteAccess(sites.dataset.sites);
    };
    body.onsubmit = async (e) => {
      e.preventDefault();
      const email = $('#u-email').value; // se guarda antes: al redibujar el formulario queda vacío
      await save($('button', e.target), async () => {
        const acc = $('#u-cargo').value;
        const role = cargos.find((c) => `cargo:${c.id}` === acc)?.base_role ?? 'supervisor';
        const res = await api.post('/api/users', { full_name: $('#u-name').value, email, access: acc, role });
        await draw();
        showTemp(email, res.temp_password, res.welcome_email);
      }, 'Usuario creado.');
    };
  },

  async rules(body) {
    await loadRefs();
    const { policies, settings } = state.config;
    mount(body, html`<div class="grid g2e">
      <section class="panel"><h2>Plazo para corregir, en días</h2>
        <form class="form" id="policy-form">
          ${Object.entries(SEVERITY).map(([k, v]) => html`<label for="p-${k}">${v}<input id="p-${k}" type="number" min="0" max="365" required value="${policies[k]}"></label>`)}
          <button class="btn primary" type="submit">Guardar plazos</button>
        </form></section>
      <section class="panel"><h2>Metas del mes</h2>
        <form class="form" id="goal-form">
          <label for="g-insp">Inspecciones por mes<input id="g-insp" type="number" min="0" max="10000" required value="${settings.target_inspections}"></label>
          <label for="g-char">Charlas y AST por mes<input id="g-char" type="number" min="0" max="10000" required value="${settings.target_charlas}"></label>
          <button class="btn primary" type="submit">Guardar metas</button>
        </form></section></div>`);
    body.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button', e.target);
      if (e.target.id === 'policy-form') await save(btn, () => api.put('/api/config/policies', { critico: +$('#p-critico').value, grave: +$('#p-grave').value, leve: +$('#p-leve').value }), 'Plazos guardados.');
      else await save(btn, () => api.put('/api/config/settings', { target_inspections: +$('#g-insp').value, target_charlas: +$('#g-char').value }), 'Metas guardadas.');
    };
  },

  async docs(body) {
    await loadRefs();
    const draw = () => mount(body, html`<div class="grid g2e">
      <section class="panel"><h2>Documentos de trabajadores</h2>
        <div class="list">${state.config.doc_types.map((t) => html`<div class="item" style="cursor:default"><span><span class="t">${t.name}</span><br><span class="m">${t.expires ? `Vence · aviso ${t.warn_days} días` : 'No vence'} · ${!t.required ? 'Opcional' : t.job_titles.length ? html`Obligatorio para: <b>${t.job_titles.join(', ')}</b>` : 'Obligatorio para todos'}</span></span>
          <span class="actions"><button class="btn small" type="button" data-edit-doc="${t.id}" title="Editar: a qué cargos se pide, nombre y vencimiento">✏️ Editar · cargos</button><button class="btn small" type="button" data-del-doc="${t.id}" aria-label="Eliminar ${t.name}" title="Eliminar">🗑️</button></span></div>`)}</div>
        <form class="form" id="doc-form">
          <div class="row2"><label for="dt-name">Nuevo documento<input id="dt-name" required maxlength="120"></label><label for="dt-warn">Días de aviso<input id="dt-warn" type="number" min="0" max="365" value="30"></label></div>
          <button class="btn primary" type="submit">Agregar documento</button>
        </form></section>
      <section class="panel"><h2>Elementos de EPP</h2>
        <div class="list">${state.config.epp_items.map((i) => html`<div class="item" style="cursor:default"><span class="t">${i.name}</span>
          <span class="actions"><button class="btn small" type="button" data-edit-epp="${i.id}" title="Editar">✏️</button><button class="btn small" type="button" data-del-epp="${i.id}" aria-label="Eliminar ${i.name}" title="Eliminar">🗑️</button></span></div>`)}</div>
        <p class="hint">Stock, tallas, costo y vida útil de cada elemento se manejan en Personas → Bodega EPP y ropa.</p>
        <form class="form" id="epp-form"><label for="ei-name">Nuevo elemento<input id="ei-name" required maxlength="120"></label><button class="btn primary" type="submit">Agregar elemento</button></form></section></div>`);
    const refresh = async () => { await loadRefs(); draw(); };
    draw();
    // Editar: nombre (y en documentos, si vence y con cuántos días de aviso).
    const editDoc = (t) => {
      const d = openDrawer(html`${closeButton}<h3>Editar documento</h3><form class="form" id="ed-doc">
        <label>Nombre<input id="ed-n" required maxlength="120" value="${t.name}"></label>
        <label class="check"><input type="checkbox" id="ed-exp" ${t.expires ? 'checked' : ''}> <span>Tiene fecha de vencimiento</span></label>
        <label>Días de aviso antes de vencer<input id="ed-w" type="number" min="0" max="365" value="${t.warn_days ?? 30}"></label>
        <fieldset><legend>¿A quién se le pide?</legend>
          <label class="check"><input type="radio" name="ed-mode" value="opt" ${!t.required ? 'checked' : ''}> <span>Opcional (no se exige a nadie)</span></label>
          <label class="check"><input type="radio" name="ed-mode" value="all" ${t.required && !t.job_titles.length ? 'checked' : ''}> <span>Obligatorio para todos los trabajadores</span></label>
          <label class="check"><input type="radio" name="ed-mode" value="cargo" ${t.required && t.job_titles.length ? 'checked' : ''}> <span>Obligatorio solo para estos cargos:</span></label>
          <div id="ed-cargos" style="padding-left:24px">${[...new Set([...(state.config.job_titles ?? []), ...t.job_titles])].map((c) => html`<label class="check"><input type="checkbox" class="ed-c" value="${c}" ${t.job_titles.includes(c) ? 'checked' : ''}> <span>${c}</span></label>`)}
            <label>Otro cargo<input id="ed-new" maxlength="120" placeholder="Escribe un cargo y guarda"></label>
            <p class="hint">Los cargos salen de la ficha de cada trabajador (campo Cargo). Al trabajador de otro cargo no se le pide ni le aparece en rojo.</p></div></fieldset>
        <button class="btn primary" type="submit">Guardar</button></form>`);
      const syncMode = () => { const cargo = $('input[name="ed-mode"]:checked', d)?.value === 'cargo'; $('#ed-cargos', d).style.opacity = cargo ? '1' : '.45'; };
      d.querySelectorAll('input[name="ed-mode"]').forEach((r) => { r.onchange = syncMode; });
      d.querySelectorAll('.ed-c').forEach((c) => { c.onchange = () => { if (c.checked) $('input[name="ed-mode"][value="cargo"]', d).checked = true; syncMode(); }; });
      syncMode();
      $('#ed-doc', d).onsubmit = async (e) => {
        e.preventDefault();
        const mode = $('input[name="ed-mode"]:checked', d)?.value ?? 'all';
        const titles = [...d.querySelectorAll('.ed-c:checked')].map((c) => c.value);
        if ($('#ed-new', d).value.trim()) titles.push($('#ed-new', d).value.trim());
        if (mode === 'cargo' && !titles.length) { toast('Marca al menos un cargo, o elige "Obligatorio para todos".', 'err'); return; }
        if (await save($('button[type=submit]', e.target), () => api.patch(`/api/config/doc-types/${t.id}`, { name: $('#ed-n', d).value, expires: $('#ed-exp', d).checked, warn_days: +$('#ed-w', d).value, required: mode !== 'opt', job_titles: mode === 'cargo' ? titles : [] }), 'Documento actualizado.')) { closeDrawer(); refresh(); }
      };
    };
    const editEpp = (i) => {
      const d = openDrawer(html`${closeButton}<h3>Editar elemento de EPP</h3><form class="form" id="ed-epp">
        <label>Nombre<input id="ed-n" required maxlength="120" value="${i.name}"></label><button class="btn primary" type="submit">Guardar</button></form>`);
      $('#ed-epp', d).onsubmit = async (e) => { e.preventDefault(); if (await save($('button', e.target), () => api.patch(`/api/config/epp-items/${i.id}`, { name: $('#ed-n', d).value }), 'Elemento actualizado.')) { closeDrawer(); refresh(); } };
    };
    // Eliminar: si ya tiene documentos o entregas firmadas, queda dado de baja y se conserva lo registrado.
    const remove = (title, text, url, label) => {
      const d = openDrawer(html`${closeButton}<h3>🗑️ ${title}</h3><p>${text}</p>
        <div class="actions"><button class="btn" type="button" id="rm-no">Cancelar</button><button class="btn primary" type="button" id="rm-yes" style="background:var(--crit);border-color:var(--crit)">Sí, eliminar</button></div>`);
      $('#rm-no', d).onclick = () => closeDrawer();
      $('#rm-yes', d).onclick = async (e) => {
        let r = null;
        await save(e.target, async () => { r = await api.del(url); });
        if (r) { toast(r.archived ? `"${label}" quedó dado de baja: lo ya registrado se conserva.` : `"${label}" eliminado.`); closeDrawer(); refresh(); }
      };
    };
    body.onclick = async (e) => {
      const t = (s) => e.target.closest(s);
      const ed = t('[data-edit-doc]'); if (ed) { editDoc(state.config.doc_types.find((x) => x.id === ed.dataset.editDoc)); return; }
      const ee = t('[data-edit-epp]'); if (ee) { editEpp(state.config.epp_items.find((x) => x.id === ee.dataset.editEpp)); return; }
      const dd = t('[data-del-doc]');
      if (dd) { const x = state.config.doc_types.find((y) => y.id === dd.dataset.delDoc); remove(`Eliminar "${x.name}"`, 'Dejará de pedirse a los trabajadores. Si ya hay documentos cargados de este tipo, no se borran: quedan en cada ficha y el tipo queda dado de baja.', `/api/config/doc-types/${x.id}`, x.name); return; }
      const de = t('[data-del-epp]');
      if (de) { const x = state.config.epp_items.find((y) => y.id === de.dataset.delEpp); remove(`Eliminar "${x.name}"`, 'Dejará de aparecer en entregas y bodega. Si ya tiene entregas firmadas o compras, no se borran: queda dado de baja y su historial se conserva.', `/api/config/epp-items/${x.id}`, x.name); return; }
    };
    body.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button', e.target);
      if (e.target.id === 'doc-form') await save(btn, () => api.post('/api/config/doc-types', { name: $('#dt-name').value, warn_days: +$('#dt-warn').value }), 'Documento agregado.');
      else if (e.target.id === 'epp-form') await save(btn, () => api.post('/api/config/epp-items', { name: $('#ei-name').value }), 'Elemento agregado.');
      else return;
      refresh();
    };
  },

  async templates(body) {
    await renderFormBuilder(body);
  },

  async notify(body) {
    const c = await api.get('/api/config/notifications');
    const stat = (ch) => c.stats.find((x) => x.channel === ch);
    const statLine = (ch) => { const st = stat(ch); return st ? html`<p class="hint">${st.sent} enviados · ${st.failed} fallidos${st.last_error ? html`<br>Último error: ${st.last_error}` : ''}</p>` : ''; };
    mount(body, html`<div class="grid g2e">
      <section class="panel"><h2>Qué se avisa</h2>
        <form class="form" id="n-general">
          <p class="hint">Todos ven sus avisos en la campana del menú. Si activas correo o WhatsApp, también llegan por ese medio a quien tenga correo o teléfono y no lo haya desactivado en Mi cuenta.</p>
          <ul class="hint" style="margin:0;padding-left:18px">
            <li>Acciones por vencer (al responsable) y vencidas (al responsable y a prevención).</li>
            <li>Cierres esperando verificación (a prevención).</li>
            <li>Documentos de trabajadores por vencer y vencidos (a prevención).</li>
            <li>Inspecciones programadas para hoy o mañana (al inspector).</li>
            <li>Permisos de trabajo por terminar o vencidos sin cerrar.</li>
            <li>Accidentes graves o fatales, al instante (a prevención, administración y gerencia).</li>
          </ul>
          <label for="n-days">Avisar las acciones con esta anticipación (días)<input id="n-days" type="number" min="0" max="30" value="${c.days_before}"></label>
          <label for="n-url">Dirección del sistema (para el botón de los correos)<input id="n-url" placeholder="https://app.prevenzo.cl" value="${c.app_url ?? ''}"></label>
          <div class="actions"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="n-run">Revisar y enviar ahora</button></div>
        </form></section>
      <section class="panel"><h2>Correo ${c.email_ready ? html`<span class="pill ok">activo</span>` : html`<span class="pill mute">inactivo</span>`}</h2>
        <form class="form" id="n-email">
          <label class="chk"><input type="checkbox" id="e-on" ${c.email_enabled === '1' ? 'checked' : ''}> Enviar avisos por correo</label>
          <p class="hint">Usa una casilla de tu dominio, por ejemplo avisos@tuempresa.cl creada en el cPanel del hosting. Servidor habitual: mail.tudominio.cl, puerto 465 con TLS.</p>
          <div class="row2"><label for="e-host">Servidor SMTP<input id="e-host" value="${c.smtp_host ?? ''}" placeholder="mail.tudominio.cl"></label>
          <label for="e-port">Puerto<input id="e-port" type="number" value="${c.smtp_port ?? '465'}"></label></div>
          <label for="e-sec">Seguridad<select id="e-sec">${[['tls', 'TLS (puerto 465)'], ['starttls', 'STARTTLS (puerto 587)'], ['none', 'Sin cifrar (solo servidor local)']].map(([k, v]) => html`<option value="${k}" ${(c.smtp_security ?? 'tls') === k ? 'selected' : ''}>${v}</option>`)}</select></label>
          <div class="row2"><label for="e-user">Usuario<input id="e-user" value="${c.smtp_user ?? ''}" autocomplete="off"></label>
          <label for="e-pass">Contraseña ${c.has_smtp_pass ? '(guardada; escribe solo para cambiarla)' : ''}<input id="e-pass" type="password" autocomplete="new-password"></label></div>
          <div class="row2"><label for="e-from">Remitente<input id="e-from" value="${c.smtp_from ?? ''}" placeholder="avisos@tudominio.cl"></label>
          <label for="e-name">Nombre del remitente<input id="e-name" value="${c.smtp_from_name ?? ''}" placeholder="Prevención"></label></div>
          <div class="actions"><button class="btn primary" type="submit">Guardar correo</button><button class="btn" type="button" data-test="email">Enviarme una prueba</button></div>
          ${statLine('email')}
        </form></section>
      <section class="panel"><h2>WhatsApp ${c.whatsapp_ready ? html`<span class="pill ok">activo</span>` : html`<span class="pill mute">inactivo</span>`}</h2>
        <form class="form" id="n-wa">
          <label class="chk"><input type="checkbox" id="w-on" ${c.wa_enabled === '1' ? 'checked' : ''}> Enviar avisos por WhatsApp</label>
          <p class="hint">Requiere una cuenta de WhatsApp Business en Meta (Cloud API) y una plantilla aprobada con dos variables en el cuerpo: {{1}} título y {{2}} detalle. Meta cobra por conversación iniciada por la empresa.</p>
          <div class="row2"><label for="w-id">Identificador del número (Phone number ID)<input id="w-id" value="${c.wa_phone_id ?? ''}" inputmode="numeric"></label>
          <label for="w-tpl">Nombre de la plantilla<input id="w-tpl" value="${c.wa_template ?? ''}" placeholder="aviso_prevencion"></label></div>
          <div class="row2"><label for="w-lang">Idioma de la plantilla<input id="w-lang" value="${c.wa_lang ?? 'es'}" placeholder="es"></label>
          <label for="w-token">Token de acceso ${c.has_wa_token ? '(guardado; escribe solo para cambiarlo)' : ''}<input id="w-token" type="password" autocomplete="off"></label></div>
          <div class="actions"><button class="btn primary" type="submit">Guardar WhatsApp</button><button class="btn" type="button" data-test="whatsapp">Enviarme una prueba</button></div>
          ${statLine('whatsapp')}
        </form></section>
    </div>`);
    const redraw = () => panels.notify(body);
    body.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('button[type="submit"]', e.target);
      const payload = e.target.id === 'n-general'
        ? { days_before: Number($('#n-days').value), app_url: $('#n-url').value }
        : e.target.id === 'n-email'
          ? { email_enabled: $('#e-on').checked, smtp_host: $('#e-host').value, smtp_port: $('#e-port').value, smtp_security: $('#e-sec').value, smtp_user: $('#e-user').value, smtp_pass: $('#e-pass').value || undefined, smtp_from: $('#e-from').value, smtp_from_name: $('#e-name').value }
          : { wa_enabled: $('#w-on').checked, wa_phone_id: $('#w-id').value, wa_template: $('#w-tpl').value, wa_lang: $('#w-lang').value, wa_token: $('#w-token').value || undefined };
      if (await save(btn, () => api.put('/api/config/notifications', payload), 'Configuración de avisos guardada.')) redraw();
    };
    body.onclick = async (e) => {
      const test = e.target.closest('[data-test]');
      if (test) {
        await busy(test, async () => {
          try { const r = await api.post('/api/config/notifications/test', { channel: test.dataset.test }); toast(`Prueba enviada a ${r.to}.`); } catch (err) { showError(err); }
        });
      }
      if (e.target.id === 'n-run') {
        await busy(e.target, async () => {
          try { const r = await api.post('/api/notifications/run', {}); toast(`${r.created} aviso(s) nuevo(s), ${r.sent} enviado(s)${r.failed ? `, ${r.failed} con error` : ''}.`); window.dispatchEvent(new Event('hseq:notifications')); redraw(); } catch (err) { showError(err); }
        });
      }
    };
  },

  async integrations(body) {
    const st = await api.get('/api/integrations/mantenpro');
    let fresh = null; // la llave recién generada se muestra una sola vez
    const ago = (iso) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'medium', timeStyle: 'short' }) : 'todavía no');
    const draw = () => mount(body, html`<div class="grid g2e">
      <section class="panel"><h2>MantenPro ${st.connected ? html`<span class="pill ok">conectado</span>` : html`<span class="pill mute">sin conectar</span>`}</h2>
        <p class="hint">Conecta Prevenzo con MantenPro (mantenimiento de alumbrado público) para que trabajen juntos:</p>
        <ul class="hint">
          <li>MantenPro ve el semáforo de documentos de cada técnico (por RUT) y no deja asignar a quien tiene un documento obligatorio vencido.</li>
          <li>La AST del turno se firma en la app de terreno de MantenPro y llega aquí, a Charlas y AST, con firmas y GPS.</li>
          <li>Los riesgos que reportan los técnicos llegan como hallazgos, y las horas trabajadas del mes alimentan los índices.</li>
        </ul>
        <form class="form" id="mp-form">
          <label for="mp-site">Obra donde quedan los registros de MantenPro<select id="mp-site" required>
            ${st.sites.map((s) => html`<option value="${s.id}" ${st.site?.id === s.id ? 'selected' : ''}>${s.name}</option>`)}</select></label>
          <div class="actions">
            <button class="btn primary" type="submit">${st.connected ? 'Generar llave nueva' : 'Conectar MantenPro'}</button>
            ${st.connected ? html`<button class="btn" type="button" id="mp-site-save">Guardar obra</button><button class="btn" type="button" id="mp-off">Desconectar</button>` : ''}
          </div>
        </form>
        ${st.connected ? html`<p class="hint">Conectado desde ${ago(st.connected_at)} · último uso: ${ago(st.last_used_at)}.</p>` : ''}
        ${fresh ? html`<div class="panel" style="margin-top:12px;border:2px solid var(--ok, #16a34a)">
          <p><b>Llave para MantenPro</b> — cópiala ahora: por seguridad no se vuelve a mostrar.</p>
          <p class="mono" style="word-break:break-all;user-select:all" id="mp-token">${fresh}</p>
          <div class="actions"><button class="btn primary" type="button" id="mp-copy">Copiar llave</button></div>
          <p class="hint">Pégala en MantenPro → Empresa (menú de la empresa, arriba) → sección «Prevenzo», junto con la dirección ${location.origin}.</p>
        </div>` : ''}
      </section></div>`);
    draw();
    body.onsubmit = async (e) => {
      e.preventDefault();
      if (st.connected && !(await ask('La llave actual deja de funcionar y habrá que pegar la nueva en MantenPro.', { title: '¿Generar una llave nueva?', confirmLabel: 'Generar' }))) return;
      const r = await save($('button[type="submit"]', e.target), () => api.post('/api/integrations/mantenpro/connect', { site_id: $('#mp-site').value }));
      if (r) { fresh = r.token; Object.assign(st, r); draw(); }
    };
    body.onclick = async (e) => {
      if (e.target.id === 'mp-copy') {
        try { await navigator.clipboard.writeText(fresh); toast('Llave copiada.'); } catch { toast('Selecciona la llave y cópiala a mano.'); }
      }
      if (e.target.id === 'mp-site-save') {
        const r = await save(e.target, () => api.put('/api/integrations/mantenpro', { site_id: $('#mp-site').value }), 'Obra guardada.');
        if (r) { Object.assign(st, r); draw(); }
      }
      if (e.target.id === 'mp-off') {
        if (!(await ask('MantenPro dejará de ver los documentos y de enviar AST y hallazgos hasta que lo conectes de nuevo.', { title: '¿Desconectar MantenPro?', confirmLabel: 'Desconectar', danger: true }))) return;
        const r = await save(e.target, () => api.del('/api/integrations/mantenpro'), 'MantenPro desconectado.');
        if (r) { fresh = null; Object.assign(st, r); draw(); }
      }
    };
  },

  async account(body) {
    const prefs = await api.get('/api/me/prefs');
    mount(body, html`<div class="grid g2e">
      <section class="panel"><h2>Mis avisos</h2>
        <form class="form" id="prefs-form">
          <label for="p-phone">Celular para WhatsApp<input id="p-phone" type="tel" value="${prefs.phone ? `+${prefs.phone}` : ''}" placeholder="+56 9 1234 5678"></label>
          <label class="chk"><input type="checkbox" id="p-email" ${prefs.notify_email ? 'checked' : ''}> Recibir avisos por correo (${state.me.email})</label>
          <label class="chk"><input type="checkbox" id="p-wa" ${prefs.notify_whatsapp ? 'checked' : ''}> Recibir avisos por WhatsApp</label>
          <p class="hint">Los avisos siempre quedan también en la campana del menú.</p>
          <button class="btn primary" type="submit">Guardar</button>
        </form></section>
      <section class="panel" id="push-panel"></section>
      <section class="panel" id="tfa"></section>
      <section class="panel"><h2>Cambiar mi contraseña</h2>
        <form class="form" id="pass-form">
          <label for="pw-cur">Contraseña actual<input id="pw-cur" type="password" required autocomplete="current-password"></label>
          <label for="pw-new">Contraseña nueva (mínimo 10 caracteres)<input id="pw-new" type="password" required minlength="10" autocomplete="new-password"></label>
          <button class="btn primary" type="submit">Cambiar contraseña</button>
        </form></section>
      ${can('config.write') ? html`<section class="panel"><h2>Logo para los informes</h2>
        <form class="form" id="logo-form">
          <label for="logo-file">Imagen (PNG o JPG, máximo 500 KB)<input id="logo-file" type="file" accept="image/png,image/jpeg"></label>
          <div class="actions"><button class="btn primary" type="submit">Guardar logo</button><button class="btn" type="button" id="logo-remove">Quitar logo</button></div>
        </form></section>` : ''}</div>`);
    renderTfa($('#tfa', body));
    renderPushPanel($('#push-panel', body));
    body.onsubmit = async (e) => {
      if (e.target.closest('#tfa')) return;
      e.preventDefault();
      const btn = $('button[type="submit"]', e.target);
      if (e.target.id === 'prefs-form') {
        await save(btn, () => api.patch('/api/me/prefs', { phone: $('#p-phone').value, notify_email: $('#p-email').checked, notify_whatsapp: $('#p-wa').checked }), 'Preferencias guardadas.');
      } else if (e.target.id === 'pass-form') {
        await save(btn, async () => { await api.post('/api/auth/password', { current: $('#pw-cur').value, next: $('#pw-new').value }); e.target.reset(); }, 'Contraseña cambiada.');
      } else {
        const file = $('#logo-file').files[0];
        if (!file) { toast('Elige una imagen.', 'err'); return; }
        await save(btn, async () => api.put('/api/config/logo', { data_url: file.type === 'image/png' ? await readFileAsDataUrl(file) : await imageToJpeg(file) }), 'Logo guardado.');
      }
    };
    body.onclick = async (e) => {
      if (e.target.id === 'logo-remove') await save(e.target, () => api.put('/api/config/logo', { data_url: null }), 'Logo quitado.');
    };
  },
};

// Notificaciones push en este dispositivo (llegan con el celular bloqueado).
const PUSH_STATUS = {
  on: ['ok', 'Activadas en este dispositivo'],
  off: ['mute', 'Desactivadas'],
  denied: ['crit', 'Bloqueadas en el navegador'],
  unsupported: ['warn', 'No disponibles aquí'],
};
async function renderPushPanel(el) {
  const status = await pushStatus();
  const [cls, label] = PUSH_STATUS[status];
  mount(el, html`<h2>🔔 Notificaciones en este celular</h2>
    <p><span class="pill ${cls}">${label}</span></p>
    <p class="hint" style="line-height:1.5">${status === 'denied' ? deniedHelpText() : pushHelpText()}</p>
    <div class="actions">
      ${status === 'off' || status === 'denied' ? html`<button class="btn primary" type="button" data-push="on">Activar</button>` : ''}
      ${status === 'on' ? html`<button class="btn primary" type="button" data-push="test">Enviar prueba</button><button class="btn" type="button" data-push="off">Desactivar</button>` : ''}
    </div>
    <p class="hint">Las alertas usan el sonido de notificación del teléfono; con el modo silencio o No molestar activo puede que solo vibre.</p>`);
  el.onclick = async (e) => {
    const b = e.target.closest('[data-push]');
    if (!b) return;
    await busy(b, async () => {
      try {
        if (b.dataset.push === 'on') { await enablePush(); toast('🔔 Notificaciones activadas en este dispositivo.'); }
        if (b.dataset.push === 'off') {
          if (!(await ask('Dejarás de recibir alertas en este dispositivo, incluidas las de emergencia.', { title: '¿Desactivar notificaciones?', confirmLabel: 'Desactivar', danger: true }))) return;
          await disablePush(); toast('Notificaciones desactivadas en este dispositivo.');
        }
        if (b.dataset.push === 'test') {
          const r = await api.post('/api/push/test', {});
          toast(r.sent ? `Prueba enviada a ${r.sent} dispositivo(s). Debería llegar en unos segundos.` : 'No se pudo entregar la prueba. Desactiva y vuelve a activar las notificaciones.', r.sent ? '' : 'err');
        }
      } catch (err) { showError(err); }
    });
    renderPushPanel(el);
  };
}

async function openSiteAccess(userId) {
  let current;
  try { current = (await api.get(`/api/users/${userId}/sites`)).site_ids; } catch (err) { showError(err); return; }
  const drawer = openDrawer(html`${closeButton}<h3>Obras visibles</h3><p class="hint">El mandante solo verá la información de las obras marcadas.</p>
    <form class="form" id="access-form"><div class="pick">${state.sites.map((s) => html`<label><input type="checkbox" value="${s.id}" ${current.includes(s.id) ? 'checked' : ''}> ${s.name}</label>`)}</div>
    <button class="btn primary" type="submit">Guardar</button></form>`);
  $('#access-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    await busy($('button', e.target), async () => {
      try {
        await api.put(`/api/users/${userId}/sites`, { site_ids: [...drawer.querySelectorAll('.pick input:checked')].map((i) => i.value) });
        closeDrawer();
        toast('Acceso actualizado.');
      } catch (err) { showError(err); }
    });
  });
}

// Busca una dirección en OpenStreetMap (Nominatim). Devuelve hasta 5 resultados.
async function geocode(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=cl&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { 'Accept-Language': 'es' }, referrerPolicy: 'strict-origin-when-cross-origin' });
  if (!res.ok) throw new Error('El buscador de direcciones no respondió. Marca el punto en el mapa.');
  return (await res.json()).map((r) => ({ label: r.display_name, lat: Number(r.lat), lon: Number(r.lon) }));
}

// Ubicación de la obra: centra el mapa de riesgo. Se busca la dirección, se usa el GPS o se toca el mapa.
function openSiteLocation(site, onSaved) {
  if (!site) return;
  let point = site.lat !== null && site.lat !== undefined ? { lat: site.lat, lon: site.lon } : null;
  const drawer = openDrawer(html`
    ${closeButton}<h3>Ubicación de la obra</h3><div class="hint">${site.name}</div>
    <form class="form" id="geo-form">
      <label for="geo-q">Buscar dirección<input id="geo-q" value="${site.address ?? ''}" placeholder="Ej. La Negra, Antofagasta"></label>
      <div class="actions"><button class="btn small" type="submit">Buscar</button><button class="btn small" type="button" id="geo-me">Usar mi ubicación actual</button></div>
      <div id="geo-results" class="list"></div>
    </form>
    <p class="hint">Toca el mapa para marcar el centro de la obra.</p>
    <div id="geo-map" class="riskmap" style="height:300px;min-height:0;border:1px solid var(--line);border-radius:6px"></div>
    <p class="hint mono" id="geo-point"></p>
    <div class="actions"><button class="btn primary" type="button" id="geo-save">Guardar ubicación</button><button class="btn" type="button" id="geo-clear">Quitar ubicación</button></div>`);

  const pin = document.createElement('span');
  pin.className = 'tmap-pin crit';
  const geoMap = new TileMap($('#geo-map', drawer), {
    center: point ?? { lat: -23.65, lon: -70.4 }, zoom: point ? 16 : 5,
    onClick: (p) => setPoint(p, false),
  });
  function setPoint(p, recenter = true) {
    point = { lat: Number(p.lat.toFixed(6)), lon: Number(p.lon.toFixed(6)) };
    geoMap.setMarkers([{ ...point, el: pin }]);
    if (recenter) geoMap.setView(point, 16);
    $('#geo-point', drawer).textContent = `Punto: ${point.lat}, ${point.lon}`;
  }
  if (point) setPoint(point);
  else $('#geo-point', drawer).textContent = 'Sin punto marcado.';

  $('#geo-form', drawer).addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = $('#geo-results', drawer);
    await busy($('button[type="submit"]', e.target), async () => {
      try {
        const results = await geocode($('#geo-q', drawer).value);
        mount(box, results.length ? html`${results.map((r, i) => html`<button class="item" type="button" data-geo="${i}"><span class="m">${r.label}</span></button>`)}` : html`<p class="hint">Sin resultados. Marca el punto en el mapa.</p>`);
        box.onclick = (ev) => { const b = ev.target.closest('[data-geo]'); if (b) { setPoint(results[Number(b.dataset.geo)]); box.innerHTML = ''; } };
      } catch (err) { showError(err instanceof TypeError ? new Error('Sin conexión con el buscador. Marca el punto en el mapa.') : err); }
    });
  });
  $('#geo-me', drawer).addEventListener('click', async (e) => {
    await busy(e.target, async () => {
      const p = await getPosition();
      if (p) setPoint(p); else showError(new Error('No se pudo obtener tu ubicación.'));
    });
  });
  const persist = async (button, coords) => {
    if (!(await save(button, () => api.patch(`/api/sites/${site.id}`, coords), 'Ubicación guardada.'))) return;
    geoMap.destroy();
    closeDrawer();
    onSaved();
  };
  $('#geo-save', drawer).addEventListener('click', (e) => { if (!point) { showError(new Error('Marca un punto primero.')); return; } persist(e.target, point); });
  $('#geo-clear', drawer).addEventListener('click', (e) => persist(e.target, { lat: null, lon: null }));
}

// ───────── Verificación en dos pasos (Mi cuenta) ─────────
async function renderTfa(box) {
  const st = await api.get('/api/auth/2fa');
  const codesBox = (codes) => html`<div class="tfa-codes"><b>Guarda estos códigos de respaldo</b> en un lugar seguro (no en el mismo celular). Cada uno sirve una sola vez si pierdes el celular:<ul>${codes.map((c) => html`<li class="mono">${c}</li>`)}</ul>
    <button class="btn small" type="button" data-copy="${codes.join('\n')}">Copiar códigos</button></div>`;
  if (st.enabled) {
    mount(box, html`<h2>Verificación en dos pasos</h2><p><span class="pill ok">Activa</span> Al entrar se pide el código de tu app autenticadora. Te quedan <b>${st.recovery_left}</b> códigos de respaldo.</p>
      <form class="form" id="tfa-off"><label>Contraseña<input name="password" type="password" required autocomplete="current-password"></label><label>Código actual de la app<input name="code" inputmode="numeric" maxlength="6" required></label>
      <div class="btns"><button class="btn" type="submit">Desactivar</button><button class="btn" type="button" id="tfa-rec">Generar nuevos códigos de respaldo</button></div></form><div id="tfa-out"></div>`);
    $('#tfa-off', box).addEventListener('submit', async (e) => { e.preventDefault(); const f = e.target.elements; if (!(await ask('Tu cuenta quedará menos protegida.', { title: '¿Desactivar la verificación en dos pasos?', confirmLabel: 'Desactivar', danger: true }))) return; busy($('button[type=submit]', e.target), async () => { try { await api.post('/api/auth/2fa/disable', { password: f.password.value, code: f.code.value }); toast('Verificación en dos pasos desactivada.'); renderTfa(box); } catch (err) { showError(err); } }); });
    $('#tfa-rec', box).addEventListener('click', (e) => { const f = $('#tfa-off', box).elements; if (!f.password.value) { toast('Escribe tu contraseña para generar códigos nuevos.', 'err'); return; } busy(e.target, async () => { try { const r = await api.post('/api/auth/2fa/recovery', { password: f.password.value }); mount($('#tfa-out', box), codesBox(r.recovery_codes)); } catch (err) { showError(err); } }); });
  } else {
    mount(box, html`<h2>Verificación en dos pasos</h2>${st.required ? html`<div class="banner" role="alert"><span><b>Recomendado para tu cuenta:</b> administras la plataforma, los cobros y los datos de todos los clientes.</span></div>` : ''}
      <p>Además de tu contraseña, al entrar se pedirá un código de 6 dígitos que genera una app en tu celular (Google Authenticator, Microsoft Authenticator o Authy). Si alguien obtiene tu contraseña, igual no podrá entrar.</p>
      <form class="form" id="tfa-on"><label>Tu contraseña, para empezar<input name="password" type="password" required autocomplete="current-password"></label><button class="btn primary" type="submit">Activar</button></form><div id="tfa-out"></div>`);
    $('#tfa-on', box).addEventListener('submit', (e) => {
      e.preventDefault();
      busy($('button', e.target), async () => {
        try {
          const r = await api.post('/api/auth/2fa/setup', { password: e.target.elements.password.value });
          mount($('#tfa-out', box), html`<ol class="tfa-steps"><li>Instala en tu celular Google Authenticator, Microsoft Authenticator o Authy.</li><li>En la app, toca <b>+</b> y <b>escanea este código</b>:</li></ol>
            <div class="tfa-qr">${raw(qrSvg(r.uri))}</div><p class="hint">¿No puedes escanear? Ingresa esta clave a mano: <span class="mono" style="word-break:break-all">${r.secret.replace(/(.{4})/g, '$1 ')}</span></p>
            <form class="form" id="tfa-confirm"><label>3. Escribe el código de 6 dígitos que muestra la app<input name="code" inputmode="numeric" maxlength="6" required autocomplete="one-time-code"></label><button class="btn primary" type="submit">Confirmar y activar</button></form>`);
          $('#tfa-confirm', box).addEventListener('submit', (ev) => {
            ev.preventDefault();
            busy($('button', ev.target), async () => {
              try { const x = await api.post('/api/auth/2fa/enable', { code: ev.target.elements.code.value }); toast('¡Listo! Verificación en dos pasos activada.'); mount(box, html`<h2>Verificación en dos pasos</h2><p><span class="pill ok">Activa</span></p>${codesBox(x.recovery_codes)}<button class="btn primary" type="button" id="tfa-done">Ya los guardé</button>`); $('#tfa-done', box).addEventListener('click', () => renderTfa(box)); } catch (err) { showError(err); }
            });
          });
        } catch (err) { showError(err); }
      });
    });
  }
  // Se asigna (no se suma): renderTfa se vuelve a llamar y no debe duplicar el aviso de copiado.
  box.onclick = async (e) => { const c = e.target.dataset.copy; if (c) { try { await navigator.clipboard.writeText(c); toast('Códigos copiados.'); } catch { toast('Selecciónalos y cópialos a mano.'); } } };
}
