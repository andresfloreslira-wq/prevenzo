// Cargos y permisos (Configuración → Usuarios): el administrador crea perfiles de acceso
// (p. ej. Bodega, Jefe de terreno, RRHH) eligiendo exactamente qué funciones tiene cada uno.
import { $, html, mount } from './util.js';
import { api } from './api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from './ui.js';
import { ask } from './delete.js';

const STYLE = html`<style>
  .cg-list{display:flex;flex-direction:column;gap:8px;margin:12px 0 18px}
  .cg-item{display:flex;gap:10px;align-items:flex-start;justify-content:space-between;border:1px solid var(--line);border-radius:6px;padding:10px 12px}
  .cg-item .t{font-weight:600}
  .cg-item .m{font-size:12px;color:var(--muted)}
  .cg-item .actions{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;flex-shrink:0}
  .cg-tpl{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 4px}
  .cg-group{border:1px solid var(--line);border-radius:6px;margin:0 0 10px;padding:0}
  .cg-group legend{font-weight:600;font-size:13px;padding:0 6px;margin-left:8px}
  .cg-group label{flex-direction:row;align-items:flex-start;gap:10px;padding:7px 10px;border-top:1px solid var(--line);color:var(--fg);font-size:13px;cursor:pointer;font-weight:400}
  .cg-group label:first-of-type{border-top:0}
  .cg-group input{margin-top:2px;flex-shrink:0;width:auto}
  .cg-group .all{float:right;font-size:12px;margin:-2px 8px 0 0;background:none;border:0;color:var(--accent);cursor:pointer;padding:2px}
  .cg-head{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
</style>`;

const groupsOf = (permissions) => {
  const out = new Map();
  for (const p of permissions) {
    if (!out.has(p.group)) out.set(p.group, []);
    out.get(p.group).push(p);
  }
  return [...out];
};

// Abre el panel de cargos. onChange se llama cuando algo cambió (para refrescar la tabla de usuarios).
export async function openCargos(onChange = () => {}, { startNew = false, onCreated = null } = {}) {
  let data;
  try { data = await api.get('/api/cargos'); } catch (err) { showError(err); return; }
  const drawer = openDrawer(html`${closeButton}<div id="cg-body"></div>`);
  const body = $('#cg-body', drawer);
  const label = Object.fromEntries(data.permissions.map((p) => [p.key, p.label]));

  const reload = async () => { data = await api.get('/api/cargos'); onChange(); };

  const showList = () => {
    mount(body, html`${STYLE}<h3>🧩 Cargos y permisos</h3>
      <p class="hint">Un cargo define exactamente qué funciones ve y puede usar una persona. Puedes editar o eliminar todos, también los estándar. El <b>tipo de cuenta</b> de cada cargo define qué avisos recibe (accidentes, emergencias) y, si es cliente externo, que solo vea sus obras.</p>
      <div class="cg-head"><button class="btn primary" type="button" data-new>+ Nuevo cargo</button></div>
      <div class="cg-list">${data.cargos.length ? data.cargos.map((c) => html`<div class="cg-item">
          <span><span class="t">${c.name}</span> ${c.standard ? html`<span class="pill info">estándar</span>` : ''} <span class="pill mute">${c.users_count} usuario(s)</span>
            ${c.description ? html`<br><span class="m">${c.description}</span>` : ''}
            <br><span class="m">Tipo de cuenta: ${data.base_roles?.[c.base_role] ?? c.base_role} · ${c.perms.length} permiso(s): ${c.perms.slice(0, 4).map((k) => label[k] ?? k).join(' · ')}${c.perms.length > 4 ? ' …' : ''}</span></span>
          <span class="actions"><button class="btn small" type="button" data-edit="${c.id}">✏️ Editar</button>
            <button class="btn small danger-ghost" type="button" data-del="${c.id}" aria-label="Eliminar ${c.name}">🗑️</button></span></div>`)
        : html`<p class="hint">Aún no hay cargos. Crea uno o parte de una plantilla.</p>`}</div>
      <h3 style="font-size:15px">Plantillas sugeridas</h3>
      <p class="hint">Se crean solo si las usas; después puedes ajustar sus permisos.</p>
      <div class="cg-tpl">${data.templates.map((t, i) => html`<button class="btn small" type="button" data-tpl="${i}" ${data.cargos.some((c) => c.name.toLowerCase() === t.name.toLowerCase()) ? 'disabled title="Ya existe un cargo con ese nombre"' : ''}>Usar plantilla «${t.name}»</button>`)}</div>`);
  };

  const showForm = (cargo) => {
    const sel = new Set(cargo?.perms ?? []);
    mount(body, html`${STYLE}<p><button class="btn small" type="button" data-back>← Cargos</button></p>
      <h3>${cargo?.id ? `Editar cargo «${cargo.name}»` : 'Nuevo cargo'}</h3>
      <form class="form" id="cg-form">
        <label for="cg-name">Nombre del cargo<input id="cg-name" required maxlength="60" value="${cargo?.name ?? ''}" placeholder="Ej.: Bodega, Jefe de terreno, RRHH"></label>
        <label for="cg-desc">Descripción (opcional)<input id="cg-desc" maxlength="300" value="${cargo?.description ?? ''}"></label>
        <label for="cg-base">Tipo de cuenta<select id="cg-base">${Object.entries(data.base_roles ?? {}).map(([k, v]) => html`<option value="${k}" ${(cargo?.base_role ?? 'supervisor') === k ? 'selected' : ''}>${v}</option>`)}</select></label>
        <p class="hint" style="margin-top:-6px">Define qué avisos recibe (accidentes, emergencias, aprobaciones). "Mandante" es para clientes externos: solo ven sus obras y solo pueden tener permisos de consulta.</p>
        ${cargo?.id ? '' : html`<div><span class="hint">Partir de una plantilla:</span><div class="cg-tpl">${data.templates.map((t, i) => html`<button class="btn small" type="button" data-fill="${i}">${t.name}</button>`)}</div></div>`}
        <div><b style="font-size:14px">Permisos</b> <span class="hint" id="cg-count"></span></div>
        ${groupsOf(data.permissions).map(([g, perms]) => html`<fieldset class="cg-group"><legend>${g}</legend>
          <button class="all" type="button" data-all="${g}">Todos</button>
          ${perms.map((p) => html`<label><input type="checkbox" name="perm" value="${p.key}" data-group="${g}" ${sel.has(p.key) ? 'checked' : ''}> <span>${p.label}${p.key === 'users.admin' ? html` <span class="pill warn">sensible</span>` : ''}${p.key === 'karin.cases' ? html` <span class="pill warn">confidencial</span>` : ''}</span></label>`)}
        </fieldset>`)}
        <button class="btn primary" type="submit">${cargo?.id ? 'Guardar cambios' : 'Crear cargo'}</button>
      </form>`);
    const mand = new Set(data.mandante_perms ?? []);
    const count = () => {
      // Cargo de cliente externo: solo permisos de consulta de mandante.
      const isMand = $('#cg-base', body)?.value === 'mandante';
      for (const i of body.querySelectorAll('input[name=perm]')) { const off = isMand && !mand.has(i.value); i.disabled = off; if (off) i.checked = false; i.closest('label').style.opacity = off ? '.45' : ''; }
      $('#cg-count', body).textContent = `(${body.querySelectorAll('input[name=perm]:checked').length} elegidos)`;
    };
    count();
    body.onchange = count;
    $('#cg-form', body).onsubmit = async (e) => {
      e.preventDefault();
      const payload = {
        name: $('#cg-name', body).value,
        description: $('#cg-desc', body).value,
        perms: [...body.querySelectorAll('input[name=perm]:checked')].map((i) => i.value),
        base_role: $('#cg-base', body).value,
      };
      await busy($('button[type=submit]', body), async () => {
        try {
          const saved = cargo?.id ? await api.put(`/api/cargos/${cargo.id}`, payload) : await api.post('/api/cargos', payload);
          toast(cargo?.id ? 'Cargo actualizado.' : 'Cargo creado.');
          await reload();
          if (!cargo?.id && onCreated) { closeDrawer(); onCreated(saved); return; }
          showList();
        } catch (err) { showError(err); }
      });
    };
  };

  body.onclick = async (e) => {
    const t = (sel) => e.target.closest(sel);
    if (t('[data-back]')) { body.onchange = null; showList(); return; }
    if (t('[data-new]')) { showForm(null); return; }
    const edit = t('[data-edit]');
    if (edit) { showForm(data.cargos.find((c) => c.id === edit.dataset.edit)); return; }
    const fill = t('[data-fill]');
    if (fill) {
      const tpl = data.templates[Number(fill.dataset.fill)];
      const name = $('#cg-name', body);
      if (!name.value.trim()) name.value = tpl.name;
      if (!$('#cg-desc', body).value.trim()) $('#cg-desc', body).value = tpl.description ?? '';
      for (const i of body.querySelectorAll('input[name=perm]')) i.checked = tpl.perms.includes(i.value);
      body.onchange?.();
      return;
    }
    const all = t('[data-all]');
    if (all) {
      const boxes = [...body.querySelectorAll(`input[data-group="${CSS.escape(all.dataset.all)}"]`)];
      const on = !boxes.every((b) => b.checked);
      for (const b of boxes) b.checked = on;
      body.onchange?.();
      return;
    }
    const tpl = t('[data-tpl]');
    if (tpl) {
      const x = data.templates[Number(tpl.dataset.tpl)];
      await busy(tpl, async () => {
        try { await api.post('/api/cargos', x); toast(`Cargo «${x.name}» creado.`); await reload(); showList(); } catch (err) { showError(err); }
      });
      return;
    }
    const del = t('[data-del]');
    if (del) {
      const c = data.cargos.find((x) => x.id === del.dataset.del);
      if (!c.users_count) {
        if (!(await ask('El cargo no está asignado a nadie.', { title: `¿Eliminar el cargo «${c.name}»?`, confirmLabel: 'Eliminar', danger: true }))) return;
        try { await api.del(`/api/cargos/${c.id}`); toast('Cargo eliminado.'); await reload(); showList(); } catch (err) { showError(err); }
        return;
      }
      // Con usuarios: se elige a qué cargo pasan antes de eliminarlo.
      const others = data.cargos.filter((x) => x.id !== c.id);
      mount(body, html`${STYLE}<p><button class="btn small" type="button" data-back>← Cargos</button></p>
        <h3>🗑️ Eliminar el cargo «${c.name}»</h3>
        <p>${c.users_count} usuario(s) tienen este cargo. Elige a qué cargo pasan:</p>
        <form class="form" id="cg-move"><label for="cg-to">Pasan al cargo<select id="cg-to" required>${others.map((x) => html`<option value="${x.id}">${x.name}</option>`)}</select></label>
          <div class="actions"><button class="btn" type="button" data-back>Cancelar</button><button class="btn primary" type="submit" style="background:var(--crit);border-color:var(--crit)">Eliminar y mover usuarios</button></div></form>`);
      $('#cg-move', body).onsubmit = (ev) => {
        ev.preventDefault();
        busy($('button[type=submit]', body), async () => {
          try { const r = await api.del(`/api/cargos/${c.id}?move_to=${encodeURIComponent($('#cg-to', body).value)}`); toast(`Cargo eliminado. ${r.moved} usuario(s) cambiados de cargo.`); await reload(); showList(); } catch (err) { showError(err); }
        });
      };
    }
  };
  if (startNew) showForm(null); else showList();
  return drawer;
}
