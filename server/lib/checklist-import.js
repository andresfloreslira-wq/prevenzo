// Crear un checklist de inspección desde un Word (.docx): lee las preguntas del documento y propone la plantilla.
// Orden: 1) tabla con columnas de respuesta (SI/NO/NA, Cumple/No cumple, B/M…); 2) lista numerada o con viñetas;
// 3) si nada de eso funciona y la IA está activa, se le pide a la IA. Nada se guarda: el usuario revisa y guarda.
import { analyzeDocx, loadDocx, tablesOf } from './docx.js';
import { findAll, kid, textOf } from './xml.js';
import { aiEnabled, askClaude } from './sgi-ai.js';

const MAX_ITEMS = 100;
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[:*_.]/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/^\s*(\d{1,3}(\.\d{1,2})+\.?\s+|\d{1,3}[.)\-–]\s*|[•\-–▪●○■□✓✔·*]\s+|[a-z][.)]\s+)/i, '').trim();

// Encabezados de columnas de respuesta.
const ANSWER = new Set(['si', 'no', 'n/a', 'na', 'n a', 'no aplica', 'cumple', 'no cumple', 'c', 'nc', 'n c', 'b', 'm', 'r', 'bueno', 'malo', 'regular',
  'ok', 'conforme', 'no conforme', 'aplica', 'cumplimiento', 'estado', 'sí', 'x', 'nok', 'deficiente', 'observado', 'bien', 'mal', 'si/no', 'si / no', 'si no']);
const isAnswer = (t) => ANSWER.has(norm(t));
// Filas de datos del formulario (no son preguntas).
// Etiquetas que empiezan así son datos del formulario; las otras solo si son la palabra sola (un "Equipo de soldadura…" sí es pregunta).
const FIELD_START = /^(nombre|fecha|firma|rut|cargo|hora|inspector|evaluador|observacion|observaciones|comentarios?|hallazgos?|acuerdos?|total|codigo|version|pagina|revisado|aprobado|elaborado|patente|turno)\b/;
const FIELD_WORD = /^(empresa|obra|faena|lugar|area|supervisor|responsable|n°|nro|numero|n|item|items|aspectos?( a (verificar|evaluar|revisar))?|descripcion|preguntas?|criterios?|elementos?( a (verificar|revisar))?|verificacion|puntos?( a (verificar|revisar))?|equipo|marca|modelo|actividad|tarea|contrato|cliente|ubicacion|si|no|na)$/;
const isFieldLabel = (t) => {
  const n = norm(t);
  return !n || /^\d+$/.test(n) || FIELD_WORD.test(n) || (n.length <= 40 && FIELD_START.test(n) && !/\?/.test(t)) || /:\s*$/.test(String(t).trim());
};
// Criticidad sugerida (se puede cambiar al revisar).
const CRITICAL_RX = /altura|arnes|linea de vida|bloqueo|loto|energiz|electric|tension|izaje|grua|eslinga|confinad|oxigeno|gases?|explosi|inflamab|caliente|soldadura|excavacion|zanja|atrapamiento|aplastamiento|caida|extintor|freno|airbag|cinturon/;
const LIGHT_RX = /orden y aseo|aseo|limpi|senaletica|rotulad|archivad|registro|carpeta|fecha de|firmad/;
const severityOf = (t) => { const n = norm(t); return CRITICAL_RX.test(n) ? 'critico' : LIGHT_RX.test(n) ? 'leve' : 'grave'; };

// 1) Tablas: busca filas de encabezado con 2+ columnas de respuesta y toma, en las filas siguientes, la celda con la pregunta.
function fromTables(tables) {
  const items = [];
  let prevLayout = null; // tablas que siguen en la página siguiente sin repetir el encabezado
  for (const table of tables) {
    let layout = null;
    let start = 0;
    for (let r = 0; r < table.rows.length && !layout; r++) {
      const cells = table.rows[r].cells;
      const ans = cells.filter((c) => isAnswer(c.text));
      if (ans.length >= 2 || (ans.length === 1 && /si\s*\/?\s*no|cumple/.test(norm(ans[0].text)))) {
        layout = { firstAnswer: Math.min(...ans.map((c) => c.gridStart)), cols: cells.length };
        start = r + 1;
      }
    }
    if (!layout && prevLayout && table.rows[0]?.cells.length === prevLayout.cols) { layout = prevLayout; start = 0; }
    if (!layout) { prevLayout = null; continue; }
    // Columna de la pregunta: antes de las respuestas, la que más texto junta.
    const score = new Map();
    for (let r = start; r < table.rows.length; r++) {
      for (const c of table.rows[r].cells) if (c.gridStart < layout.firstAnswer && c.text && !/^\d+([.,]\d+)?$/.test(c.text.trim())) score.set(c.gridStart, (score.get(c.gridStart) ?? 0) + c.text.length);
    }
    const qCol = [...score.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (qCol === undefined) continue;
    for (let r = start; r < table.rows.length; r++) {
      const row = table.rows[r];
      const q = row.cells.find((c) => c.gridStart === qCol) ?? row.cells.find((c) => c.gridStart <= qCol && c.gridStart + c.span > qCol);
      if (!q || q.vmerge === 'continue') continue;
      // Fila de sección: una sola celda que cruza las columnas de respuesta.
      if (q.gridStart + q.span > layout.firstAnswer) continue;
      if (row.cells.filter((c) => isAnswer(c.text)).length >= 2) continue; // encabezado repetido
      const text = clean(q.text);
      if (text.length < 4 || isFieldLabel(text)) continue;
      items.push(text);
    }
    prevLayout = layout;
  }
  return items;
}

// 2) Párrafos fuera de tablas: listas numeradas o con viñetas, o preguntas (¿…?).
function fromParagraphs(root) {
  const body = findAll(root, 'w:body')[0];
  const items = [];
  for (const p of (body?.children ?? []).filter((c) => c.name === 'w:p')) {
    const raw = textOf(p).trim();
    if (!raw) continue;
    const numbered = Boolean(kid(kid(p, 'w:pPr'), 'w:numPr'));
    const marked = /^\s*(\d{1,3}(\.\d{1,2})*[.)\-–]?\s+|[•\-–▪●○■□✓✔·*]\s+|[a-z][.)]\s+)/i.test(raw) || /^¿.+\?$/.test(raw);
    if (!numbered && !marked) continue;
    const text = clean(raw);
    if (text.length >= 6 && text.length <= 300 && !isFieldLabel(text)) items.push(text);
  }
  return items;
}

// Nombre: título del encabezado o primer párrafo que parezca título; si no, el nombre del archivo.
function titleOf(root, analysis, filename) {
  const looks = (t) => /check\s*-?\s*list|lista de (verificacion|chequeo|cotejo)|inspeccion|chequeo|pre-?uso|revision|control/.test(norm(t));
  if (analysis?.title && looks(analysis.title)) return analysis.title;
  const body = findAll(root, 'w:body')[0];
  const firstLines = [];
  for (const n of findAll(body, 'w:p')) {
    const t = textOf(n).replace(/\s+/g, ' ').trim();
    if (t) firstLines.push(t);
    if (firstLines.length >= 12) break;
  }
  const hit = firstLines.find((t) => t.length <= 120 && looks(t));
  if (hit) return hit;
  if (analysis?.title) return analysis.title;
  return String(filename ?? '').replace(/\.docx$/i, '').replace(/[_]+/g, ' ').trim() || 'Checklist';
}

// Quita del título los datos de control del encabezado (código, versión, fecha, página).
const cleanTitle = (t) => String(t ?? '').replace(/\s+/g, ' ').split(/\s*\b(?:c[oó]digo|versi[oó]n|fecha|p[aá]gina|revisi[oó]n|rev\.?)\s*(?:n[°º]\s*)?[:.]/i)[0].replace(/[\s:·|\-–]+$/, '').trim();

function finish(name, texts, source) {
  const seen = new Set();
  const uniq = texts.map((t) => t.slice(0, 300)).filter((t) => { const k = norm(t); if (seen.has(k)) return false; seen.add(k); return true; });
  return {
    name: (cleanTitle(name) || String(name).replace(/\s+/g, ' ').trim()).slice(0, 120),
    items: uniq.slice(0, MAX_ITEMS).map((text) => ({ text, severity: severityOf(text) })),
    source,
    truncated: uniq.length > MAX_ITEMS ? uniq.length : 0,
  };
}

// 3) IA: con el texto del documento propone las preguntas.
async function fromAi(root, name) {
  const text = textOf(findAll(root, 'w:body')[0]).replace(/\n{2,}/g, '\n').slice(0, 14000);
  const system = 'Eres prevencionista de riesgos. Del texto de un formulario Word extrae SOLO las preguntas o puntos a verificar de un checklist de inspección (no los datos del encabezado como fecha, nombre, firma u observaciones). Responde SOLO JSON: {"name":"nombre del checklist","items":["pregunta 1","pregunta 2"]}. Conserva la redacción original y el orden.';
  const out = await askClaude(system, [{ role: 'user', content: `Nombre sugerido: ${name}\n\nTexto del documento:\n${text}` }], 4000);
  if (!out) return null;
  try {
    const j = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
    const items = (Array.isArray(j.items) ? j.items : []).map((x) => clean(typeof x === 'string' ? x : x?.text)).filter((t) => t.length >= 4);
    return items.length ? { name: typeof j.name === 'string' && j.name.trim() ? j.name : name, items } : null;
  } catch { return null; }
}

export async function checklistFromDocx(buf, filename) {
  const { root } = loadDocx(buf);
  let analysis = null;
  try { analysis = analyzeDocx(buf); } catch { /* sin encabezado legible */ }
  const name = titleOf(root, analysis, filename);
  const tables = tablesOf(root);
  const byTable = fromTables(tables);
  if (byTable.length >= 2) return finish(name, byTable, 'tabla');
  // Formato SI/NO estricto que ya usa "Formatos" (por si la tabla tiene una forma que la búsqueda general no tomó).
  if (analysis?.checklist?.items?.length >= 2) return finish(name, analysis.checklist.items.map((i) => clean(i.text)), 'tabla');
  const byList = fromParagraphs(root);
  if (byList.length >= 2) return finish(name, byList, 'lista');
  if (aiEnabled()) {
    const ai = await fromAi(root, name);
    if (ai) return finish(ai.name, ai.items, 'ia');
  }
  return finish(name, [...byTable, ...byList], 'ninguna');
}
