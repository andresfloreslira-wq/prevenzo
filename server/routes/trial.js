// Prueba gratis de 10 días (pública) y contratación desde la app al terminar.
import { setEmergencyWhenBlocked } from '../lib/emergency-policy.js';
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, str } from '../lib/validate.js';
import { isValidRut, normalizeRut } from '../lib/rut.js';
import { createRateLimiter } from '../lib/security.js';
import { MODULES } from '../lib/modules.js';
import { effectivePerms } from '../lib/rules.js';
import { getPromo, ufValue } from '../lib/plans.js';
import { DEFAULT_REFERRALS, ensureReferralTables, referralSettings, referralStatus, saveReferralSettings } from '../lib/referrals.js';
import { DEFAULT_TRIAL, startTrial, conversionOptions, convertTrial, extendTrial, isAdvisorPlan, saveTrialSettings, trialInfo, trialPlans, trialSettings } from '../lib/trial.js';

const PUB = { auth: false };
const ADMIN = { perm: 'users.admin' };
const P = { platform: true };
const limiter = createRateLimiter({ max: 15, windowMs: 60 * 60 * 1000 });
const rutOk = (v) => { const r = normalizeRut(v); return r && isValidRut(r) ? r : null; };

export default function register(router) {
  // Programa de referidos: el código y el enlace de la empresa, y a quién ha recomendado.
  router.add('GET', '/api/referrals', ADMIN, (ctx) => referralStatus(ctx.db, ctx.user.org_id));
  router.add('GET', '/api/platform/referrals', P, (ctx) => {
    ensureReferralTables(ctx.db);
    return {
      settings: referralSettings(ctx.db), defaults: DEFAULT_REFERRALS,
      codes: ctx.db.prepare(`SELECT o.name AS org, r.code,
          (SELECT COUNT(*) FROM organizations x WHERE x.id <> r.org_id AND (x.trial_coupon = r.code OR x.coupon_code = r.code)) AS referred,
          (SELECT COUNT(*) FROM referral_rewards w WHERE w.referrer_org = r.org_id) AS converted
        FROM referral_codes r JOIN organizations o ON o.id = r.org_id ORDER BY converted DESC, referred DESC, o.name`).all(),
    };
  });
  router.add('PUT', '/api/platform/referrals', P, (ctx) => {
    const b = ctx.body ?? {};
    const n = (v, lo, hi, name) => { const x = Math.round(Number(v)); if (!Number.isFinite(x) || x < lo || x > hi) throw new HttpError(400, `${name}: entre ${lo} y ${hi}.`); return x; };
    const cur = referralSettings(ctx.db);
    saveReferralSettings(ctx.db, {
      active: b.active !== undefined ? Boolean(b.active) : cur.active,
      pct: b.pct !== undefined ? n(b.pct, 1, 100, 'Descuento del referido') : cur.pct,
      months: b.months !== undefined ? n(b.months, 1, 12, 'Meses de descuento') : cur.months,
      reward_pct: b.reward_pct !== undefined ? n(b.reward_pct, 1, 100, 'Premio') : cur.reward_pct,
      reward_months: b.reward_months !== undefined ? n(b.reward_months, 1, 12, 'Meses de premio') : cur.reward_months,
    });
    ctx.db.prepare('UPDATE coupons SET pct = ?, months = ?, active = ? WHERE code IN (SELECT code FROM referral_codes)').run(referralSettings(ctx.db).pct, referralSettings(ctx.db).months, referralSettings(ctx.db).active ? 1 : 0);
    return referralSettings(ctx.db);
  });
  router.add('GET', '/api/public/trial/:plan', PUB, async (ctx) => {
    const cfg = trialSettings(ctx.db);
    const p = trialPlans(ctx.db).find((x) => x.key === ctx.params.plan);
    if (!p) throw new HttpError(404, 'Ese plan no está disponible para prueba.');
    const promo = getPromo(ctx.db, ctx.today);
    const uf = await ufValue(ctx.db);
    const price = promo.live ? Math.round(p.price_uf * (1 - promo.pct / 100) * 100) / 100 : p.price_uf;
    return {
      key: p.key, name: p.name, audience: p.audience, advisor: isAdvisorPlan(p), description: p.description, features: String(p.features ?? '').split('\n').filter(Boolean),
      modules: p.modules.map((m) => MODULES[m] ?? m), max_sites: p.max_sites, max_users: p.max_users, max_workers: p.max_workers,
      price_uf: p.price_uf, final_uf: price, final_clp: Math.round(price * uf.value * 1.19), setup_uf: p.setup_uf ?? 0,
      promo: promo.live ? { pct: promo.pct, label: promo.label } : null, trial_days: cfg.days, open: cfg.active,
      others: trialPlans(ctx.db).filter((x) => isAdvisorPlan(x) === isAdvisorPlan(p)).map((x) => ({ key: x.key, name: x.name })),
    };
  });

  router.add('POST', '/api/public/trial', PUB, (ctx) => {
    const b = ctx.body;
    if (b.website) return { ok: true }; // trampa para robots
    if (!limiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera un rato o escríbenos a ventas@prevenzo.cl.');
    limiter.fail(ctx.ip);
    if (!b.accept_terms) throw new HttpError(400, 'Para empezar la prueba debes aceptar los términos y el tratamiento de datos.');
    const name = str(b.name, 'Tu nombre', { min: 5, max: 160 });
    const mail = emailField(b.email);
    const rut = rutOk(b.rut);
    if (!rut) throw new HttpError(400, 'El RUT no es válido.');
    const company = str(b.company, 'El nombre de la empresa', { max: 160, optional: true }) ?? '';
    const phone = str(b.phone, 'El teléfono', { max: 30, optional: true }) ?? null;
    const plan = trialPlans(ctx.db).find((x) => x.key === String(b.plan ?? ''));
    if (plan && !isAdvisorPlan(plan) && company.length < 3) throw new HttpError(400, 'Escribe el nombre de tu empresa.');
    const r = startTrial(ctx.db, { plan: String(b.plan ?? ''), name, email: mail, rut, company, phone, coupon: b.coupon, ip: ctx.ip, ua: ctx.req.headers['user-agent'], today: ctx.today,
      source: String(b.utm_source ?? '').toLowerCase().replace(/[^\w.-]/g, '').slice(0, 40) || null, campaign: String(b.utm_campaign ?? '').toLowerCase().replace(/[^\w.-]/g, '').slice(0, 40) || null });
    return new Reply(201, { ok: true, email: mail, until: r.until, days: trialSettings(ctx.db).days });
  });

  // ───────── Dentro de la app ─────────
  router.add('GET', '/api/billing/convert', ADMIN, async (ctx) => {
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const admin = ctx.db.prepare('SELECT full_name, email FROM users WHERE id = ?').get(ctx.user.id);
    return {
      trial: trialInfo(org, ctx.today), ...conversionOptions(ctx.db, org, ctx.today), uf: (await ufValue(ctx.db)).value,
      prefill: { name: org.name, rut: org.rut, rep_name: admin.full_name, email: admin.email },
    };
  });
  router.add('POST', '/api/billing/convert', ADMIN, async (ctx) => {
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const c = ctx.body.client ?? {};
    const client = {
      name: str(c.name, 'La razón social o tu nombre', { min: 3, max: 160 }), rut: rutOk(c.rut), giro: str(c.giro, 'El giro', { max: 160, optional: true }) ?? '',
      address: str(c.address, 'La dirección', { min: 5, max: 240 }), rep_name: str(c.rep_name, 'El nombre del representante', { min: 5, max: 160 }), rep_rut: rutOk(c.rep_rut), rep_email: ctx.user.email,
    };
    if (!client.rut) throw new HttpError(400, 'El RUT de facturación no es válido.');
    if (!client.rep_rut) throw new HttpError(400, 'El RUT del representante no es válido.');
    if (client.rut !== org.rut && ctx.db.prepare('SELECT 1 FROM organizations WHERE rut = ? AND id <> ?').get(client.rut, org.id)) throw new HttpError(409, 'Ese RUT ya tiene otra cuenta en Prevenzo. Escríbenos a ventas@prevenzo.cl.');
    const uf = (await ufValue(ctx.db)).value;
    return convertTrial(ctx.db, org, { ...ctx.body, client }, { user: ctx.user, ip: ctx.ip, ua: ctx.req.headers['user-agent'], now: ctx.now(), today: ctx.today, uf });
  });

  // ───────── Bienvenida guiada: primeros pasos de una cuenta nueva ─────────
  router.add('GET', '/api/onboarding', {}, (ctx) => {
    const db = ctx.db; const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    if (org.is_platform || org.onboarding_done) return { show: false };
    // Solo para cuentas nuevas (en prueba o creadas hace menos de 60 días).
    if (!org.trial_status && org.created_at && Date.parse(org.created_at) < Date.now() - 60 * 86400000) return { show: false };
    const n = (sql) => db.prepare(sql).get(org.id).n;
    const advisor = /asesor/.test(org.modules ?? '');
    const steps = [
      { key: 'logo', label: 'Sube tu logo', hint: 'Sale en informes, actas y registros impresos.', done: Boolean(org.logo_data), href: '#/config?tab=account', perm: 'config.write' },
      { key: 'obra', label: advisor ? 'Crea tu primer cliente' : 'Crea tu primera obra o centro de trabajo', hint: advisor ? 'Cada cliente con su logo, contacto e informe mensual automático.' : 'Todo lo que registres queda ordenado por obra.', done: n('SELECT COUNT(*) AS n FROM sites WHERE org_id = ?') > 0, href: '#/config?tab=sites', perm: 'config.write' },
      { key: 'trabajadores', label: advisor ? 'Carga los trabajadores de tus clientes' : 'Carga tus trabajadores', hint: 'Uno a uno o desde Excel (CSV). Con el semáforo de documentos al día.', done: n('SELECT COUNT(*) AS n FROM workers WHERE org_id = ?') > 0, href: '#/personas', perm: 'people.write' },
      advisor ? { key: 'agenda', label: 'Agenda tu primera visita', hint: 'Te avisamos antes de cada visita y queda en la bitácora del cliente.', done: n('SELECT COUNT(*) AS n FROM advisor_agenda WHERE org_id = ?') > 0, href: '#/clientes', perm: 'config.write' }
        : { key: 'usuarios', label: 'Invita a tu equipo', hint: 'Supervisores, prevencionistas o el mandante, cada uno con su perfil.', done: n('SELECT COUNT(*) AS n FROM users WHERE org_id = ?') > 1, href: '#/config?tab=users', perm: 'users.admin', optional: advisor },
      { key: 'registro', label: advisor ? 'Registra tu primera visita' : 'Haz tu primer registro', hint: advisor ? 'Con hallazgos, fotos y firma del cliente: el acta queda lista para compartir.' : 'Un hallazgo con foto desde el celular o una charla con firmas.', done: advisor ? n('SELECT (SELECT COUNT(*) FROM advisor_visits WHERE org_id = ?1) + (SELECT COUNT(*) FROM findings WHERE org_id = ?1) AS n') > 0 : n('SELECT (SELECT COUNT(*) FROM findings WHERE org_id = ?1) + (SELECT COUNT(*) FROM charlas WHERE org_id = ?1) AS n') > 0, href: advisor ? '#/clientes' : '#/hallazgos', perm: 'findings.create' },
    ].filter((s) => ctx.user.platform || effectivePerms(ctx.user).includes(s.perm));
    const done = steps.filter((s) => s.done).length;
    return { show: steps.length > 0 && done < steps.length, steps, done, total: steps.length };
  });
  router.add('POST', '/api/onboarding/dismiss', { perm: 'config.write' }, (ctx) => {
    ctx.db.prepare('UPDATE organizations SET onboarding_done = 1 WHERE id = ?').run(ctx.user.org_id);
    return { ok: true };
  });

  // ───────── Plataforma ─────────
  router.add('POST', '/api/platform/orgs/:id/trial', P, (ctx) => {
    const days = Math.round(Number(ctx.body.days));
    if (!(days >= 1 && days <= 90)) throw new HttpError(400, 'Indica entre 1 y 90 días.');
    return extendTrial(ctx.db, ctx.params.id, days, ctx.today);
  });
  router.add('PUT', '/api/platform/orgs/:id/emergency', P, (ctx) => {
    if (!ctx.db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(ctx.params.id)) throw new HttpError(404, 'La empresa no existe.');
    return { emergency_when_blocked: setEmergencyWhenBlocked(ctx.db, ctx.params.id, Boolean(ctx.body.enabled)) };
  });
  router.add('GET', '/api/platform/trial', P, (ctx) => ({ settings: trialSettings(ctx.db), defaults: DEFAULT_TRIAL,
    stats: ctx.db.prepare(`SELECT SUM(trial_status = 'prueba') AS active, SUM(trial_status = 'convertida') AS converted, SUM(trial_status IN ('vencida','suspendida')) AS expired, COUNT(trial_status) AS total FROM organizations WHERE is_platform = 0`).get() }));
  router.add('PUT', '/api/platform/trial', P, (ctx) => {
    const n = (v, f, min, max) => { const x = Math.round(Number(v)); if (!(x >= min && x <= max)) throw new HttpError(400, `${f} debe estar entre ${min} y ${max}.`); return x; };
    const b = ctx.body;
    saveTrialSettings(ctx.db, { active: Boolean(b.active), days: n(b.days, 'Los días de prueba', 3, 60), readonly_days: n(b.readonly_days, 'Los días en solo lectura', 1, 90), delete_days: n(b.delete_days, 'Los días para eliminar', 7, 365) });
    return trialSettings(ctx.db);
  });
}
