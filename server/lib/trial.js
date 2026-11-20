// Prueba gratis automática (empresas y asesores): se crea la cuenta al tiro, dura 10 días sin tarjeta,
// avisa por correo, y al terminar pregunta "¿Quieres seguir con Prevenzo?". Al contratar se acepta el
// contrato en línea (Ley 19.799), se inscribe la tarjeta en Flow y la cuenta pasa al plan elegido con
// todo lo registrado. Si no contrata: 15 días en solo lectura, luego suspendida y a los 30 días se elimina
// (queda recuperable para Plataforma).
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.js';
import { getPlan, getPromo, getSetting, listPlans, setSetting } from './plans.js';
import { createCompany } from './platform.js';
import { appUrl, queueMail, sendWelcome } from './accounts.js';
import { TERMS_VERSION, contractBody, draftFromOrg, logEvent, nextNumber, providerData, verifyCodeNew } from './contracts.js';
import { sha256 } from './security.js';
import { applyToOrg, checkCoupon, describeCoupon, savingUf } from './coupons.js';
import { referralCode, referralLink, referralSettings, rewardReferral } from './referrals.js';

export const DEFAULT_TRIAL = { active: true, days: 10, readonly_days: 15, delete_days: 30 };
export function trialSettings(db) {
  let v = {};
  try { v = JSON.parse(getSetting(db, 'trial')?.value ?? '{}'); } catch { v = {}; }
  return { ...DEFAULT_TRIAL, ...v };
}
export const saveTrialSettings = (db, v) => setSetting(db, 'trial', JSON.stringify({ ...trialSettings(db), ...v }));

const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const fmt = (iso) => (iso ? iso.split('-').reverse().join('-') : '');

// Planes que se pueden probar y contratar en línea (todos los públicos con precio, menos "demo").
export const trialPlans = (db) => listPlans(db).filter((p) => p.active && p.key !== 'demo' && p.price_uf > 0);
export const isAdvisorPlan = (p) => p?.key === 'asesor' || /asesor/i.test(p?.audience ?? '');

export function trialInfo(org, today) {
  if (!org?.trial_status) return null;
  const left = org.trial_until ? daysBetween(today, org.trial_until) : null;
  return { status: org.trial_status, until: org.trial_until, days_left: left !== null ? Math.max(0, left) : null, plan: org.trial_plan ?? org.plan, coupon: org.trial_coupon ?? null, converted_at: org.converted_at ?? null };
}

// ───────── Inicio de la prueba ─────────
export function startTrial(db, { plan: planKey, name, email, rut, company, phone, coupon, ip, ua, today, source = null, campaign = null }) {
  const cfg = trialSettings(db);
  if (!cfg.active) throw new HttpError(503, 'Las pruebas gratis están pausadas. Escríbenos a ventas@prevenzo.cl y te activamos una.');
  const plan = trialPlans(db).find((p) => p.key === planKey);
  if (!plan) throw new HttpError(404, 'Ese plan no está disponible para prueba.');
  // Una sola prueba por correo y por RUT.
  if (db.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(email)) throw new HttpError(409, 'Ese correo ya tiene una cuenta en Prevenzo. Inicia sesión o recupera tu contraseña.');
  if (db.prepare('SELECT 1 FROM organizations WHERE rut = ?').get(rut)) throw new HttpError(409, 'Ya existe una cuenta (o una prueba) con ese RUT. Escríbenos a ventas@prevenzo.cl si necesitas otra.');
  let code = null;
  if (coupon) { try { code = checkCoupon(db, coupon, { plan: plan.key, today, email }).code; } catch { code = null; } }
  const until = addDays(today, cfg.days - 1);
  const created = createCompany(db, { name: company || name, rut, adminEmail: email, adminName: name, plan: plan.key, modules: plan.modules, maxSites: plan.max_sites, maxUsers: plan.max_users, contactEmail: email, notes: `Prueba gratis desde prevenzo.cl${phone ? ` · tel. ${phone}` : ''}` });
  const promo = getPromo(db, today);
  db.prepare(`UPDATE organizations SET max_workers = ?, price_uf = ?, discount_pct = ?, billing = 'mensual', billing_email = ?, trial_status = 'prueba', trial_until = ?, trial_plan = ?,
      trial_started = ?, trial_coupon = ?, trial_accept_json = ? WHERE id = ?`)
    .run(plan.max_workers, plan.price_uf, promo.live ? promo.pct : 0, email, until, plan.key, today, code,
      JSON.stringify({ at: new Date().toISOString(), ip, ua: String(ua ?? '').slice(0, 300), terms: TERMS_VERSION, accepted: ['terminos_prueba', 'datos_personales'] }), created.orgId);
  if (phone) db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(phone, created.userId);
  sendWelcome(db, created.userId);
  db.prepare('UPDATE organizations SET signup_source = ?, signup_campaign = ? WHERE id = ?').run(source, campaign, created.orgId);
  const wa = waLink(phone, `Hola ${String(name).split(' ')[0]}, soy Andrés de Prevenzo 👋 Vi que empezaste tu prueba gratis. ¿Te ayudo a dejarla lista? En 15 minutos te muestro lo principal.`);
  const origin = source ? `${source}${campaign ? ` · campaña ${campaign}` : ''}` : 'directo / sin publicidad';
  for (const to of db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
    queueMail(db, { to, kind: 'suscripcion', subject: `${source ? '📣 ' : ''}Nueva prueba gratis ${plan.name}: ${company || name}${source ? ` (desde ${source})` : ''}`, text: `${name} (${email}${phone ? `, ${phone}` : ''}) empezó una prueba gratis del plan ${plan.name}.\n\nEmpresa: ${company || name}\nRUT: ${rut}\nPrueba hasta: ${fmt(until)}\nLlegó por: ${origin}\n\nEscríbele hoy para ayudarle a partir: es el mejor momento para convertirlo en cliente.${wa ? `\n\nWhatsApp con mensaje listo (solo tocas Enviar):\n${wa}` : ''}\n\n${appUrl()}/#/plataforma` });
  }
  // Aviso al celular de la administración de la plataforma (si activó las notificaciones).
  const admins = db.prepare('SELECT p.user_id FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((r) => r.user_id);
  import('./webpush.js').then((w) => w.pushToUsers(db, admins, { title: `🎉 Nueva prueba gratis${source ? ` desde ${source}` : ''}`, body: `${company || name} · plan ${plan.name}`, url: '/#/plataforma', tag: `trial-${created.orgId}` })).catch(() => {});
  return { org_id: created.orgId, user_id: created.userId, until, plan: plan.key };
}

// ───────── Contratar ─────────
export function conversionOptions(db, org, today) {
  const promo = getPromo(db, today);
  const current = getPlan(db, org.trial_plan ?? org.plan);
  const advisor = isAdvisorPlan(current);
  const plans = trialPlans(db).filter((p) => isAdvisorPlan(p) === advisor).map((p) => {
    const price = Math.round(p.price_uf * (1 - (promo.live ? promo.pct : 0) / 100) * 100) / 100;
    const setup = Math.round((p.setup_uf ?? 0) * (1 - (promo.live ? promo.setup_pct ?? 0 : 0) / 100) * 100) / 100;
    return {
      key: p.key, name: p.name, description: p.description, audience: p.audience, list_uf: p.price_uf, monthly_uf: price, setup_uf: setup, setup_list_uf: p.setup_uf ?? 0,
      annual_months: p.annual_months ?? 11, commit_pct: p.commit_pct ?? 5, max_workers: p.max_workers, max_sites: p.max_sites, max_users: p.max_users,
      modes: advisor ? ['mensual'] : ['mensual', 'anual_mensual', 'anual'],
    };
  });
  return { plans, current: current?.key, promo: promo.live ? { pct: promo.pct, setup_pct: promo.setup_pct ?? 0, label: promo.label } : null, coupon: org.trial_coupon, terms_version: TERMS_VERSION };
}

export function convertTrial(db, org, b, { user, ip, ua, now, today, uf = 40000 }) {
  if (!['prueba', 'vencida', 'suspendida'].includes(org.trial_status)) throw new HttpError(409, 'Tu cuenta ya tiene un plan contratado.');
  const opts = conversionOptions(db, org, today);
  const choice = opts.plans.find((p) => p.key === b.plan);
  if (!choice) throw new HttpError(400, 'Elige un plan.');
  const billing = choice.modes.includes(b.billing) ? b.billing : 'mensual';
  if (!b.accept_terms || !b.accept_data || !b.authority) throw new HttpError(400, 'Para contratar debes aceptar el contrato, los términos, el tratamiento de datos y declarar que puedes representar a la empresa.');
  const plan = getPlan(db, choice.key);
  let coupon = null;
  if (b.coupon) coupon = checkCoupon(db, b.coupon, { plan: plan.key, today, billing });
  // Desde cuándo se cobra: si contrata durante la prueba, conserva los días gratis que le quedan.
  const start = org.trial_status === 'prueba' && org.trial_until >= today ? addDays(org.trial_until, 1) : today;
  const promo = getPromo(db, today);
  const client = b.client;
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE organizations SET name = ?, rut = ?, plan = ?, modules = ?, max_workers = ?, max_sites = ?, max_users = ?, price_uf = ?, discount_pct = ?, billing = ?,
        started_on = ?, trial_status = 'convertida', converted_at = ?, billing_status = 'al_dia', active = 1, deleted_at = NULL WHERE id = ?`)
      .run(client.name, client.rut, plan.key, JSON.stringify(plan.modules), plan.max_workers, plan.max_sites, plan.max_users, plan.price_uf, promo.live ? promo.pct : 0, billing, start, now.toISOString(), org.id);
    const fresh = db.prepare('SELECT * FROM organizations WHERE id = ?').get(org.id);
    if (coupon && savingUf(coupon, plan.price_uf, uf) > (promo.live ? plan.price_uf * promo.pct / 100 : 0)) applyToOrg(db, coupon, org.id, { start, source: 'contratación después de la prueba' });
    const provider = providerData(db);
    const data = draftFromOrg(db, db.prepare('SELECT * FROM organizations WHERE id = ?').get(org.id), today);
    data.client = client;
    data.plan.term_months = billing === 'mensual' ? 1 : 12;
    data.plan.setup_discount_pct = Math.max(data.plan.setup_discount_pct ?? 0, coupon?.setup_pct ?? 0);
    if (fresh && coupon) {
      const o2 = db.prepare('SELECT coupon_code FROM organizations WHERE id = ?').get(org.id);
      if (o2.coupon_code === coupon.code) data.plan.coupon = { code: coupon.code, kind: coupon.kind, pct: coupon.pct, amount_clp: coupon.amount_clp, months: coupon.months, offer: describeCoupon(coupon) };
    }
    data.online = true;
    const number = nextNumber(db, today);
    const body = contractBody({ ...data, provider, number });
    const at = now.toISOString();
    const signer = { name: client.rep_name, rut: client.rep_rut, role: b.role || 'Representante', email: user.email, otp_verified: false, method: 'aceptación en línea con sesión iniciada', matches_contract: true };
    const id = randomUUID();
    const bodyHash = sha256(body);
    db.prepare(`INSERT INTO contracts (id, number, org_id, status, data_json, terms_version, provider_json, body_html, body_hash, provider_signer, provider_signed_at, sent_at, signer_json, signed_at, signed_ip, signed_ua, verify_code, final_hash)
      VALUES (?,?,?,'firmado',?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, number, org.id, JSON.stringify(data), TERMS_VERSION, JSON.stringify(provider), body, bodyHash, provider.rep_name, at, at, JSON.stringify(signer), at, ip, String(ua ?? '').slice(0, 300), verifyCodeNew(), sha256([bodyHash, at, JSON.stringify(signer)].join('|')));
    logEvent(db, id, 'creado', 'Contratación al terminar la prueba gratis', ip);
    logEvent(db, id, 'firmado', `${client.rep_name} · aceptación en línea del contrato, Anexo A y Anexo B (usuario ${user.email})`, ip);
    db.exec('COMMIT');
    const setup = Math.round((data.plan.setup_uf ?? 0) * (1 - (data.plan.setup_discount_pct ?? 0) / 100) * 100) / 100;
    for (const to of db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email)) {
      queueMail(db, { to, kind: 'suscripcion', subject: `🎉 ${client.name} contrató el plan ${plan.name}`, text: `${client.name} pasó de la prueba gratis al plan ${plan.name}.\n\nModalidad: ${billing}\nPrimer cobro: ${fmt(start)}\nContrato: ${number}\n\n${appUrl()}/#/cobros` });
    }
    let refText = '';
    try {
      rewardReferral(db, org.id, today);
      if (referralSettings(db).active) { const rc = referralCode(db, org.id); const rs = referralSettings(db); refText = `\n\n🎁 Recomienda Prevenzo y gana: con tu código ${rc}, quien se registre obtiene ${rs.pct}% de descuento por ${rs.months} meses, y tú ganas ${rs.reward_months} mes gratis por cada empresa que contrate.\nTu enlace: ${referralLink(rc)}`; }
    } catch { /* el programa de referidos nunca bloquea la contratación */ }
    queueMail(db, { to: user.email, kind: 'contrato', subject: `¡Bienvenido a Prevenzo ${plan.name}! Contrato ${number}`, text: `Hola ${client.rep_name}:\n\nGracias por contratar Prevenzo. Tu cuenta ya está en el plan ${plan.name} y conserva todo lo que registraste en la prueba.\n\nPlan: ${plan.name}\nModalidad: ${{ mensual: 'Mensual sin permanencia', anual_mensual: 'Anual con pago mensual', anual: 'Anual adelantado' }[billing]}\nPrimer cobro: ${fmt(start)}\nContrato: ${number}\n\nInscribe tu tarjeta para que el cobro sea automático (en la página segura de Flow):\n${appUrl()}/#/config?tab=billing${refText}` });
    return { ok: true, contract: number, start, setup_uf: setup, plan: plan.key, billing };
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ya cerrada */ }
    throw err;
  }
}

// ───────── Ciclo diario: correos y vencimientos ─────────
const MAILS = [
  { key: 'd1', when: (t, s) => daysBetween(s.trial_started, t) >= 1 && daysBetween(s.trial_started, t) <= 2 && daysBetween(t, s.trial_until) > 2, subject: '¿Te ayudo a dejar Prevenzo listo? (15 minutos)',
    text: (o) => `Hola:\n\nSoy Andrés Flores, fundador de Prevenzo. Gracias por probarla.\n\nSi quieres, te acompaño 15 minutos por videollamada para dejar tu cuenta lista: cargamos tus trabajadores, tus obras y hacemos tu primera charla o AST juntos. Sin costo y sin compromiso.\n\nSolo responde este correo con el día y la hora que te acomoden.\n\nY si algo no te funciona o te falta algo, cuéntame: Prevenzo se mejora con lo que nos dicen sus usuarios.\n\nAndrés Flores\nPrevenzo · AFL Solutions\n${appUrl()}` },
  { key: 'd3', when: (t, s) => daysBetween(s.trial_started, t) >= 3 && daysBetween(t, s.trial_until) > 2, subject: '¿Cómo vas con tu prueba de Prevenzo? 👷',
    text: (o, left) => (o.trial_plan === 'asesor'
      ? `Hola:\n\nLlevas unos días probando Prevenzo para asesores. Para sacarle el jugo:\n\n- Agrega a tus clientes en "Mis clientes", con su logo para tus informes.\n- Agenda tus visitas: te avisamos antes de cada una.\n- Registra una visita con hallazgos y firma, y descarga el acta.\n- Usa las charlas listas por rubro y arma una cotización para un cliente.\n\nTe quedan ${left} días de prueba.\n\nEntrar a Prevenzo:\n${appUrl()}`
      : `Hola:\n\nLlevas unos días probando Prevenzo en tu empresa. Para sacarle el jugo:\n\n- Registra un hallazgo con foto desde el celular (con GPS).\n- Haz una charla de 5 minutos con firma de los asistentes.\n- Carga tus trabajadores desde Excel y revisa el semáforo de documentos.\n- Invita a tus supervisores para que registren en terreno.\n\nTe quedan ${left} días de prueba.\n\nEntrar a Prevenzo:\n${appUrl()}`) },
  { key: 'd7', when: (t, s) => daysBetween(t, s.trial_until) <= 2 && daysBetween(t, s.trial_until) >= 1, subject: 'Te quedan pocos días de prueba ⏳',
    text: (o, left) => `Hola:\n\nTu prueba gratis de Prevenzo termina el ${fmt(o.trial_until)} (te quedan ${left} día${left === 1 ? '' : 's'}).\n\nSi te gustó, puedes contratar desde ya y no pierdes nada de lo que registraste: los días gratis que te quedan se respetan.\n\nContratar Prevenzo:\n${appUrl()}/#/config?tab=billing` },
  { key: 'end', when: (t, s) => t > s.trial_until, subject: 'Tu prueba de Prevenzo terminó: ¿quieres seguir?',
    text: (o, _l, cfg) => `Hola:\n\nTerminó tu prueba gratis de Prevenzo. Tus datos están a salvo: durante ${cfg.readonly_days} días puedes verlos y descargarlos.\n\n¿Quieres seguir con Prevenzo? Contrata en un par de minutos y vuelves a registrar al tiro, con todo lo que ya tenías.\n\nContratar Prevenzo:\n${appUrl()}/#/config?tab=billing` },
];

// Enlace de WhatsApp con el mensaje escrito (Chile: +56 9 XXXX XXXX). Lo envía la persona, no el sistema.
export function waLink(phone, text) {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (d.length === 8) d = `569${d}`;
  else if (d.length === 9 && d.startsWith('9')) d = `56${d}`;
  if (!/^569\d{8}$/.test(d)) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

export function trialCycle(db, today) {
  const cfg = trialSettings(db);
  const out = { mails: 0, expired: 0, suspended: 0, deleted: 0 };
  const orgs = db.prepare("SELECT * FROM organizations WHERE trial_status IN ('prueba','vencida','suspendida') AND trial_until IS NOT NULL").all();
  for (const o of orgs) {
    const admins = db.prepare("SELECT email FROM users WHERE org_id = ? AND active = 1 AND role = 'admin_org'").all(o.id).map((u) => u.email);
    const sent = new Set(JSON.parse(o.trial_mails || '[]'));
    const left = Math.max(0, daysBetween(today, o.trial_until));
    for (const m of MAILS) {
      if (sent.has(m.key) || !m.when(today, o)) continue;
      for (const to of admins) queueMail(db, { to, kind: 'aviso', subject: m.subject, text: m.text(o, left, cfg) });
      sent.add(m.key); out.mails += 1;
      if (m.key === 'end') sent.add('d3').add('d7');
    }
    db.prepare('UPDATE organizations SET trial_mails = ? WHERE id = ?').run(JSON.stringify([...sent]), o.id);
    const after = daysBetween(o.trial_until, today); // días desde que terminó
    if (o.trial_status === 'prueba' && after >= 1) { db.prepare("UPDATE organizations SET trial_status = 'vencida' WHERE id = ?").run(o.id); out.expired += 1; }
    if (o.trial_status !== 'suspendida' && after > cfg.readonly_days) {
      db.prepare("UPDATE organizations SET trial_status = 'suspendida' WHERE id = ?").run(o.id); out.suspended += 1;
      for (const to of admins) queueMail(db, { to, kind: 'aviso', subject: 'Tu cuenta de prueba de Prevenzo quedó suspendida', text: `Hola:\n\nComo no se contrató un plan, la cuenta de prueba quedó suspendida. Si quieres seguir, contrata y vuelve todo tal como estaba. Pasados ${cfg.delete_days} días desde el fin de la prueba, la cuenta se elimina.\n\nContratar Prevenzo:\n${appUrl()}/#/config?tab=billing` });
    }
    if (after > cfg.delete_days && !o.deleted_at) {
      db.prepare("UPDATE organizations SET deleted_at = ?, deleted_reason = 'Prueba gratis no contratada', active = 0 WHERE id = ?").run(new Date().toISOString(), o.id);
      db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id = ?)').run(o.id);
      out.deleted += 1;
    }
  }
  return out;
}

export function extendTrial(db, orgId, days, today) {
  const o = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  if (!o) throw new HttpError(404, 'La empresa no existe.');
  if (o.trial_status === 'convertida') throw new HttpError(409, 'Esta empresa ya contrató.');
  const base = o.trial_until && o.trial_until > today ? o.trial_until : today;
  const until = addDays(base, days);
  db.prepare("UPDATE organizations SET trial_status = 'prueba', trial_until = ?, trial_started = COALESCE(trial_started, ?), trial_plan = COALESCE(trial_plan, plan), trial_mails = '[\"d1\",\"d3\"]', active = 1, deleted_at = NULL WHERE id = ?").run(until, today, orgId);
  return { until };
}
