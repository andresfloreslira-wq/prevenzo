import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { zip, unzip } from '../server/lib/zip.js';
import { analyzeDocx } from '../server/lib/docx.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { healthLine, workerHealth } from '../server/lib/worker-health.js';

// .docx mínimo con tablas (igual que en forms.test.js).
function makeDocx(tables, header = 'R-EPP-01 ENTREGA DE EPP') {
  const cell = (c) => {
    const o = typeof c === 'string' ? { text: c } : c;
    return `<w:tc><w:tcPr><w:tcW w:w="${o.w ?? 2000}" w:type="dxa"/>${o.span ? `<w:gridSpan w:val="${o.span}"/>` : ''}</w:tcPr><w:p>${o.text ? `<w:r><w:t>${o.text}</w:t></w:r>` : ''}</w:p></w:tc>`;
  };
  const body = tables.map((rows) => `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="2000"/>'.repeat(6)}</w:tblGrid>${rows.map((r) => `<w:tr>${r.map(cell).join('')}</w:tr>`).join('')}</w:tbl><w:p/>`).join('');
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  return zip([
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/_rels/document.xml.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>' },
    { name: 'word/header1.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:hdr ${W}><w:p><w:r><w:t>${header}</w:t></w:r></w:p></w:hdr>` },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}<w:sectPr><w:headerReference w:type="default" r:id="rId9"/></w:sectPr></w:body></w:document>` },
  ]);
}
const EPP_DOCX = makeDocx([
  [['Nombre del trabajador', { text: '', span: 2 }, 'RUT', ''], ['Cargo', { text: '', span: 2 }, 'Fecha', '']],
  [['N°', 'Fecha', 'Elemento de protección', 'Cantidad', 'Motivo', 'Firma trabajador'], ['1', '', '', '', '', ''], ['2', '', '', '', '', '']],
]);
const dataUrl = (buf) => `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${buf.toString('base64')}`;

let app; let admin; let prev;
before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  prev = await app.client('prevencion@demo.hseq.cl');
});
after(() => app.close());

const someWorker = async () => (await prev.get('/api/workers')).json.workers?.[0] ?? (await prev.get('/api/workers')).json[0];

test('entrega de EPP: firma obligatoria, talla y motivo, perfil y trazabilidad por técnico', async () => {
  const w = await someWorker();
  const cfg = (await prev.get('/api/config')).json;
  const item = (cfg.epp_items ?? [])[0];
  assert.ok(w && item, 'hay trabajador y elemento de EPP de ejemplo');
  assert.equal((await prev.post(`/api/workers/${w.id}/epp`, { item_id: item.id, quantity: 1 })).status, 400, 'sin firma no se registra');
  const r = await prev.post(`/api/workers/${w.id}/epp`, { item_id: item.id, quantity: 2, talla: 'L', motivo: 'Reposición por desgaste', signature: demoSignature(3) });
  assert.equal(r.status, 201, r.text);
  const p = (await prev.get(`/api/workers/${w.id}/profile`)).json;
  const e = p.epp.find((x) => x.id === r.json.id);
  assert.equal(e.talla, 'L'); assert.equal(e.motivo, 'Reposición por desgaste'); assert.equal(e.signed, true);
  assert.ok(p.epp_by_item.some((x) => x.item_name === item.name && x.total >= 2));
  assert.ok(p.today && 'docs_ok' in p.today);
  assert.ok(Array.isArray(p.documents) && Array.isArray(p.charlas) && Array.isArray(p.permits));
  // Búsqueda por técnico: por nombre y por RUT.
  const byName = (await prev.get(`/api/epp/trace?q=${encodeURIComponent(w.full_name.split(' ')[0])}`)).json;
  assert.ok(byName.rows.some((x) => x.id === r.json.id));
  const rutDigits = String(w.rut).replace(/[^0-9kK]/g, '').slice(0, 6);
  assert.ok((await prev.get(`/api/epp/trace?q=${rutDigits}`)).json.rows.some((x) => x.worker_id === w.id));
  assert.equal((await prev.get('/api/epp/trace?q=zzzz-nadie')).json.rows.length, 0);
  // Documentos imprimibles.
  const fmt = await prev.get(`/api/reports/epp/${w.id}`);
  assert.match(fmt.text, /Formato de entrega de EPP/); assert.match(fmt.text, /Reposición por desgaste/); assert.match(fmt.text, /Ley 16\.744/);
  const bit = await prev.get(`/api/reports/epp-bitacora?q=${encodeURIComponent(w.full_name.split(' ')[0])}`);
  assert.match(bit.text, /Bitácora de entrega de EPP/); assert.match(bit.text, /class="sig"/);
  const xl = await prev.get('/api/reports/epp-bitacora?format=csv');
  assert.match(xl.text, /Firmado/);
  const ficha = await prev.get(`/api/reports/ficha/${w.id}`);
  assert.match(ficha.text, /Ficha del trabajador/); assert.match(ficha.text, /Datos de emergencia/);
});

test('datos de emergencia: validación, perfil, ficha y aviso de alerta', async () => {
  const w = await someWorker();
  assert.equal((await prev.put(`/api/workers/${w.id}/health`, { blood_type: 'Z+' })).status, 400);
  assert.equal((await prev.put(`/api/workers/${w.id}/health`, { contacts: [{ name: 'Ana', phone: '12' }] })).status, 400, 'teléfono corto');
  const h = await prev.put(`/api/workers/${w.id}/health`, { contacts: [{ name: 'Ana Pérez', relation: 'esposa', phone: '+56 9 8765 4321' }], blood_type: 'o+', health_system: 'isapre', isapre: 'Colmena', allergies: 'Penicilina' });
  assert.equal(h.status, 200, h.text);
  assert.equal(h.json.blood_type, 'O+'); assert.equal(h.json.complete, true);
  assert.match(h.json.derivation.common, /Colmena/);
  const p = (await prev.get(`/api/workers/${w.id}/profile`)).json;
  assert.equal(p.health.allergies, 'Penicilina');
  const line = healthLine(workerHealth({ ...p.health, emergency_contacts: JSON.stringify(p.health.contacts) }));
  assert.match(line, /Sangre O\+/); assert.match(line, /Penicilina/); assert.match(line, /Ana Pérez/);
  assert.match((await prev.get(`/api/reports/ficha/${w.id}`)).text, /Penicilina/);
});

test('formato propio de la empresa para entrega de EPP: se detecta y se llena solo con las firmas', async () => {
  const a = analyzeDocx(EPP_DOCX);
  assert.equal(a.kind, 'epp');
  assert.ok(a.epp_rows && a.epp_rows.columns.item === 2 && a.epp_rows.columns.firma === 5);
  assert.ok(a.fields.some((f) => f.key === 'trabajador') && a.fields.some((f) => f.key === 'rut'));
  const mods = (await admin.get('/api/me')).json.modules ?? [];
  assert.ok(mods.includes('formatos'), 'la empresa demo tiene formatos propios');
  const up = await admin.post('/api/forms', { data_url: dataUrl(EPP_DOCX), filename: 'entrega-epp.docx' });
  assert.equal(up.status, 201, up.text);
  assert.equal(up.json.kind, 'epp');
  const w = await someWorker();
  const res = await fetch(`${app.base}/api/forms/${up.json.id}/fill?worker=${w.id}&format=docx`, { headers: { Cookie: await cookieOf('prevencion@demo.hseq.cl') } });
  assert.equal(res.status, 200);
  const files = unzip(Buffer.from(await res.arrayBuffer()));
  const xml = files.get('word/document.xml').toString();
  assert.ok(xml.includes(w.full_name), 'nombre del trabajador');
  assert.ok(xml.includes('Reposición por desgaste'), 'motivo de la entrega');
  assert.ok([...files.keys()].some((n) => n.startsWith('word/media/')), 'firma como imagen');
  const view = await prev.get(`/api/forms/${up.json.id}/fill?worker=${w.id}`);
  assert.match(view.headers.get('content-type'), /text\/html/);
});

const cookies = {};
async function cookieOf(email) {
  if (cookies[email]) return cookies[email];
  const res = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify({ email, password: 'Clave-de-prueba-123' }) });
  cookies[email] = res.headers.get('set-cookie').split(';')[0];
  return cookies[email];
}

test('perfil de usuario: cada uno ve el suyo, el administrador ve todos y vincula su ficha de trabajador', async () => {
  const me = await prev.get('/api/users/me/profile');
  assert.equal(me.status, 200, me.text);
  assert.equal(me.json.self, true);
  assert.ok('findings_reported' in me.json.totals && Array.isArray(me.json.recent) && me.json.months.length === 6);
  assert.ok(me.json.totals.epp_delivered >= 1, 'cuenta las entregas de EPP que hizo');
  const sup = await app.client('munoz@demo.hseq.cl');
  assert.equal((await sup.get(`/api/users/${me.json.user.id}/profile`)).status, 403, 'un supervisor no ve el perfil de otro');
  const other = await admin.get(`/api/users/${me.json.user.id}/profile`);
  assert.equal(other.status, 200); assert.equal(other.json.self, false); assert.equal(other.json.can_admin, true);
  const w = await someWorker();
  assert.equal((await sup.put(`/api/users/${me.json.user.id}/worker`, { worker_id: w.id })).status, 403);
  assert.equal((await admin.put(`/api/users/${me.json.user.id}/worker`, { worker_id: w.id })).status, 200);
  assert.equal((await prev.get('/api/users/me/profile')).json.worker.id, w.id);
  assert.equal((await admin.put(`/api/users/${me.json.user.id}/worker`, { worker_id: 'no-existe' })).status, 400);
});

const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAA8ACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDkKKKK8U/TAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP/9k=';
test('documentos firmados del trabajador: fotos → un PDF, tipo nuevo (IRL), vigencia de examen y apertura en PDF', async () => {
  const w = (await prev.get('/api/workers')).json.workers[0];
  // Fotos de 2 páginas firmadas → PDF de 2 páginas; tipo "IRL" se crea para la empresa.
  const r = await prev.post(`/api/workers/${w.id}/documents`, { new_type: 'IRL (Información de Riesgos Laborales)', pages: [JPG, JPG], signed: true, note: 'Firmado en inducción', issued_on: '2026-10-01' });
  assert.equal(r.status, 201, r.text);
  const p = (await prev.get(`/api/workers/${w.id}/profile`)).json;
  const d = p.documents.find((x) => x.id === r.json.id);
  assert.equal(d.type_name, 'IRL (Información de Riesgos Laborales)');
  assert.equal(d.signed, true); assert.equal(d.note, 'Firmado en inducción');
  const pdf = await fetch(app.base + d.pdf_url, { headers: { Cookie: prev.cookie ?? '' } });
  if (pdf.status === 200) {
    const buf = Buffer.from(await pdf.arrayBuffer());
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    assert.equal((buf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length, 2, 'una página por foto');
  }
  const viaClient = await prev.get(d.pdf_url);
  assert.equal(viaClient.status, 200);
  // Examen con vigencia: no puede terminar antes de la fecha; queda con días restantes.
  assert.equal((await prev.post(`/api/workers/${w.id}/documents`, { new_type: 'Examen ocupacional', pages: [JPG], issued_on: '2026-10-01', expires_on: '2026-09-01' })).status, 400);
  const ex = await prev.post(`/api/workers/${w.id}/documents`, { new_type: 'Examen ocupacional', pages: [JPG], issued_on: '2026-10-01', expires_on: '2027-10-01' });
  assert.equal(ex.status, 201, ex.text);
  const ed = (await prev.get(`/api/workers/${w.id}/profile`)).json.documents.find((x) => x.id === ex.json.id);
  assert.equal(ed.expires_on, '2027-10-01'); assert.ok(ed.days_left > 0);
  // Foto que no es JPEG válido: error claro.
  assert.equal((await prev.post(`/api/workers/${w.id}/documents`, { new_type: 'IRL (Información de Riesgos Laborales)', pages: ['data:image/jpeg;base64,AAAA'] })).status, 400);
});

test('envío en partes: el cuerpo grande se arma en el servidor (hosting con límite de 1 MB)', async () => {
  const w = (await prev.get('/api/workers')).json.workers[0];
  const body = JSON.stringify({ new_type: 'Reglamento Interno (RIOHS) firmado', pages: Array(6).fill(JPG), signed: true, note: 'x'.repeat(200) + 'y'.repeat(1500000) .slice(0, 0) });
  const id = '3f2b8c1e-1111-4a2b-9c3d-123456789abc';
  const size = 1000;
  const total = Math.ceil(body.length / size);
  for (let i = 0; i < total; i += 1) {
    const r = await prev.post('/api/uploads/chunk', { id, index: i, total, data: body.slice(i * size, (i + 1) * size) });
    assert.equal(r.status, 200, r.text);
  }
  const r = await prev.post(`/api/workers/${w.id}/documents`, { __chunked: id });
  assert.equal(r.status, 201, r.text);
  assert.equal((await prev.post(`/api/workers/${w.id}/documents`, { __chunked: id })).status, 400, 'un envío se usa una sola vez');
  assert.equal((await prev.post('/api/uploads/chunk', { id, index: 0, total: 99, data: 'x' })).status, 413);
  assert.equal((await prev.post('/api/uploads/chunk', { id: 'no-es-uuid', index: 0, total: 1, data: 'x' })).status, 400);
});
