// Avisos automáticos: detecta lo que está por vencer o vencido y lo deja en la bandeja de cada usuario,
// y lo envía por correo o WhatsApp si la empresa lo configuró. Nunca avisa dos veces lo mismo.
import { addDaysISO, diffDays, todayISO } from './rules.js';
import { findingCode } from './queries.js';
import { sendMail } from './smtp.js';
import { emailLayout, textToHtml, toneFor, button as mailButton } from './mail-template.js';
import { normalizePhone, sendWhatsApp } from './whatsapp.js';
import { hasModule } from './modules.js';
import { appUrl, platformMail } from './accounts.js';

export const DEFAULT_DAYS_BEFORE = 2;
// Correos que nunca van a llegar (cuentas de demostración o de prueba): no se intenta enviarles.
export const undeliverable = (email) => /@(demo\.hseq\.cl|example\.(com|org|net)|[^@]*\.(test|invalid|example|localhost))$/i.test(String(email ?? '').trim());
const MAX_ATTEMPTS = 3;
const STALE_MS = 3 * 86400000;

const fmt = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}-${m}-${y}`; };
const inDays = (n) => (n === 0 ? 'hoy' : n === 1 ? 'mañana' : `en ${n} días`);

// ───────────── Configuración de integraciones ─────────────
const SECRET_KEYS = new Set(['smtp_pass', 'wa_token']);

export function getIntegrations(db, orgId) {
  const rows = db.prepare('SELECT key, value FROM integrations WHERE org_id = ?').all(orgId);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function setIntegration(db, orgId, key, value) {
  if (value === null || value === undefined || value === '') db.prepare('DELETE FROM integrations WHERE org_id = ? AND key = ?').run(orgId, key);
  else db.prepare('INSERT INTO integrations (org_id, key, value) VALUES (?,?,?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value').run(orgId, key, String(value));
}

// Vista segura para el navegador: los secretos solo se informan como "configurado".
export function publicIntegrations(cfg) {
  const out = {};
  for (const [k, v] of Object.entries(cfg)) if (!SECRET_KEYS.has(k)) out[k] = v;
  return { ...out, has_smtp_pass: Boolean(cfg.smtp_pass), has_wa_token: Boolean(cfg.wa_token) };
}

export const emailReady = (cfg) => cfg.email_enabled === '1' && Boolean(cfg.smtp_host && cfg.smtp_port && cfg.smtp_from);
export const whatsappReady = (cfg) => cfg.wa_enabled === '1' && Boolean(cfg.wa_token && cfg.wa_phone_id && cfg.wa_template);

// Correo para los avisos de una empresa: el suyo si lo configuró; si nunca configuró uno (y no lo
// desactivó), el de la plataforma (notificaciones@prevenzo.cl).
export function mailFor(cfg) {
  if (emailReady(cfg)) return smtpConfig(cfg);
  if (!cfg.smtp_host && cfg.email_enabled !== '0') {
    const p = platformMail();
    return p ? { ...p, fromName: 'Avisos Prevenzo' } : null;
  }
  return null;
}

export const smtpConfig = (cfg) => ({
  host: cfg.smtp_host, port: Number(cfg.smtp_port), security: cfg.smtp_security || 'tls',
  user: cfg.smtp_user || '', pass: cfg.smtp_pass || '', from: cfg.smtp_from, fromName: cfg.smtp_from_name || 'Avisos de prevención',
});
export const waConfig = (cfg) => ({ token: cfg.wa_token, phone_id: cfg.wa_phone_id, template: cfg.wa_template, lang: cfg.wa_lang || 'es' });

// ───────────── Generación ─────────────
function daysBefore(db, orgId) {
  const row = db.prepare("SELECT value FROM settings WHERE org_id = ? AND key = 'notify_days_before'").get(orgId);
  const n = Number(row?.value);
  return Number.isInteger(n) && n >= 0 && n <= 30 ? n : DEFAULT_DAYS_BEFORE;
}

// Encola un aviso para un usuario en cada canal que corresponda (la restricción UNIQUE evita repetidos).
// Correo y WhatsApp solo si la empresa tiene el módulo de avisos; la campana de la app, siempre.
const externalAllowed = (db, orgId) => hasModule(db.prepare('SELECT modules FROM organizations WHERE id = ?').get(orgId), 'avisos');

function enqueue(db, { org, cfg, user, topic, refId, refKey = '', title, body, link }) {
  const channels = ['app'];
  if (cfg.external !== false) {
    if (mailFor(cfg) && user.notify_email && user.email && !undeliverable(user.email)) channels.push('email');
    if (whatsappReady(cfg) && user.notify_whatsapp && normalizePhone(user.phone)) channels.push('whatsapp');
  }
  let added = 0;
  for (const channel of channels) {
    added += db.prepare(`INSERT OR IGNORE INTO notifications (org_id, user_id, channel, topic, ref_id, ref_key, title, body, link)
                         VALUES (?,?,?,?,?,?,?,?,?)`).run(org, user.id, channel, topic, refId, refKey, title, body, link ?? null).changes;
  }
  return added;
}

export function generateForOrg(db, orgId, now = new Date()) {
  const today = todayISO(now);
  const cfg = { ...getIntegrations(db, orgId), external: externalAllowed(db, orgId) };
  const before = daysBefore(db, orgId);
  const users = db.prepare('SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users WHERE org_id = ? AND active = 1').all(orgId);
  const byId = new Map(users.map((u) => [u.id, u]));
  const preventers = users.filter((u) => u.role === 'prevencionista' || u.role === 'admin_org');
  let added = 0;
  const push = (user, n) => { if (user) added += enqueue(db, { org: orgId, cfg, user, ...n }); };

  // Hallazgos por vencer (al responsable) y vencidos (al responsable y a prevención).
  const findings = db.prepare(`SELECT f.id, f.number, f.description, f.due_on, f.status, f.assignee_id, s.name AS site_name FROM findings f
    JOIN sites s ON s.id = f.site_id WHERE f.org_id = ? AND f.status IN ('abierto','en_ejecucion') AND f.due_on <= ?`).all(orgId, addDaysISO(today, before));
  for (const f of findings) {
    const left = diffDays(f.due_on, today);
    const link = `#/hallazgos?f=${f.id}`;
    if (left >= 0) {
      push(byId.get(f.assignee_id), { topic: 'finding_due', refId: f.id, refKey: f.due_on, link,
        title: `Acción por vencer ${inDays(left)}: ${findingCode(f.number)}`, body: `${f.description} · ${f.site_name} · plazo ${fmt(f.due_on)}` });
    } else {
      const n = { topic: 'finding_overdue', refId: f.id, refKey: f.due_on, link,
        title: `Acción vencida: ${findingCode(f.number)}`, body: `${f.description} · ${f.site_name} · venció el ${fmt(f.due_on)}` };
      push(byId.get(f.assignee_id), n);
      for (const p of preventers) if (p.id !== f.assignee_id) push(p, n);
    }
  }

  // Cierres esperando verificación (a prevención). La clave es el evento, así un nuevo envío vuelve a avisar.
  const toVerify = db.prepare(`SELECT f.id, f.number, f.description, s.name AS site_name,
      (SELECT MAX(e.id) FROM finding_events e WHERE e.finding_id = f.id AND e.to_status = 'por_verificar') AS ev
    FROM findings f JOIN sites s ON s.id = f.site_id WHERE f.org_id = ? AND f.status = 'por_verificar'`).all(orgId);
  for (const f of toVerify) {
    for (const p of preventers) push(p, { topic: 'finding_verify', refId: f.id, refKey: String(f.ev ?? ''), link: `#/hallazgos?f=${f.id}`,
      title: `Cierre por verificar: ${findingCode(f.number)}`, body: `${f.description} · ${f.site_name}` });
  }

  // Documentos de trabajadores: un aviso al entrar en "por vencer" y otro al vencer (a prevención).
  // Incluye cualquier documento subido con vigencia (p. ej. exámenes ocupacionales), aunque su tipo no sea obligatorio.
  const docs = db.prepare(`SELECT d.id, d.expires_on, t.name AS type_name, t.warn_days, w.id AS worker_id, w.full_name FROM worker_documents d
    JOIN document_types t ON t.id = d.type_id JOIN workers w ON w.id = d.worker_id
    WHERE d.org_id = ? AND d.superseded = 0 AND w.active = 1 AND d.expires_on IS NOT NULL AND d.expires_on <= ?`)
    .all(orgId, addDaysISO(today, 60));
  for (const d of docs) {
    const left = diffDays(d.expires_on, today);
    if (left > Math.min(d.warn_days, 60)) continue;
    const expired = left < 0;
    for (const p of preventers) push(p, { topic: expired ? 'doc_expired' : 'doc_expiring', refId: d.id, refKey: d.expires_on, link: `#/perfil?id=${d.worker_id}&tab=docs`,
      title: expired ? `Documento vencido: ${d.type_name}` : `Documento por vencer ${inDays(left)}: ${d.type_name}`,
      body: `${d.full_name} · ${expired ? 'venció' : 'vence'} el ${fmt(d.expires_on)}` });
  }

  // Inspecciones programadas para hoy o mañana (al inspector).
  const insp = db.prepare(`SELECT i.id, i.scheduled_for, i.inspector_id, t.name AS template_name, s.name AS site_name FROM inspections i
    JOIN templates t ON t.id = i.template_id JOIN sites s ON s.id = i.site_id
    WHERE i.org_id = ? AND i.status = 'programada' AND i.scheduled_for BETWEEN ? AND ?`).all(orgId, today, addDaysISO(today, 1));
  for (const i of insp) {
    push(byId.get(i.inspector_id), { topic: 'inspection_due', refId: i.id, refKey: i.scheduled_for, link: '#/inspecciones',
      title: `Inspección programada ${inDays(diffDays(i.scheduled_for, today))}`, body: `${i.template_name} · ${i.site_name}` });
  }

  // Permisos de trabajo aprobados que terminan en la próxima hora o ya terminaron sin cerrarse.
  const permits = db.prepare(`SELECT p.id, p.number, p.type, p.ends_at, p.requested_by, s.name AS site_name FROM permits p JOIN sites s ON s.id = p.site_id
    WHERE p.org_id = ? AND p.status = 'aprobado' AND p.ends_at <= ?`).all(orgId, new Date(now.getTime() + 3600000).toISOString());
  for (const p of permits) {
    const code = `PT-${String(p.number).padStart(4, '0')}`;
    const expired = p.ends_at <= now.toISOString();
    const n = { topic: expired ? 'permit_expired' : 'permit_expiring', refId: p.id, refKey: p.ends_at, link: `#/permisos?p=${p.id}`,
      title: expired ? `Permiso de trabajo vencido sin cerrar: ${code}` : `Permiso de trabajo por terminar: ${code}`,
      body: `${p.site_name} · ${expired ? 'terminó' : 'termina'} a las ${new Date(p.ends_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}. Ciérralo o renuévalo.` };
    push(byId.get(p.requested_by), n);
    if (expired) for (const u of preventers) if (u.id !== p.requested_by) push(u, n);
  }
  return added;
}

// Aviso inmediato (por ejemplo, un accidente grave) a ciertos roles.
export function notifyRoles(db, orgId, roles, n) {
  const cfg = { ...getIntegrations(db, orgId), external: externalAllowed(db, orgId) };
  const users = db.prepare(`SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users
    WHERE org_id = ? AND active = 1 AND role IN (${roles.map(() => '?').join(',')})`).all(orgId, ...roles);
  let added = 0;
  for (const user of users) added += enqueue(db, { org: orgId, cfg, user, ...n });
  return added;
}

// ───────────── Envío ─────────────
function emailHtml(n, appUrl, orgName = '') {
  const link = appUrl ? `${appUrl.replace(/\/$/, '')}/${n.link ?? ''}` : null;
  const tone = toneFor(n.kind ?? 'aviso', `${n.title} ${n.body}`);
  return emailLayout({
    title: n.title, tone, org: orgName, preheader: n.body,
    body: `${textToHtml(n.body, { tone })}${link ? mailButton(link, 'Abrir en Prevenzo') : ''}`,
    footer: 'Aviso automático del sistema de gestión de prevención. Puedes desactivar estos correos en Configuración → Mi cuenta.',
  });
}

export async function dispatch(db, { now = new Date(), senders = {} } = {}) {
  const send = { email: senders.email ?? sendMail, whatsapp: senders.whatsapp ?? sendWhatsApp };
  const pending = db.prepare(`SELECT n.*, u.email, u.phone, (SELECT name FROM organizations WHERE id = n.org_id) AS org_name FROM notifications n JOIN users u ON u.id = n.user_id
    WHERE n.channel IN ('email','whatsapp') AND n.sent_at IS NULL AND n.attempts < ? ORDER BY n.id LIMIT 100`).all(MAX_ATTEMPTS);
  const result = { sent: 0, failed: 0 };
  const cfgs = new Map();
  for (const n of pending) {
    if (now.getTime() - new Date(n.created_at).getTime() > STALE_MS) {
      db.prepare('UPDATE notifications SET attempts = ?, error = ? WHERE id = ?').run(MAX_ATTEMPTS, 'Expirado sin enviar', n.id);
      continue;
    }
    if (!cfgs.has(n.org_id)) cfgs.set(n.org_id, getIntegrations(db, n.org_id));
    const cfg = cfgs.get(n.org_id);
    try {
      if (n.channel === 'email') {
        const mail = mailFor(cfg);
        if (!mail) throw new Error('El correo está desactivado.');
        const url = cfg.app_url || appUrl();
        await send.email(mail, { to: n.email, subject: n.title, text: `${n.title}\n\n${n.body}\n\n${url.replace(/\/$/, '')}/${n.link ?? ''}`, html: emailHtml(n, url, n.org_name) });
      } else {
        if (!whatsappReady(cfg)) throw new Error('WhatsApp está desactivado.');
        await send.whatsapp(waConfig(cfg), { to: n.phone, title: n.title, body: n.body });
      }
      db.prepare('UPDATE notifications SET sent_at = ?, attempts = attempts + 1, error = NULL WHERE id = ?').run(now.toISOString(), n.id);
      result.sent += 1;
    } catch (err) {
      db.prepare('UPDATE notifications SET attempts = attempts + 1, error = ? WHERE id = ?').run(String(err?.message ?? err).slice(0, 300), n.id);
      result.failed += 1;
    }
  }
  return result;
}

// Ciclo completo para todas las empresas (lo llama el servidor cada cierto tiempo).
export async function runAll(db, { now = new Date(), senders } = {}) {
  let created = 0;
  for (const { id } of db.prepare('SELECT id FROM organizations WHERE active = 1').all()) created += generateForOrg(db, id, now);
  const sent = await dispatch(db, { now, senders });
  return { created, ...sent };
}
