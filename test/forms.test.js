import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { zip, unzip } from '../server/lib/zip.js';
import { analyzeDocx, fillDocx } from '../server/lib/docx.js';
import { docxToHtml } from '../server/lib/docx-html.js';
import { demoSignature } from '../server/lib/demo-signature.js';

// Construye un .docx mínimo con tablas: cada tabla es una lista de filas; cada celda, texto o { text, span, w }.
function makeDocx(tables, header = 'R-DOR-03 REGISTRO ASISTENCIA') {
  const cell = (c) => {
    const o = typeof c === 'string' ? { text: c } : c;
    return `<w:tc><w:tcPr><w:tcW w:w="${o.w ?? 2000}" w:type="dxa"/>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ''}</w:tcPr><w:p><w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:pPr>${o.text ? `<w:r><w:t>${o.text}</w:t></w:r>` : ''}</w:p></w:tc>`;
  };
  const body = tables.map((rows) => `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/></w:tblPr><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(6)}</w:tblGrid>${rows.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`).join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>' },
    { name: 'word/header1.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:hdr ${W}><w:p><w:r><w:t>${header}</w:t></w:r></w:p></w:hdr>` },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId9"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr></w:body></w:document>` },
  ]);
}

const ASISTENCIA = makeDocx([
  [['Nombre Relator', { text: '', span: 3 }, 'MOTIVO', ''], ['Lugar y/o Contrato', { text: '', span: 3 }, 'CHARLA', { text: '', w: 400 }], ['TEMAS', { text: '', span: 3 }, 'REUNIÓN', { text: '', w: 400 }]],
  [['N°', 'Nombres y Apellidos', 'RUT', 'CARGO', 'RAZON SOCIAL', 'FIRMA'], ['1', '', '', '', '', ''], ['2', '', '', '', '', '']],
  [['TOTAL DE PARTICIPANTES', '', 'FECHA', '', 'DURACIÓN:', '']],
]);
const INSPECCION = makeDocx([
  [['Nombre Evaluador:', '', 'Firma', ''], ['Fecha', '', 'Empresa Inspeccionada:', '']],
  [['#', 'ELEMENTOS DE PROTECCIÓN PERSONAL', 'SI', 'NO', 'N/A'], ['1', '¿Usan casco en todo momento?', '', '', ''], ['2', '¿Los arneses están inspeccionados?', '', '', ''], ['3', '¿Hay protección auditiva?', '', '', '']],
  [['Comentarios / Hallazgos /Acuerdos:']],
], 'R-SSOMA-69 INSPECCIÓN DE EPP');

const dataUrl = (buf) => `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${buf.toString('base64')}`;

let app;
let admin;
let prev;
let sup;
let root;

before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  const { ensureSuperadmin } = await import('../server/lib/platform.js');
  ensureSuperadmin(app.db, { email: 'root@prevenzo.cl', password: 'Clave-root-123456' });
  root = await app.client('root@prevenzo.cl', 'Clave-root-123456');
});
after(() => app.close());

test('detecta campos, casillas y la tabla de asistentes', () => {
  const a = analyzeDocx(ASISTENCIA);
  assert.equal(a.code, 'R-DOR-03');
  assert.equal(a.kind, 'asistencia');
  const keys = a.fields.map((f) => f.key);
  for (const k of ['relator', 'lugar', 'temas', 'total_participantes', 'fecha', 'duracion']) assert.ok(keys.includes(k), k);
  assert.deepEqual(a.fields.find((f) => f.key === 'relator').at, { t: 0, r: 0, c: 1 });
  assert.ok(a.marks.some((m) => m.key === 'charla'));
  assert.deepEqual(a.attendees.columns, { num: 0, name: 1, rut: 2, cargo: 3, empresa: 4, firma: 5 });
  assert.equal(a.attendees.rows.length, 2);
});

test('detecta el checklist SI / NO / N/A', () => {
  const a = analyzeDocx(INSPECCION);
  assert.equal(a.kind, 'inspeccion');
  assert.equal(a.checklist.items.length, 3);
  assert.equal(a.checklist.items[1].text, '¿Los arneses están inspeccionados?');
  assert.ok(a.fields.some((f) => f.key === 'firma_evaluador'));
  assert.ok(a.fields.some((f) => f.key === 'comentarios'));
});

test('rellena sobre el formato: textos, X, filas extra y firmas', () => {
  const map = analyzeDocx(ASISTENCIA);
  const people = ['Ana', 'Beto', 'Carla', 'Dante'].map((name, i) => ({ name, rut: `1${i}.111.111-1`, cargo: 'Soldador', empresa: 'Demo', firma: demoSignature(i) }));
  const out = fillDocx(ASISTENCIA, map, { fields: { relator: 'A. Flores', fecha: '14-10-2026', temas: 'Uso de arnés\nRescate' }, marks: ['charla'], attendees: people });
  const files = unzip(out);
  const xml = files.get('word/document.xml').toString();
  assert.ok(xml.includes('A. Flores') && xml.includes('Dante') && xml.includes('Rescate'));
  assert.equal((xml.match(/<w:tr>|<w:tr /g) ?? []).length, 3 + 5 + 1); // 2 filas originales + 2 agregadas en asistentes
  assert.equal([...files.keys()].filter((n) => n.startsWith('word/media/prevenzo_firma')).length, 4);
  assert.match(files.get('[Content_Types].xml').toString(), /Extension="png"/);
  assert.match(files.get('word/_rels/document.xml.rels').toString(), /rIdPrevenzo/);
  // Texto con caracteres especiales queda escapado.
  const tricky = unzip(fillDocx(ASISTENCIA, map, { fields: { relator: 'A & B <script>' } })).get('word/document.xml').toString();
  assert.ok(tricky.includes('A &amp; B &lt;script&gt;'));
  // Vista HTML para imprimir.
  const html = docxToHtml(out, { title: 'Prueba' });
  assert.ok(html.includes('A. Flores') && html.includes('R-DOR-03') && html.includes('data:image/png'));
  assert.ok(!html.includes('<script>alert'));
});

test('subir formato de asistencia y descargar una charla en ese formato', async () => {
  const up = await admin.post('/api/forms', { data_url: dataUrl(ASISTENCIA), filename: 'R-DOR-03.docx' });
  assert.equal(up.status, 201, JSON.stringify(up.json));
  assert.equal(up.json.kind, 'asistencia');
  assert.equal(up.json.code, 'R-DOR-03');
  const detail = (await admin.get(`/api/forms/${up.json.id}`)).json;
  assert.ok(detail.preview_html.includes('data-ref="0.0.1"'));
  assert.ok(detail.mapping.rules.charla5.includes('charla'));

  const sites = (await sup.get('/api/sites')).json.sites;
  const workers = (await sup.get('/api/workers')).json.workers.slice(0, 3);
  const charlaId = randomUUID();
  const c = await sup.post('/api/charlas', {
    id: charlaId, site_id: sites[0].id, kind: 'charla5', topic: 'Trabajo en altura', duration_min: 30, relator_signature: demoSignature(7),
    attendees: workers.map((w) => ({ worker_id: w.id, signature: demoSignature(1) })),
  });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const word = await sup.get(`/api/forms/${up.json.id}/fill?charla=${charlaId}&format=docx`);
  assert.equal(word.status, 200);
  assert.match(word.headers.get('content-type'), /wordprocessingml/);
  const res = await fetch(`${app.base}/api/forms/${up.json.id}/fill?charla=${charlaId}&format=docx`, { headers: { Cookie: (await loginCookie('munoz@demo.hseq.cl')) } });
  const xml = unzip(Buffer.from(await res.arrayBuffer())).get('word/document.xml').toString();
  assert.ok(xml.includes('Trabajo en altura') && xml.includes('J. Muñoz') && xml.includes(workers[0].full_name));
  assert.ok(xml.includes('>X<')); // casilla CHARLA marcada
  assert.ok(xml.includes('30 min')); // duración de la charla
  const view = await sup.get(`/api/forms/${up.json.id}/fill?charla=${charlaId}`);
  assert.match(view.headers.get('content-type'), /text\/html/);
  assert.ok(view.text.includes('Imprimir o guardar como PDF'));

  // Un segundo formato de asistencia deja inactivo al anterior.
  const up2 = await admin.post('/api/forms', { data_url: dataUrl(ASISTENCIA) });
  const list = (await admin.get('/api/forms')).json.forms;
  assert.equal(list.filter((f) => f.kind === 'asistencia' && f.active).length, 1);
  assert.equal(list.find((f) => f.active && f.kind === 'asistencia').id, up2.json.id);
});

test('formato de inspección crea su plantilla y exporta respuestas con X', async () => {
  const up = await admin.post('/api/forms', { data_url: dataUrl(INSPECCION) });
  assert.equal(up.json.kind, 'inspeccion');
  const tpl = (await prev.get('/api/templates')).json.templates.find((t) => t.id === up.json.inspection_template_id);
  assert.equal(tpl.items.length, 3);
  const sites = (await prev.get('/api/sites')).json.sites;
  const answers = tpl.items.map((it, i) => (i === 1 ? { item_id: it.id, result: 'no_cumple', note: 'Arnés sin tarjeta' } : { item_id: it.id, result: 'cumple' }));
  const ins = await prev.post('/api/inspections', { id: randomUUID(), site_id: sites[0].id, template_id: tpl.id, answers });
  assert.equal(ins.status, 201);
  const res = await fetch(`${app.base}/api/forms/${up.json.id}/fill?inspection=${ins.json.id}&format=docx`, { headers: { Cookie: await loginCookie('prevencion@demo.hseq.cl') } });
  const xml = unzip(Buffer.from(await res.arrayBuffer())).get('word/document.xml').toString();
  assert.equal((xml.match(/>X</g) ?? []).length, 3);
  assert.ok(xml.includes('Arnés sin tarjeta'));
});

test('editar el mapeo, validar celdas y permisos', async () => {
  const { forms } = (await admin.get('/api/forms')).json;
  const f = forms.find((x) => x.kind === 'asistencia' && x.active);
  const d = (await admin.get(`/api/forms/${f.id}`)).json;
  const fields = d.mapping.fields.map((x) => (x.key === 'relator' ? { ...x, at: { t: 0, r: 1, c: 1 } } : x));
  assert.equal((await admin.call('PATCH', `/api/forms/${f.id}`, { mapping: { fields: [...fields, { key: 'empresa', at: { t: 9, r: 9, c: 9 } }] } })).status, 200);
  const after = (await admin.get(`/api/forms/${f.id}`)).json.mapping.fields;
  assert.deepEqual(after.find((x) => x.key === 'relator').at, { t: 0, r: 1, c: 1 });
  assert.ok(!after.some((x) => x.key === 'empresa')); // celda inexistente: descartada
  assert.equal((await sup.post('/api/forms', { data_url: dataUrl(ASISTENCIA) })).status, 403);
  assert.equal((await admin.post('/api/forms', { data_url: 'data:application/pdf;base64,JVBERi0=' })).status, 400);
  assert.equal((await admin.post(`/api/forms/${f.id}/ai`, {})).status, 503); // sin clave de IA configurada
});

test('la plataforma administra los formatos de una empresa', async () => {
  const org = (await root.get('/api/platform/overview')).json.orgs[0];
  const up = await root.post(`/api/platform/orgs/${org.id}/forms`, { data_url: dataUrl(INSPECCION), name: 'EPP cliente' });
  assert.equal(up.status, 201);
  const list = (await root.get(`/api/platform/orgs/${org.id}/forms`)).json.forms;
  assert.ok(list.some((f) => f.name === 'EPP cliente'));
  assert.ok((await root.get(`/api/platform/orgs/${org.id}/forms/${up.json.id}`)).json.preview_html.includes('data-ref'));
  assert.equal((await admin.get('/api/forms')).json.forms.some((f) => f.name === 'EPP cliente'), true);
  assert.equal((await admin.get(`/api/platform/orgs/${org.id}/forms`)).status, 403);
});

const cookies = {};
async function loginCookie(email) {
  if (cookies[email]) return cookies[email];
  const res = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify({ email, password: 'Clave-de-prueba-123' }) });
  cookies[email] = res.headers.get('set-cookie').split(';')[0];
  return cookies[email];
}

test('B&M-SGI-HSEQ-F019: charla con hora término, área, tipo marcado, horas, total HH y firma del relator', async () => {
  const { readFileSync, existsSync } = await import('node:fs');
  const file = new URL('../server/formats/B&M-SGI-HSEQ-F019.docx', import.meta.url);
  if (!existsSync(file)) return;
  const { analyzeDocx, fillDocx, loadDocx, tablesOf } = await import('../server/lib/docx.js');
  const word = readFileSync(file);
  const a = analyzeDocx(word);
  assert.equal(a.attendees.columns.horas, 5);
  const out = fillDocx(word, { fields: a.fields, marks: a.marks, attendees: a.attendees, rules: {} }, {
    fields: { temas: 'Uso de arnés', fecha: '10-12-2026', hora: '20:15', duracion: '15 min', relator: 'Andrés Flores', cargo: 'Prevencionista de riesgos' },
    attendees: [{ name: 'Luis Tapia', rut: '1-9', horas: '0,25' }],
    guide: {
      cells: [{ labels: ['Hora término'], value: '20:30' }, { labels: ['Área / faena'], value: 'Las Condes' }, { labels: ['Total horas hombre (HH)'], value: '0,25', side: true }],
      sections: [{ all: ['Charla de 5 minutos', 'Inducción'], on: ['Charla de 5 minutos'] }],
      inline: [{ label: 'N° de asistentes', value: '1' }],
      signs: [{ labels: ['Firma del relator'], name: 'Andrés Flores', cargo: 'Prevencionista de riesgos', date: '10-12-2026' }],
    },
  });
  const all = tablesOf(loadDocx(out).root).flatMap((t) => t.rows.flatMap((r) => r.cells.map((c) => c.text.replace(/\s+/g, ' ').trim()))).join(' | ');
  for (const s of ['HORA TÉRMINO 20:30', 'Las Condes', '☒ Charla de 5 minutos', '0,25', 'N° de asistentes: 1', 'Nombre: Andrés Flores', 'Cargo: Prevencionista de riesgos', 'Fecha: 10-12-2026']) assert.ok(all.includes(s), s);
});
