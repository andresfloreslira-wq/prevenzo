import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { mailer, platformMail } from '../server/lib/accounts.js';

let app;
let admin;
const sent = [];
const ENV = { HSEQ_MAIL_HOST: 'mail.prevenzo.test', HSEQ_MAIL_PORT: '465', HSEQ_MAIL_USER: 'notificaciones@prevenzo.cl', HSEQ_MAIL_PASS: 'x', HSEQ_APP_URL: 'https://app.prevenzo.test' };
const realSend = mailer.send;
const flush = () => Promise.all(mailer.pending.splice(0));
const tokenOf = (mail) => /restablecer\.html#([A-Za-z0-9_-]+)/.exec(mail.text)[1];

before(async () => {
  Object.assign(process.env, ENV);
  mailer.send = async (cfg, msg) => { sent.push({ cfg, ...msg }); };
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
});
after(async () => {
  mailer.send = realSend;
  for (const k of Object.keys(ENV)) delete process.env[k];
  await app.close();
});

test('configuración del correo de la plataforma', () => {
  const cfg = platformMail();
  assert.equal(cfg.from, 'notificaciones@prevenzo.cl');
  assert.equal(cfg.security, 'tls');
  assert.equal(platformMail({}), null);
});

test('usuario nuevo: bienvenida, clave temporal obligatoria de cambiar y enlace para crear la contraseña', async () => {
  const res = await admin.post('/api/users', { full_name: 'Paula Rojas', email: 'paula@demo.hseq.cl', role: 'supervisor' });
  assert.equal(res.status, 201);
  assert.equal(res.json.welcome_email, true);
  await flush();
  const mail = sent.find((m) => m.to === 'paula@demo.hseq.cl');
  assert.ok(mail, 'llegó la bienvenida');
  assert.match(mail.subject, /Bienvenido a Prevenzo, Paula/);
  assert.equal(mail.cfg.from, 'notificaciones@prevenzo.cl');
  assert.match(mail.text, /manuales\/usuario\.html/);
  assert.ok(!mail.text.includes(res.json.temp_password), 'la clave temporal no viaja por correo');
  const log = app.db.prepare("SELECT status FROM mail_log WHERE recipient = 'paula@demo.hseq.cl'").get();
  assert.equal(log.status, 'enviado');

  // Con la clave temporal entra, pero se le pide cambiarla.
  const paula = await app.client('paula@demo.hseq.cl', res.json.temp_password);
  assert.equal((await paula.get('/api/me')).json.user.must_change, true);
  assert.equal((await paula.post('/api/auth/password', { current: res.json.temp_password, next: res.json.temp_password })).status, 400);
  assert.equal((await paula.post('/api/auth/password', { current: res.json.temp_password, next: 'Mi-clave-segura-2026' })).status, 200);
  assert.equal((await paula.get('/api/me')).json.user.must_change, false);
});

test('el enlace de bienvenida crea la contraseña una sola vez', async () => {
  const res = await admin.post('/api/users', { full_name: 'Tomás Vera', email: 'tomas@demo.hseq.cl', role: 'prevencionista' });
  await flush();
  const token = tokenOf(sent.find((m) => m.to === 'tomas@demo.hseq.cl'));
  const anon = await app.client();
  const info = await anon.post('/api/auth/reset/check', { token });
  assert.equal(info.status, 200);
  assert.equal(info.json.purpose, 'welcome');
  assert.equal(info.json.email, 'tomas@demo.hseq.cl');
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'corta' })).status, 400);
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'Tomas-clave-nueva-1' })).status, 200);
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'Otra-clave-nueva-22' })).status, 410);
  const tomas = await app.client('tomas@demo.hseq.cl', 'Tomas-clave-nueva-1');
  const me = await tomas.get('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.json.user.must_change, false);
  const old = await app.client('tomas@demo.hseq.cl', res.json.temp_password);
  assert.equal((await old.get('/api/me')).status, 401, 'la clave temporal ya no sirve');
});

test('olvidé mi contraseña: misma respuesta exista o no la cuenta, enlace de 1 hora', async () => {
  const anon = await app.client();
  const before = sent.length;
  const r1 = await anon.post('/api/auth/forgot', { email: 'nadie@nada.cl' });
  const r2 = await anon.post('/api/auth/forgot', { email: 'munoz@demo.hseq.cl' });
  assert.equal(r1.status, 200);
  assert.equal(r1.json.message, r2.json.message);
  await flush();
  const mails = sent.slice(before);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to, 'munoz@demo.hseq.cl');
  assert.match(mails[0].subject, /Restablece tu contraseña/);
  const token = tokenOf(mails[0]);
  assert.equal((await anon.post('/api/auth/reset/check', { token })).json.purpose, 'reset');
  // Vence a la hora.
  app.db.prepare("UPDATE password_links SET expires_at = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await anon.post('/api/auth/reset', { token, password: 'Munoz-clave-nueva-9' })).status, 410);
  assert.equal((await anon.post('/api/auth/reset/check', { token: 'x' })).status, 410);
});

test('restablecer por el administrador obliga a cambiarla', async () => {
  const users = (await admin.get('/api/users')).json.users;
  const munoz = users.find((u) => u.full_name === 'J. Muñoz');
  const r = await admin.patch(`/api/users/${munoz.id}`, { reset_password: true });
  const m = await app.client('munoz@demo.hseq.cl', r.json.temp_password);
  assert.equal((await m.get('/api/me')).json.user.must_change, true);
});

test('los avisos de una empresa sin correo propio salen por el correo de la plataforma', async () => {
  const { mailFor } = await import('../server/lib/notify.js');
  assert.equal(mailFor({}).from, 'notificaciones@prevenzo.cl');
  assert.equal(mailFor({ email_enabled: '0' }), null);
  assert.equal(mailFor({ email_enabled: '1', smtp_host: 'smtp.empresa.cl', smtp_port: '465', smtp_from: 'avisos@empresa.cl' }).from, 'avisos@empresa.cl');
});
