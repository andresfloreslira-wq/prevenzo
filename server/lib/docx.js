// Formatos Word (.docx) de cada empresa: detecta qué rellenar y genera el documento lleno
// sobre el archivo original (mismo logo, código, tablas y estilos).
import { unzip, zip } from './zip.js';
import { attr, clone, el, escText, findAll, kid, kids, parseXml, serializeXml, textOf, txt } from './xml.js';

const DOC = 'word/document.xml';

export function loadDocx(buf) {
  let files;
  try { files = unzip(buf); } catch { throw new Error('El archivo no es un Word (.docx) válido.'); }
  if (!files.has(DOC)) throw new Error('El archivo no es un Word (.docx) válido.');
  return { files, root: parseXml(files.get(DOC).toString('utf8')) };
}

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[:*_.]/g, ' ').replace(/\s+/g, ' ').trim();

// ───────────── Estructura de tablas ─────────────
// Solo tablas del cuerpo (no anidadas). Cada celda conoce su columna de la grilla, para ubicar "la celda de abajo".
export function tablesOf(root) {
  const body = findAll(root, 'w:body')[0];
  const tables = [];
  const visit = (node) => {
    for (const c of node.children ?? []) {
      if (c.name === 'w:tbl') tables.push(c);
      else if (c.name && c.name !== 'w:tbl') visit(c);
    }
  };
  visit(body);
  return tables.map((tbl) => ({
    node: tbl,
    rows: kids(tbl, 'w:tr').map((tr) => {
      let grid = 0;
      return {
        node: tr,
        cells: kids(tr, 'w:tc').map((tc) => {
          const pr = kid(tc, 'w:tcPr');
          const span = Number(attr(kid(pr, 'w:gridSpan'), 'w:val') ?? 1);
          const vm = kid(pr, 'w:vMerge');
          const cell = {
            node: tc, text: textOf(tc).trim(), gridStart: grid, span,
            vmerge: vm ? (attr(vm, 'w:val') === 'restart' ? 'restart' : 'continue') : null,
            width: Number(attr(kid(pr, 'w:tcW'), 'w:w') ?? 0),
          };
          grid += span;
          return cell;
        }),
      };
    }),
  }));
}

// ───────────── Detección de campos ─────────────
export const FIELD_DEFS = {
  fecha: { label: 'Fecha', synonyms: ['fecha', 'fecha observacion', 'fecha de inspeccion', 'fecha realizacion'] },
  relator: { label: 'Relator', synonyms: ['nombre relator', 'relator', 'expositor', 'instructor', 'nombre del relator'] },
  lugar: { label: 'Lugar o contrato', synonyms: ['lugar y/o contrato', 'lugar', 'contrato', 'area/contrato', 'area / contrato', 'ubicacion de la tarea', 'ubicacion', 'cliente / lugar', 'obra', 'faena'] },
  temas: { label: 'Temas tratados', synonyms: ['temas', 'tema', 'temas tratados', 'contenido', 'descripcion de la tarea', 'descripcion de la actividad'] },
  duracion: { label: 'Duración', synonyms: ['duracion', 'duracion (hrs)', 'horas'] },
  total_participantes: { label: 'Total de participantes', synonyms: ['total de participantes', 'total participantes', 'n° participantes', 'n° personas observadas'] },
  total_hhc: { label: 'Total horas hombre', synonyms: ['total hhc', 'hhc', 'total hh', 'horas hombre'] },
  evaluador: { label: 'Evaluador / inspector', synonyms: ['nombre evaluador', 'evaluador', 'inspector', 'inspeccionado por', 'realizado por', 'observador', 'nombre de responsable de ejecutar la tarea', 'nombre del conductor', 'nombre conductor', 'nombre del inspector', 'nombre inspector'] },
  hora: { label: 'Hora', synonyms: ['hora', 'hora de inspeccion', 'hora inicio'] },
  empresa: { label: 'Empresa', synonyms: ['empresa inspeccionada', 'empresa', 'nombre de empresa', 'razon social', 'empresa contratista'] },
  responsable: { label: 'Responsable', synonyms: ['responsable de mejora', 'responsable', 'revisada y autorizada por'] },
  cargo: { label: 'Cargo', synonyms: ['cargo'] },
  comentarios: { label: 'Comentarios / hallazgos', synonyms: ['comentarios / hallazgos /acuerdos', 'comentarios', 'observaciones', 'hallazgos', 'acuerdos', 'comentarios / hallazgos / acuerdos'] },
  trabajador: { label: 'Trabajador', synonyms: ['nombre del trabajador', 'trabajador', 'nombre trabajador', 'nombre colaborador', 'colaborador', 'nombre del colaborador', 'nombre del funcionario', 'funcionario'] },
  rut: { label: 'RUT', synonyms: ['rut', 'rut trabajador', 'rut del trabajador', 'r.u.t.', 'r.u.t'] },
  entregado_por: { label: 'Entregado por', synonyms: ['entregado por', 'nombre de quien entrega', 'responsable de entrega', 'responsable de la entrega'] },
  firma: { label: 'Firma', synonyms: ['firma', 'firma relator', 'firma del relator', 'firma evaluador', 'firma responsable'], image: true },
};
const LABEL_INDEX = (() => {
  const m = new Map();
  for (const [key, def] of Object.entries(FIELD_DEFS)) for (const s of def.synonyms) m.set(norm(s), key);
  return m;
})();

function labelKey(text) {
  const t = norm(text);
  if (!t || t.length > 60) return null;
  if (LABEL_INDEX.has(t)) return LABEL_INDEX.get(t);
  for (const [syn, key] of LABEL_INDEX) if (t.startsWith(`${syn} `) || t === syn) return key;
  if (t.startsWith('comentarios')) return 'comentarios';
  return null;
}

const isEmpty = (cell) => cell && cell.text === '' && cell.vmerge !== 'continue';
// Casilla para marcar dibujada con un símbolo (☐): cuenta como celda vacía de respuesta.
const BOX_RX = /[☐□❑▢◻]/;
const isBlankAnswer = (cell) => cell && cell.vmerge !== 'continue' && (cell.text === '' || /^[☐□❑▢◻\s]+$/.test(cell.text));
// Etiqueta con su espacio para escribir dentro de la misma celda (p. ej. «FECHA ___/___/____» o «RUT» en un recuadro).
const PLACEHOLDER_RX = /^[_\s/:.\-]*$/;
const cellAt = (rows, r, grid) => rows[r]?.cells.find((c) => grid >= c.gridStart && grid < c.gridStart + c.span) ?? null;
const ref = (t, r, c) => ({ t, r, c });

function detectAttendees(table, t) {
  for (let r = 0; r < table.rows.length; r++) {
    const head = table.rows[r].cells.map((c) => norm(c.text));
    const nameCol = head.findIndex((h) => /^(nombres?( y apellidos?)?|nombre completo|nombre)$/.test(h));
    const hasRut = head.some((h) => h === 'rut' || h === 'r u t');
    const hasFirma = head.some((h) => h.startsWith('firma'));
    if (nameCol < 0 || !(hasRut || hasFirma)) continue;
    const col = (re) => { const i = head.findIndex((h) => re.test(h)); return i < 0 ? null : i; };
    const columns = {
      num: col(/^(n°|n º|no|nro|n|#|item)$/),
      name: nameCol,
      rut: col(/^r ?u ?t$/),
      cargo: col(/^cargo/),
      empresa: col(/^(razon social|empresa)/),
      firma: col(/^firma/),
    };
    const width = table.rows[r].cells.length;
    const rows = [];
    for (let k = r + 1; k < table.rows.length; k++) {
      const cells = table.rows[k].cells;
      if (cells.length !== width) break;
      const first = norm(cells[columns.num ?? 0]?.text);
      const nameEmpty = cells[nameCol]?.text === '';
      if (!nameEmpty || (first && !/^\d+$/.test(first))) break;
      rows.push(k);
    }
    if (rows.length) return { t, header: r, rows, columns };
  }
  return null;
}

// Tabla de entregas de EPP: columna de elemento + (cantidad o fecha) + (firma o fecha), sin columna de nombres.
function detectEppRows(table, t) {
  for (let r = 0; r < table.rows.length; r++) {
    const head = table.rows[r].cells.map((c) => norm(c.text));
    const col = (re) => { const i = head.findIndex((h) => re.test(h)); return i < 0 ? null : i; };
    const item = col(/^(elementos?( de proteccion( personal)?)?|epp|e\.?p\.?p\.?|articulos?|descripcion( del epp| del elemento)?|productos?|equipos?( de proteccion)?|implementos?|tipo de epp|elemento epp|detalle)$/);
    if (item === null) continue;
    if (head.some((h) => /^(nombres?( y apellidos?)?|nombre completo|nombre)$/.test(h))) continue;
    const columns = {
      num: col(/^(n°|n º|no|nro|n|#|item)$/),
      fecha: col(/^fecha/),
      item,
      qty: col(/^cant/),
      talla: col(/^talla/),
      motivo: col(/^(motivo|razon|observacion|observaciones|tipo de entrega|cambio|reposicion)/),
      entregado: col(/^(entregado|entrega|responsable)/),
      firma: col(/^firma/),
    };
    if (columns.qty === null && columns.fecha === null) continue;
    if (columns.firma === null && columns.fecha === null) continue;
    const width = table.rows[r].cells.length;
    const rows = [];
    for (let k = r + 1; k < table.rows.length; k++) {
      const cells = table.rows[k].cells;
      if (cells.length !== width) break;
      const first = norm(cells[columns.num ?? 0]?.text);
      if (cells[item]?.text !== '' || (first && !/^\d+$/.test(first))) break;
      rows.push(k);
    }
    if (rows.length) return { t, header: r, rows, columns };
  }
  return null;
}

// Columnas de respuesta de un checklist: SI / NO / N/A, y también Cumple / No cumple, C / NC, Bueno / Malo, Conforme / No conforme.
const CHK_YES = new Set(['si', 'cumple', 'c', 'b', 'bueno', 'ok', 'conforme']);
const CHK_NO = new Set(['no', 'no cumple', 'nc', 'n c', 'n/c', 'm', 'malo', 'no conforme', 'nok']);
const CHK_NA = new Set(['n/a', 'na', 'no aplica', 'n a', 'n/a.', 'noaplica']);
function detectChecklist(table, t) {
  for (let r = 0; r < table.rows.length; r++) {
    const cells = table.rows[r].cells;
    const groups = [];
    cells.forEach((c, i) => {
      if (!CHK_YES.has(norm(c.text))) return;
      const no = cells[i + 1] && CHK_NO.has(norm(cells[i + 1].text)) ? cells[i + 1] : null;
      if (!no) return;
      const naCell = cells[i + 2] && CHK_NA.has(norm(cells[i + 2].text)) ? cells[i + 2] : null;
      groups.push({ si: c.gridStart, no: no.gridStart, na: naCell ? naCell.gridStart : null });
    });
    if (!groups.length) continue;
    // Para cada grupo, la pregunta es la celda anterior a "SI" con más texto en las filas siguientes.
    const items = [];
    for (let k = r + 1; k < table.rows.length; k++) {
      const row = table.rows[k];
      for (const g of groups) {
        const siCell = cellAt(table.rows, k, g.si);
        if (!siCell || siCell.gridStart !== g.si || !isBlankAnswer(siCell)) continue;
        const before = row.cells.filter((c) => c.gridStart < g.si);
        const question = [...before].reverse().find((c) => c.text.length > 3 && !/^\d+$/.test(c.text) && (groups.indexOf(g) === 0 || c.gridStart > groups[groups.indexOf(g) - 1].no));
        if (!question) continue;
        const num = before.find((c) => /^\d+$/.test(c.text) && c.gridStart < question.gridStart && (groups.indexOf(g) === 0 || c.gridStart > groups[groups.indexOf(g) - 1].no));
        items.push({ r: k, text: question.text.replace(/\s+/g, ' '), num: num ? Number(num.text) : items.length + 1, si: g.si, no: g.no, na: g.na });
      }
    }
    if (items.length) return { t, header: r, items: items.sort((a, b) => a.num - b.num) };
  }
  return null;
}

// Analiza el formato y propone qué va en cada celda.
export function analyzeDocx(buf) {
  const { files, root } = loadDocx(buf);
  const tables = tablesOf(root);
  const fields = [];
  const marks = [];
  const used = new Set();
  let attendees = null;
  let checklist = null;
  let eppRows = null;

  tables.forEach((table, t) => {
    const att = attendees ? null : detectAttendees(table, t);
    if (att) attendees = att;
    const chk = checklist ? null : detectChecklist(table, t);
    if (chk) checklist = chk;
    const epp = eppRows || att ? null : detectEppRows(table, t);
    if (epp) eppRows = epp;
    const skipRows = new Set([...(att ? [att.header, ...att.rows] : []), ...(chk ? [chk.header, ...chk.items.map((i) => i.r)] : []), ...(epp ? [epp.header, ...epp.rows] : [])]);

    table.rows.forEach((row, r) => {
      if (skipRows.has(r)) return;
      row.cells.forEach((cell, c) => {
        const key = labelKey(cell.text);
        if (!key) {
          // Casillas para marcar con X: texto corto en mayúsculas seguido de una celda angosta vacía (CHARLA, REUNIÓN…).
          const next = row.cells[c + 1];
          if (cell.text && cell.text.length <= 30 && cell.text === cell.text.toUpperCase() && /[A-ZÁÉÍÓÚÑ]/.test(cell.text)
            && isEmpty(next) && next.width && next.width <= 700 && !labelKey(next.text)) {
            marks.push({ key: norm(cell.text), label: cell.text, at: ref(t, r, c + 1) });
            used.add(`${t}:${r}:${c + 1}`);
          }
          return;
        }
        // Celda de valor: a la derecha si está vacía; si no, la de abajo (formatos verticales); la firma también arriba.
        let at = null;
        for (let k = c + 1; k < row.cells.length; k++) {
          const cand = row.cells[k];
          if (labelKey(cand.text)) break;
          if (isEmpty(cand) && !used.has(`${t}:${r}:${k}`)) { at = ref(t, r, k); break; }
          if (cand.text) break;
        }
        // Debajo hay un espacio más amplio (típico de "TEMAS" o "Descripción"): se prefiere ese.
        const below = cellAt(table.rows, r + 1, cell.gridStart);
        const belowOk = below && isEmpty(below) && !used.has(`${t}:${r + 1}:${table.rows[r + 1].cells.indexOf(below)}`);
        const rightWidth = at ? table.rows[at.r].cells[at.c].width : 0;
        if (belowOk && (!at || (['temas', 'comentarios'].includes(key) && below.width > rightWidth * 1.5))) {
          at = ref(t, r + 1, table.rows[r + 1].cells.indexOf(below));
        }
        if (!at && key === 'firma') {
          const above = cellAt(table.rows, r - 1, cell.gridStart);
          if (above && isEmpty(above)) at = ref(t, r - 1, table.rows[r - 1].cells.indexOf(above));
        }
        if (!at && key === 'comentarios') at = ref(t, r, c); // el texto se agrega bajo la etiqueta
        // Recuadro con la etiqueta y el espacio para escribir en la misma celda: el dato va dentro, bajo la etiqueta.
        let inCell = false;
        if (!at && key !== 'firma') {
          const lines = cell.text.split('\n').map((l) => l.trim()).filter(Boolean);
          if (labelKey(lines[0]) === key && lines.slice(1).every((l) => PLACEHOLDER_RX.test(l)) && (cell.width >= 1400 || !cell.width)) { at = ref(t, r, c); inCell = true; }
        }
        if (!at) return;
        used.add(`${at.t}:${at.r}:${at.c}`);
        // Las firmas se distinguen por la persona de su fila (evaluador, responsable o relator).
        let fieldKey = key;
        if (key === 'firma') {
          const rowLabels = row.cells.map((x) => labelKey(x.text));
          const n = norm(cell.text);
          fieldKey = /trabajador|colaborador|recib|funcionario/.test(n) ? 'firma_trabajador' : /entrega/.test(n) ? 'firma_entrega' : n.includes('relator') ? 'firma_relator' : rowLabels.includes('responsable') ? 'firma_responsable' : rowLabels.includes('evaluador') ? 'firma_evaluador' : 'firma_relator';
        } else if (fields.some((f) => f.key === key)) {
          fieldKey = `${key}_${fields.filter((f) => f.key.startsWith(key)).length + 1}`;
        }
        fields.push({ key: fieldKey, label: cell.text.split('\n')[0], at, image: Boolean(FIELD_DEFS[key].image), ...(inCell ? { in_cell: true } : {}) });
      });
    });
  });

  // Código del formato (p. ej. R-DOR-03) y título, leídos del encabezado.
  const headerText = [...files.keys()].filter((n) => /^word\/header\d+\.xml$/.test(n))
    .map((n) => textOf(parseXml(files.get(n).toString('utf8')))).join(' ').replace(/\s+/g, ' ').trim();
  const code = /\b([A-Z]{1,4}-[A-Z]{2,6}-\d{1,3})\b/.exec(headerText)?.[1] ?? null;
  return {
    code,
    title: headerText.replace(code ?? '', '').replace(/\bV\d+\b/g, '').trim().slice(0, 120) || null,
    kind: attendees && !checklist ? 'asistencia' : checklist ? 'inspeccion' : eppRows ? 'epp' : 'otro',
    fields,
    marks,
    attendees,
    epp_rows: eppRows,
    checklist: checklist ? { t: checklist.t, header: checklist.header, items: checklist.items } : null,
    outline: tables.map((tb, t) => tb.rows.map((row, r) => row.cells.map((cell, c) => ({ t, r, c, text: cell.text.slice(0, 80), span: cell.span, width: cell.width })))),
  };
}

// ───────────── Relleno ─────────────
const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });

// Propiedades de texto del párrafo de la celda (fuente y tamaño del formato), sin negrita.
function runPropsOf(tc) {
  const p = kid(tc, 'w:p');
  const rPr = kid(kid(p, 'w:pPr'), 'w:rPr') ?? kid(kid(p, 'w:r'), 'w:rPr');
  if (!rPr) return null;
  const copy = clone(rPr);
  copy.children = copy.children.filter((c) => !['w:b', 'w:bCs', 'w:i', 'w:iCs', 'w:rStyle', 'w:u'].includes(c.name));
  return copy;
}

function textRuns(text, rPr) {
  const runs = [];
  String(text).split('\n').forEach((line, i) => {
    const r = el('w:r', '', [...(rPr ? [clone(rPr)] : []), ...(i ? [el('w:br')] : []), el('w:t', ' xml:space="preserve"', [txt(escText(line))])]);
    r.selfClosing = false;
    runs.push(r);
  });
  return runs;
}

function firstParagraph(tc) {
  let p = kid(tc, 'w:p');
  if (!p) { p = el('w:p'); tc.children.push(p); }
  p.selfClosing = false;
  return p;
}

// Marca la casilla dibujada (☐ → ☒). Devuelve false si la celda no tiene casilla.
function markBox(tc) {
  for (const n of findAll(tc, 'w:t')) {
    const c = n.children?.[0];
    if (c?.text !== undefined && BOX_RX.test(c.text)) { c.text = c.text.replace(BOX_RX, '☒'); return true; }
  }
  return false;
}

// Dato dentro del recuadro de la etiqueta: reemplaza la línea de guiones bajos o, si no hay, se escribe bajo la etiqueta.
function fillInCell(tc, value, valueRPr) {
  // Los guiones bajos pueden venir en uno o varios trozos de texto («___/___/______»): el primero recibe el dato.
  const blanks = findAll(tc, 'w:t').filter((n) => { const t = (n.children ?? []).map((c) => c.text ?? '').join(''); return t.includes('_') && PLACEHOLDER_RX.test(t); });
  if (blanks.length) {
    blanks.forEach((n, i) => { n.children = i === 0 ? [txt(escText(String(value)))] : [txt('')]; n.attrs = ' xml:space="preserve"'; n.selfClosing = false; });
    return;
  }
  // Ordenado igual que los demás: justo bajo la etiqueta, en la línea vacía del recuadro y con la misma letra que los otros datos.
  const rPr = valueRPr ?? labelValueProps(tc);
  const empty = kids(tc, 'w:p').slice(1).find((p) => textOf(p).trim() === '');
  if (empty) {
    empty.selfClosing = false;
    empty.children.push(...textRuns(value, rPr));
    return;
  }
  const p = el('w:p', '', textRuns(value, rPr));
  p.selfClosing = false;
  tc.children.push(p);
}

// Letra del dato a partir de la etiqueta: sin negrita, color de texto y al menos 9 pt.
function labelValueProps(tc) {
  const rPr = runPropsOf(tc) ?? el('w:rPr');
  rPr.selfClosing = false;
  rPr.children = rPr.children.filter((c) => !['w:color', 'w:caps', 'w:smallCaps'].includes(c.name));
  for (const tag of ['w:sz', 'w:szCs']) {
    const n = kid(rPr, tag);
    const v = Number(attr(n, 'w:val') ?? 0);
    if (!n) rPr.children.push(el(tag, ' w:val="18"'));
    else if (v < 18) n.attrs = ' w:val="18"';
  }
  return rPr;
}

// Letra que el formato usa para escribir los datos (la de sus líneas «____»), para que todos los recuadros queden iguales.
function valuePropsOf(cells) {
  for (const tc of cells) {
    for (const r of findAll(tc, 'w:r')) {
      const t = textOf(r);
      if (t.includes('_') && PLACEHOLDER_RX.test(t.trim())) {
        const rPr = kid(r, 'w:rPr');
        if (rPr) { const c = clone(rPr); c.children = c.children.filter((x) => !['w:b', 'w:bCs', 'w:u', 'w:rStyle'].includes(x.name)); return c; }
      }
    }
  }
  return null;
}

function setCellText(tc, text, { append = false, center = false } = {}) {
  if (text === null || text === undefined || text === '') return;
  const rPr = runPropsOf(tc);
  if (append) {
    const p = el('w:p', '', textRuns(text, rPr));
    p.selfClosing = false;
    tc.children.push(p);
    return;
  }
  const p = firstParagraph(tc);
  if (center) {
    let pPr = kid(p, 'w:pPr');
    if (!pPr) { pPr = el('w:pPr'); p.children.unshift(pPr); }
    pPr.selfClosing = false;
    pPr.children = pPr.children.filter((c) => c.name !== 'w:jc');
    // w:jc va después de estilo, tabulaciones y espaciado, y antes de rPr.
    const at = pPr.children.findIndex((c) => ['w:textDirection', 'w:textAlignment', 'w:outlineLvl', 'w:rPr', 'w:sectPr', 'w:pPrChange'].includes(c.name));
    pPr.children.splice(at < 0 ? pPr.children.length : at, 0, el('w:jc', ' w:val="center"'));
  }
  p.children.push(...textRuns(text, rPr));
}

function drawingRun(rid, id, cx, cy) {
  const xml = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Firma ${id}"/>`
    + '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
    + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="firma${id}.png"/><pic:cNvPicPr/></pic:nvPicPr>`
    + `<pic:blipFill><a:blip r:embed="${rid}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  return parseXml(xml).children[0];
}

function dataUrlPng(dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/.exec(String(dataUrl ?? ''));
  return m ? Buffer.from(m[1], 'base64') : null;
}

// data: { fields: {clave: texto | dataURL de firma}, marks: [claves], attendees: [{ name, rut, cargo, empresa, firma }], answers: [{ num, answer: 'si'|'no'|'na' }] }
export function fillDocx(buf, mapping, data) {
  const { files, root } = loadDocx(buf);
  const tables = tablesOf(root);
  const cell = (at) => tables[at?.t]?.rows[at.r]?.cells[at.c]?.node ?? null;
  const media = [];
  let relsXml = files.get('word/_rels/document.xml.rels')?.toString('utf8') ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  let picId = 9000;

  const putImage = (tc, png, maxCmW = 4, maxCmH = 1.4) => {
    if (!tc || !png) return;
    const { w, h } = pngSize(png);
    const emuPerCm = 360000;
    const cellCm = Number(attr(kid(kid(tc, 'w:tcPr'), 'w:tcW'), 'w:w') ?? 0) / 567;
    const maxW = Math.min(maxCmW, cellCm > 0.8 ? cellCm - 0.3 : maxCmW) * emuPerCm;
    const scale = Math.min(maxW / w, (maxCmH * emuPerCm) / h);
    picId += 1;
    const rid = `rIdPrevenzo${picId}`;
    const name = `media/prevenzo_firma_${picId}.png`;
    media.push({ name: `word/${name}`, data: png });
    relsXml = relsXml.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${name}"/></Relationships>`);
    firstParagraph(tc).children.push(drawingRun(rid, picId, Math.round(w * scale), Math.round(h * scale)));
  };

  const valueRPr = valuePropsOf((mapping.fields ?? []).filter((f) => f.in_cell).map((f) => cell(f.at)).filter(Boolean));
  for (const f of mapping.fields ?? []) {
    const value = data.fields?.[f.key];
    if (value === undefined || value === null || value === '') continue;
    const tc = cell(f.at);
    if (f.image || String(value).startsWith('data:image/png')) putImage(tc, dataUrlPng(value));
    else if (f.in_cell) fillInCell(tc, value, valueRPr);
    else setCellText(tc, value, { append: f.key.startsWith('comentarios') && cell(f.at) && textOf(tc).trim() !== '' });
  }
  for (const m of mapping.marks ?? []) if ((data.marks ?? []).includes(m.key)) setCellText(cell(m.at), 'X', { center: true });

  // Asistentes: usa las filas vacías del formato y agrega filas iguales si faltan.
  const att = mapping.attendees;
  if (att && data.attendees?.length) {
    const table = tables[att.t];
    const lastRow = table.rows[att.rows[att.rows.length - 1]].node;
    const parent = table.node;
    let insertAfter = lastRow;
    const template = clone(lastRow);
    data.attendees.forEach((a, i) => {
      let rowNode;
      if (i < att.rows.length) rowNode = table.rows[att.rows[i]].node;
      else {
        rowNode = clone(template);
        // Fila nueva: limpia el texto de las celdas copiadas.
        for (const tc of kids(rowNode, 'w:tc')) for (const p of kids(tc, 'w:p')) p.children = p.children.filter((x) => x.name !== 'w:r');
        parent.children.splice(parent.children.indexOf(insertAfter) + 1, 0, rowNode);
      }
      insertAfter = rowNode;
      const tcs = kids(rowNode, 'w:tc');
      const put = (col, value) => { if (col !== null && col !== undefined && value) setCellText(tcs[col], value); };
      if (att.columns.num !== null && att.columns.num !== undefined && i >= att.rows.length) put(att.columns.num, String(i + 1));
      put(att.columns.name, a.name);
      put(att.columns.rut, a.rut);
      put(att.columns.cargo, a.cargo);
      put(att.columns.empresa, a.empresa);
      if (att.columns.firma !== null && att.columns.firma !== undefined) putImage(tcs[att.columns.firma], dataUrlPng(a.firma), 3.5, 1);
    });
  }

  // Entregas de EPP: una fila por entrega, con la firma del trabajador en cada una.
  const er = mapping.epp_rows;
  if (er && data.epp_rows?.length) {
    const table = tables[er.t];
    const parent = table.node;
    let insertAfter = table.rows[er.rows[er.rows.length - 1]].node;
    const template = clone(insertAfter);
    data.epp_rows.forEach((e, i) => {
      let rowNode;
      if (i < er.rows.length) rowNode = table.rows[er.rows[i]].node;
      else {
        rowNode = clone(template);
        for (const tc of kids(rowNode, 'w:tc')) for (const p of kids(tc, 'w:p')) p.children = p.children.filter((x) => x.name !== 'w:r');
        parent.children.splice(parent.children.indexOf(insertAfter) + 1, 0, rowNode);
      }
      insertAfter = rowNode;
      const tcs = kids(rowNode, 'w:tc');
      const has = (col) => col !== null && col !== undefined && tcs[col];
      const put = (col, value) => { if (has(col) && value) setCellText(tcs[col], String(value)); };
      if (has(er.columns.num) && i >= er.rows.length) put(er.columns.num, i + 1);
      put(er.columns.fecha, e.fecha);
      put(er.columns.item, e.item);
      put(er.columns.qty, e.qty);
      put(er.columns.talla, e.talla);
      put(er.columns.motivo, e.motivo);
      put(er.columns.entregado, e.entregado);
      if (has(er.columns.firma) && e.firma) putImage(tcs[er.columns.firma], dataUrlPng(e.firma), 3, 0.9);
    });
  }

  // Checklist: marca X en SI / NO / N/A según el número de la pregunta.
  const chk = mapping.checklist;
  if (chk && data.answers?.length) {
    const table = tables[chk.t];
    for (const ans of data.answers) {
      const item = chk.items.find((it) => it.num === ans.num);
      if (!item) continue;
      const grid = ans.answer === 'si' ? item.si : ans.answer === 'no' ? item.no : item.na;
      if (grid === null || grid === undefined) continue;
      const target = cellAt(table.rows, item.r, grid);
      if (target && !markBox(target.node)) setCellText(target.node, 'X', { center: true });
    }
  }

  files.set(DOC, Buffer.from(serializeXml(root), 'utf8'));
  files.set('word/_rels/document.xml.rels', Buffer.from(relsXml, 'utf8'));
  for (const m of media) files.set(m.name, m.data);
  if (media.length) {
    const ct = files.get('[Content_Types].xml').toString('utf8');
    if (!/Extension="png"/i.test(ct)) files.set('[Content_Types].xml', Buffer.from(ct.replace('<Types', '<Types').replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>'), 'utf8'));
  }
  // [Content_Types].xml debe ir primero en el ZIP.
  const names = ['[Content_Types].xml', ...[...files.keys()].filter((n) => n !== '[Content_Types].xml')];
  return zip(names.map((name) => ({ name, data: files.get(name) })));
}
