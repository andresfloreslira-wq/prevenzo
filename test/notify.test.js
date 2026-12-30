import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { buildMessage, sendMail } from '../server/lib/smtp.js';
import { normalizePhone, sendWhatsApp } from '../server/lib/whatsapp.js';
import { dispatch, generateForOrg } from '../server/lib/notify.js';
import { senders } from '../server/routes/notifications.js';

let app;
let prev;
let sup;
let admin;
const sentMail = [];
const sentWa = [];
const realSenders = { ...senders };
const SUP_MAIL = 'jmunoz@constructora-real.cl';
const PREV_MAIL = 'prevencion@constructora-real.cl';

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  admin = await app.client('admin@demo.hseq.cl');
  // Los correos de demostración (@demo.hseq.cl) no se envían: para probar el envío se les pone un correo real.
  for (const [demo, real] of [['munoz@demo.hseq.cl', SUP_MAIL], ['prevencion@demo.hseq.cl', PREV_MAIL]]) app.db.prepare('UPDATE users SET email = ? WHERE email = ?').run(real, demo);
  senders.email = async (cfg, msg) => { sentMail.push({ cfg, msg }); return { ok: true }; };
  senders.whatsapp = async (cfg, msg) => { sentWa.push({ cfg, msg }); return { ok: true }; };
});
after(() => { Object.assign(senders, realSenders); return app.close(); });

const orgId = () => app.db.prepare('SELECT id FROM organizations').get().id;

// Servidor SMTP de juguete: registra la conversación.
function fakeSmtp({ requireAuth = true } = {}) {
  const log = [];
  const server = net.createServer((sock) => {
    let data = false;
    let body = '';
    sock.write('220 prueba ESMTP\r\n');
    sock.on('data', (chunk) => {
      for (const line of chunk.toString().split('\r\n').filter((l, i, a) => i < a.length - 1 || l)) {
        if (data) {
          if (line === '.') { data = false; log.push({ body }); sock.write('250 OK encolado\r\n'); } else body += `${line}\n`;
          continue;
        }
        log.push(line);
        if (/^EHLO/.test(line)) sock.write(`250-prueba\r\n${requireAuth ? '250-AUTH PLAIN LOGIN\r\n' : ''}250 OK\r\n`);
        else if (/^AUTH PLAIN/.test(line)) sock.write(Buffer.from(line.slice(11), 'base64').toString() === '\u0000avisos@demo.cl\u0000clave' ? '235 OK\r\n' : '535 mal\r\n');
        else if (/^MAIL FROM/.test(line)) sock.write(requireAuth && !log.some((l) => /^AUTH/.test(l)) ? '530 auth\r\n' : '250 OK\r\n');
        else if (/^RCPT TO/.test(line)) sock.write('250 OK\r\n');
        else if (line === 'DATA') { data = true; sock.write('354 sigue\r\n'); }
        else if (line === 'QUIT') { sock.write('221 chao\r\n'); sock.end(); }
      }
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, log, port: server.address().port })));
}

test('SMTP: conversa con el servidor, se autentica y envía', async () => {
  const smtp = await fakeSmtp();
  try {
    await sendMail({ host: '127.0.0.1', port: smtp.port, security: 'none', user: 'avisos@demo.cl', pass: 'clave', from: 'avisos@demo.cl', fromName: 'Prevención' },
      { to: 'jefe@demo.cl', subject: 'Acción vencida: H-0001', text: 'Línea 1\n.línea con punto' });
    assert.ok(smtp.log.includes('MAIL FROM:<avisos@demo.cl>'));
    assert.ok(smtp.log.includes('RCPT TO:<jefe@demo.cl>'));
    const msg = smtp.log.find((l) => l.body).body;
    assert.match(msg, /Subject: =\?UTF-8\?B\?/);
    // Clave errónea: error claro y sin exponer la clave.
    await assert.rejects(
      sendMail({ host: '127.0.0.1', port: smtp.port, security: 'none', user: 'avisos@demo.cl', pass: 'otra', from: 'avisos@demo.cl' }, { to: 'jefe@demo.cl', subject: 'x', text: 'y' }),
      (err) => /AUTH/.test(err.message) && !/otra/.test(err.message),
    );
  } finally { smtp.server.close(); }
});

test('SMTP: valida direcciones y evita inyección de cabeceras', async () => {
  await assert.rejects(sendMail({ host: 'x', port: 1, from: 'no-es-correo' }, { to: 'a@b.cl', subject: 's', text: 't' }), /remitente/);
  await assert.rejects(sendMail({ host: 'x', port: 1, from: 'a@b.cl' }, { to: 'a@b.cl\r\nBcc: c@d.cl', subject: 's', text: 't' }), /destinatario/);
  const m = buildMessage({ from: 'a@b.cl', to: 'c@d.cl', subject: 'hola\r\nBcc: x@y.cl', text: 't' });
  assert.ok(!/\r\nBcc:/.test(m));
});

test('WhatsApp: normaliza teléfonos chilenos y arma la plantilla', async () => {
  assert.equal(normalizePhone('+56 9 1234 5678'), '56912345678');
  assert.equal(normalizePhone('9 8765 4321'), '56987654321');
  assert.equal(normalizePhone('123'), null);
  let call;
  const fetchImpl = async (url, opts) => { call = { url, opts }; return { ok: true, json: async () => ({}) }; };
  await sendWhatsApp({ token: 'T', phone_id: '123', template: 'aviso_prevencion', lang: 'es' }, { to: '912345678', title: 'Título', body: 'Detalle' }, { fetchImpl });
  assert.match(call.url, /\/123\/messages$/);
  assert.equal(call.opts.headers.Authorization, 'Bearer T');
  const payload = JSON.parse(call.opts.body);
  assert.equal(payload.to, '56912345678');
  assert.equal(payload.template.name, 'aviso_prevencion');
  assert.deepEqual(payload.template.components[0].parameters.map((p) => p.text), ['Título', 'Detalle']);
  const failing = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'token inválido' } }) });
  await assert.rejects(sendWhatsApp({ token: 'T', phone_id: '1', template: 't' }, { to: '912345678', title: 'a', body: 'b' }, { fetchImpl: failing }), /token inválido/);
});

test('genera avisos sin duplicar y los muestra en la campana', async () => {
  const first = generateForOrg(app.db, orgId());
  assert.ok(first > 0);
  assert.equal(generateForOrg(app.db, orgId()), 0); // nada nuevo la segunda vez
  const mine = (await sup.get('/api/notifications')).json;
  assert.ok(mine.unread > 0);
  assert.ok(mine.items.some((n) => n.topic === 'finding_overdue' || n.topic === 'finding_due'));
  const p = (await prev.get('/api/notifications')).json;
  assert.ok(p.items.some((n) => n.topic === 'doc_expired'));
  assert.ok(p.items.some((n) => n.topic === 'finding_verify'));
  assert.ok(p.items.every((n) => n.link === null || n.link.startsWith('#/')));
  // Marcar como leído solo afecta lo propio.
  const id = mine.items[0].id;
  await prev.post('/api/notifications/read', { ids: [id] });
  assert.equal((await sup.get('/api/notifications')).json.unread, mine.unread);
  await sup.post('/api/notifications/read', { ids: [id] });
  assert.equal((await sup.get('/api/notifications')).json.unread, mine.unread - 1);
  await sup.post('/api/notifications/read', { all: true });
  assert.equal((await sup.get('/api/notifications')).json.unread, 0);
});

test('configuración: secretos nunca vuelven al navegador y solo la edita prevención', async () => {
  assert.equal((await sup.get('/api/config/notifications')).status, 403);
  assert.equal((await prev.put('/api/config/notifications', {
    email_enabled: true, smtp_host: 'mail.demo.cl', smtp_port: '465', smtp_security: 'tls', smtp_user: 'avisos@demo.cl', smtp_pass: 'secreto-1', smtp_from: 'avisos@demo.cl',
    wa_enabled: true, wa_phone_id: '1234567890', wa_template: 'aviso_prevencion', wa_lang: 'es', wa_token: 'token-secreto', days_before: 3, app_url: 'https://app.demo.cl',
  })).status, 200);
  const c = await prev.get('/api/config/notifications');
  assert.equal(c.json.has_smtp_pass, true);
  assert.equal(c.json.has_wa_token, true);
  assert.ok(!c.text.includes('secreto-1') && !c.text.includes('token-secreto'));
  assert.equal(c.json.email_ready, true);
  assert.equal(c.json.days_before, 3);
  // Guardar sin contraseña mantiene la anterior.
  await prev.put('/api/config/notifications', { smtp_host: 'mail2.demo.cl' });
  assert.equal(app.db.prepare("SELECT value FROM integrations WHERE key = 'smtp_pass'").get().value, 'secreto-1');
  for (const bad of [{ smtp_from: 'x' }, { smtp_port: 70000 }, { smtp_security: 'ssl3' }, { wa_template: 'Con Espacios' }, { wa_phone_id: 'abc' }, { app_url: 'javascript:alert(1)' }, { days_before: 99 }]) {
    assert.equal((await prev.put('/api/config/notifications', bad)).status, 400, JSON.stringify(bad));
  }
});

test('envío por correo y WhatsApp según preferencias de cada usuario', async () => {
  await sup.call('PATCH', '/api/me/prefs', { phone: '+56 9 1111 2222', notify_email: true, notify_whatsapp: true });
  await prev.call('PATCH', '/api/me/prefs', { phone: '', notify_email: false });
  assert.equal((await sup.call('PATCH', '/api/me/prefs', { phone: 'abc' })).status, 400);
  // Un hallazgo vencido nuevo para el supervisor.
  const sites = (await prev.get('/api/sites')).json.sites;
  const sup1 = (await prev.get('/api/users')).json.users.find((u) => u.full_name === 'J. Muñoz');
  const id = randomUUID();
  await prev.post('/api/findings', { id, site_id: sites[0].id, description: 'Escalera sin pie de apoyo', severity: 'critico', assignee_id: sup1.id });
  app.db.prepare("UPDATE findings SET due_on = '2020-01-01' WHERE id = ?").run(id);
  generateForOrg(app.db, orgId());
  sentMail.length = 0;
  sentWa.length = 0;
  const r = await dispatch(app.db, { senders });
  assert.ok(r.sent > 0);
  assert.ok(sentMail.some((m) => m.msg.to === SUP_MAIL && /vencida/.test(m.msg.subject)));
  assert.ok(sentWa.some((m) => m.msg.to === '56911112222'));
  assert.ok(!sentMail.some((m) => m.msg.to === PREV_MAIL)); // lo desactivó
  assert.ok(sentMail.every((m) => m.cfg.pass === 'secreto-1'));
  // No se reenvía.
  assert.equal((await dispatch(app.db, { senders })).sent, 0);
});

test('un envío que falla se reintenta hasta 3 veces y deja el error', async () => {
  const failing = { email: async () => { throw new Error('servidor caído'); }, whatsapp: async () => { throw new Error('sin token'); } };
  app.db.prepare("UPDATE notifications SET sent_at = NULL, attempts = 0 WHERE channel = 'email'").run();
  await dispatch(app.db, { senders: failing });
  await dispatch(app.db, { senders: failing });
  await dispatch(app.db, { senders: failing });
  const row = app.db.prepare("SELECT attempts, error FROM notifications WHERE channel = 'email' LIMIT 1").get();
  assert.equal(row.attempts, 3);
  assert.match(row.error, /servidor caído/);
  assert.equal((await dispatch(app.db, { senders: failing })).failed, 0);
});

test('prueba de canal y ejecución manual', async () => {
  sentMail.length = 0;
  const r = await prev.post('/api/config/notifications/test', { channel: 'email' });
  assert.equal(r.status, 200);
  assert.equal(sentMail[0].msg.to, PREV_MAIL);
  const wa = await prev.post('/api/config/notifications/test', { channel: 'whatsapp' });
  assert.equal(wa.status, 502); // sin teléfono propio
  assert.match(wa.json.error, /teléfono/);
  const run = await admin.post('/api/notifications/run', {});
  assert.equal(run.status, 200);
  assert.equal(typeof run.json.created, 'number');
});

test('un accidente grave avisa al instante a prevención y gerencia', async () => {
  const sites = (await prev.get('/api/sites')).json.sites;
  await sup.post('/api/accidents', { id: randomUUID(), site_id: sites[0].id, kind: 'trabajo', classification: 'fatal', injured_name: 'Contratista', description: 'Caída de altura', occurred_at: new Date().toISOString() });
  const g = (await (await app.client('gerencia@demo.hseq.cl')).get('/api/notifications')).json;
  assert.ok(g.items.some((n) => n.topic === 'accident_serious' && /FATAL/.test(n.title)));
});
