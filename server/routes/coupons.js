// Códigos de descuento (Plataforma) y campaña de bienvenida de prevenzo.cl (pide el correo y envía un código personal).
import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, str } from '../lib/validate.js';
import { createRateLimiter } from '../lib/security.js';
import { queueMail } from '../lib/accounts.js';
import { DEFAULT_WELCOME, SCOPES, campaignState, checkCoupon, couponOut, describeCoupon, getCampaign, listCampaigns, liveCampaigns, normCode, randomCode, welcomeEmail } from '../lib/coupons.js';

const P = { platform: true };
const PUB = { auth: false };
const welcomeIp = createRateLimiter({ max: 6, windowMs: 60 * 60 * 1000 });
const checkIp = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000 });

const num = (v, f, min, max) => { const n = Number(String(v ?? '').replace(',', '.')); if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${f} debe estar entre ${min} y ${max}.`); return n; };
const optInt = (v, f, min, max) => (v === '' || v === null || v === undefined ? null : Math.round(num(v, f, min, max)));

function cleanCoupon(db, b, existing = null) {
  const kind = b.kind === 'clp' ? 'clp' : 'pct';
  const out = {
    description: str(b.description, 'La descripción', { max: 160, optional: true }),
    kind,
    pct: kind === 'pct' ? num(b.pct ?? 0, 'El porcentaje', 0, 100) : 0,
    amount_clp: kind === 'clp' ? Math.round(num(b.amount_clp ?? 0, 'El monto', 0, 100000000)) : 0,
    setup_pct: num(b.setup_pct ?? 0, 'El % de implementación', 0, 100),
    months: optInt(b.months, 'Los meses', 1, 60),
    max_uses: optInt(b.max_uses, 'El máximo de usos', 1, 1000000),
    valid_until: b.valid_until ? (/^\d{4}-\d{2}-\d{2}$/.test(b.valid_until) ? b.valid_until : (() => { throw new HttpError(400, 'La fecha no es válida.'); })()) : null,
    plans_json: Array.isArray(b.plans) && b.plans.length ? JSON.stringify(b.plans.filter((k) => db.prepare('SELECT 1 FROM plans WHERE key = ?').get(k))) : null,
    billing_scope: ['mensual', 'anual'].includes(b.billing_scope) ? b.billing_scope : 'todos',
    active: b.active === undefined ? (existing ? existing.active : 1) : (b.active ? 1 : 0),
  };
  if (!out.pct && !out.amount_clp && !out.setup_pct) throw new HttpError(400, 'El código debe dar algún descuento.');
  return out;
}

export default function register(router) {
  // ───────── Plataforma ─────────
  router.add('GET', '/api/platform/coupons', P, (ctx) => ({
    coupons: ctx.db.prepare("SELECT * FROM coupons WHERE campaign IS NULL ORDER BY created_at DESC").all().map((c) => ({ ...couponOut(c), offer: describeCoupon(c) })),
    campaigns: listCampaigns(ctx.db).map((c) => ({ ...c, state: campaignState(c, ctx.today), offer: describeCoupon(c),
      stats: ctx.db.prepare('SELECT COUNT(*) AS emails, COALESCE(SUM(uses > 0), 0) AS used, COALESCE(SUM(unsubscribed), 0) AS unsub FROM coupons WHERE campaign = ?').get(c.id) })),
    defaults: DEFAULT_WELCOME,
    welcome_recent: ctx.db.prepare("SELECT c.code, c.email, c.uses, c.reminders, c.created_at, c.valid_until, s.name AS campaign_name FROM coupons c LEFT JOIN site_campaigns s ON s.id = c.campaign WHERE c.campaign IS NOT NULL ORDER BY c.created_at DESC LIMIT 50").all(),
    plans: ctx.db.prepare('SELECT key, name FROM plans WHERE active = 1 ORDER BY sort').all(), scopes: SCOPES,
  }));
  router.add('POST', '/api/platform/coupons', P, (ctx) => {
    const code = normCode(ctx.body.code) || randomCode('PZ');
    if (code.length < 4) throw new HttpError(400, 'El código debe tener al menos 4 caracteres.');
    if (ctx.db.prepare('SELECT 1 FROM coupons WHERE code = ?').get(code)) throw new HttpError(409, 'Ese código ya existe.');
    const c = cleanCoupon(ctx.db, ctx.body);
    ctx.db.prepare('INSERT INTO coupons (code, description, kind, pct, amount_clp, setup_pct, months, max_uses, valid_until, plans_json, active, billing_scope) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(code, c.description, c.kind, c.pct, c.amount_clp, c.setup_pct, c.months, c.max_uses, c.valid_until, c.plans_json, c.active, c.billing_scope);
    return new Reply(201, couponOut(ctx.db.prepare('SELECT * FROM coupons WHERE code = ?').get(code)));
  });
  router.add('PUT', '/api/platform/coupons/:code', P, (ctx) => {
    const cur = ctx.db.prepare('SELECT * FROM coupons WHERE code = ?').get(normCode(ctx.params.code));
    if (!cur) throw new HttpError(404, 'El código no existe.');
    const c = ctx.body.only_active !== undefined ? { ...cur, active: ctx.body.only_active ? 1 : 0 } : cleanCoupon(ctx.db, ctx.body, cur);
    ctx.db.prepare('UPDATE coupons SET description = ?, kind = ?, pct = ?, amount_clp = ?, setup_pct = ?, months = ?, max_uses = ?, valid_until = ?, plans_json = ?, active = ?, billing_scope = ? WHERE code = ?')
      .run(c.description, c.kind, c.pct, c.amount_clp, c.setup_pct, c.months, c.max_uses, c.valid_until, c.plans_json, c.active, c.billing_scope ?? 'todos', cur.code);
    return { ok: true };
  });
  const cleanCampaign = (b, cur) => {
    const kind = (b.kind ?? cur.kind) === 'clp' ? 'clp' : 'pct';
    const date = (v, f) => (v ? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : (() => { throw new HttpError(400, `${f} no es válida.`); })()) : null);
    const out = {
      name: str(b.name ?? cur.name, 'El nombre del aviso', { max: 80 }), active: b.active === undefined ? cur.active : Boolean(b.active),
      starts_on: date(b.starts_on !== undefined ? b.starts_on : cur.starts_on, 'La fecha de inicio'), ends_on: date(b.ends_on !== undefined ? b.ends_on : cur.ends_on, 'La fecha de término'),
      title: str(b.title ?? cur.title, 'El título', { max: 80 }), text: str(b.text ?? cur.text, 'El texto', { max: 400 }),
      title_asesor: str(b.title_asesor ?? cur.title_asesor, 'El título para asesores', { max: 80, optional: true }) ?? '', text_asesor: str(b.text_asesor ?? cur.text_asesor, 'El texto para asesores', { max: 400, optional: true }) ?? '',
      audience: ['empresa', 'asesor'].includes(b.audience ?? cur.audience) ? (b.audience ?? cur.audience) : 'todos',
      kind, pct: kind === 'pct' ? num(b.pct ?? cur.pct, 'El porcentaje', 1, 100) : 0, amount_clp: kind === 'clp' ? Math.round(num(b.amount_clp ?? cur.amount_clp, 'El monto', 1000, 100000000)) : 0,
      months: optInt(b.months !== undefined ? b.months : cur.months, 'Los meses', 1, 60), valid_days: Math.round(num(b.valid_days ?? cur.valid_days, 'Los días de validez', 1, 365)),
      plans: Array.isArray(b.plans) ? (b.plans.length ? b.plans : null) : cur.plans ?? null,
      reminder_days: String(b.reminder_days ?? (cur.reminder_days ?? []).join(',')).split(/[,\s]+/).filter(Boolean).map((x) => Math.round(num(x, 'Cada recordatorio', 1, 90))).sort((x, y) => x - y).slice(0, 4),
      delay_seconds: Math.round(num(b.delay_seconds ?? cur.delay_seconds, 'La espera', 0, 120)), reshow_days: Math.round(num(b.reshow_days ?? cur.reshow_days, 'Cada cuántos días', 1, 60)),
    };
    if (out.starts_on && out.ends_on && out.ends_on < out.starts_on) throw new HttpError(400, 'La fecha de término es anterior a la de inicio.');
    let image;
    if (b.image === null) image = null;
    else if (typeof b.image === 'string') {
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(b.image) || b.image.length > 1_500_000) throw new HttpError(400, 'La imagen debe ser JPG, PNG o WebP de menos de 1 MB.');
      image = b.image;
    }
    return { out, image };
  };
  const saveCampaign = (db, id, { out, image }, now) => {
    const { name, active, starts_on: s1, ends_on: e1, ...data } = out;
    db.prepare('UPDATE site_campaigns SET name = ?, active = ?, starts_on = ?, ends_on = ?, data_json = ?, updated_at = ? WHERE id = ?').run(name, active ? 1 : 0, s1, e1, JSON.stringify(data), now, id);
    if (image !== undefined) db.prepare('UPDATE site_campaigns SET image = ? WHERE id = ?').run(image, id);
  };
  router.add('POST', '/api/platform/campaigns', P, (ctx) => {
    const src = ctx.body.copy_from ? getCampaign(ctx.db, ctx.body.copy_from, { withImage: true }) : null;
    const base = src ? { ...src, name: `${src.name} (copia)`, active: false } : { ...DEFAULT_WELCOME, name: 'Nuevo aviso', active: false, starts_on: null, ends_on: null };
    const c = cleanCampaign(ctx.body, base);
    const id = randomUUID();
    const sort = (ctx.db.prepare('SELECT MAX(sort) AS m FROM site_campaigns').get().m ?? 0) + 1;
    ctx.db.prepare("INSERT INTO site_campaigns (id, name, sort, preview_token) VALUES (?,?,?,?)").run(id, c.out.name, sort, randomBytes(12).toString('hex'));
    if (src && c.image === undefined) c.image = src.image ?? null;
    saveCampaign(ctx.db, id, c, ctx.now().toISOString());
    return new Reply(201, getCampaign(ctx.db, id));
  });
  router.add('GET', '/api/platform/campaigns/:id', P, (ctx) => {
    const c = getCampaign(ctx.db, ctx.params.id, { withImage: true });
    if (!c) throw new HttpError(404, 'El aviso no existe.');
    return c;
  });
  router.add('PUT', '/api/platform/campaigns/:id', P, (ctx) => {
    const cur = getCampaign(ctx.db, ctx.params.id);
    if (!cur) throw new HttpError(404, 'El aviso no existe.');
    saveCampaign(ctx.db, cur.id, cleanCampaign(ctx.body, cur), ctx.now().toISOString());
    return getCampaign(ctx.db, cur.id);
  });
  router.add('DELETE', '/api/platform/campaigns/:id', P, (ctx) => {
    const cur = getCampaign(ctx.db, ctx.params.id);
    if (!cur) throw new HttpError(404, 'El aviso no existe.');
    // Si ya entregó códigos, se apaga (los códigos y recordatorios siguen funcionando); si no, se borra.
    if (ctx.db.prepare('SELECT 1 FROM coupons WHERE campaign = ? LIMIT 1').get(cur.id)) {
      ctx.db.prepare('UPDATE site_campaigns SET active = 0 WHERE id = ?').run(cur.id);
      return { ok: true, archived: true };
    }
    ctx.db.prepare('DELETE FROM site_campaigns WHERE id = ?').run(cur.id);
    return { ok: true, deleted: true };
  });

  // ───────── Público ─────────
  // Validar un código al suscribirse (sin revelar a quién pertenece).
  router.add('GET', '/api/public/coupon/:code', PUB, (ctx) => {
    if (!checkIp.check(ctx.ip)) throw new HttpError(429, 'Demasiadas consultas. Espera unos minutos.');
    checkIp.fail(ctx.ip);
    const c = checkCoupon(ctx.db, ctx.params.code, { plan: ctx.query.plan || null, today: ctx.today, billing: ctx.query.billing || null });
    return { code: c.code, kind: c.kind, pct: c.pct, amount_clp: c.amount_clp, setup_pct: c.setup_pct, months: c.months, billing_scope: c.billing_scope, valid_until: c.valid_until, offer: describeCoupon(c), personal: Boolean(c.email) };
  });

  // Avisos de prevenzo.cl: los vigentes (o uno en vista previa con su enlace secreto).
  const pubCampaign = (c) => ({
    id: c.id, title: c.title, text: c.text, title_asesor: c.title_asesor, text_asesor: c.text_asesor, audience: c.audience ?? 'todos',
    image: c.has_image ? `/api/public/site/welcome/${c.id}/img?v=${encodeURIComponent(c.updated_at ?? c.created_at)}` : null,
    offer: describeCoupon({ kind: c.kind, pct: c.pct, amount_clp: c.amount_clp, months: c.months }), valid_days: c.valid_days, delay_seconds: c.delay_seconds, reshow_days: c.reshow_days,
  });
  router.add('GET', '/api/public/site/welcome', PUB, (ctx) => {
    if (ctx.query.aviso && ctx.query.vista) {
      const c = getCampaign(ctx.db, ctx.query.aviso);
      if (!c || c.preview_token !== ctx.query.vista) throw new HttpError(404, 'Vista previa no disponible.');
      return { active: true, preview: true, campaigns: [pubCampaign(c)] };
    }
    const live = liveCampaigns(ctx.db, ctx.today);
    if (!live.length) return { active: false, campaigns: [] };
    return { active: true, campaigns: live.map(pubCampaign), ...pubCampaign(live[0]) };
  });
  router.add('GET', '/api/public/site/welcome/:id/img', PUB, (ctx) => {
    const row = ctx.db.prepare('SELECT image FROM site_campaigns WHERE id = ?').get(String(ctx.params.id));
    const m = String(row?.image ?? '').match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (!m) throw new HttpError(404, 'Sin imagen.');
    return new Reply(200, Buffer.from(m[2], 'base64'), { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=86400' });
  });
  router.add('POST', '/api/public/site/welcome', PUB, (ctx) => {
    const live = liveCampaigns(ctx.db, ctx.today);
    const w = ctx.body.campaign ? live.find((c) => c.id === ctx.body.campaign) : live[0];
    if (!w) throw new HttpError(410, 'Esta promoción ya terminó.');
    if (ctx.body.website) return { ok: true };
    if (!ctx.body.consent) throw new HttpError(400, 'Acepta recibir el código por correo.');
    if (!welcomeIp.check(ctx.ip)) throw new HttpError(429, 'Demasiadas solicitudes. Intenta más tarde.');
    welcomeIp.fail(ctx.ip);
    const mail = emailField(ctx.body.email);
    let c = ctx.db.prepare('SELECT * FROM coupons WHERE campaign = ? AND email = ?').get(w.id, mail);
    if (!c) {
      let code; do { code = randomCode(w.kind === 'clp' ? 'REGALO' : 'BIENVENIDO'); } while (ctx.db.prepare('SELECT 1 FROM coupons WHERE code = ?').get(code));
      const until = new Date(Date.parse(`${ctx.today}T12:00:00Z`) + w.valid_days * 86400000).toISOString().slice(0, 10);
      ctx.db.prepare(`INSERT INTO coupons (code, description, kind, pct, amount_clp, setup_pct, months, max_uses, valid_until, plans_json, active, email, campaign, token)
        VALUES (?,?,?,?,?,0,?,1,?,?,1,?,?,?)`).run(code, `Aviso: ${w.name}`, w.kind, w.pct, w.amount_clp, w.months, until, w.plans ? JSON.stringify(w.plans) : null, mail, w.id, randomBytes(18).toString('hex'));
      c = ctx.db.prepare('SELECT * FROM coupons WHERE code = ?').get(code);
      ctx.db.prepare('INSERT INTO leads (id, name, email, message) VALUES (?, ?, ?, ?)')
        .run(randomUUID(), String(ctx.body.name ?? '').slice(0, 120) || '(sin nombre)', mail, `Pidió código ${code} en el aviso “${w.name}”${ctx.body.audience === 'asesor' ? ' (asesor)' : ''}`);
    }
    const sent = queueMail(ctx.db, { to: mail, kind: 'codigo-bienvenida', ...welcomeEmail(c, w) });
    return { ok: true, sent, campaign: w.id, ref: c.token };
  });
  // Para el aviso en la página: ¿el código ya se usó o venció? (no revela datos personales)
  router.add('GET', '/api/public/site/coupon-status/:code', PUB, (ctx) => {
    const c = ctx.db.prepare('SELECT uses, max_uses, valid_until, active FROM coupons WHERE token = ? OR code = ?').get(String(ctx.params.code).slice(0, 80), normCode(ctx.params.code));
    if (!c) return { valid: false };
    return { valid: Boolean(c.active) && (!c.max_uses || c.uses < c.max_uses) && (!c.valid_until || c.valid_until >= ctx.today), valid_until: c.valid_until };
  });
  router.add('GET', '/api/public/site/coupon-unsub/:token', PUB, (ctx) => {
    ctx.db.prepare('UPDATE coupons SET unsubscribed = 1 WHERE token = ?').run(String(ctx.params.token));
    return new Reply(200, '<!doctype html><meta charset="utf-8"><title>Prevenzo</title><body style="font:16px system-ui;padding:40px;text-align:center"><h1>Listo</h1><p>No te enviaremos más recordatorios de este código.</p><p><a href="https://prevenzo.cl">Volver a prevenzo.cl</a></p>', { 'Content-Type': 'text/html; charset=utf-8' });
  });
}
