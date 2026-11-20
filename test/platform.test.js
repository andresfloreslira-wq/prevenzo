import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';
import { bootstrapFromEnv, ensureSuperadmin } from '../server/lib/platform.js';

let app;
let root;
let prev;
const PASS = 'Clave-superadmin-123';

before(async () => {
  app = await startServer();
  ensureSuperadmin(app.db, { email: 'aflores@aflsolutions.cl', name: 'Andrés Flores', password: PASS });
  root = await app.client('aflores@aflsolutions.cl', PASS);
  prev = await app.client('prevencion@demo.hseq.cl');
});
after(() => app.close());

test('la cuenta de plataforma existe una sola vez y deja la clave en un archivo', () => {
  assert.equal(ensureSuperadmin(app.db, { email: 'aflores@aflsolutions.cl' }), null);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseq-sa-'));
  const file = bootstrapFromEnv(app.db, dir, { HSEQ_SUPERADMIN_EMAIL: 'otro@aflsolutions.cl' });
  assert.ok(fs.readFileSync(file, 'utf8').includes('otro@aflsolutions.cl'));
  assert.equal(bootstrapFromEnv(app.db, dir, { HSEQ_SUPERADMIN_EMAIL: 'otro@aflsolutions.cl' }), null);
  assert.equal(bootstrapFromEnv(app.db, dir, {}), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('solo la plataforma entra al panel', async () => {
  assert.equal((await prev.get('/api/platform/overview')).status, 403);
  const me = (await root.get('/api/me')).json;
  assert.equal(me.platform, true);
  assert.equal(me.org.is_platform, true);
  const o = (await root.get('/api/platform/overview')).json;
  assert.ok(o.orgs.some((x) => x.name === 'Montajes Demo SpA'));
  assert.ok(!o.orgs.some((x) => x.rut === 'plataforma'));
  assert.ok(o.system.node.startsWith('v'));
});

test('crear empresa con administrador, módulos y límites', async () => {
  const r = await root.post('/api/platform/orgs', {
    name: 'Montajes del Norte SpA', rut: '76.543.210-3', admin_name: 'Carla Rivas', admin_email: 'carla@norte.cl',
    plan: 'pyme', modules: ['mapa'], max_sites: 1, max_users: 2,
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.ok(r.json.temp_password.length >= 12);
  assert.equal((await root.post('/api/platform/orgs', { name: 'X', rut: '76.543.210-3', admin_name: 'Y', admin_email: 'y@x.cl' })).status, 409);
  assert.equal((await root.post('/api/platform/orgs', { name: 'X', rut: '11.111.111-2', admin_name: 'Y', admin_email: 'y@x.cl' })).status, 400);
  assert.equal((await root.post('/api/platform/orgs', { name: 'X', rut: '12.345.678-5', admin_name: 'Y', admin_email: 'carla@norte.cl' })).status, 409);

  const carla = await app.client('carla@norte.cl', r.json.temp_password);
  const me = (await carla.get('/api/me')).json;
  assert.deepEqual(me.modules, ['mapa']);
  assert.equal(me.platform, false);
  // Catálogos por defecto listos.
  assert.ok((await carla.get('/api/templates')).json.templates.length >= 3);
  // Módulo no contratado: bloqueado.
  assert.equal((await carla.get('/api/accidents')).status, 403);
  assert.equal((await carla.get('/api/riskmap')).status, 200);
  // Límite de obras y usuarios.
  assert.equal((await carla.post('/api/sites', { name: 'Obra 1' })).status, 201);
  assert.equal((await carla.post('/api/sites', { name: 'Obra 2' })).status, 409);
  assert.equal((await carla.post('/api/users', { email: 'sup@norte.cl', full_name: 'Sup', role: 'supervisor' })).status, 201);
  assert.equal((await carla.post('/api/users', { email: 'sup2@norte.cl', full_name: 'Sup2', role: 'supervisor' })).status, 409);
  // No ve datos de otras empresas.
  assert.equal((await carla.get('/api/findings')).json.findings.length, 0);
});

test('suspender una empresa corta el acceso y reactivarla lo devuelve', async () => {
  const orgs = (await root.get('/api/platform/overview')).json.orgs;
  const norte = orgs.find((o) => o.name === 'Montajes del Norte SpA');
  const { users } = (await root.get(`/api/platform/orgs/${norte.id}/users`)).json;
  const admin = users.find((u) => u.email === 'carla@norte.cl');
  const reset = await root.call('PATCH', `/api/platform/users/${admin.id}`, { reset_password: true });
  const pass = reset.json.temp_password;
  const carla = await app.client('carla@norte.cl', pass);
  assert.equal((await carla.get('/api/me')).status, 200);
  await root.call('PATCH', `/api/platform/orgs/${norte.id}`, { active: false });
  assert.equal((await carla.get('/api/me')).status, 401);
  assert.equal((await (await app.client()).post('/api/auth/login', { email: 'carla@norte.cl', password: pass })).status, 401);
  await root.call('PATCH', `/api/platform/orgs/${norte.id}`, { active: true, modules: ['mapa', 'accidentes'] });
  const again = await app.client('carla@norte.cl', pass);
  assert.equal((await again.get('/api/accidents')).status, 200);
  assert.equal((await root.call('PATCH', `/api/platform/orgs/${norte.id}`, { modules: ['inexistente'] })).status, 400);
});

test('respaldo descargable de la base', async () => {
  const res = await root.get('/api/platform/backup');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /respaldo-hseq-.*\.db/);
  assert.ok(res.text.startsWith('SQLite format 3'));
  assert.equal((await prev.get('/api/platform/backup')).status, 403);
});
