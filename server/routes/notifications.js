import { HttpError, Reply } from '../lib/http.js';
import { bool, int, list, oneOf, str } from '../lib/validate.js';
import {
  DEFAULT_DAYS_BEFORE, dispatch, emailReady, generateForOrg, getIntegrations, publicIntegrations, setIntegration, smtpConfig, waConfig, whatsappReady,
} from '../lib/notify.js';
import { isEmail, sendMail } from '../lib/smtp.js';
import { normalizePhone, sendWhatsApp } from '../lib/whatsapp.js';
import { alertEmail, alertText } from '../lib/notify-mail.js';
import { appUrl } from '../lib/accounts.js';
import { decodeDataUrl, IMAGE_TYPES } from '../lib/uploads.js';

// Los envíos reales se pueden reemplazar en las pruebas.
export const senders = { email: sendMail, whatsapp: sendWhatsApp };

const SECURITY = ['tls', 'starttls', 'none'];

export default function register(router) {
  router.add('GET', '/api/notifications', {}, (ctx) => {
    const items = ctx.db
      .prepare(`SELECT id, topic, title, body, link, created_at, read_at FROM notifications
                WHERE user_id = ? AND channel = 'app' ORDER BY id DESC LIMIT 60`)
      .all(ctx.user.id);
    const unread = ctx.db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND channel = 'app' AND read_at IS NULL").get(ctx.user.id).n;
    return { items, unread };
  });

  router.add('POST', '/api/notifications/read', {}, (ctx) => {
    const at = ctx.now().toISOString();
    if (ctx.body.all === true) {
      ctx.db.prepare("UPDATE notifications SET read_at = ? WHERE user_id = ? AND channel = 'app' AND read_at IS NULL").run(at, ctx.user.id);
    } else {
      const ids = list(ctx.body.ids, 'Los avisos', { max: 200, optional: false }).map((v) => int(v, 'El aviso', { min: 1, max: Number.MAX_SAFE_INTEGER }));
      const mark = ctx.db.prepare("UPDATE notifications SET read_at = ? WHERE id = ? AND user_id = ? AND channel = 'app' AND read_at IS NULL");
      for (const id of ids) mark.run(at, id, ctx.user.id);
    }
    return { ok: true };
  });

  // Preferencias personales: teléfono para WhatsApp y canales.
  router.add('GET', '/api/me/prefs', {}, (ctx) => ctx.db.prepare('SELECT phone, notify_email, notify_whatsapp FROM users WHERE id = ?').get(ctx.user.id));

  router.add('PATCH', '/api/me/prefs', {}, (ctx) => {
    const b = ctx.body;
    const row = ctx.db.prepare('SELECT phone, notify_email, notify_whatsapp FROM users WHERE id = ?').get(ctx.user.id);
    let phone = row.phone;
    if (b.phone !== undefined) {
      const raw = str(b.phone, 'El teléfono', { max: 30, optional: true });
      phone = raw ? normalizePhone(raw) : null;
      if (raw && !phone) throw new HttpError(400, 'El teléfono no es válido. Ejemplo: +56 9 1234 5678.');
    }
    const email = b.notify_email !== undefined ? (bool(b.notify_email, 'La preferencia') ? 1 : 0) : row.notify_email;
    const wa = b.notify_whatsapp !== undefined ? (bool(b.notify_whatsapp, 'La preferencia') ? 1 : 0) : row.notify_whatsapp;
    ctx.db.prepare('UPDATE users SET phone = ?, notify_email = ?, notify_whatsapp = ? WHERE id = ?').run(phone, email, wa, ctx.user.id);
    return { phone, notify_email: email, notify_whatsapp: wa };
  });

  router.add('GET', '/api/config/notifications', { module: 'avisos', perm: 'config.write' }, (ctx) => {
    const cfg = getIntegrations(ctx.db, ctx.user.org_id);
    const days = ctx.db.prepare("SELECT value FROM settings WHERE org_id = ? AND key = 'notify_days_before'").get(ctx.user.org_id);
    const stats = ctx.db.prepare(`SELECT channel, COUNT(*) AS total, SUM(sent_at IS NOT NULL) AS sent, SUM(sent_at IS NULL AND attempts >= 3) AS failed,
      MAX(CASE WHEN error IS NOT NULL THEN error END) AS last_error FROM notifications WHERE org_id = ? AND channel <> 'app' GROUP BY channel`).all(ctx.user.org_id);
    return {
      days_before: days ? Number(days.value) : DEFAULT_DAYS_BEFORE,
      ...publicIntegrations(cfg),
      email_ready: emailReady(cfg),
      whatsapp_ready: whatsappReady(cfg),
      stats,
    };
  });

  router.add('PUT', '/api/config/notifications', { module: 'avisos', perm: 'config.write' }, (ctx) => {
    const b = ctx.body;
    const org = ctx.user.org_id;
    const set = (key, value) => setIntegration(ctx.db, org, key, value);
    if (b.days_before !== undefined) {
      const n = int(b.days_before, 'Los días de anticipación', { min: 0, max: 30 });
      ctx.db.prepare("INSERT INTO settings (org_id, key, value) VALUES (?, 'notify_days_before', ?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value").run(org, String(n));
    }
    if (b.app_url !== undefined) {
      const url = str(b.app_url, 'La dirección del sistema', { max: 200, optional: true });
      if (url && !/^https?:\/\/[^\s/]+/i.test(url)) throw new HttpError(400, 'La dirección del sistema debe empezar con https://');
      set('app_url', url);
    }
    if (b.email_enabled !== undefined) set('email_enabled', bool(b.email_enabled, 'El correo') ? '1' : '0');
    if (b.smtp_host !== undefined) set('smtp_host', str(b.smtp_host, 'El servidor', { max: 200, optional: true }));
    if (b.smtp_port !== undefined) set('smtp_port', b.smtp_port === '' || b.smtp_port === null ? null : int(b.smtp_port, 'El puerto', { min: 1, max: 65535 }));
    if (b.smtp_security !== undefined) set('smtp_security', oneOf(b.smtp_security, SECURITY, 'La seguridad'));
    if (b.smtp_user !== undefined) set('smtp_user', str(b.smtp_user, 'El usuario', { max: 200, optional: true }));
    if (b.smtp_pass) set('smtp_pass', str(b.smtp_pass, 'La contraseña del correo', { max: 300 }));
    if (b.clear_smtp_pass === true) set('smtp_pass', null);
    if (b.smtp_from !== undefined) {
      const from = str(b.smtp_from, 'El remitente', { max: 200, optional: true });
      if (from && !isEmail(from)) throw new HttpError(400, 'El remitente no es un correo válido.');
      set('smtp_from', from);
    }
    if (b.smtp_from_name !== undefined) set('smtp_from_name', str(b.smtp_from_name, 'El nombre del remitente', { max: 100, optional: true }));
    if (b.wa_enabled !== undefined) set('wa_enabled', bool(b.wa_enabled, 'WhatsApp') ? '1' : '0');
    if (b.wa_phone_id !== undefined) {
      const id = str(b.wa_phone_id, 'El identificador del número', { max: 40, optional: true });
      if (id && !/^\d+$/.test(id)) throw new HttpError(400, 'El identificador del número de WhatsApp debe ser numérico.');
      set('wa_phone_id', id);
    }
    if (b.wa_template !== undefined) {
      const t = str(b.wa_template, 'La plantilla', { max: 100, optional: true });
      if (t && !/^[a-z0-9_]+$/.test(t)) throw new HttpError(400, 'El nombre de la plantilla solo usa minúsculas, números y guion bajo.');
      set('wa_template', t);
    }
    if (b.wa_lang !== undefined) {
      const l = str(b.wa_lang, 'El idioma', { max: 10, optional: true });
      if (l && !/^[a-z]{2}(_[A-Z]{2})?$/.test(l)) throw new HttpError(400, 'El idioma no es válido (ej. es, es_CL).');
      set('wa_lang', l);
    }
    if (b.wa_token) set('wa_token', str(b.wa_token, 'El token', { max: 1000 }));
    if (b.clear_wa_token === true) set('wa_token', null);
    return { ok: true };
  });

  // Prueba de canal: envía de inmediato al usuario actual.
  router.add('POST', '/api/config/notifications/test', { module: 'avisos', perm: 'config.write' }, async (ctx) => {
    const channel = oneOf(ctx.body.channel, ['email', 'whatsapp'], 'El canal');
    const cfg = getIntegrations(ctx.db, ctx.user.org_id);
    const me = ctx.db.prepare('SELECT email, phone FROM users WHERE id = ?').get(ctx.user.id);
    const title = 'Prueba de avisos';
    const body = 'Si recibes este mensaje, los avisos automáticos están bien configurados.';
    try {
      if (channel === 'email') {
        if (!cfg.smtp_host || !cfg.smtp_port || !cfg.smtp_from) throw new Error('Completa servidor, puerto y remitente.');
        const org = ctx.db.prepare('SELECT id, name, logo_data IS NOT NULL AS has_logo FROM organizations WHERE id = ?').get(ctx.user.org_id);
        const n = { topic: 'test', title, body, link: '' };
        const opts = { appUrl: cfg.app_url || appUrl(), org: { id: org.id, name: org.name, hasLogo: Boolean(org.has_logo) }, now: ctx.now() };
        await senders.email(smtpConfig(cfg), { to: me.email, subject: title, text: alertText(n, opts), html: alertEmail(n, opts) });
        return { ok: true, to: me.email };
      }
      if (!cfg.wa_token || !cfg.wa_phone_id || !cfg.wa_template) throw new Error('Completa token, identificador del número y plantilla.');
      if (!normalizePhone(me.phone)) throw new Error('Agrega tu teléfono en Mi cuenta.');
      await senders.whatsapp(waConfig(cfg), { to: me.phone, title, body });
      return { ok: true, to: me.phone };
    } catch (err) {
      throw new HttpError(502, `No se pudo enviar la prueba: ${err.message}`);
    }
  });

  // Logo de la empresa para la cabecera de los correos (los clientes de correo no muestran imágenes incrustadas).
  router.add('GET', '/api/public/org-logo/:id', { auth: false }, (ctx) => {
    const org = ctx.db.prepare('SELECT logo_data FROM organizations WHERE id = ?').get(ctx.params.id);
    if (!org?.logo_data) throw new HttpError(404, 'Sin logo.');
    const { mime, buf } = decodeDataUrl(org.logo_data, IMAGE_TYPES, 'El logo', 5 * 1024 * 1024);
    return new Reply(200, buf, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400' });
  });

  router.add('POST', '/api/notifications/run', { perm: 'config.write' }, async (ctx) => {
    const created = generateForOrg(ctx.db, ctx.user.org_id, ctx.now());
    const sent = await dispatch(ctx.db, { now: ctx.now(), senders });
    return { created, ...sent };
  });
}
