// Entrega de EPP con firma desde cualquier pantalla: se elige el técnico (o viene dado), el elemento,
// cantidad, talla y motivo; el trabajador firma en la pantalla y queda con GPS.
import { $, html, todayISO } from './util.js';
import { api } from './api.js';
import { state } from './state.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, startGps, toast } from './ui.js';
import { createSigPad } from './sigpad.js';
import { EPP_MOTIVOS } from './epp-docs.js';

export async function openEppDelivery({ worker = null, onDone = () => {} } = {}) {
  let workers = [];
  if (!worker) {
    try { const r = await api.get('/api/workers'); workers = (r.workers ?? r).filter((w) => w.active !== false); } catch (err) { showError(err); return; }
    if (!workers.length) { toast('Primero agrega trabajadores en Personas.', 'err'); return; }
  }
  let items = state.config.epp_items ?? [];
  try { items = (await api.get('/api/bodega/items')).items; } catch { /* sin bodega: lista simple */ }
  if (!items.length) { toast('Primero agrega los elementos de EPP en Configuración → Documentos y EPP.', 'err'); return; }
  const drawer = openDrawer(html`${closeButton}<h3>🦺 Entregar EPP o ropa</h3>
    <form class="form" id="ed-f">
      ${worker ? html`<p><b>${worker.full_name}</b><br><span class="hint">${worker.rut_fmt ?? ''}${worker.job_title ? ` · ${worker.job_title}` : ''}</span></p>`
        : html`<label for="ed-q">Técnico<input id="ed-q" list="ed-list" placeholder="Escribe nombre o RUT" autocomplete="off" required></label>
          <datalist id="ed-list">${workers.map((w) => html`<option value="${w.full_name} · ${w.rut_fmt ?? ''}"></option>`)}</datalist>`}
      <div class="row2"><label for="ed-item">Artículo<select id="ed-item" required>${[['epp', 'EPP'], ['ropa', 'Ropa de trabajo']].map(([k, l]) => { const g = items.filter((i) => (i.category || 'epp') === k); return g.length ? html`<optgroup label="${l}">${g.map((i) => html`<option value="${i.id}">${i.name}</option>`)}</optgroup>` : ''; })}</select></label>
        <label for="ed-qty">Cantidad<input id="ed-qty" type="number" min="1" max="100" value="1"></label></div>
      <div class="row2"><label for="ed-talla">Talla<input id="ed-talla" maxlength="20" placeholder="De la ficha si la dejas vacía"></label>
        <label for="ed-motivo">Motivo<select id="ed-motivo">${EPP_MOTIVOS.map((m) => html`<option>${m}</option>`)}</select></label></div>
      <div class="field">Firma del trabajador (obligatoria)<div class="sigwrap"><canvas aria-label="Zona de firma"></canvas></div></div>
      <p class="hint gps-line" data-gps role="status">📍 La ubicación GPS se registra al hacer la entrega.</p>
      <p class="hint">Al firmar, el trabajador declara recibir el EPP sin costo y haber sido instruido en su uso (Ley 16.744 art. 68 y DS 594 art. 53).</p>
      <div class="actions"><button class="btn small" type="button" id="ed-clear">Borrar firma</button><button class="btn primary" type="submit">Registrar entrega firmada</button></div>
    </form>`);
  const form = $('#ed-f', drawer);
  const suggest = () => {
    const it = items.find((i) => i.id === $('#ed-item', drawer).value);
    const sz = worker?.sizes && it?.size_kind && it.size_kind !== 'unica' ? worker.sizes[it.size_kind] : null;
    const inp = $('#ed-talla', drawer); if (sz && !inp.dataset.touched) inp.value = sz;
  };
  $('#ed-talla', drawer).addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
  $('#ed-item', drawer).addEventListener('change', suggest); suggest();
  const pad = createSigPad($('canvas', drawer));
  $('#ed-clear', drawer).addEventListener('click', () => pad.clear());
  let gps = null;
  const wake = () => { if (!gps) { gps = startGps(form); gps.paint(); } };
  form.addEventListener('pointerdown', wake);
  form.addEventListener('focusin', wake);
  const pick = () => {
    if (worker) return worker;
    const v = $('#ed-q', drawer).value.trim().toLowerCase();
    return workers.find((w) => `${w.full_name} · ${w.rut_fmt ?? ''}`.toLowerCase() === v)
      ?? workers.find((w) => w.full_name.toLowerCase() === v || String(w.rut_fmt ?? '').toLowerCase() === v)
      ?? (() => { const m = workers.filter((w) => w.full_name.toLowerCase().includes(v) || String(w.rut ?? '').includes(v.replace(/[^0-9k]/g, ''))); return m.length === 1 ? m[0] : null; })();
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const w = pick();
    if (!w) { toast('Elige el técnico de la lista.', 'err'); return; }
    if (pad.isEmpty()) { toast('Falta la firma del trabajador.', 'err'); return; }
    busy($('button[type="submit"]', form), async () => {
      try {
        await api.post(`/api/workers/${w.id}/epp`, { item_id: $('#ed-item', drawer).value, quantity: Number($('#ed-qty', drawer).value), talla: $('#ed-talla', drawer).value.trim() || undefined, motivo: $('#ed-motivo', drawer).value, delivered_on: todayISO(), signature: pad.toDataURL(), ...(gps?.fields() ?? {}) });
        toast(`Entrega firmada registrada para ${w.full_name}.`);
        closeDrawer();
        onDone(w);
      } catch (err) { showError(err); }
    });
  });
}
