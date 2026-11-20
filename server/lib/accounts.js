// Cuentas: correo de la plataforma (notificaciones@prevenzo.cl), bienvenida a usuarios nuevos
// y enlaces para crear o recuperar la contraseña.
import { randomBytes } from 'node:crypto';
import { sha256 } from './security.js';
import { sendMail } from './smtp.js';
import { decorate, emailLayout, button as mailButton, toneFor } from './mail-template.js';

export const RESET_HOURS = 1;
export const WELCOME_HOURS = 72;

// Correo propio de la plataforma, configurado con variables de entorno. null si no está configurado.
export function platformMail(env = process.env) {
  if (!env.HSEQ_MAIL_HOST || !env.HSEQ_MAIL_USER) return null;
  const port = Number(env.HSEQ_MAIL_PORT || 465);
  return {
    host: env.HSEQ_MAIL_HOST, port,
    security: env.HSEQ_MAIL_SECURITY || (port === 465 ? 'tls' : 'starttls'),
    user: env.HSEQ_MAIL_USER, pass: env.HSEQ_MAIL_PASS || '',
    from: env.HSEQ_MAIL_FROM || env.HSEQ_MAIL_USER, fromName: env.HSEQ_MAIL_NAME || 'Prevenzo',
  };
}

export const appUrl = (env = process.env) => String(env.HSEQ_APP_URL || 'https://app.prevenzo.cl').replace(/\/$/, '');

// El envío se puede reemplazar en las pruebas. Cada envío queda registrado en mail_log.
export const mailer = { send: sendMail, pending: [] };

export function queueMail(db, { to, subject, text, html, kind }) {
  const cfg = platformMail();
  if (!cfg) {
    db.prepare("INSERT INTO mail_log (kind, recipient, subject, status, error) VALUES (?,?,?,'omitido','El correo de la plataforma no está configurado')").run(kind, to, subject);
    return false;
  }
  html = decorate({ subject, text, html, kind });
  const id = Number(db.prepare("INSERT INTO mail_log (kind, recipient, subject, status) VALUES (?,?,?,'pendiente')").run(kind, to, subject).lastInsertRowid);
  // No se espera el envío: la respuesta al usuario no depende del servidor de correo.
  const p = Promise.resolve()
    .then(() => mailer.send(cfg, { to, subject, text, html }))
    .then(() => db.prepare("UPDATE mail_log SET status = 'enviado', sent_at = ? WHERE id = ?").run(new Date().toISOString(), id))
    .catch((err) => {
      try { db.prepare("UPDATE mail_log SET status = 'error', error = ? WHERE id = ?").run(String(err?.message ?? err).slice(0, 300), id); } catch { /* base cerrada */ }
    });
  mailer.pending.push(p);
  if (mailer.pending.length > 50) mailer.pending.splice(0, mailer.pending.length - 50);
  return true;
}

// ───────────── Enlaces de un solo uso ─────────────
export function createLink(db, userId, purpose, now = new Date()) {
  const token = randomBytes(24).toString('base64url');
  const hours = purpose === 'welcome' ? WELCOME_HOURS : RESET_HOURS;
  db.prepare('UPDATE password_links SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now.toISOString(), userId);
  db.prepare('INSERT INTO password_links (token_hash, user_id, purpose, expires_at) VALUES (?,?,?,?)')
    .run(sha256(token), userId, purpose, new Date(now.getTime() + hours * 3600000).toISOString());
  return token;
}

export function findLink(db, token, now = new Date()) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,60}$/.test(token)) return null;
  return db.prepare(`SELECT l.*, u.email, u.full_name, u.active, o.active AS org_active, o.name AS org_name FROM password_links l
    JOIN users u ON u.id = l.user_id JOIN organizations o ON o.id = u.org_id
    WHERE l.token_hash = ? AND l.used_at IS NULL AND l.expires_at > ?`).get(sha256(token), now.toISOString()) ?? null;
}

// ───────────── Correos ─────────────
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ROLE = { admin_org: 'administrador', prevencionista: 'prevencionista', supervisor: 'supervisor', gerencia: 'gerencia', mandante: 'mandante' };

// Correos de cuenta con el diseño común (el título va dentro del contenido).
function frame(inner, kind = 'bienvenida') {
  return emailLayout({ title: '', body: inner, tone: toneFor(kind) }).replace(/<h1 style="margin:14px 0 6px;[^"]*"><\/h1>/, '');
}

const button = (href, label, color) => mailButton(href, label, color);

export function welcomeEmail({ name, email, orgName, role, link, manual }) {
  const subject = `Bienvenido a Prevenzo, ${name.split(' ')[0]}`;
  const html = frame(`<h1 style="font-size:22px;margin:0 0 8px;color:#1c5a4c">¡Hola ${esc(name.split(' ')[0])}! 👋</h1>
<p><b>${esc(orgName)}</b> te dio acceso a Prevenzo, la plataforma de prevención de riesgos, con el perfil de <b>${esc(ROLE[role] ?? role)}</b>.</p>
<p>Tu usuario es <b>${esc(email)}</b>. Para entrar, crea tu propia contraseña con este botón (el enlace sirve una vez y dura ${WELCOME_HOURS} horas):</p>
${button(link, 'Crear mi contraseña')}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e2f7f0;border-radius:14px;margin:6px 0 4px"><tr><td style="padding:16px 18px;font-size:14px">
<b style="color:#1c5a4c">📘 Tu manual de usuario</b><br>Todo lo que necesitas, paso a paso y con imágenes: hallazgos, charlas con firma, inspecciones, permisos y más.
${button(manual, 'Abrir el manual', '#1c5a4c')}</td></tr></table>
<p style="font-size:14px"><b>Consejo:</b> abre Prevenzo en tu celular y agrégalo a la pantalla de inicio. Funciona aunque no haya señal en la obra.</p>`);
  const text = `Hola ${name}:\n\n${orgName} te dio acceso a Prevenzo con el perfil de ${ROLE[role] ?? role}.\nTu usuario: ${email}\n\nCrea tu contraseña aquí (sirve una vez, dura ${WELCOME_HOURS} horas):\n${link}\n\nManual de usuario:\n${manual}\n\nPrevenzo · prevención que se ve`;
  return { subject, html, text };
}

export function resetEmail({ name, link }) {
  const subject = 'Restablece tu contraseña de Prevenzo';
  const html = frame(`<h1 style="font-size:22px;margin:0 0 8px;color:#1c5a4c">Hola ${esc(name.split(' ')[0])}</h1>
<p>Recibimos una solicitud para cambiar tu contraseña de Prevenzo. Usa este botón para crear una nueva. El enlace dura ${RESET_HOURS} hora y sirve una sola vez.</p>
${button(link, 'Crear una contraseña nueva')}
<p style="font-size:14px">Si no lo pediste tú, ignora este correo: tu contraseña actual sigue funcionando.</p>`, 'recuperar');
  const text = `Hola ${name}:\n\nPara crear una contraseña nueva entra a este enlace (dura ${RESET_HOURS} hora y sirve una vez):\n${link}\n\nSi no lo pediste, ignora este correo.`;
  return { subject, html, text };
}

// Envía la bienvenida a un usuario recién creado. Devuelve true si quedó en camino.
export function sendWelcome(db, userId, now = new Date()) {
  const u = db.prepare('SELECT u.id, u.email, u.full_name, u.role, o.name AS org_name, o.is_platform FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = ?').get(userId);
  if (!u || !platformMail()) return false;
  const token = createLink(db, u.id, 'welcome', now);
  const base = appUrl();
  const msg = welcomeEmail({ name: u.full_name, email: u.email, orgName: u.org_name, role: u.role, link: `${base}/restablecer.html#${token}`, manual: `${base}/manuales/${u.is_platform ? 'superadmin' : 'usuario'}.html` });
  return queueMail(db, { to: u.email, ...msg, kind: 'bienvenida' });
}
