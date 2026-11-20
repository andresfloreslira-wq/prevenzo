import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { monthlyIndices, rates } from '../server/lib/accidents.js';
import { can } from '../server/lib/rules.js';

let app;
let prev;
let sup;
let mandante;
let gerencia;
let sites;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
  gerencia = await app.client('gerencia@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
});
after(() => app.close());

const planta = () => sites.find((s) => s.name.startsWith('Planta'));

test('índices: fórmulas de frecuencia, gravedad y tasas', () => {
  const r = rates({ accidents: 2, days: 15, hours: 200000, workers: 100 });
  assert.equal(r.frequency, 10); // 2 × 1.000.000 / 200.000
  assert.equal(r.severity, 75); // 15 × 1.000.000 / 200.000
  assert.equal(r.accident_rate, 2); // 2 / 100 × 100
  assert.equal(r.loss_rate, 15);
  assert.equal(rates({ accidents: 1, days: 1, hours: 0, workers: 0 }).frequency, null);
});

test('índices: solo cuentan accidentes del trabajo con tiempo perdido', () => {
  const acc = [
    { occurred_local: '2026-09-03', kind: 'trabajo', classification: 'con_tiempo_perdido', lost_days: 5, charged_days: 0 },
    { occurred_local: '2026-09-10', kind: 'trabajo', classification: 'fatal', lost_days: 0, charged_days: 6000 },
    { occurred_local: '2026-09-11', kind: 'trayecto', classification: 'con_tiempo_perdido', lost_days: 20, charged_days: 0 },
    { occurred_local: '2026-09-12', kind: 'trabajo', classification: 'sin_tiempo_perdido', lost_days: 0, charged_days: 0 },
    { occurred_local: '2026-10-01', kind: 'incidente', classification: 'sin_lesion', lost_days: 0, charged_days: 0 },
  ];
  const hours = [{ month: '2026-09', hours: 100000, workers_avg: 50 }, { month: '2026-09', hours: 100000, workers_avg: 50 }, { month: '2026-10', hours: 50000, workers_avg: 100 }];
  const r = monthlyIndices(acc, hours, ['2026-08', '2026-09', '2026-10']);
  const sep = r.months[1];
  assert.equal(sep.accidents, 2);
  assert.equal(sep.days, 6005);
  assert.equal(sep.hours, 200000);
  assert.equal(sep.workers, 100);
  assert.equal(sep.frequency, 10);
  assert.equal(sep.all_events, 4);
  assert.deepEqual(r.missing_hours, ['2026-08']);
  assert.equal(r.total.hours, 250000);
  assert.equal(r.total.workers, 100); // promedio de los meses informados
  assert.equal(r.total.frequency, 8);
});

test('permisos del módulo', () => {
  assert.equal(can('supervisor', 'accidents.write'), true);
  assert.equal(can('supervisor', 'accidents.manage'), false);
  assert.equal(can('mandante', 'accidents.read'), true);
  assert.equal(can('mandante', 'accidents.write'), false);
  assert.equal(can('gerencia', 'accidents.write'), false);
});

test('registrar, investigar y cerrar un accidente con su acción correctiva', async () => {
  const workers = (await sup.get('/api/workers')).json.workers;
  const body = {
    id: randomUUID(), site_id: planta().id, kind: 'trabajo', classification: 'grave', worker_id: workers[0].id,
    occurred_at: new Date(Date.now() - 3600000).toISOString(), description: 'Atrapamiento de mano en correa', area: 'Molienda',
  };
  const res = await sup.post('/api/accidents', body);
  assert.equal(res.status, 201);
  assert.equal(res.json.immediate_notice, true);
  assert.match(res.json.code, /^A-\d{4}$/);
  // Reenvío sin señal: no duplica.
  const again = await sup.post('/api/accidents', body);
  assert.equal(again.json.duplicate, true);
  const id = res.json.id;

  // El supervisor no investiga.
  assert.equal((await sup.patch(`/api/accidents/${id}`, { lost_days: 5 })).status, 403);
  // No se cierra sin causas básicas.
  assert.equal((await prev.patch(`/api/accidents/${id}`, { status: 'investigado' })).status, 409);
  const action = await prev.post(`/api/accidents/${id}/actions`, { description: 'Instalar guarda en correa', severity: 'critico' });
  assert.equal(action.status, 201);
  assert.equal((await prev.patch(`/api/accidents/${id}`, { lost_days: 20, charged_days: 0, root_causes: 'Correa sin guarda', status: 'cerrado' })).status, 409);
  assert.equal((await prev.patch(`/api/accidents/${id}`, { lost_days: 20, root_causes: 'Correa sin guarda', status: 'investigado' })).status, 200);

  const d = (await prev.get(`/api/accidents/${id}`)).json;
  assert.equal(d.actions.length, 1);
  assert.equal(d.actions[0].severity, 'critico');
  assert.equal(d.lost_days, 20);
  const finding = (await prev.get(`/api/findings/${d.actions[0].id}`)).json;
  assert.equal(finding.origin, 'incidente');

  // Cerrar la acción y luego el accidente.
  const photo = (await import('../server/lib/demo-signature.js')).demoSignature(1);
  await prev.post(`/api/findings/${finding.id}/transition`, { to: 'en_ejecucion' });
  await prev.post(`/api/findings/${finding.id}/transition`, { to: 'por_verificar', photos: [photo] });
  await prev.post(`/api/findings/${finding.id}/transition`, { to: 'cerrado' });
  assert.equal((await prev.patch(`/api/accidents/${id}`, { status: 'cerrado' })).status, 200);

  const ind = (await prev.get(`/api/indices?site=${planta().id}&months=12`)).json;
  assert.equal(ind.days_without, 0);
  assert.ok(ind.total.accidents >= 3);
});

test('validaciones del registro', async () => {
  const base = { site_id: planta().id, kind: 'trabajo', classification: 'con_tiempo_perdido', injured_name: 'Visita', description: 'x', occurred_at: new Date().toISOString() };
  assert.equal((await sup.post('/api/accidents', { ...base, id: randomUUID(), occurred_at: new Date(Date.now() + 86400000).toISOString() })).status, 400);
  assert.equal((await sup.post('/api/accidents', { ...base, id: randomUUID(), injured_name: undefined })).status, 400);
  assert.equal((await sup.post('/api/accidents', { ...base, id: randomUUID(), classification: 'sin_lesion' })).status, 400);
  const inc = await sup.post('/api/accidents', { ...base, id: randomUUID(), kind: 'incidente', injured_name: undefined, classification: undefined });
  assert.equal(inc.status, 201);
  assert.equal(inc.json.immediate_notice, false);
  assert.equal((await gerencia.post('/api/accidents', { ...base, id: randomUUID() })).status, 403);
});

test('horas trabajadas: carga, validación y permisos', async () => {
  const month = new Date().toISOString().slice(0, 7);
  assert.equal((await prev.put('/api/hours', { site_id: planta().id, month, hours: 12345, workers_avg: 70 })).status, 200);
  const { hours } = (await prev.get(`/api/hours?year=${month.slice(0, 4)}`)).json;
  assert.equal(hours.find((h) => h.site_id === planta().id && h.month === month).hours, 12345);
  assert.equal((await prev.put('/api/hours', { site_id: planta().id, month: '2999-01', hours: 1 })).status, 400);
  assert.equal((await prev.put('/api/hours', { site_id: planta().id, month: '2026-13', hours: 1 })).status, 400);
  assert.equal((await prev.put('/api/hours', { site_id: planta().id, month, hours: -1 })).status, 400);
  assert.equal((await sup.put('/api/hours', { site_id: planta().id, month, hours: 1 })).status, 403);
});

test('el mandante ve solo los accidentes de sus obras', async () => {
  const list = (await mandante.get('/api/accidents')).json.accidents;
  const allowed = (await mandante.get('/api/sites')).json.sites.map((s) => s.id);
  assert.ok(list.length > 0);
  assert.ok(list.every((a) => allowed.includes(a.site_id)));
  const other = (await prev.get('/api/accidents')).json.accidents.find((a) => !allowed.includes(a.site_id));
  assert.equal((await mandante.get(`/api/accidents/${other.id}`)).status, 404);
  assert.equal((await mandante.get(`/api/reports/accidente/${other.id}`)).status, 404);
});

test('informes de accidentabilidad e investigación', async () => {
  const html = await prev.get('/api/reports/accidentabilidad');
  assert.equal(html.status, 200);
  assert.match(html.text, /Índice de frecuencia/);
  const xlsx = await prev.get('/api/reports/accidentabilidad?format=xlsx');
  assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
  const one = (await prev.get('/api/accidents')).json.accidents[0];
  const inv = await prev.get(`/api/reports/accidente/${one.id}`);
  assert.equal(inv.status, 200);
  assert.match(inv.text, /Causas básicas/);
});
