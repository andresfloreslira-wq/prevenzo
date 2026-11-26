import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { zip } from '../server/lib/zip.js';
import { checkExtra, cleanTemplateFields, detectFields } from '../server/lib/form-fields.js';
import { demoSignature } from '../server/lib/demo-signature.js';

// Word mínimo: párrafos ({ p }) y tablas; cada celda es texto o una lista de párrafos, y cada párrafo una lista de trozos.
function docx(blocks) {
  const para = (runs) => `<w:p>${[].concat(runs).filter((t) => t !== '').map((t) => `<w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`).join('')}</w:p>`;
  const cell = (c) => `<w:tc><w:tcPr><w:tcW w:w="2400" w:type="dxa"/></w:tcPr>${(Array.isArray(c) ? c : [[c]]).map(para).join('')}</w:tc>`;
  const body = blocks.map((b) => (Array.isArray(b) ? `<w:tbl><w:tblGrid>${'<w:gridCol w:w="2400"/>'.repeat(5)}</w:tblGrid>${b.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl>` : para([b.p]))).join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>' },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>` },
  ]);
}
const label = (text) => [[text], ['']];
const AUTOCHEQUEO = docx([
  { p: 'AUTOCHEQUEO DE VEHÍCULO LIVIANO' },
  [[label('NOMBRE DEL CONDUCTOR'), label('RUT')]],
  [[[['FECHA'], ['___/___/______']], [['HORA'], ['___:___']], label('CONTRATO / OBRA')]],
  [[label('PATENTE DEL VEHÍCULO'), label('PATENTE REMOLQUE (SI APLICA)'), label('KILOMETRAJE INICIAL')]],
  { p: '2. Lista de verificación' },
  [['N°', 'Ítem a verificar', 'SÍ', 'NO', 'N/A'], ['1', 'Licencia de conducir vigente', '☐', '☐', '☐'], ['2', 'Luces y frenos funcionan', '☐', '☐', '☐']],
  { p: '3. Observaciones y fallas detectadas' },
  [[''], [''], ['']],
  [[[['☐', '  Vehículo APTO para operar']], [['☐', '  Vehículo NO APTO: queda detenido']]]],
  [[[['CONDUCTOR'], ['Nombre: ______________________'], ['Hora: ______________________'], [''], ['______________________________'], ['Firma']],
    [['REVISADO POR (SUPERVISOR)'], ['Nombre: ______________________'], ['Fecha: ______________________'], [''], ['______________________________'], ['Firma']]]],
  [[[['ELABORÓ'], ['Andrés Flores · Prevencionista']], [['APROBÓ'], ['Gerente General   Firma: ______________']]]],
]);
const dataUrl = (buf) => `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${buf.toString('base64')}`;

let app, admin, sup;
before(async () => { app = await startServer(); admin = await app.client('admin@demo.hseq.cl'); sup = await app.client('munoz@demo.hseq.cl'); });
after(() => app.close());

test('del Word se leen los datos que hay que llenar, sin los que pone el sistema ni los de control del documento', () => {
  const f = detectFields(AUTOCHEQUEO);
  assert.deepEqual(f.map((x) => [x.label, x.type, x.place]), [
    ['RUT', 'text', 'cell'], ['Patente del vehículo', 'text', 'cell'], ['Patente remolque (si aplica)', 'text', 'cell'], ['Kilometraje inicial', 'number', 'cell'],
    ['Resultado', 'select', 'boxes'], ['Firma del conductor', 'signature', 'sign'], ['Observaciones y fallas detectadas', 'textarea', 'rows'],
  ]);
  assert.deepEqual(f.find((x) => x.type === 'select').options, ['Vehículo APTO para operar', 'Vehículo NO APTO: queda detenido']);
  assert.equal(f.find((x) => x.type === 'signature').required, true);
});

test('los datos se validan según su tipo', () => {
  const fields = cleanTemplateFields([{ label: 'Kilometraje', type: 'number', required: true }, { label: 'Resultado', type: 'select', options: ['Apto', 'No apto'] }, { label: 'Firma', type: 'signature' }]);
  assert.deepEqual(fields.map((f) => f.k), ['kilometraje', 'resultado', 'firma']);
  assert.throws(() => checkExtra(fields, {}), /Falta completar: Kilometraje/);
  assert.throws(() => checkExtra(fields, { kilometraje: 'mucho' }), /debe ser un número/);
  assert.deepEqual(checkExtra(fields, { kilometraje: '45.200', resultado: 'Otro', firma: 'data:text/html,x' }), { kilometraje: '45.200' });
  assert.throws(() => cleanTemplateFields([{ label: 'Resultado', type: 'select', options: ['Apto'] }]), /dos opciones/);
});

test('el checklist creado desde Word pide esos datos y los escribe en el mismo Word', async () => {
  const prop = await admin.post('/api/templates/from-docx', { data_url: dataUrl(AUTOCHEQUEO), filename: 'F014.docx' });
  assert.equal(prop.status, 200, prop.text);
  assert.equal(prop.json.items.length, 2);
  assert.equal(prop.json.fields.length, 7);
  assert.equal(prop.json.fields_source, 'reglas');
  const tpl = await admin.post('/api/templates', { name: prop.json.name, items: prop.json.items, fields: prop.json.fields });
  assert.equal(tpl.status, 201, tpl.text);
  const form = await admin.post('/api/forms', { data_url: dataUrl(AUTOCHEQUEO), filename: 'F014.docx', kind: 'inspeccion', inspection_template_id: tpl.json.id, create_template: false });
  assert.equal(form.status, 201, form.text);

  const t = (await sup.get('/api/templates')).json.templates.find((x) => x.id === tpl.json.id);
  assert.equal(t.fields.length, 7);
  const k = Object.fromEntries(t.fields.map((f) => [f.type === 'text' ? f.label : f.type, f.k]));
  const site = app.db.prepare('SELECT id FROM sites LIMIT 1').get().id;
  const answers = t.items.map((it) => ({ item_id: it.id, result: 'cumple' }));
  const body = (extra) => ({ id: randomUUID(), site_id: site, template_id: t.id, answers, extra });
  const noSign = await sup.post('/api/inspections', body({ [k.number]: '45200' }));
  assert.equal(noSign.status, 400);
  assert.match(noSign.json.error ?? noSign.text, /Falta la firma/);
  const extra = { [k.RUT]: '12.345.678-5', [k['Patente del vehículo']]: 'RKTL-45', [k.number]: '45200', [k.select]: 'Vehículo NO APTO: queda detenido', [k.textarea]: 'Neumático trasero gastado\nFalta extintor', [k.signature]: demoSignature(4) };
  const done = await sup.post('/api/inspections', body(extra));
  assert.equal(done.status, 201, done.text);
  const det = (await sup.get(`/api/inspections/${done.json.id}`)).json;
  assert.equal(det.extra[k.number], '45200');

  const word = await sup.get(`/api/forms/${form.json.id}/fill?inspection=${done.json.id}&format=docx`);
  assert.equal(word.status, 200);
  const html = await sup.get(`/api/forms/${form.json.id}/fill?inspection=${done.json.id}`);
  assert.equal(html.status, 200, html.text);
  const page = html.text.slice(html.text.indexOf('<div class="page">'));
  const text = page.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /RUT 12\.345\.678-5/);
  assert.match(text, /PATENTE DEL VEHÍCULO RKTL-45 PATENTE REMOLQUE \(SI APLICA\) KILOMETRAJE INICIAL 45200/);
  assert.match(text, /Licencia de conducir vigente ☒ ☐ ☐/);
  assert.match(text, /Neumático trasero gastado Falta extintor/);
  assert.match(text, /☐ Vehículo APTO para operar ☒ Vehículo NO APTO: queda detenido/);
  assert.match(text, /CONDUCTOR Nombre: \S.+ Hora: \d\d:\d\d/);
  // El bloque del supervisor y el de control del documento quedan en blanco: se firman después, a mano.
  assert.match(text, /REVISADO POR \(SUPERVISOR\) Nombre: _+ Fecha: _+/);
  assert.match(text, /APROBÓ Gerente General Firma: _+/);
  assert.equal((page.match(/<img /g) ?? []).length, 1);

  // Un checklist que ya tenía su Word como formato puede leer sus datos después.
  const read = await admin.post(`/api/templates/${tpl.json.id}/read-fields`, {});
  assert.equal(read.status, 200, read.text);
  assert.equal(read.json.fields.length, 7);

  const pdf = await sup.get(`/api/reports/inspeccion/${done.json.id}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.text, /Patente del vehículo<\/b>RKTL-45/);
  assert.match(pdf.text, /Firma del conductor/);
});

test('formato guardado antes: el dato va bajo su etiqueta, no pegado a ella; y el conductor sale de quien inspecciona', async () => {
  const { fillDocx, loadDocx, tablesOf, analyzeDocx } = await import('../server/lib/docx.js');
  // Mapeo como el de los formatos cargados antes: la celda del dato es la misma de la etiqueta, sin in_cell.
  const mapping = { fields: [
    { at: { t: 0, r: 0, c: 0 }, key: 'trabajador', label: '' }, { at: { t: 0, r: 0, c: 1 }, key: 'rut', label: 'RUT' },
    { at: { t: 1, r: 0, c: 0 }, key: 'fecha', label: 'Fecha' }, { at: { t: 1, r: 0, c: 2 }, key: 'lugar', label: 'Lugar o contrato' },
  ], marks: [], checklist: analyzeDocx(AUTOCHEQUEO).checklist };
  const out = fillDocx(AUTOCHEQUEO, mapping, { fields: { trabajador: 'Ana Rojas', rut: '11.111.111-1', fecha: '26-11-2026', lugar: 'Las Condes' } });
  const rows = tablesOf(loadDocx(out).root).slice(0, 2).map((t) => t.rows[0].cells.map((c) => c.text));
  assert.deepEqual(rows, [['NOMBRE DEL CONDUCTOR\nAna Rojas', 'RUT\n11.111.111-1'], ['FECHA\n26-11-2026', 'HORA\n___:___', 'CONTRATO / OBRA\nLas Condes']]);
});

test('borrar un checklist que tiene su Word como formato: el formato queda inactivo y el checklist se borra', async () => {
  const tpl = await admin.post('/api/templates', { name: `Para borrar ${randomUUID().slice(0, 6)}`, items: [{ text: 'Pregunta uno' }] });
  assert.equal(tpl.status, 201, tpl.text);
  const form = await admin.post('/api/forms', { data_url: dataUrl(AUTOCHEQUEO), filename: 'F014.docx', kind: 'inspeccion', inspection_template_id: tpl.json.id, create_template: false });
  assert.equal(form.status, 201, form.text);
  const del = await admin.call('DELETE', `/api/templates/${tpl.json.id}`);
  assert.equal(del.status, 200, del.text);
  assert.equal(del.json.deleted, true);
  const f = (await admin.get('/api/forms')).json.forms.find((x) => x.id === form.json.id);
  assert.equal(f.active, false);
  assert.equal(f.inspection_template_id, null);
});
