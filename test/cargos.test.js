import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { ALL_PERMISSIONS, PERMISSION_LABELS, can } from '../server/lib/rules.js';

let app; let admin; let prev; let sup; let mandante;
before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
});
after(() => app.close());

const userId = (email) => app.db.prepare('SELECT id FROM users WHERE email = ?').get(email).id;
const BODEGA = ['dashboard.read', 'people.read', 'bodega.read', 'bodega.write', 'epp.deliver'];

test('can() acepta rol o usuario con permisos efectivos; todo permiso tiene nombre y grupo', () => {
  assert.equal(can('supervisor', 'charlas.read'), true);
  assert.equal(can({ role: 'supervisor' }, 'charlas.read'), true);
  assert.equal(can({ role: 'supervisor', perms: ['people.read'] }, 'charlas.read'), false);
  assert.equal(can({ role: 'supervisor', perms: ['people.read'] }, 'people.read'), true);
  for (const p of ALL_PERMISSIONS) assert.ok(PERMISSION_LABELS[p], `falta nombre de ${p}`);
});

test('cargos: crear, asignar, permisos efectivos, validación y eliminación', async () => {
  // Solo el administrador gestiona cargos.
  assert.equal((await prev.get('/api/cargos')).status, 403);
  assert.equal((await sup.post('/api/cargos', { name: 'X', perms: ['dashboard.read'] })).status, 403);

  const list = await admin.get('/api/cargos');
  assert.equal(list.status, 200);
  assert.equal(list.json.permissions.length, ALL_PERMISSIONS.length);
  assert.ok(list.json.templates.some((t) => t.name === 'Bodega'));

  // Validación.
  assert.equal((await admin.post('/api/cargos', { name: 'Malo', perms: ['no.existe'] })).status, 400);
  assert.equal((await admin.post('/api/cargos', { name: 'Vacío', perms: [] })).status, 400);

  const created = await admin.post('/api/cargos', { name: 'Bodega', description: 'Bodeguero', perms: BODEGA });
  assert.equal(created.status, 201);
  const cargo = created.json;
  assert.deepEqual(cargo.perms, BODEGA);
  assert.equal((await admin.post('/api/cargos', { name: 'Bodega', perms: ['dashboard.read'] })).status, 409);

  // Asignar al supervisor: sus permisos pasan a ser exactamente los del cargo.
  const supId = userId('munoz@demo.hseq.cl');
  assert.equal((await admin.put(`/api/users/${supId}/cargo`, { cargo_id: cargo.id })).status, 200);
  const me = await sup.get('/api/me');
  assert.deepEqual([...me.json.permissions].sort(), [...BODEGA].sort());
  assert.equal(me.json.user.cargo, 'Bodega');
  assert.equal(me.json.user.role, 'supervisor');
  assert.equal((await sup.get('/api/charlas')).status, 403);
  assert.equal((await sup.get('/api/workers')).status, 200);

  const users = (await admin.get('/api/users?full=1')).json.users;
  assert.equal(users.find((u) => u.id === supId).cargo_name, 'Bodega');
  assert.equal((await admin.get('/api/cargos')).json.cargos.find((c) => c.id === cargo.id).users_count, 1);

  // Nadie cambia su propio cargo.
  assert.equal((await admin.put(`/api/users/${userId('admin@demo.hseq.cl')}/cargo`, { cargo_id: cargo.id })).status, 400);

  // Mandante: solo cargos dentro de los permisos de mandante.
  const mandId = userId('mandante@demo.hseq.cl');
  assert.equal((await admin.put(`/api/users/${mandId}/cargo`, { cargo_id: cargo.id })).status, 400);
  const consulta = (await admin.post('/api/cargos', { name: 'Cliente básico', perms: ['dashboard.read', 'findings.read'] })).json;
  assert.equal((await admin.put(`/api/users/${mandId}/cargo`, { cargo_id: consulta.id })).status, 200);
  assert.deepEqual((await mandante.get('/api/me')).json.permissions, ['dashboard.read', 'findings.read']);
  assert.equal((await admin.put(`/api/cargos/${consulta.id}`, { perms: ['dashboard.read', 'charlas.read'] })).status, 400);

  // Editar el cargo cambia los permisos al instante.
  const upd = await admin.put(`/api/cargos/${cargo.id}`, { perms: [...BODEGA, 'charlas.read'] });
  assert.equal(upd.status, 200);
  assert.equal((await sup.get('/api/charlas')).status, 200);

  // Eliminar en uso: 409; con force, se desasigna y vuelve a su rol base.
  assert.equal((await admin.call('DELETE', `/api/cargos/${cargo.id}`)).status, 409);
  const del = await admin.call('DELETE', `/api/cargos/${cargo.id}?force=1`);
  assert.equal(del.status, 200);
  assert.equal(app.db.prepare('SELECT cargo_id FROM users WHERE id = ?').get(supId).cargo_id, null);
  const back = await sup.get('/api/me');
  assert.equal(back.json.user.cargo, null);
  assert.ok(back.json.permissions.includes('charlas.write'));
});

test('cargos estándar: se crean una vez, se editan, se eliminan moviendo usuarios y el acceso va en un solo valor', async () => {
  const list = (await admin.get('/api/cargos')).json.cargos;
  const std = Object.fromEntries(list.filter((c) => c.standard).map((c) => [c.base_role, c]));
  assert.deepEqual(Object.keys(std).sort(), ['admin_org', 'gerencia', 'mandante', 'prevencionista', 'supervisor']);
  const users = (await admin.get('/api/users?full=1')).json.users;
  assert.ok(users.every((u) => u.cargo_id), 'todos quedan con cargo');
  // Editar "Gerencia": deja de ser estándar y sus usuarios toman los nuevos permisos.
  const g = await admin.put(`/api/cargos/${std.gerencia.id}`, { name: 'Gerente general', perms: ['dashboard.read', 'reports.read'] });
  assert.equal(g.status, 200); assert.equal(g.json.standard, false); assert.equal(g.json.name, 'Gerente general');
  // Asignar con un solo valor: cargo de la empresa (tipo supervisor) y cargo de cliente.
  const supId = userId('munoz@demo.hseq.cl');
  const bod = (await admin.post('/api/cargos', { name: 'Bodega 2', perms: BODEGA, base_role: 'supervisor' })).json;
  assert.equal((await admin.put(`/api/users/${supId}/access`, { access: `cargo:${bod.id}` })).json.role, 'supervisor');
  assert.equal((await admin.post('/api/cargos', { name: 'Cliente X', perms: ['dashboard.read', 'charlas.write'], base_role: 'mandante' })).status, 400);
  // Eliminar "Supervisor" con usuarios: pide a dónde pasan.
  const before = (await admin.get('/api/cargos')).json.cargos.find((c) => c.id === std.supervisor.id);
  if (before.users_count) assert.equal((await admin.call('DELETE', `/api/cargos/${std.supervisor.id}`)).status, 409);
  const del = await admin.call('DELETE', `/api/cargos/${std.supervisor.id}?move_to=${std.prevencionista.id}`);
  assert.equal(del.status, 200, del.text);
  assert.ok(!(await admin.get('/api/cargos')).json.cargos.some((c) => c.id === std.supervisor.id), 'no se vuelve a crear');
  // Crear usuario con cargo.
  const nu = await admin.post('/api/users', { full_name: 'Bodeguero Uno', email: 'bod1@demo.hseq.cl', access: `cargo:${bod.id}` });
  assert.equal(nu.status, 201, nu.text);
  assert.equal(app.db.prepare('SELECT cargo_id FROM users WHERE id = ?').get(nu.json.id).cargo_id, bod.id);
  // El administrador no puede eliminar su propio cargo.
  assert.equal((await admin.call('DELETE', `/api/cargos/${std.admin_org.id}?move_to=${std.prevencionista.id}`)).status, 400);
});

test('config: editar y eliminar documentos y EPP (con uso, se dan de baja)', async () => {
  const dt = (await admin.post('/api/config/doc-types', { name: 'Curso X', warn_days: 10 })).json.id;
  assert.equal((await admin.patch(`/api/config/doc-types/${dt}`, { name: 'Curso Y', expires: false })).status, 200);
  assert.equal((await admin.call('DELETE', `/api/config/doc-types/${dt}`)).json.deleted, true);
  const usedType = app.db.prepare('SELECT type_id FROM worker_documents LIMIT 1').get()?.type_id;
  if (usedType) {
    assert.equal((await admin.call('DELETE', `/api/config/doc-types/${usedType}`)).json.archived, true);
    assert.ok(!(await admin.get('/api/config')).json.doc_types.some((t) => t.id === usedType));
  }
  const ei = (await admin.post('/api/config/epp-items', { name: 'Elemento Z' })).json.id;
  assert.equal((await admin.patch(`/api/config/epp-items/${ei}`, { name: 'Elemento Z2' })).status, 200);
  assert.equal((await admin.call('DELETE', `/api/config/epp-items/${ei}`)).json.deleted, true);
  assert.equal((await mandante.call('DELETE', `/api/config/epp-items/${ei}`)).status, 403);
});
