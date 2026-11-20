// Plataforma → Contratos: borrador, envío a firma (firma del Proveedor), firma en línea del Cliente
// con verificación por código al correo, rechazo, anulación, constancia y verificación pública.
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { createRateLimiter } from '../lib/security.js';
import { checkSignature } from '../lib/uploads.js';
import { isValidRut, normalizeRut } from '../lib/rut.js';
import { appUrl, platformMail, queueMail } from '../lib/accounts.js';
import { invoiceSetup } from '../lib/billing.js';
import { applyToOrg, checkCoupon, describeCoupon } from '../lib/coupons.js';
import {
  DEFAULT_PROVIDER, LINK_DAYS, OTP_MINUTES, STATUS, TERMS_VERSION, cleanContractData, contractBody, contractPage, draftFromOrg, logEvent,
  missingForSend, newToken, nextNumber, otpCode, providerData, randomUUID, rowOut, saveProvider, sha256, verifyCodeNew,
} from '../lib/contracts.js';

const P = { platform: true };
const PUB = { auth: false };
const otpLimiter = createRateLimiter({ max: 5, windowMs: 60 * 60 * 1000 });
const signLimiter = createRateLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
const isRut = (v) => isValidRut(normalizeRut(v) ?? '');

function load(db, id) {
  const r = db.prepare('SELECT c.*, o.name AS org_name FROM contracts c LEFT JOIN organizations o ON o.id = c.org_id WHERE c.id = ?').get(id);
  if (!r) throw new HttpError(404, 'El contrato no existe.');
  return r;
}
function byToken(ctx) {
  const r = ctx.db.prepare('SELECT * FROM contracts WHERE token_hash = ?').get(sha256(String(ctx.params.token)));
  if (!r) throw new HttpError(404, 'El enlace no es válido. Pide uno nuevo a quien te lo envió.');
  if (r.status === 'enviado' && r.expires_at < ctx.now().toISOString()) {
    ctx.db.prepare("UPDATE contracts SET status = 'vencido', updated_at = ? WHERE id = ?").run(ctx.now().toISOString(), r.id);
    logEvent(ctx.db, r.id, 'vencido');
    r.status = 'vencido';
  }
  return r;
}
const html = (body) => new Reply(200, body, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'" });
const maskEmail = (e) => String(e).replace(/^(.)(.*)(.@.*)$/, (_, a, b, c) => `${a}${'•'.repeat(Math.min(6, b.length))}${c}`);

function sendSignedCopies(db, row) {
  const data = JSON.parse(row.data_json);
  const provider = JSON.parse(row.provider_json);
  const signer = JSON.parse(row.signer_json);
  const text = `El contrato ${row.number} entre ${provider.name} y ${data.client.name} quedó firmado electrónicamente por ambas partes.\n\nCódigo de verificación: ${row.verify_code}\nHuella del documento: ${row.final_hash}\n\nVer y descargar el contrato firmado: ${appUrl()}/firmar.html#v=${row.verify_code}\n\nPrevenzo`;
  for (const to of new Set([signer.email, provider.email].filter(Boolean))) queueMail(db, { to, kind: 'contrato', subject: `Contrato ${row.number} firmado · Prevenzo`, text });
}

export default function register(router) {
  // ───────── Plataforma ─────────
  router.add('GET', '/api/platform/contracts', P, (ctx) => ({
    contracts: ctx.db.prepare('SELECT c.*, o.name AS org_name FROM contracts c LEFT JOIN organizations o ON o.id = c.org_id ORDER BY c.created_at DESC').all().map(rowOut),
    provider: providerData(ctx.db), status: STATUS, terms_version: TERMS_VERSION, mail: Boolean(platformMail()),
    orgs: ctx.db.prepare('SELECT id, name, rut FROM organizations WHERE is_platform = 0 ORDER BY name').all(),
  }));

  router.add('PUT', '/api/platform/contracts/provider', P, (ctx) => {
    const b = ctx.body;
    const v = Object.fromEntries(Object.keys(DEFAULT_PROVIDER).map((k) => [k, String(b[k] ?? '').trim().slice(0, 240)]));
    if (v.rut && !isRut(v.rut)) throw new HttpError(400, 'El RUT del Proveedor no es válido.');
    if (v.rep_rut && !isRut(v.rep_rut)) throw new HttpError(400, 'El RUT del representante no es válido.');
    if (v.rut) v.rut = normalizeRut(v.rut);
    if (v.rep_rut) v.rep_rut = normalizeRut(v.rep_rut);
    saveProvider(ctx.db, v);
    return { provider: v };
  });

  router.add('POST', '/api/platform/contracts', P, (ctx) => {
    const org = ctx.body.org_id ? ctx.db.prepare('SELECT * FROM organizations WHERE id = ? AND is_platform = 0').get(ctx.body.org_id) : null;
    if (ctx.body.org_id && !org) throw new HttpError(400, 'La empresa no existe.');
    const id = randomUUID();
    const number = nextNumber(ctx.db, ctx.today);
    ctx.db.prepare('INSERT INTO contracts (id, number, org_id, data_json, terms_version, created_by) VALUES (?,?,?,?,?,?)')
      .run(id, number, org?.id ?? null, JSON.stringify(draftFromOrg(ctx.db, org, ctx.today)), TERMS_VERSION, ctx.user.id);
    logEvent(ctx.db, id, 'creado', org ? org.name : null);
    return new Reply(201, rowOut(load(ctx.db, id)));
  });

  router.add('GET', '/api/platform/contracts/:id', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    return { ...rowOut(r), missing: r.status === 'borrador' ? missingForSend(JSON.parse(r.data_json), providerData(ctx.db), { isRut }) : [],
      events: ctx.db.prepare('SELECT event, detail, ip, at FROM contract_events WHERE contract_id = ? ORDER BY id').all(r.id) };
  });

  router.add('PUT', '/api/platform/contracts/:id', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    if (r.status !== 'borrador') throw new HttpError(409, 'Solo se edita un borrador. Para cambiar un contrato enviado, anúlalo y crea uno nuevo.');
    const data = cleanContractData(ctx.body);
    // Código de descuento: se valida y se fijan sus condiciones en el contrato.
    if (data.plan.coupon_code) {
      const cp = checkCoupon(ctx.db, data.plan.coupon_code, { plan: data.plan.key || null, today: ctx.today, billing: data.plan.billing });
      data.plan.coupon_code = cp.code;
      data.plan.coupon = { code: cp.code, kind: cp.kind, pct: cp.pct, amount_clp: cp.amount_clp, months: cp.months, setup_pct: cp.setup_pct, offer: describeCoupon(cp) };
      if (cp.setup_pct > (data.plan.setup_discount_pct ?? 0)) data.plan.setup_discount_pct = cp.setup_pct;
    } else data.plan.coupon = null;
    for (const k of ['rut', 'rep_rut']) if (data.client[k] && isRut(data.client[k])) data.client[k] = normalizeRut(data.client[k]);
    ctx.db.prepare('UPDATE contracts SET data_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), ctx.now().toISOString(), r.id);
    logEvent(ctx.db, r.id, 'editado');
    return { ...rowOut(load(ctx.db, r.id)), missing: missingForSend(data, providerData(ctx.db), { isRut }) };
  });

  // Vista del contrato (borrador o firmado) para revisar, imprimir o guardar en PDF.
  router.add('GET', '/api/platform/contracts/:id/view', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    return html(contractPage(ctx.db, r, { draftNote: r.status === 'borrador' ? 'Borrador: así lo verá el cliente. Revísalo con tu abogado antes del primer uso.' : null }));
  });

  // El Proveedor firma y se congela el texto: desde aquí no se puede editar.
  router.add('POST', '/api/platform/contracts/:id/send', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    if (!['borrador'].includes(r.status)) throw new HttpError(409, 'Este contrato ya fue enviado.');
    const data = JSON.parse(r.data_json);
    const provider = providerData(ctx.db);
    const miss = missingForSend(data, provider, { isRut });
    if (miss.length) throw new HttpError(400, `Falta completar: ${miss.join(', ')}.`);
    const sig = checkSignature(ctx.body.signature);
    const signerName = String(ctx.body.signer_name || provider.rep_name).trim().slice(0, 160);
    const body = contractBody({ ...data, provider, number: r.number });
    const token = newToken();
    const now = ctx.now();
    tx(ctx.db, () => {
      ctx.db.prepare(`UPDATE contracts SET status = 'enviado', provider_json = ?, body_html = ?, body_hash = ?, terms_version = ?, provider_sig = ?, provider_signer = ?,
          provider_signed_at = ?, token_hash = ?, sent_at = ?, expires_at = ?, updated_at = ? WHERE id = ?`)
        .run(JSON.stringify(provider), body, sha256(body), TERMS_VERSION, sig, signerName, now.toISOString(), sha256(token), now.toISOString(), new Date(now.getTime() + LINK_DAYS * 86400000).toISOString(), now.toISOString(), r.id);
      logEvent(ctx.db, r.id, 'enviado', signerName, ctx.ip);
    });
    const link = `${appUrl()}/firmar.html#${token}`;
    let emailed = false;
    if (ctx.body.email !== false) {
      emailed = queueMail(ctx.db, {
        to: data.client.rep_email, kind: 'contrato', subject: `Contrato ${r.number} para firma · Prevenzo`,
        text: `Hola ${data.client.rep_name}:\n\n${provider.name} te envía el contrato de suscripción a Prevenzo de ${data.client.name} (${r.number}) para que lo revises y lo firmes en línea.\n\nAbrir y firmar: ${link}\n\nPara firmar te enviaremos un código de verificación a este correo. El enlace vence en ${LINK_DAYS} días.\n\nPrevenzo`,
      });
    }
    return { link, emailed, expires_at: new Date(now.getTime() + LINK_DAYS * 86400000).toISOString() };
  });

  // Nuevo enlace (si venció o se perdió). El texto firmado por el Proveedor no cambia.
  router.add('POST', '/api/platform/contracts/:id/relink', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    if (!['enviado', 'vencido'].includes(r.status)) throw new HttpError(409, 'Solo se renueva el enlace de un contrato enviado o vencido.');
    const token = newToken();
    const exp = new Date(ctx.now().getTime() + LINK_DAYS * 86400000).toISOString();
    ctx.db.prepare("UPDATE contracts SET status = 'enviado', token_hash = ?, expires_at = ?, otp_hash = NULL, otp_attempts = 0, updated_at = ? WHERE id = ?").run(sha256(token), exp, ctx.now().toISOString(), r.id);
    logEvent(ctx.db, r.id, 'reenviado', null, ctx.ip);
    return { link: `${appUrl()}/firmar.html#${token}`, expires_at: exp };
  });

  router.add('POST', '/api/platform/contracts/:id/cancel', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    if (['firmado', 'anulado'].includes(r.status)) throw new HttpError(409, r.status === 'firmado' ? 'Un contrato firmado no se anula: se termina según sus cláusulas.' : 'Ya está anulado.');
    ctx.db.prepare("UPDATE contracts SET status = 'anulado', token_hash = NULL, updated_at = ? WHERE id = ?").run(ctx.now().toISOString(), r.id);
    logEvent(ctx.db, r.id, 'anulado', String(ctx.body.reason ?? '').slice(0, 300) || null, ctx.ip);
    return { ok: true };
  });

  router.add('DELETE', '/api/platform/contracts/:id', P, (ctx) => {
    const r = load(ctx.db, ctx.params.id);
    if (r.status !== 'borrador') throw new HttpError(409, 'Solo se borra un borrador. Un contrato enviado se anula.');
    tx(ctx.db, () => { ctx.db.prepare('DELETE FROM contract_events WHERE contract_id = ?').run(r.id); ctx.db.prepare('DELETE FROM contracts WHERE id = ?').run(r.id); });
    return { ok: true };
  });

  // ───────── Público: firma del Cliente ─────────
  router.add('GET', '/api/public/contract/:token', PUB, (ctx) => {
    const r = byToken(ctx);
    const data = JSON.parse(r.data_json);
    if (r.status === 'enviado' && !ctx.db.prepare("SELECT 1 FROM contract_events WHERE contract_id = ? AND event = 'abierto' AND at > ?").get(r.id, new Date(ctx.now().getTime() - 3600000).toISOString())) logEvent(ctx.db, r.id, 'abierto', null, ctx.ip);
    return {
      number: r.number, status: r.status, status_label: STATUS[r.status], client: data.client.name, provider: JSON.parse(r.provider_json ?? '{}').name,
      signer: { name: data.client.rep_name, rut: data.client.rep_rut, email_masked: maskEmail(data.client.rep_email) },
      terms_version: r.terms_version, body_hash: r.body_hash, expires_at: r.expires_at, needs_otp: Boolean(platformMail()), otp_verified: Boolean(r.otp_verified_at),
      verify_code: r.status === 'firmado' ? r.verify_code : null,
      body_html: ['enviado', 'firmado'].includes(r.status) ? r.body_html : null,
    };
  });

  router.add('GET', '/api/public/contract/:token/document', PUB, (ctx) => html(contractPage(ctx.db, byToken(ctx))));

  router.add('POST', '/api/public/contract/:token/otp', PUB, (ctx) => {
    const r = byToken(ctx);
    if (r.status !== 'enviado') throw new HttpError(409, `Este contrato está ${STATUS[r.status].toLowerCase()}.`);
    if (!otpLimiter.check(r.id)) throw new HttpError(429, 'Pediste demasiados códigos. Espera una hora o pide ayuda a quien te envió el contrato.');
    otpLimiter.fail(r.id);
    const data = JSON.parse(r.data_json);
    const code = otpCode();
    ctx.db.prepare('UPDATE contracts SET otp_hash = ?, otp_expires = ?, otp_attempts = 0, otp_sent = otp_sent + 1 WHERE id = ?')
      .run(sha256(`${r.id}:${code}`), new Date(ctx.now().getTime() + OTP_MINUTES * 60000).toISOString(), r.id);
    const sent = queueMail(ctx.db, { to: data.client.rep_email, kind: 'contrato-codigo', subject: `Código para firmar el contrato ${r.number}: ${code}`, text: `Tu código para firmar el contrato ${r.number} de Prevenzo es:\n\n${code}\n\nVence en ${OTP_MINUTES} minutos. Si no estás firmando un contrato, ignora este correo.` });
    logEvent(ctx.db, r.id, 'codigo', maskEmail(data.client.rep_email), ctx.ip);
    if (!sent) throw new HttpError(503, 'No se pudo enviar el código: el correo de la plataforma no está configurado.');
    return { sent: true, to: maskEmail(data.client.rep_email), minutes: OTP_MINUTES };
  });

  router.add('POST', '/api/public/contract/:token/sign', PUB, (ctx) => {
    const r = byToken(ctx);
    if (r.status !== 'enviado') throw new HttpError(409, `Este contrato está ${STATUS[r.status].toLowerCase()}.`);
    if (!signLimiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
    const b = ctx.body;
    const data = JSON.parse(r.data_json);
    if (!b.accept_contract || !b.accept_terms || !b.accept_data || !b.authority) throw new HttpError(400, 'Para firmar debes marcar las cuatro aceptaciones.');
    const name = String(b.name ?? '').trim().slice(0, 160);
    const role = String(b.role ?? '').trim().slice(0, 120);
    const rut = normalizeRut(b.rut);
    if (name.length < 5) throw new HttpError(400, 'Escribe tu nombre completo.');
    if (!rut || !isValidRut(rut)) throw new HttpError(400, 'El RUT no es válido.');
    if (!role) throw new HttpError(400, 'Indica tu cargo.');
    if (b.hash && b.hash !== r.body_hash) throw new HttpError(409, 'El documento cambió desde que lo abriste. Recarga la página.');
    const sig = checkSignature(b.signature);
    // Verificación del correo con código de un solo uso (cuando el correo de la plataforma está configurado).
    let otpOk = false;
    if (platformMail()) {
      if (!r.otp_hash || r.otp_expires < ctx.now().toISOString()) throw new HttpError(400, 'Pide el código de verificación a tu correo.');
      if (r.otp_attempts >= 5) throw new HttpError(429, 'Demasiados intentos con el código. Pide uno nuevo.');
      if (sha256(`${r.id}:${String(b.otp ?? '').replace(/\D/g, '')}`) !== r.otp_hash) {
        ctx.db.prepare('UPDATE contracts SET otp_attempts = otp_attempts + 1 WHERE id = ?').run(r.id);
        signLimiter.fail(ctx.ip);
        throw new HttpError(400, 'El código no es correcto.');
      }
      otpOk = true;
    }
    const now = ctx.now().toISOString();
    const signer = { name, rut, role, email: data.client.rep_email, otp_verified: otpOk, matches_contract: rut === normalizeRut(data.client.rep_rut) };
    const verify = verifyCodeNew();
    const ua = String(ctx.req.headers['user-agent'] ?? '').slice(0, 300);
    tx(ctx.db, () => {
      if (otpOk) logEvent(ctx.db, r.id, 'codigo_ok', null, ctx.ip);
      ctx.db.prepare("UPDATE contracts SET status = 'firmado', signer_json = ?, signer_sig = ?, signed_at = ?, signed_ip = ?, signed_ua = ?, otp_verified_at = ?, otp_hash = NULL, verify_code = ?, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(signer), sig, now, ctx.ip, ua, otpOk ? now : null, verify, now, r.id);
      logEvent(ctx.db, r.id, 'firmado', `${name} · RUT ${rut}`, ctx.ip);
      // Huella final: texto + ambas firmas + datos de la firma.
      const final = sha256([r.body_hash, sha256(r.provider_sig), r.provider_signed_at, sha256(sig), now, JSON.stringify(signer)].join('|'));
      ctx.db.prepare('UPDATE contracts SET final_hash = ? WHERE id = ?').run(final, r.id);
    });
    const done = ctx.db.prepare('SELECT * FROM contracts WHERE id = ?').get(r.id);
    // La empresa queda con lo firmado: plan, precio, descuento, modalidad, límites e inicio.
    if (done.org_id) {
      const pl = data.plan;
      ctx.db.prepare(`UPDATE organizations SET plan = COALESCE((SELECT key FROM plans WHERE key = ?), plan), price_uf = ?, discount_pct = ?, billing = ?, started_on = COALESCE(?, started_on),
          max_workers = ?, max_sites = ?, max_users = ? WHERE id = ?`)
        .run(pl.key, pl.price_uf, Math.round(pl.discount_pct ?? 0), pl.billing, pl.start_date, pl.max_workers, pl.max_sites, pl.max_users, done.org_id);
      if (pl.coupon) applyToOrg(ctx.db, pl.coupon, done.org_id, { start: pl.start_date ?? ctx.today, source: `contrato ${done.number}` });
    }
    sendSignedCopies(ctx.db, done);
    // La implementación se cobra al firmar (con su descuento).
    if (done.org_id && data.plan.setup_uf > 0) {
      const setup = Math.round(data.plan.setup_uf * (1 - (data.plan.setup_discount_pct ?? 0) / 100) * 100) / 100;
      invoiceSetup(ctx.db, done.org_id, { amountUf: setup, today: ctx.today }).catch((err) => console.error('Cobro de implementación:', err.message));
    }
    return { ok: true, verify_code: done.verify_code, final_hash: done.final_hash };
  });

  router.add('POST', '/api/public/contract/:token/reject', PUB, (ctx) => {
    const r = byToken(ctx);
    if (r.status !== 'enviado') throw new HttpError(409, `Este contrato está ${STATUS[r.status].toLowerCase()}.`);
    const reason = String(ctx.body.reason ?? '').trim().slice(0, 1000);
    if (reason.length < 3) throw new HttpError(400, 'Cuéntanos brevemente el motivo, para corregirlo.');
    ctx.db.prepare("UPDATE contracts SET status = 'rechazado', rejected_reason = ?, updated_at = ? WHERE id = ?").run(reason, ctx.now().toISOString(), r.id);
    logEvent(ctx.db, r.id, 'rechazado', reason, ctx.ip);
    const provider = JSON.parse(r.provider_json);
    if (provider.email) queueMail(ctx.db, { to: provider.email, kind: 'contrato', subject: `Contrato ${r.number} rechazado`, text: `El cliente rechazó el contrato ${r.number}.\n\nMotivo: ${reason}\n\nRevísalo en Plataforma → Contratos.` });
    return { ok: true };
  });

  // Verificación pública con el código impreso en la constancia.
  router.add('GET', '/api/public/contract-verify/:code', PUB, (ctx) => {
    const r = ctx.db.prepare("SELECT * FROM contracts WHERE verify_code = ? AND status = 'firmado'").get(String(ctx.params.code).toUpperCase());
    if (!r) throw new HttpError(404, 'No existe un contrato firmado con ese código.');
    const data = JSON.parse(r.data_json); const signer = JSON.parse(r.signer_json); const provider = JSON.parse(r.provider_json);
    return { number: r.number, status: STATUS[r.status], provider: provider.name, client: data.client.name, signer: `${signer.name} (${signer.role})`, provider_signed_at: r.provider_signed_at, signed_at: r.signed_at, body_hash: r.body_hash, final_hash: r.final_hash, terms_version: r.terms_version };
  });
  router.add('GET', '/api/public/contract-verify/:code/document', PUB, (ctx) => {
    const r = ctx.db.prepare("SELECT * FROM contracts WHERE verify_code = ? AND status = 'firmado'").get(String(ctx.params.code).toUpperCase());
    if (!r) throw new HttpError(404, 'No existe un contrato firmado con ese código.');
    return html(contractPage(ctx.db, r));
  });
}
