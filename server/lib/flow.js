// Conector con Flow (flow.cl): clientes, tarjeta inscrita, cobros y estado de pagos.
// Firma: HMAC-SHA256 con la secretKey sobre los parámetros ordenados alfabéticamente y concatenados
// como nombre+valor (sin separadores), enviada en el parámetro "s".
// Las llaves se configuran en Plataforma → Cobros (o con HSEQ_FLOW_API_KEY / HSEQ_FLOW_SECRET / HSEQ_FLOW_ENV).
import { createHmac } from 'node:crypto';
import { getSetting, setSetting } from './plans.js';

export const FLOW_URL = { sandbox: 'https://sandbox.flow.cl/api', production: 'https://www.flow.cl/api' };
// Estados de un pago en Flow.
export const PAY_STATUS = { 1: 'pendiente', 2: 'pagado', 3: 'rechazado', 4: 'anulado' };

export function flowSettings(db) {
  const s = getSetting(db, 'flow');
  let v = {};
  try { v = s ? JSON.parse(s.value) : {}; } catch { v = {}; }
  return { env: 'sandbox', api_key: '', secret: '', ...v };
}
export function flowConfig(db, env = process.env) {
  if (env.HSEQ_FLOW_API_KEY && env.HSEQ_FLOW_SECRET) {
    return { env: env.HSEQ_FLOW_ENV === 'production' ? 'production' : 'sandbox', apiKey: env.HSEQ_FLOW_API_KEY, secret: env.HSEQ_FLOW_SECRET, source: 'variables' };
  }
  const s = flowSettings(db);
  if (!s.api_key || !s.secret) return null;
  return { env: s.env === 'production' ? 'production' : 'sandbox', apiKey: s.api_key, secret: s.secret, source: 'panel' };
}
export function saveFlowSettings(db, { env, api_key, secret }) {
  const cur = flowSettings(db);
  setSetting(db, 'flow', JSON.stringify({
    env: env === 'production' ? 'production' : 'sandbox',
    api_key: api_key === undefined ? cur.api_key : String(api_key).trim(),
    // La clave secreta solo se reemplaza si se escribe una nueva.
    secret: secret ? String(secret).trim() : cur.secret,
  }));
}
// Los clientes y tarjetas de Flow son de un ambiente: los del sandbox no existen en producción.
// Al cambiar de ambiente se olvidan (cada cliente vuelve a inscribir su tarjeta) y los enlaces de pago pendientes se rehacen.
export function syncFlowEnv(db) {
  const cfg = flowConfig(db);
  if (!cfg) return false;
  const prev = getSetting(db, 'flow_customers_env')?.value ?? null;
  if (prev === cfg.env) return false;
  if (prev !== null || cfg.env === 'production') {
    db.prepare('UPDATE organizations SET flow_customer_id = NULL, card_brand = NULL, card_last4 = NULL, card_at = NULL').run();
    db.prepare("UPDATE invoices SET flow_token = NULL, pay_url = NULL, flow_order = NULL WHERE status IN ('pendiente','rechazado')").run();
  }
  setSetting(db, 'flow_customers_env', cfg.env);
  return true;
}
export const maskKey = (k) => (k ? `${k.slice(0, 4)}…${k.slice(-4)}` : '');

export function signParams(params, secret) {
  const str = Object.keys(params).filter((k) => k !== 's' && params[k] !== undefined && params[k] !== null).sort().map((k) => `${k}${params[k]}`).join('');
  return createHmac('sha256', secret).update(str).digest('hex');
}

// El transporte se reemplaza en las pruebas.
export const flowTransport = { fetch: (...a) => fetch(...a) };

export async function flowCall(cfg, method, service, params = {}) {
  const p = { apiKey: cfg.apiKey, ...Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])) };
  p.s = signParams(p, cfg.secret);
  const body = new URLSearchParams(p).toString();
  const url = `${FLOW_URL[cfg.env]}/${service}`;
  const res = method === 'GET'
    ? await flowTransport.fetch(`${url}?${body}`, { method: 'GET', signal: AbortSignal.timeout(30000) })
    : await flowTransport.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(30000) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = null; }
  if (!res.ok) {
    const msg = data?.message ?? `Flow respondió ${res.status}`;
    throw Object.assign(new Error(`Flow: ${msg}${data?.code ? ` (código ${data.code})` : ''}`), { flowCode: data?.code, status: res.status });
  }
  return data ?? {};
}

export const flow = {
  createCustomer: (cfg, { name, email, externalId }) => flowCall(cfg, 'POST', 'customer/create', { name, email, externalId }),
  registerCard: (cfg, { customerId, urlReturn }) => flowCall(cfg, 'POST', 'customer/register', { customerId, url_return: urlReturn }),
  registerStatus: (cfg, token) => flowCall(cfg, 'GET', 'customer/getRegisterStatus', { token }),
  unregisterCard: (cfg, customerId) => flowCall(cfg, 'POST', 'customer/unRegister', { customerId }),
  // Cobro a un cliente: si tiene tarjeta inscrita se carga automáticamente; si no, Flow le envía un enlace de pago por correo.
  collect: (cfg, { customerId, commerceOrder, subject, amount, urlConfirmation, urlReturn }) => flowCall(cfg, 'POST', 'customer/collect', {
    customerId, commerceOrder, subject, amount, currency: 'CLP', urlConfirmation, urlReturn, byEmail: 1, forward_days_after: 3, forward_times: 2,
  }),
  createPayment: (cfg, { commerceOrder, subject, amount, email, urlConfirmation, urlReturn }) => flowCall(cfg, 'POST', 'payment/create', {
    commerceOrder, subject, amount, email, currency: 'CLP', urlConfirmation, urlReturn,
  }),
  status: (cfg, token) => flowCall(cfg, 'GET', 'payment/getStatus', { token }),
  statusByOrder: (cfg, commerceId) => flowCall(cfg, 'GET', 'payment/getStatusByCommerceId', { commerceId }),
};
