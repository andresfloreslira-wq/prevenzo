// Carga masiva de usuarios desde Excel: se revisa la planilla (no crea nada) y luego se crean las cuentas con su correo de bienvenida.
import { $, html, mount, readFileAsDataUrl } from './util.js';
import { api } from './api.js';
import { busy, closeButton, openDrawer, showError, toast } from './ui.js';
import { state } from './state.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PILL = { nuevo: ['ok', 'Nuevo'], existe: ['mute', 'Ya existe'], error: ['crit', 'Corregir'] };

export function openUsersImport(onDone = () => {}) {
  const drawer = openDrawer(html`${closeButton}<h3>Cargar usuarios desde Excel</h3>
    <p class="hint">La planilla necesita una fila de títulos con <b>Nombres</b>, <b>Apellido</b>, <b>Cargo</b> y <b>Email</b> (Teléfono es opcional). El cargo de cada persona debe existir en «Cargos y permisos». Quien ya tiene cuenta no se modifica.</p>
    <div class="form" style="margin-top:8px"><label for="imp-file">Planilla Excel (.xlsx)<input id="imp-file" type="file" accept=".xlsx,${XLSX}"></label></div>
    <div id="imp-out"></div>`);
  drawer.classList.add('wide');
  let dataUrl = null;

  $('#imp-file', drawer).addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { toast('Sube una planilla Excel (.xlsx).', 'err'); return; }
    try {
      dataUrl = (await readFileAsDataUrl(file)).replace(/^data:[^;]*;/, `data:${XLSX};`);
      paint(await api.post('/api/users/import/review', { data_url: dataUrl }));
    } catch (err) { mount($('#imp-out', drawer), ''); showError(err); }
  });

  function paint(r) {
    const c = r.counts;
    const issues = r.list.filter((x) => x.status !== 'nuevo');
    const me = state.me?.full_name ?? '';
    mount($('#imp-out', drawer), html`
      <div class="imp-sum"><div><b>${c.nuevo}</b><span>por crear</span></div><div><b>${c.existe}</b><span>ya tienen cuenta</span></div><div class="${c.error ? 'bad' : ''}"><b>${c.error}</b><span>por corregir</span></div></div>
      ${r.missing_cargos.length ? html`<p class="banner" role="alert" style="margin:10px 0 0">Estos cargos no existen en la empresa: <b>${r.missing_cargos.join(', ')}</b>. Créalos en «Cargos y permisos» y vuelve a subir la planilla; mientras tanto esas personas no se crean.</p>` : ''}
      ${r.cap.over ? html`<p class="banner" role="alert" style="margin:10px 0 0">Tu plan permite ${r.cap.max} usuario(s) activo(s) y ya hay ${r.cap.used}: con esta carga sobran ${r.cap.over}. Pide ampliar el plan antes de crear.</p>` : ''}
      ${issues.length ? html`<details style="margin-top:10px" ${c.error ? 'open' : ''}><summary class="hint" style="cursor:pointer">Ver las ${issues.length} fila(s) que no se crean</summary>
        <div class="tw" style="margin-top:8px"><table style="min-width:0"><thead><tr><th>Fila</th><th>Persona</th><th>Estado</th></tr></thead><tbody>
        ${issues.map((x) => html`<tr><td class="mono">${x.line}</td><td><b>${x.name || '—'}</b><div class="hint">${x.email || 'sin correo'}</div></td><td><span class="pill ${PILL[x.status][0]}">${PILL[x.status][1]}</span><div class="hint">${x.note}</div></td></tr>`)}
        </tbody></table></div></details>` : ''}
      ${c.nuevo && !r.cap.over ? html`<form class="form" id="imp-form">
        <label for="imp-pass">Contraseña inicial para todos (opcional)<input id="imp-pass" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" minlength="10" maxlength="200" placeholder="Vacío = cada persona crea la suya"></label>
        <p class="hint" style="margin-top:-6px">Mínimo 10 caracteres. Va escrita en el correo de cada persona y al entrar se le pide cambiarla. Si la dejas vacía, cada persona recibe un enlace personal para crear su contraseña (lo más seguro).</p>
        <label for="imp-msg">Mensaje de bienvenida<textarea id="imp-msg" required maxlength="1200" style="min-height:120px">Soy ${me}, de ${r.org_name}. Prevenzo es nuestra herramienta de gestión de seguridad: desde tu celular vas a hacer tus checklists y reportar cualquier condición insegura que veas en terreno.

Cualquier duda, escríbeme.</textarea></label>
        <label for="imp-sign">Firma<input id="imp-sign" required maxlength="160" value="${me} · ${r.org_name}"></label>
        ${r.mail_ready ? html`<label class="chk"><input type="checkbox" id="imp-mail" checked> Enviar el correo de bienvenida a cada persona</label>`
          : html`<p class="banner" style="margin:0">El correo de la plataforma no está configurado: las cuentas se crean, pero no sale ningún correo.</p>`}
        <p class="form-error" id="imp-err" role="alert"></p>
        <button class="btn primary" type="submit">Crear ${c.nuevo} usuario(s)${r.mail_ready ? ' y enviar la bienvenida' : ''}</button>
      </form>` : ''}`);
    $('#imp-form', drawer)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#imp-err', drawer);
      err.textContent = '';
      await busy($('button[type="submit"]', e.target), async () => {
        try {
          const res = await api.post('/api/users/import', { data_url: dataUrl, password: $('#imp-pass', drawer).value.trim() || undefined, message: $('#imp-msg', drawer).value, signature: $('#imp-sign', drawer).value, send_email: $('#imp-mail', drawer)?.checked ?? false });
          mount($('#imp-out', drawer), html`<div class="banner ok" role="status" style="margin-top:12px"><span><b>${res.created} usuario(s) creados.</b> ${res.emails ? `Los ${res.emails} correos de bienvenida van saliendo de a uno; tardan un par de minutos en llegar a todos.` : 'No se envió correo de bienvenida.'}${res.skipped ? ` ${res.skipped} ya tenían cuenta y no se tocaron.` : ''}${res.errors ? ` ${res.errors} fila(s) quedaron sin crear.` : ''}</span></div>`);
          $('#imp-file', drawer).value = '';
          toast(`${res.created} usuario(s) creados.`);
          onDone();
        } catch (ex) { err.textContent = ex.message; }
      });
    });
  }
}
