// Programa de referidos: cada empresa cliente tiene su código personal (REF-…).
// Quien se registra con ese código recibe un descuento; cuando contrata, la empresa que lo recomendó
// gana un mes gratis (código de 100 % por 1 mes, aplicado solo si no tiene otro descuento vigente).
import { getSetting, setSetting } from './plans.js';
import { appUrl, queueMail } from './accounts.js';
import { applyLater, describeCoupon, randomCode } from './coupons.js';
import { currentPeriod } from './billing.js';

export const DEFAULT_REFERRALS = { active: true, pct: 20, months: 3, reward_pct: 100, reward_months: 1 };

export function referralSettings(db) {
  let v = {};
  try { v = JSON.parse(getSetting(db, 'referrals')?.value || '{}'); } catch { v = {}; }
  return { ...DEFAULT_REFERRALS, ...v };
}
export const saveReferralSettings = (db, v) => setSetting(db, 'referrals', JSON.stringify({ ...referralSettings(db), ...v }));

export function ensureReferralTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS referral_codes (
    org_id TEXT PRIMARY KEY REFERENCES organizations(id),
    code TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE IF NOT EXISTS referral_rewards (
    referred_org TEXT PRIMARY KEY REFERENCES organizations(id),
    referrer_org TEXT NOT NULL REFERENCES organizations(id),
    code TEXT NOT NULL,
    reward_code TEXT NOT NULL,
    applied INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );`);
}

export const referralLink = (code) => `${appUrl()}/suscribir.html?codigo=${encodeURIComponent(code)}&utm_source=referido&utm_campaign=${encodeURIComponent(code)}`;

// Código personal de la empresa (se crea la primera vez). También queda como cupón para que el registro lo acepte.
export function referralCode(db, orgId) {
  ensureReferralTables(db);
  const cfg = referralSettings(db);
  const row = db.prepare('SELECT code FROM referral_codes WHERE org_id = ?').get(orgId);
  if (row) {
    // Mantiene el beneficio al día con la configuración y lo reactiva si el programa está activo.
    db.prepare('UPDATE coupons SET pct = ?, months = ?, active = ? WHERE code = ?').run(cfg.pct, cfg.months, cfg.active ? 1 : 0, row.code);
    return row.code;
  }
  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId);
  let code;
  do { code = randomCode('REF'); } while (db.prepare('SELECT 1 FROM coupons WHERE code = ?').get(code));
  db.prepare("INSERT INTO coupons (code, description, kind, pct, months, active) VALUES (?,?,'pct',?,?,?)")
    .run(code, `Referido de ${org?.name ?? orgId}`, cfg.pct, cfg.months, cfg.active ? 1 : 0);
  db.prepare('INSERT INTO referral_codes (org_id, code) VALUES (?,?)').run(orgId, code);
  return code;
}

export function referralStatus(db, orgId) {
  ensureReferralTables(db);
  const cfg = referralSettings(db);
  const code = referralCode(db, orgId);
  const referred = db.prepare(`SELECT o.name, o.trial_status, o.created_at FROM organizations o
    WHERE o.id <> ? AND (o.trial_coupon = ? OR o.coupon_code = ?) ORDER BY o.created_at DESC`).all(orgId, code, code);
  const rewards = db.prepare('SELECT reward_code, applied, at FROM referral_rewards WHERE referrer_org = ? ORDER BY at DESC').all(orgId);
  return {
    active: cfg.active, code, link: referralLink(code),
    offer: `${cfg.pct}% de descuento por ${cfg.months} ${cfg.months === 1 ? 'mes' : 'meses'}`,
    reward: cfg.reward_pct >= 100 ? `${cfg.reward_months} ${cfg.reward_months === 1 ? 'mes gratis' : 'meses gratis'}` : `${cfg.reward_pct}% por ${cfg.reward_months} ${cfg.reward_months === 1 ? 'mes' : 'meses'}`,
    referred: referred.map((r) => ({ name: r.name, status: r.trial_status === 'convertida' ? 'cliente' : r.trial_status === 'prueba' ? 'en prueba' : 'registrado', at: r.created_at })),
    rewards,
  };
}

// Se llama cuando una empresa contrata: si llegó con un código de referido, premia a quien la recomendó.
export function rewardReferral(db, referredOrgId, today) {
  ensureReferralTables(db);
  const cfg = referralSettings(db);
  if (!cfg.active) return null;
  if (db.prepare('SELECT 1 FROM referral_rewards WHERE referred_org = ?').get(referredOrgId)) return null;
  const o = db.prepare('SELECT id, name, rut, trial_coupon, coupon_code FROM organizations WHERE id = ?').get(referredOrgId);
  if (!o) return null;
  const ref = db.prepare('SELECT org_id, code FROM referral_codes WHERE code IN (?, ?)').get(o.trial_coupon ?? '', o.coupon_code ?? '');
  if (!ref || ref.org_id === o.id) return null;
  const referrer = db.prepare('SELECT * FROM organizations WHERE id = ?').get(ref.org_id);
  if (!referrer || referrer.deleted_at || (referrer.rut && o.rut && referrer.rut === o.rut)) return null; // no vale recomendarse a sí mismo
  let reward;
  do { reward = randomCode('GRACIAS'); } while (db.prepare('SELECT 1 FROM coupons WHERE code = ?').get(reward));
  db.prepare("INSERT INTO coupons (code, description, kind, pct, months, max_uses, active) VALUES (?,?,'pct',?,?,1,1)")
    .run(reward, `Premio por recomendar a ${o.name}`, cfg.reward_pct, cfg.reward_months);
  let applied = false;
  const active = referrer.coupon_code && (!referrer.discount_until || referrer.discount_until > today);
  if (!active) {
    try {
      applyLater(db, referrer, reward, { today, currentPeriod, byPlatform: true });
      applied = true;
    } catch { applied = false; }
  }
  db.prepare('INSERT INTO referral_rewards (referred_org, referrer_org, code, reward_code, applied) VALUES (?,?,?,?,?)').run(o.id, referrer.id, ref.code, reward, applied ? 1 : 0);
  const c = db.prepare('SELECT * FROM coupons WHERE code = ?').get(reward);
  const offer = describeCoupon(c);
  const admins = db.prepare("SELECT email FROM users WHERE org_id = ? AND active = 1 AND role = 'admin_org'").all(referrer.id).map((u) => u.email);
  for (const to of admins) {
    queueMail(db, { to, kind: 'aviso', subject: `🎁 ¡Gracias por recomendar Prevenzo! Ganaste ${offer}`, text: `Hola:\n\n${o.name} contrató Prevenzo con tu código de referido ${ref.code}. ¡Gracias por recomendarnos!\n\nTu premio: ${offer}.\n${applied ? 'Ya quedó aplicado en tu cuenta: se descuenta en tu próximo cobro.' : `Tu código de premio es ${reward}. Como ya tienes un descuento vigente, ingrésalo en "Plan y pagos" cuando ese descuento termine.`}\n\nSigue recomendando: cada empresa que contrate con tu código te da otro premio.\nTu enlace: ${referralLink(ref.code)}\n\n${appUrl()}/#/config?tab=billing` });
  }
  for (const to of db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
    queueMail(db, { to, kind: 'suscripcion', subject: `🤝 Referido convertido: ${o.name} (recomendado por ${referrer.name})`, text: `${o.name} contrató con el código de referido ${ref.code} de ${referrer.name}.\n\nPremio para ${referrer.name}: ${offer} (${applied ? 'aplicado automáticamente' : `código ${reward} enviado por correo`}).\n\n${appUrl()}/#/plataforma` });
  }
  return { referrer: referrer.id, reward, applied };
}
