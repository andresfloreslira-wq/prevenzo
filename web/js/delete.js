// Eliminar con alerta previa: muestra qué se va a borrar, advertencias y que se puede recuperar
// durante 30 días desde Configuración → Papelera. Para lo más delicado pide escribir una palabra.
import { api } from './api.js';
import { showError, toast } from './ui.js';
import { html } from './util.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Alerta de confirmación. Devuelve { ok, reason } o null si se cancela.
export function confirmDanger({ title, text = '', items = [], warning = '', blocked = '', confirmLabel = 'Eliminar', typeWord = '', askReason = false, note = '' }) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'danger-dlg';
    dlg.innerHTML = `<form method="dialog" class="dd-box">
      <div class="dd-ico" aria-hidden="true">${blocked ? '⛔' : '🗑️'}</div>
      <h2>${esc(title)}</h2>
      ${text ? `<p class="dd-what">${esc(text)}</p>` : ''}
      ${items.length ? `<div class="dd-list"><b>También se eliminará:</b><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>` : ''}
      ${blocked ? `<div class="dd-warn block">${esc(blocked)}</div>` : ''}
      ${!blocked && warning ? `<div class="dd-warn">⚠️ ${esc(warning)}</div>` : ''}
      ${!blocked && note ? `<p class="dd-note">${esc(note)}</p>` : ''}
      ${!blocked && askReason ? '<label class="dd-l">Motivo (opcional)<input name="reason" maxlength="300" placeholder="Ej.: se subió al trabajador equivocado"></label>' : ''}
      ${!blocked && typeWord ? `<label class="dd-l">Para confirmar escribe <b>${esc(typeWord)}</b><input name="word" autocomplete="off"></label>` : ''}
      <div class="dd-btns"><button value="no" class="btn" type="submit">${blocked ? 'Entendido' : 'Cancelar'}</button>
        ${blocked ? '' : `<button value="yes" class="btn danger-solid" type="submit" ${typeWord ? 'disabled' : ''}>${esc(confirmLabel)}</button>`}</div></form>`;
    document.body.appendChild(dlg);
    const word = dlg.querySelector('[name=word]');
    const yes = dlg.querySelector('button[value=yes]');
    word?.addEventListener('input', () => { yes.disabled = word.value.trim().toLowerCase() !== typeWord.trim().toLowerCase(); });
    dlg.addEventListener('close', () => {
      const ok = dlg.returnValue === 'yes';
      const reason = dlg.querySelector('[name=reason]')?.value.trim() || null;
      dlg.remove();
      resolve(ok ? { ok, reason } : null);
    });
    dlg.showModal();
    (dlg.querySelector('button[value=no]')).focus();
  });
}

// Flujo completo para un registro: consulta qué arrastra, alerta y lo mueve a la papelera.
export async function deleteRecord(entity, id, { onDone } = {}) {
  try {
    const p = await api.get(`/api/trash/preview/${entity}/${encodeURIComponent(id)}`);
    const r = await confirmDanger({
      title: p.blocked ? `No se puede eliminar este ${p.name}` : `¿Eliminar este ${p.name}?`,
      text: p.label, items: [...p.parts, ...p.detached], warning: p.warning, blocked: p.blocked, askReason: true,
      note: `Quedará ${p.keep_days} días en la Papelera (Configuración → Papelera), donde un administrador puede recuperarlo. Después se borra definitivamente.`,
      typeWord: p.warning ? 'ELIMINAR' : '',
    });
    if (!r) return false;
    await api.post(`/api/trash/${entity}/${encodeURIComponent(id)}`, { reason: r.reason });
    toast(`Eliminado. Puedes recuperarlo durante ${p.keep_days} días desde la Papelera.`);
    onDone?.();
    return true;
  } catch (err) { showError(err); return false; }
}

// Botón estándar de eliminar (se conecta con data-del-entity / data-del-id).
export const deleteButton = (entity, id, label = 'Eliminar') => html`<button class="btn small danger-ghost" type="button" data-del-entity="${entity}" data-del-id="${id}" title="${label}">🗑️ ${label}</button>`;

// Conecta todos los botones de eliminar dentro de un contenedor.
export function wireDeletes(container, onDone) {
  container.addEventListener('click', (e) => {
    const b = e.target.closest('[data-del-entity]');
    if (!b || !container.contains(b)) return;
    e.preventDefault(); e.stopPropagation();
    deleteRecord(b.dataset.delEntity, b.dataset.delId, { onDone });
  });
}

// Reemplazos de window.confirm y window.prompt con el diseño de la app (el navegador integrado de la app
// de escritorio y algunos celulares bloquean esas ventanas del navegador sin avisar).
export async function ask(text, { title = '¿Confirmas?', confirmLabel = 'Aceptar', danger = false } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'danger-dlg';
    dlg.innerHTML = `<form method="dialog" class="dd-box"><div class="dd-ico" style="background:${danger ? '#fde8e6' : '#e2f7f0'}" aria-hidden="true">${danger ? '⚠️' : '❔'}</div>
      <h2>${esc(title)}</h2><p class="dd-what" style="font-weight:400;white-space:pre-line">${esc(text)}</p>
      <div class="dd-btns"><button value="no" class="btn" type="submit">Cancelar</button><button value="yes" class="btn ${danger ? 'danger-solid' : 'primary'}" type="submit">${esc(confirmLabel)}</button></div></form>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('close', () => { const ok = dlg.returnValue === 'yes'; dlg.remove(); resolve(ok); });
    dlg.showModal();
    dlg.querySelector('button[value=yes]').focus();
  });
}
export async function askText(label, initial = '', { title = '', confirmLabel = 'Aceptar', type = 'text' } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'danger-dlg';
    dlg.innerHTML = `<form method="dialog" class="dd-box">${title ? `<h2>${esc(title)}</h2>` : ''}
      <label class="dd-l">${esc(label)}<input name="v" type="${esc(type)}" value="${esc(initial ?? '')}" autocomplete="off"></label>
      <div class="dd-btns"><button value="no" class="btn" type="submit" formnovalidate>Cancelar</button><button value="yes" class="btn primary" type="submit">${esc(confirmLabel)}</button></div></form>`;
    document.body.appendChild(dlg);
    const input = dlg.querySelector('input');
    dlg.addEventListener('close', () => { const v = dlg.returnValue === 'yes' ? input.value : null; dlg.remove(); resolve(v); });
    dlg.showModal();
    input.focus(); input.select();
  });
}
