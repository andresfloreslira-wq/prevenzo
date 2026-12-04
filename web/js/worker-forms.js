// Formularios compartidos del trabajador: datos de emergencia, tallas y subida de documentos firmados
// (IRL, ODI, reglamento interno, exámenes…) que quedan en su perfil y se abren como PDF.
import { $, html, todayISO, readFileAsDataUrl } from './util.js';
import { api } from './api.js';
import { busy, closeButton, closeDrawer, openDrawer, showError, toast } from './ui.js';

export const BLOOD = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'No sabe'];
export const SYSTEMS = [['fonasa', 'FONASA'], ['isapre', 'Isapre'], ['capredena', 'CAPREDENA'], ['dipreca', 'DIPRECA'], ['otra', 'Otra']];

// ───── Datos de emergencia ─────
export function emergencyFields(h = {}) {
  const c = [0, 1, 2].map((i) => h.contacts?.[i] ?? { name: '', phone: '', relation: '' });
  return html`<h3 style="margin:8px 0 0">Contactos de emergencia</h3>
    ${c.map((x, i) => html`<div class="row2" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))"><label>Nombre ${i + 1}<input data-c="${i}" data-k="name" value="${x.name}" maxlength="80"></label><label>Parentesco<input data-c="${i}" data-k="relation" value="${x.relation}" maxlength="40" placeholder="Ej: esposa"></label><label>Teléfono<input data-c="${i}" data-k="phone" value="${x.phone}" type="tel" maxlength="30" placeholder="+56 9 …"></label></div>`)}
    <div class="row2"><label>Grupo sanguíneo<select id="hl-blood"><option value="">—</option>${BLOOD.map((b) => html`<option ${h.blood_type === b ? 'selected' : ''}>${b}</option>`)}</select></label>
      <label>Previsión de salud<select id="hl-sys"><option value="">—</option>${SYSTEMS.map(([k, l]) => html`<option value="${k}" ${h.health_system === k ? 'selected' : ''}>${l}</option>`)}</select></label></div>
    <label id="hl-isa-l" ${h.health_system === 'isapre' ? '' : 'hidden'}>¿Qué Isapre?<input id="hl-isa" value="${h.isapre ?? ''}" maxlength="60" placeholder="Ej: Colmena, Banmédica, Consalud"></label>
    <label>Alergias<input id="hl-all" value="${h.allergies ?? ''}" maxlength="300" placeholder="Ej: penicilina, picadura de abeja"></label>
    <label>Otras condiciones de salud o medicamentos (opcional)<input id="hl-notes" value="${h.medical_notes ?? ''}" maxlength="500" placeholder="Ej: diabético, usa inhalador"></label>
    <label>Centro de derivación preferido (opcional)<input id="hl-center" value="${h.emergency_center ?? ''}" maxlength="160" placeholder="Ej: Clínica Alemana Temuco"></label>`;
}
export function bindEmergency(root) {
  $('#hl-sys', root)?.addEventListener('change', (e) => { $('#hl-isa-l', root).hidden = e.target.value !== 'isapre'; });
}
export function readEmergency(root) {
  const contacts = [0, 1, 2].map((i) => Object.fromEntries(['name', 'relation', 'phone'].map((k) => [k, root.querySelector(`[data-c="${i}"][data-k="${k}"]`).value.trim()])));
  return { contacts, blood_type: $('#hl-blood', root).value || null, health_system: $('#hl-sys', root).value || null, isapre: $('#hl-isa', root).value.trim() || null,
    allergies: $('#hl-all', root).value.trim() || null, medical_notes: $('#hl-notes', root).value.trim() || null, emergency_center: $('#hl-center', root).value.trim() || null };
}
export const hasEmergency = (h) => h.contacts.some((c) => c.name || c.phone) || ['blood_type', 'health_system', 'allergies', 'medical_notes', 'emergency_center'].some((k) => h[k]);

// ───── Tallas ─────
export const sizeFields = (kinds, sizes = {}) => html`<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px">
  ${Object.entries(kinds ?? {}).map(([k, l]) => html`<label>${l}<input data-sz="${k}" value="${sizes[k] ?? ''}" maxlength="12" style="text-transform:uppercase" placeholder="${k === 'calzado' ? 'Ej: 42' : k === 'pantalon' ? 'Ej: 44' : 'Ej: L'}"></label>`)}</div>`;
export const readSizes = (root) => Object.fromEntries([...root.querySelectorAll('[data-sz]')].map((x) => [x.dataset.sz, x.value.trim()]).filter(([, v]) => v));

// ───── Documentos firmados ─────
// Sugeridos que la empresa puede no tener creados aún (se crean al subir el primero).
const SUGGESTED = [
  ['IRL (Información de Riesgos Laborales)', false], ['ODI (Obligación de Informar)', false], ['Reglamento Interno (RIOHS) firmado', false],
  ['Contrato de trabajo', false], ['Examen ocupacional', true], ['Examen preocupacional', true], ['Certificado de capacitación', false],
];
const VIGENCIAS = [['6 meses', 6], ['1 año', 12], ['2 años', 24], ['3 años', 36]];
const isExam = (name) => /examen|audiometr|espirometr|psicosensot|altura/i.test(name ?? '');
const addMonths = (iso, m) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };

// Fotos del documento en papel → JPEG legible (se juntan en un PDF en el servidor).
async function pageJpeg(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1700 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.8);
}

// PDF pesados (escaneos de CamScanner, etc.): se comprimen en el propio equipo antes de subir.
// Cada página se dibuja con pdf.js y se guarda como JPEG liviano; el servidor arma un PDF nuevo.
const PDF_DIRECT_BYTES = 4 * 1024 * 1024;
const MAX_UPLOAD_CHARS = 12.5 * 1024 * 1024;
async function pdfToPages(file, onProgress = () => {}) {
  const pdfjs = await import('/vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.js';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  if (doc.numPages > 40) throw new Error(`El PDF tiene ${doc.numPages} páginas; el máximo es 40. Divídelo en partes.`);
  const render = async (side, quality) => {
    const out = [];
    for (let i = 1; i <= doc.numPages; i += 1) {
      onProgress(i, doc.numPages);
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, side / Math.max(base.width, base.height)) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      out.push(canvas.toDataURL('image/jpeg', quality));
      page.cleanup();
    }
    return out;
  };
  let pages = await render(1700, 0.75);
  if (pages.reduce((n, p) => n + p.length, 0) > MAX_UPLOAD_CHARS) pages = await render(1300, 0.6);
  try { await task.destroy(); } catch { /* liberar memoria es opcional */ }
  return pages;
}

export async function openDocUpload({ worker, docTypes = null, typeId = null, onDone = () => {} }) {
  let types = docTypes;
  if (!types) { try { types = (await api.get('/api/config')).doc_types; } catch (err) { showError(err); return; } }
  const have = new Set(types.map((t) => t.name.toLowerCase()));
  const extra = SUGGESTED.filter(([n]) => !have.has(n.toLowerCase()));
  const d = openDrawer(html`${closeButton}<h3>⬆️ Subir documento</h3>
    <p class="hint" style="margin-top:0"><b>${worker.full_name}</b>${worker.rut_fmt ? ` · ${worker.rut_fmt}` : ''}</p>
    <form class="form" id="du-f">
      <label>Documento<select id="du-type" required>
        <optgroup label="Documentos de la empresa">${types.map((t) => html`<option value="t:${t.id}" data-exp="${t.expires ? 1 : 0}">${t.name}${t.required ? ' (obligatorio)' : ''}</option>`)}</optgroup>
        ${extra.length ? html`<optgroup label="Agregar nuevo">${extra.map(([n, exp]) => html`<option value="n:${n}" data-exp="${exp ? 1 : 0}">${n}</option>`)}</optgroup>` : ''}
        <option value="otro">Otro documento…</option></select></label>
      <label id="du-other-l" hidden>Nombre del documento<input id="du-other" maxlength="120" placeholder="Ej: Procedimiento de trabajo seguro firmado"></label>
      <div class="field">Archivo
        <div class="actions" style="flex-wrap:wrap;margin-top:4px">
          <label class="btn small" style="cursor:pointer">📄 Elegir PDF o fotos<input id="du-file" type="file" accept="application/pdf,image/*" multiple hidden></label>
          <label class="btn small" style="cursor:pointer">📷 Fotografiar páginas<input id="du-cam" type="file" accept="image/*" capture="environment" multiple hidden></label>
        </div>
        <div class="dz dz-big" data-dz-for="du-file" id="du-drop"><span class="dz-ic" aria-hidden="true">📄</span><span class="dz-t"><b>Arrastra el PDF o las fotos aquí</b><small>o usa los botones de arriba · las fotos se juntan en un solo PDF</small></span></div>
        <p class="hint" id="du-files" role="status"></p></div>
      <div class="row2"><label>Fecha del documento<input id="du-issued" type="date" value="${todayISO()}"></label>
        <label>Vigente hasta<input id="du-exp" type="date"></label></div>
      <div id="du-vig" class="actions" style="flex-wrap:wrap;margin-top:-6px"><span class="hint">Vigencia:</span>${VIGENCIAS.map(([l, m]) => html`<button class="btn small" type="button" data-vig="${m}">${l}</button>`)}<button class="btn small" type="button" data-vig="0">No vence</button></div>
      <label class="check"><input type="checkbox" id="du-signed" checked> <span>Firmado por el trabajador</span></label>
      <label>Nota (opcional)<input id="du-note" maxlength="300" placeholder="Ej: entregado en inducción; examen de altura física"></label>
      <button class="btn primary" type="submit">Guardar documento</button></form>`);
  let pages = []; let pdf = null;
  const sel = $('#du-type', d);
  if (typeId && sel.querySelector(`option[value="t:${typeId}"]`)) sel.value = `t:${typeId}`;
  const syncType = () => {
    const opt = sel.selectedOptions[0];
    $('#du-other-l', d).hidden = sel.value !== 'otro';
    const name = sel.value === 'otro' ? $('#du-other', d).value : opt?.textContent;
    const exp = opt?.dataset.exp === '1' || isExam(name);
    $('#du-exp', d).required = opt?.dataset.exp === '1';
    $('#du-vig', d).style.display = exp ? '' : 'none';
    // Exámenes: vigencia de 1 año por defecto (se puede cambiar).
    if (isExam(name) && !$('#du-exp', d).value) $('#du-exp', d).value = addMonths($('#du-issued', d).value || todayISO(), 12);
  };
  sel.addEventListener('change', syncType); $('#du-other', d).addEventListener('input', syncType); syncType();
  d.addEventListener('click', (e) => {
    const v = e.target.closest('[data-vig]'); if (!v) return;
    const m = Number(v.dataset.vig);
    $('#du-exp', d).value = m ? addMonths($('#du-issued', d).value || todayISO(), m) : '';
  });
  const pick = async (files, append) => {
    const list = [...files];
    if (!list.length) return;
    const p = list.find((f) => f.type === 'application/pdf');
    if (p) { pdf = p; pages = []; } else { pdf = null; pages = append ? [...pages, ...list] : list; }
    $('#du-files', d).textContent = pdf ? `📄 ${pdf.name} (${(pdf.size / 1048576).toFixed(1)} MB)${pdf.size > PDF_DIRECT_BYTES ? ' · se comprimirá al guardar' : ''}` : `📷 ${pages.length} página(s) lista(s). ${append ? 'Puedes fotografiar más.' : ''}`;
  };
  $('#du-file', d).addEventListener('change', (e) => { pick(e.target.files, false); $('#du-drop', d)?.classList.toggle('dz-has', Boolean(e.target.files.length)); });
  $('#du-cam', d).addEventListener('change', (e) => pick(e.target.files, true));
  $('#du-f', d).addEventListener('submit', (e) => {
    e.preventDefault();
    if (!pdf && !pages.length) { toast('Elige el PDF o fotografía las páginas.', 'err'); return; }
    if (sel.value === 'otro' && !$('#du-other', d).value.trim()) { toast('Escribe el nombre del documento.', 'err'); return; }
    busy(e.submitter ?? $('button[type=submit]', d), async () => {
      try {
        const body = {
          ...(sel.value.startsWith('t:') ? { type_id: sel.value.slice(2) } : { new_type: sel.value === 'otro' ? $('#du-other', d).value.trim() : sel.value.slice(2) }),
          issued_on: $('#du-issued', d).value || undefined, expires_on: $('#du-exp', d).value || undefined,
          signed: $('#du-signed', d).checked, note: $('#du-note', d).value.trim() || undefined,
        };
        const status = $('#du-files', d);
        if (pdf && pdf.size <= PDF_DIRECT_BYTES) body.file = await readFileAsDataUrl(pdf);
        else if (pdf) {
          try {
            body.pages = await pdfToPages(pdf, (i, n) => { status.textContent = `🗜️ Comprimiendo el PDF: página ${i} de ${n}…`; });
          } catch (err) {
            if (/páginas/.test(err.message)) throw err;
            if (pdf.size > 8 * 1024 * 1024) throw new Error(`El PDF pesa ${(pdf.size / 1048576).toFixed(1)} MB y no se pudo comprimir en este equipo. Prueba fotografiando las páginas.`);
            body.file = await readFileAsDataUrl(pdf);
          }
          const kb = Math.round(body.pages ? body.pages.reduce((n, p) => n + p.length * 0.75, 0) / 1024 : pdf.size / 1024);
          status.textContent = `🗜️ PDF comprimido: ${(pdf.size / 1048576).toFixed(1)} MB → ${(kb / 1024).toFixed(1)} MB. Subiendo…`;
        } else {
          status.textContent = `📷 Preparando ${pages.length} página(s)…`;
          body.pages = await Promise.all(pages.map(pageJpeg));
          if (body.pages.reduce((n, p) => n + p.length, 0) > MAX_UPLOAD_CHARS) throw new Error('Son demasiadas fotos para un solo documento. Súbelo en dos partes.');
        }
        const prog = (e) => { status.textContent = `⬆️ Subiendo: parte ${e.detail.done} de ${e.detail.total}…`; };
        window.addEventListener('hseq:upload-progress', prog);
        try { await api.post(`/api/workers/${worker.id}/documents`, body); } finally { window.removeEventListener('hseq:upload-progress', prog); }
        toast('Documento guardado en el perfil.');
        closeDrawer();
        onDone();
      } catch (err) { showError(err); }
    });
  });
}
