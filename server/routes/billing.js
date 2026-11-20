// Cobros: Plataforma → Cobros (Flow, regla de corte, cobros y pagos), Configuración → Plan y pagos (cliente)
// y las respuestas de Flow (confirmación de pago, retorno del pagador e inscripción de tarjeta).
import { HttpError, Reply } from '../lib/http.js';
import { email as emailField, str } from '../lib/validate.js';
import { getPlan, monthlyUf, periodUf, ufValue } from '../lib/plans.js';
import { BILLING } from '../lib/plans.js';
import { flow, flowCall, flowConfig, flowSettings, maskKey, saveFlowSettings, syncFlowEnv } from '../lib/flow.js';
import {
  BILLING_STATUS, DEFAULT_RULES, INVOICE_STATUS, applyFlowToken, billingRules, chargeInvoice, chargeUf, createInvoice, currentPeriod, markPaid,
  orgBillingEmail, paymentLink, refreshOrgStatus, runBilling, saveBillingRules, syncPending,
} from '../lib/billing.js';
import { appUrl } from '../lib/accounts.js';
import { applyLater, describeCoupon } from '../lib/coupons.js';
import { trialInfo } from '../lib/trial.js';

const P = { platform: true };
const ADMIN = { perm: 'users.admin' };
const RAW = { auth: false, raw: true };

const invOut = (i) => i && ({ ...i, status_label: INVOICE_STATUS[i.status], pay_url: undefined, flow_token: undefined, can_pay: ['pendiente', 'rechazado'].includes(i.status) });
const loadInv = (db, id, orgId = null) => {
  const i = db.prepare(`SELECT * FROM invoices WHERE id = ?${orgId ? ' AND org_id = ?' : ''}`).get(...(orgId ? [id, orgId] : [id]));
  if (!i) throw new HttpError(404, 'El cobro no existe.');
  return i;
};
const redirect = (to) => new Reply(303, '', { Location: to, 'Cache-Control': 'no-store' });

export default function register(router) {
  // ───────── Plataforma ─────────
  router.add('GET', '/api/platform/billing', P, async (ctx) => {
    const { db } = ctx;
    const cfg = flowConfig(db);
    const s = flowSettings(db);
    const month = ctx.today.slice(0, 7);
    const sum = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN status = 'pagado' AND substr(paid_at, 1, 7) = ? THEN total_clp END), 0) AS paid_month,
        COALESCE(SUM(CASE WHEN status IN ('pendiente','rechazado') AND due_on >= ? THEN total_clp END), 0) AS pending,
        COALESCE(SUM(CASE WHEN status IN ('pendiente','rechazado') AND due_on < ? THEN total_clp END), 0) AS overdue,
        COUNT(DISTINCT CASE WHEN status IN ('pendiente','rechazado') AND due_on < ? THEN org_id END) AS overdue_orgs
      FROM invoices`).get(month, ctx.today, ctx.today, ctx.today);
    const plans = Object.fromEntries((db.prepare('SELECT key FROM plans').all()).map((p) => [p.key, getPlan(db, p.key)]));
    return {
      flow: { configured: Boolean(cfg), env: cfg?.env ?? s.env, source: cfg?.source ?? null, api_key: maskKey(cfg?.apiKey ?? s.api_key), has_secret: Boolean(cfg?.secret ?? s.secret) },
      rules: billingRules(db), defaults: DEFAULT_RULES, status: BILLING_STATUS, invoice_status: INVOICE_STATUS, billing: BILLING,
      uf: await ufValue(db), summary: sum, return_urls: { confirm: `${appUrl()}/api/public/flow/confirm`, back: `${appUrl()}/api/public/flow/return` },
      orgs: db.prepare('SELECT id, name, rut, plan, billing, started_on, price_uf, discount_pct, coupon_code, coupon_pct, discount_clp, discount_until, billing_status, card_brand, card_last4, flow_customer_id, billing_email, contact_email, active FROM organizations WHERE is_platform = 0 ORDER BY name').all()
        .map((o) => ({ ...o, monthly_uf: monthlyUf(o, plans[o.plan]), period_uf: periodUf(o, plans[o.plan]), next: currentPeriod(o, ctx.today), status_label: BILLING_STATUS[o.billing_status] ?? o.billing_status, flow_customer_id: Boolean(o.flow_customer_id) })),
      invoices: db.prepare('SELECT i.*, o.name AS org_name FROM invoices i JOIN organizations o ON o.id = i.org_id ORDER BY i.issued_on DESC, i.created_at DESC LIMIT 300').all().map(invOut),
    };
  });

  router.add('PUT', '/api/platform/billing/flow', P, (ctx) => {
    const b = ctx.body;
    if (b.api_key !== undefined && b.api_key && !/^[A-Za-z0-9-]{8,80}$/.test(String(b.api_key).trim())) throw new HttpError(400, 'La API key no tiene el formato esperado.');
    if (b.secret && !/^[A-Za-z0-9]{8,120}$/.test(String(b.secret).trim())) throw new HttpError(400, 'La secret key no tiene el formato esperado.');
    saveFlowSettings(ctx.db, { env: b.env, api_key: b.api_key, secret: b.secret });
    syncFlowEnv(ctx.db);
    const s = flowSettings(ctx.db);
    return { env: s.env, api_key: maskKey(s.api_key), has_secret: Boolean(s.secret) };
  });

  // Prueba las llaves con una consulta inofensiva (lista de clientes).
  router.add('POST', '/api/platform/billing/flow/test', P, async (ctx) => {
    const cfg = flowConfig(ctx.db);
    if (!cfg) return { ok: false, error: 'Faltan la API key y la secret key.' };
    try {
      const r = await flowCall(cfg, 'GET', 'customer/list', { start: 0, limit: 1 });
      return { ok: true, env: cfg.env, customers: r.total ?? null };
    } catch (err) {
      return { ok: false, env: cfg.env, error: err.message };
    }
  });

  router.add('PUT', '/api/platform/billing/rules', P, (ctx) => {
    const b = ctx.body; const cur = billingRules(ctx.db);
    const n = (v, f, min, max) => { const x = Math.round(Number(v)); if (!Number.isFinite(x) || x < min || x > max) throw new HttpError(400, `${f} debe estar entre ${min} y ${max}.`); return x; };
    const next = {
      active: b.active !== undefined ? Boolean(b.active) : cur.active,
      due_days: b.due_days !== undefined ? n(b.due_days, 'Los días para pagar', 0, 60) : cur.due_days,
      reminder_days: b.reminder_days !== undefined ? String(b.reminder_days).split(/[,\s]+/).filter(Boolean).map((x) => n(x, 'Cada día de recordatorio', 0, 90)).sort((a, c) => a - c).slice(0, 6) : cur.reminder_days,
      readonly_days: b.readonly_days !== undefined ? n(b.readonly_days, 'Los días para solo lectura', 1, 120) : cur.readonly_days,
      suspend_days: b.suspend_days !== undefined ? n(b.suspend_days, 'Los días para suspender', 1, 365) : cur.suspend_days,
      retry_card: b.retry_card !== undefined ? Boolean(b.retry_card) : cur.retry_card,
      bank_info: b.bank_info !== undefined ? String(b.bank_info).slice(0, 600) : cur.bank_info,
    };
    if (next.suspend_days <= next.readonly_days) throw new HttpError(400, 'La suspensión debe ser después del modo solo lectura.');
    // Al activar, los cobros se generan desde hoy (no se cobran meses anteriores).
    next.since = next.active ? (cur.active && cur.since ? cur.since : ctx.today) : cur.since;
    saveBillingRules(ctx.db, next);
    return next;
  });

  router.add('POST', '/api/platform/billing/run', P, async (ctx) => runBilling(ctx.db, { now: ctx.now(), force: true }));
  router.add('POST', '/api/platform/billing/sync', P, async (ctx) => syncPending(ctx.db));

  // Emitir un cobro ahora (mensualidad del período actual, implementación u otro).
  router.add('POST', '/api/platform/billing/orgs/:id/invoice', P, async (ctx) => {
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ? AND is_platform = 0').get(ctx.params.id);
    if (!org) throw new HttpError(404, 'La empresa no existe.');
    const kind = ['mensualidad', 'implementacion', 'otro'].includes(ctx.body.kind) ? ctx.body.kind : 'mensualidad';
    const uf = (await ufValue(ctx.db)).value;
    let amount; let period; let description;
    if (kind === 'mensualidad') {
      const per = currentPeriod({ ...org, started_on: org.started_on ?? ctx.today }, ctx.today);
      amount = chargeUf(org, getPlan(ctx.db, org.plan), uf, per.start); period = per.key; description = `${per.label} · plan ${getPlan(ctx.db, org.plan)?.name ?? org.plan}`;
    } else {
      amount = Number(String(ctx.body.amount_uf ?? '').replace(',', '.'));
      if (!(amount > 0 && amount < 100000)) throw new HttpError(400, 'Indica el monto en UF.');
      period = `${ctx.today}-${Date.now().toString(36)}`;
      description = kind === 'implementacion' ? 'Implementación (pago único)' : str(ctx.body.description, 'La descripción', { max: 160 });
    }
    if (!(amount > 0)) throw new HttpError(400, 'Esta empresa no tiene precio mensual.');
    const inv = createInvoice(ctx.db, org, { kind, period, description, amountUf: amount, uf, issuedOn: ctx.today, dueDays: billingRules(ctx.db).due_days });
    if (!inv) throw new HttpError(409, 'Ya existe el cobro de este período.');
    const r = await chargeInvoice(ctx.db, inv, { now: ctx.now() });
    return new Reply(201, { invoice: invOut(loadInv(ctx.db, inv.id)), charge: r });
  });

  router.add('POST', '/api/platform/invoices/:id/paid', P, (ctx) => {
    const inv = loadInv(ctx.db, ctx.params.id);
    if (inv.status === 'pagado') throw new HttpError(409, 'Ya está pagado.');
    markPaid(ctx.db, inv.id, { method: String(ctx.body.method || 'transferencia').slice(0, 40), note: String(ctx.body.note ?? '').slice(0, 300) || null, at: ctx.body.date ? `${ctx.body.date}T12:00:00.000Z` : ctx.now().toISOString() });
    return invOut(loadInv(ctx.db, inv.id));
  });
  router.add('POST', '/api/platform/invoices/:id/cancel', P, (ctx) => {
    const inv = loadInv(ctx.db, ctx.params.id);
    if (inv.status === 'pagado') throw new HttpError(409, 'Un cobro pagado no se anula.');
    ctx.db.prepare("UPDATE invoices SET status = 'anulado', note = ? WHERE id = ?").run(String(ctx.body.reason ?? '').slice(0, 300) || null, inv.id);
    refreshOrgStatus(ctx.db, inv.org_id, ctx.today);
    return invOut(loadInv(ctx.db, inv.id));
  });
  router.add('POST', '/api/platform/invoices/:id/retry', P, async (ctx) => {
    const inv = loadInv(ctx.db, ctx.params.id);
    if (inv.status === 'pagado' || inv.status === 'anulado') throw new HttpError(409, 'Este cobro no se puede reintentar.');
    return { charge: await chargeInvoice(ctx.db, inv, { now: ctx.now() }), invoice: invOut(loadInv(ctx.db, inv.id)) };
  });
  router.add('PUT', '/api/platform/billing/orgs/:id', P, (ctx) => {
    const org = ctx.db.prepare('SELECT id FROM organizations WHERE id = ? AND is_platform = 0').get(ctx.params.id);
    if (!org) throw new HttpError(404, 'La empresa no existe.');
    ctx.db.prepare('UPDATE organizations SET billing_email = ? WHERE id = ?').run(ctx.body.billing_email ? emailField(ctx.body.billing_email) : null, org.id);
    return { ok: true };
  });

  router.add('POST', '/api/platform/billing/orgs/:id/coupon', P, (ctx) => {
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ? AND is_platform = 0').get(ctx.params.id);
    if (!org) throw new HttpError(404, 'La empresa no existe.');
    return applyLater(ctx.db, org, ctx.body.code, { today: ctx.today, currentPeriod, byPlatform: true });
  });
  router.add('DELETE', '/api/platform/billing/orgs/:id/coupon', P, (ctx) => {
    ctx.db.prepare('UPDATE organizations SET coupon_code = NULL, coupon_pct = NULL, discount_clp = NULL, discount_until = NULL WHERE id = ?').run(ctx.params.id);
    return { ok: true };
  });

  // ───────── Cliente: Configuración → Plan y pagos ─────────
  router.add('POST', '/api/billing/coupon', ADMIN, (ctx) => {
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    return applyLater(ctx.db, org, ctx.body.code, { today: ctx.today, currentPeriod });
  });
  router.add('GET', '/api/billing', ADMIN, async (ctx) => {
    await syncPending(ctx.db, { orgId: ctx.user.org_id }).catch(() => null);
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const plan = getPlan(ctx.db, org.plan);
    const rules = billingRules(ctx.db);
    return {
      plan: plan ? { name: plan.name, key: plan.key } : null, billing: org.billing, billing_label: BILLING[org.billing] ?? org.billing,
      monthly_uf: monthlyUf(org, plan), period_uf: periodUf(org, plan), uf: await ufValue(ctx.db), started_on: org.started_on,
      trial: trialInfo(org, ctx.today),
      coupon: org.coupon_code && (!org.discount_until || org.discount_until > ctx.today) ? { code: org.coupon_code, until: org.discount_until, offer: describeCoupon({ kind: org.discount_clp > 0 ? 'clp' : 'pct', pct: org.coupon_pct, amount_clp: org.discount_clp }) } : null,
      status: org.billing_status, status_label: BILLING_STATUS[org.billing_status], card: org.card_last4 ? { brand: org.card_brand, last4: org.card_last4, at: org.card_at } : null,
      email: orgBillingEmail(ctx.db, org), online: Boolean(flowConfig(ctx.db)), bank_info: rules.bank_info, rules: { readonly_days: rules.readonly_days, suspend_days: rules.suspend_days, due_days: rules.due_days },
      invoices: ctx.db.prepare('SELECT * FROM invoices WHERE org_id = ? ORDER BY issued_on DESC, created_at DESC LIMIT 60').all(org.id).map(invOut),
      contracts: ctx.db.prepare("SELECT number, signed_at, verify_code FROM contracts WHERE org_id = ? AND status = 'firmado' ORDER BY signed_at DESC").all(org.id),
    };
  });
  router.add('POST', '/api/billing/invoices/:id/pay', ADMIN, async (ctx) => {
    const inv = loadInv(ctx.db, ctx.params.id, ctx.user.org_id);
    if (!['pendiente', 'rechazado'].includes(inv.status)) throw new HttpError(409, 'Este cobro no está pendiente.');
    const url = await paymentLink(ctx.db, inv).catch((err) => { throw new HttpError(502, `No se pudo crear el pago en Flow: ${err.message}`); });
    if (!url) throw new HttpError(409, 'El pago en línea aún no está habilitado. Paga por transferencia con los datos indicados.');
    return { url };
  });
  router.add('POST', '/api/billing/card', ADMIN, async (ctx) => {
    const cfg = flowConfig(ctx.db);
    if (!cfg) throw new HttpError(409, 'El pago en línea aún no está habilitado.');
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    let customerId = org.flow_customer_id;
    try {
      if (!customerId) {
        const c = await flow.createCustomer(cfg, { name: org.name, email: orgBillingEmail(ctx.db, org) ?? ctx.user.email, externalId: org.id });
        customerId = c.customerId;
        ctx.db.prepare('UPDATE organizations SET flow_customer_id = ? WHERE id = ?').run(customerId, org.id);
      }
      const r = await flow.registerCard(cfg, { customerId, urlReturn: `${appUrl()}/api/public/flow/card` });
      return { url: `${r.url}?token=${r.token}` };
    } catch (err) {
      throw new HttpError(502, `No se pudo iniciar la inscripción en Flow: ${err.message}`);
    }
  });
  router.add('DELETE', '/api/billing/card', ADMIN, async (ctx) => {
    const cfg = flowConfig(ctx.db);
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    if (cfg && org.flow_customer_id) await flow.unregisterCard(cfg, org.flow_customer_id).catch(() => null);
    ctx.db.prepare('UPDATE organizations SET card_brand = NULL, card_last4 = NULL, card_at = NULL WHERE id = ?').run(org.id);
    return { ok: true };
  });
  router.add('PUT', '/api/billing/email', ADMIN, (ctx) => {
    ctx.db.prepare('UPDATE organizations SET billing_email = ? WHERE id = ?').run(emailField(ctx.body.email), ctx.user.org_id);
    return { ok: true };
  });

  // ───────── Flow → Prevenzo ─────────
  // Confirmación (servidor a servidor): siempre se consulta el estado real en Flow.
  router.add('POST', '/api/public/flow/confirm', RAW, async (ctx) => {
    try { await applyFlowToken(ctx.db, String(ctx.body.token ?? '')); } catch (err) { console.error('Flow confirm:', err.message); }
    return new Reply(200, 'OK', { 'Content-Type': 'text/plain' });
  });
  // Retorno del pagador al terminar en Flow.
  const back = async (ctx) => {
    let r = null;
    try { r = await applyFlowToken(ctx.db, String(ctx.body.token ?? ctx.query.token ?? '')); } catch { r = null; }
    return redirect(`/#/config?pago=${encodeURIComponent(r?.status ?? 'revisar')}`);
  };
  router.add('POST', '/api/public/flow/return', RAW, back);
  router.add('GET', '/api/public/flow/return', RAW, back);
  // Retorno de la inscripción de tarjeta.
  const card = async (ctx) => {
    const cfg = flowConfig(ctx.db);
    const token = String(ctx.body.token ?? ctx.query.token ?? '');
    let ok = false;
    try {
      const r = cfg && token ? await flow.registerStatus(cfg, token) : null;
      if (r && String(r.status) === '1' && r.customerId) {
        const org = ctx.db.prepare('SELECT id FROM organizations WHERE flow_customer_id = ?').get(r.customerId);
        if (org) {
          ctx.db.prepare('UPDATE organizations SET card_brand = ?, card_last4 = ?, card_at = ? WHERE id = ?').run(r.creditCardType ?? 'Tarjeta', String(r.last4CardDigits ?? '').slice(-4), ctx.now().toISOString(), org.id);
          ok = true;
        }
      }
    } catch (err) { console.error('Flow tarjeta:', err.message); }
    return redirect(`/#/config?tarjeta=${ok ? 'ok' : 'error'}`);
  };
  router.add('POST', '/api/public/flow/card', RAW, card);
  router.add('GET', '/api/public/flow/card', RAW, card);
}
