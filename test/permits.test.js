import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fieldReady, startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { PERMIT_TYPES, displayStatus, measurementOk } from '../server/lib/permits.js';

let app;
let prev;
let sup;
let gerencia;
let sites;
let workers;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  gerencia = await app.client('gerencia@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
  workers = (await prev.get('/api/workers')).json.workers;
  // La charla de 5 minutos del día en la obra, firmada por todos (requisito para solicitar).
  await fieldReady(sup, sites[0].id, workers.map((w) => w.id));
});
after(() => app.close());

const yes = (type) => Object.fromEntries(PERMIT_TYPES[type].checklist.map((c) => [c.id, 'si']));
const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();
const okWorker = () => workers.find((w) => w.docs.every((d) => d.light === 'verde'));
const permit = (extra = {}) => ({
  id: randomUUID(), site_id: sites[0].id, type: 'caliente', description: 'Soldadura de soportes', starts_at: inH(0), ends_at: inH(8),
  checklist: yes('caliente'), workers: [{ worker_id: okWorker().id, signature: demoSignature(1) }], ...extra,
});

// Desde la AST obligatoria: un permiso se aprueba solo con una AST vigente o autorizada del trabajo ese día.
const routineAst = (workerIds) => sup.post('/api/charlas', {
  id: randomUUID(), site_id: sites[0].id, kind: 'ast', topic: 'Soldadura de soportes', performed_at: new Date().toISOString(),
  attendees: workerIds.map((worker_id, i) => ({ worker_id, signature: demoSignature(40 + i) })),
  ast: { routine: true, description: 'Soldadura de soportes metálicos en la nave principal con equipo MIG', steps: [{ text: 'Soldar soportes', rows: [{ hazard: 'Chispas', risk: 'Incendio', control: 'Extintor y vigía de fuego', responsible: 'Supervisor' }] }] },
});

test('mediciones y estado visible', () => {
  const o2 = PERMIT_TYPES.confinado.measurements.find((m) => m.id === 'o2');
  assert.equal(measurementOk(o2, 20.9), true);
  assert.equal(measurementOk(o2, 18), false);
  assert.equal(measurementOk(o2, ''), false);
  assert.equal(measurementOk(PERMIT_TYPES.caliente.measurements[0], ''), true);
  const p = { status: 'aprobado', starts_at: '2026-01-01T08:00:00.000Z', ends_at: '2026-01-01T16:00:00.000Z' };
  assert.equal(displayStatus(p, new Date('2026-01-01T07:00:00Z')), 'aprobado');
  assert.equal(displayStatus(p, new Date('2026-01-01T10:00:00Z')), 'vigente');
  assert.equal(displayStatus(p, new Date('2026-01-01T17:00:00Z')), 'vencido');
});

test('solicitar, aprobar y cerrar un permiso', async () => {
  const body = permit();
  assert.equal((await routineAst([okWorker().id])).status, 201);
  const res = await sup.post('/api/permits', body);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.match(res.json.code, /^PT-\d{4}$/);
  assert.equal((await sup.post('/api/permits', body)).json.duplicate, true);
  assert.equal((await sup.post(`/api/permits/${res.json.id}/approve`, {})).status, 403);
  assert.equal((await prev.post(`/api/permits/${res.json.id}/approve`, {})).status, 200);
  const d = (await sup.get(`/api/permits/${res.json.id}`)).json;
  assert.equal(d.display_status, 'vigente');
  assert.equal(d.workers.length, 1);
  assert.equal(d.events.length, 2);
  assert.ok(d.ast && d.ast.linked, 'la AST encontrada queda vinculada al aprobar');
  assert.equal((await sup.post(`/api/permits/${res.json.id}/close`, { note: 'Área entregada limpia' })).status, 200);
  assert.equal((await sup.get(`/api/permits/${res.json.id}`)).json.status, 'cerrado');
  const print = await sup.get(`/api/reports/permiso/${res.json.id}`);
  assert.match(print.text, /Permiso de trabajo · Trabajo en caliente/);
});

test('no se solicita con verificaciones incumplidas, horario inválido o gases fuera de rango', async () => {
  assert.equal((await sup.post('/api/permits', permit({ checklist: { ...yes('caliente'), c2: 'no' } }))).status, 409);
  assert.equal((await sup.post('/api/permits', permit({ checklist: { c1: 'si' } }))).status, 400);
  assert.equal((await sup.post('/api/permits', permit({ ends_at: inH(14) }))).status, 400);
  assert.equal((await sup.post('/api/permits', permit({ starts_at: inH(2), ends_at: inH(1) }))).status, 400);
  assert.equal((await sup.post('/api/permits', permit({ workers: [] }))).status, 400);
  const conf = { type: 'confinado', checklist: yes('confinado') };
  assert.equal((await sup.post('/api/permits', permit({ ...conf, measurements: { o2: 18, lel: 0, h2s: 0, co: 0 } }))).status, 409);
  assert.equal((await sup.post('/api/permits', permit({ ...conf, measurements: { o2: 20.9, lel: 0, h2s: 0, co: 0 } }))).status, 201);
  assert.equal((await gerencia.post('/api/permits', permit())).status, 403);
});

test('trabajo en altura: no se aprueba si un ejecutante tiene el examen de altura vencido', async () => {
  const luis = workers.find((w) => w.full_name === 'Luis Contreras'); // examen de altura vencido en los datos de ejemplo
  const res = await sup.post('/api/permits', permit({ type: 'altura', checklist: yes('altura'), workers: [{ worker_id: luis.id, signature: demoSignature(2) }] }));
  assert.equal(res.status, 201);
  const d = (await prev.get(`/api/permits/${res.json.id}`)).json;
  assert.ok(d.workers[0].blockers.includes('Examen altura'), 'todos los obligatorios bloquean');
  const ap = await prev.post(`/api/permits/${res.json.id}/approve`, {});
  assert.equal(ap.status, 409);
  assert.match(ap.json.error, /Examen altura/);
  assert.equal((await prev.post(`/api/permits/${res.json.id}/reject`, {})).status, 400); // falta motivo
  assert.equal((await prev.post(`/api/permits/${res.json.id}/reject`, { note: 'Renovar examen' })).status, 200);
});

test('listado con estados y aviso de permiso vencido sin cerrar', async () => {
  const { permits } = (await prev.get('/api/permits')).json;
  assert.ok(permits.some((p) => p.display_status === 'vigente'));
  assert.ok(permits.some((p) => p.display_status === 'solicitado'));
  // Un permiso aprobado cuyo horario ya pasó.
  const id = randomUUID();
  await sup.post('/api/permits', permit({ id }));
  await prev.post(`/api/permits/${id}/approve`, {});
  app.db.prepare("UPDATE permits SET ends_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(id);
  assert.equal((await prev.get(`/api/permits/${id}`)).json.display_status, 'vencido');
  const { generateForOrg } = await import('../server/lib/notify.js');
  generateForOrg(app.db, app.db.prepare('SELECT id FROM organizations').get().id);
  const n = (await sup.get('/api/notifications')).json.items;
  assert.ok(n.some((x) => x.topic === 'permit_expired' && x.link === `#/permisos?p=${id}`));
});

test('sin AST y charla de 5 minutos del día no se solicita; la solicitud le llega a quien revisa y a prevención', async () => {
  const other = sites.find((s) => s.id !== sites[0].id && s.active !== false);
  const w = okWorker();
  const body = permit({ site_id: other.id });
  const r = await sup.post('/api/permits', body);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /No hay AST\/ART del trabajo hoy/);
  assert.match(r.json.error, /No hay charla de 5 minutos/);
  await fieldReady(sup, other.id, [w.id], { ast: false });
  const r2 = await sup.post('/api/permits', permit({ site_id: other.id }));
  assert.equal(r2.status, 409);
  assert.doesNotMatch(r2.json.error, /No hay charla|no firmó la charla/);
  await fieldReady(sup, other.id, [w.id], { charla: false });
  const ok = await sup.post('/api/permits', permit({ site_id: other.id }));
  assert.equal(ok.status, 201, ok.text);
  assert.ok(ok.json.notified >= 1);
  const roles = app.db.prepare("SELECT u.role FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.topic = 'permit_request' AND n.ref_id = ? AND n.channel = 'app'").all(ok.json.id).map((x) => x.role);
  assert.ok(roles.includes('prevencionista'), 'prevención siempre recibe');
  assert.ok(!roles.includes('mandante'));
  const d = (await prev.get(`/api/permits/${ok.json.id}`)).json;
  assert.equal(d.requirements.find((x) => x.key === 'charla').ok, true);
  // Quien lo solicitó no lo autoriza (salvo prevención); lo aprueba prevención y le avisa al solicitante.
  assert.equal((await prev.post(`/api/permits/${ok.json.id}/approve`, {})).status, 200);
  assert.ok(app.db.prepare("SELECT 1 FROM notifications WHERE topic = 'permit_aprobado' AND ref_id = ?").get(ok.json.id));
});
