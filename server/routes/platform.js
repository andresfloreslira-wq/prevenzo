import fs from 'node:fs';
import { decorate } from '../lib/mail-template.js';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { mailer, platformMail, sendWelcome } from '../lib/accounts.js';
import { bool, email as emailField, int, list, oneOf, str, uuid } from '../lib/validate.js';
import { generatePassword, hashPassword } from '../lib/security.js';
import { isValidRut, normalizeRut } from '../lib/rut.js';
import { MODULES, MODULE_KEYS, orgModules } from '../lib/modules.js';
import { createCompany, dirSize } from '../lib/platform.js';
import { getPlan, getPromo, listPlans, monthlyUf, periodUf, setSetting, ufValue } from '../lib/plans.js';
import { dispatch, generateForOrg } from '../lib/notify.js';
import { senders } from './notifications.js';
import { emergencyWhenBlocked } from '../lib/emergency-policy.js';
import { KIND_LABEL, aiMapping, formDetail, listForms, patchForm, uploadForm } from './forms.js';
import { aiStatus, clearAiKey, saveAiKey, saveAiModel, testAi, validKey, validModel } from '../lib/ai-config.js';

const ROLES = ['admin_org', 'prevencionista', 'supervisor', 'gerencia', 'mandante'];
const P = { platform: true };
const startedAt = new Date();

function loadOrg(ctx, id) {
  const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ? AND is_platform = 0').get(id);
  if (!org) throw new HttpError(404, 'La empresa no existe.');
  return org;
}

function modulesField(v) {
  const items = list(v, 'Los módulos', { max: 20, optional: false });
  for (const m of items) if (!MODULE_KEYS.includes(m)) throw new HttpError(400, `Módulo desconocido: ${m}.`);
  return [...new Set(items)];
}

const planKey = (db, v) => { if (!getPlan(db, v)) throw new HttpError(400, 'El plan no existe.'); return v; };
const money = (v, field) => (v === null || v === '' || v === undefined ? null : (() => { const n = Number(String(v).replace(',', '.')); if (!Number.isFinite(n) || n < 0 || n > 100000) throw new HttpError(400, `${field} no es válido.`); return Math.round(n * 100) / 100; })());
const limit = (v, field) => (v === null || v === '' ? null : int(v, field, { min: 1, max: 100000 }));

export default function register(router) {
  // Limpia los avisos que ya no se van a enviar (para partir de cero después de corregir el problema).
  router.add('POST', '/api/platform/outbox/clear-failed', P, (ctx) => {
    const r = ctx.db.prepare("DELETE FROM notifications WHERE channel <> 'app' AND sent_at IS NULL AND attempts >= 3").run();
    return { ok: true, removed: r.changes };
  });
  // Historial de correos con filtros (búsqueda, estado, tipo y fechas).
  router.add('GET', '/api/platform/mail-log', P, (ctx) => {
    const q = ctx.query; const where = []; const params = [];
    if (q.q) { where.push('(recipient LIKE ? OR subject LIKE ?)'); params.push(`%${q.q}%`, `%${q.q}%`); }
    if (['enviado', 'error', 'omitido', 'pendiente'].includes(q.status)) { where.push('status = ?'); params.push(q.status); }
    if (q.kind) { where.push('kind = ?'); params.push(String(q.kind)); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.from ?? '')) { where.push('created_at >= ?'); params.push(q.from); }
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.to ?? '')) { where.push('created_at < date(?, \'+1 day\')'); params.push(q.to); }
    const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const page = Math.max(0, Number(q.page) || 0);
    return {
      total: ctx.db.prepare(`SELECT COUNT(*) AS n FROM mail_log ${w}`).get(...params).n,
      items: ctx.db.prepare(`SELECT kind, recipient, subject, status, error, created_at, sent_at FROM mail_log ${w} ORDER BY id DESC LIMIT 50 OFFSET ?`).all(...params, page * 50),
      kinds: ctx.db.prepare('SELECT kind, COUNT(*) AS n FROM mail_log GROUP BY kind ORDER BY n DESC').all(),
      page,
    };
  });
  router.add('GET', '/api/platform/overview', P, async (ctx) => {
    const { db } = ctx;
    const plans = listPlans(db);
    const uf = await ufValue(db);
    const orgs = db.prepare(`SELECT o.id, o.name, o.rut, o.active, o.plan, o.modules, o.max_sites, o.max_users, o.max_workers, o.price_uf, o.discount_pct, o.billing, o.started_on, o.contact_email, o.notes, o.created_at, o.deleted_at, o.deleted_reason, o.trial_status, o.trial_until, o.trial_plan, o.converted_at,
        (SELECT COUNT(*) FROM users u WHERE u.org_id = o.id AND u.active = 1) AS users,
        (SELECT COUNT(*) FROM sites s WHERE s.org_id = o.id AND s.active = 1) AS sites,
        (SELECT COUNT(*) FROM workers w WHERE w.org_id = o.id AND w.active = 1) AS workers,
        (SELECT COUNT(*) FROM findings f WHERE f.org_id = o.id AND f.status <> 'cerrado') AS open_findings,
        (SELECT COUNT(*) FROM findings f WHERE f.org_id = o.id AND date(f.created_at) >= date('now', '-30 day')) AS findings_30d,
        (SELECT COUNT(*) FROM charlas c WHERE c.org_id = o.id AND date(c.performed_at) >= date('now', '-30 day')) AS charlas_30d,
        (SELECT MAX(u.last_login_at) FROM users u WHERE u.org_id = o.id) AS last_login
      FROM organizations o WHERE o.is_platform = 0 ORDER BY (o.deleted_at IS NOT NULL), o.active DESC, o.name`).all()
      .map((o) => {
        const plan = plans.find((p) => p.key === o.plan);
        return { ...o, active: Boolean(o.active), modules: orgModules(o), plan_name: plan?.name ?? o.plan, monthly_uf: monthlyUf(o, plan), period_uf: periodUf(o, plan) };
      });
    const paying = orgs.filter((o) => o.active && o.monthly_uf > 0);
    const mrr = Math.round(paying.reduce((s, o) => s + o.monthly_uf, 0) * 100) / 100;

    const dbFile = db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file;
    let dbBytes = 0;
    for (const f of [dbFile, `${dbFile}-wal`]) { try { dbBytes += fs.statSync(f).size; } catch { /* sin archivo */ } }
    // Avisos a cuentas de demostración que nunca iban a llegar: se descartan para no ensuciar los indicadores.
    db.prepare(`DELETE FROM notifications WHERE channel = 'email' AND sent_at IS NULL AND user_id IN (SELECT id FROM users WHERE email LIKE '%@demo.hseq.cl' OR email LIKE '%.test' OR email LIKE '%@example.com')`).run();
    const outbox = db.prepare(`SELECT channel, SUM(sent_at IS NULL AND attempts < 3) AS pending, SUM(sent_at IS NOT NULL) AS sent,
      SUM(sent_at IS NULL AND attempts >= 3 AND created_at >= datetime('now', '-7 day')) AS failed FROM notifications WHERE channel <> 'app' GROUP BY channel`).all();
    return {
      modules: MODULES,
      leads_new: db.prepare("SELECT COUNT(*) AS n FROM leads WHERE status = 'nueva'").get().n,
      promo: getPromo(db, ctx.today),
      plans, uf, billing: { mrr_uf: mrr, mrr_clp: Math.round(mrr * uf.value), arr_clp: Math.round(mrr * 12 * uf.value), paying: paying.length, by_plan: plans.map((p) => ({ key: p.key, name: p.name, n: orgs.filter((o) => o.active && o.plan === p.key).length })) },
      orgs,
      system: {
        node: process.version,
        platform: `${os.type()} ${os.release()}`,
        started_at: startedAt.toISOString(),
        uptime_s: Math.round(process.uptime()),
        memory_mb: Math.round(process.memoryUsage().rss / 1048576),
        db_bytes: dbBytes,
        uploads_bytes: dirSize(path.join(ctx.dataDir, 'uploads')),
        data_dir: ctx.dataDir,
        outbox,
        platform_mail: Boolean(platformMail()),
        // Por qué fallan los avisos (agrupado por empresa y error), para corregirlo sin entrar al servidor.
        outbox_errors: db.prepare(`SELECT o.name AS org, n.channel, n.error, COUNT(*) AS n, MAX(n.created_at) AS last FROM notifications n JOIN organizations o ON o.id = n.org_id
          WHERE n.sent_at IS NULL AND n.error IS NOT NULL AND n.created_at >= datetime('now', '-7 day') GROUP BY o.name, n.channel, n.error ORDER BY last DESC LIMIT 8`).all(),
        mail_recent: db.prepare('SELECT kind, recipient, subject, status, error, created_at FROM mail_log ORDER BY id DESC LIMIT 5').all(),
        mail_total: db.prepare('SELECT COUNT(*) AS n FROM mail_log').get().n,
        totals: db.prepare(`SELECT (SELECT COUNT(*) FROM organizations WHERE is_platform = 0) AS orgs, (SELECT COUNT(*) FROM users WHERE active = 1) AS users,
          (SELECT COUNT(*) FROM findings) AS findings, (SELECT COUNT(*) FROM files) AS files`).get(),
      },
    };
  });

  router.add('POST', '/api/platform/orgs', P, (ctx) => {
    const b = ctx.body;
    const rut = normalizeRut(b.rut);
    if (!rut || !isValidRut(rut)) throw new HttpError(400, 'El RUT de la empresa no es válido.');
    if (ctx.db.prepare('SELECT 1 FROM organizations WHERE rut = ?').get(rut)) throw new HttpError(409, 'Ya existe una empresa con ese RUT.');
    const adminEmail = emailField(b.admin_email);
    if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(adminEmail)) throw new HttpError(409, 'Ese correo ya tiene una cuenta.');
    const created = createCompany(ctx.db, {
      name: str(b.name, 'El nombre de la empresa', { max: 160 }),
      rut,
      adminEmail,
      adminName: str(b.admin_name, 'El nombre del administrador', { max: 160 }),
      plan: planKey(ctx.db, b.plan ?? 'pyme'),
      modules: b.modules === undefined ? getPlan(ctx.db, b.plan ?? 'pyme').modules : modulesField(b.modules),
      maxSites: b.max_sites === undefined ? getPlan(ctx.db, b.plan ?? 'pyme').max_sites : limit(b.max_sites, 'El máximo de obras'),
      maxUsers: b.max_users === undefined ? getPlan(ctx.db, b.plan ?? 'pyme').max_users : limit(b.max_users, 'El máximo de usuarios'),
      contactEmail: b.contact_email ? emailField(b.contact_email) : null,
      notes: str(b.notes, 'Las notas', { max: 2000, optional: true }),
    });
    const plan = getPlan(ctx.db, b.plan ?? 'pyme');
    ctx.db.prepare('UPDATE organizations SET max_workers = ?, price_uf = ?, discount_pct = ?, billing = ?, started_on = ? WHERE id = ?')
      .run(b.max_workers === undefined ? plan.max_workers : limit(b.max_workers, 'El máximo de trabajadores'), money(b.price_uf, 'El precio'), int(b.discount_pct ?? 0, 'El descuento', { min: 0, max: 100 }), oneOf(b.billing ?? 'mensual', ['mensual', 'anual_mensual', 'anual'], 'La facturación'), b.started_on || ctx.today, created.orgId);
    return new Reply(201, { id: created.orgId, admin_email: adminEmail, temp_password: created.password, welcome_email: sendWelcome(ctx.db, created.userId) });
  });

  router.add('PATCH', '/api/platform/orgs/:id', P, (ctx) => {
    const org = loadOrg(ctx, ctx.params.id);
    const b = ctx.body;
    const next = {
      name: b.name !== undefined ? str(b.name, 'El nombre', { max: 160 }) : org.name,
      active: b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : org.active,
      plan: b.plan !== undefined ? planKey(ctx.db, b.plan) : org.plan,
      modules: b.modules !== undefined ? JSON.stringify(modulesField(b.modules)) : org.modules,
      max_sites: b.max_sites !== undefined ? limit(b.max_sites, 'El máximo de obras') : org.max_sites,
      max_users: b.max_users !== undefined ? limit(b.max_users, 'El máximo de usuarios') : org.max_users,
      contact_email: b.contact_email !== undefined ? (b.contact_email ? emailField(b.contact_email) : null) : org.contact_email,
      notes: b.notes !== undefined ? str(b.notes, 'Las notas', { max: 2000, optional: true }) : org.notes,
      max_workers: b.max_workers !== undefined ? limit(b.max_workers, 'El máximo de trabajadores') : org.max_workers,
      price_uf: b.price_uf !== undefined ? money(b.price_uf, 'El precio') : org.price_uf,
      discount_pct: b.discount_pct !== undefined ? int(b.discount_pct || 0, 'El descuento', { min: 0, max: 100 }) : org.discount_pct,
      billing: b.billing !== undefined ? oneOf(b.billing, ['mensual', 'anual_mensual', 'anual'], 'La facturación') : org.billing,
      started_on: b.started_on !== undefined ? (b.started_on || null) : org.started_on,
    };
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE organizations SET name = ?, active = ?, plan = ?, modules = ?, max_sites = ?, max_users = ?, contact_email = ?, notes = ?, max_workers = ?, price_uf = ?, discount_pct = ?, billing = ?, started_on = ? WHERE id = ?')
        .run(next.name, next.active, next.plan, next.modules, next.max_sites, next.max_users, next.contact_email, next.notes, next.max_workers, next.price_uf, next.discount_pct, next.billing, next.started_on, org.id);
      // Suspender una empresa cierra las sesiones abiertas de su gente.
      if (!next.active) ctx.db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id = ?)').run(org.id);
    });
    return { id: org.id, active: Boolean(next.active) };
  });

  router.add('GET', '/api/platform/orgs/:id/users', P, (ctx) => {
    const org = loadOrg(ctx, ctx.params.id);
    const users = ctx.db.prepare('SELECT id, email, full_name, role, active, last_login_at, created_at FROM users WHERE org_id = ? ORDER BY active DESC, full_name')
      .all(org.id).map((u) => ({ ...u, active: Boolean(u.active) }));
    return { org: { id: org.id, name: org.name }, users };
  });

  router.add('POST', '/api/platform/orgs/:id/users', P, (ctx) => {
    const org = loadOrg(ctx, ctx.params.id);
    const email = emailField(ctx.body.email);
    if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw new HttpError(409, 'Ese correo ya tiene una cuenta.');
    const temp = generatePassword();
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO users (id, org_id, email, full_name, role, password_hash, must_change_password) VALUES (?,?,?,?,?,?,1)')
      .run(id, org.id, email, str(ctx.body.full_name, 'El nombre', { max: 160 }), oneOf(ctx.body.role, ROLES, 'El rol'), hashPassword(temp));
    return new Reply(201, { id, temp_password: temp, welcome_email: sendWelcome(ctx.db, id) });
  });

  router.add('PATCH', '/api/platform/users/:id', P, (ctx) => {
    const user = ctx.db.prepare('SELECT u.* FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = ? AND o.is_platform = 0').get(ctx.params.id);
    if (!user) throw new HttpError(404, 'El usuario no existe.');
    const b = ctx.body;
    const active = b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : user.active;
    const role = b.role !== undefined ? oneOf(b.role, ROLES, 'El rol') : user.role;
    let temp = null;
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE users SET active = ?, role = ? WHERE id = ?').run(active, role, user.id);
      if (b.reset_password === true) {
        temp = generatePassword();
        ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(temp), user.id);
      }
      if (!active || temp || role !== user.role) ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    });
    return { id: user.id, temp_password: temp };
  });

  // ───────────── Inteligencia artificial (clave de Anthropic y modelo) ─────────────
  // Estado: activa o no, de dónde sale la clave y sus últimos 4 caracteres. La clave completa nunca se devuelve.
  router.add('GET', '/api/platform/ai', P, () => aiStatus());

  // Guarda la clave (cifrada) y/o el modelo. { key?, model?, clear_key?: true }
  router.add('PUT', '/api/platform/ai', P, (ctx) => {
    const b = ctx.body ?? {};
    if (b.key !== undefined && b.key !== null && b.key !== '') {
      if (!validKey(b.key)) throw new HttpError(400, 'La clave no tiene el formato de Anthropic: empieza con «sk-ant-». Cópiala completa desde console.anthropic.com → API Keys.');
      saveAiKey(b.key, ctx.user?.email ?? null);
    } else if (b.clear_key === true) {
      clearAiKey();
    }
    if (b.model !== undefined) {
      if (b.model !== null && b.model !== '' && !validModel(b.model)) throw new HttpError(400, 'El modelo no es válido. Elige uno de la lista.');
      saveAiModel(b.model || null);
    }
    return aiStatus();
  });

  // Prueba real contra Anthropic: clave, modelo, saldo y salida a internet. Con { key } prueba una clave antes de guardarla.
  router.add('POST', '/api/platform/ai/test', P, async (ctx) => {
    const b = ctx.body ?? {};
    if (b.key && !validKey(b.key)) return { ok: false, error: 'La clave no tiene el formato de Anthropic (empieza con «sk-ant-»).', hint: 'Cópiala completa, sin espacios, desde console.anthropic.com → API Keys.' };
    const opts = {};
    if (b.key) opts.key = b.key.trim();
    if (b.model && validModel(b.model)) opts.model = b.model.trim();
    return testAi(opts);
  });

  // Respaldo completo de la base de datos (copia consistente aunque el sistema esté en uso).
  router.add('GET', '/api/platform/backup', P, (ctx) => {
    const tmp = path.join(os.tmpdir(), `hseq-respaldo-${Date.now()}.db`);
    try {
      ctx.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
      const body = fs.readFileSync(tmp);
      const stamp = ctx.now().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      return new Reply(200, body, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Disposition': `attachment; filename="respaldo-hseq-${stamp}.db"`, 'Cache-Control': 'no-store' });
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  });

  // Envía un correo de prueba con el correo de la plataforma y devuelve el error exacto si falla.
  router.add('POST', '/api/platform/mail-test', P, async (ctx) => {
    const cfg = platformMail();
    if (!cfg) {
      const missing = ['HSEQ_MAIL_HOST', 'HSEQ_MAIL_USER', 'HSEQ_MAIL_PASS'].filter((k) => !process.env[k]);
      return { ok: false, error: `Faltan variables en la app Node: ${missing.join(', ') || 'ninguna'}.`, hint: 'Agrégalas en cPanel → Setup Node.js App → Environment variables, guarda y reinicia la app.' };
    }
    const to = emailField(ctx.body.to);
    const summary = { host: cfg.host, port: cfg.port, security: cfg.security, user: cfg.user, from: cfg.from, pass: process.env.HSEQ_MAIL_PASS ? 'definida' : 'falta' };
    try {
      await mailer.send(cfg, { to, subject: 'Prueba de correo de Prevenzo', text: 'Si lees esto, el correo de la plataforma funciona.', html: decorate({ subject: 'Prueba de correo de Prevenzo', kind: 'prueba', text: 'Si lees esto, el correo de la plataforma funciona. ✅\n\nAsí se ven ahora todas las notificaciones de Prevenzo.' }) }, { timeoutMs: 15000 });
      ctx.db.prepare("INSERT INTO mail_log (kind, recipient, subject, status, sent_at) VALUES ('prueba',?,?,'enviado',?)").run(to, 'Prueba de correo de Prevenzo', ctx.now().toISOString());
      return { ok: true, config: summary };
    } catch (err) {
      const msg = String(err?.message ?? err);
      ctx.db.prepare("INSERT INTO mail_log (kind, recipient, subject, status, error) VALUES ('prueba',?,?,'error',?)").run(to, 'Prueba de correo de Prevenzo', msg.slice(0, 300));
      const hint = /535|auth|credencial|password|contraseña/i.test(msg) ? 'El servidor rechazó el usuario o la contraseña: revisa HSEQ_MAIL_USER (correo completo) y HSEQ_MAIL_PASS.'
        : /ENOTFOUND|getaddrinfo/i.test(msg) ? 'No se encontró el servidor: revisa HSEQ_MAIL_HOST (por ejemplo mail.prevenzo.cl).'
        : /certificate|altnames|self.signed|CERT/i.test(msg) ? 'El certificado del servidor no calza con el nombre: usa en HSEQ_MAIL_HOST el nombre del servidor que muestra cPanel en "Configurar cliente de correo" (Servidor de salida).'
        : /tiempo|timeout|ETIMEDOUT|ECONNREFUSED/i.test(msg) ? 'El puerto no responde: prueba HSEQ_MAIL_PORT=587 (con HSEQ_MAIL_SECURITY=starttls) o 465.'
        : 'Revisa los datos de "Configurar cliente de correo" en cPanel para notificaciones@prevenzo.cl.';
      return { ok: false, error: msg, hint, config: summary };
    }
  });

  router.add('POST', '/api/platform/notifications/run', P, async (ctx) => {
    let created = 0;
    for (const { id } of ctx.db.prepare('SELECT id FROM organizations WHERE active = 1 AND is_platform = 0').all()) created += generateForOrg(ctx.db, id, ctx.now());
    const sent = await dispatch(ctx.db, { now: ctx.now(), senders });
    return { created, ...sent };
  });

  // Formatos de una empresa, administrados desde la plataforma.
  router.add('GET', '/api/platform/orgs/:id/forms', P, (ctx) => ({ forms: listForms(ctx.db, loadOrg(ctx, ctx.params.id).id), kinds: KIND_LABEL }));
  router.add('POST', '/api/platform/orgs/:id/forms', P, (ctx) => new Reply(201, uploadForm(ctx, loadOrg(ctx, ctx.params.id).id, ctx.body)));
  router.add('GET', '/api/platform/orgs/:id/forms/:form', P, (ctx) => formDetail(ctx, loadOrg(ctx, ctx.params.id).id, ctx.params.form));
  router.add('PATCH', '/api/platform/orgs/:id/forms/:form', P, (ctx) => patchForm(ctx, loadOrg(ctx, ctx.params.id).id, ctx.params.form, ctx.body));
  router.add('POST', '/api/platform/orgs/:id/forms/:form/ai', P, (ctx) => aiMapping(ctx, loadOrg(ctx, ctx.params.id).id, ctx.params.form));

  // ── Planes comerciales
  const planFields = (b, current = {}) => {
    const mods = b.modules !== undefined ? modulesField(b.modules) : current.modules ?? [];
    return {
      name: b.name !== undefined ? str(b.name, 'El nombre del plan', { max: 60 }) : current.name,
      description: b.description !== undefined ? str(b.description, 'La descripción', { max: 500, optional: true }) ?? '' : current.description ?? '',
      features: b.features !== undefined ? str(b.features, 'Lo que incluye', { max: 2000, optional: true }) ?? '' : current.features ?? '',
      price_uf: b.price_uf !== undefined ? money(b.price_uf, 'El precio mensual') ?? 0 : current.price_uf ?? 0,
      setup_uf: b.setup_uf !== undefined ? money(b.setup_uf, 'La implementación') ?? 0 : current.setup_uf ?? 0,
      annual_months: b.annual_months !== undefined ? int(b.annual_months, 'Los meses que se pagan al año', { min: 1, max: 12 }) : current.annual_months ?? 11,
      commit_pct: b.commit_pct !== undefined ? int(b.commit_pct, 'El descuento por compromiso anual', { min: 0, max: 50 }) : current.commit_pct ?? 5,
      trial_days: b.trial_days !== undefined ? int(b.trial_days, 'Los días de prueba', { min: 0, max: 60 }) : current.trial_days ?? 0,
      self_signup: b.self_signup !== undefined ? (b.self_signup ? 1 : 0) : (current.self_signup ? 1 : 0),
      audience: b.audience !== undefined ? (String(b.audience).trim().slice(0, 80) || null) : current.audience ?? null,
      max_workers: b.max_workers !== undefined ? limit(b.max_workers, 'El máximo de trabajadores') : current.max_workers ?? null,
      max_sites: b.max_sites !== undefined ? limit(b.max_sites, 'El máximo de obras') : current.max_sites ?? null,
      max_users: b.max_users !== undefined ? limit(b.max_users, 'El máximo de usuarios') : current.max_users ?? null,
      modules: mods,
      active: b.active !== undefined ? (b.active ? 1 : 0) : current.active === false ? 0 : 1,
      sort: b.sort !== undefined ? int(b.sort, 'El orden', { min: 0, max: 99 }) : current.sort ?? 50,
    };
  };
  const savePlan = (db, key, f, at) => db.prepare(`INSERT INTO plans (key, name, description, features, price_uf, setup_uf, annual_months, commit_pct, trial_days, self_signup, audience, max_workers, max_sites, max_users, modules_json, active, sort, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (key) DO UPDATE SET name = excluded.name, description = excluded.description, features = excluded.features, price_uf = excluded.price_uf,
    setup_uf = excluded.setup_uf, annual_months = excluded.annual_months, commit_pct = excluded.commit_pct, trial_days = excluded.trial_days, self_signup = excluded.self_signup, audience = excluded.audience, max_workers = excluded.max_workers, max_sites = excluded.max_sites, max_users = excluded.max_users,
    modules_json = excluded.modules_json, active = excluded.active, sort = excluded.sort, updated_at = excluded.updated_at`)
    .run(key, f.name, f.description, f.features, f.price_uf, f.setup_uf, f.annual_months, f.commit_pct, f.trial_days, f.self_signup, f.audience, f.max_workers, f.max_sites, f.max_users, JSON.stringify(f.modules), f.active, f.sort, at);

  router.add('POST', '/api/platform/plans', P, (ctx) => {
    const f = planFields({ modules: [], ...ctx.body });
    let key = f.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'plan';
    for (let i = 2; getPlan(ctx.db, key); i++) key = `${key.replace(/_\d+$/, '')}_${i}`;
    savePlan(ctx.db, key, f, ctx.now().toISOString());
    return new Reply(201, { key });
  });

  router.add('PUT', '/api/platform/plans/:key', P, (ctx) => {
    const current = getPlan(ctx.db, ctx.params.key);
    if (!current) throw new HttpError(404, 'El plan no existe.');
    const f = planFields(ctx.body, current);
    let applied = 0;
    tx(ctx.db, () => {
      savePlan(ctx.db, current.key, f, ctx.now().toISOString());
      // Opcional: llevar los módulos y límites nuevos a las empresas que ya tienen este plan.
      if (ctx.body.apply_to_orgs === true) {
        applied = ctx.db.prepare('UPDATE organizations SET modules = ?, max_sites = ?, max_users = ?, max_workers = ? WHERE plan = ? AND is_platform = 0')
          .run(JSON.stringify(f.modules), f.max_sites, f.max_users, f.max_workers, current.key).changes;
      }
    });
    return { ok: true, applied };
  });

  router.add('DELETE', '/api/platform/plans/:key', P, (ctx) => {
    const n = ctx.db.prepare('SELECT COUNT(*) AS n FROM organizations WHERE plan = ? AND is_platform = 0').get(ctx.params.key).n;
    if (n) throw new HttpError(409, `Hay ${n} empresa(s) con este plan: cámbialas de plan o desactiva el plan.`);
    ctx.db.prepare('DELETE FROM plans WHERE key = ?').run(ctx.params.key);
    return { ok: true };
  });

  router.add('PUT', '/api/platform/promo', P, (ctx) => {
    const b = ctx.body;
    const promo = {
      active: b.active === true,
      pct: int(b.pct ?? 30, 'El descuento', { min: 1, max: 90 }),
      label: str(b.label ?? 'Precio de lanzamiento', 'El texto', { max: 60 }),
      until: b.until ? (/^\d{4}-\d{2}-\d{2}$/.test(b.until) ? b.until : (() => { throw new HttpError(400, 'La fecha de término no es válida.'); })()) : null,
      setup_pct: int(b.setup_pct ?? 0, 'El descuento de implementación', { min: 0, max: 100 }),
      conditions: str(b.conditions, 'Las condiciones', { max: 2000, optional: true }) ?? '',
    };
    setSetting(ctx.db, 'promo', JSON.stringify(promo), ctx.now().toISOString());
    return { ok: true, promo: getPromo(ctx.db, ctx.today) };
  });

  // Valor de la UF: automático (mindicador.cl) o fijado a mano.
  router.add('PUT', '/api/platform/uf', P, (ctx) => {
    if (ctx.body.manual === false) { setSetting(ctx.db, 'uf_manual', '0'); setSetting(ctx.db, 'uf_value', 0, '1970-01-01T00:00:00.000Z'); return { ok: true }; }
    const v = money(ctx.body.value, 'El valor de la UF');
    if (!v || v < 10000) throw new HttpError(400, 'El valor de la UF no es válido.');
    setSetting(ctx.db, 'uf_value', v, ctx.now().toISOString());
    setSetting(ctx.db, 'uf_manual', '1');
    return { ok: true };
  });

  router.add('GET', '/api/platform/orgs/:id', P, (ctx) => {
    uuid(ctx.params.id, 'La empresa');
    const org = loadOrg(ctx, ctx.params.id);
    return { ...org, active: Boolean(org.active), modules: orgModules(org), logo_data: undefined, emergency_when_blocked: emergencyWhenBlocked(ctx.db, org.id) };
  });
}
