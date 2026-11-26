import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { toXlsx } from '../server/lib/xlsx.js';
import { mailer } from '../server/lib/accounts.js';
import { importUsers } from '../server/lib/user-import.js';
import { createCargo } from '../server/lib/cargos.js';

const dataUrl = (buf) => `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${Buffer.from(buf).toString('base64')}`;
const sheet = (rows) => dataUrl(toXlsx([{ name: 'Hoja1', header: ['N°', 'Nombres', 'Apellido', 'Cargo', 'División', 'Área', 'Teléfono', 'Email', 'Contraseña'], rows }]));
const ROWS = [
  [1, 'Felipe Andres', 'Acevedo', 'MAESTRO ELECTRICO', 'X', 'Operaciones', '+56 9 3557 0386', 'Felipe.Acevedo@empresa-real.cl', 'no se usa'],
  [2, 'César David', 'Altamirano', 'maestro eléctrico', 'X', 'Operaciones', '', 'cesar@empresa-real.cl', ''],
  [3, 'Ya', 'Existe', 'Supervisor', 'X', 'Operaciones', '', 'munoz@demo.hseq.cl', ''],
  [4, 'Sin', 'Cargo', 'CARGO QUE NO EXISTE', 'X', 'Operaciones', '', 'sincargo@empresa-real.cl', ''],
  [5, 'Correo', 'Malo', 'Supervisor', 'X', 'Operaciones', '', 'no-es-correo', ''],
  [6, 'Repetido', 'Correo', 'Supervisor', 'X', 'Operaciones', '', 'cesar@empresa-real.cl', ''],
];

let app; let admin; let sup; let orgId;
const sent = [];
const realSend = mailer.send;
const env = {};
before(async () => {
  for (const k of ['HSEQ_MAIL_HOST', 'HSEQ_MAIL_USER', 'HSEQ_MAIL_PASS']) env[k] = process.env[k];
  Object.assign(process.env, { HSEQ_MAIL_HOST: 'mail.prueba.test', HSEQ_MAIL_USER: 'notificaciones@prueba.test', HSEQ_MAIL_PASS: 'x' });
  mailer.send = async (cfg, msg) => { sent.push(msg); };
  importUsers.pauseMs = 0;
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  orgId = app.db.prepare("SELECT org_id FROM users WHERE email = 'admin@demo.hseq.cl'").get().org_id;
  createCargo(app.db, orgId, { name: 'MAESTRO ELECTRICO', perms: ['dashboard.read', 'inspections.read', 'inspections.write'], base_role: 'supervisor' });
});
after(async () => {
  mailer.send = realSend;
  for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await app.close();
});

test('revisar la planilla no crea nada y clasifica cada fila', async () => {
  const n = app.db.prepare('SELECT COUNT(*) n FROM users').get().n;
  const r = await admin.post('/api/users/import/review', { data_url: sheet(ROWS) });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.counts, { nuevo: 2, existe: 1, error: 3 });
  assert.deepEqual(r.json.missing_cargos, ['CARGO QUE NO EXISTE']);
  assert.equal(r.json.list[1].cargo, 'MAESTRO ELECTRICO'); // calza sin importar mayúsculas ni tildes
  assert.equal(r.json.list[0]._cargo, undefined);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users').get().n, n);
  assert.equal((await sup.post('/api/users/import/review', { data_url: sheet(ROWS) })).status, 403);
});

test('crear con contraseña inicial: exige 10 caracteres, obliga a cambiarla y envía la bienvenida a cada uno', async () => {
  const body = { data_url: sheet(ROWS), message: 'Soy Ana, prevencionista.\nBienvenido <b>', signature: 'Ana · Demo' };
  assert.equal((await admin.post('/api/users/import', { ...body, password: 'Corta.26' })).status, 400);
  const r = await admin.post('/api/users/import', { ...body, password: 'ClaveInicial.2026' });
  assert.equal(r.status, 201, r.text);
  assert.deepEqual({ created: r.json.created, skipped: r.json.skipped, errors: r.json.errors, emails: r.json.emails }, { created: 2, skipped: 1, errors: 3, emails: 2 });
  await importUsers.sending;
  assert.deepEqual(sent.map((m) => m.to).sort(), ['cesar@empresa-real.cl', 'felipe.acevedo@empresa-real.cl']);
  const mail = sent.find((m) => m.to.startsWith('felipe'));
  assert.match(mail.subject, /^Felipe, bienvenido a Prevenzo/);
  assert.match(mail.html, /ClaveInicial\.2026/);
  assert.match(mail.html, /Soy Ana, prevencionista\.<br>Bienvenido &lt;b&gt;/);
  assert.match(mail.html, /MAESTRO ELECTRICO/);
  const u = app.db.prepare("SELECT role, must_change_password, phone, cargo_id FROM users WHERE email = 'felipe.acevedo@empresa-real.cl'").get();
  assert.equal(u.must_change_password, 1);
  assert.equal(u.role, 'supervisor');
  assert.ok(u.phone && u.cargo_id);
  const fresh = await app.client('felipe.acevedo@empresa-real.cl', 'ClaveInicial.2026');
  const me = await fresh.get('/api/me');
  assert.equal(me.status, 200);
  // Volver a subir la misma planilla no duplica.
  const again = await admin.post('/api/users/import', { ...body, password: 'ClaveInicial.2026' });
  assert.equal(again.status, 400);
});

test('sin contraseña inicial cada persona recibe su enlace personal', async () => {
  sent.length = 0;
  const r = await admin.post('/api/users/import', { data_url: sheet([[1, 'Nueva', 'Persona', 'Supervisor', '', '', '', 'nueva@empresa-real.cl', '']]), message: 'Hola', signature: 'Ana' });
  assert.equal(r.status, 201, r.text);
  await importUsers.sending;
  assert.equal(sent.length, 1);
  assert.match(sent[0].html, /restablecer\.html#[A-Za-z0-9_-]{20,}/);
  assert.doesNotMatch(sent[0].html, /Contraseña inicial/);
});
