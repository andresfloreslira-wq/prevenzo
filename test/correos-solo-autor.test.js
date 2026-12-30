// Correos de respaldo de AST, permisos y cambios de sector: van únicamente a quien hizo el registro.
// Prevención y supervisión se enteran por la campana de la app (sin correo ni WhatsApp).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fieldReady, startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { PERMIT_TYPES } from '../server/lib/permits.js';
import { mailer } from '../server/lib/accounts.js';
import { MODULE_KEYS } from '../server/lib/modules.js';

let app;
let prev;
let sup;
let admin;
let workers;
let site;
let orgId;
const sent = [];
const ENV = { HSEQ_MAIL_HOST: 'mail.prevenzo.test', HSEQ_MAIL_PORT: '465', HSEQ_MAIL_USER: 'notificaciones@prevenzo.cl', HSEQ_MAIL_PASS: 'x', HSEQ_APP_URL: 'https://app.prevenzo.test' };
const realSend = mailer.send;
const AUTHOR = 'jmunoz@constructora-real.cl';

// Todo lo que sale hacia afuera durante `fn`: correos por el correo de la plataforma y envíos encolados
// (correo o WhatsApp) en la cola de avisos de la empresa.
async function outbound(fn) {
  await Promise.all(mailer.pending.splice(0));
  sent.length = 0;
  const last = app.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM notifications').get().id;
  const out = await fn();
  await Promise.all(mailer.pending.splice(0));
  const queued = app.db.prepare(`SELECT n.channel AS via, n.topic, n.title AS subject, u.email AS "to" FROM notifications n JOIN users u ON u.id = n.user_id
    WHERE n.id > ? AND n.channel <> 'app' ORDER BY n.id`).all(last).map((r) => ({ ...r }));
  return { out, sends: [...sent.map((m) => ({ via: 'plataforma', to: m.to, subject: m.subject })), ...queued] };
}
const onlyAuthor = (sends, min, label) => {
  assert.ok(sends.every((x) => x.to === AUTHOR), `${label}: salió algo a otra persona: ${JSON.stringify(sends)}`);
  assert.ok(sends.length >= min, `${label}: faltó el correo a quien registró: ${JSON.stringify(sends)}`);
  assert.ok(!sends.some((x) => x.via === 'whatsapp' && /_copy$/.test(x.topic ?? '')), `${label}: el respaldo es solo correo`);
};
const W = (name) => workers.find((w) => w.full_name === name);
const yes = (type) => Object.fromEntries(PERMIT_TYPES[type].checklist.map((c) => [c.id, 'si']));
const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();
const permit = () => ({
  id: randomUUID(), site_id: site, type: 'caliente', description: 'Soldadura de soportes de cañería', starts_at: inH(0), ends_at: inH(6),
  checklist: yes('caliente'), workers: [{ worker_id: W('Camilo Ibáñez').id, signature: demoSignature(30) }],
});
const astBody = (routine) => ({
  id: randomUUID(), site_id: site, kind: 'ast', topic: 'Soldadura de soportes', attendees: [{ worker_id: W('Camilo Ibáñez').id, signature: demoSignature(50) }],
  ast: { routine, description: 'Soldadura de soportes de cañería en el patio de equipos con equipo MIG', steps: [{ text: 'Soldar', rows: [{ hazard: 'Chispas', risk: 'Incendio', control: 'Extintor y vigía', responsible: 'Supervisor' }] }] },
});
const bell = (refId, topic) => app.db.prepare(`SELECT u.role, u.email FROM notifications n JOIN users u ON u.id = n.user_id
  WHERE n.ref_id = ? AND n.topic = ? AND n.channel = 'app'`).all(refId, topic);

// El recorrido completo: AST por autorizar, rechazo, cambio de sector, permiso, aprobación y cambio de sector.
// `approveMail`: si la decisión del permiso sale por correo (sin el módulo de avisos solo salen los avisos críticos).
async function flow(label, { approveMail = true } = {}) {
  const a = await outbound(() => sup.post('/api/charlas', astBody(false)));
  assert.equal(a.out.status, 201, a.out.text);
  assert.equal(a.out.json.status, 'pendiente_autorizacion');
  onlyAuthor(a.sends, 1, `${label} · AST por autorizar`);
  assert.equal(a.sends.length, 1);
  assert.match(a.sends[0].subject, /^Respaldo de tu registro: AST por autorizar/);
  const reviewers = bell(a.out.json.id, 'ast_authorization');
  assert.ok(reviewers.some((p) => p.role === 'prevencionista'), 'prevención se entera por la campana');
  assert.ok(reviewers.some((p) => p.role === 'supervisor'), 'la supervisión de la obra se entera por la campana');
  assert.ok(!reviewers.some((p) => p.email === AUTHOR), 'a quien registró no se le pide autorizar');
  assert.ok(a.out.json.notified >= 2);
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE ref_id = ? AND topic = 'ast_copy' AND channel = 'app'").get(a.out.json.id).n, 0, 'el respaldo no ensucia la campana');

  const rej = await outbound(() => prev.post(`/api/ast/${a.out.json.id}/reject`, { note: 'Falta el vigía de fuego' }));
  assert.equal(rej.out.status, 200, rej.out.text);
  onlyAuthor(rej.sends, 1, `${label} · AST rechazada`);

  const r = await sup.post('/api/charlas', astBody(true));
  assert.equal(r.status, 201, r.text);
  const mv = await outbound(() => sup.post(`/api/ast/${r.json.id}/location`, { sector: 'Patio de equipos, losa 2' }));
  assert.equal(mv.out.status, 201, mv.out.text);
  onlyAuthor(mv.sends, 1, `${label} · cambio de sector de la AST`);
  assert.match(mv.sends[0].subject, /^Respaldo de tu registro: cambio de sector/);
  const moved = bell(r.json.id, 'ast_location');
  assert.ok(moved.some((p) => p.role === 'prevencionista') && !moved.some((p) => p.email === AUTHOR));

  const req = await outbound(() => sup.post('/api/permits', permit()));
  assert.equal(req.out.status, 201, req.out.text);
  onlyAuthor(req.sends, 1, `${label} · permiso solicitado`);
  assert.match(req.sends[0].subject, /^Respaldo de tu registro: permiso .* solicitado/);
  const id = req.out.json.id;
  assert.ok(bell(id, 'permit_request').some((p) => p.role === 'prevencionista'), 'quien revisa el permiso se entera por la campana');
  assert.ok(req.out.json.notified >= 1);

  // Lo aprueba el administrador: prevención lo sigue viendo en la campana, pero sin correo.
  const ok = await outbound(() => admin.post(`/api/permits/${id}/approve`, {}));
  assert.equal(ok.out.status, 200, ok.out.text);
  onlyAuthor(ok.sends, approveMail ? 1 : 0, `${label} · permiso aprobado`);
  const seen = bell(id, 'permit_aprobado');
  assert.ok(seen.some((p) => p.email === AUTHOR) && seen.some((p) => p.role === 'prevencionista'));

  const pm = await outbound(() => sup.post(`/api/permits/${id}/location`, { sector: 'Losa 3, eje B' }));
  assert.equal(pm.out.status, 201, pm.out.text);
  onlyAuthor(pm.sends, 1, `${label} · cambio de sector del permiso`);
  assert.ok(bell(id, 'permit_location').some((p) => p.role === 'prevencionista'));
}

before(async () => {
  Object.assign(process.env, ENV);
  mailer.send = async (cfg, msg) => { sent.push(msg); };
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  admin = await app.client('admin@demo.hseq.cl');
  workers = (await prev.get('/api/workers')).json.workers;
  site = W('Camilo Ibáñez').site_id;
  orgId = app.db.prepare('SELECT id FROM organizations WHERE is_platform = 0 LIMIT 1').get().id;
  // Los usuarios de demostración tienen correos que no se envían (@demo.hseq.cl): se les pone un correo real
  // y se activa correo y WhatsApp a todos, para comprobar que aun así solo le llega a quien registró.
  let i = 0;
  for (const u of app.db.prepare('SELECT id, email FROM users WHERE org_id = ?').all(orgId)) {
    i += 1;
    app.db.prepare('UPDATE users SET email = ?, notify_email = 1, notify_whatsapp = 1, phone = ? WHERE id = ?')
      .run(u.email === 'munoz@demo.hseq.cl' ? AUTHOR : `persona${i}@constructora-real.cl`, `5691111${String(1000 + i)}`, u.id);
  }
  await fieldReady(sup, site, workers.filter((w) => w.active !== false).map((w) => w.id), { ast: true });
});
after(async () => {
  mailer.send = realSend;
  for (const k of Object.keys(ENV)) delete process.env[k];
  await app.close();
});

test('con el correo de la plataforma: AST, permisos y cambios de sector mandan correo solo a quien hizo el registro', async () => {
  await flow('correo de la plataforma');
});

test('empresa con correo y WhatsApp propios: tampoco le llega a nadie más', async () => {
  assert.equal((await prev.put('/api/config/notifications', {
    email_enabled: true, smtp_host: 'mail.demo.cl', smtp_port: '465', smtp_security: 'tls', smtp_user: 'avisos@demo.cl', smtp_pass: 'secreto-1', smtp_from: 'avisos@demo.cl',
    wa_enabled: true, wa_phone_id: '1234567890', wa_template: 'aviso_prevencion', wa_lang: 'es', wa_token: 'token-secreto', days_before: 3, app_url: 'https://app.demo.cl',
  })).status, 200);
  await flow('correo y WhatsApp propios');
});

test('empresa sin el módulo de avisos: el respaldo igual llega, y solo a quien hizo el registro', async () => {
  app.db.prepare('UPDATE organizations SET modules = ? WHERE id = ?').run(JSON.stringify(MODULE_KEYS.filter((m) => m !== 'avisos')), orgId);
  await flow('sin módulo de avisos', { approveMail: false });
});
