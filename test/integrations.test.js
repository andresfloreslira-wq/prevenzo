import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';

let app;
let admin;
let sup;
let sites;
let token;

const ext = (method, url, body, key = token) => fetch(app.base + url, {
  method,
  headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  sites = (await admin.get('/api/sites')).json.sites;
});
after(() => app.close());

test('conectar MantenPro: solo configuración, la llave se muestra una vez y se guarda como hash', async () => {
  assert.equal((await sup.post('/api/integrations/mantenpro/connect', { site_id: sites[0].id })).status, 403);
  const before = await admin.get('/api/integrations/mantenpro');
  assert.equal(before.json.connected, false);
  const r = await admin.post('/api/integrations/mantenpro/connect', { site_id: sites[0].id });
  assert.equal(r.status, 200);
  token = r.json.token;
  assert.match(token, /^pzk_[A-Za-z0-9_-]{40,}$/);
  assert.equal(r.json.connected, true);
  assert.equal(r.json.site.id, sites[0].id);
  const stored = app.db.prepare("SELECT value FROM integrations WHERE key = 'mantenpro_token_hash'").get().value;
  assert.notEqual(stored, token);
  const svc = app.db.prepare("SELECT active, role FROM users WHERE full_name = 'MantenPro (app de terreno)'").get();
  assert.deepEqual({ ...svc }, { active: 0, role: 'supervisor' });
});

test('API externa: sin llave o con llave falsa no responde', async () => {
  assert.equal((await ext('GET', '/api/ext/v1/ping', undefined, null)).status, 401);
  assert.equal((await ext('GET', '/api/ext/v1/ping', undefined, 'pzk_' + 'x'.repeat(43))).status, 401);
  const ok = await ext('GET', '/api/ext/v1/ping');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.site.id, sites[0].id);
});

test('trabajadores: semáforo de documentos y estado del día', async () => {
  const r = await ext('GET', '/api/ext/v1/workers');
  assert.equal(r.status, 200);
  assert.ok(r.json.workers.length > 3);
  const w = r.json.workers[0];
  assert.ok(['verde', 'amarillo', 'rojo'].includes(w.worst));
  assert.match(w.rut, /^\d{7,8}-[\dK]$/);
  assert.ok(Array.isArray(w.docs));
  assert.equal(w.ast_today, null);
});

test('AST desde MantenPro: asistentes por RUT, idempotente, queda vigente y aparece en el día', async () => {
  const ws = (await ext('GET', '/api/ext/v1/workers')).json.workers.slice(0, 2);
  const id = randomUUID();
  const body = {
    id, topic: 'AST turno · Cuadrilla Oriente 2', performed_at: new Date().toISOString(), lat: -33.41, lon: -70.6, accuracy: 12,
    attendees: ws.map((w, i) => ({ rut: w.rut_fmt, signature: demoSignature(30 + i), signed_at: new Date().toISOString() })),
    ast: { routine: true, description: 'Mantención correctiva de luminarias en vía pública con camión hidroelevador', activities: [],
      steps: [{ text: 'Señalizar y segregar el área', rows: [{ hazard: 'Tránsito vehicular', risk: 'Atropello', control: 'Conos y señalero', responsible: 'Jefe de cuadrilla' }] }], epp: ['Casco'] },
  };
  const r = await ext('POST', '/api/ext/v1/ast', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.status, 'vigente');
  assert.equal(r.json.attendees, 2);
  assert.equal((await ext('POST', '/api/ext/v1/ast', body)).json.duplicate, true);
  const day = (await ext('GET', '/api/ext/v1/workers')).json.workers.find((w) => w.rut === ws[0].rut);
  assert.equal(day.ast_today.ok, true);
  const c = app.db.prepare('SELECT c.kind, u.full_name FROM charlas c JOIN users u ON u.id = c.conducted_by WHERE c.id = ?').get(id);
  assert.equal(c.kind, 'ast');
  assert.equal(c.full_name, 'MantenPro (app de terreno)');
});

test('AST con un RUT que no está en Prevenzo: explica quién falta', async () => {
  const r = await ext('POST', '/api/ext/v1/ast', {
    id: randomUUID(), topic: 'AST', attendees: [{ rut: '11.111.111-1', name: 'Juan Nadie', signature: demoSignature(3) }],
    ast: { routine: true, description: 'x'.repeat(40), steps: [] },
  });
  assert.equal(r.status, 422);
  assert.match(r.json.error, /Juan Nadie/);
});

test('hallazgo y horas hombre desde MantenPro', async () => {
  const f = await ext('POST', '/api/ext/v1/findings', { id: randomUUID(), description: 'Cable expuesto en base de poste', severity: 'grave', reported_by: 'Juan Muñoz', lat: -33.41, lon: -70.6, photos: [demoSignature(5)] });
  assert.equal(f.status, 201, JSON.stringify(f.json));
  const row = app.db.prepare('SELECT description FROM findings WHERE id = ?').get(f.json.id);
  assert.match(row.description, /reportado por Juan Muñoz en MantenPro/);
  const month = new Date().toISOString().slice(0, 7);
  const h = await ext('PUT', '/api/ext/v1/hours', { month, hours: 4520, workers_avg: 25 });
  assert.equal(h.status, 200, JSON.stringify(h.json));
  assert.equal(app.db.prepare('SELECT hours FROM worked_hours WHERE site_id = ? AND month = ?').get(sites[0].id, month).hours, 4520);
});

test('cuenta en solo lectura: la API externa consulta pero no registra', async () => {
  const org = "(SELECT org_id FROM users WHERE email = 'admin@demo.hseq.cl')";
  const prevStatus = app.db.prepare(`SELECT billing_status FROM organizations WHERE id = ${org}`).get().billing_status;
  app.db.prepare(`UPDATE organizations SET billing_status = 'solo_lectura' WHERE id = ${org}`).run();
  try {
    assert.equal((await ext('GET', '/api/ext/v1/workers')).status, 200);
    assert.equal((await ext('POST', '/api/ext/v1/findings', { id: randomUUID(), description: 'x', severity: 'leve' })).status, 402);
  } finally {
    app.db.prepare(`UPDATE organizations SET billing_status = ? WHERE id = ${org}`).run(prevStatus);
  }
});

test('reemplazar la llave invalida la anterior; desconectar la corta', async () => {
  const old = token;
  token = (await admin.post('/api/integrations/mantenpro/connect', { site_id: sites[0].id })).json.token;
  assert.equal((await ext('GET', '/api/ext/v1/ping', undefined, old)).status, 401);
  assert.equal((await ext('GET', '/api/ext/v1/ping')).status, 200);
  assert.equal((await admin.call('DELETE', '/api/integrations/mantenpro')).json.connected, false);
  assert.equal((await ext('GET', '/api/ext/v1/ping')).status, 401);
});

test('plantilla de AST para terreno: pasos de alumbrado con peligros y EPP', async () => {
  token = (await admin.post('/api/integrations/mantenpro/connect', { site_id: sites[0].id })).json.token;
  const r = await ext('GET', '/api/ext/v1/ast/template?acts=alumbrado,postes,nada');
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.presets), ['alumbrado', 'postes']);
  const a = r.json.presets.alumbrado;
  assert.ok(a.steps.length >= 4);
  assert.ok(a.steps.every((s) => s.rows.every((x) => x.hazard && x.risk && x.control && x.responsible === 'Jefe de cuadrilla')));
  assert.ok(a.epp.includes('Guantes dieléctricos'));
});
