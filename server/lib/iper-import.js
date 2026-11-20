// Importación de una matriz IPER desde Excel: reconoce la hoja y la fila de títulos (formato DS 44 típico
// o la planilla que exporta Prevenzo) y convierte cada fila en una fila de la matriz y, opcionalmente,
// en una entrada de la biblioteca de peligros de la AST.
import { readXlsxSheets } from './xlsx-read.js';
import { SCALE } from './iper.js';
import { SUPERSEDES, detectActivities } from './ast-library.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trim()}…` : t; };

// Columnas: la primera coincidencia gana, salvo P/C que se usan dos veces (base y residual).
function mapHeader(header) {
  const h = header.map(norm);
  const find = (re, not) => h.findIndex((x) => re.test(x) && !(not && not.test(x)));
  const all = (re) => h.flatMap((x, i) => (re.test(x) ? [i] : []));
  const P = all(/^(probabilidad|p)\b(?! ?x)/).filter((i) => !/residual/.test(h[i]));
  const C = all(/^(consecuencia|c)\b/).filter((i) => !/residual/.test(h[i]));
  const col = {
    centro: find(/^(centro|obra|faena|lugar|sucursal|instalacion)/),
    process: find(/proceso/),
    activity: find(/tarea|actividad/),
    routine: find(/rutinari/),
    category: find(/categoria/),
    peligro: find(/^peligro/, /examinar/),
    factor: find(/factor/),
    risk: find(/^riesgo$|^riesgo /, /residual|grado|clasificacion|nivel/),
    p: P[0] ?? -1,
    c: C[0] ?? -1,
    rp: find(/p residual|probabilidad residual/) >= 0 ? find(/p residual|probabilidad residual/) : (P[1] ?? -1),
    rc: find(/c residual|consecuencia residual/) >= 0 ? find(/c residual|consecuencia residual/) : (C[1] ?? -1),
    controls: find(/^(medidas? de control|controles?( existentes)?$|medidas? preventivas?)/),
  };
  return col;
}

function findTable(sheets) {
  let best = null;
  for (const s of sheets) {
    s.rows.slice(0, 40).forEach((row, i) => {
      const col = mapHeader(row);
      const score = ['process', 'activity', 'peligro', 'p', 'c', 'controls'].filter((k) => col[k] >= 0).length;
      if (col.peligro >= 0 && col.p >= 0 && col.c >= 0 && (!best || score > best.score)) best = { sheet: s, index: i, col, score };
    });
  }
  return best;
}

const PROB_WORDS = { baja: 1, media: 2, alta: 4 };
const CONS_WORDS = { 'ligeramente danino': 1, danino: 2, 'extremadamente danino': 4 };
function scaleOf(v, words) {
  const t = norm(typeof v === 'object' ? '' : v);
  if (!t) return null;
  const n = Number(t.replace(',', '.'));
  if (SCALE.includes(n)) return n;
  return words[t] ?? null;
}

// Medidas: separadas por viñetas, saltos de línea o punto y coma; el tipo se infiere del texto.
const TYPE_RULES = [
  ['eliminacion', /\b(eliminar|eliminacion|sin tension|desenergiz|corte de energia|trabajo sin tension)/],
  ['sustitucion', /\b(sustitu|reemplaz)/],
  ['ingenieria', /\b(bloqueo|candado|loto|barrera|baranda|resguardo|aislad|puesta a tierra|ventilacion|extraccion|linea de vida|enclavamiento|protecciones? colectiv|cierre perimetral|estabilizador|limitador)/],
  ['epp', /\b(epp|elementos? de proteccion|casco|guantes?|lentes|arnes|careta|respirador|protector auditivo|zapatos? de seguridad|ropa ignifuga|bloqueador|chaleco)/],
];
const typeOf = (t) => { const n = norm(t); return TYPE_RULES.find(([, re]) => re.test(n))?.[0] ?? 'administrativo'; };
export function splitControls(text) {
  const raw = String(text ?? '').replace(/\r/g, '');
  // Con viñetas o saltos de línea se separa por ellos; si es un solo párrafo, por punto y coma.
  const bullets = /\n|(?:^|\s)[*•·▪]\s*\S/.test(raw);
  const parts = raw.split(bullets ? /\n|(?:^|\s)[*•·▪]\s*/ : /;/).map((s) => s.replace(/^[\s*•·▪-]+/, '').trim()).filter((s) => s.length > 2);
  const seen = new Set();
  return parts.filter((p) => { const k = norm(p); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 30).map((p) => ({ type: typeOf(p), text: clip(p, 500) }));
}
const PREVENZO_TYPE = { eliminacion: 'eliminacion', sustitucion: 'sustitucion', ingenieria: 'ingenieria', administrativo: 'administrativo', epp: 'epp' };
function parseControls(text) {
  // La planilla de Prevenzo escribe "Tipo: medida" por línea.
  return splitControls(text).map((c) => {
    const m = /^(eliminacion|sustitucion|ingenieria|administrativo|epp)\s*:\s*(.+)$/.exec(norm(c.text));
    return m ? { type: PREVENZO_TYPE[m[1]], text: clip(c.text.slice(c.text.indexOf(':') + 1), 500) } : c;
  });
}

const cell = (row, i) => (i >= 0 && typeof row[i] !== 'object' ? String(row[i] ?? '').trim() : '');

// Lee la planilla y devuelve las filas normalizadas, las omitidas y los centros encontrados.
export function parseIperWorkbook(buf) {
  let sheets;
  try { sheets = readXlsxSheets(buf); } catch { return { error: 'No pudimos leer la planilla. Súbela en formato Excel (.xlsx); si es .xls, ábrela en Excel y guárdala como .xlsx.' }; }
  const t = findTable(sheets);
  if (!t) return { error: 'No encontramos la matriz en la planilla: debe tener columnas de Peligro, Probabilidad (P) y Consecuencia (C).' };
  const { col } = t;
  const rows = [], skipped = [];
  let last = {};
  for (const r of t.sheet.rows.slice(t.index + 1)) {
    const n = r.rowNumber ?? '?';
    const peligro = cell(r, col.peligro), factor = cell(r, col.factor), riskCol = cell(r, col.risk);
    if (!peligro && !factor && !riskCol) continue;
    const pv = cell(r, col.p), cv = cell(r, col.c);
    // Celdas combinadas: proceso, tarea y centro se arrastran desde la fila anterior.
    const process = cell(r, col.process) || last.process || '';
    const activity = cell(r, col.activity) || last.activity || process;
    const centro = cell(r, col.centro) || last.centro || '';
    last = { process, activity, centro };
    const p = scaleOf(pv, PROB_WORDS), c = scaleOf(cv, CONS_WORDS);
    let hazard, risk;
    if (col.risk >= 0) { hazard = peligro || factor; risk = riskCol || peligro; }
    else if (col.factor >= 0 && factor) { hazard = splitControls(factor).map((x) => x.text.replace(/[.\s]+$/, '')).join('; ') || peligro; risk = peligro; }
    else { hazard = peligro; risk = peligro; }
    if (!process) { skipped.push({ row: n, reason: 'sin proceso' }); continue; }
    if (!p || !c) { skipped.push({ row: n, reason: `P o C fuera de la escala 1-2-4 (${pv || '—'} × ${cv || '—'})` }); continue; }
    const rp = scaleOf(cell(r, col.rp), PROB_WORDS), rc = scaleOf(cell(r, col.rc), CONS_WORDS);
    const routineTxt = norm(cell(r, col.routine));
    rows.push({
      line: n, centro, category: cell(r, col.category),
      process: clip(process, 200), activity: clip(activity, 300),
      routine: routineTxt ? !/^(no|nr)\b/.test(routineTxt) : true,
      hazard: clip(hazard, 300), risk: clip(risk, 300), probability: p, consequence: c,
      controls: parseControls(cell(r, col.controls)),
      residual_probability: rp && rc ? rp : null, residual_consequence: rp && rc ? rc : null,
    });
  }
  const centros = [...rows.reduce((m, r) => m.set(r.centro, (m.get(r.centro) ?? 0) + 1), new Map())].map(([name, count]) => ({ name, count }));
  return { sheet: t.sheet.name, header_row: t.sheet.rows[t.index].rowNumber ?? t.index + 1, rows, skipped, centros };
}

// Entrada de biblioteca de la AST a partir de una fila (sin peligros psicosociales, que no van en la AST).
export function libraryEntry(r) {
  if (/psicosocial/.test(norm(`${r.category} ${r.risk}`))) return null;
  // La actividad sale de la tarea (la más específica); si la tarea no dice nada, del peligro.
  const specific = (list) => { const cov = new Set(list.flatMap((k) => SUPERSEDES[k] ?? [])); return list.filter((k) => !cov.has(k)); };
  let acts = specific(detectActivities(`${r.process} ${r.activity}`));
  if (!acts.length) acts = specific(detectActivities(`${r.hazard} ${r.risk}`));
  const controls = r.controls.map((c) => clip(c.text, 300)).slice(0, 12);
  if (!controls.length) return null;
  return { activity: acts[0] ?? null, hazard: r.hazard, risk: r.risk, controls };
}
