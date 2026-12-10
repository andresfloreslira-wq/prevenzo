// Formatos Word (.docx) de cada empresa: detecta qué rellenar y genera el documento lleno
// sobre el archivo original (mismo logo, código, tablas y estilos).
import { unzip, zip } from './zip.js';
import { attr, clone, el, escText, findAll, kid, kids, parseXml, serializeXml, textOf, txt, unescText } from './xml.js';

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

export function labelKey(text) {
  const t = norm(text);
  if (!t || t.length > 60) return null;
  if (LABEL_INDEX.has(t)) return LABEL_INDEX.get(t);
  // «Hora de término» o «Hora de medición» no son la hora del registro: no se llenan con ella.
  if (/^(hora|fecha) (de )?(termino|fin|salida|medicion|vencimiento)\b/.test(t)) return null;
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
    const horas = col(/^(horas?|hh|horas hombre)$/);
    if (horas !== null) columns.horas = horas;
    // Formato con dos grupos de columnas en la misma fila (NOMBRE | RUT | FIRMA | NOMBRE | RUT | FIRMA): se usan ambos.
    const name2 = head.findIndex((h, i) => i > nameCol && /^(nombres?( y apellidos?)?|nombre completo|nombre)$/.test(h));
    if (name2 > 0) {
      const col2 = (re) => { const i = head.findIndex((h, k) => k > name2 && re.test(h)); return i < 0 ? null : i; };
      columns.second = { name: name2, rut: col2(/^r ?u ?t$/), cargo: col2(/^cargo/), empresa: col2(/^(razon social|empresa)/), firma: col2(/^firma/), horas: col2(/^(horas?|hh|horas hombre)$/) };
    }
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
const CHK_YES = new Set(['si', 'cumple', 'c', 'b', 'bueno', 'ok', 'conforme', 's', 'seguro', 'segura', 'conducta segura']);
const CHK_NO = new Set(['no', 'no cumple', 'nc', 'n c', 'n/c', 'm', 'malo', 'no conforme', 'nok', 'r', 'riesgo', 'en riesgo']);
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
    // La lista puede seguir en otra tabla (p. ej. en la hoja siguiente, con su encabezado repetido): se suman sus preguntas.
    const chk = detectChecklist(table, t);
    if (chk && !checklist) checklist = chk;
    else if (chk) checklist.items.push(...chk.items.map((it) => ({ ...it, t, num: checklist.items.some((x) => x.num === it.num) ? checklist.items.length + 1 : it.num })));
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

// Celda que ya trae una etiqueta escrita («FECHA», «NOMBRE DEL CONDUCTOR»…) y, como mucho, líneas para escribir.
function isLabelCell(tc) {
  if (!tc) return false;
  const lines = kids(tc, 'w:p').map((p) => textOf(p).trim()).filter(Boolean);
  if (!lines.length || lines[0].length > 60) return false;
  return lines.slice(1).every((l) => PLACEHOLDER_RX.test(l));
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

// Fila nueva igual a la última del formato: vacía, pero con la misma letra y alineación de cada celda.
function blankRow(template) {
  const row = clone(template);
  for (const tc of kids(row, 'w:tc')) {
    for (const p of kids(tc, 'w:p')) {
      const first = p.children.find((x) => x.name === 'w:r');
      p.children = p.children.filter((x) => x.name !== 'w:r' || x === first);
      if (first) { first.children = [...first.children.filter((c) => c.name === 'w:rPr'), el('w:t', ' xml:space="preserve"', [txt('')])]; first.selfClosing = false; }
    }
  }
  return row;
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

// ───────────── Formato con casillas (AST guiada) ─────────────
// Casillas ☐ de una celda, cada una con el texto escrito hasta la casilla siguiente.
const BOX_ALL = /[☐□❑▢◻]/g;
export function boxesOf(tc) {
  const out = [];
  let cur = null;
  for (const n of findAll(tc, 'w:t')) {
    const node = n.children?.[0];
    if (node?.text === undefined) continue;
    let from = 0;
    for (const m of node.text.matchAll(BOX_ALL)) {
      if (cur) cur.label += node.text.slice(from, m.index);
      cur = { node, index: m.index, label: '', parts: [] };
      out.push(cur);
      from = m.index + 1;
    }
    if (cur) { cur.label += node.text.slice(from); if (!cur.parts.includes(node)) cur.parts.push(node); }
  }
  for (const b of out) b.key = norm(unescText(b.label));
  return out;
}
const tick = (b) => { b.node.text = `${b.node.text.slice(0, b.index)}☒${b.node.text.slice(b.index + 1)}`; };
// «Otro: ______»: el texto va en la línea de la casilla.
function writeOnLine(b, value) {
  if (!value) return;
  const node = b.parts.find((n) => /_{3,}/.test(n.text));
  if (node) node.text = node.text.replace(/_{3,}/, escText(value));
  else if (b.parts.length) { const last = b.parts.at(-1); last.text = `${last.text.replace(/\s+$/, '')} ${escText(value)}`; }
}
// Párrafo nuevo con el mismo estilo del texto que ya trae la celda (el de sus opciones, no el del símbolo de la casilla).
function likePara(tc, text, { indent = false } = {}) {
  const ps = kids(tc, 'w:p');
  const src = ps.findLast((p) => textOf(p).trim() !== '') ?? ps[0];
  const run = kids(src, 'w:r').findLast((r) => textOf(r).replace(BOX_ALL, '').trim() !== '') ?? kid(src, 'w:r');
  const rPr = kid(run, 'w:rPr');
  let pPr = kid(src, 'w:pPr');
  pPr = pPr ? clone(pPr) : el('w:pPr');
  if (indent) {
    pPr.selfClosing = false;
    pPr.children = pPr.children.filter((c) => !['w:ind', 'w:spacing', 'w:jc'].includes(c.name));
    // w:spacing y w:ind van antes de la alineación y de las propiedades de letra.
    const at = pPr.children.findIndex((c) => ['w:jc', 'w:textDirection', 'w:textAlignment', 'w:outlineLvl', 'w:rPr', 'w:sectPr', 'w:pPrChange'].includes(c.name));
    pPr.children.splice(at < 0 ? pPr.children.length : at, 0, el('w:spacing', ' w:before="40" w:after="40"'), el('w:ind', ' w:left="108"'));
  }
  const p = el('w:p', '', [...(pPr.children.length ? [pPr] : []), ...textRuns(text, rPr ? clone(rPr) : null)]);
  p.selfClosing = false;
  return p;
}
const appendPara = (tc, text) => { tc.children.push(likePara(tc, text)); };

// g: { cells: [{ labels, value }], sections: [{ all, on, other, extra, extra_label }], rows: [{ anchor, on, labels, extra }], other_rows: [{ label, measures }],
//      checks: [{ text, answer }], steps: [{ text, risk, control }], signs: [{ labels, name, time, signature }], notes: [{ after, text }] }
// Marca cada casilla por su texto, sin depender de la posición: sirve aunque al formato se le agreguen o quiten filas.
function fillGuide(root, tables, g, { putImage, valueRPr, written }) {
  const set = (list) => new Set((list ?? []).map(norm));
  const sections = (g.sections ?? []).map((s) => ({ ...s, allSet: set(s.all), onSet: set(s.on) }));
  const anchors = (g.rows ?? []).map((r) => ({ ...r, key: norm(r.anchor), labelSet: set(r.labels) }));
  const wanted = (g.cells ?? []).filter((c) => c.value).map((c) => ({ value: c.value, side: Boolean(c.side), keys: c.labels.map(norm) }));
  const signs = (g.signs ?? []).filter((x) => x.name || x.signature).map((x) => ({ ...x, keys: x.labels.map(norm) }));
  const parentOf = (node) => { const visit = (p) => { for (const c of p.children ?? []) { if (c === node) return p; const f = c.name ? visit(c) : null; if (f) return f; } return null; }; return visit(root); };

  // Datos sobre una línea dentro de un texto: «N° de asistentes: ______» → «N° de asistentes: 8».
  for (const x of g.inline ?? []) {
    if (!x.value) continue;
    const re = new RegExp(`(${x.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:?)\\s*_{3,}`, 'i');
    for (const n of findAll(root, 'w:t')) {
      const node = n.children?.[0];
      if (node?.text !== undefined && re.test(node.text)) { node.text = node.text.replace(re, (_, l) => `${l} ${escText(x.value)}`); break; }
    }
  }

  // Texto libre (observaciones): va en la tabla vacía que sigue a su título, una línea por fila.
  for (const b of g.blocks ?? []) {
    let hit = false;
    for (const node of findAll(root, 'w:body')[0]?.children ?? []) {
      if (node.name === 'w:p') { const t = norm(textOf(node)); if (t) hit = t === norm(b.after); continue; }
      if (node.name !== 'w:tbl' || !hit) continue;
      // Tabla con columnas (N° ítem | Hallazgo | Acción… o Tipo | Acción acordada…): el texto va en la columna del hallazgo o de la acción.
      const trs = kids(node, 'w:tr'); const head = trs.length > 1 ? kids(trs[0], 'w:tc').map((tc) => norm(textOf(tc))) : [];
      const col = [/^hallazgo|desviacion/, /accion|descripcion|detalle|observacion/].map((rx) => head.findIndex((h) => rx.test(h))).find((i) => i >= 0) ?? -1;
      const cells = col >= 0 ? trs.slice(1).map((tr) => kids(tr, 'w:tc')[col]).filter((tc) => tc && textOf(tc).trim() === '')
        : trs.map((tr) => kid(tr, 'w:tc')).filter((tc) => tc && textOf(tc).trim() === '');
      const lines = String(b.text).split('\n').map((l) => l.trim()).filter(Boolean);
      cells.forEach((tc, i) => { const line = i === cells.length - 1 ? lines.slice(i).join(' · ') : lines[i]; if (line) setCellText(tc, line); });
      break;
    }
  }

  // Registro por filas (p. ej. F034: N° | Herramienta | Código | Estado ☐ Apta ☐ No apta | Color | Observación): una fila por respuesta.
  if (g.tool_rows?.length) {
    for (const table of tables) {
      const hi = table.rows.findIndex((r) => r.cells.some((c) => /herramienta|equipo|elemento/.test(norm(c.text))) && r.cells.some((c) => /estado/.test(norm(c.text))));
      if (hi < 0) continue;
      const head = table.rows[hi].cells; const colOf = (rx) => head.find((c) => rx.test(norm(c.text)))?.gridStart;
      const cName = colOf(/herramienta|equipo|elemento/), cState = colOf(/estado/), cColor = colOf(/color/), cNote = colOf(/observ/);
      const free = table.rows.slice(hi + 1).filter((r) => { const nc = cellAt([r], 0, cName); return nc && nc.text.trim() === '' && /^\d+$/.test(r.cells[0]?.text.trim() ?? ''); });
      g.tool_rows.slice(0, free.length).forEach((t, i) => {
        const r = free[i]; const at = (col) => (col === undefined ? null : cellAt([r], 0, col));
        if (at(cName)) { setCellText(at(cName).node, t.name); written.add(at(cName).node); }
        const st = at(cState); if (st) { const b = boxesOf(st.node).find((x) => (t.ok ? /^apta|^bueno|^si/.test(x.key) && !/no/.test(x.key) : /^no/.test(x.key))); if (b) tick(b); }
        if (t.color && at(cColor)) setCellText(at(cColor).node, t.ok ? t.color : '—');
        if (t.note && at(cNote)) setCellText(at(cNote).node, t.note);
      });
      break;
    }
  }

  for (const table of tables) {
    const rows = table.rows.map((r) => ({ row: r, cells: r.cells.map((c) => ({ cell: c, boxes: boxesOf(c.node) })) }));
    // Casilla sola en su celda (☐) con el texto en la celda de al lado, como en REG-SSTMA-012: la casilla toma ese texto.
    for (const r of rows) {
      r.cells.forEach((c, i) => {
        const next = r.cells[i + 1];
        if (c.boxes.length === 1 && !c.boxes[0].key && next && !next.boxes.length && next.cell.text) { c.boxes[0].key = norm(next.cell.text); c.boxes[0].label = next.cell.text; next.cell.labelOfBox = true; }
      });
    }
    const all = rows.flatMap((r) => r.cells.flatMap((c) => c.boxes));
    // Sección dueña de la tabla: la que reconoce más casillas (decide de quién es un «Otro» repetido en varias secciones).
    const score = (s) => all.filter((b) => b.key !== 'otro' && s.allSet.has(b.key)).length;
    const anchoredTable = rows.some((r) => r.cells[0]?.boxes[0] && anchors.some((a) => r.cells[0].boxes[0].key.startsWith(a.key)));
    const used = new Set();

    for (const r of rows) {
      const first = r.cells[0]?.boxes[0];
      const anchor = first && r.cells.length > 1 ? anchors.find((a) => first.key.startsWith(a.key)) : null;
      // Fila de riesgo: la casilla del riesgo y, en la celda de al lado, las medidas que se aplicarán.
      if (anchor) {
        if (!anchor.on) continue;
        tick(first);
        const rest = r.cells.slice(1).flatMap((c) => c.boxes);
        for (const b of rest) if (anchor.labelSet.has(b.key)) tick(b);
        const have = new Set(rest.map((b) => b.key));
        const extra = [...(anchor.extra ?? []), ...(anchor.labels ?? []).filter((m) => !have.has(norm(m)))];
        if (extra.length) appendPara(r.cells.at(-1).cell.node, `☒ ${[...new Set(extra)].join('   ☒ ')}`);
        continue;
      }
      if (anchoredTable && first?.key === 'otro' && r.cells.length > 1) {
        if (!g.other_rows?.length) continue;
        tick(first);
        writeOnLine(first, g.other_rows.map((x) => x.label).join(' / '));
        const target = r.cells.at(-1).cell.node;
        g.other_rows.forEach((x, i) => {
          const line = `${g.other_rows.length > 1 ? `${x.label}: ` : ''}☒ ${x.measures.join('   ☒ ')}`;
          if (i === 0 && textOf(target).trim() === '') setCellText(target, line); else appendPara(target, line);
        });
        continue;
      }
      for (const c of r.cells) {
        for (const b of c.boxes) {
          const owners = sections.filter((s) => s.allSet.has(b.key));
          if (!owners.length) continue;
          const s = owners.length > 1 ? owners.reduce((best, x) => (score(x) > score(best) ? x : best)) : owners[0];
          used.add(s);
          if (!s.onSet.has(b.key)) continue;
          tick(b);
          if (b.key === 'otro') writeOnLine(b, s.other);
        }
      }
    }
    // Lo marcado que el formato no trae como casilla se escribe bajo la tabla de su sección.
    for (const s of used) {
      if (!s.extra?.length || s.done || score(s) < 2) continue;
      const parent = parentOf(table.node);
      if (!parent) continue;
      s.done = true;
      const sample = all[0] && rows.flatMap((r) => r.cells).find((c) => c.boxes.includes(all[0]))?.cell.node;
      const line = `${s.extra_label ?? 'Además'}: ${s.extra.join(', ')}`;
      const p = sample ? likePara(sample, line, { indent: true }) : el('w:p', '', textRuns(line, null));
      p.selfClosing = false;
      parent.children.splice(parent.children.indexOf(table.node) + 1, 0, p);
    }

    // Datos escritos en su recuadro (etiqueta arriba, dato abajo) y firmas «Nombre: … Firma: …».
    for (const r of rows) {
      for (const c of r.cells) {
        if (c.boxes.length || written.has(c.cell.node)) continue;
        // «FECHA ___ / ___ / _____»: la etiqueta se compara sin su línea para escribir.
        const key = norm(c.cell.text).replace(/[\s/\-]+$/, '');
        if (!key) continue;
        // El texto de una casilla solo se escribe si es un dato pedido (p. ej. «Otros riesgos: …»).
        if (c.cell.labelOfBox && !wanted.some((x) => !x.done && x.keys.includes(key))) continue;
        const next = r.cells[r.cells.indexOf(c) + 1]?.cell;
        const w = wanted.find((x) => !x.done && x.keys.includes(key) && (!x.side || next));
        if (w) {
          w.done = true;
          // El dato va en el mismo recuadro de la etiqueta o, si el formato lo pide al lado, en la celda vecina.
          // Título solo en su fila (p. ej. «OBSERVACIONES») y un recuadro vacío debajo: el dato va abajo.
          const down = r.cells.length === 1 ? rows[rows.indexOf(r) + 1] : null;
          const box = down?.cells.length === 1 && !down.cells[0].boxes.length && textOf(down.cells[0].cell.node).trim() === '' ? down.cells[0].cell.node : null;
          if (!w.side && box) { setCellText(box, w.value); written.add(box); }
          else if (!w.side) fillInCell(c.cell.node, w.value, valueRPr);
          else if (textOf(next.node).trim() === '') setCellText(next.node, w.value);
          else appendPara(next.node, w.value);
          continue;
        }
        const sg = signs.find((x) => !x.done && /nombre|firma/.test(key) && x.keys.some((k) => key.startsWith(k)));
        if (sg) { sg.done = true; signCell(c.cell.node, sg, putImage); continue; }
        // Etiqueta en una celda y la firma en la de al lado.
        const side = signs.find((x) => !x.done && x.keys.includes(key));
        if (side && next && /nombre|firma/.test(norm(next.text))) { side.done = true; signCell(next.node, side, putImage); }
      }
    }

    // Verificación con columnas SÍ / NO / N/A: cada pregunta se ubica por su texto.
    const head = rows.findIndex((r) => r.cells.some((c) => norm(c.cell.text) === 'si') && r.cells.some((c) => norm(c.cell.text) === 'no'));
    if (head >= 0 && g.checks?.length) {
      const col = (re) => rows[head].cells.find((c) => re.test(norm(c.cell.text)))?.cell.gridStart ?? null;
      const grid = { si: col(/^si$/), no: col(/^no$/), na: col(/^(n ?\/ ?a|na|no aplica)$/) };
      for (const r of rows.slice(head + 1)) {
        const q = norm(r.cells[0]?.cell.text).replace(/^\d+\s+/, '');
        const check = q && g.checks.find((k) => norm(k.text) === q);
        if (!check || grid[check.answer] === null || grid[check.answer] === undefined) continue;
        const target = cellAt(table.rows, rows.indexOf(r), grid[check.answer]);
        if (target && !markBox(target.node)) setCellText(target.node, 'X', { center: true });
      }
    }

    // Pasos de la tarea: usa las filas numeradas del formato y agrega filas iguales si faltan.
    const sh = rows.findIndex((r) => r.cells.some((c) => /^(paso|etapas?)\b/.test(norm(c.cell.text))) && r.cells.some((c) => /^(control|medidas)\b/.test(norm(c.cell.text))));
    if (sh >= 0 && g.steps?.length) {
      const hc = rows[sh].cells.map((c) => norm(c.cell.text));
      const at = { num: hc.findIndex((h) => /^(n°|n º|no|nro|n|#)$/.test(h)), text: hc.findIndex((h) => /^(paso|etapas?)\b/.test(h)), risk: hc.findIndex((h) => /^(riesgo|peligro)/.test(h)), control: hc.findIndex((h) => /^(control|medidas)\b/.test(h)) };
      const free = table.rows.slice(sh + 1).filter((r) => r.cells.length === hc.length && r.cells[at.text]?.text === '');
      if (free.length) {
        const template = clone(free.at(-1).node);
        let last = free.at(-1).node;
        const written = [];
        g.steps.forEach((st, i) => {
          let node = free[i]?.node;
          if (!node) {
            node = blankRow(template);
            table.node.children.splice(table.node.children.indexOf(last) + 1, 0, node);
            last = node;
          }
          const tcs = kids(node, 'w:tc');
          if (at.num >= 0 && !free[i]) setCellText(tcs[at.num], String(i + 1), { center: true });
          setCellText(tcs[at.text], st.text);
          if (at.risk >= 0) setCellText(tcs[at.risk], st.risk);
          setCellText(tcs[at.control], st.control);
          written.push(tcs[at.text], tcs[at.risk], tcs[at.control]);
        });
        // Muchas etapas: la letra se achica un poco para que la AST quepa en sus hojas.
        const chars = g.steps.reduce((n, st) => n + `${st.text}${st.risk ?? ''}${st.control}`.length, 0);
        const sz = chars <= 2200 ? null : chars <= 3400 ? 14 : 13;
        if (sz) for (const tc of written.filter(Boolean)) shrinkCell(tc, sz);
      }
    }
  }
}

// Tamaño de letra (medios puntos) de todo el texto de una celda.
function shrinkCell(tc, sz) {
  for (const r of findAll(tc, 'w:r')) {
    let rPr = kid(r, 'w:rPr');
    if (!rPr) { rPr = el('w:rPr'); r.children.unshift(rPr); }
    rPr.selfClosing = false;
    rPr.children = rPr.children.filter((c) => c.name !== 'w:sz' && c.name !== 'w:szCs');
    // Orden del esquema: sz y szCs van antes de resaltado, subrayado, idioma, etc.
    const at = rPr.children.findIndex((c) => ['w:highlight', 'w:u', 'w:effect', 'w:bdr', 'w:shd', 'w:fitText', 'w:vertAlign', 'w:rtl', 'w:cs', 'w:em', 'w:lang', 'w:eastAsianLayout', 'w:specVanish', 'w:oMath'].includes(c.name));
    rPr.children.splice(at < 0 ? rPr.children.length : at, 0, el('w:sz', ` w:val="${sz}"`), el('w:szCs', ` w:val="${sz}"`));
  }
}

// Bloque de firma: «Nombre: ____  Hora: __:__  Firma: ____» en una línea, o en varias con la línea para firmar y «Firma» debajo.
function signCell(tc, { name, time, signature, cargo, date }, putImage) {
  const png = dataUrlPng(signature);
  const ps = kids(tc, 'w:p');
  let placed = false;
  for (const p of ps) {
    for (const n of findAll(p, 'w:t')) {
      const node = n.children?.[0];
      if (node?.text === undefined) continue;
      let t = node.text;
      if (name) t = t.replace(/(nombre\s*:)[\s_]*(?=hora\s*:|fecha\s*:|firma\s*:|$)/i, (_, l) => `${l} ${escText(name)}    `);
      if (time) t = t.replace(/(hora\s*:)[\s_:]*(?=fecha\s*:|firma\s*:|$)/i, (_, l) => `${l} ${time}    `);
      if (cargo) t = t.replace(/(cargo\s*:)[\s_]*(?=fecha\s*:|firma\s*:|$)/i, (_, l) => `${l} ${escText(cargo)}    `);
      if (date) t = t.replace(/(fecha\s*:)[\s_/]*(?=hora\s*:|firma\s*:|$)/i, (_, l) => `${l} ${date}    `);
      if (png && !placed && /firma\s*:/i.test(t)) { node.text = t.replace(/(firma\s*:)[\s_]*$/i, '$1 '); placed = true; putImage(tc, png, 3.5, 1, p); continue; }
      node.text = t.replace(/\s+$/, (m) => (m.length > 3 ? '' : m));
    }
  }
  if (!png || placed) return;
  // La firma va sobre la línea: en el renglón vacío que la antecede o, si no hay, en la misma línea.
  const at = ps.findIndex((p) => norm(textOf(p)) === 'firma');
  const line = at > 0 && /_{5,}/.test(textOf(ps[at - 1])) ? ps[at - 1] : null;
  if (!line) return;
  const target = at > 1 && textOf(ps[at - 2]).trim() === '' ? ps[at - 2] : line;
  target.selfClosing = false;
  // Misma alineación que la línea, para que la firma quede sobre ella.
  const jc = kid(kid(line, 'w:pPr'), 'w:jc');
  if (target !== line && jc) {
    let pPr = kid(target, 'w:pPr');
    if (!pPr) { pPr = el('w:pPr'); target.children.unshift(pPr); }
    pPr.selfClosing = false;
    pPr.children = pPr.children.filter((c) => c.name !== 'w:jc');
    const i = pPr.children.findIndex((c) => ['w:textDirection', 'w:textAlignment', 'w:outlineLvl', 'w:rPr', 'w:sectPr', 'w:pPrChange'].includes(c.name));
    pPr.children.splice(i < 0 ? pPr.children.length : i, 0, clone(jc));
  }
  putImage(tc, png, 3.5, 1, target);
}

// data: { fields: {clave: texto | dataURL de firma}, marks: [claves], attendees: [{ name, rut, cargo, empresa, firma }], answers: [{ num, answer: 'si'|'no'|'na' }] }
export function fillDocx(buf, mapping, data) {
  const { files, root } = loadDocx(buf);
  const tables = tablesOf(root);
  const cell = (at) => tables[at?.t]?.rows[at.r]?.cells[at.c]?.node ?? null;
  const media = [];
  let relsXml = files.get('word/_rels/document.xml.rels')?.toString('utf8') ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  let picId = 9000;

  const putImage = (tc, png, maxCmW = 4, maxCmH = 1.4, para = null) => {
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
    (para ?? firstParagraph(tc)).children.push(drawingRun(rid, picId, Math.round(w * scale), Math.round(h * scale)));
  };

  const valueRPr = valuePropsOf((mapping.fields ?? []).filter((f) => f.in_cell).map((f) => cell(f.at)).filter(Boolean));
  const written = new Set();
  for (const f of mapping.fields ?? []) {
    const value = data.fields?.[f.key];
    if (value === undefined || value === null || value === '') continue;
    const tc = cell(f.at);
    written.add(tc);
    if (f.image || String(value).startsWith('data:image/png')) putImage(tc, dataUrlPng(value));
    // También los formatos guardados antes de detectar «etiqueta y dato en el mismo recuadro»: si la celda elegida es la de
    // la etiqueta, el dato va bajo ella (o en su línea «____»), no pegado a la etiqueta.
    else if (f.in_cell || (!f.key.startsWith('comentarios') && isLabelCell(tc))) fillInCell(tc, value, valueRPr);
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
    // Con dos grupos de columnas: primero se llena la izquierda, luego la derecha y, si faltan, se agregan filas.
    const two = att.columns.second;
    const cap = att.rows.length * (two ? 2 : 1);
    data.attendees.forEach((a, n) => {
      const right = Boolean(two) && n >= att.rows.length && n < cap;
      const i = right ? n - att.rows.length : n < att.rows.length ? n : n - (cap - att.rows.length);
      const cols = right ? two : att.columns;
      let rowNode;
      if (right || i < att.rows.length) rowNode = table.rows[att.rows[i]].node;
      else {
        rowNode = blankRow(template);
        parent.children.splice(parent.children.indexOf(insertAfter) + 1, 0, rowNode);
      }
      insertAfter = rowNode;
      const tcs = kids(rowNode, 'w:tc');
      const put = (col, value) => { if (col !== null && col !== undefined && value) setCellText(tcs[col], value); };
      if (!right && att.columns.num !== null && att.columns.num !== undefined && i >= att.rows.length) put(att.columns.num, String(i + 1));
      put(cols.name, a.name);
      put(cols.rut, a.rut);
      put(cols.cargo, a.cargo);
      put(cols.empresa, a.empresa);
      put(cols.horas, a.horas);
      if (cols.firma !== null && cols.firma !== undefined) putImage(tcs[cols.firma], dataUrlPng(a.firma), 3.5, 1);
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
        rowNode = blankRow(template);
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
      const target = cellAt((tables[item.t ?? chk.t] ?? table).rows, item.r, grid);
      if (target && !markBox(target.node)) setCellText(target.node, 'X', { center: true });
    }
  }

  // AST guiada: casillas, datos del trabajo, verificación, pasos y firmas, ubicados por su texto.
  if (data.guide) fillGuide(root, tables, data.guide, { putImage, valueRPr, written });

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
