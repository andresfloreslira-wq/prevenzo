// Botón de emergencia: alertas, reglas de aviso ("flujograma de comunicación"), entregas por
// push, correo y WhatsApp, y escalamiento por niveles cuando nadie confirma la recepción.
import { randomBytes } from 'node:crypto';
import { healthLine } from './worker-health.js';
import { HttpError } from './http.js';
import { appUrl, queueMail } from './accounts.js';
import { getIntegrations, undeliverable, waConfig, whatsappReady } from './notify.js';
import { normalizePhone, sendWhatsApp } from './whatsapp.js';
import { can } from './rules.js';
import { hasModule } from './modules.js';
import { ACCIDENT_TYPES, DEFAULT_RULES, PROTOCOL_ROLES, SEVERITY_KEYS, TYPE_KEYS, isCritical, protocolFor, severityLabel, typeLabel, typeShort } from '../../web/js/alert-guide.js';

export { ACCIDENT_TYPES, PROTOCOL_ROLES, SEVERITY_KEYS, TYPE_KEYS, isCritical, protocolFor };
export const ALERT_STATUSES = ['activa', 'recibida', 'en_atencion', 'cerrada'];
export const CHANNELS = ['push', 'email', 'whatsapp'];
export const RECIPIENT_ROLES = ['prevencionista', 'admin_org', 'supervisor', 'gerencia'];
export const MAX_LEVELS = 3;
const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
const READY = new WeakSet();

export const SOURCES = ['app', 'qr', 'dispositivo'];
const ALERT_COLUMNS = `
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT,
  type TEXT NOT NULL, severity TEXT NOT NULL, description TEXT, affected TEXT, worker_id TEXT,
  lat REAL, lon REAL, accuracy REAL, photo_file_id TEXT,
  reporter_user_id TEXT, reporter_name TEXT, reporter_phone TEXT, reporter_rut TEXT,
  source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','qr','dispositivo')),
  status TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','recibida','en_atencion','cerrada')),
  created_at TEXT NOT NULL DEFAULT ${NOW}, reported_at TEXT,
  acknowledged_at TEXT, closed_at TEXT, closed_by TEXT, outcome TEXT, false_alarm INTEGER NOT NULL DEFAULT 0,
  accident_id TEXT, plan_json TEXT NOT NULL DEFAULT '[]', next_at TEXT,
  event_at TEXT, device_id TEXT, bitacora_json TEXT, captured_json TEXT`;
const LATE_COLUMNS = ['event_at', 'device_id', 'bitacora_json', 'captured_json'];

// La primera versión solo admitía source 'app' o 'qr' (CHECK): SQLite no cambia un CHECK, así que la
// tabla se reconstruye una vez, conservando las filas.
function migrateAlerts(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'alerts'").get();
  if (!row) { db.exec(`CREATE TABLE alerts (${ALERT_COLUMNS})`); return; }
  if (row.sql.includes("'dispositivo'")) {
    const have = new Set(db.prepare('PRAGMA table_info(alerts)').all().map((c) => c.name));
    for (const c of LATE_COLUMNS) if (!have.has(c)) db.exec(`ALTER TABLE alerts ADD COLUMN ${c} TEXT`);
    return;
  }
  const old = db.prepare('PRAGMA table_info(alerts)').all().map((c) => c.name);
  db.exec('SAVEPOINT alerts_migrate');
  try {
    db.exec('DROP TABLE IF EXISTS alerts_new');
    db.exec(`CREATE TABLE alerts_new (${ALERT_COLUMNS})`);
    const cols = old.filter((c) => /^[a-z_]+$/.test(c)).join(', ');
    db.exec(`INSERT INTO alerts_new (${cols}) SELECT ${cols} FROM alerts`);
    db.exec('DROP TABLE alerts');
    db.exec('ALTER TABLE alerts_new RENAME TO alerts');
    db.exec('RELEASE alerts_migrate');
  } catch (err) {
    db.exec('ROLLBACK TO alerts_migrate');
    db.exec('RELEASE alerts_migrate');
    throw err;
  }
}

export function ensureAlertSchema(db) {
  if (READY.has(db)) return;
  migrateAlerts(db);
  db.exec(`
CREATE INDEX IF NOT EXISTS idx_alerts_org ON alerts (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_next ON alerts (next_at) WHERE next_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS alert_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id TEXT NOT NULL, org_id TEXT NOT NULL,
  kind TEXT NOT NULL, user_id TEXT, actor_name TEXT, detail TEXT, at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_alert_events ON alert_events (alert_id, id);
CREATE TABLE IF NOT EXISTS alert_rules (
  org_id TEXT PRIMARY KEY, rules_json TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT ${NOW}, updated_by TEXT
);
CREATE TABLE IF NOT EXISTS alert_contacts (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, role_label TEXT, phone TEXT, email TEXT,
  call INTEGER NOT NULL DEFAULT 1, public INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_alert_contacts ON alert_contacts (org_id, sort);
CREATE TABLE IF NOT EXISTS alert_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, alert_id TEXT NOT NULL, org_id TEXT NOT NULL, level INTEGER NOT NULL, rule_id TEXT,
  recipient TEXT NOT NULL, user_id TEXT, contact_id TEXT, name TEXT, address TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('push','email','whatsapp','app')),
  status TEXT NOT NULL DEFAULT 'pendiente', error TEXT, at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (alert_id, recipient, channel)
);
CREATE INDEX IF NOT EXISTS idx_alert_deliv_user ON alert_deliveries (user_id, alert_id);
CREATE TABLE IF NOT EXISTS alert_protocol (
  alert_id TEXT NOT NULL, item TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, user_id TEXT, actor_name TEXT, at TEXT NOT NULL,
  PRIMARY KEY (alert_id, item)
);
CREATE TABLE IF NOT EXISTS alert_tokens (
  site_id TEXT PRIMARY KEY, org_id TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS alert_devices (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, user_id TEXT NOT NULL, site_id TEXT,
  token_hash TEXT NOT NULL UNIQUE, label TEXT, user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}, last_used_at TEXT,
  revoked_at TEXT, revoked_by TEXT, revoked_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_alert_devices_org ON alert_devices (org_id, user_id);`);
  READY.add(db);
}

const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const bad = (m) => new HttpError(400, m);

// ───────────── Reglas de aviso ─────────────
const ALL = ['push', 'email', 'whatsapp'];
export { DEFAULT_RULES };

// Reglas de la empresa; la primera vez se crean las de fábrica.
export function getRules(db, orgId) {
  ensureAlertSchema(db);
  const row = db.prepare('SELECT rules_json FROM alert_rules WHERE org_id = ?').get(orgId);
  if (row) return parse(row.rules_json, []);
  const rules = DEFAULT_RULES();
  db.prepare('INSERT OR IGNORE INTO alert_rules (org_id, rules_json) VALUES (?,?)').run(orgId, JSON.stringify(rules));
  return rules;
}

export function listContacts(db, orgId) {
  ensureAlertSchema(db);
  return db.prepare('SELECT id, name, role_label, phone, email, call, public FROM alert_contacts WHERE org_id = ? ORDER BY sort, name').all(orgId)
    .map((c) => ({ ...c, call: Boolean(c.call), public: Boolean(c.public) }));
}

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (v, label, max, optional = true) => {
  if (v === undefined || v === null || String(v).trim() === '') { if (optional) return null; throw bad(`Falta ${label}.`); }
  if (typeof v !== 'string') throw bad(`${label} no es válido.`);
  const s = v.trim();
  if (s.length > max) throw bad(`${label}: máximo ${max} caracteres.`);
  return s;
};

export function cleanContacts(list) {
  if (!Array.isArray(list) || list.length > 60) throw bad('La lista de contactos no es válida (máximo 60).');
  return list.map((c, i) => {
    if (!c || typeof c !== 'object') throw bad('Un contacto no es válido.');
    const id = typeof c.id === 'string' && UUID_RE.test(c.id) ? c.id.toLowerCase() : null;
    if (!id) throw bad('Un contacto no tiene identificador válido.');
    const name = text(c.name, 'El nombre del contacto', 120, false);
    const phone = text(c.phone, 'El teléfono', 30);
    if (phone && !/^[+\d][\d\s-]{2,29}$/.test(phone)) throw bad(`El teléfono de ${name} no es válido.`);
    const email = text(c.email, 'El correo', 200)?.toLowerCase() ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad(`El correo de ${name} no es válido.`);
    if (!phone && !email) throw bad(`Indica un teléfono o un correo para ${name}.`);
    return { id, name, role_label: text(c.role_label, 'El cargo', 120), phone, email, call: c.call !== false, public: c.public === true, sort: i };
  });
}

// Valida las reglas que envía la pantalla de configuración (usuarios y contactos deben existir).
export function cleanRules(db, orgId, rules, contacts) {
  if (!Array.isArray(rules) || rules.length > 20) throw bad('Las reglas no son válidas (máximo 20).');
  const contactIds = new Set(contacts.map((c) => c.id));
  const userOk = db.prepare("SELECT 1 FROM users WHERE id = ? AND org_id = ? AND active = 1 AND role <> 'mandante'");
  const siteOk = db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?');
  const ids = new Set();
  return rules.map((r, ri) => {
    if (!r || typeof r !== 'object') throw bad('Una regla no es válida.');
    const id = typeof r.id === 'string' && ID_RE.test(r.id) ? r.id : `regla-${ri + 1}`;
    if (ids.has(id)) throw bad('Hay dos reglas con el mismo identificador.');
    ids.add(id);
    const name = text(r.name, 'El nombre de la regla', 80, false);
    const types = (Array.isArray(r.types) ? r.types : []).filter((t) => TYPE_KEYS.includes(t));
    const severities = (Array.isArray(r.severities) ? r.severities : []).filter((s) => SEVERITY_KEYS.includes(s));
    const sites = (Array.isArray(r.sites) ? r.sites : []).filter((s) => typeof s === 'string' && siteOk.get(s, orgId));
    if (!Array.isArray(r.levels) || !r.levels.length || r.levels.length > MAX_LEVELS) throw bad(`La regla "${name}" debe tener entre 1 y ${MAX_LEVELS} niveles.`);
    let prev = 0;
    const levels = r.levels.map((lv, li) => {
      let after = li === 0 ? 0 : Number(lv?.after_min);
      if (li > 0 && (!Number.isInteger(after) || after < 1 || after > 240)) throw bad(`Nivel ${li + 1} de "${name}": los minutos deben estar entre 1 y 240.`);
      if (li > 0 && after <= prev) throw bad(`Nivel ${li + 1} de "${name}": debe esperar más minutos que el nivel anterior.`);
      prev = after;
      const list = Array.isArray(lv?.recipients) ? lv.recipients : [];
      if (list.length > 30) throw bad(`Nivel ${li + 1} de "${name}": máximo 30 destinatarios.`);
      const recipients = list.map((x) => {
        const channels = (Array.isArray(x?.channels) ? x.channels : []).filter((c, i, a) => CHANNELS.includes(c) && a.indexOf(c) === i);
        if (x?.kind === 'role') {
          if (!RECIPIENT_ROLES.includes(x.role)) throw bad('Un rol de destinatario no es válido.');
          return { kind: 'role', role: x.role, site_only: x.site_only === true, channels };
        }
        if (x?.kind === 'user') {
          if (typeof x.user_id !== 'string' || !userOk.get(x.user_id, orgId)) throw bad('Un usuario destinatario no existe o está inactivo.');
          return { kind: 'user', user_id: x.user_id, channels };
        }
        if (x?.kind === 'contact') {
          if (!contactIds.has(x.contact_id)) throw bad('Un contacto destinatario no existe.');
          return { kind: 'contact', contact_id: x.contact_id, channels: channels.filter((c) => c !== 'push') };
        }
        throw bad('Un destinatario no es válido.');
      }).filter((x) => x.channels.length);
      after = li === 0 ? 0 : after;
      return { after_min: after, recipients };
    });
    return { id, name, active: r.active !== false, types, severities, sites, levels };
  });
}

export function saveConfig(db, orgId, userId, { rules, contacts }) {
  ensureAlertSchema(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM alert_contacts WHERE org_id = ?').run(orgId);
    const ins = db.prepare('INSERT INTO alert_contacts (id, org_id, name, role_label, phone, email, call, public, sort) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const c of contacts) {
      if (db.prepare('SELECT 1 FROM alert_contacts WHERE id = ?').get(c.id)) throw new HttpError(409, 'El identificador de un contacto ya está en uso.');
      ins.run(c.id, orgId, c.name, c.role_label, c.phone, c.email, c.call ? 1 : 0, c.public ? 1 : 0, c.sort);
    }
    db.prepare(`INSERT INTO alert_rules (org_id, rules_json, updated_at, updated_by) VALUES (?,?,?,?)
      ON CONFLICT (org_id) DO UPDATE SET rules_json = excluded.rules_json, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .run(orgId, JSON.stringify(rules), new Date().toISOString(), userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const matches = (rule, a) => rule.active !== false
  && (!rule.types?.length || rule.types.includes(a.type))
  && (!rule.severities?.length || rule.severities.includes(a.severity))
  && (!rule.sites?.length || rule.sites.includes(a.site_id));

// Pasos del flujo para una alerta: cada nivel de cada regla que aplica. Si ninguna aplica,
// igual se avisa a prevención y a la administración (nunca una alerta queda sin destinatario).
export function buildPlan(rules, alert) {
  const steps = [];
  for (const rule of rules.filter((r) => matches(r, alert))) {
    rule.levels.forEach((lv, i) => steps.push({ rule_id: rule.id, rule_name: rule.name, level: i + 1, after_min: i === 0 ? 0 : lv.after_min, recipients: lv.recipients, done: false }));
  }
  if (!steps.length) steps.push({ rule_id: 'respaldo', rule_name: 'Respaldo', level: 1, after_min: 0, done: false, recipients: [{ kind: 'role', role: 'prevencionista', channels: ALL }, { kind: 'role', role: 'admin_org', channels: ALL }] });
  return steps;
}

const nextAt = (plan, createdAt) => {
  const base = Date.parse(createdAt);
  const pending = plan.filter((s) => !s.done).map((s) => base + s.after_min * 60000);
  return pending.length ? new Date(Math.min(...pending)).toISOString() : null;
};

// Personas concretas de una lista de destinatarios (sin repetir y sin quien reportó).
export function resolveRecipients(db, alert, recipients) {
  const out = new Map();
  const access = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?');
  const add = (key, person, channels) => {
    const cur = out.get(key);
    if (cur) { for (const c of channels) if (!cur.channels.includes(c)) cur.channels.push(c); return; }
    out.set(key, { key, ...person, channels: [...channels] });
  };
  for (const r of recipients ?? []) {
    if (r.kind === 'role' || r.kind === 'user') {
      const users = r.kind === 'role'
        ? db.prepare('SELECT id, full_name, email, phone, role FROM users WHERE org_id = ? AND active = 1 AND role = ?').all(alert.org_id, r.role)
        : db.prepare("SELECT id, full_name, email, phone, role FROM users WHERE id = ? AND org_id = ? AND active = 1 AND role <> 'mandante'").all(r.user_id, alert.org_id);
      for (const u of users) {
        if (u.id === alert.reporter_user_id) continue;
        if (r.kind === 'role' && (r.site_only || u.role === 'mandante') && alert.site_id) {
          // "De la obra": quien tiene la obra asignada; sin obras asignadas, ve todas.
          const sites = access.all(u.id).map((x) => x.site_id);
          if (sites.length && !sites.includes(alert.site_id)) continue;
          if (u.role === 'mandante' && !sites.length) continue;
        }
        add(`user:${u.id}`, { kind: 'user', user_id: u.id, name: u.full_name, email: u.email, phone: u.phone }, r.channels);
      }
    } else if (r.kind === 'contact') {
      const c = db.prepare('SELECT id, name, role_label, phone, email FROM alert_contacts WHERE id = ? AND org_id = ?').get(r.contact_id, alert.org_id);
      if (c) add(`contact:${c.id}`, { kind: 'contact', contact_id: c.id, name: c.role_label ? `${c.name} (${c.role_label})` : c.name, email: c.email, phone: c.phone }, r.channels.filter((x) => x !== 'push'));
    }
  }
  return [...out.values()];
}

// ───────────── Mensajes ─────────────
const mapsUrl = (a) => (a.lat !== null && a.lat !== undefined && a.lon !== null && a.lon !== undefined ? `https://maps.google.com/?q=${a.lat},${a.lon}` : null);
export const alertLink = (id) => `${appUrl()}/#/alertas/${id}`;
const when = (iso) => new Date(iso).toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' });

export function loadInfo(db, alert) {
  const site = alert.site_id ? db.prepare('SELECT name FROM sites WHERE id = ?').get(alert.site_id) : null;
  const org = db.prepare('SELECT name FROM organizations WHERE id = ?').get(alert.org_id);
  return { siteName: site?.name ?? 'Sin obra indicada', orgName: org?.name ?? '' };
}

export function alertSubject(alert, siteName) {
  const sev = alert.severity === 'fatal' ? 'VIDA EN RIESGO' : severityLabel(alert.severity).toLowerCase();
  return `🚨 EMERGENCIA · ${typeShort(alert.type)} ${sev} · ${siteName}`;
}

export const bitacoraOf = (alert) => parse(alert?.bitacora_json, null);
export const BITACORA_ICON = { ok: '✅', aviso: '🟡', falta: '⚠️', info: 'ℹ️' };
const SOURCE_NOTE = { qr: ' (código QR)', dispositivo: ' (botón del celular, sin sesión)' };

// Afectado: a la gente de la empresa con RUT, cargo y obra; a los contactos externos solo nombre y cargo.
function affectedLine(alert, snap, internal) {
  const w = snap?.worker;
  if (!w) return alert.affected ? [`Afectado: ${alert.affected}`] : [];
  if (!internal) return [`Afectado: ${w.full_name}${w.job_title ? ` (${w.job_title})` : ''}`];
  const health = healthLine(w.health);
  return [`Afectado: ${[w.full_name, w.rut_fmt ? `RUT ${w.rut_fmt}` : null, w.job_title, w.site_name ? `trabaja en ${w.site_name}` : null].filter(Boolean).join(' · ')}`,
    ...(health ? [`Datos de emergencia: ${health}`] : []),
    ...(w.health?.derivation?.common ? [`Derivación: accidente laboral → mutual u organismo administrador · otra urgencia → ${w.health.derivation.common}`] : [])];
}

// Documento de respaldo de cada ítem de la bitácora (vista para imprimir o guardar como PDF).
// Con user, solo los que esa persona puede abrir; sin user (correo interno), todos.
const REF = {
  ast: { path: (id) => `/api/reports/ast/${id}`, ok: (u) => can(u, 'charlas.read') },
  charla: { path: (id) => `/api/reports/charla/${id}`, ok: (u) => can(u, 'charlas.read') },
  epp: { path: (id) => `/api/reports/epp/${id}`, ok: (u) => can(u, 'people.read') },
  permiso: { path: (id) => `/api/reports/permiso/${id}`, ok: (u) => can(u, 'permits.read') && hasModule({ modules: u.org_modules }, 'permisos') },
  file: { path: (id) => `/api/files/${id}`, ok: (u) => can(u, 'people.read') },
};
export function refLinks(refs, user = null) {
  return (refs ?? []).filter((r) => REF[r.kind] && (!user || REF[r.kind].ok(user))).map((r) => ({ kind: r.kind, label: r.label, url: REF[r.kind].path(encodeURIComponent(r.id)) }));
}
export const alertReportUrl = (id) => `/api/reports/alerta/${id}`;

export function bitacoraText(snap, { links = true } = {}) {
  if (!snap?.items?.length) return [];
  const base = appUrl();
  return [
    '', `Bitácora del trabajador (${snap.faltas ? `${snap.faltas} falta(s)` : 'todo lo exigido al día'}):`,
    ...snap.items.flatMap((i) => [
      `${BITACORA_ICON[i.status] ?? '•'} ${i.label}${i.required === false ? ' (informativo)' : ''}: ${i.detail}`,
      ...(links ? refLinks(i.refs).map((l) => `    PDF ${l.label}: ${base}${l.url}`) : []),
    ]),
  ];
}

function emailText(alert, info, { internal, level }) {
  const map = mapsUrl(alert);
  const snap = bitacoraOf(alert);
  const lines = [
    `Se reportó una emergencia en ${info.siteName}${info.orgName ? ` (${info.orgName})` : ''}.${level > 1 ? ` Aviso de nivel ${level}: nadie ha confirmado la recepción todavía.` : ''}`,
    '',
    `Tipo: ${typeLabel(alert.type)}`,
    `Gravedad: ${severityLabel(alert.severity)}`,
    `Obra: ${info.siteName}`,
    ...affectedLine(alert, snap, internal),
    `Reportó: ${alert.reporter_name ?? '—'}${alert.reporter_phone ? ` · ${alert.reporter_phone}` : ''}${SOURCE_NOTE[alert.source] ?? ''}`,
    ...(alert.event_at ? [`Hora del evento: ${when(alert.event_at)}`, `Aviso enviado: ${when(alert.created_at)}`] : [`Hora: ${when(alert.created_at)}`]),
    ...(alert.description ? [`Detalle: ${alert.description}`] : []),
    ...(map ? [`Ubicación: ${map}`] : []),
  ];
  if (internal) lines.push(...bitacoraText(snap));
  if (internal) lines.push('', `Reporte de la alerta (PDF): ${appUrl()}${alertReportUrl(alert.id)}`);
  if (internal) lines.push('', 'Abre la alerta y confirma que la recibiste:', alertLink(alert.id));
  else if (alert.reporter_phone) lines.push('', `Para coordinar, llama a quien avisó: ${alert.reporter_phone}.`);
  return lines.join('\n');
}

const waBody = (alert, info) => [
  `${severityLabel(alert.severity)} en ${info.siteName}.`,
  alert.affected ? `Afectado: ${alert.affected}.` : '',
  alert.description ? alert.description : '',
  `Avisa: ${alert.reporter_name ?? '—'}${alert.reporter_phone ? ` ${alert.reporter_phone}` : ''}.`,
  mapsUrl(alert) ?? '',
].filter(Boolean).join(' ');

// Push: con sirena (urgente, insistente, vibración larga y botones) solo si la alerta es crítica
// (accidente o gravedad grave / vida en riesgo); si no, un aviso normal.
export function pushPayload(alert, info, level = 1) {
  const critical = isCritical(alert);
  const base = {
    title: `${critical ? '🚨' : '🔔'} ${typeShort(alert.type)} · ${critical ? severityLabel(alert.severity).toUpperCase() : severityLabel(alert.severity)}`,
    body: `${info.siteName}${alert.affected ? ` · ${alert.affected}` : ''}${alert.description ? ` · ${alert.description}` : ''} · avisa ${alert.reporter_name ?? '—'}${level > 1 ? ` (nivel ${level}, sin respuesta)` : ''}`,
    url: `/#/alertas/${alert.id}`, tag: `alerta-${alert.id}`,
  };
  if (!critical) return { ...base, kind: 'aviso', requireInteraction: false };
  return {
    ...base, kind: 'emergencia', requireInteraction: true,
    vibrate: [900, 250, 900, 250, 900, 250, 900, 250, 900],
    actions: [{ action: 'recibido', title: 'Recibido' }, { action: 'voy', title: 'Voy en camino' }],
  };
}
export const pushOptions = (alert) => (isCritical(alert)
  ? { urgency: 'high', ttl: 600, topic: `alerta-${alert.id.slice(0, 8)}` }
  : { urgency: 'normal', ttl: 3600, topic: `alerta-${alert.id.slice(0, 8)}` });

export const loadPush = async () => {
  try { return await import('./webpush.js'); } catch { return null; }
};

// Envíos en curso (las pruebas los esperan). senders.whatsapp se puede reemplazar en las pruebas.
export const alertOutbox = { pending: [], senders: { whatsapp: sendWhatsApp, push: null } };
export const flushAlertSends = async () => { while (alertOutbox.pending.length) await Promise.allSettled(alertOutbox.pending.splice(0)); };

export function addEvent(db, alert, kind, { userId = null, name = null, detail = null, at = new Date() } = {}) {
  db.prepare('INSERT INTO alert_events (alert_id, org_id, kind, user_id, actor_name, detail, at) VALUES (?,?,?,?,?,?,?)')
    .run(alert.id, alert.org_id, kind, userId, name, detail, at.toISOString());
}

// Ejecuta un paso (nivel) del flujo: registra cada entrega y envía sin bloquear la respuesta.
function runStep(db, alert, step, now) {
  const people = resolveRecipients(db, alert, step.recipients);
  const cfg = getIntegrations(db, alert.org_id);
  const wa = whatsappReady(cfg);
  const info = loadInfo(db, alert);
  const ins = db.prepare(`INSERT OR IGNORE INTO alert_deliveries (alert_id, org_id, level, rule_id, recipient, user_id, contact_id, name, address, channel, status, error, at)
                          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const jobs = [];
  let added = 0;
  for (const p of people) {
    for (const ch of p.channels) {
      let address = null;
      let status = 'pendiente';
      let error = null;
      if (ch === 'push') {
        if (!p.user_id) continue;
      } else if (ch === 'email') {
        address = p.email ?? null;
        if (!address) { status = 'omitido'; error = 'Sin correo registrado'; } else if (undeliverable(address)) { status = 'omitido'; error = 'Correo de prueba (no se envía)'; }
      } else if (ch === 'whatsapp') {
        address = normalizePhone(p.phone);
        if (!wa) { status = 'omitido'; error = 'WhatsApp de la empresa no configurado (se usa el WhatsApp del teléfono)'; } else if (!address) { status = 'omitido'; error = 'Sin teléfono válido'; }
      }
      const r = ins.run(alert.id, alert.org_id, step.level, step.rule_id, p.key, p.user_id ?? null, p.contact_id ?? null, p.name, address, ch, status, error, now.toISOString());
      if (!r.changes) continue; // ya se le envió por este canal en un nivel anterior
      added += 1;
      if (status === 'pendiente') jobs.push({ id: Number(r.lastInsertRowid), p, ch, address });
    }
    // Bandeja de avisos de la app (campana), una vez por alerta.
    if (p.user_id) {
      db.prepare(`INSERT OR IGNORE INTO notifications (org_id, user_id, channel, topic, ref_id, ref_key, title, body, link) VALUES (?,?,'app','alert',?,'',?,?,?)`)
        .run(alert.org_id, p.user_id, alert.id, alertSubject(alert, info.siteName).replace('🚨 ', ''), alert.description || typeLabel(alert.type), `#/alertas?id=${alert.id}`);
    }
  }
  if (step.level > 1 && added) addEvent(db, alert, 'escalada', { detail: `Nivel ${step.level} · ${step.rule_name} (${step.after_min} min sin respuesta)`, at: now });

  const set = db.prepare('UPDATE alert_deliveries SET status = ?, error = ?, at = ? WHERE id = ?');
  const promise = (async () => {
    const subject = alertSubject(alert, info.siteName);
    const push = jobs.some((j) => j.ch === 'push') ? (alertOutbox.senders.push ? { pushToUsers: alertOutbox.senders.push } : await loadPush()) : null;
    await Promise.all(jobs.map(async (j) => {
      try {
        if (j.ch === 'email') {
          const ok = queueMail(db, { to: j.address, subject, text: emailText(alert, info, { internal: j.p.kind === 'user', level: step.level }), kind: 'urgente' });
          set.run(ok ? 'enviado' : 'omitido', ok ? null : 'El correo de la plataforma no está configurado', new Date().toISOString(), j.id);
        } else if (j.ch === 'whatsapp') {
          await alertOutbox.senders.whatsapp(waConfig(cfg), { to: j.address, title: subject.replace('🚨 ', ''), body: waBody(alert, info) });
          set.run('enviado', null, new Date().toISOString(), j.id);
        } else if (j.ch === 'push') {
          if (!push?.pushToUsers) { set.run('omitido', 'Notificaciones push no disponibles', new Date().toISOString(), j.id); return; }
          const r = await push.pushToUsers(db, [j.p.user_id], pushPayload(alert, info, step.level), pushOptions(alert));
          if (r?.sent) set.run('enviado', null, new Date().toISOString(), j.id);
          else if (r?.failed) set.run('error', 'No se pudo entregar al teléfono', new Date().toISOString(), j.id);
          else set.run('sin_dispositivo', 'No activó las notificaciones en su teléfono', new Date().toISOString(), j.id);
        }
      } catch (err) {
        try { set.run('error', String(err?.message ?? err).slice(0, 300), new Date().toISOString(), j.id); } catch { /* base cerrada */ }
      }
    }));
  })();
  alertOutbox.pending.push(promise);
  if (alertOutbox.pending.length > 200) alertOutbox.pending.splice(0, alertOutbox.pending.length - 200);
  return promise;
}

// ───────────── Ciclo de vida ─────────────
export const getAlert = (db, id) => { ensureAlertSchema(db); return db.prepare('SELECT * FROM alerts WHERE id = ?').get(id) ?? null; };

// Crea la alerta (idempotente por id: la cola sin señal puede reenviarla) y dispara el nivel 1.
export function createAlert(db, data, now = new Date()) {
  ensureAlertSchema(db);
  const existing = getAlert(db, data.id);
  if (existing) {
    if (existing.org_id !== data.org_id) throw new HttpError(409, 'El identificador ya está en uso.');
    return { alert: existing, duplicate: true };
  }
  const createdAt = now.toISOString();
  const draft = { ...data, created_at: createdAt };
  const plan = buildPlan(getRules(db, data.org_id), draft);
  const r = db.prepare(`INSERT OR IGNORE INTO alerts (id, org_id, site_id, type, severity, description, affected, worker_id, lat, lon, accuracy, photo_file_id,
      reporter_user_id, reporter_name, reporter_phone, reporter_rut, source, status, created_at, reported_at, plan_json, next_at, event_at, device_id, bitacora_json, captured_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'activa',?,?,?,?,?,?,?,?)`)
    .run(data.id, data.org_id, data.site_id ?? null, data.type, data.severity, data.description ?? null, data.affected ?? null, data.worker_id ?? null,
      data.lat ?? null, data.lon ?? null, data.accuracy ?? null, data.photo_file_id ?? null, data.reporter_user_id ?? null, data.reporter_name ?? null,
      data.reporter_phone ?? null, data.reporter_rut ?? null, SOURCES.includes(data.source) ? data.source : 'app', createdAt, data.reported_at ?? null, JSON.stringify(plan), null,
      data.event_at ?? null, data.device_id ?? null, data.bitacora ? JSON.stringify(data.bitacora) : null,
      // Valores capturados al reportar: no cambian aunque la administración corrija hora o ubicación después.
      JSON.stringify({ event_at: data.event_at ?? createdAt, site_id: data.site_id ?? null, lat: data.lat ?? null, lon: data.lon ?? null, accuracy: data.accuracy ?? null, site_from: data.site_from ?? null }));
  if (!r.changes) return { alert: getAlert(db, data.id), duplicate: true };
  const alert = getAlert(db, data.id);
  const createdNote = { qr: 'Reportada desde el código QR de la obra', dispositivo: `Reportada con el botón de emergencia del celular, sin sesión iniciada${data.device_label ? ` (${data.device_label})` : ''}` }[data.source] ?? null;
  addEvent(db, alert, 'creada', { userId: data.reporter_user_id ?? null, name: data.reporter_name ?? null, detail: createdNote, at: now });
  const promises = [];
  for (const step of plan.filter((s) => s.after_min === 0)) { step.done = true; promises.push(runStep(db, alert, step, now)); }
  db.prepare('UPDATE alerts SET plan_json = ?, next_at = ? WHERE id = ?').run(JSON.stringify(plan), nextAt(plan, createdAt), alert.id);
  return { alert: getAlert(db, alert.id), duplicate: false, sending: Promise.all(promises) };
}

// Escalamiento: lo llama el servidor cada 15-60 s. Barato: solo mira alertas con un nivel pendiente vencido.
export async function alertEscalations(db, now = new Date()) {
  ensureAlertSchema(db);
  const due = db.prepare('SELECT * FROM alerts WHERE next_at IS NOT NULL AND next_at <= ? ORDER BY next_at LIMIT 50').all(now.toISOString());
  const promises = [];
  let steps = 0;
  for (const alert of due) {
    if (alert.status !== 'activa' || alert.acknowledged_at) {
      db.prepare('UPDATE alerts SET next_at = NULL WHERE id = ?').run(alert.id);
      continue;
    }
    const plan = parse(alert.plan_json, []);
    const base = Date.parse(alert.created_at);
    for (const step of plan) {
      if (step.done || base + step.after_min * 60000 > now.getTime()) continue;
      step.done = true; // se marca antes de enviar: dos ciclos seguidos no lo repiten
      steps += 1;
      promises.push(runStep(db, alert, step, now));
    }
    db.prepare('UPDATE alerts SET plan_json = ?, next_at = ? WHERE id = ?').run(JSON.stringify(plan), nextAt(plan, alert.created_at), alert.id);
  }
  await Promise.allSettled(promises);
  return { alerts: due.length, steps };
}

export const isRecipient = (db, alertId, userId) => Boolean(db.prepare('SELECT 1 FROM alert_deliveries WHERE alert_id = ? AND user_id = ? LIMIT 1').get(alertId, userId));

// "Recibido" o "Voy en camino": detiene el escalamiento y avisa a quien reportó.
export function ackAlert(db, alert, user, kind, now = new Date()) {
  if (alert.status === 'cerrada') throw new HttpError(409, 'La alerta ya está cerrada.');
  const dup = db.prepare('SELECT 1 FROM alert_events WHERE alert_id = ? AND user_id = ? AND kind = ?').get(alert.id, user.id, kind);
  if (!dup) addEvent(db, alert, kind, { userId: user.id, name: user.full_name, at: now });
  const status = kind === 'voy' || alert.status === 'en_atencion' ? 'en_atencion' : 'recibida';
  db.prepare('UPDATE alerts SET status = ?, acknowledged_at = COALESCE(acknowledged_at, ?), next_at = NULL WHERE id = ?').run(status, now.toISOString(), alert.id);
  if (!dup && alert.reporter_user_id && alert.reporter_user_id !== user.id) {
    const p = (async () => {
      const wp = alertOutbox.senders.push ? { pushToUsers: alertOutbox.senders.push } : await loadPush();
      await wp?.pushToUsers?.(db, [alert.reporter_user_id], {
        title: kind === 'voy' ? `🏃 ${user.full_name} va en camino` : `✅ ${user.full_name} recibió tu alerta`,
        body: `${typeShort(alert.type)} · ${loadInfo(db, alert).siteName}`, url: `/#/alertas/${alert.id}`, tag: `alerta-${alert.id}-resp`, kind: 'aviso',
      }, { urgency: isCritical(alert) ? 'high' : 'normal', ttl: 600 });
    })().catch(() => {});
    alertOutbox.pending.push(p);
  }
  return getAlert(db, alert.id);
}

// Corrección de hora y ubicación (solo administración): queda en la línea de tiempo con el antes y el después.
export const canCorrect = (user) => Boolean(user) && (user.role === 'admin_org' || user.platform === true);
export function correctAlert(db, alert, user, { eventAt, siteId, siteName, oldSiteName, lat, lon, reason }, now = new Date()) {
  const changes = [];
  const set = {};
  if (eventAt !== undefined && eventAt !== (alert.event_at ?? alert.created_at)) { set.event_at = eventAt; changes.push(`Hora: ${when(alert.event_at ?? alert.created_at)} → ${when(eventAt)}`); }
  if (siteId !== undefined && siteId !== alert.site_id) { set.site_id = siteId; changes.push(`Obra: ${oldSiteName ?? 'sin obra'} → ${siteName ?? 'sin obra'}`); }
  if (lat !== undefined && lon !== undefined && (lat !== alert.lat || lon !== alert.lon)) {
    set.lat = lat; set.lon = lon; set.accuracy = null;
    const f = (a, b) => (a === null || a === undefined ? 'sin GPS' : `${Number(a).toFixed(5)}, ${Number(b).toFixed(5)}`);
    changes.push(`GPS: ${f(alert.lat, alert.lon)} → ${f(lat, lon)}`);
  }
  if (!changes.length) throw new HttpError(400, 'No hay cambios que corregir.');
  const cols = Object.keys(set);
  db.prepare(`UPDATE alerts SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...cols.map((c) => set[c]), alert.id);
  addEvent(db, alert, 'corregida', { userId: user.id, name: user.full_name, detail: `${changes.join(' · ')} · Motivo: ${reason}`, at: now });
  return getAlert(db, alert.id);
}

export function closeAlert(db, alert, user, { outcome, falseAlarm }, now = new Date()) {
  if (alert.status === 'cerrada') throw new HttpError(409, 'La alerta ya está cerrada.');
  db.prepare("UPDATE alerts SET status = 'cerrada', closed_at = ?, closed_by = ?, outcome = ?, false_alarm = ?, next_at = NULL WHERE id = ?")
    .run(now.toISOString(), user.id, outcome, falseAlarm ? 1 : 0, alert.id);
  addEvent(db, alert, 'cerrada', { userId: user.id, name: user.full_name, detail: `${falseAlarm ? 'Falsa alarma. ' : ''}${outcome ?? ''}`.trim() || null, at: now });
  return getAlert(db, alert.id);
}

// ───────────── Código QR por obra ─────────────
export function siteToken(db, orgId, siteId, { regenerate = false } = {}) {
  ensureAlertSchema(db);
  const row = db.prepare('SELECT token FROM alert_tokens WHERE site_id = ? AND org_id = ?').get(siteId, orgId);
  if (row && !regenerate) return row.token;
  const token = randomBytes(18).toString('base64url');
  db.prepare(`INSERT INTO alert_tokens (site_id, org_id, token, created_at) VALUES (?,?,?,?)
    ON CONFLICT (site_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at`).run(siteId, orgId, token, new Date().toISOString());
  return token;
}

export const publicUrl = (token) => `${appUrl()}/alerta.html#${token}`;

export function siteByToken(db, token) {
  ensureAlertSchema(db);
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,40}$/.test(token)) return null;
  const row = db.prepare(`SELECT s.id AS site_id, s.name AS site_name, s.lat, s.lon, s.active AS site_active, o.id AS org_id, o.name AS org_name, o.active AS org_active
    FROM alert_tokens t JOIN sites s ON s.id = t.site_id JOIN organizations o ON o.id = t.org_id WHERE t.token = ? AND s.org_id = t.org_id`).get(token);
  return row && row.site_active && row.org_active ? row : null;
}

// ───────────── Protocolo de respuesta ─────────────
export const canProtocol = (role) => PROTOCOL_ROLES.includes(role);

export function protocolState(db, alert) {
  ensureAlertSchema(db);
  const rows = new Map(db.prepare('SELECT item, done, actor_name, at FROM alert_protocol WHERE alert_id = ?').all(alert.id).map((r) => [r.item, r]));
  return protocolFor(alert.type, alert.severity).map((i) => {
    const r = rows.get(i.key);
    return { ...i, done: Boolean(r?.done), by: r?.actor_name ?? null, at: r?.at ?? null };
  });
}

export function markProtocol(db, alert, user, item, done, now = new Date()) {
  const def = protocolFor(alert.type, alert.severity).find((i) => i.key === item);
  if (!def) throw new HttpError(400, 'Ese paso no es parte del protocolo de esta alerta.');
  if (alert.status === 'cerrada') throw new HttpError(409, 'La alerta ya está cerrada.');
  const cur = db.prepare('SELECT done FROM alert_protocol WHERE alert_id = ? AND item = ?').get(alert.id, item);
  if (Boolean(cur?.done) === done) return protocolState(db, alert);
  db.prepare(`INSERT INTO alert_protocol (alert_id, item, done, user_id, actor_name, at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (alert_id, item) DO UPDATE SET done = excluded.done, user_id = excluded.user_id, actor_name = excluded.actor_name, at = excluded.at`)
    .run(alert.id, item, done ? 1 : 0, user.id, user.full_name, now.toISOString());
  addEvent(db, alert, 'protocolo', { userId: user.id, name: user.full_name, detail: `${done ? '✓' : 'Desmarcado:'} ${def.label}`, at: now });
  return protocolState(db, alert);
}
