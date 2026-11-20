// Arma un PDF a partir de fotos JPEG (una página por foto, tamaño carta/A4 con la imagen ajustada).
// Sirve para documentos firmados en papel que se fotografían con el celular: se guardan y se abren como PDF.
// Sin dependencias: el JPEG va tal cual dentro del PDF (filtro DCTDecode).

const A4 = [595.28, 841.89];
const MARGIN = 18;

// Ancho, alto y componentes de color desde el marcador SOF del JPEG.
export function jpegInfo(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('No es un JPEG.');
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    // SOF0..SOF15 salvo DHT (C4), JPG (C8) y DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), components: buf[i + 9] };
    }
    i += 2 + len;
  }
  throw new Error('JPEG sin dimensiones.');
}

export function jpegsToPdf(jpegs, { title = 'Documento' } = {}) {
  const objs = []; // contenido de cada objeto (índice + 1 = número de objeto)
  const add = (content) => { objs.push(content); return objs.length; };
  const catalog = add(null);
  const pages = add(null);
  const kids = [];
  for (const jpg of jpegs) {
    const { width, height, components } = jpegInfo(jpg);
    const cs = components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const decode = components === 4 ? ' /Decode [1 0 1 0 1 0 1 0]' : '';
    const img = add(Buffer.concat([
      Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} /BitsPerComponent 8${decode} /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`, 'latin1'),
      jpg, Buffer.from('\nendstream', 'latin1'),
    ]));
    // Página A4 en la orientación de la foto; la imagen se ajusta dentro del margen.
    const [pw, ph] = width > height ? [A4[1], A4[0]] : A4;
    const s = Math.min((pw - 2 * MARGIN) / width, (ph - 2 * MARGIN) / height);
    const w = width * s; const h = height * s;
    const x = (pw - w) / 2; const y = (ph - h) / 2;
    const draw = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
    const content = add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${pw.toFixed(2)} ${ph.toFixed(2)}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const safeTitle = String(title).replace(/[()\\]/g, '').replace(/[^\x20-\x7e\xa0-\xff]/g, '?').slice(0, 120);
  const info = add(`<< /Title (${safeTitle}) /Producer (Prevenzo) >>`);

  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = parts[0].length;
  const offsets = [];
  objs.forEach((o, n) => {
    const body = Buffer.isBuffer(o) ? o : Buffer.from(o, 'latin1');
    const chunk = Buffer.concat([Buffer.from(`${n + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')]);
    offsets.push(offset);
    offset += chunk.length;
    parts.push(chunk);
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}
