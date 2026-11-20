// Suscripción en línea a planes de autoservicio (p. ej. Asesor): crea la cuenta, registra la aceptación
// electrónica del contrato y términos (Ley 19.799), da los días de prueba y ofrece inscribir la tarjeta en Flow.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, str } from '../lib/validate.js';
import { isValidRut, normalizeRut } from '../lib/rut.js';
import { createRateLimiter, sha256 } from '../lib/security.js';
import { createCompany } from '../lib/platform.js';
import { getPlan, getPromo, ufValue } from '../lib/plans.js';
import { appUrl, platformMail, queueMail, sendWelcome } from '../lib/accounts.js';
import { MODULES } from '../lib/modules.js';
import { TERMS_VERSION, contractBody, contractPage, draftFromOrg, logEvent, missingForSend, nextNumber, providerData, verifyCodeNew } from '../lib/contracts.js';
import { flow, flowConfig } from '../lib/flow.js';
import { applyToOrg, checkCoupon, describeCoupon, redeem, savingUf } from '../lib/coupons.js';

const PUB = { auth: false };
const limiter = createRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 });
const isRut = (v) => isValidRut(normalizeRut(v) ?? '');

function openPlan(db, key) {
  const plan = getPlan(db, key);
  if (!plan || !plan.active || !plan.self_signup) throw new HttpError(404, 'Este plan no tiene suscripción en línea.');
  return plan;
}
const ready = (db) => !missingForSend({ client: { name: 'x', rut: '11.111.111-1', address: 'x', rep_name: 'x', rep_rut: '11.111.111-1', rep_email: 'a@b.cl' }, plan: { start_date: '2026-01-01' } }, providerData(db), { isRut }).length && Boolean(platformMail());

export default function register(router) {
  router.add('GET', '/api/public/signup/:plan', PUB, async (ctx) => {
    const plan = openPlan(ctx.db, ctx.params.plan);
    const promo = getPromo(ctx.db, ctx.today);
    const uf = await ufValue(ctx.db);
    const price = promo.live ? Math.round(plan.price_uf * (1 - promo.pct / 100) * 100) / 100 : plan.price_uf;
    return {
      key: plan.key, name: plan.name, audience: plan.audience, description: plan.description, features: String(plan.features ?? '').split('\n').filter(Boolean),
      modules: plan.modules.map((m) => MODULES[m] ?? m), max_sites: plan.max_sites, max_users: plan.max_users, max_workers: plan.max_workers,
      price_uf: plan.price_uf, final_uf: price, final_clp: Math.round(price * uf.value * 1.19), uf: uf.value, trial_days: plan.trial_days,
      promo: promo.live ? { pct: promo.pct, label: promo.label, until: promo.until } : null, terms_version: TERMS_VERSION, open: ready(ctx.db), online_payment: Boolean(flowConfig(ctx.db)),
    };
  });

  // Vista previa del contrato y términos que se aceptan (con los datos de ejemplo del suscriptor).
  router.add('GET', '/api/public/signup/:plan/terms', PUB, (ctx) => {
    const plan = getPlan(ctx.db, ctx.params.plan);
    if (!plan || !plan.active || plan.key === 'demo') throw new HttpError(404, 'Plan no disponible.');
    const data = draftFromOrg(ctx.db, { plan: plan.key, modules: JSON.stringify(plan.modules), billing: 'mensual', started_on: ctx.today }, ctx.today);
    data.online = true;
    data.client = { name: '(tu nombre o el de tu consultora)', rut: '(tu RUT)', address: '(tu dirección)', rep_name: '(tu nombre)', rep_rut: '(tu RUT)', rep_email: '(tu correo)' };
    const row = { id: 'preview', number: 'SUSCRIPCIÓN', data_json: JSON.stringify(data), status: 'borrador', body_html: contractBody({ ...data, provider: providerData(ctx.db), number: 'Suscripción en línea' }), provider_json: JSON.stringify(providerData(ctx.db)) };
    return new Reply(200, contractPage(ctx.db, row, { draftNote: 'Vista previa: al suscribirte, este contrato se completa con tus datos y queda aceptado electrónicamente.' }),
      { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'" });
  });

  router.add('POST', '/api/public/signup', PUB, async (ctx) => {
    const b = ctx.body;
    if (b.website) return { ok: true }; // trampa para robots
    if (!limiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera un rato o escríbenos a ventas@prevenzo.cl.');
    limiter.fail(ctx.ip);
    const plan = openPlan(ctx.db, String(b.plan ?? ''));
    if (!ready(ctx.db)) throw new HttpError(503, 'La suscripción en línea aún no está habilitada. Escríbenos y te activamos la cuenta.');
    if (!b.accept_terms || !b.accept_data) throw new HttpError(400, 'Para suscribirte debes aceptar el contrato, los términos y el tratamiento de datos.');
    const name = str(b.name, 'Tu nombre', { min: 5, max: 160 });
    const rut = normalizeRut(b.rut);
    if (!rut || !isValidRut(rut)) throw new HttpError(400, 'Tu RUT no es válido.');
    const billRut = b.billing_rut ? normalizeRut(b.billing_rut) : rut;
    if (!billRut || !isValidRut(billRut)) throw new HttpError(400, 'El RUT de facturación no es válido.');
    const mail = emailField(b.email);
    const company = str(b.company, 'El nombre de tu consultora', { max: 160, optional: true }) || name;
    const address = str(b.address, 'Tu dirección', { min: 5, max: 240 });
    const phone = str(b.phone, 'Tu teléfono', { max: 30, optional: true });
    const coupon = b.coupon ? checkCoupon(ctx.db, b.coupon, { plan: plan.key, today: ctx.today, email: mail, billing: 'mensual' }) : null;
    if (ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(mail)) throw new HttpError(409, 'Ese correo ya tiene una cuenta en Prevenzo. Inicia sesión o recupera tu contraseña.');
    if (ctx.db.prepare('SELECT 1 FROM organizations WHERE rut = ?').get(billRut)) throw new HttpError(409, 'Ya existe una cuenta con ese RUT. Escríbenos a ventas@prevenzo.cl.');

    const promo = getPromo(ctx.db, ctx.today);
    const start = new Date(Date.parse(`${ctx.today}T12:00:00Z`) + (plan.trial_days ?? 0) * 86400000).toISOString().slice(0, 10);
    const created = createCompany(ctx.db, { name: company, rut: billRut, adminEmail: mail, adminName: name, plan: plan.key, modules: plan.modules, maxSites: plan.max_sites, maxUsers: plan.max_users, contactEmail: mail, notes: `Suscripción en línea${phone ? ` · tel. ${phone}` : ''}` });
    ctx.db.prepare("UPDATE organizations SET max_workers = ?, billing = 'mensual', started_on = ?, discount_pct = ?, billing_email = ? WHERE id = ?")
      .run(plan.max_workers, start, promo.live ? promo.pct : 0, mail, created.orgId);
    if (phone) ctx.db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, created.userId);
    // Código de descuento: rige desde el primer cobro (al terminar la prueba) por los meses que indique.
    if (coupon) {
      const uf = (await ufValue(ctx.db)).value;
      if (savingUf(coupon, plan.price_uf, uf) > (promo.live ? plan.price_uf * promo.pct / 100 : 0)) applyToOrg(ctx.db, coupon, created.orgId, { start, source: 'suscripción en línea' });
      else redeem(ctx.db, coupon.code, created.orgId, 'suscripción (rigió la promoción, que ahorraba más)');
    }

    // Aceptación electrónica del contrato y términos (queda en Plataforma → Contratos).
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(created.orgId);
    const provider = providerData(ctx.db);
    const data = draftFromOrg(ctx.db, org, ctx.today);
    data.client = { name: company, rut: billRut, giro: '', address, rep_name: name, rep_rut: rut, rep_email: mail };
    data.plan.term_months = 1;
    if (coupon) { const o = ctx.db.prepare('SELECT coupon_code FROM organizations WHERE id = ?').get(org.id); if (o.coupon_code) data.plan.coupon = { code: coupon.code, kind: coupon.kind, pct: coupon.pct, amount_clp: coupon.amount_clp, months: coupon.months, offer: describeCoupon(coupon) }; }
    data.online = true;
    const number = nextNumber(ctx.db, ctx.today);
    const body = contractBody({ ...data, provider, number });
    const now = ctx.now().toISOString();
    const signer = { name, rut, role: 'Titular de la suscripción', email: mail, otp_verified: false, method: 'aceptación en línea', matches_contract: true };
    const id = randomUUID();
    const bodyHash = sha256(body);
    ctx.db.prepare(`INSERT INTO contracts (id, number, org_id, status, data_json, terms_version, provider_json, body_html, body_hash, provider_signer, provider_signed_at, sent_at, signer_json, signed_at, signed_ip, signed_ua, verify_code, final_hash)
      VALUES (?,?,?,'firmado',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, number, org.id, JSON.stringify(data), TERMS_VERSION, JSON.stringify(provider), body, bodyHash, provider.rep_name, now, now, JSON.stringify(signer), now, ctx.ip, String(ctx.req.headers['user-agent'] ?? '').slice(0, 300), verifyCodeNew(), sha256([bodyHash, now, JSON.stringify(signer)].join('|')));
    logEvent(ctx.db, id, 'creado', 'Suscripción en línea', ctx.ip);
    logEvent(ctx.db, id, 'firmado', `${name} · aceptación en línea del contrato, Anexo A y Anexo B`, ctx.ip);

    sendWelcome(ctx.db, created.userId);
    for (const to of ctx.db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
      queueMail(ctx.db, { to, kind: 'suscripcion', subject: `Nueva suscripción ${plan.name}: ${company}`, text: `${name} (${mail}${phone ? `, ${phone}` : ''}) se suscribió al plan ${plan.name}.\nPrueba gratis hasta el ${start}; desde ahí se cobra automáticamente.\n\n${appUrl()}/#/cobros` });
    }

    // Inscripción de tarjeta en Flow (opcional): el primer cobro llega al terminar la prueba.
    let cardUrl = null;
    const cfg = flowConfig(ctx.db);
    if (cfg) {
      try {
        const c = await flow.createCustomer(cfg, { name: company, email: mail, externalId: org.id });
        ctx.db.prepare('UPDATE organizations SET flow_customer_id = ? WHERE id = ?').run(c.customerId, org.id);
        const r = await flow.registerCard(cfg, { customerId: c.customerId, urlReturn: `${appUrl()}/api/public/flow/card` });
        cardUrl = `${r.url}?token=${r.token}`;
      } catch (err) { console.error('Suscripción: tarjeta', err.message); }
    }
    return new Reply(201, { ok: true, email: mail, trial_until: start, card_url: cardUrl, contract: number, coupon: data.plan.coupon?.offer ?? null });
  });
}
