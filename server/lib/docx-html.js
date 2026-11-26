// Vista HTML fiel de un .docx para imprimir o guardar como PDF desde el navegador
// (el hosting no tiene Word ni LibreOffice para convertir). Cubre tablas, celdas combinadas,
// bordes, sombreado, negritas, tamaños, alineación, imágenes (logo y firmas) y encabezado/pie.
import { loadDocx } from './docx.js';
import { attr, kid, kids, parseXml, unescText } from './xml.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const twipToPt = (tw) => Number(tw) / 20;
const emuToPt = (emu) => Number(emu) / 12700;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };

function relsMap(files, part) {
  const relsName = part.replace(/^word\//, 'word/_rels/') + '.rels';
  const xml = files.get(relsName)?.toString('utf8') ?? '';
  const map = new Map();
  for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1];
    const target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) map.set(id, target.startsWith('/') ? target.slice(1) : `word/${target.replace(/^\.\//, '')}`);
  }
  return map;
}

function borderCss(b) {
  if (!b) return null;
  const val = attr(b, 'w:val');
  if (!val || val === 'nil' || val === 'none') return 'none';
  const sz = Math.max(0.5, Number(attr(b, 'w:sz') ?? 4) / 8);
  const color = attr(b, 'w:color');
  const style = val === 'double' ? 'double' : val === 'dotted' ? 'dotted' : val === 'dashed' ? 'dashed' : 'solid';
  return `${val === 'double' ? Math.max(2.5, sz * 3) : sz}pt ${style} ${color && color !== 'auto' ? `#${color}` : '#000'}`;
}

function runStyle(rPr) {
  if (!rPr) return '';
  const css = [];
  if (kid(rPr, 'w:b') && attr(kid(rPr, 'w:b'), 'w:val') !== '0' && attr(kid(rPr, 'w:b'), 'w:val') !== 'false') css.push('font-weight:700');
  if (kid(rPr, 'w:i') && attr(kid(rPr, 'w:i'), 'w:val') !== '0') css.push('font-style:italic');
  if (kid(rPr, 'w:u') && attr(kid(rPr, 'w:u'), 'w:val') !== 'none') css.push('text-decoration:underline');
  const sz = attr(kid(rPr, 'w:sz'), 'w:val');
  if (sz) css.push(`font-size:${Number(sz) / 2}pt`);
  const color = attr(kid(rPr, 'w:color'), 'w:val');
  if (color && color !== 'auto') css.push(`color:#${color}`);
  const font = attr(kid(rPr, 'w:rFonts'), 'w:ascii');
  if (font) css.push(`font-family:'${font.replace(/'/g, '')}',Arial,sans-serif`);
  const hl = attr(kid(rPr, 'w:highlight'), 'w:val');
  if (hl && hl !== 'none') css.push(`background:${hl}`);
  return css.join(';');
}

// refs: marca cada celda de las tablas del cuerpo con data-ref="tabla.fila.celda" (para el editor de campos).
// fragment: devuelve solo la página (sin <html>) para insertarla en la aplicación.
export function docxToHtml(buf, { title = 'Documento', refs = false, fragment = false, labels = {} } = {}) {
  const { files, root } = loadDocx(buf);
  const body = root.children.find((c) => c.name === 'w:document')?.children.find((c) => c.name === 'w:body');
  const sect = kid(body, 'w:sectPr');
  const pgW = Number(attr(kid(sect, 'w:pgSz'), 'w:w') ?? 11906);
  const mar = kid(sect, 'w:pgMar');
  const ml = Number(attr(mar, 'w:left') ?? 1134);
  const mr = Number(attr(mar, 'w:right') ?? 1134);
  const contentPt = twipToPt(pgW - ml - mr);

  const stylesXml = files.has('word/styles.xml') ? parseXml(files.get('word/styles.xml').toString('utf8')) : null;
  const styleBorders = (id, depth = 0) => {
    if (!stylesXml || depth > 4) return null;
    const st = stylesXml.children.find((c) => c.name === 'w:styles')?.children.find((c) => c.name === 'w:style' && attr(c, 'w:styleId') === id);
    if (!st) return null;
    const own = kid(kid(st, 'w:tblPr'), 'w:tblBorders');
    if (own) return own;
    const base = attr(kid(st, 'w:basedOn'), 'w:val');
    return base ? styleBorders(base, depth + 1) : null;
  };
  const imageCache = new Map();
  const imageData = (rels, rid) => {
    const target = rels.get(rid);
    if (!target || !files.has(target)) return null;
    if (!imageCache.has(target)) {
      const ext = target.split('.').pop().toLowerCase();
      if (!MIME[ext]) return null;
      imageCache.set(target, `data:${MIME[ext]};base64,${files.get(target).toString('base64')}`);
    }
    return imageCache.get(target);
  };

  const renderRuns = (p, rels) => {
    let html = '';
    for (const c of p.children ?? []) {
      if (c.name === 'w:r') {
        const style = runStyle(kid(c, 'w:rPr'));
        let inner = '';
        for (const x of c.children) {
          if (x.name === 'w:t') inner += esc(unescText(x.children.map((t) => t.text ?? '').join('')));
          else if (x.name === 'w:tab') inner += '&emsp;';
          else if (x.name === 'w:br' || x.name === 'w:cr') inner += '<br>';
          else if (x.name === 'w:drawing' || x.name === 'w:pict' || x.name === 'mc:AlternateContent') {
            const all = JSON.stringify(x);
            const rid = /"r:embed=\\"([^\\]+)\\"/.exec(all)?.[1] ?? /r:embed=\\"([^\\]+)\\"/.exec(all)?.[1] ?? /r:id=\\"([^\\]+)\\"/.exec(all)?.[1];
            const ext = /cx=\\"(\d+)\\" cy=\\"(\d+)\\"/.exec(all);
            const src = rid ? imageData(rels, rid) : null;
            if (src) inner += `<img src="${src}" style="${ext ? `width:${emuToPt(ext[1]).toFixed(1)}pt;height:${emuToPt(ext[2]).toFixed(1)}pt` : 'max-width:100%'}" alt="">`;
          }
        }
        html += style ? `<span style="${style}">${inner}</span>` : inner;
      } else if (c.name === 'w:hyperlink' || c.name === 'w:smartTag' || c.name === 'w:sdt' || c.name === 'w:sdtContent' || c.name === 'w:ins') {
        html += renderRuns(c, rels);
      }
    }
    return html;
  };

  const renderParagraph = (p, rels) => {
    const pPr = kid(p, 'w:pPr');
    const jc = attr(kid(pPr, 'w:jc'), 'w:val');
    const align = { center: 'center', right: 'right', end: 'right', both: 'justify' }[jc] ?? 'left';
    const base = runStyle(kid(pPr, 'w:rPr'));
    const content = renderRuns(p, rels);
    return `<p style="text-align:${align};${base}">${content || '&nbsp;'}</p>`;
  };

  let topIndex = 0;
  const renderTable = (tbl, rels, top = false) => {
    const tIndex = top ? topIndex++ : null;
    const grid = kids(kid(tbl, 'w:tblGrid'), 'w:gridCol').map((g) => twipToPt(attr(g, 'w:w') ?? 0));
    const total = grid.reduce((s, w) => s + w, 0) || contentPt;
    // Bordes: los de la tabla; si no tiene, los de su estilo (p. ej. "Table Grid"); si tampoco, sin bordes (tabla normal de Word).
    const styleName = attr(kid(kid(tbl, 'w:tblPr'), 'w:tblStyle'), 'w:val');
    const tblBorders = kid(kid(tbl, 'w:tblPr'), 'w:tblBorders') ?? (styleName ? styleBorders(styleName) : null);
    const defaultBorder = tblBorders ? (borderCss(kid(tblBorders, 'w:insideH')) ?? borderCss(kid(tblBorders, 'w:top')) ?? 'none') : 'none';
    const outer = (side) => (tblBorders ? borderCss(kid(tblBorders, `w:${side}`)) : null);
    const rows = kids(tbl, 'w:tr');
    // Celdas combinadas verticalmente: se calcula el rowspan de cada inicio.
    const layout = rows.map((tr) => {
      let g = 0;
      return kids(tr, 'w:tc').map((tc) => {
        const pr = kid(tc, 'w:tcPr');
        const span = Number(attr(kid(pr, 'w:gridSpan'), 'w:val') ?? 1);
        const vm = kid(pr, 'w:vMerge');
        const cell = { tc, pr, g, span, vm: vm ? (attr(vm, 'w:val') === 'restart' ? 'restart' : 'continue') : null, rowspan: 1 };
        g += span;
        return cell;
      });
    });
    layout.forEach((row, r) => row.forEach((cell) => {
      if (cell.vm !== 'restart') return;
      for (let k = r + 1; k < layout.length; k++) {
        const below = layout[k].find((c) => c.g === cell.g);
        if (below?.vm === 'continue') cell.rowspan += 1; else break;
      }
    }));
    const width = Math.min(total, contentPt * 1.02);
    let html = `<table style="width:${width.toFixed(1)}pt;border-collapse:collapse;table-layout:fixed;margin:0 0 6pt"><colgroup>${grid.map((w) => `<col style="width:${((w / total) * 100).toFixed(3)}%">`).join('')}</colgroup>`;
    layout.forEach((row, r) => {
      const trPr = kid(rows[r], 'w:trPr');
      const h = attr(kid(trPr, 'w:trHeight'), 'w:val');
      html += `<tr${h ? ` style="height:${twipToPt(h).toFixed(1)}pt"` : ''}>`;
      for (const cell of row) {
        if (cell.vm === 'continue') continue;
        const css = [];
        const b = kid(cell.pr, 'w:tcBorders');
        for (const side of ['top', 'left', 'bottom', 'right']) {
          const own = borderCss(kid(b, `w:${side}`) ?? kid(b, `w:${side === 'left' ? 'start' : side === 'right' ? 'end' : side}`));
          const edge = (side === 'top' && r === 0) || (side === 'bottom' && r + cell.rowspan >= layout.length) || (side === 'left' && cell.g === 0) || (side === 'right' && cell.g + cell.span >= grid.length);
          css.push(`border-${side}:${own ?? (edge ? (outer(side) ?? defaultBorder) : defaultBorder)}`);
        }
        const fill = attr(kid(cell.pr, 'w:shd'), 'w:fill');
        if (fill && fill !== 'auto') css.push(`background:#${fill}`);
        const va = attr(kid(cell.pr, 'w:vAlign'), 'w:val');
        css.push(`vertical-align:${va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : 'top'}`);
        const inner = cell.tc.children.map((x) => (x.name === 'w:p' ? renderParagraph(x, rels) : x.name === 'w:tbl' ? renderTable(x, rels) : '')).join('');
        const refAttr = refs && tIndex !== null ? ` data-ref="${tIndex}.${r}.${row.indexOf(cell)}"` : '';
        const tag = refs && tIndex !== null ? labels[`${tIndex}.${r}.${row.indexOf(cell)}`] : null;
        html += `<td${refAttr}${cell.span > 1 ? ` colspan="${cell.span}"` : ''}${cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''} style="${css.join(';')}">${inner}${tag ? `<span class="fld-tag">${esc(tag)}</span>` : ''}</td>`;
      }
      html += '</tr>';
    });
    return `${html}</table>`;
  };

  const renderBlock = (node, rels, top = false) => node.children.map((c) => {
    if (c.name === 'w:p') return renderParagraph(c, rels);
    if (c.name === 'w:tbl') return renderTable(c, rels, top);
    if (c.name === 'w:sdt') return renderBlock(kid(c, 'w:sdtContent') ?? { children: [] }, rels, top);
    return '';
  }).join('');

  const part = (type) => {
    const rid = attr(kid(sect, `w:${type}Reference`), 'r:id');
    const target = rid ? relsMap(files, 'word/document.xml').get(rid) : null;
    if (!target || !files.has(target)) return '';
    const xml = parseXml(files.get(target).toString('utf8'));
    const rootEl = xml.children.find((c) => c.name === `w:${type === 'header' ? 'hdr' : 'ftr'}`);
    return rootEl ? renderBlock(rootEl, relsMap(files, target)) : '';
  };

  const docRels = relsMap(files, 'word/document.xml');
  const header = part('header');
  const footer = part('footer');
  const main = renderBlock({ children: body.children.filter((c) => c.name !== 'w:sectPr') }, docRels, true);
  const pageW = twipToPt(pgW);
  // En Word el encabezado va a la distancia «w:header» del borde y el texto parte en el margen superior, que ya lo incluye.
  // Aquí el encabezado se dibuja antes del texto, así que el margen de arriba es solo esa distancia (sin hoja en blanco).
  const tw = (name, def) => twipToPt(Number(attr(mar, name) ?? def));
  const hasHdr = header.replace(/<[^>]*>|&nbsp;|\s/g, '') !== '' || /<img|<table/i.test(header);
  const hasFtr = footer.replace(/<[^>]*>|&nbsp;|\s/g, '') !== '' || /<img|<table/i.test(footer);
  const padTop = hasHdr ? Math.min(tw('w:header', 708), tw('w:top', 720)) : tw('w:top', 720);
  const padBottom = hasFtr ? Math.min(tw('w:footer', 708), tw('w:bottom', 720)) : tw('w:bottom', 720);
  if (fragment) {
    return `<div class="docpage" style="width:${pageW.toFixed(1)}pt;padding:24pt ${twipToPt(mr).toFixed(1)}pt 24pt ${twipToPt(ml).toFixed(1)}pt"><div class="hdr">${header}</div>${main}<div class="ftr">${footer}</div></div>`;
  }

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#e9edeb;font:10pt Arial,Helvetica,sans-serif;color:#000}
.bar{position:sticky;top:0;background:#1c5a4c;color:#fff;padding:10px 16px;display:flex;gap:12px;align-items:center;justify-content:space-between;font:14px system-ui,sans-serif;z-index:2}
.bar button{padding:8px 14px;border:0;border-radius:4px;background:#f28c28;color:#fff;font:600 14px system-ui,sans-serif;cursor:pointer}
.page{width:${pageW.toFixed(1)}pt;max-width:100%;margin:16px auto;background:#fff;padding:${padTop.toFixed(1)}pt ${twipToPt(mr).toFixed(1)}pt ${padBottom.toFixed(1)}pt ${twipToPt(ml).toFixed(1)}pt;box-shadow:0 2px 10px rgba(0,0,0,.15)}
.page p{margin:0;line-height:1.15;min-height:1em}
td{padding:1.5pt 4pt;overflow-wrap:anywhere}
td p{margin:0}
.hdr{margin-bottom:10pt}.ftr{margin-top:10pt}
@media print{body{background:#fff}.bar{display:none}.page{margin:0;box-shadow:none;width:auto;padding:0}@page{size:${pageW.toFixed(0)}pt ${twipToPt(Number(attr(kid(sect, 'w:pgSz'), 'w:h') ?? 16838)).toFixed(0)}pt;margin:${padTop.toFixed(0)}pt ${twipToPt(mr).toFixed(0)}pt ${padBottom.toFixed(0)}pt}}
</style></head><body>
<div class="bar"><span>${esc(title)}</span><button id="print" type="button">Imprimir o guardar como PDF</button></div>
<div class="page"><div class="hdr">${header}</div>${main}<div class="ftr">${footer}</div></div>
<script src="/report.js"></script></body></html>`;
}
