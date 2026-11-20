import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { bootstrapOrg } from '../server/bootstrap.js';
import { hashPassword } from '../server/lib/security.js';
import { addDaysISO, todayISO } from '../server/lib/rules.js';

let app;
let prev;
let sup;
let mandante;
let gerencia;
let sites;
let users;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
  gerencia = await app.client('gerencia@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
  users = (await prev.get('/api/users')).json.users;
});
after(() => app.close());

const photo = () => demoSignature(2); // es un PNG válido
const newFinding = (extra = {}) => ({ id: randomUUID(), site_id: sites[0].id, description: 'Prueba', severity: 'grave', ...extra });

test('inicio de sesión: rechaza claves malas y exige sesión', async () => {
  const anon = await app.client();
  assert.equal((await anon.get('/api/findings')).status, 401);
  assert.equal((await anon.post('/api/auth/login', { email: 'prevencion@demo.hseq.cl', password: 'incorrecta' })).status, 401);
  const me = await prev.get('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.user.role, 'prevencionista');
  assert.equal(me.json.user.password_hash, undefined);
});

test('bloquea escrituras sin la cabecera anti-CSRF', async () => {
  const res = await prev.call('POST', '/api/findings', newFinding(), { 'X-Requested-With': '' });
  assert.equal(res.status, 403);
});

test('el dashboard refleja los datos de demostración', async () => {
  const { json } = await prev.get('/api/dashboard');
  assert.equal(json.counts.overdue, 2);
  assert.equal(json.counts.soon, 4);
  assert.equal(json.counts.to_verify, 2);
  assert.equal(json.people.with_issues > 0, true);
});

test('crear un hallazgo calcula el plazo y es idempotente (reintentos sin duplicar)', async () => {
  const body = newFinding({ severity: 'critico', photos: [photo()] });
  const first = await sup.post('/api/findings', body);
  assert.equal(first.status, 201);
  assert.equal(first.json.due_on, addDaysISO(todayISO(), 1));
  const again = await sup.post('/api/findings', body);
  assert.equal(again.json.duplicate, true);
  assert.equal(again.json.number, first.json.number);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM findings WHERE id = ?').get(body.id).n, 1);
});

test('rechaza archivos que no son imágenes aunque declaren serlo', async () => {
  const fakeHtml = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
  assert.equal((await sup.post('/api/findings', newFinding({ photos: [fakeHtml] }))).status, 400);
  const html = `data:text/html;base64,${Buffer.from('<b>x</b>').toString('base64')}`;
  assert.equal((await sup.post('/api/findings', newFinding({ photos: [html] }))).status, 400);
});

test('cerrar un hallazgo exige evidencia y al prevencionista; el supervisor no puede', async () => {
  const created = await prev.post('/api/findings', newFinding({ assignee_id: users.find((u) => u.role === 'supervisor').id }));
  const id = created.json.id;
  assert.equal((await prev.post(`/api/findings/${id}/transition`, { to: 'en_ejecucion' })).status, 200);
  assert.equal((await prev.post(`/api/findings/${id}/transition`, { to: 'por_verificar' })).status, 409);
  assert.equal((await prev.post(`/api/findings/${id}/transition`, { to: 'por_verificar', photos: [photo()] })).status, 200);
  assert.equal((await sup.post(`/api/findings/${id}/transition`, { to: 'cerrado' })).status, 409);
  const closed = await prev.post(`/api/findings/${id}/transition`, { to: 'cerrado' });
  assert.equal(closed.status, 200);
  const detail = (await prev.get(`/api/findings/${id}`)).json;
  assert.equal(detail.status, 'cerrado');
  assert.equal(detail.events.length >= 4, true);
  assert.equal(detail.media.some((m) => m.kind === 'cierre'), true);
});

test('el mandante solo ve su obra y no puede escribir', async () => {
  const planta = sites.find((s) => s.name.startsWith('Planta')).id;
  const list = (await mandante.get('/api/findings')).json.findings;
  assert.equal(list.length > 0, true);
  assert.equal(list.every((f) => f.site_id === planta), true);
  assert.equal((await mandante.get('/api/sites')).json.sites.length, 1);
  assert.equal((await mandante.post('/api/findings', newFinding())).status, 403);
  const other = app.db.prepare('SELECT id FROM findings WHERE site_id <> ? LIMIT 1').get(planta);
  assert.equal((await mandante.get(`/api/findings/${other.id}`)).status, 404);
  assert.equal((await mandante.get('/api/charlas')).status, 403);
});

test('gerencia consulta pero no modifica', async () => {
  assert.equal((await gerencia.get('/api/dashboard')).status, 200);
  assert.equal((await gerencia.post('/api/findings', newFinding())).status, 403);
  assert.equal((await gerencia.put('/api/config/policies', { critico: 1, grave: 7, leve: 30 })).status, 403);
});

test('una empresa no puede ver ni tocar datos de otra', async () => {
  const orgB = randomUUID();
  app.db.prepare('INSERT INTO organizations (id, name, rut) VALUES (?,?,?)').run(orgB, 'Otra Empresa', '76555444-3');
  bootstrapOrg(app.db, orgB);
  app.db.prepare("INSERT INTO users (id, org_id, email, full_name, role, password_hash) VALUES (?,?,?,?,'prevencionista',?)")
    .run(randomUUID(), orgB, 'b@otra.cl', 'Otra Persona', hashPassword('Clave-de-prueba-123'));
  const b = await app.client('b@otra.cl');
  assert.equal((await b.get('/api/findings')).json.findings.length, 0);
  const foreign = app.db.prepare('SELECT id FROM findings LIMIT 1').get().id;
  assert.equal((await b.get(`/api/findings/${foreign}`)).status, 404);
  assert.equal((await b.post(`/api/findings/${foreign}/transition`, { to: 'en_ejecucion' })).status, 404);
  assert.equal((await b.post('/api/findings', newFinding({ id: foreign }))).status, 409);
  assert.equal((await b.get('/api/workers')).json.workers.length, 0);
});

test('charlas: exigen firma de cada asistente y se pueden reintentar', async () => {
  const workers = (await prev.get('/api/workers')).json.workers;
  const base = { id: randomUUID(), site_id: sites[0].id, kind: 'charla5', topic: 'Orden y aseo' };
  assert.equal((await sup.post('/api/charlas', { ...base, attendees: [] })).status, 400);
  assert.equal((await sup.post('/api/charlas', { ...base, attendees: [{ worker_id: workers[0].id }] })).status, 400);
  const body = { ...base, attendees: workers.slice(0, 3).map((w) => ({ worker_id: w.id, signature: demoSignature(1) })) };
  const ok = await sup.post('/api/charlas', body);
  assert.equal(ok.status, 201);
  assert.equal(ok.json.attendees, 3);
  assert.equal((await sup.post('/api/charlas', body)).json.duplicate, true);
  const detail = (await sup.get(`/api/charlas/${base.id}`)).json;
  assert.equal(detail.attendees.length, 3);
});

test('personas: importa trabajadores desde CSV y reporta los errores por fila', async () => {
  const csv = 'rut;nombre;cargo;obra\r\n9.876.543-3;Nuevo Trabajador;Pintor;Montaje Línea 220 kV\r\n11111111-9;RUT malo;Ayudante;\r\n12.345.678-5;Duplicado;Soldador;\r\n';
  const res = await prev.post('/api/workers/import', { csv });
  assert.equal(res.status, 200);
  assert.equal(res.json.created, 1);
  assert.equal(res.json.skipped, 1);
  assert.equal(res.json.errors.length, 1);
  assert.equal(res.json.errors[0].row, 3);
  assert.equal((await sup.post('/api/workers/import', { csv })).status, 403);
});

test('documentos: renovar reemplaza al anterior y actualiza el semáforo', async () => {
  const workers = (await prev.get('/api/workers')).json;
  const luis = workers.workers.find((w) => w.full_name === 'Luis Contreras');
  const altura = workers.doc_types.find((t) => t.name === 'Examen altura');
  assert.equal(luis.docs.find((d) => d.name === 'Examen altura').light, 'rojo');
  const res = await prev.post(`/api/workers/${luis.id}/documents`, { type_id: altura.id, expires_on: addDaysISO(todayISO(), 200) });
  assert.equal(res.status, 201);
  const detail = (await prev.get(`/api/workers/${luis.id}`)).json;
  assert.equal(detail.docs.find((d) => d.name === 'Examen altura').light, 'verde');
  assert.equal(detail.history.filter((h) => h.type_name === 'Examen altura' && !h.superseded).length, 1);
});

test('inspecciones: cada "no cumple" crea un hallazgo con su plazo', async () => {
  const template = (await sup.get('/api/templates')).json.templates[0];
  const answers = template.items.map((it, i) => ({ item_id: it.id, result: i < 2 ? 'no_cumple' : 'cumple', note: i === 0 ? 'Pasillo bloqueado' : undefined }));
  assert.equal((await sup.post('/api/inspections', { site_id: sites[1].id, template_id: template.id, answers: answers.slice(1) })).status, 400);
  const res = await sup.post('/api/inspections', { id: randomUUID(), site_id: sites[1].id, template_id: template.id, answers });
  assert.equal(res.status, 201);
  assert.equal(res.json.findings, 2);
  const found = (await prev.get('/api/findings?q=Pasillo%20bloqueado')).json.findings;
  assert.equal(found.length, 1);
});

test('los informes escapan el contenido para evitar inyección de HTML', async () => {
  await sup.post('/api/findings', newFinding({ description: '<img src=x onerror=alert(1)>' }));
  const html = (await prev.get('/api/reports/findings')).text;
  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;img src=x/);
  const csv = await prev.get('/api/reports/findings?format=csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.equal((await sup.get('/api/reports/findings')).status, 403);
});

test('administración: solo el admin gestiona usuarios y entrega clave temporal una vez', async () => {
  const admin = await app.client('admin@demo.hseq.cl');
  assert.equal((await prev.post('/api/users', { email: 'x@y.cl', full_name: 'X', role: 'supervisor' })).status, 403);
  const created = await admin.post('/api/users', { email: 'nuevo@demo.hseq.cl', full_name: 'Nuevo Supervisor', role: 'supervisor' });
  assert.equal(created.status, 201);
  assert.equal(typeof created.json.temp_password, 'string');
  assert.equal((await admin.post('/api/users', { email: 'nuevo@demo.hseq.cl', full_name: 'Repetido', role: 'supervisor' })).status, 409);
  const login = await app.client('nuevo@demo.hseq.cl', created.json.temp_password);
  assert.equal((await login.get('/api/me')).status, 200);
  const me = (await admin.get('/api/me')).json.user.id;
  assert.equal((await admin.patch(`/api/users/${me}`, { active: false })).status, 400);
});

test('fotos de evidencia: solo responsable o prevencionista, y nunca en un hallazgo cerrado', async () => {
  const rojas = await app.client('rojas@demo.hseq.cl');
  const mine = users.find((u) => u.full_name === 'J. Muñoz').id;
  const created = await prev.post('/api/findings', newFinding({ assignee_id: mine }));
  const id = created.json.id;
  assert.equal((await rojas.post(`/api/findings/${id}/photos`, { kind: 'cierre', photos: [photo()] })).status, 403);
  assert.equal((await sup.post(`/api/findings/${id}/photos`, { kind: 'cierre', photos: [photo()] })).status, 201);
  await prev.post(`/api/findings/${id}/transition`, { to: 'en_ejecucion' });
  await prev.post(`/api/findings/${id}/transition`, { to: 'por_verificar' });
  await prev.post(`/api/findings/${id}/transition`, { to: 'cerrado' });
  assert.equal((await prev.post(`/api/findings/${id}/photos`, { kind: 'cierre', photos: [photo()] })).status, 409);
});

test('charlas: rechaza fechas muy antiguas o futuras enviadas por el teléfono', async () => {
  const workers = (await prev.get('/api/workers')).json.workers;
  const attendees = [{ worker_id: workers[0].id, signature: demoSignature(1) }];
  const base = { site_id: sites[0].id, kind: 'charla5', topic: 'Fechas', attendees };
  const old = new Date(Date.now() - 30 * 86400000).toISOString();
  const future = new Date(Date.now() + 3 * 86400000).toISOString();
  assert.equal((await sup.post('/api/charlas', { ...base, id: randomUUID(), performed_at: old })).status, 400);
  assert.equal((await sup.post('/api/charlas', { ...base, id: randomUUID(), performed_at: future })).status, 400);
  const recent = new Date(Date.now() - 2 * 86400000).toISOString();
  assert.equal((await sup.post('/api/charlas', { ...base, id: randomUUID(), performed_at: recent })).status, 201);
});

test('el login se bloquea por IP aunque cambie el correo (rociado de claves)', async () => {
  const anon = await app.client();
  let last = 0;
  for (let i = 0; i < 40 && last !== 429; i++) {
    last = (await anon.post('/api/auth/login', { email: `intruso${i}@otra.cl`, password: 'incorrecta-123' })).status;
  }
  assert.equal(last, 429);
});

test('fechas imposibles dan error claro (no 500) y no tumban una importación completa', async () => {
  const workers = (await prev.get('/api/workers')).json;
  const worker = workers.workers[0];
  const type = workers.doc_types[0];
  const bad = await prev.post(`/api/workers/${worker.id}/documents`, { type_id: type.id, expires_on: '2026-13-01' });
  assert.equal(bad.status, 400);
  const csv = `rut;tipo;vence\r\n${worker.rut_fmt};${type.name};15/13/2026\r\n${worker.rut_fmt};${type.name};31/12/2030\r\n`;
  const res = await prev.post('/api/workers/documents/import', { csv });
  assert.equal(res.status, 200);
  assert.equal(res.json.created, 1);
  assert.equal(res.json.errors.length, 1);
});

test('el listado de hallazgos pone primero los abiertos más urgentes', async () => {
  const list = (await prev.get('/api/findings')).json.findings;
  const firstClosed = list.findIndex((f) => f.status === 'cerrado');
  assert.equal(list.slice(0, firstClosed).every((f) => f.status !== 'cerrado'), true);
  const open = list.slice(0, firstClosed);
  assert.deepEqual(open.map((f) => f.due_on), [...open.map((f) => f.due_on)].sort());
});

test('el servidor no entrega archivos fuera de la carpeta web', async () => {
  const res = await fetch(`${app.base}/..%2F..%2Fpackage.json`);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});
