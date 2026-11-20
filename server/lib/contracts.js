// Contratos con firma electrónica simple (Ley 19.799): borrador → enviado (firmado por el Proveedor)
// → firmado por el Cliente (con código al correo). El texto se congela con su huella SHA-256 al enviar.
import { randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { HttpError } from './http.js';
import { esc, fmtDateTime } from './report-html.js';
import { newToken, sha256 } from './security.js';
import { getPlan, getPromo, getSetting, setSetting } from './plans.js';
import { MODULES } from './modules.js';
import { CONTRACT_CSS, TERMS_VERSION, contractBody, fmtRut } from './contract-text.js';

export const LINK_DAYS = 30;
export const OTP_MINUTES = 15;
export const STATUS = { borrador: 'Borrador', enviado: 'Enviado a firma', firmado: 'Firmado', rechazado: 'Rechazado', anulado: 'Anulado', vencido: 'Vencido' };

export const DEFAULT_PROVIDER = { name: 'AFL Solutions', rut: '', address: '', city: 'Santiago', rep_name: 'Andrés Flores', rep_rut: '', email: 'aflores@aflsolutions.cl' };
export function providerData(db) {
  const s = getSetting(db, 'contract_provider');
  let v = {};
  try { v = s ? JSON.parse(s.value) : {}; } catch { v = {}; }
  return { ...DEFAULT_PROVIDER, ...v };
}
export const saveProvider = (db, v) => setSetting(db, 'contract_provider', JSON.stringify(v));

export function nextNumber(db, today) {
  const y = today.slice(0, 4);
  const n = db.prepare("SELECT COUNT(*) AS n FROM contracts WHERE number LIKE ?").get(`CT-${y}-%`).n + 1;
  return `CT-${y}-${String(n).padStart(3, '0')}`;
}

// Datos propuestos a partir de la empresa (plan, precio, descuentos y promoción vigentes).
export function draftFromOrg(db, org, today) {
  const plan = getPlan(db, org?.plan ?? 'pyme') ?? getPlan(db, 'pyme');
  const promo = getPromo(db, today);
  const mods = org?.modules ? JSON.parse(org.modules) : plan?.modules ?? [];
  return {
    client: { name: org?.name ?? '', rut: org?.rut ?? '', giro: '', address: '', rep_name: '', rep_rut: '', rep_email: org?.contact_email ?? '' },
    plan: {
      key: plan?.key ?? 'pyme', name: plan?.name ?? 'Pyme', modules: mods.map((m) => MODULES[m] ?? m),
      max_workers: org?.max_workers ?? plan?.max_workers ?? null, max_sites: org?.max_sites ?? plan?.max_sites ?? null, max_users: org?.max_users ?? plan?.max_users ?? null,
      price_uf: org?.price_uf ?? plan?.price_uf ?? 0, discount_pct: org?.discount_pct ?? (promo.live ? promo.pct : 0), discount_label: promo.live ? promo.label : '',
      billing: org?.billing ?? 'mensual', annual_months: plan?.annual_months ?? 11, commit_pct: plan?.commit_pct ?? 5,
      setup_uf: plan?.setup_uf ?? 0, setup_discount_pct: promo.live ? promo.setup_pct ?? 0 : 0,
      promo_conditions: promo.live && promo.conditions ? promo.conditions : '',
      start_date: org?.started_on ?? today, term_months: (org?.billing ?? 'mensual') === 'mensual' ? 1 : 12,
    },
    payment_days: 30, extra_scope: '', declarations: '',
  };
}

const short = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v, field, min, max) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${field} no es válido.`);
  return Math.round(n * 100) / 100;
};
const optInt = (v, field) => (v === null || v === '' || v === undefined ? null : Math.round(num(v, field, 1, 1e6)));

export function cleanContractData(b) {
  const c = b.client ?? {}; const p = b.plan ?? {};
  return {
    client: { name: short(c.name, 160), rut: short(c.rut, 20), giro: short(c.giro, 160), address: short(c.address, 240), rep_name: short(c.rep_name, 160), rep_rut: short(c.rep_rut, 20), rep_email: short(c.rep_email, 160).toLowerCase() },
    plan: {
      key: short(p.key, 40), name: short(p.name, 80), modules: Array.isArray(p.modules) ? p.modules.map((m) => short(m, 80)).filter(Boolean).slice(0, 30) : [],
      max_workers: optInt(p.max_workers, 'El máximo de trabajadores'), max_sites: optInt(p.max_sites, 'El máximo de obras'), max_users: optInt(p.max_users, 'El máximo de usuarios'),
      price_uf: num(p.price_uf ?? 0, 'El precio', 0, 100000), discount_pct: num(p.discount_pct ?? 0, 'El descuento', 0, 100), discount_label: short(p.discount_label, 80),
      billing: ['anual', 'anual_mensual'].includes(p.billing) ? p.billing : 'mensual', annual_months: num(p.annual_months ?? 11, 'Los meses del pago anual', 1, 12),
      commit_pct: num(p.commit_pct ?? 5, 'El descuento por compromiso anual', 0, 50),
      setup_uf: num(p.setup_uf ?? 0, 'La implementación', 0, 100000), setup_discount_pct: num(p.setup_discount_pct ?? 0, 'El descuento de implementación', 0, 100),
      coupon_code: short(p.coupon_code, 30).toUpperCase(), coupon: p.coupon && typeof p.coupon === 'object' ? p.coupon : null,
      promo_conditions: short(p.promo_conditions, 2000), start_date: /^\d{4}-\d{2}-\d{2}$/.test(p.start_date ?? '') ? p.start_date : null, term_months: Math.round(num(p.term_months ?? 12, 'El plazo', 1, 60)),
    },
    payment_days: Math.round(num(b.payment_days ?? 30, 'El plazo de pago', 0, 120)),
    extra_scope: short(b.extra_scope, 3000), declarations: short(b.declarations, 3000),
  };
}

// Lo que falta para poder enviar a firma.
export function missingForSend(data, provider, { isRut }) {
  const miss = [];
  if (!provider.name || !provider.rut || !isRut(provider.rut)) miss.push('RUT válido del Proveedor (datos del Proveedor)');
  if (!provider.address) miss.push('domicilio del Proveedor');
  if (!provider.rep_name || !provider.rep_rut || !isRut(provider.rep_rut)) miss.push('nombre y RUT del representante del Proveedor');
  const c = data.client;
  if (!c.name) miss.push('razón social del Cliente');
  if (!c.rut || !isRut(c.rut)) miss.push('RUT válido del Cliente');
  if (!c.address) miss.push('domicilio del Cliente');
  if (!c.rep_name) miss.push('nombre del representante del Cliente');
  if (!c.rep_rut || !isRut(c.rep_rut)) miss.push('RUT válido del representante del Cliente');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.rep_email)) miss.push('correo del representante del Cliente');
  if (!data.plan.start_date) miss.push('fecha de inicio del servicio');
  return miss;
}

export const rowOut = (r) => r && ({
  id: r.id, number: r.number, org_id: r.org_id, status: r.status, status_label: STATUS[r.status], data: JSON.parse(r.data_json),
  terms_version: r.terms_version, body_hash: r.body_hash, final_hash: r.final_hash, verify_code: r.verify_code,
  provider_signed_at: r.provider_signed_at, provider_signer: r.provider_signer, sent_at: r.sent_at, expires_at: r.expires_at,
  signer: r.signer_json ? JSON.parse(r.signer_json) : null, signed_at: r.signed_at, rejected_reason: r.rejected_reason,
  created_at: r.created_at, updated_at: r.updated_at, org_name: r.org_name ?? null,
});

export const logEvent = (db, id, event, detail = null, ip = null) => db.prepare('INSERT INTO contract_events (contract_id, event, detail, ip) VALUES (?,?,?,?)').run(id, event, detail ? String(detail).slice(0, 500) : null, ip);
export const otpCode = () => String(randomInt(0, 1000000)).padStart(6, '0');
export const verifyCodeNew = () => newToken().slice(0, 12).toUpperCase().replace(/(.{4})(.{4})(.{4})/, '$1-$2-$3');

// Página completa (para ver, imprimir o guardar en PDF): texto congelado + firmas + constancia.
// Logo de Prevenzo (SVG en línea: se ve en pantalla, al imprimir y en el PDF, sin depender de internet).
let LOGO = '';
try { LOGO = fs.readFileSync(new URL('../../web/logo-horizontal.svg', import.meta.url), 'utf8').replace(/<\?xml[^>]*>/, '').replace('<svg ', '<svg class="logo" '); } catch { LOGO = '<b style="font-size:22px;letter-spacing:.08em;color:#1c5a4c">PREVENZO</b>'; }

export function contractPage(db, row, { draftNote = null } = {}) {
  const data = JSON.parse(row.data_json);
  const provider = row.provider_json ? JSON.parse(row.provider_json) : providerData(db);
  const body = row.body_html ?? contractBody({ ...data, provider, number: row.number });
  const signer = row.signer_json ? JSON.parse(row.signer_json) : null;
  const events = db.prepare('SELECT event, detail, ip, at FROM contract_events WHERE contract_id = ? ORDER BY id').all(row.id);
  const sigBox = (img, name, rut, role, at, who) => `<div>${img ? `<img src="${esc(img)}" alt="Firma de ${esc(name)}">` : at ? '<span><i>Aceptado electrónicamente</i></span>' : `<span class="pend">Pendiente de firma</span>`}
    <b>${esc(name || '—')}</b>${rut ? `<span>RUT ${esc(fmtRut(rut))}</span>` : ''}<span>${esc(role)}</span><span>${esc(who)}</span>${at ? `<span>${img ? 'Firmado' : 'Aceptado'} electrónicamente el ${esc(fmtDateTime(at))}</span>` : ''}</div>`;
  const sigs = `<div class="sigs">
    ${sigBox(row.provider_sig, row.provider_signer ?? provider.rep_name, provider.rep_rut, 'Representante legal', row.provider_signed_at, provider.name)}
    ${sigBox(row.signer_sig, signer?.name ?? data.client.rep_name, signer?.rut ?? data.client.rep_rut, signer?.role ?? 'Representante legal', row.signed_at, data.client.name)}
  </div>`;
  const EV = { creado: 'Contrato creado', editado: 'Borrador editado', enviado: 'Firmado por el Proveedor y enviado a firma', abierto: 'Enlace abierto por el Cliente', codigo: 'Código de verificación enviado al correo', codigo_ok: 'Correo del firmante verificado con código', firmado: 'Firmado por el Cliente', rechazado: 'Rechazado por el Cliente', anulado: 'Anulado por el Proveedor', reenviado: 'Enlace renovado' };
  const cert = row.sent_at ? `<section class="cert"><h2>Constancia de firma electrónica</h2><table>
    <tr><th>Documento</th><td>${esc(row.number)} · ${esc(row.terms_version)}</td></tr>
    <tr><th>Estado</th><td>${esc(STATUS[row.status])}</td></tr>
    <tr><th>Huella del texto (SHA-256)</th><td class="mono">${esc(row.body_hash)}</td></tr>
    ${row.final_hash ? `<tr><th>Huella del documento firmado</th><td class="mono">${esc(row.final_hash)}</td></tr>` : ''}
    ${row.verify_code ? `<tr><th>Código de verificación</th><td class="mono">${esc(row.verify_code)} · verificable en app.prevenzo.cl/firmar.html#v=${esc(row.verify_code)}</td></tr>` : ''}
    ${signer ? `<tr><th>Firmante del Cliente</th><td>${esc(signer.name)} · RUT ${esc(fmtRut(signer.rut))} · ${esc(signer.role)} · ${esc(signer.email)}${signer.otp_verified ? ' · correo verificado con código de un solo uso' : ''}<br>IP ${esc(row.signed_ip ?? '')} · ${esc((row.signed_ua ?? '').slice(0, 140))}</td></tr>` : ''}
    ${signer ? `<tr><th>Aceptaciones</th><td>Contrato, Anexo A (Términos y condiciones ${esc(row.terms_version)}) y Anexo B (Tratamiento de datos personales). Declaró contar con facultades para representar al Cliente.</td></tr>` : ''}
    <tr><th>Registro</th><td>${events.map((e) => `${esc(fmtDateTime(e.at))} · ${esc(EV[e.event] ?? e.event)}${e.detail ? ` (${esc(e.detail)})` : ''}${e.ip ? ` · IP ${esc(e.ip)}` : ''}`).join('<br>')}</td></tr>
  </table></section>` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Contrato ${esc(row.number)} · ${esc(data.client.name)}</title><style>${CONTRACT_CSS}</style></head><body>
${draftNote ? `<div class="draft">${esc(draftNote)}</div>` : ''}
<div class="bar"><button id="print" type="button">Imprimir o guardar como PDF</button></div>
<header class="lh">${LOGO}<div class="lh-r"><b>${esc(row.number)}</b><span>${esc(row.terms_version ?? TERMS_VERSION)}</span><span>${esc(provider.name ?? 'AFL Solutions SpA')}${provider.rut ? ` · RUT ${esc(fmtRut(provider.rut))}` : ''}</span></div></header>
${body}${sigs}${cert}
<footer class="lf">Prevenzo · prevención que se ve · app.prevenzo.cl · Documento ${esc(row.number)}${row.verify_code ? ` · verificación ${esc(row.verify_code)}` : ''}</footer>
<script src="/report.js"></script></body></html>`;
}

export { TERMS_VERSION, contractBody, randomUUID, sha256, newToken };
