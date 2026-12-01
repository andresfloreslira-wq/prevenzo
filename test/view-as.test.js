import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let app; let admin; let prev;
before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  prev = await app.client('prevencion@demo.hseq.cl');
});
after(() => app.close());

test('ver perfil como: el administrador previsualiza un cargo en solo consulta y vuelve', async () => {
  const me = (await admin.get('/api/me')).json;
  assert.equal(me.can_view_as, true);
  assert.equal(me.view_as, null);
  assert.ok(me.permissions.includes('users.admin'));

  // Solo el administrador puede usarlo.
  assert.equal((await prev.get('/api/me')).json.can_view_as, false);
  assert.equal((await prev.get('/api/me/view-as')).status, 403);

  const opts = (await admin.get('/api/me/view-as')).json;
  const sup = opts.cargos.find((c) => c.base_role === 'supervisor');
  assert.ok(sup);
  assert.equal((await admin.post('/api/me/view-as', { cargo_id: 'no-existe' })).status, 404);
  assert.equal((await admin.post('/api/me/view-as', { cargo_id: sup.id })).status, 200);

  const viewing = (await admin.get('/api/me')).json;
  assert.equal(viewing.view_as.cargo_id, sup.id);
  assert.equal(viewing.user.role, 'supervisor');
  assert.ok(!viewing.permissions.includes('users.admin'));
  assert.equal(viewing.can_view_as, true); // puede cambiar de perfil o volver

  // Pantallas de administración bloqueadas y la sesión no registra nada.
  assert.equal((await admin.get('/api/cargos')).status, 403);
  const write = await admin.post('/api/cargos', { name: 'X', perms: ['dashboard.read'] });
  assert.equal(write.status, 403);
  assert.match(write.json.error, /solo de consulta/);

  // Otras sesiones del mismo administrador no se ven afectadas.
  const other = await app.client('admin@demo.hseq.cl');
  assert.equal((await other.get('/api/me')).json.view_as, null);

  // Volver al perfil propio.
  assert.equal((await admin.call('DELETE', '/api/me/view-as')).status, 200);
  const back = (await admin.get('/api/me')).json;
  assert.equal(back.view_as, null);
  assert.ok(back.permissions.includes('users.admin'));
  assert.equal((await admin.get('/api/cargos')).status, 200);
});
