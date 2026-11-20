// Genera un .docx sencillo (encabezado de control + texto con títulos y viñetas) sin dependencias.
import { zip } from './zip.js';

const x = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Negritas con **texto**.
function runs(text, extra = '') {
  return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part) => {
    const bold = part.startsWith('**') && part.endsWith('**');
    const t = bold ? part.slice(2, -2) : part;
    return `<w:r><w:rPr>${bold ? '<w:b/>' : ''}${extra}</w:rPr><w:t xml:space="preserve">${x(t)}</w:t></w:r>`;
  }).join('');
}

const para = (text, style = null) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs(text)}</w:p>`;

function cell(label, value, width) {
  return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${runs(label, '<w:sz w:val="14"/><w:color w:val="5B6B66"/>')}</w:p><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${runs(value, '<w:b/><w:sz w:val="18"/>')}</w:p></w:tc>`;
}

export function textToDocx({ company, code, title, version, date, status, content }) {
  const body = [];
  const border = '<w:top w:val="single" w:sz="4" w:color="AAB4B0"/><w:left w:val="single" w:sz="4" w:color="AAB4B0"/><w:bottom w:val="single" w:sz="4" w:color="AAB4B0"/><w:right w:val="single" w:sz="4" w:color="AAB4B0"/><w:insideH w:val="single" w:sz="4" w:color="AAB4B0"/><w:insideV w:val="single" w:sz="4" w:color="AAB4B0"/>';
  body.push(`<w:tbl><w:tblPr><w:tblW w:w="9638" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3638"/><w:gridCol w:w="2000"/><w:gridCol w:w="1500"/><w:gridCol w:w="2500"/></w:tblGrid>
<w:tr>${cell('Empresa', company, 3638)}${cell('Código', code, 2000)}${cell('Versión', version ? String(version) : 'Borrador', 1500)}${cell(version ? 'Aprobado' : 'Estado', version ? date : status, 2500)}</w:tr></w:tbl>`);
  body.push(para(title, 'Title'));
  let first = true;
  for (const raw of String(content ?? '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (line.startsWith('# ')) {
      // El primer título repite el nombre del documento: se omite.
      if (first && line.slice(2).trim().toLowerCase() === String(title).trim().toLowerCase()) { first = false; continue; }
      body.push(para(line.slice(2), 'Heading1'));
    } else if (line.startsWith('## ')) body.push(para(line.slice(3), 'Heading2'));
    else if (/^\s*[-•*] /.test(line)) body.push(para(line.replace(/^\s*[-•*] /, ''), 'ListBullet'));
    else body.push(para(line));
    first = false;
  }
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:lang w:val="es-CL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="360" w:after="240"/></w:pPr><w:rPr><w:b/><w:caps/><w:color w:val="1C5A4C"/><w:sz w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1C5A4C"/><w:sz w:val="26"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="17211E"/><w:sz w:val="23"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/><w:ind w:left="567" w:hanging="283"/></w:pPr></w:style>
</w:styles>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="567" w:hanging="283"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>' },
    { name: 'word/document.xml', data: doc },
    { name: 'word/styles.xml', data: styles },
    { name: 'word/numbering.xml', data: numbering },
  ]);
}

// Texto plano de un .docx (para clasificar archivos subidos).
export function docxText(files) {
  const xml = files.get('word/document.xml')?.toString('utf8') ?? '';
  return xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\n{2,}/g, '\n').trim();
}

// Word editado por la empresa → texto simple del editor (# títulos, ## subtítulos, - viñetas, **negritas**).
// Omite la tabla de control que agrega Prevenzo (Empresa, Código, Versión).
export function docxToMarkdown(files) {
  const xml = files.get('word/document.xml')?.toString('utf8');
  if (!xml) throw new Error('El archivo no es un Word válido.');
  const body = xml.slice(xml.indexOf('<w:body'), xml.lastIndexOf('</w:body>'));
  const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const runsText = (p) => {
    let out = '';
    for (const r of p.match(/<w:r[ >][\s\S]*?<\/w:r>/g) ?? []) {
      const t = (r.match(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g) ?? []).map((x) => decode(x.replace(/<[^>]+>/g, ''))).join('')
        + (/<w:tab\/>/.test(r) ? ' ' : '');
      if (!t) continue;
      const bold = /<w:b\/>|<w:b w:val="(true|1)"\/>/.test(r);
      out += bold && t.trim() ? `**${t.trim()}**${/\s$/.test(t) ? ' ' : ''}` : t;
    }
    return out.replace(/\*\*\s*\*\*/g, '').trim();
  };
  const para = (p) => {
    const text = runsText(p);
    if (!text) return null;
    const style = /<w:pStyle w:val="([^"]+)"/.exec(p)?.[1] ?? '';
    if (/^(Title|Titulo|Ttulo|Heading1|Ttulo1|Titulo1)$/i.test(style)) return `# ${text.replace(/\*\*/g, '')}`;
    if (/^(Heading[2-9]|Ttulo[2-9]|Titulo[2-9]|Subtitle)$/i.test(style)) return `## ${text.replace(/\*\*/g, '')}`;
    if (/List|Vi(ñ|n)eta|Prrafodelista/i.test(style) || /<w:numPr>/.test(p)) return `- ${text}`;
    return text;
  };
  const out = [];
  const tokens = body.match(/<w:tbl>[\s\S]*?<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) ?? [];
  tokens.forEach((tok, idx) => {
    if (tok.startsWith('<w:tbl>')) {
      const rows = (tok.match(/<w:tr[ >][\s\S]*?<\/w:tr>/g) ?? []).map((tr) => (tr.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map((tc) => (tc.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map(runsText).filter(Boolean).join(' ')));
      const flat = rows.flat().join(' ');
      if (idx === 0 && /Código/.test(flat) && /Versi/.test(flat)) return; // tabla de control
      for (const r of rows) if (r.some(Boolean)) out.push(`- ${r.filter(Boolean).join(' · ')}`);
      return;
    }
    const line = para(tok);
    if (line) out.push(line);
  });
  // Línea en blanco entre bloques, salvo dentro de una lista.
  return out.reduce((acc, line, i) => acc + (i && !(line.startsWith('- ') && out[i - 1].startsWith('- ')) ? '\n\n' : i ? '\n' : '') + line, '').trim();
}
