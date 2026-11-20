import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { computeValue, REGISTERS, cleanData } from '../server/lib/sgi-registers.js';
import { classifyDocument } from '../server/lib/sgi-templates.js';
import { textToDocx } from '../server/lib/docx-write.js';
import { unzip } from '../server/lib/zip.js';

let app;
let prev;
let sup;
let ger;
let mandante;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  ger = await app.client('gerencia@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
});
after(() => app.close());

test('la demo trae un SGI a medio implementar', async () => {
  const s = (await prev.get('/api/sgi')).json;
  assert.ok(s.status.overall > 15 && s.status.overall < 80, `avance ${s.status.overall}`);
  assert.ok(s.counts.contexto.total >= 6);
  assert.ok(s.counts.participacion.total === 3);
  const docs = (await prev.get('/api/sgi/documents')).json.documents;
  assert.ok(docs.some((d) => d.code === 'POL-01' && d.status === 'aprobado'));
  // Desde aquí cada prueba parte con el SGI vacío.
  app.db.exec('DELETE FROM sgi_doc_reads; DELETE FROM sgi_doc_versions; DELETE FROM sgi_documents; DELETE FROM sgi_records; DELETE FROM sgi_tasks; DELETE FROM sgi_chat; DELETE FROM sgi_settings;');
});

test('cálculos de los registros', () => {
  assert.deepEqual(computeValue(REGISTERS.riesgos.computed, { probabilidad: '4', impacto: '4' }), { value: 16, label: 'Alto', tone: 'crit' });
  assert.equal(computeValue(REGISTERS.riesgos.computed, { probabilidad: '2', impacto: '3' }).label, 'Bajo');
  assert.equal(computeValue(REGISTERS.aspectos.computed, { frecuencia: '3', severidad: '4' }).label, 'Significativo');
  assert.equal(computeValue(REGISTERS.proveedores.computed, { nota: '65' }).label, 'Condicional');
  assert.equal(computeValue(REGISTERS.objetivos.computed, { sentido: 'Disminuir', linea_base: '20', meta: '10', valor_actual: '15' }).value, 50);
  assert.equal(computeValue(REGISTERS.objetivos.computed, { sentido: 'Aumentar', linea_base: '50', meta: '90', valor_actual: '90' }).value, 100);
  assert.equal(computeValue(REGISTERS.objetivos.computed, { meta: '90' }), null);
  // Limpieza: campos desconocidos fuera, opciones inválidas vacías, normas filtradas.
  const d = cleanData('riesgos', { tipo: 'Otro', descripcion: 'x', hack: 1, normas: ['45001', '9999'] });
  assert.equal(d.tipo, '');
  assert.equal(d.hack, undefined);
  assert.deepEqual(d.normas, ['45001']);
});

test('clasificación automática de documentos', () => {
  assert.deepEqual(classifyDocument('PRO-07 Procedimiento de trabajo en altura.docx'), { kind: 'procedimiento', clauses: ['8.1'] });
  assert.deepEqual(classifyDocument('Política integrada 2026.pdf'), { kind: 'politica', clauses: ['5.2'] });
  assert.deepEqual(classifyDocument('Programa de auditorías internas'), { kind: 'plan', clauses: ['9.2'] });
  assert.deepEqual(classifyDocument('Plan de emergencia y evacuación'), { kind: 'plan', clauses: ['8.2'] });
  assert.equal(classifyDocument('cualquier cosa').clauses[0], '7.5');
});

test('ruta de implementación, ejemplos y corrector', async () => {
  const start = (await prev.get('/api/sgi')).json;
  assert.equal(start.full, true);
  assert.ok(start.status.steps.length >= 10);
  assert.deepEqual(Object.keys(start.status.byNorm), ['9001', '14001', '45001']);
  const foda = start.status.steps.find((s) => s.id === 'contexto').tasks.find((t) => t.id === 'foda');
  assert.equal(foda.done, false);

  const loaded = await prev.post('/api/sgi/records/examples', { register: 'contexto' });
  assert.equal(loaded.status, 200);
  assert.ok(loaded.json.added >= 6);
  const after1 = (await prev.get('/api/sgi')).json;
  assert.equal(after1.status.steps.find((s) => s.id === 'contexto').tasks.find((t) => t.id === 'foda').done, true);
  assert.ok(after1.status.overall > start.status.overall);

  // Un objetivo incompleto queda con observaciones del corrector.
  const created = await prev.post('/api/sgi/records', { register: 'objetivos', data: { objetivo: 'Mejorar la seguridad' } });
  assert.equal(created.status, 201);
  const list = (await prev.get('/api/sgi/records?register=objetivos')).json.records;
  const rec = list.find((r) => r.id === created.json.id);
  assert.ok(rec.warnings.some((w) => w.includes('indicador')));
  const fixed = await prev.put(`/api/sgi/records/${rec.id}`, { data: { indicador: 'IF', linea_base: '20', meta: '10', valor_actual: '15', sentido: 'Disminuir', normas: ['45001'], plazo: '2026-12-31', acciones: 'Inspecciones', responsable: (await prev.get('/api/me')).json.user.id } });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.json.computed.value, 50);
  assert.deepEqual(fixed.json.warnings, []);

  assert.equal((await prev.post('/api/sgi/records', { register: 'riesgos', data: { tipo: 'Riesgo' } })).status, 400);
  assert.equal((await prev.post('/api/sgi/records', { register: 'nada', data: {} })).status, 400);

  // Tareas manuales.
  assert.equal((await prev.put('/api/sgi/tasks/lanzamiento', { done: true })).status, 200);
  assert.equal((await prev.put('/api/sgi/tasks/foda', { done: true })).status, 400);
  const st = (await prev.get('/api/sgi')).json.status;
  assert.equal(st.steps[0].tasks.find((t) => t.id === 'lanzamiento').done, true);
});

test('una no conformidad genera una acción en hallazgos', async () => {
  const nc = await prev.post('/api/sgi/records', { register: 'nc', data: { origen: 'Inspección', descripcion: 'Andamio sin baranda intermedia en fachada norte.' } });
  const sites = (await prev.get('/api/sites')).json.sites;
  const action = await prev.post(`/api/sgi/records/${nc.json.id}/action`, { site_id: sites[0].id, description: 'Instalar baranda intermedia', severity: 'grave' });
  assert.equal(action.status, 201);
  const rec = (await prev.get('/api/sgi/records?register=nc')).json.records.find((r) => r.id === nc.json.id);
  assert.equal(rec.actions.length, 1);
  assert.ok(rec.warnings.some((w) => w.includes('causa raíz')));
});

test('documentos: plantilla, aprobación, versión, lectura y descargas', async () => {
  const created = await prev.post('/api/sgi/documents', { template: 'politica' });
  assert.equal(created.status, 201);
  assert.equal(created.json.code, 'POL-01');
  const again = await prev.post('/api/sgi/documents', { template: 'politica' });
  assert.equal(again.json.existing, true);
  const id = created.json.id;
  let doc = (await prev.get(`/api/sgi/documents/${id}`)).json;
  assert.equal(doc.status, 'borrador');
  assert.equal(doc.folder, '02 Liderazgo y participación');
  assert.ok(doc.content.includes('Empresa Demo') || doc.content.length > 200);

  // El supervisor no ve borradores.
  assert.equal((await sup.get(`/api/sgi/documents/${id}`)).status, 404);
  assert.equal((await prev.post(`/api/sgi/documents/${id}/submit`, {})).status, 200);
  assert.equal((await sup.post(`/api/sgi/documents/${id}/approve`, {})).status, 403);
  const ok = await ger.post(`/api/sgi/documents/${id}/approve`, { change_note: 'Emisión inicial' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.version, 1);

  // Ahora la operación la ve y registra su lectura.
  const supList = (await sup.get('/api/sgi/documents')).json.documents;
  assert.ok(supList.some((d) => d.id === id && !d.read_by_me));
  assert.equal((await sup.post(`/api/sgi/documents/${id}/read`, {})).status, 200);
  assert.ok((await sup.get('/api/sgi/documents')).json.documents.find((d) => d.id === id).read_by_me);

  // Editar abre un borrador de la versión 2 y la versión 1 sigue disponible.
  await prev.put(`/api/sgi/documents/${id}`, { content: '# Política\n\nTexto nuevo' });
  doc = (await prev.get(`/api/sgi/documents/${id}`)).json;
  assert.equal(doc.status, 'borrador');
  assert.equal(doc.version, 1);
  const supView = (await sup.get(`/api/sgi/documents/${id}`)).json;
  assert.ok(supView.content.includes('{{') === false && supView.content.length > 200, 'la operación sigue viendo la versión aprobada');

  const docx = await prev.get(`/api/sgi/documents/${id}/download?format=docx`);
  assert.equal(docx.status, 200);
  const html = await prev.get(`/api/sgi/documents/${id}/download?version=1`);
  assert.ok(html.text.includes('versión 1'));
  assert.equal((await prev.call('DELETE', `/api/sgi/documents/${id}`)).status, 409);
});

test('subir un documento lo clasifica y lo ordena', async () => {
  const buf = textToDocx({ company: 'X', code: 'X', title: 'Plan de emergencia', content: '# Plan de emergencia\n- Evacuación y simulacros' });
  const res = await prev.post('/api/sgi/documents', { file: `data:application/vnd.openxmlformats-officedocument.wordprocessingml.document;base64,${buf.toString('base64')}`, filename: 'Plan de emergencias obra norte.docx' });
  assert.equal(res.status, 201);
  assert.equal(res.json.kind, 'plan');
  assert.deepEqual(res.json.clauses, ['8.2']);
  assert.equal(res.json.folder, '05 Operación');
  assert.match(res.json.code, /^PLA-\d\d$/);
  const coded = await prev.post('/api/sgi/documents', { file: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 prueba').toString('base64')}`, filename: 'PRO-21 Trabajo en altura.pdf' });
  assert.equal(coded.json.code, 'PRO-21');
  assert.equal(coded.json.title, 'Trabajo en altura');
  const file = await prev.get(`/api/sgi/documents/${coded.json.id}/download`);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get('content-type'), 'application/pdf');
});

test('exportación ordenada en carpetas y listado maestro', async () => {
  const res = await fetch(`${app.base}/api/sgi/export`, { headers: { Cookie: await cookieOf('prevencion@demo.hseq.cl') } });
  assert.equal(res.status, 200);
  const files = [...unzip(Buffer.from(await res.arrayBuffer())).keys()];
  assert.ok(files.some((f) => f.endsWith('/00 Listado maestro de documentos.xlsx')));
  assert.ok(files.some((f) => f.includes('/02 Liderazgo y participación/Política/POL-01')));
  assert.ok(files.some((f) => f.includes('/05 Operación/Plan o programa/PLA-')));
  assert.ok(files.some((f) => f.includes('/01 Contexto de la organización/Registros/Contexto (FODA).xlsx')));
  assert.ok(files.some((f) => f.endsWith('/LEEME.txt')));
  assert.equal((await prev.get('/api/sgi/master')).status, 200);
});

async function cookieOf(email) {
  const r = await fetch(`${app.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: JSON.stringify({ email, password: 'Clave-de-prueba-123' }) });
  return r.headers.get('set-cookie').split(';')[0];
}

test('asistente sin IA: orienta, propone metas y se aplican con un clic', async () => {
  delete process.env.HSEQ_ANTHROPIC_API_KEY;
  const r1 = await prev.post('/api/sgi/chat', { message: '¿Qué hago ahora?' });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.engine, 'guia');
  assert.match(r1.json.content, /Siguiente paso/);

  const r2 = await prev.post('/api/sgi/chat', { message: 'Propón metas para este año' });
  assert.ok(r2.json.proposals.length >= 3);
  assert.ok(r2.json.proposals.every((p) => p.type === 'registro' && p.register === 'objetivos'));
  const before = (await prev.get('/api/sgi/records?register=objetivos')).json.records.length;
  const applied = await prev.post(`/api/sgi/chat/${r2.json.id}/apply`, { index: 0 });
  assert.equal(applied.status, 200);
  assert.equal((await prev.get('/api/sgi/records?register=objetivos')).json.records.length, before + 1);
  assert.equal((await prev.post(`/api/sgi/chat/${r2.json.id}/apply`, { index: 0 })).status, 409);

  const r3 = await prev.post('/api/sgi/chat', { message: 'revisa mis registros' });
  assert.match(r3.json.content, /observaciones|no encontré/);
  const r4 = await prev.post('/api/sgi/chat', { message: 'ordena mis documentos' });
  assert.ok(r4.json.proposals.some((p) => p.type === 'documento'));
  const r5 = await prev.post('/api/sgi/chat', { message: '¿cómo hago participar a la operación?' });
  assert.match(r5.json.content, /enlace de participación/);

  const hist = (await prev.get('/api/sgi/chat')).json.messages;
  assert.equal(hist.length, 10);
  // Cada usuario tiene su propia conversación.
  assert.equal((await ger.get('/api/sgi/chat')).json.messages.length, 0);
  assert.equal((await ger.post(`/api/sgi/chat/${r2.json.id}/apply`, { index: 1 })).status, 403);
});

test('revisión por la dirección: entradas automáticas', async () => {
  const res = await prev.post('/api/sgi/review-inputs', {});
  assert.equal(res.status, 200);
  assert.match(res.json.text, /Accidentabilidad 12 meses/);
  assert.match(res.json.text, /Consulta y participación/);
});

test('participación de la operación: en la app y por enlace público', async () => {
  // El supervisor puede enviar, pero no fijar el estado ni la respuesta.
  const s = await sup.post('/api/sgi/records', { register: 'participacion', data: { tipo: 'Reporte de peligro', descripcion: 'Cable expuesto en tablero provisorio', estado: 'Implementada', respuesta: 'x' } });
  assert.equal(s.status, 201);
  assert.equal((await sup.post('/api/sgi/records', { register: 'riesgos', data: { tipo: 'Riesgo', descripcion: 'x' } })).status, 403);
  const supRecs = (await sup.get('/api/sgi/records?register=participacion')).json.records;
  const mine = supRecs.find((r) => r.id === s.json.id);
  assert.equal(mine.data.estado, 'Recibida');
  assert.equal(mine.data.respuesta, undefined);
  assert.equal((await sup.get('/api/sgi/records?register=objetivos')).status, 403);
  const supView = (await sup.get('/api/sgi')).json;
  assert.equal(supView.full, false);
  assert.equal(supView.settings.public_token, undefined);

  const token = (await prev.get('/api/sgi')).json.settings.public_token;
  const anon = await app.client();
  const info = await anon.get(`/api/public/participa/${token}`);
  assert.equal(info.status, 200);
  assert.ok(info.json.sites.length >= 1);
  const sent = await anon.post(`/api/public/participa/${token}`, { tipo: 'Sugerencia de mejora', descripcion: 'Mejorar la iluminación del acceso a bodega', obra: info.json.sites[0] });
  assert.equal(sent.status, 201);
  assert.equal((await anon.post(`/api/public/participa/${token}`, { tipo: 'Sugerencia de mejora', descripcion: 'x' })).status, 400);
  assert.equal((await anon.get('/api/public/participa/token-invalido-123')).status, 404);
  const all = (await prev.get('/api/sgi/records?register=participacion')).json.records;
  assert.ok(all.some((r) => r.source === 'publico' && r.data.autor === 'Anónimo'));
  // Llega un aviso a prevención.
  const notes = (await prev.get('/api/notifications')).json.items;
  assert.ok(notes.some((n) => n.title.startsWith('Nueva participación')));

  // Cambiar el enlace invalida el anterior.
  const rotated = await prev.post('/api/sgi/settings/token', {});
  assert.notEqual(rotated.json.public_token, token);
  assert.equal((await anon.get(`/api/public/participa/${token}`)).status, 404);
});

test('ajustes, repositorio en la nube y permisos', async () => {
  assert.equal((await prev.put('/api/sgi/settings', { scope: 'Servicios de montaje industrial en obras de la Región Metropolitana.', repo_provider: 'google_drive', repo_url: 'https://drive.google.com/drive/folders/abc', norms: ['45001', '14001'] })).status, 200);
  const s = (await prev.get('/api/sgi')).json;
  assert.deepEqual(Object.keys(s.status.byNorm), ['14001', '45001']);
  assert.equal(s.status.steps.find((x) => x.id === 'liderazgo').tasks.find((t) => t.id === 'alcance').done, true);
  assert.equal((await prev.put('/api/sgi/settings', { repo_url: 'http://inseguro.com' })).status, 400);
  assert.equal((await prev.put('/api/sgi/settings', { norms: [] })).status, 400);
  assert.equal((await mandante.get('/api/sgi')).status, 403);
  assert.equal((await ger.get('/api/sgi')).json.full, true);
  assert.equal((await ger.post('/api/sgi/records', { register: 'contexto', data: { tipo: 'Fortaleza', descripcion: 'x' } })).status, 403);
});

test('asistente con IA: usa el contexto y valida las propuestas', async () => {
  const realFetch = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).startsWith('https://api.anthropic.com')) {
      sent = JSON.parse(opts.body);
      const text = 'Te propongo una meta y un documento.\n<propuestas>[{"type":"registro","register":"objetivos","data":{"objetivo":"Cero accidentes graves","indicador":"Accidentes graves","meta":"0","normas":["45001"],"campo_raro":"x"},"why":"Por tus datos"},{"type":"registro","register":"inventado","data":{}},{"type":"documento","template":"emergencias"}]</propuestas>';
      return new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, opts);
  };
  process.env.HSEQ_ANTHROPIC_API_KEY = 'test';
  try {
    const r = await ger.post('/api/sgi/chat', { message: 'Hola, ¿cómo vamos?' });
    assert.equal(r.status, 200);
    assert.equal(r.json.engine, 'ia');
    assert.equal(r.json.content, 'Te propongo una meta y un documento.');
    assert.equal(r.json.proposals.length, 2);
    assert.equal(r.json.proposals[0].data.campo_raro, undefined);
    assert.match(sent.system, /Empresa|empresa/);
    assert.match(sent.system, /"operacion"/);
    assert.equal(sent.messages.at(-1).content, 'Hola, ¿cómo vamos?');
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.HSEQ_ANTHROPIC_API_KEY;
  }
});
