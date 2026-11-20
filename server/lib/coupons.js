// Códigos de descuento: porcentaje o monto fijo en pesos sobre la mensualidad (por N meses o permanente),
// porcentaje sobre la implementación, vencimiento, cupo de usos y planes permitidos.
// No se suman con la promoción de lanzamiento: se aplica el que más ahorra.
import { randomBytes } from 'node:crypto';
import { HttpError } from './http.js';
import { getSetting } from './plans.js';
import { appUrl, queueMail } from './accounts.js';
import { emailLayout, codeBox, toneFor, button as mailButton } from './mail-template.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));

export const normCode = (c) => String(c ?? '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;

export function couponOut(c) {
  if (!c) return null;
  return { ...c, active: Boolean(c.active), unsubscribed: Boolean(c.unsubscribed), plans: c.plans_json ? JSON.parse(c.plans_json) : null, plans_json: undefined, token: undefined };
}

export const SCOPES = { todos: 'Mensual y anual', mensual: 'Solo planes mensuales', anual: 'Solo planes anuales (anual o anual con pago mensual)' };
const scopeOk = (scope, billing) => !billing || !scope || scope === 'todos' || (scope === 'anual' ? billing !== 'mensual' : billing === 'mensual');

export function checkCoupon(db, code, { plan = null, today, email = null, billing = null }) {
  const c = couponOut(db.prepare('SELECT * FROM coupons WHERE code = ?').get(normCode(code)));
  if (!c || !c.active) throw new HttpError(404, 'El código de descuento no existe o ya no está disponible.');
  if (c.valid_until && c.valid_until < today) throw new HttpError(410, 'El código de descuento venció.');
  if (c.max_uses && c.uses >= c.max_uses) throw new HttpError(410, 'El código de descuento ya fue usado.');
  if (plan && c.plans && !c.plans.includes(plan)) throw new HttpError(400, 'El código de descuento no aplica a este plan.');
  if (!scopeOk(c.billing_scope, billing)) throw new HttpError(400, c.billing_scope === 'anual' ? 'Este código es solo para planes anuales.' : 'Este código es solo para planes mensuales.');
  if (c.email && email && c.email !== String(email).toLowerCase()) throw new HttpError(400, 'Este código es personal: úsalo con el mismo correo con que lo pediste.');
  return c;
}

export const describeCoupon = (c) => [
  c.kind === 'clp' && c.amount_clp ? `${clp(c.amount_clp)} de descuento en la mensualidad` : c.pct ? `${c.pct}% de descuento en la mensualidad` : '',
  (c.kind === 'clp' ? c.amount_clp : c.pct) && c.months ? `por ${c.months} ${c.months === 1 ? 'mes' : 'meses'}` : '',
  c.setup_pct ? `${c.setup_pct}% en la implementación` : '',
  c.billing_scope === 'anual' ? '(planes anuales)' : c.billing_scope === 'mensual' ? '(planes mensuales)' : '',
].filter(Boolean).join(' ').replace(' por', ' por').replace(/ (\d+% en la implementación)/, ' y $1');

export function redeem(db, code, orgId, source) {
  db.prepare('UPDATE coupons SET uses = uses + 1 WHERE code = ?').run(normCode(code));
  db.prepare('INSERT INTO coupon_redemptions (code, org_id, source) VALUES (?,?,?)').run(normCode(code), orgId, source);
}

// Deja el código aplicado en la empresa (vence solo en discount_until) y cuenta el uso.
export function applyToOrg(db, c, orgId, { start, source }) {
  db.prepare('UPDATE organizations SET coupon_code = ?, coupon_pct = ?, discount_clp = ?, discount_until = ? WHERE id = ?')
    .run(c.code, c.kind === 'pct' ? c.pct || 0 : 0, c.kind === 'clp' ? c.amount_clp || 0 : 0, untilFrom(start, c.months), orgId);
  redeem(db, c.code, orgId, source);
}

// Aplicar un código a una empresa que ya es cliente (desde Plan y pagos o desde Cobros).
// Si el cobro del período actual ya se emitió, el descuento parte en el próximo período.
export function applyLater(db, org, code, { today, currentPeriod, byPlatform = false }) {
  const active = org.coupon_code && (!org.discount_until || org.discount_until > today);
  if (active && !byPlatform) throw new HttpError(409, `Ya tienes el código ${org.coupon_code} vigente${org.discount_until ? ` hasta el ${org.discount_until.split('-').reverse().join('-')}` : ''}. Los códigos no se suman.`);
  const c = checkCoupon(db, code, { plan: org.plan, today, billing: org.billing });
  if (db.prepare('SELECT 1 FROM coupon_redemptions WHERE code = ? AND org_id = ?').get(c.code, org.id)) throw new HttpError(409, 'Este código ya se usó en tu cuenta.');
  if (c.email && !byPlatform) {
    const mails = new Set([org.billing_email, org.contact_email, ...db.prepare('SELECT email FROM users WHERE org_id = ? AND active = 1').all(org.id).map((u) => u.email)].filter(Boolean).map((m) => m.toLowerCase()));
    if (!mails.has(c.email)) throw new HttpError(400, 'Este código es personal: se pidió con otro correo. Agrega ese correo como correo de cobro o escríbenos.');
  }
  if (!(c.pct > 0) && !(c.amount_clp > 0)) throw new HttpError(400, 'Este código es solo para la implementación y tu cuenta ya está implementada.');
  let start = today;
  if (org.started_on && org.started_on > today) start = org.started_on; // aún en prueba: rige desde el primer cobro
  else if (org.started_on) {
    const per = currentPeriod(org, today);
    const billed = per && db.prepare("SELECT 1 FROM invoices WHERE org_id = ? AND period = ? AND kind IN ('mensualidad','anualidad') AND status <> 'anulado'").get(org.id, per.key);
    start = per ? (billed ? untilFrom(per.start, org.billing === 'anual' ? 12 : 1) : per.start) : today;
  }
  applyToOrg(db, c, org.id, { start, source: byPlatform ? 'aplicado por Prevenzo' : 'ingresado por el cliente' });
  return { code: c.code, offer: describeCoupon(c), from: start, until: untilFrom(start, c.months) };
}

export const untilFrom = (start, months) => {
  if (!months) return null;
  const d = new Date(`${start}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
};

// Lo que ahorra el cliente en la primera mensualidad con cada opción (para elegir la mejor).
export const savingUf = ({ kind, pct, amount_clp: amount }, priceUf, uf) => (kind === 'clp' ? Math.min(priceUf, (amount || 0) / uf) : priceUf * ((pct || 0) / 100));

export function randomCode(prefix = 'PZ') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = randomBytes(6);
  return `${prefix}-${[...b].map((x) => chars[x % chars.length]).join('')}`;
}

// ───────── Campaña de bienvenida (ventana emergente en prevenzo.cl) ─────────
export const DEFAULT_WELCOME = {
  active: false,
  title: '¡Atenti la jugada con su APR! ⚡',
  text: 'Estimado usuario: no se haga el Larry 👀. Por ser de los primeros, tiene un código de descuento esperándolo 💎. Nos falta un puro detalle en su sistema y quedamos ready pa\' la foto 🚀. Deje su correo, le mandamos el código al tiro y se evita el manso atado.',
  title_asesor: '¡Oiga, asesor! Su código lo espera ⚡',
  text_asesor: 'Estimado APR: ya no ande con la carpeta bajo el brazo 👀. Por ser de los primeros, tiene un código de descuento para el plan Asesor 💎. Deje su correo y se lo mandamos al tiro: sus clientes, sus visitas y sus informes, ready pa\' la foto 🚀.',
  image: null,
  kind: 'pct', pct: 15, amount_clp: 0, months: 3, valid_days: 30, plans: null, reminder_days: [3, 7], delay_seconds: 6, reshow_days: 3,
};
// ───────── Avisos de la página (varios, cada uno con su imagen y fechas) ─────────
export const CAMPAIGN_FIELDS = ['title', 'text', 'title_asesor', 'text_asesor', 'kind', 'pct', 'amount_clp', 'months', 'valid_days', 'plans', 'reminder_days', 'delay_seconds', 'reshow_days', 'audience'];

// La primera versión guardaba un único aviso en la configuración: se pasa a la tabla una sola vez.
function migrateLegacy(db) {
  if (db.prepare('SELECT 1 FROM site_campaigns LIMIT 1').get()) return;
  const s = getSetting(db, 'welcome_campaign');
  if (!s) return;
  let v = {};
  try { v = JSON.parse(s.value); } catch { v = {}; }
  const { active, image, ...data } = { ...DEFAULT_WELCOME, ...v };
  db.prepare('INSERT OR IGNORE INTO site_campaigns (id, name, active, data_json, image, preview_token) VALUES (?,?,?,?,?,?)')
    .run('bienvenida', 'Bienvenida primeros usuarios', active ? 1 : 0, JSON.stringify(data), image ?? null, randomBytes(12).toString('hex'));
}

export function campaignOut(row, { withImage = false } = {}) {
  if (!row) return null;
  let data = {};
  try { data = JSON.parse(row.data_json || '{}'); } catch { data = {}; }
  const { active: _a, image: _i, ...defs } = DEFAULT_WELCOME;
  return {
    ...defs, ...data, id: row.id, name: row.name, active: Boolean(row.active), starts_on: row.starts_on, ends_on: row.ends_on, sort: row.sort,
    has_image: Boolean(row.image), image: withImage ? row.image : undefined, preview_token: row.preview_token, created_at: row.created_at, updated_at: row.updated_at,
  };
}
export function campaignState(c, today) {
  if (!c.active) return 'apagado';
  if (c.starts_on && c.starts_on > today) return 'programado';
  if (c.ends_on && c.ends_on < today) return 'terminado';
  return 'activo';
}
export function listCampaigns(db) {
  migrateLegacy(db);
  return db.prepare('SELECT * FROM site_campaigns ORDER BY sort, created_at').all().map((r) => campaignOut(r));
}
export function getCampaign(db, id, opts) {
  migrateLegacy(db);
  return campaignOut(db.prepare('SELECT * FROM site_campaigns WHERE id = ?').get(String(id ?? '')), opts);
}
export const liveCampaigns = (db, today) => listCampaigns(db).filter((c) => campaignState(c, today) === 'activo');

// Compatibilidad: el primer aviso vigente (o los valores por defecto).
export function welcomeCampaign(db, today = new Date().toISOString().slice(0, 10)) {
  return liveCampaigns(db, today)[0] ?? { ...DEFAULT_WELCOME, id: null };
}

export function welcomeEmail(c, campaign, { reminder = 0 } = {}) {
  const signup = `${appUrl()}/suscribir.html?codigo=${encodeURIComponent(c.code)}#asesor`;
  const unsub = `${appUrl()}/api/public/site/coupon-unsub/${c.token}`;
  const offer = describeCoupon(c);
  const subject = reminder ? `Tu código ${c.code} sigue esperándote${c.valid_until ? ` (vence el ${c.valid_until.split('-').reverse().join('-')})` : ''}` : `Tu código de descuento Prevenzo: ${c.code}`;
  const text = `${reminder ? 'Hola de nuevo:\n\nTodavía no usas tu código de descuento.' : `¡Hola!\n\n${campaign.title}`}\n\nTu código: ${c.code}\nBeneficio: ${offer}.${c.valid_until ? `\nVálido hasta el ${c.valid_until.split('-').reverse().join('-')}.` : ''}\n\nÚsalo al suscribirte en línea (plan Asesor, 14 días gratis): ${signup}\nO si eres empresa, respóndenos este correo y lo aplicamos en tu contrato.\n\nPrevenzo · prevención que se ve\n\nSi no quieres recibir más recordatorios: ${unsub}`;
  const until = c.valid_until ? c.valid_until.split('-').reverse().join('-') : null;
  const html = emailLayout({
    title: reminder ? 'Tu código sigue esperándote ⏳' : campaign.title, tone: toneFor('codigo-bienvenida'),
    intro: reminder ? 'Todavía no usas tu código de descuento.' : 'Gracias por tu interés en Prevenzo. Este es tu código personal:',
    body: `${codeBox(c.code, 'Tu código de descuento')}
<p style="text-align:center;margin:6px 0 0;font-size:16px"><b>${esc(offer)}</b>${until ? `<br><span style="color:#5b6b66;font-size:14px">Válido hasta el ${until}</span>` : ''}</p>
${mailButton(signup, 'Usar mi código')}
<p style="font-size:14px;color:#5b6b66;text-align:center">¿Eres empresa? Responde este correo y lo aplicamos en tu contrato.<br>¿Ya eres cliente? Ingrésalo en Configuración → Plan y pagos.</p>`,
    footer: `¿No quieres más recordatorios? <a href="${unsub}" style="color:#5b6b66">Darte de baja</a>.`,
  });
  return { subject, text, html };
}

// Recordatorios de códigos pedidos en los avisos y no usados (una vez por cada día configurado en su aviso).
export function welcomeReminders(db, today) {
  let n = 0;
  const cache = new Map();
  for (const c of db.prepare("SELECT * FROM coupons WHERE campaign IS NOT NULL AND email IS NOT NULL AND uses = 0 AND unsubscribed = 0 AND active = 1 AND (valid_until IS NULL OR valid_until >= ?)").all(today)) {
    if (!cache.has(c.campaign)) cache.set(c.campaign, getCampaign(db, c.campaign) ?? { ...DEFAULT_WELCOME });
    const campaign = cache.get(c.campaign);
    const days = campaign.reminder_days ?? [];
    const age = Math.floor((Date.parse(`${today}T12:00:00Z`) - Date.parse(c.created_at)) / 86400000);
    const due = days.filter((d) => age >= d).length;
    if (due > c.reminders) {
      const m = welcomeEmail(c, campaign, { reminder: due });
      queueMail(db, { to: c.email, kind: 'codigo-recordatorio', ...m });
      db.prepare('UPDATE coupons SET reminders = ? WHERE code = ?').run(due, c.code);
      n += 1;
    }
  }
  return n;
}
