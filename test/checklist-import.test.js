import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { zip } from '../server/lib/zip.js';
import { checklistFromDocx } from '../server/lib/checklist-import.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
// .docx mínimo: bloques de párrafos ({ p, num }) y tablas (filas de celdas: texto o { text, span }).
function docx(blocks) {
  const cell = (c) => { const o = typeof c === 'string' ? { text: c } : c; return `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ''}</w:tcPr><w:p>${o.text ? `<w:r><w:t xml:space="preserve">${o.text}</w:t></w:r>` : ''}</w:p></w:tc>`; };
  const body = blocks.map((b) => (Array.isArray(b)
    ? `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(6)}</w:tblGrid>${b.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl>`
    : `<w:p>${b.num ? '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>' : ''}<w:r><w:t xml:space="preserve">${b.p}</w:t></w:r></w:p>`)).join('');
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr/></w:body></w:document>` },
  ]);
}
const dataUrl = (buf) => `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${buf.toString('base64')}`;

const TABLA = docx([
  { p: 'CHECKLIST DE ANDAMIOS' },
  [['Obra:', '', 'Fecha:', ''], ['Nombre inspector:', '', 'Firma', '']],
  [['N°', 'Aspecto a verificar', 'Cumple', 'No cumple', 'N/A', 'Observaciones'],
    [{ text: 'BASE Y APOYOS', span: 6 }],
    ['1', 'Placas base y husillos en buen estado', '', '', '', ''],
    ['2', '¿Está nivelado y aplomado?', '', '', '', ''],
    [{ text: 'PLATAFORMAS', span: 6 }],
    ['3', 'Plataformas completas con rodapié', '', '', '', ''],
    ['4', 'Barandas a 1 m con baranda intermedia', '', '', '', '']],
  [['5', 'Tarjeta verde instalada y firmada', '', '', '', ''], ['6', 'Trabajadores usan arnés con línea de vida', '', '', '', '']],
]);
const LISTA = docx([{ p: 'Inspección de bodega' }, { p: 'Pasillos despejados y demarcados', num: true }, { p: 'Extintores vigentes y señalizados', num: true }, { p: '3. Orden y aseo en estanterías' }, { p: 'Texto suelto que no es pregunta' }]);

test('tabla con Cumple / No cumple: toma las preguntas, salta secciones, datos y sigue en la tabla siguiente', async () => {
  const r = await checklistFromDocx(TABLA, 'andamios.docx');
  assert.equal(r.source, 'tabla');
  assert.equal(r.name, 'CHECKLIST DE ANDAMIOS');
  assert.deepEqual(r.items.map((i) => i.text), ['Placas base y husillos en buen estado', '¿Está nivelado y aplomado?', 'Plataformas completas con rodapié',
    'Barandas a 1 m con baranda intermedia', 'Tarjeta verde instalada y firmada', 'Trabajadores usan arnés con línea de vida']);
  assert.equal(r.items.at(-1).severity, 'critico');
});

test('lista numerada o con números escritos', async () => {
  const r = await checklistFromDocx(LISTA, 'Inspeccion_bodega.docx');
  assert.equal(r.source, 'lista');
  assert.equal(r.name, 'Inspección de bodega');
  assert.deepEqual(r.items.map((i) => i.text), ['Pasillos despejados y demarcados', 'Extintores vigentes y señalizados', 'Orden y aseo en estanterías']);
  assert.equal(r.items[2].severity, 'leve');
});

let app; let admin; let sup;
before(async () => { app = await startServer(); admin = await app.client('admin@demo.hseq.cl'); sup = await app.client('munoz@demo.hseq.cl'); });
after(() => app.close());

test('POST /api/templates/from-docx propone el checklist sin guardarlo', async () => {
  const before = app.db.prepare('SELECT COUNT(*) n FROM templates').get().n;
  const r = await admin.post('/api/templates/from-docx', { data_url: dataUrl(TABLA), filename: 'andamios.docx' });
  assert.equal(r.status, 200);
  assert.equal(r.json.items.length, 6);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM templates').get().n, before);
  const save = await admin.post('/api/templates', { name: r.json.name, items: r.json.items, cargos: [] });
  assert.equal(save.status, 201);
  const again = await admin.post('/api/templates/from-docx', { data_url: dataUrl(TABLA), filename: 'andamios.docx' });
  assert.equal(again.json.name, 'CHECKLIST DE ANDAMIOS (2)');
  const empty = await admin.post('/api/templates/from-docx', { data_url: dataUrl(docx([{ p: 'Hola' }])), filename: 'x.docx' });
  assert.equal(empty.status, 422);
  const bad = await admin.post('/api/templates/from-docx', { data_url: 'data:application/pdf;base64,JVBERi0=', filename: 'x.pdf' });
  assert.equal(bad.status, 400);
  const denied = await sup.post('/api/templates/from-docx', { data_url: dataUrl(TABLA), filename: 'a.docx' });
  assert.equal(denied.status, 403);
});

test('el Word cargado como formato del checklist: detecta Cumple / No cumple y la vista previa marca cada pregunta', async () => {
  const r = await admin.post('/api/templates/from-docx', { data_url: dataUrl(TABLA), filename: 'andamios.docx' });
  const t = await admin.post('/api/templates', { name: 'Andamios formato', items: r.json.items, cargos: [] });
  const f = await admin.post('/api/forms', { data_url: dataUrl(TABLA), filename: 'andamios.docx', kind: 'inspeccion', inspection_template_id: t.json.id, create_template: false });
  assert.equal(f.status, 201, f.text);
  assert.equal(f.json.detected.checklist, 4); // la primera tabla del checklist (la que sigue en otra página se llena por orden en el sistema)
  const prev = await admin.get(`/api/forms/${f.json.id}/sample`);
  assert.equal(prev.status, 200);
  assert.match(prev.headers.get('content-type'), /text\/html/);
  assert.match(prev.text, /Imprimir o guardar como PDF/);
  assert.equal((prev.text.match(/>X</g) ?? []).length, 4);
  assert.equal((await sup.get(`/api/forms/${f.json.id}/sample`)).status, 403);
});

test('el nombre no arrastra código, versión ni fecha del encabezado', async () => {
  const d = docx([{ p: 'FORMATO AUTOCHEQUEO DE VEHÍCULO LIVIANO Código: B&amp;M-SGI-HSEQ-F014 Versión: 02 Fecha: Octubre 2026 Página: de' },
    [['N°', 'Ítem', 'SI', 'NO'], ['1', 'Luces operativas', '', ''], ['2', 'Neumáticos en buen estado', '', '']]]);
  const r = await checklistFromDocx(d, 'x.docx');
  assert.equal(r.name, 'FORMATO AUTOCHEQUEO DE VEHÍCULO LIVIANO');
});

test('vista previa de un checklist sin Word propio: diseño de Prevenzo con sus preguntas', async () => {
  const t = app.db.prepare("SELECT id, items_json FROM templates WHERE org_id = (SELECT org_id FROM users WHERE email = 'admin@demo.hseq.cl') LIMIT 1").get();
  const r = await admin.get(`/api/reports/plantilla/${t.id}`);
  assert.equal(r.status, 200);
  assert.ok(r.text.includes(JSON.parse(t.items_json)[0].text.replace(/&/g, '&amp;').slice(0, 20)));
  assert.equal((await sup.get(`/api/reports/plantilla/${t.id}`)).status, 403);
  assert.equal((await admin.get('/api/reports/plantilla/no-existe')).status, 404);
});

test('formato con casillas ☐ y recuadros con la etiqueta dentro: marca ☒ y escribe el dato en el recuadro', async () => {
  const { analyzeDocx, fillDocx } = await import('../server/lib/docx.js');
  const { unzip } = await import('../server/lib/zip.js');
  const d = docx([[['NOMBRE DEL CONDUCTOR', 'RUT']], [['FECHA', 'HORA']],
    [['N°', 'Ítem a verificar', 'SÍ', 'NO', 'N/A'], [{ text: 'Documentación', span: 5 }], ['1', 'Licencia vigente', '☐', '☐', '☐'], ['2', 'Frenos operativos', '☐', '☐', '☐']]]);
  const a = analyzeDocx(d);
  assert.equal(a.kind, 'inspeccion');
  assert.equal(a.checklist.items.length, 2);
  assert.deepEqual(a.fields.map((f) => f.key).sort(), ['evaluador', 'fecha', 'hora', 'rut']);
  const out = fillDocx(d, { fields: a.fields, marks: [], checklist: a.checklist }, { fields: { evaluador: 'Juan Pérez', fecha: '26-11-2026' }, answers: [{ num: 1, answer: 'si' }, { num: 2, answer: 'no' }] });
  const xml = unzip(out).get('word/document.xml').toString('utf8');
  assert.equal((xml.match(/☒/g) ?? []).length, 2);
  assert.match(xml, /Juan Pérez/);
  assert.match(xml, /26-11-2026/);
});
