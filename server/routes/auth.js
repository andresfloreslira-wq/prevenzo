import { HttpError, Reply } from '../lib/http.js';
import { DUMMY_HASH, createRateLimiter, hashPassword, newToken, sha256, verifyPassword, verifyPasswordAsync } from '../lib/security.js';
import { email as emailField, password as passwordField, str } from '../lib/validate.js';
import { effectivePerms } from '../lib/rules.js';
import { orgModules } from '../lib/modules.js';
import { getCargo, listCargos } from '../lib/cargos.js';
import { appUrl, createLink, findLink, queueMail, resetEmail, platformMail } from '../lib/accounts.js';
import { newRecoveryCodes, newSecret, normRecovery, otpauthUri, verifyCode } from '../lib/totp.js';

const SESSION_DAYS = 7;
const secureFlag = () => (process.env.HSEQ_COOKIE_SECURE === '1' ? '; Secure' : '');
const sessionCookie = (value, maxAgeSeconds) => `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secureFlag()}`;

const publicUser = (u) => ({ id: u.id, email: u.email, full_name: u.full_name, role: u.role, must_change: Boolean(u.must_change_password) });

// Correo de seguridad con fecha, IP y dispositivo, para que la persona reconozca si fue ella.
function securityMail(ctx, to, subject, lead, steps) {
  const when = new Date().toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'long', timeStyle: 'short' });
  const ua = String(ctx.req.headers['user-agent'] ?? '');
  const device = `${/Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone/iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : 'Otro equipo'} · ${/Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador'}`;
  const text = `Hola:\n\n${lead}\n\nFecha: ${when}\nDirección IP: ${ctx.ip}\nDispositivo: ${device}\n\n${steps.map((x) => `- ${x}`).join('\n')}\n\nRevisa tu cuenta:\n${appUrl()}/#/config`;
  queueMail(ctx.db, { to, kind: 'seguridad', subject, text });
}

export default function register(router) {
  // Un límite por correo+IP frena la adivinanza dirigida; otro por IP frena el rociado de claves comunes.
  const limiter = createRateLimiter({ max: 8, windowMs: 15 * 60 * 1000 });
  const ipLimiter = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000 });

  router.add('POST', '/api/auth/login', { auth: false }, async (ctx) => {
    const email = emailField(ctx.body.email);
    const password = str(ctx.body.password, 'La contraseña', { max: 200 });
    const key = `${ctx.ip}|${email}`;
    if (!limiter.check(key) || !ipLimiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.');

    const user = ctx.db.prepare('SELECT u.* FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.email = ? AND u.active = 1 AND o.active = 1').get(email);
    const valid = await verifyPasswordAsync(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !valid) {
      limiter.fail(key);
      ipLimiter.fail(ctx.ip);
      throw new HttpError(401, 'Correo o contraseña incorrectos.');
    }
    limiter.reset(key);

    // Verificación en dos pasos: la sesión se crea recién al validar el código.
    if (user.totp_enabled) {
      const mfa = newToken();
      ctx.db.prepare('DELETE FROM mfa_pending WHERE expires_at < ?').run(ctx.now().toISOString());
      ctx.db.prepare('INSERT INTO mfa_pending (token_hash, user_id, expires_at) VALUES (?,?,?)').run(sha256(mfa), user.id, new Date(ctx.now().getTime() + 5 * 60000).toISOString());
      return { mfa_required: true, mfa_token: mfa };
    }
    return startSession(ctx, user);
  });

  router.add('POST', '/api/auth/mfa', { auth: false }, (ctx) => {
    if (!ipLimiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.');
    const p = ctx.db.prepare('SELECT * FROM mfa_pending WHERE token_hash = ?').get(sha256(String(ctx.body.mfa_token ?? '')));
    if (!p || p.expires_at < ctx.now().toISOString() || p.attempts >= 5) {
      if (p) ctx.db.prepare('DELETE FROM mfa_pending WHERE token_hash = ?').run(p.token_hash);
      throw new HttpError(401, 'El tiempo para ingresar el código venció. Vuelve a ingresar tu contraseña.');
    }
    const user = ctx.db.prepare('SELECT u.* FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = ? AND u.active = 1 AND o.active = 1').get(p.user_id);
    if (!user) throw new HttpError(401, 'La cuenta no está disponible.');
    const code = String(ctx.body.code ?? '').trim();
    let ok = false;
    const step = verifyCode(user.totp_secret, code, { now: ctx.now().getTime(), lastStep: user.totp_last_step });
    if (step !== null) {
      ctx.db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, user.id);
      ok = true;
    } else if (normRecovery(code).length === 10) {
      const list = JSON.parse(user.totp_recovery ?? '[]');
      const h = sha256(normRecovery(code));
      if (list.includes(h)) {
        ctx.db.prepare('UPDATE users SET totp_recovery = ? WHERE id = ?').run(JSON.stringify(list.filter((x) => x !== h)), user.id);
        ok = true;
        if (platformMail()) securityMail(ctx, user.email, 'Prevenzo: se usó un código de respaldo', `Se entró a tu cuenta con un código de respaldo. Te quedan ${list.length - 1} códigos sin usar.`, ['Si fuiste tú, no tienes que hacer nada. Cuando te queden pocos, genera códigos nuevos en Mi cuenta.', 'Si no fuiste tú, cambia tu contraseña de inmediato y escríbenos a soporte.']);
      }
    }
    if (!ok) {
      ctx.db.prepare('UPDATE mfa_pending SET attempts = attempts + 1 WHERE token_hash = ?').run(p.token_hash);
      ipLimiter.fail(ctx.ip);
      throw new HttpError(400, 'El código no es correcto. Revisa la hora del celular o usa un código de respaldo.');
    }
    ctx.db.prepare('DELETE FROM mfa_pending WHERE token_hash = ?').run(p.token_hash);
    return startSession(ctx, user);
  });

  // ── Activar o desactivar la verificación en dos pasos (Mi cuenta) ──
  const needPassword = async (ctx) => {
    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ctx.user.id);
    if (!(await verifyPasswordAsync(String(ctx.body.password ?? ''), row.password_hash))) throw new HttpError(400, 'La contraseña no es correcta.');
  };
  router.add('GET', '/api/auth/2fa', {}, (ctx) => {
    const u = ctx.db.prepare('SELECT totp_enabled, totp_recovery FROM users WHERE id = ?').get(ctx.user.id);
    return { enabled: Boolean(u.totp_enabled), recovery_left: u.totp_enabled ? JSON.parse(u.totp_recovery ?? '[]').length : 0, required: ctx.user.platform };
  });
  router.add('POST', '/api/auth/2fa/setup', {}, async (ctx) => {
    await needPassword(ctx);
    const secret = newSecret();
    ctx.db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(secret, ctx.user.id);
    return { secret, uri: otpauthUri({ secret, account: ctx.user.email }) };
  });
  router.add('POST', '/api/auth/2fa/enable', {}, (ctx) => {
    const u = ctx.db.prepare('SELECT totp_pending FROM users WHERE id = ?').get(ctx.user.id);
    if (!u.totp_pending) throw new HttpError(400, 'Primero genera el código QR.');
    const step = verifyCode(u.totp_pending, ctx.body.code, { now: ctx.now().getTime() });
    if (step === null) throw new HttpError(400, 'El código no coincide. Escribe el que muestra ahora la app (cambia cada 30 segundos).');
    const codes = newRecoveryCodes();
    ctx.db.prepare('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = 1, totp_last_step = ?, totp_recovery = ? WHERE id = ?')
      .run(step, JSON.stringify(codes.map((c) => sha256(normRecovery(c)))), ctx.user.id);
    // Las demás sesiones se cierran: desde ahora todas pasan por el código.
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(ctx.user.id, ctx.user.tokenHash);
    if (platformMail()) securityMail(ctx, ctx.user.email, 'Prevenzo: verificación en dos pasos activada 🔐', 'Activaste la verificación en dos pasos. Tu cuenta quedó mejor protegida: desde ahora, al entrar se pedirá también el código de 6 dígitos de tu app autenticadora.', ['Guarda tus 8 códigos de respaldo en un lugar seguro: sirven si pierdes el celular.', 'Cerramos las demás sesiones abiertas de tu cuenta por seguridad.', 'Si no fuiste tú, cambia tu contraseña y escríbenos de inmediato.']);
    return { enabled: true, recovery_codes: codes };
  });
  router.add('POST', '/api/auth/2fa/recovery', {}, async (ctx) => {
    await needPassword(ctx);
    const u = ctx.db.prepare('SELECT totp_enabled FROM users WHERE id = ?').get(ctx.user.id);
    if (!u.totp_enabled) throw new HttpError(400, 'La verificación en dos pasos no está activa.');
    const codes = newRecoveryCodes();
    ctx.db.prepare('UPDATE users SET totp_recovery = ? WHERE id = ?').run(JSON.stringify(codes.map((c) => sha256(normRecovery(c)))), ctx.user.id);
    return { recovery_codes: codes };
  });
  router.add('POST', '/api/auth/2fa/disable', {}, async (ctx) => {
    await needPassword(ctx);
    const u = ctx.db.prepare('SELECT totp_secret, totp_last_step FROM users WHERE id = ?').get(ctx.user.id);
    if (verifyCode(u.totp_secret, ctx.body.code, { now: ctx.now().getTime(), lastStep: u.totp_last_step }) === null) throw new HttpError(400, 'El código no es correcto.');
    ctx.db.prepare('UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_recovery = NULL, totp_last_step = NULL WHERE id = ?').run(ctx.user.id);
    if (platformMail()) securityMail(ctx, ctx.user.email, 'Prevenzo: verificación en dos pasos desactivada ⚠️', 'Se desactivó la verificación en dos pasos de tu cuenta. Desde ahora basta la contraseña para entrar.', ['Te recomendamos volver a activarla en Mi cuenta → Verificación en dos pasos.', 'Si no fuiste tú, cambia tu contraseña y escríbenos de inmediato.']);
    return { enabled: false };
  });

  function startSession(ctx, user) {
    const token = newToken();
    const now = ctx.now();
    ctx.db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
    ctx.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now.toISOString(), user.id);
    ctx.db
      .prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?,?,?)')
      .run(sha256(token), user.id, new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString());
    return new Reply(200, { user: publicUser(user) }, { 'Set-Cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  router.add('POST', '/api/auth/logout', {}, (ctx) => {
    ctx.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(ctx.user.tokenHash);
    return new Reply(200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
  });

  router.add('GET', '/api/me', {}, (ctx) => {
    const org = ctx.db.prepare('SELECT id, name, rut, modules, is_platform, billing_status, trial_status, trial_until, logo_data IS NOT NULL AS has_logo FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const { modules, is_platform: isPlatform, ...rest } = org;
    return {
      user: { ...publicUser(ctx.user), cargo_id: ctx.user.cargo_id ?? null, cargo: ctx.user.cargo_name ?? null },
      org: { ...rest, has_logo: Boolean(org.has_logo), is_platform: Boolean(isPlatform) },
      permissions: effectivePerms(ctx.user),
      modules: orgModules(org),
      platform: ctx.user.platform,
      view_as: ctx.user.viewAs ?? null,
      can_view_as: (ctx.user.real?.perms ?? ctx.user.perms ?? []).includes('users.admin') && !org.is_platform,
    };
  });

  // ── Ver perfil como: el administrador revisa la app con los permisos de otro cargo (solo consulta) ──
  const realAdmin = (ctx) => {
    if (!(ctx.user.real?.perms ?? ctx.user.perms ?? []).includes('users.admin')) throw new HttpError(403, 'Solo el administrador puede ver Prevenzo como otro perfil.');
  };
  router.add('GET', '/api/me/view-as', {}, (ctx) => {
    realAdmin(ctx);
    const cargos = listCargos(ctx.db, ctx.user.org_id).map((c) => ({ id: c.id, name: c.name, description: c.description, base_role: c.base_role, users_count: c.users_count, perms_count: c.perms.length }));
    return { current: ctx.user.viewAs ?? null, own_cargo_id: ctx.user.cargo_id ?? null, cargos };
  });
  router.add('POST', '/api/me/view-as', {}, (ctx) => {
    realAdmin(ctx);
    const cargo = getCargo(ctx.db, ctx.user.org_id, ctx.body.cargo_id);
    const value = cargo.id === ctx.user.cargo_id ? null : cargo.id;
    ctx.db.prepare('UPDATE sessions SET view_as_cargo_id = ? WHERE token_hash = ?').run(value, ctx.user.tokenHash);
    return { ok: true, view_as: value ? { cargo_id: cargo.id, name: cargo.name, base_role: cargo.base_role } : null };
  });
  router.add('DELETE', '/api/me/view-as', {}, (ctx) => {
    ctx.db.prepare('UPDATE sessions SET view_as_cargo_id = NULL WHERE token_hash = ?').run(ctx.user.tokenHash);
    return { ok: true, view_as: null };
  });

  router.add('POST', '/api/auth/password', {}, (ctx) => {
    const current = str(ctx.body.current, 'La contraseña actual', { max: 200 });
    const next = passwordField(ctx.body.next, 'La contraseña nueva');
    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ctx.user.id);
    if (!verifyPassword(current, row.password_hash)) throw new HttpError(400, 'La contraseña actual no coincide.');
    if (verifyPassword(next, row.password_hash)) throw new HttpError(400, 'La contraseña nueva debe ser distinta de la actual.');
    ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), ctx.user.id);
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(ctx.user.id, ctx.user.tokenHash);
    return { ok: true };
  });

  // ── Recuperar la contraseña por correo (enlace de un solo uso, 1 hora) ──
  const forgotIp = createRateLimiter({ max: 10, windowMs: 60 * 60 * 1000 });
  const forgotEmail = createRateLimiter({ max: 3, windowMs: 60 * 60 * 1000 });
  router.add('POST', '/api/auth/forgot', { auth: false }, (ctx) => {
    const email = emailField(ctx.body.email);
    const answer = { ok: true, message: 'Si el correo está registrado, te enviamos un enlace para crear una contraseña nueva. Revisa también la carpeta de spam.' };
    if (!forgotIp.check(ctx.ip)) throw new HttpError(429, 'Demasiadas solicitudes. Espera un rato e inténtalo de nuevo.');
    forgotIp.fail(ctx.ip);
    if (!forgotEmail.check(email)) return answer;
    forgotEmail.fail(email);
    const user = ctx.db.prepare('SELECT u.id, u.email, u.full_name FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.email = ? AND u.active = 1 AND o.active = 1').get(email);
    // Misma respuesta exista o no la cuenta: no se revela quién está registrado.
    if (user && platformMail()) {
      const token = createLink(ctx.db, user.id, 'reset', ctx.now());
      queueMail(ctx.db, { to: user.email, ...resetEmail({ name: user.full_name, link: `${appUrl()}/restablecer.html#${token}` }), kind: 'recuperar' });
    }
    return answer;
  });

  router.add('POST', '/api/auth/reset/check', { auth: false }, (ctx) => {
    const link = findLink(ctx.db, ctx.body.token, ctx.now());
    if (!link || !link.active || !link.org_active) throw new HttpError(410, 'El enlace no es válido, ya se usó o venció. Pide uno nuevo desde "¿Olvidaste tu contraseña?".');
    return { purpose: link.purpose, name: link.full_name, email: link.email, org: link.org_name };
  });

  router.add('POST', '/api/auth/reset', { auth: false }, (ctx) => {
    const next = passwordField(ctx.body.password, 'La contraseña nueva');
    const link = findLink(ctx.db, ctx.body.token, ctx.now());
    if (!link || !link.active || !link.org_active) throw new HttpError(410, 'El enlace no es válido, ya se usó o venció. Pide uno nuevo desde "¿Olvidaste tu contraseña?".');
    const at = ctx.now().toISOString();
    ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(next), link.user_id);
    ctx.db.prepare('UPDATE password_links SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(at, link.user_id);
    ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(link.user_id);
    return { ok: true, email: link.email };
  });
}
