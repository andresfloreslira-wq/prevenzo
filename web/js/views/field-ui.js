// Piezas compartidas de terreno (charlas, AST/ART y permisos): estilos, estados, repositorio de documentos
// archivados y el formulario de "Cambio de sector".
import { $, html, mount, fmtDateTime } from '../util.js';
import { api } from '../api.js';
import { busy, getPosition, showError, toast } from '../ui.js';
import { pageHead } from './shared.js';

export const AST_STATUS = { vigente: 'Vigente', pendiente_autorizacion: 'Pendiente de autorización', autorizada: 'Autorizada', rechazada: 'Rechazada', cerrada: 'Cerrada' };
export const AST_CLASS = { vigente: 'ok', pendiente_autorizacion: 'warn', autorizada: 'ok', rechazada: 'crit', cerrada: 'mute' };

// Estilos propios del módulo (se inyectan una vez; la hoja global la editan otros módulos).
const CSS = `
.fx-banner{border-radius:6px;padding:12px 14px;margin:10px 0 12px;font-weight:600;display:flex;gap:10px;align-items:flex-start}
.fx-banner.warn{background:var(--warn-soft);color:var(--warn);border:2px solid var(--warn)}
.fx-banner.ok{background:var(--ok-soft);color:var(--ok);border:1px solid var(--ok)}
.fx-banner.crit{background:var(--crit-soft);color:var(--crit);border:2px solid var(--crit)}
.fx-banner small{display:block;font-weight:400;margin-top:2px}
.fx-step{border:1px solid var(--line);border-radius:6px;padding:10px;margin:0 0 12px;background:var(--surface)}
.fx-step-h{display:flex;gap:8px;align-items:center;margin-bottom:8px}
.fx-step-h .fx-n{font:700 14px var(--f-mono);color:var(--accent);flex-shrink:0}
.fx-step-h input{flex:1;min-width:0}
.fx-row{border-left:3px solid var(--accent-soft);padding:6px 0 6px 8px;margin:6px 0;display:grid;gap:6px}
.fx-row label{font-size:12px;gap:2px}
.fx-row .fx-row-b{display:flex;justify-content:flex-end}
.fx-suggest{width:100%;margin-top:4px}
.fx-chips{display:flex;flex-wrap:wrap;gap:6px}
.fx-chips label{display:inline-flex;flex-direction:row;align-items:center;gap:4px;border:1px solid var(--line);border-radius:14px;padding:4px 10px;font-size:12px;cursor:pointer;background:var(--surface)}
.fx-chips label:has(input:checked){background:var(--accent);color:var(--accent-fg);border-color:var(--accent)}
.fx-chips input{position:absolute;opacity:0;pointer-events:none}
.fx-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:0 0 14px}
.fx-kpis .panel{padding:10px 12px}
.fx-kpis .v{font:700 26px/1.1 var(--f-display)}
.fx-kpis .l{font-size:12px;color:var(--muted)}
.fx-site{margin-bottom:14px}
.fx-site h3{margin:0 0 6px;display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center}
.fx-alerts{list-style:none;padding:0;margin:6px 0 10px;display:flex;flex-direction:column;gap:4px}
.fx-alerts li{background:var(--warn-soft);color:var(--warn);border-radius:4px;padding:6px 8px;font-size:13px}
.fx-alerts li.crit{background:var(--crit-soft);color:var(--crit)}
.fx-req{list-style:none;padding:0;margin:8px 0;display:flex;flex-direction:column;gap:6px}
.fx-req li{border:1px solid var(--line);border-radius:6px;padding:8px 10px;font-size:13px}
.fx-req li.ok{border-color:var(--ok);background:var(--ok-soft)}
.fx-req li.bad{border-color:var(--crit);background:var(--crit-soft)}
.fx-req li b{display:block}
.fx-req li small{display:block;color:var(--fg);opacity:.85;margin-top:2px}
.fx-sha{font:11px var(--f-mono);overflow-wrap:anywhere;color:var(--muted)}
.fx-count{font-size:11px;color:var(--muted);text-align:right}
.fx-h{margin:14px 0 4px;text-transform:uppercase;letter-spacing:.08em;font-size:12px;color:var(--muted)}
.fx-mini{font-size:12px}
.fx-sec{border:1px dashed var(--line);border-radius:6px;padding:10px;margin:8px 0}
.fx-qa-x{display:grid;gap:6px}
.fx-badge{font:500 10px var(--f-mono);text-transform:uppercase;letter-spacing:.04em;margin-left:6px;padding:1px 6px;border-radius:3px;background:var(--surface-2);color:var(--muted)}
.fx-badge.req{background:var(--crit-soft);color:var(--crit)}
@media (max-width:640px){.fx-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;
export function ensureFieldStyles() {
  if (document.getElementById('fx-styles')) return;
  const st = document.createElement('style');
  st.id = 'fx-styles';
  st.textContent = CSS;
  document.head.appendChild(st);
}

// Formulario de cambio de sector dentro de un contenedor: pide GPS al abrir y envía { sector, note, lat, lon, ... }.
export function locationForm(box, { url, sectors = [], onDone }) {
  let pos = null;
  mount(box, html`<form class="form fx-sec" data-locform>
      <b>Cambio de sector</b><span class="hint">Se informa a prevención y a la supervisión de la obra, con la ubicación GPS del teléfono.</span>
      <label>Nuevo sector o frente de trabajo<input name="sector" required maxlength="200" list="fx-sectors" placeholder="Ej.: Losa nivel 3, eje B"></label>
      <datalist id="fx-sectors">${sectors.map((s) => html`<option value="${s}"></option>`)}</datalist>
      <label>Observación (opcional)<input name="note" maxlength="500" placeholder="Ej.: se revisaron las condiciones del nuevo sector"></label>
      <p class="hint" data-locgps>📍 Buscando ubicación…</p>
      <div class="actions"><button class="btn" type="button" data-loccancel>Cancelar</button><button class="btn primary" type="submit">Informar cambio</button></div>
    </form>`);
  getPosition({ precise: true, timeout: 10000 }).then((p) => { pos = p; const el = $('[data-locgps]', box); if (el) el.textContent = p ? `📍 Ubicación lista${p.accuracy ? ` (±${p.accuracy} m)` : ''}` : '📍 Sin GPS: se informa solo el sector.'; });
  $('[data-loccancel]', box).addEventListener('click', () => { box.innerHTML = ''; });
  $('form', box).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    await busy($('button[type=submit]', f), async () => {
      try {
        await api.post(url, { sector: f.sector.value.trim(), note: f.note.value.trim() || undefined, ...(pos ?? {}) });
        toast('Cambio de sector informado.');
        onDone?.();
      } catch (err) { showError(err); }
    });
  });
}

export const locationList = (rows) => (rows?.length ? html`<h2 class="fx-h">Cambios de sector</h2><ul class="timeline">${rows.map((l) => html`<li><b>${l.sector}</b> · ${fmtDateTime(l.at)} · ${l.by_name ?? ''}
  ${l.note ? html`<br>${l.note}` : ''}<br>${Number.isFinite(l.lat) ? html`<a class="gps-link" href="https://www.google.com/maps?q=${l.lat},${l.lon}" target="_blank" rel="noopener">📍 Ver en mapa</a>${Number.isFinite(l.gps_accuracy) ? html` <span class="hint">±${Math.round(l.gps_accuracy)} m</span>` : ''}` : html`<span class="hint">Sin GPS</span>`}</li>`)}</ul>` : '');

const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// Copias archivadas de un registro (en su detalle).
export const archiveList = (items) => (items?.length ? html`<h2 class="fx-h">Copias en el repositorio</h2><ul class="timeline">${items.map((d) => html`<li><b>${d.event_label}</b> · ${fmtDateTime(d.created_at)} ·
  ${d.in_repository ? html`<span class="pill ok">respaldado</span>` : html`<span class="pill mute">por respaldar</span>`}
  <br><a href="/api/doc-archive/${d.id}/file?inline=1" target="_blank" rel="noopener">Ver</a> · <a href="/api/doc-archive/${d.id}/file">Descargar</a>
  <div class="fx-sha" title="Huella SHA-256">SHA-256 ${d.sha256}</div></li>`)}</ul>` : '');

// Pestaña "Repositorio": documentos terminados con su huella, fecha y estado de respaldo.
const repoFilters = { month: '', entity: '' };
export async function renderRepo(el, { entities, title = 'Repositorio de documentos' }) {
  ensureFieldStyles();
  const labels = { ast: 'AST/ART', charla: 'Charlas de 5 minutos', permit: 'Permisos de trabajo' };
  const params = new URLSearchParams();
  params.set('entity', repoFilters.entity && entities.includes(repoFilters.entity) ? repoFilters.entity : entities.join(','));
  if (repoFilters.month) params.set('month', repoFilters.month);
  const { items } = await api.get(`/api/doc-archive?${params}`);
  mount(el, html`<p class="hint" style="max-width:760px">${title}: ${[entities.includes('charla') ? 'cada charla registrada' : '', entities.includes('ast') ? 'cada AST emitida, autorizada o cerrada' : '', entities.includes('permit') ? 'cada permiso aprobado o cerrado' : ''].filter(Boolean).join(', ')} queda guardado como copia inmutable con sus firmas.
    La huella SHA-256 permite comprobar que el documento no se modificó. Las copias se respaldan automáticamente en el repositorio externo de la empresa cuando está configurado.</p>
    <div class="filters">${entities.length > 1 ? html`<select data-repo="entity" aria-label="Tipo"><option value="">Todos</option>${entities.map((e) => html`<option value="${e}" ${repoFilters.entity === e ? 'selected' : ''}>${labels[e]}</option>`)}</select>` : ''}
      <input data-repo="month" type="month" aria-label="Mes" value="${repoFilters.month}"></div>
    <div class="tw"><table><thead><tr><th>Fecha</th><th>Documento</th><th>Obra</th><th>Huella y respaldo</th><th></th></tr></thead><tbody>
      ${items.map((d) => html`<tr><td class="mono">${fmtDateTime(d.created_at)}</td><td><b>${d.entity_label}</b> · ${d.event_label}<br><span class="hint">${d.label}</span></td><td>${d.site_name ?? ''}</td>
        <td><div class="fx-sha" title="${d.sha256}">${d.sha256.slice(0, 16)}…</div>${d.in_repository ? html`<span class="pill ok">${d.verified ? 'respaldado y verificado' : 'respaldado'}</span>` : html`<span class="pill mute">en el servidor · por respaldar</span>`} <span class="hint">${kb(d.size)}</span></td>
        <td><a class="btn small" href="/api/doc-archive/${d.id}/file?inline=1" target="_blank" rel="noopener">Ver</a> <a class="btn small" href="/api/doc-archive/${d.id}/file">Descargar</a></td></tr>`)}
      ${items.length ? '' : html`<tr><td colspan="5" class="empty">Aún no hay documentos archivados en este filtro.</td></tr>`}
    </tbody></table></div>`);
  el.querySelectorAll('[data-repo]').forEach((i) => i.addEventListener('change', () => { repoFilters[i.dataset.repo] = i.value; renderRepo(el, { entities, title }).catch(showError); }));
}

export { pageHead };
