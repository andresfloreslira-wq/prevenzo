import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { riskLevel } from '../server/lib/iper.js';

let app;
let prev;
let sup;
let mandante;
let sites;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
});
after(() => app.close());

const planta = () => sites.find((s) => s.name.startsWith('Planta'));
const row = (extra = {}) => ({ site_id: planta().id, process: 'Montaje', activity: 'Izaje de vigas', hazard: 'Carga suspendida', risk: 'Golpeado por', probability: 4, consequence: 2, ...extra });

test('nivel de riesgo P × C (1-2-4)', () => {
  assert.equal(riskLevel(1, 1), 'tolerable');
  assert.equal(riskLevel(1, 2), 'tolerable');
  assert.equal(riskLevel(2, 2), 'moderado');
  assert.equal(riskLevel(1, 4), 'moderado');
  assert.equal(riskLevel(4, 2), 'importante');
  assert.equal(riskLevel(4, 4), 'intolerable');
  assert.equal(riskLevel(3, 2), null);
});

test('crear, editar, resumir y eliminar filas', async () => {
  const before = (await prev.get('/api/iper')).json;
  assert.ok(before.rows.length >= 7);
  const created = await prev.post('/api/iper', row({ controls: [{ type: 'ingenieria', text: 'Zona de exclusión' }], residual_probability: 1, residual_consequence: 2 }));
  assert.equal(created.status, 201);
  assert.equal(created.json.level, 'importante');
  const after = (await prev.get(`/api/iper?site=${planta().id}`)).json;
  const r = after.rows.find((x) => x.id === created.json.id);
  assert.equal(r.value, 8);
  assert.equal(r.residual_level, 'tolerable');
  assert.equal(r.controls[0].type, 'ingenieria');
  assert.equal(after.counts.importante, before.counts.importante + 1);
  assert.equal(after.matrix[2][1], before.matrix[2][1] + 1); // P=4, C=2

  assert.equal((await prev.call('PATCH', `/api/iper/${r.id}`, { probability: 1 })).json.level, 'tolerable');
  for (const bad of [{ probability: 3 }, { residual_probability: 2, residual_consequence: null }, { controls: [{ type: 'magia', text: 'x' }] }]) {
    assert.equal((await prev.call('PATCH', `/api/iper/${r.id}`, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await prev.call('DELETE', `/api/iper/${r.id}`)).status, 200);
  assert.equal((await prev.get('/api/iper')).json.rows.some((x) => x.id === r.id), false);
});

test('acción desde la matriz queda ligada como hallazgo', async () => {
  const { rows } = (await prev.get('/api/iper')).json;
  const target = rows.find((x) => x.level === 'intolerable');
  const res = await prev.post(`/api/iper/${target.id}/action`, { description: 'Instalar guarda fija' });
  assert.equal(res.status, 201);
  const f = (await prev.get(`/api/findings/${res.json.id}`)).json;
  assert.equal(f.severity, 'critico');
  assert.equal(f.origin, 'iper');
  assert.equal((await prev.get('/api/iper')).json.rows.find((x) => x.id === target.id).open_actions, 1);
});

test('copiar matriz entre obras', async () => {
  const to = sites.find((s) => s.name.startsWith('Montaje'));
  const n = (await prev.get(`/api/iper?site=${planta().id}`)).json.rows.length;
  const res = await prev.post('/api/iper/copy', { from_site_id: planta().id, to_site_id: to.id });
  assert.equal(res.json.copied, n);
  assert.equal((await prev.get(`/api/iper?site=${to.id}`)).json.rows.length, n);
});

test('permisos: supervisor y mandante solo leen; mandante solo sus obras', async () => {
  assert.equal((await sup.get('/api/iper')).status, 200);
  assert.equal((await sup.post('/api/iper', row())).status, 403);
  const m = (await mandante.get('/api/iper')).json.rows;
  const allowed = (await mandante.get('/api/sites')).json.sites.map((s) => s.id);
  assert.ok(m.every((r) => allowed.includes(r.site_id)));
});

test('informe IPER en PDF y Excel', async () => {
  const html = await prev.get('/api/reports/iper');
  assert.match(html.text, /Matriz de identificación de peligros/);
  const xlsx = await prev.get('/api/reports/iper?format=xlsx');
  assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
});
