// Integración con la página prevenzo.cl: planes con precios en vivo y solicitudes de demo.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, oneOf, str } from '../lib/validate.js';
import { createRateLimiter } from '../lib/security.js';
import { MODULES } from '../lib/modules.js';
import { getPromo, listPlans, promoPrice, promoSetup, ufValue } from '../lib/plans.js';
import { trialPlans, trialSettings, waLink } from '../lib/trial.js';
import { getSetting, setSetting } from '../lib/plans.js';
import { appUrl, queueMail } from '../lib/accounts.js';
import { recordVisit, siteStats } from '../lib/site-stats.js';

const P = { platform: true };
const LEAD_STATUS = ['nueva', 'contactada', 'demo creada', 'ganada', 'perdida'];

export default function register(router) {
  const limiter = createRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 });

  router.add('GET', '/api/public/site/plans', { auth: false }, async (ctx) => {
    const uf = await ufValue(ctx.db);
    const promo = getPromo(ctx.db, ctx.today);
    const trial = trialSettings(ctx.db);
    const plans = listPlans(ctx.db).filter((p) => p.active).map((p) => ({
      key: p.key, name: p.name, description: p.description, features: (p.features ?? '').split('\n').filter(Boolean),
      price_uf: p.price_uf, price_clp: Math.round(p.price_uf * uf.value), setup_promo_uf: promoSetup(p.setup_uf, promo), setup_promo_clp: Math.round(promoSetup(p.setup_uf, promo) * uf.value),
      promo_uf: promoPrice(p.price_uf, promo), promo_clp: Math.round(promoPrice(p.price_uf, promo) * uf.value), setup_uf: p.setup_uf, setup_clp: Math.round(p.setup_uf * uf.value), annual_months: p.annual_months, commit_pct: p.commit_pct ?? 5, self_signup: Boolean(p.self_signup), audience: p.audience ?? null, signup_url: trial.active && p.key !== 'demo' && p.price_uf > 0 ? `https://app.prevenzo.cl/suscribir.html#${p.key}` : null, trial_days: trial.active && p.key !== 'demo' && p.price_uf > 0 ? trial.days : 0,
      max_workers: p.max_workers, max_sites: p.max_sites, max_users: p.max_users, modules: p.modules.map((m) => MODULES[m]),
    }));
    return new Reply(200, { uf: uf.value, uf_date: uf.date, promo: { active: promo.live, pct: promo.pct, setup_pct: promo.live ? promo.setup_pct ?? 0 : 0, label: promo.label, until: promo.until, conditions: promo.live ? String(promo.conditions ?? '').split('\n').filter(Boolean) : [] }, plans }, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
  });

  // Visita a prevenzo.cl (una por pestaña y día, la cuenta el navegador). Sin IP ni cookies: solo totales diarios.
  const visitLimiter = createRateLimiter({ max: 60, windowMs: 60 * 60 * 1000 });
  router.add('POST', '/api/public/site/visit', { auth: false }, (ctx) => {
    if (!visitLimiter.check(ctx.ip)) return { ok: true };
    visitLimiter.fail(ctx.ip);
    const b = ctx.body ?? {};
    recordVisit(ctx.db, { utm_source: b.utm_source, utm_campaign: b.utm_campaign, referrer: b.referrer, page: b.page }, ctx.today);
    return { ok: true };
  });
  router.add('GET', '/api/platform/site-stats', P, (ctx) => ({ ...siteStats(ctx.db, ctx.today, Math.min(Math.max(Number(ctx.query.days) || 30, 7), 120)), meta_pixel_id: getSetting(ctx.db, 'meta_pixel_id')?.value ?? '' }));
  // Píxel de Meta: la página de prueba gratis lo carga solo si está configurado.
  router.add('GET', '/api/public/site/pixel', { auth: false }, (ctx) => new Reply(200, { pixel_id: getSetting(ctx.db, 'meta_pixel_id')?.value || null }, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' }));
  router.add('PUT', '/api/platform/site-pixel', P, (ctx) => {
    const id = String(ctx.body?.pixel_id ?? '').trim();
    if (id && !/^\d{10,20}$/.test(id)) throw new HttpError(400, 'El número del píxel son solo dígitos (entre 10 y 20).');
    setSetting(ctx.db, 'meta_pixel_id', id);
    return { meta_pixel_id: id };
  });

  router.add('POST', '/api/public/site/leads', { auth: false }, (ctx) => {
    const b = ctx.body;
    if (b.sitio_web) return { ok: true }; // campo trampa
    if (!limiter.check(ctx.ip)) throw new HttpError(429, 'Recibimos varias solicitudes seguidas. Inténtalo más tarde.');
    limiter.fail(ctx.ip);
    const lead = {
      name: str(b.nombre, 'El nombre', { min: 2, max: 100 }), company: str(b.empresa, 'La empresa', { max: 100, optional: true }) ?? null,
      email: emailField(b.correo), phone: str(b.telefono, 'El teléfono', { max: 30, optional: true }) ?? null,
      message: str(b.mensaje, 'El mensaje', { max: 1000, optional: true }) ?? null, plan: str(b.plan, 'El plan', { max: 40, optional: true }) ?? null,
    };
    ctx.db.prepare('INSERT INTO leads (id, name, company, email, phone, message, plan) VALUES (?,?,?,?,?,?,?)').run(randomUUID(), lead.name, lead.company, lead.email, lead.phone, lead.message, lead.plan);
    leadAutoReply(ctx.db, lead);
    return { ok: true };
  });

  router.add('GET', '/api/platform/leads', P, (ctx) => ({ leads: ctx.db.prepare('SELECT * FROM leads ORDER BY created_at DESC LIMIT 300').all(), statuses: LEAD_STATUS }));

  router.add('PATCH', '/api/platform/leads/:id', P, (ctx) => {
    const l = ctx.db.prepare('SELECT * FROM leads WHERE id = ?').get(ctx.params.id);
    if (!l) throw new HttpError(404, 'La solicitud no existe.');
    const status = ctx.body.status !== undefined ? oneOf(ctx.body.status, LEAD_STATUS, 'El estado') : l.status;
    const note = ctx.body.note !== undefined ? str(ctx.body.note, 'La nota', { max: 1000, optional: true }) ?? null : l.note;
    const orgId = ctx.body.org_id !== undefined ? ctx.body.org_id : l.org_id;
    ctx.db.prepare('UPDATE leads SET status = ?, note = ?, org_id = ? WHERE id = ?').run(status, note, orgId, l.id);
    return { ok: true };
  });
}

// Respuesta automática a quien llena el formulario de contacto: enlace para crear su cuenta de prueba al tiro
// (se activa sola) y aviso a la plataforma con un WhatsApp ya escrito.
function leadAutoReply(db, lead) {
  const plans = trialPlans(db);
  const want = String(lead.plan ?? '').toLowerCase();
  const plan = plans.find((p) => p.key === want || p.name.toLowerCase() === want) ?? plans.find((p) => p.key === 'pyme') ?? plans[0];
  const days = trialSettings(db).days;
  const link = `${appUrl()}/suscribir.html?plan=${encodeURIComponent(plan?.key ?? 'pyme')}&utm_source=formulario`;
  const first = lead.name.split(' ')[0];
  queueMail(db, { to: lead.email, kind: 'aviso', subject: `${first}, tu cuenta de Prevenzo te espera (${days} días gratis)`,
    text: `Hola ${first}:\n\nGracias por escribirnos${lead.company ? ` desde ${lead.company}` : ''}. Recibimos tu mensaje y te respondemos personalmente a la brevedad.\n\nMientras tanto, no tienes que esperar a nadie: crea tu cuenta y queda activa al tiro, con ${days} días gratis y sin tarjeta${plan ? ` (plan ${plan.name})` : ''}:\n${link}\n\nEn 1 minuto puedes registrar hallazgos con foto y GPS, hacer charlas con firma, AST, permisos de trabajo y tener el botón de emergencia para tu equipo.\n\nSi prefieres que te lo mostremos, responde este correo con el día y la hora que te acomoden y lo vemos en 15 minutos por videollamada.\n\nAndrés Flores\nPrevenzo · AFL Solutions` });
  const wa = waLink(lead.phone, `Hola ${first}, soy Andrés de Prevenzo 👋 Recibí tu mensaje en prevenzo.cl. ¿Te muestro la plataforma en 15 minutos? También puedes crear tu cuenta gratis al tiro: ${link}`);
  for (const to of db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
    queueMail(db, { to, kind: 'suscripcion', subject: `📨 Nueva solicitud web: ${lead.company || lead.name}`,
      text: `${lead.name} (${lead.email}${lead.phone ? `, ${lead.phone}` : ''})${lead.company ? ` de ${lead.company}` : ''} escribió en prevenzo.cl.${lead.plan ? `\nPlan de interés: ${lead.plan}` : ''}${lead.message ? `\n\nMensaje:\n${lead.message}` : ''}\n\nYa le respondimos automáticamente con el enlace para crear su cuenta gratis.${wa ? `\n\nWhatsApp con mensaje listo (solo tocas Enviar):\n${wa}` : ''}\n\n${appUrl()}/#/plataforma` });
  }
  const admins = db.prepare('SELECT p.user_id FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((r) => r.user_id);
  import('../lib/webpush.js').then((w) => w.pushToUsers(db, admins, { title: '📨 Nueva solicitud en prevenzo.cl', body: `${lead.company || lead.name}${lead.plan ? ` · ${lead.plan}` : ''}`, url: '/#/plataforma', tag: `lead-${lead.email}` })).catch(() => {});
}
