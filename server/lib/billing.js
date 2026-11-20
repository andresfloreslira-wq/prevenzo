// Cobros automáticos: genera la mensualidad (o anualidad) de cada empresa en su fecha, la cobra con Flow
// (cargo a la tarjeta inscrita o enlace de pago por correo) y aplica la regla de corte:
//   vencido → "atrasado" (avisos) → a los N días "solo lectura" → a los M días "suspendido".
// Al pagar, el acceso se restablece solo. Nunca se borran datos.
import { randomUUID } from 'node:crypto';
import { getPlan, getSetting, monthlyUf, periodUf, setSetting, ufValue } from './plans.js';
import { appUrl, queueMail } from './accounts.js';
import { PAY_STATUS, flow, flowConfig, syncFlowEnv } from './flow.js';

export const IVA = 0.19;
export const DEFAULT_RULES = { active: false, since: null, due_days: 10, reminder_days: [1, 5, 10], readonly_days: 15, suspend_days: 30, retry_card: true, bank_info: '' };
export const BILLING_STATUS = { al_dia: 'Al día', atrasado: 'Pago atrasado', solo_lectura: 'Solo lectura', suspendido: 'Suspendido' };
export const INVOICE_STATUS = { pendiente: 'Pendiente', pagado: 'Pagado', rechazado: 'Rechazado', anulado: 'Anulado' };

export function billingRules(db) {
  const s = getSetting(db, 'billing_rules');
  let v = {};
  try { v = s ? JSON.parse(s.value) : {}; } catch { v = {}; }
  return { ...DEFAULT_RULES, ...v };
}
export const saveBillingRules = (db, r) => setSetting(db, 'billing_rules', JSON.stringify(r));

const addDays = (iso, d) => new Date(Date.parse(`${iso}T12:00:00Z`) + d * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;
const urls = () => ({ confirm: `${appUrl()}/api/public/flow/confirm`, back: `${appUrl()}/api/public/flow/return` });

export function orgBillingEmail(db, org) {
  return org.billing_email || org.contact_email || db.prepare("SELECT email FROM users WHERE org_id = ? AND role = 'admin_org' AND active = 1 ORDER BY created_at LIMIT 1").get(org.id)?.email || null;
}
const adminEmails = (db, org) => [...new Set([orgBillingEmail(db, org), ...db.prepare("SELECT email FROM users WHERE org_id = ? AND role = 'admin_org' AND active = 1").all(org.id).map((u) => u.email)].filter(Boolean))];
const platformEmails = (db) => db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((u) => u.email);

// Período que corresponde cobrar hoy (o null si aún no toca).
export function currentPeriod(org, today) {
  if (!org.started_on || org.started_on > today) return null;
  const [sy, sm, sd] = org.started_on.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  if (org.billing === 'anual') {
    let y = ty;
    if (tm < sm || (tm === sm && td < sd)) y -= 1;
    const start = `${y}-${String(sm).padStart(2, '0')}-${String(Math.min(sd, 28)).padStart(2, '0')}`;
    return { key: String(y), start, label: `Anualidad ${y}-${y + 1}` };
  }
  let y = ty; let m = tm;
  if (td < Math.min(sd, 28)) { m -= 1; if (m === 0) { m = 12; y -= 1; } }
  const start = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(sd, 28)).padStart(2, '0')}`;
  const MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  return { key: `${y}-${String(m).padStart(2, '0')}`, start, label: `Mensualidad ${MES[m - 1]} ${y}` };
}

// Mensualidad con código de descuento: mientras dure (discount_until), se cobra lo que más ahorre
// entre el descuento permanente de la empresa y el código; después vuelve sola al precio normal.
export function chargeUf(org, plan, uf, onDate) {
  const base = periodUf(org, plan);
  if (!org.coupon_code || (org.discount_until && onDate >= org.discount_until)) return base;
  if (!(org.coupon_pct > 0) && !(org.discount_clp > 0)) return base;
  const factor = org.billing === 'anual' ? (plan?.annual_months ?? 11) : 1;
  const noDisc = periodUf({ ...org, discount_pct: 0 }, plan);
  const withCoupon = org.discount_clp > 0 ? Math.max(0, noDisc - (org.discount_clp * factor) / uf) : noDisc * (1 - org.coupon_pct / 100);
  return Math.round(Math.min(base, withCoupon) * 100) / 100;
}

export function createInvoice(db, org, { kind, period, description, amountUf, uf, issuedOn, dueDays }) {
  const net = Math.round(amountUf * uf);
  const iva = Math.round(net * IVA);
  const id = randomUUID();
  const order = `PZ-${issuedOn.replace(/-/g, '').slice(2)}-${id.slice(0, 8).toUpperCase()}`;
  const r = db.prepare(`INSERT OR IGNORE INTO invoices (id, org_id, kind, period, description, amount_uf, uf_value, net_clp, iva_clp, total_clp, issued_on, due_on, commerce_order)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, org.id, kind, period, description, amountUf, uf, net, iva, net + iva, issuedOn, addDays(issuedOn, dueDays), order);
  return r.changes ? db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) : null;
}

async function ensureCustomer(db, cfg, org) {
  if (org.flow_customer_id) return org.flow_customer_id;
  const email = orgBillingEmail(db, org);
  if (!email) throw new Error('La empresa no tiene correo de cobro.');
  const c = await flow.createCustomer(cfg, { name: org.name, email, externalId: org.id });
  db.prepare('UPDATE organizations SET flow_customer_id = ? WHERE id = ?').run(c.customerId, org.id);
  return c.customerId;
}

// Envía el cobro a Flow: cargo automático si hay tarjeta; si no, Flow manda el enlace de pago por correo.
export async function chargeInvoice(db, inv, { now = new Date() } = {}) {
  const cfg = flowConfig(db);
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(inv.org_id);
  if (!cfg) {
    db.prepare('UPDATE invoices SET method = ? WHERE id = ?').run('transferencia', inv.id);
    return { mode: 'manual' };
  }
  try {
    const customerId = await ensureCustomer(db, cfg, org);
    const u = urls();
    const order = inv.attempts ? `${inv.commerce_order}-${inv.attempts + 1}` : inv.commerce_order;
    const r = await flow.collect(cfg, { customerId, commerceOrder: order, subject: `Prevenzo · ${inv.description}`, amount: inv.total_clp, urlConfirmation: u.confirm, urlReturn: u.back });
    const auto = Number(r.type) === 1;
    db.prepare('UPDATE invoices SET flow_order = ?, flow_token = ?, pay_url = ?, method = ?, flow_commerce = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?')
      .run(r.flowOrder ?? null, r.token ?? null, r.url && r.token ? `${r.url}?token=${r.token}` : null, auto ? 'flow-tarjeta' : 'flow-enlace', order, inv.id);
    // Un cargo automático puede quedar resuelto de inmediato.
    const st = Number(r.status ?? r.paymentResult?.status);
    if (st === 2) markPaid(db, inv.id, { at: now.toISOString(), flowOrder: r.flowOrder, method: 'flow-tarjeta' });
    else if (auto && st === 3) markRejected(db, inv.id, 'La tarjeta fue rechazada.');
    return { mode: auto ? 'tarjeta' : 'enlace', status: PAY_STATUS[st] ?? 'pendiente' };
  } catch (err) {
    db.prepare('UPDATE invoices SET attempts = attempts + 1, last_error = ? WHERE id = ?').run(String(err.message).slice(0, 300), inv.id);
    return { mode: 'error', error: err.message };
  }
}

// Enlace de pago para "Pagar ahora" desde la app.
export async function paymentLink(db, inv) {
  if (inv.pay_url && inv.method === 'flow-enlace') return inv.pay_url;
  const cfg = flowConfig(db);
  if (!cfg) return null;
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(inv.org_id);
  const u = urls();
  const order = `${inv.commerce_order}-L${inv.attempts + 1}`;
  const r = await flow.createPayment(cfg, { commerceOrder: order, subject: `Prevenzo · ${inv.description}`, amount: inv.total_clp, email: orgBillingEmail(db, org), urlConfirmation: u.confirm, urlReturn: u.back });
  const link = `${r.url}?token=${r.token}`;
  db.prepare("UPDATE invoices SET flow_order = ?, flow_token = ?, pay_url = ?, method = 'flow-enlace', flow_commerce = ?, attempts = attempts + 1 WHERE id = ?").run(r.flowOrder ?? null, r.token, link, order, inv.id);
  return link;
}

const baseOrder = (o) => String(o ?? '').replace(/-(\d+|L\d+)$/, '');

export function markPaid(db, invoiceId, { at = new Date().toISOString(), flowOrder = null, method = null, note = null } = {}) {
  const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  if (!inv || inv.status === 'pagado') return false;
  db.prepare("UPDATE invoices SET status = 'pagado', paid_at = ?, flow_order = COALESCE(?, flow_order), method = COALESCE(?, method), note = COALESCE(?, note), last_error = NULL WHERE id = ?")
    .run(at, flowOrder, method, note, inv.id);
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(inv.org_id);
  const before = org.billing_status;
  refreshOrgStatus(db, org.id, at.slice(0, 10));
  const after = db.prepare('SELECT billing_status FROM organizations WHERE id = ?').get(org.id).billing_status;
  for (const to of adminEmails(db, org)) {
    queueMail(db, { to, kind: 'cobro', subject: `Pago recibido · ${inv.description}`, text: `Recibimos el pago de ${clp(inv.total_clp)} (IVA incluido) de ${org.name} por ${inv.description}.${before !== 'al_dia' && after === 'al_dia' ? '\n\nTu cuenta quedó al día y el acceso completo está restablecido.' : ''}\n\nGracias por confiar en Prevenzo.` });
  }
  return true;
}

export function markRejected(db, invoiceId, reason) {
  db.prepare("UPDATE invoices SET last_error = ? WHERE id = ? AND status <> 'pagado'").run(reason, invoiceId);
}

// Aplica el resultado que informa Flow (confirmación o retorno).
export async function applyFlowToken(db, token) {
  const cfg = flowConfig(db);
  if (!cfg || !token) return null;
  const st = await flow.status(cfg, token);
  const inv = db.prepare('SELECT * FROM invoices WHERE commerce_order = ?').get(baseOrder(st.commerceOrder)) ?? db.prepare('SELECT * FROM invoices WHERE flow_token = ?').get(token);
  if (!inv) return { status: PAY_STATUS[st.status] ?? 'desconocido', invoice: null };
  return applyStatus(db, inv, st);
}

// Consulta a Flow los cobros pendientes (por si la confirmación no llegó, p. ej. cargos a tarjeta).
export async function syncPending(db, { orgId = null } = {}) {
  const cfg = flowConfig(db);
  if (!cfg) return { checked: 0, paid: 0 };
  const since = new Date(Date.now() - 60 * 86400000).toISOString();
  const rows = db.prepare(`SELECT * FROM invoices WHERE status IN ('pendiente','rechazado') AND method LIKE 'flow%' AND created_at >= ?${orgId ? ' AND org_id = ?' : ''} ORDER BY created_at LIMIT 50`).all(...(orgId ? [since, orgId] : [since]));
  let paid = 0;
  for (const inv of rows) {
    try {
      const st = await flow.statusByOrder(cfg, inv.flow_commerce ?? inv.commerce_order);
      const r = applyStatus(db, inv, st);
      if (r.status === 'pagado') paid += 1;
    } catch { /* aún no existe en Flow o sin conexión: se reintenta en el próximo ciclo */ }
  }
  return { checked: rows.length, paid };
}

function applyStatus(db, inv, st) {
  // Se valida que el monto pagado sea el del cobro.
  if (Number(st.status) === 2) {
    if (Math.round(Number(st.amount)) !== inv.total_clp) {
      markRejected(db, inv.id, `Monto pagado (${st.amount}) distinto al cobrado (${inv.total_clp}).`);
      return { status: 'revisar', invoice: inv.id };
    }
    markPaid(db, inv.id, { at: st.paymentData?.date ? new Date(st.paymentData.date.replace(' ', 'T') + '-03:00').toISOString() : new Date().toISOString(), flowOrder: st.flowOrder, method: inv.method ?? 'flow' });
  } else if (Number(st.status) === 3) {
    markRejected(db, inv.id, 'Pago rechazado por el medio de pago.');
  }
  return { status: PAY_STATUS[st.status] ?? 'desconocido', invoice: inv.id, org_id: inv.org_id };
}

// Estado de la empresa según su cobro impago más antiguo.
export function refreshOrgStatus(db, orgId, today, rules = billingRules(db)) {
  const oldest = db.prepare("SELECT due_on FROM invoices WHERE org_id = ? AND status IN ('pendiente','rechazado') ORDER BY due_on LIMIT 1").get(orgId);
  const late = oldest ? daysBetween(oldest.due_on, today) : -1;
  const status = late >= rules.suspend_days ? 'suspendido' : late >= rules.readonly_days ? 'solo_lectura' : late > 0 ? 'atrasado' : 'al_dia';
  db.prepare('UPDATE organizations SET billing_status = ? WHERE id = ?').run(status, orgId);
  return { status, late };
}

let running = false;
// Ciclo diario (se llama cada 15 minutos; cada paso se hace una vez al día).
export async function runBilling(db, { now = new Date(), force = false } = {}) {
  const rules = billingRules(db);
  // Los pagos pendientes se consultan en cada ciclo, aunque el cobro automático esté apagado.
  syncFlowEnv(db);
  const sync = await syncPending(db).catch(() => ({ checked: 0, paid: 0 }));
  if (!rules.active || running) return { active: rules.active, sync };
  const today = new Date(now.getTime() - 3 * 3600000).toISOString().slice(0, 10); // día en Chile (aprox.)
  const last = getSetting(db, 'billing_last_run')?.value;
  if (!force && last === today) return { active: true, skipped: true };
  running = true;
  const out = { created: 0, charged: 0, reminders: 0, changed: 0, errors: [] };
  try {
    const uf = (await ufValue(db)).value;
    const orgs = db.prepare("SELECT * FROM organizations WHERE is_platform = 0 AND active = 1 AND started_on IS NOT NULL").all();
    for (const org of orgs) {
      const plan = getPlan(db, org.plan);
      const per = currentPeriod(org, today);
      const amount = chargeUf(org, plan, uf, per?.start ?? today);
      // 1. Generar el cobro del período (solo desde que se activó el cobro automático).
      if (per && amount > 0 && per.start >= (rules.since ?? today)) {
        const inv = createInvoice(db, org, { kind: org.billing === 'anual' ? 'anualidad' : 'mensualidad', period: per.key, description: `${per.label} · plan ${plan?.name ?? org.plan}${amount < periodUf(org, plan) ? ` · código ${org.coupon_code}` : ''}`, amountUf: amount, uf, issuedOn: today, dueDays: rules.due_days });
        if (inv) {
          out.created += 1;
          const r = await chargeInvoice(db, inv, { now });
          if (r.mode === 'error') out.errors.push(`${org.name}: ${r.error}`);
          else out.charged += 1;
          if (r.mode !== 'tarjeta' || r.status !== 'pagado') {
            for (const to of adminEmails(db, org)) {
              queueMail(db, { to, kind: 'cobro', subject: `Cobro Prevenzo · ${inv.description}`, text: `Hola,\n\nSe emitió el cobro de ${org.name} por ${inv.description}: ${clp(inv.total_clp)} (IVA incluido, ${inv.amount_uf} UF a ${clp(uf)}).\nVence el ${inv.due_on}.\n\n${r.mode === 'tarjeta' ? 'Se cargará a tu tarjeta inscrita.' : `Paga en línea desde Prevenzo → Configuración → Plan y pagos${rules.bank_info ? `, o por transferencia:\n${rules.bank_info}` : ''}.`}\n\n${appUrl()}/#/config` });
            }
          }
        }
      }
      // 2. Recordatorios y reintentos de cobros impagos.
      for (const inv of db.prepare("SELECT * FROM invoices WHERE org_id = ? AND status IN ('pendiente','rechazado')").all(org.id)) {
        const late = daysBetween(inv.due_on, today);
        const step = rules.reminder_days.filter((d) => late >= d).length;
        if (step > inv.reminders) {
          db.prepare('UPDATE invoices SET reminders = ? WHERE id = ?').run(step, inv.id);
          if (rules.retry_card && org.card_last4) await chargeInvoice(db, db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id), { now });
          const left = rules.readonly_days - late;
          for (const to of adminEmails(db, org)) {
            queueMail(db, { to, kind: 'cobro', subject: `Recordatorio de pago · ${inv.description}`, text: `El cobro de ${org.name} por ${inv.description} (${clp(inv.total_clp)}) venció el ${inv.due_on}.\n\n${left > 0 ? `Si no se paga en ${left} día(s), la cuenta quedará en modo solo lectura (podrán ver y descargar, pero no registrar).` : 'La cuenta está en modo solo lectura hasta el pago.'}\n\nPaga en línea: ${appUrl()}/#/config` });
          }
          out.reminders += 1;
        }
      }
      // 3. Estado de la cuenta.
      const before = org.billing_status;
      const { status } = refreshOrgStatus(db, org.id, today, rules);
      if (status !== before) {
        out.changed += 1;
        if (['solo_lectura', 'suspendido'].includes(status)) {
          const msg = status === 'suspendido' ? 'quedó SUSPENDIDA por pagos pendientes. Al pagar se restablece de inmediato, con todos sus datos.' : 'quedó en modo SOLO LECTURA por pagos pendientes: pueden ver y descargar todo, pero no registrar. Al pagar se restablece de inmediato.';
          for (const to of adminEmails(db, org)) queueMail(db, { to, kind: 'cobro', subject: `Cuenta Prevenzo ${status === 'suspendido' ? 'suspendida' : 'en solo lectura'}`, text: `La cuenta de ${org.name} ${msg}\n\nPagar: ${appUrl()}/#/config` });
          for (const to of platformEmails(db)) queueMail(db, { to, kind: 'cobro', subject: `${org.name}: ${status === 'suspendido' ? 'suspendida' : 'solo lectura'} por no pago`, text: `${org.name} pasó a "${BILLING_STATUS[status]}".` });
        }
      }
    }
    setSetting(db, 'billing_last_run', today);
  } finally {
    running = false;
  }
  return out;
}

// Implementación: se cobra al firmar el contrato (si tiene costo).
export async function invoiceSetup(db, orgId, { amountUf, today }) {
  if (!(amountUf > 0)) return null;
  const org = db.prepare('SELECT * FROM organizations WHERE id = ?').get(orgId);
  const uf = (await ufValue(db)).value;
  const inv = createInvoice(db, org, { kind: 'implementacion', period: today.slice(0, 7), description: 'Implementación (pago único)', amountUf, uf, issuedOn: today, dueDays: billingRules(db).due_days });
  if (inv && billingRules(db).active) await chargeInvoice(db, inv);
  return inv;
}

export { monthlyUf, daysBetween, addDays };
