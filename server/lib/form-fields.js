// Datos que pide un checklist además de sus preguntas (patente, kilometraje, resultado, firma…).
// Se leen del Word de la empresa —por reglas y, si hay IA, revisados por ella— y al descargar el registro
// se escriben de vuelta en el mismo Word, ubicando cada recuadro por su etiqueta.
import { HttpError } from './http.js';
import { analyzeDocx, boxesOf, labelKey, loadDocx, tablesOf } from './docx.js';
import { findAll, textOf } from './xml.js';
import { aiEnabled, askClaude } from './sgi-ai.js';

export const FIELD_TYPES = ['text', 'number', 'textarea', 'select', 'signature'];
const PLACES = ['cell', 'side', 'boxes', 'sign', 'rows'];
const MAX_FIELDS = 30;
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[:*_.]/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (s) => norm(s).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'dato';

// Datos que Prevenzo ya conoce de una inspección: no se le piden a la persona.
const SYSTEM_KEYS = new Set(['evaluador', 'fecha', 'hora', 'empresa', 'lugar', 'responsable', 'comentarios', 'firma']);
// Bloques de control del documento (quién lo elaboró o aprobó): nunca se llenan.
const DOC_CONTROL = /^(elabor[oó]|aprob[oó]|revis[oó]|c[oó]digo|versi[oó]n|vigencia)\b/i;
const PLACEHOLDER = /^[_\s/:.\-]*$/;
const NUMERIC = /kilometr|\bkm\b|horometro|cantidad|temperatura|presion|odometro|litros|\bn° de\b/;
const SIGNER = /conductor|inspector|evaluador|operador|trabajador|ejecut|realiz|responsable de la (inspeccion|tarea)|usuario/;
const OBSERVATION = /observaci|comentari|falla|detalle|descripci|novedad/;

// Limpia la lista de datos de una plantilla (al guardarla).
export function cleanTemplateFields(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, 'Los datos del checklist no son válidos.');
  if (raw.length > MAX_FIELDS) throw new HttpError(400, `Un checklist admite hasta ${MAX_FIELDS} datos.`);
  const seen = new Set();
  return raw.map((f) => {
    const label = clean(f?.label, 80);
    if (!label) throw new HttpError(400, 'Cada dato necesita un nombre.');
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    let k = typeof f.k === 'string' && /^[a-z0-9_]{1,24}$/.test(f.k) ? f.k : slug(label);
    for (let i = 2; seen.has(k); i++) k = `${k.slice(0, 21)}_${i}`;
    seen.add(k);
    const options = type === 'select' ? [...new Set((Array.isArray(f.options) ? f.options : []).map((o) => clean(o, 160)).filter(Boolean))].slice(0, 12) : [];
    if (type === 'select' && options.length < 2) throw new HttpError(400, `«${label}»: agrega al menos dos opciones.`);
    const place = PLACES.includes(f.place) ? f.place : type === 'select' ? 'boxes' : type === 'signature' ? 'sign' : type === 'textarea' ? 'rows' : 'cell';
    return { k, label, type, required: f.required === true, ...(options.length ? { options } : {}), word: clean(f.word, 160) || label, place };
  });
}

// Valida lo que la persona llenó. Devuelve { k: valor } listo para guardar.
export function checkExtra(fields, raw) {
  const out = {};
  for (const f of fields ?? []) {
    let v = raw?.[f.k];
    if (f.type === 'signature') {
      v = typeof v === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= 300000 ? v : '';
    } else if (f.type === 'select') {
      v = f.options.includes(v) ? v : '';
    } else {
      v = f.type === 'textarea' ? String(v ?? '').replace(/[ \t]+/g, ' ').trim().slice(0, 2000) : clean(v, 200);
      if (f.type === 'number' && v && !/^-?\d{1,12}([.,]\d{1,4})?$/.test(v.replace(/[.\s](?=\d{3}\b)/g, ''))) throw new HttpError(400, `«${f.label}» debe ser un número.`);
    }
    if (!v && f.required) throw new HttpError(400, f.type === 'signature' ? `Falta la firma: ${f.label}.` : `Falta completar: ${f.label}.`);
    if (v) out[f.k] = v;
  }
  return out;
}

// Lo que se escribe en el Word (lo usa fillDocx como «guide»): cada dato va al recuadro que lleva su etiqueta.
export function extraDocData(fields, extra, { name, time, notes = [] } = {}) {
  const g = { cells: [], sections: [], signs: [], blocks: [] };
  // Los hallazgos van a un solo recuadro de texto: el de desviaciones u observaciones, o el último.
  const areas = (fields ?? []).filter((f) => f.type === 'textarea');
  const notesTo = areas.find((f) => /desviac|riesgo|observ|hallazgo|comentario/i.test(`${f.label} ${f.word}`)) ?? areas[areas.length - 1];
  for (const f of fields ?? []) {
    const v = extra?.[f.k];
    if (f.type === 'select') { g.sections.push({ all: f.options, on: v ? [v] : [] }); continue; }
    if (f.type === 'signature') { if (v) g.signs.push({ labels: [f.word], name, time, signature: v }); continue; }
    if (f.type === 'textarea') { const text = [v, ...(f === notesTo ? notes : [])].filter(Boolean).join('\n'); if (text) g.blocks.push({ after: f.word, text }); continue; }
    if (v) g.cells.push({ labels: [f.word], value: v, side: f.place === 'side' });
  }
  return g;
}

// ───────────── Lectura del Word ─────────────
const linesOf = (cell) => cell.text.split('\n').map((l) => l.trim()).filter(Boolean);
const typeOf = (label) => (NUMERIC.test(norm(label)) ? 'number' : 'text');
// «PATENTE DEL VEHÍCULO» → «Patente del vehículo»; las siglas cortas (RUT, OT) quedan como están.
const titleCase = (s) => { const t = clean(s, 80); return t === t.toUpperCase() && t.length > 4 ? t.charAt(0) + t.slice(1).toLowerCase() : t; };

// Por reglas: recuadros con etiqueta, grupos de casillas, bloque de firma de quien llena y espacio de observaciones.
export function detectFields(buf) {
  const { root } = loadDocx(buf);
  const analysis = analyzeDocx(buf);
  const tables = tablesOf(root);
  const skipTables = new Set([analysis.checklist?.t, analysis.attendees?.t, analysis.epp_rows?.t].filter((t) => t !== undefined && t !== null));
  const out = [];
  let signed = false;
  const add = (f, ref) => { if (out.length < MAX_FIELDS && !out.some((x) => norm(x.word) === norm(f.word) && x.place === f.place)) out.push({ required: false, ...f, ref }); };

  tables.forEach((table, t) => {
    if (skipTables.has(t)) return;
    table.rows.forEach((row, r) => {
      // Fila de puras casillas (☐ APTO   ☐ NO APTO): una sola pregunta con esas opciones.
      const boxed = row.cells.map((c) => boxesOf(c.node));
      if (table.rows.length === 1 && row.cells.length >= 2 && row.cells.length <= 4 && boxed.every((b, i) => b.length === 1 && norm(row.cells[i].text.replace(/[☐□❑▢◻]/g, '')) === b[0].key)) {
        add({ label: 'Resultado', type: 'select', options: boxed.map((b) => clean(b[0].label, 160)), word: clean(boxed[0][0].label, 160), place: 'boxes' }, `${t}.${r}.0`);
        return;
      }
      row.cells.forEach((cell, c) => {
        const lines = linesOf(cell);
        if (!lines.length || DOC_CONTROL.test(lines[0])) return;
        const boxes = boxed[c];
        // Etiqueta y casillas en el mismo recuadro (TURNO ☐ Día ☐ Noche).
        if (boxes.length >= 2) {
          const head = lines[0].replace(/[☐□❑▢◻].*$/, '').trim();
          if (head && head.length <= 60) add({ label: titleCase(head), type: 'select', options: boxes.map((b) => clean(b.label, 160)), word: clean(boxes[0].label, 160), place: 'boxes' }, `${t}.${r}.${c}`);
          return;
        }
        if (boxes.length) return;
        // Bloque de firma de quien llena el registro (el de revisión o aprobación se firma después, a mano).
        if (/nombre\s*:/i.test(cell.text) && /firma/i.test(cell.text)) {
          if (!signed && (SIGNER.test(norm(lines[0])) || !/revis|supervis|aprob|jefe|prevenci|mandante|cliente/.test(norm(lines[0])))) {
            signed = true;
            add({ label: `Firma ${/conductor/i.test(lines[0]) ? 'del conductor' : 'de quien realiza'}`, type: 'signature', word: clean(lines[0], 160), place: 'sign', required: true }, `${t}.${r}.${c}`);
          }
          return;
        }
        const label = lines[0];
        const key = labelKey(label);
        if ((key && SYSTEM_KEYS.has(key.replace(/_\d+$/, ''))) || label.length > 60 || label.split(/\s+/).length > 9 || /[.?]$/.test(label) || !/[a-záéíóúñ]/i.test(label)) return;
        const blankInside = lines.slice(1).every((l) => PLACEHOLDER.test(l)) && (lines.length > 1 || findAll(cell.node, 'w:p').length > 1);
        const next = row.cells[c + 1];
        const blankSide = lines.length === 1 && next && next.text === '' && next.vmerge !== 'continue' && !labelKey(next.text) && /[:]$|^[A-ZÁÉÍÓÚÑ0-9 /°().,-]+$/.test(label);
        if (blankInside) add({ label: titleCase(label.replace(/\s*:$/, '')), type: typeOf(label), word: clean(label, 160), place: 'cell' }, `${t}.${r}.${c}`);
        else if (blankSide) add({ label: titleCase(label.replace(/\s*:$/, '')), type: typeOf(label), word: clean(label, 160), place: 'side' }, `${t}.${r}.${c}`);
      });
    });
  });

  // Tabla vacía bajo un título de observaciones: texto libre.
  const body = findAll(root, 'w:body')[0];
  let heading = null;
  for (const node of body.children ?? []) {
    if (node.name === 'w:p') { const t = textOf(node).trim(); if (t) heading = t; continue; }
    if (node.name !== 'w:tbl') continue;
    const empty = textOf(node).trim() === '';
    if (empty && heading && OBSERVATION.test(norm(heading)) && heading.length <= 90) add({ label: titleCase(heading.replace(/^\d+[.)]\s*/, '')), type: 'textarea', word: clean(heading, 160), place: 'rows' }, 'obs');
    heading = null;
  }
  const seen = new Set();
  return out.map((f) => { let k = slug(f.label); for (let i = 2; seen.has(k); i++) k = `${slug(f.label).slice(0, 21)}_${i}`; seen.add(k); return { k, ...f }; });
}

// Con IA: revisa lo detectado (nombre claro, tipo, obligatorio), quita lo que no se le pide a la persona y agrega recuadros que faltaron.
async function reviewWithAi(buf, found) {
  const { root } = loadDocx(buf);
  const analysis = analyzeDocx(buf);
  const skip = new Set([analysis.checklist?.t, analysis.attendees?.t].filter((t) => t !== undefined && t !== null));
  const tables = tablesOf(root);
  const grid = tables.map((tb, t) => (skip.has(t) ? `[tabla ${t}: checklist de preguntas, no la revises]` : tb.rows.map((row, r) => row.cells.map((c, i) => `[${t}.${r}.${i}] ${JSON.stringify(c.text.slice(0, 140))}`).join(' | ')).join('\n'))).join('\n').slice(0, 9000);
  const system = 'Eres prevencionista de riesgos en Chile y preparas un formulario digital a partir de un formato Word de inspección. '
    + 'Decide qué datos debe llenar la persona que hace la inspección en terreno, además de las preguntas del checklist. '
    + 'NO incluyas: fecha, hora, nombre de quien inspecciona, empresa, obra o contrato (el sistema los pone solo); bloques de «Elaboró», «Revisó», «Aprobó», código o versión del documento; '
    + 'firmas o nombres de supervisores, jefaturas o prevención que revisan después; textos de instrucciones. '
    + 'Responde SOLO JSON: {"keep":[{"id":0,"label":"nombre corto y claro","type":"text|number|textarea|select|signature","required":true}],"drop":[1],"add":[{"ref":"t.r.c","label":"…","type":"text|number","required":false}]}. '
    + '«keep» y «drop» usan el id de la lista de datos detectados; «add» solo para recuadros con etiqueta y espacio en blanco que falten, con la referencia exacta de la celda.';
  const user = `Datos detectados:\n${found.map((f, i) => `${i}. ${f.label} (${f.type}${f.options ? `: ${f.options.join(' / ')}` : ''}) en ${f.ref}`).join('\n') || '(ninguno)'}\n\nTablas del Word:\n${grid}`;
  const answer = await askClaude(system, [{ role: 'user', content: user }], 1500);
  if (!answer) return null;
  let j;
  try { j = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  const drop = new Set((Array.isArray(j.drop) ? j.drop : []).filter((i) => Number.isInteger(i)));
  const keep = new Map((Array.isArray(j.keep) ? j.keep : []).filter((x) => Number.isInteger(x?.id)).map((x) => [x.id, x]));
  const out = [];
  found.forEach((f, i) => {
    if (drop.has(i) && !keep.has(i)) return;
    const k = keep.get(i);
    // La IA mejora el nombre y el tipo; el lugar del Word y las opciones no cambian.
    const type = k && ['text', 'number'].includes(f.type) && ['text', 'number'].includes(k.type) ? k.type : f.type;
    out.push({ ...f, label: clean(k?.label, 80) || f.label, type, required: k ? k.required === true || f.type === 'signature' : f.required });
  });
  for (const a of Array.isArray(j.add) ? j.add.slice(0, 10) : []) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(a?.ref ?? ''));
    const cell = m && !skip.has(Number(m[1])) ? tables[Number(m[1])]?.rows[Number(m[2])]?.cells[Number(m[3])] : null;
    const first = cell ? linesOf(cell)[0] : null;
    if (!first || first.length > 60 || DOC_CONTROL.test(first) || boxesOf(cell.node).length || /nombre\s*:|firma/i.test(cell.text)) continue;
    const key = labelKey(first);
    if (key && SYSTEM_KEYS.has(key.replace(/_\d+$/, ''))) continue;
    if (out.some((x) => norm(x.word) === norm(first))) continue;
    const next = tables[Number(m[1])].rows[Number(m[2])].cells[Number(m[3]) + 1];
    out.push({ k: slug(a.label || first), label: clean(a.label, 80) || titleCase(first), type: a.type === 'number' ? 'number' : 'text', required: a.required === true, word: clean(first, 160), place: linesOf(cell).length === 1 && next?.text === '' ? 'side' : 'cell', ref: a.ref });
  }
  return out;
}

// Datos que pide el formato: { fields, source: 'reglas' | 'ia' }.
export async function fieldsFromDocx(buf, { ai = true } = {}) {
  let found;
  try { found = detectFields(buf); } catch { return { fields: [], source: 'reglas' }; }
  let source = 'reglas';
  if (ai && aiEnabled()) {
    try { const reviewed = await reviewWithAi(buf, found); if (reviewed) { found = reviewed; source = 'ia'; } } catch { /* sin IA: quedan los detectados por reglas */ }
  }
  return { fields: cleanTemplateFields(found.map(({ ref, ...f }) => f)), source };
}
