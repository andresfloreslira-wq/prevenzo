// Lectura mínima de planillas .xlsx (primera hoja): devuelve las filas como listas de textos.
import { unzip } from './zip.js';

// Entidades XML, incluidas las numéricas (Excel puede guardar tildes y viñetas como &#237; o &#x2022;).
const point = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => point(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => point(Number(d))).replace(/&amp;/g, '&');
const colIndex = (ref) => {
  const letters = /^[A-Z]+/.exec(ref)[0];
  return [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
};

function parseSheet(sheet, shared) {
  const rows = [];
  for (const row of sheet.match(/<row[ >][\s\S]*?<\/row>|<row [^>]*\/>/g) ?? []) {
    const cells = [];
    for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const ref = /r="([A-Z]+)\d+"/.exec(c)?.[1];
      const type = /t="([^"]+)"/.exec(c)?.[1];
      let v = '';
      if (type === 'inlineStr') v = decode((c.match(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join(''));
      else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(c)?.[1] ?? '';
        v = type === 's' ? shared[Number(raw)] ?? '' : decode(raw);
        if (type !== 's' && type !== 'str' && /s="\d+"/.test(c) && /^\d{5}(\.\d+)?$/.test(v)) v = { serial: Number(v) };
      }
      cells[ref ? colIndex(ref) : cells.length] = v;
    }
    const r = /<row [^>]*\br="(\d+)"/.exec(row)?.[1];
    const out = Array.from(cells, (x) => x ?? '');
    if (r) out.rowNumber = Number(r);
    rows.push(out);
  }
  return rows;
}

function openBook(buf) {
  const files = unzip(buf);
  const shared = [];
  const ss = files.get('xl/sharedStrings.xml')?.toString('utf8');
  if (ss) for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) ?? []) shared.push(decode((si.match(/<t(?: [^>]*)?>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, '')).join('')));
  const wb = files.get('xl/workbook.xml')?.toString('utf8') ?? '';
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const sheets = [...wb.matchAll(/<sheet [^>]*?\/?>/g)].map((m) => ({ name: decode(/name="([^"]*)"/.exec(m[0])?.[1] ?? ''), rid: /r:id="([^"]+)"/.exec(m[0])?.[1] }));
  const pathOf = (rid) => {
    const target = rid ? new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels) : null;
    return target ? `xl/${(target[1] ?? target[2]).replace(/^\/?xl\//, '')}` : null;
  };
  return { files, shared, sheets, pathOf };
}

export function readXlsx(buf) {
  const { files, shared, sheets, pathOf } = openBook(buf);
  const path = pathOf(sheets[0]?.rid) ?? 'xl/worksheets/sheet1.xml';
  const sheet = (files.get(path) ?? files.get('xl/worksheets/sheet1.xml'))?.toString('utf8');
  if (!sheet) throw new Error('La planilla no tiene hojas.');
  return parseSheet(sheet, shared);
}

// Todas las hojas: [{ name, rows }].
export function readXlsxSheets(buf) {
  const { files, shared, sheets, pathOf } = openBook(buf);
  const out = [];
  for (const s of sheets) {
    const xml = files.get(pathOf(s.rid) ?? '')?.toString('utf8');
    if (xml) out.push({ name: s.name, rows: parseSheet(xml, shared) });
  }
  if (!out.length) throw new Error('La planilla no tiene hojas.');
  return out;
}

// Número de serie de Excel → AAAA-MM-DD.
export const serialToIso = (n) => new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
