// Botón de emergencia / Alertas: reporte (app y QR público), flujo de aviso configurable, recepción y cierre.
import { randomUUID } from 'node:crypto';
import { BLOCKED_MSG, emergencyOpen } from '../lib/emergency-policy.js';
import { HttpError, Reply } from '../lib/http.js';
import { bool, oneOf, str, uuid } from '../lib/validate.js';
import { can } from '../lib/rules.js';
import { requireSite, scopeClause } from '../lib/queries.js';
import { IMAGE_TYPES, prepareUploads, storeUpload } from '../lib/uploads.js';
import { loadStored } from '../lib/archive.js';
import { createRateLimiter } from '../lib/security.js';
import { esc, fmtDateTime, reportPage } from '../lib/report-html.js';
import { gpsBlock } from '../lib/gps-block.js';
import { getIntegrations, whatsappReady } from '../lib/notify.js';
import { platformMail } from '../lib/accounts.js';
import { normalizePhone } from '../lib/whatsapp.js';
import { isValidRut, normalizeRut } from '../lib/rut.js';
import { formatRut } from '../lib/rut.js';
import { qrSvg } from '../../web/js/qr.js';
import { ALERT_TYPES, PHONES, SEVERITIES, severityLabel, typeLabel } from '../../web/js/alert-guide.js';
import {
  RECIPIENT_ROLES, SEVERITY_KEYS, TYPE_KEYS, ackAlert, alertReportUrl, bitacoraOf, canCorrect, correctAlert, refLinks, canProtocol, isCritical, markProtocol, protocolState, cleanContacts, cleanRules, closeAlert, ensureAlertSchema, getAlert,
  getRules, isRecipient, listContacts, publicUrl, saveConfig, siteByToken, siteToken,
} from '../lib/alerts.js';
import { createAlertWithBitacora } from '../lib/alert-bitacora.js';
import { deviceByToken, deviceSites, enrollDevice, listDevices, reportWorkers, revokeDevice, touchDevice } from '../lib/alert-devices.js';

// Página pública: 5 alertas cada 10 minutos por conexión.
export const publicLimiter = createRateLimiter({ max: 5, windowMs: 10 * 60 * 1000 });
// Botón del celular sin sesión: 6 alertas cada 10 minutos por celular; 20 tokens inválidos cada 10 minutos por conexión.
export const deviceLimiter = createRateLimiter({ max: 6, windowMs: 10 * 60 * 1000 });
export const deviceBadLimiter = createRateLimiter({ max: 20, windowMs: 10 * 60 * 1000 });

const coord = (v, max, label) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > max) throw new HttpError(400, `${label} no es válida.`);
  return n;
};
const accuracyOf = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.round(n) : null; };

// Hora en que se tocó "Enviar" en el teléfono (puede llegar más tarde si no había señal).
function reportedAt(v, now) {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  if (Number.isNaN(t) || t > now.getTime() + 5 * 60000 || now.getTime() - t > 2 * 86400000) return null;
  return new Date(t).toISOString();
}

// Hora del evento: la fija el sistema (no quien avisa). Es la hora de captura en el teléfono si la alerta
// estuvo guardada sin señal (acotada a "ahora"), o la del servidor. Solo la administración la corrige después.
function capturedAt(b, now) {
  const r = reportedAt(b.reported_at, now);
  return r && Date.parse(r) < now.getTime() ? r : now.toISOString();
}

// Obra de la alerta: la del trabajador afectado; si no hay, la de respaldo (QR o celular) o la más cercana al GPS.
// Quien avisa no la elige. Devuelve { site_id, site_from }.
function resolveSite(db, orgId, { worker = null, fallback = null, lat = null, lon = null, allowed = null }) {
  const sites = db.prepare('SELECT id, lat, lon FROM sites WHERE org_id = ? AND active = 1').all(orgId).filter((s) => !allowed || allowed.includes(s.id));
  const ok = (id) => id && sites.some((s) => s.id === id);
  if (worker?.site_id && ok(worker.site_id)) return { site_id: worker.site_id, site_from: 'trabajador' };
  if (ok(fallback)) return { site_id: fallback, site_from: 'predeterminada' };
  if (lat !== null && lon !== null) {
    let best = null;
    for (const s of sites) {
      if (s.lat === null || s.lon === null) continue;
      const dLat = ((s.lat - lat) * Math.PI) / 180; const dLon = ((s.lon - lon) * Math.PI) / 180;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat * Math.PI) / 180) * Math.cos((s.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
      const km = 12742 * Math.asin(Math.sqrt(h));
      if (!best || km < best.km) best = { id: s.id, km };
    }
    if (best && best.km < 25) return { site_id: best.id, site_from: 'gps' };
  }
  return { site_id: null, site_from: null };
}

// Hora corregida por la administración. Nunca en el futuro; hasta 7 días atrás.
function eventAt(v, now) {
  if (v === undefined || v === null || v === '') return null;
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  if (Number.isNaN(t)) throw new HttpError(400, 'La hora del evento no es válida.');
  if (t > now.getTime() + 5 * 60000) throw new HttpError(400, 'La hora del evento no puede ser posterior a ahora.');
  if (now.getTime() - t > 7 * 86400000) throw new HttpError(400, 'La hora del evento debe ser de hoy o de los últimos días.');
  return new Date(Math.min(t, now.getTime())).toISOString();
}

const noWrite = (ctx) => {
  if (ctx.user.role === 'mandante') throw new HttpError(403, 'El mandante solo puede ver las alertas de sus obras.');
  if (ctx.user.platform) throw new HttpError(403, 'La cuenta de la plataforma no reporta emergencias.');
};

function loadAlert(ctx, id) {
  ensureAlertSchema(ctx.db);
  const scope = scopeClause(ctx, 'a.site_id');
  const row = ctx.db.prepare(`SELECT a.*, s.name AS site_name FROM alerts a LEFT JOIN sites s ON s.id = a.site_id WHERE a.id = ? AND a.org_id = ?${scope.sql}`)
    .get(id, ctx.user.org_id, ...scope.params);
  if (!row) throw new HttpError(404, 'La alerta no existe.');
  return row;
}

const ackNames = (db, alertId) => db.prepare("SELECT kind, actor_name, at FROM alert_events WHERE alert_id = ? AND kind IN ('recibido','voy') ORDER BY id").all(alertId);

function photoOf(b, now) {
  if (b.photo === undefined || b.photo === null || b.photo === '') return null;
  return prepareUploads([b.photo], IMAGE_TYPES, 'La foto', now)[0];
}

function validateReport(ctx, b) {
  return {
    type: oneOf(b.type, TYPE_KEYS, 'El tipo de emergencia'),
    severity: oneOf(b.severity, SEVERITY_KEYS, 'La gravedad'),
    description: str(b.description, 'La descripción', { max: 1000, optional: true }),
    affected: str(b.affected, 'El afectado', { max: 160, optional: true }),
    lat: coord(b.lat, 90, 'La latitud'),
    lon: coord(b.lon, 180, 'La longitud'),
    accuracy: accuracyOf(b.accuracy),
    reported_at: reportedAt(b.reported_at, ctx.now()),
    event_at: capturedAt(b, ctx.now()), // lo que mande el teléfono en event_at se ignora
  };
}

// Trabajador afectado elegido de la lista (de la empresa; opcionalmente de una obra).
function workerOf(db, orgId, v, { siteId = null } = {}) {
  if (v === undefined || v === null || v === '') return null;
  const id = uuid(v, 'El trabajador');
  const w = db.prepare('SELECT id, full_name, site_id FROM workers WHERE id = ? AND org_id = ? AND active = 1').get(id, orgId);
  if (!w || (siteId && w.site_id !== siteId)) throw new HttpError(400, 'El trabajador no existe.');
  return w;
}
const recipientsOf = (db, id) => db.prepare('SELECT COUNT(DISTINCT recipient) AS n FROM alert_deliveries WHERE alert_id = ?').get(id).n;
const workerRow = (w) => ({ id: w.id, full_name: w.full_name, rut_fmt: formatRut(w.rut), job_title: w.job_title, site_id: w.site_id, site_name: w.site_name });

// Línea de tiempo visible: el protocolo solo para supervisión y prevención; la bitácora para quien ve personas.
function visibleEvents(ctx, a, protocolRole) {
  const people = can(ctx.user, 'people.read');
  return ctx.db.prepare('SELECT kind, user_id, actor_name, detail, at FROM alert_events WHERE alert_id = ? ORDER BY id').all(a.id)
    .filter((e) => (protocolRole || e.kind !== 'protocolo') && (people || !['bitacora', 'faltas', 'faltas_aviso'].includes(e.kind)));
}
// Ítems de la bitácora con los enlaces a sus documentos que esta persona puede abrir.
const bitacoraItems = (snap, user) => snap.items.map(({ refs, ...i }) => ({ ...i, links: refLinks(refs, user) }));

const publicContacts = (db, orgId) => listContacts(db, orgId).filter((c) => c.public && c.phone).map((c) => ({ name: c.name, role_label: c.role_label, phone: c.phone }));

export default function register(router) {
  // ── Reportar (cualquier usuario de la empresa, menos mandante y plataforma)
  router.add('POST', '/api/alerts', { perm: 'dashboard.read' }, async (ctx) => {
    noWrite(ctx);
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = getAlert(ctx.db, id);
    if (existing) {
      if (existing.org_id !== ctx.user.org_id) throw new HttpError(409, 'El identificador ya está en uso.');
      return { id, status: existing.status, duplicate: true };
    }
    const data = validateReport(ctx, b);
    const w = workerOf(ctx.db, ctx.user.org_id, b.worker_id);
    const site = resolveSite(ctx.db, ctx.user.org_id, { worker: w, lat: data.lat, lon: data.lon }); // b.site_id se ignora
    const affected = w ? w.full_name : data.affected;
    const photo = photoOf(b, ctx.now());
    const photoId = photo ? storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, photo, 'alerta.jpg') : null;
    const phone = ctx.db.prepare('SELECT phone FROM users WHERE id = ?').get(ctx.user.id)?.phone ?? null;
    const { alert, duplicate } = await createAlertWithBitacora(ctx.db, {
      id, org_id: ctx.user.org_id, ...site, ...data, affected, worker_id: w?.id ?? null, photo_file_id: photoId,
      reporter_user_id: ctx.user.id, reporter_name: ctx.user.full_name, reporter_phone: phone, source: 'app',
    }, ctx.now());
    return new Reply(duplicate ? 200 : 201, { id, status: alert.status, duplicate, recipients: recipientsOf(ctx.db, id), faltas: bitacoraOf(alert)?.faltas ?? null });
  });

  router.add('GET', '/api/alerts', { perm: 'dashboard.read' }, (ctx) => {
    ensureAlertSchema(ctx.db);
    const scope = scopeClause(ctx, 'a.site_id');
    const where = ['a.org_id = ?'];
    const params = [ctx.user.org_id];
    if (ctx.query.status === 'abiertas') where.push("a.status <> 'cerrada'");
    else if (ctx.query.status) { where.push('a.status = ?'); params.push(oneOf(ctx.query.status, ['activa', 'recibida', 'en_atencion', 'cerrada'], 'El estado')); }
    if (ctx.query.site) { where.push('a.site_id = ?'); params.push(ctx.query.site); }
    const alerts = ctx.db.prepare(`SELECT a.id, a.site_id, a.type, a.severity, a.description, a.affected, a.status, a.source, a.created_at, a.acknowledged_at, a.closed_at,
        a.false_alarm, a.reporter_name, a.accident_id, a.lat, a.lon, s.name AS site_name,
        (SELECT actor_name FROM alert_events e WHERE e.alert_id = a.id AND e.kind IN ('recibido','voy') ORDER BY e.id LIMIT 1) AS first_ack
      FROM alerts a LEFT JOIN sites s ON s.id = a.site_id WHERE ${where.join(' AND ')}${scope.sql} ORDER BY a.created_at DESC LIMIT 300`).all(...params, ...scope.params);
    return { alerts };
  });

  // Alertas sin confirmar dirigidas a mí (sirena en la app abierta).
  router.add('GET', '/api/alerts/active', { perm: 'dashboard.read' }, (ctx) => {
    ensureAlertSchema(ctx.db);
    const since = new Date(ctx.now().getTime() - 12 * 3600000).toISOString();
    const alerts = ctx.db.prepare(`SELECT a.id, a.type, a.severity, a.description, a.affected, a.status, a.created_at, a.reporter_name, a.reporter_phone, a.lat, a.lon, s.name AS site_name
      FROM alerts a LEFT JOIN sites s ON s.id = a.site_id
      WHERE a.org_id = ? AND a.status = 'activa' AND a.created_at >= ?
        AND EXISTS (SELECT 1 FROM alert_deliveries d WHERE d.alert_id = a.id AND d.user_id = ?)
        AND NOT EXISTS (SELECT 1 FROM alert_events e WHERE e.alert_id = a.id AND e.user_id = ? AND e.kind IN ('recibido','voy'))
      ORDER BY a.created_at DESC LIMIT 10`).all(ctx.user.org_id, since, ctx.user.id, ctx.user.id)
      .map((a) => ({ ...a, critical: isCritical(a) })); // solo las críticas hacen sonar la sirena
    return { alerts };
  });

  // Datos para reportar (se guardan en el teléfono para usarlos sin señal).
  router.add('GET', '/api/alerts/meta', { perm: 'dashboard.read' }, (ctx) => {
    const contacts = listContacts(ctx.db, ctx.user.org_id).filter((c) => c.phone && c.call).map((c) => ({ id: c.id, name: c.name, role_label: c.role_label, phone: c.phone }));
    const canReport = ctx.user.role !== 'mandante' && !ctx.user.platform;
    // Lista para elegir al afectado (nombre, RUT, cargo y obra): se guarda en el teléfono para usarla sin señal.
    const workers = canReport ? reportWorkers(ctx.db, ctx.user.org_id).map(workerRow) : [];
    // Obras activas y si se puede reportar ahora: con la cuenta suspendida la app no carga /api/sites, pero el botón sigue.
    const scope = scopeClause(ctx, 'id');
    const sites = ctx.db.prepare(`SELECT id, name, lat, lon, 1 AS active FROM sites WHERE org_id = ? AND active = 1${scope.sql} ORDER BY name`).all(ctx.user.org_id, ...scope.params);
    return { types: ALERT_TYPES, severities: SEVERITIES, phones: Object.values(PHONES), contacts, workers, sites, can_report: canReport, emergency_open: emergencyOpen(ctx.db, ctx.user.org_id), can_manage: can(ctx.user, 'config.write') };
  });

  // ── Celulares con el botón de emergencia activo aunque se cierre la sesión
  router.add('POST', '/api/alerts/devices', { perm: 'dashboard.read' }, (ctx) => {
    noWrite(ctx);
    const b = ctx.body;
    const label = str(b.label, 'El nombre del celular', { max: 60, optional: true }) ?? null;
    const site = b.site_id ? requireSite(ctx, uuid(b.site_id, 'La obra')) : null;
    const { id, token } = enrollDevice(ctx.db, ctx.user, { label, siteId: site?.id ?? null, userAgent: ctx.req.headers['user-agent'] }, ctx.now());
    const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
    return new Reply(201, { id, token, label, site_id: site?.id ?? null, user_name: ctx.user.full_name, org_name: org?.name ?? '' });
  });

  router.add('GET', '/api/alerts/devices', { perm: 'dashboard.read' }, (ctx) => {
    ensureAlertSchema(ctx.db);
    const manage = can(ctx.user, 'config.write');
    const devices = listDevices(ctx.db, ctx.user.org_id, manage ? {} : { userId: ctx.user.id });
    return { devices: devices.map((d) => ({ ...d, mine: d.user_id === ctx.user.id })), can_manage: manage, can_enroll: ctx.user.role !== 'mandante' && !ctx.user.platform };
  });

  router.add('POST', '/api/alerts/devices/:id/revoke', { perm: 'dashboard.read' }, (ctx) => {
    ensureAlertSchema(ctx.db);
    const d = ctx.db.prepare('SELECT id, user_id, revoked_at FROM alert_devices WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!d) throw new HttpError(404, 'El celular no existe.');
    if (d.user_id !== ctx.user.id && !can(ctx.user, 'config.write')) throw new HttpError(403, 'Solo puedes desactivar tus propios celulares.');
    revokeDevice(ctx.db, d.id, { by: ctx.user.id, reason: d.user_id === ctx.user.id ? 'Desactivado por el usuario' : `Desactivado por ${ctx.user.full_name}` }, ctx.now());
    return { id: d.id, revoked: true };
  });

  router.add('GET', '/api/alerts/config', { perm: 'config.write' }, (ctx) => {
    const orgId = ctx.user.org_id;
    const rules = getRules(ctx.db, orgId);
    const tokens = new Map(ctx.db.prepare('SELECT site_id, token FROM alert_tokens WHERE org_id = ?').all(orgId).map((t) => [t.site_id, t.token]));
    const sites = ctx.db.prepare('SELECT id, name, active FROM sites WHERE org_id = ? ORDER BY active DESC, name').all(orgId)
      .map((s) => ({ id: s.id, name: s.name, active: Boolean(s.active), url: tokens.has(s.id) ? publicUrl(tokens.get(s.id)) : null }));
    const users = ctx.db.prepare("SELECT id, full_name, role, email, phone FROM users WHERE org_id = ? AND active = 1 AND role <> 'mandante' ORDER BY full_name").all(orgId)
      .map((u) => ({ id: u.id, full_name: u.full_name, role: u.role, has_phone: Boolean(normalizePhone(u.phone)) }));
    let push = false;
    try { push = Boolean(ctx.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'push_subscriptions'").get()); } catch { push = false; }
    return {
      rules, contacts: listContacts(ctx.db, orgId), sites, users, roles: RECIPIENT_ROLES,
      channels: { whatsapp: whatsappReady(getIntegrations(ctx.db, orgId)), email: Boolean(platformMail()), push },
    };
  });

  router.add('PUT', '/api/alerts/config', { perm: 'config.write' }, (ctx) => {
    const contacts = cleanContacts(ctx.body.contacts ?? []);
    const rules = cleanRules(ctx.db, ctx.user.org_id, ctx.body.rules ?? [], contacts);
    saveConfig(ctx.db, ctx.user.org_id, ctx.user.id, { rules, contacts });
    return { rules, contacts: listContacts(ctx.db, ctx.user.org_id) };
  });

  router.add('POST', '/api/alerts/sites/:siteId/token', { perm: 'config.write' }, (ctx) => {
    const site = requireSite(ctx, ctx.params.siteId);
    const token = siteToken(ctx.db, ctx.user.org_id, site.id, { regenerate: true });
    return { url: publicUrl(token) };
  });

  // Afiche para imprimir y pegar en la obra.
  router.add('GET', '/api/alerts/sites/:siteId/poster', { perm: 'config.write' }, (ctx) => {
    const site = requireSite(ctx, ctx.params.siteId);
    const url = publicUrl(siteToken(ctx.db, ctx.user.org_id, site.id));
    const org = ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const extra = publicContacts(ctx.db, ctx.user.org_id);
    const phones = [...Object.values(PHONES).map((p) => [p.number, p.label, p.icon]), ...extra.map((c) => [c.phone, c.role_label ? `${c.name} · ${c.role_label}` : c.name, '📞'])];
    const body = `<style>
.pz{max-width:720px;margin:0 auto;text-align:center;border:6px solid #c0392b;border-radius:18px;padding:22px 26px}
.pz-h{font:800 54px/1 Bahnschrift,'Arial Narrow',sans-serif;color:#c0392b;text-transform:uppercase;letter-spacing:.02em}
.pz-s{font:700 30px/1.1 Bahnschrift,'Arial Narrow',sans-serif;margin:6px 0 14px;text-transform:uppercase}
.pz-qr{width:300px;height:300px;margin:0 auto}.pz-qr svg{width:100%;height:100%}
.pz-site{font:700 20px/1.2 'Segoe UI',sans-serif;margin:10px 0 14px}
.pz ol{text-align:left;font-size:16px;line-height:1.5;margin:0 auto 16px;max-width:560px;padding-left:24px}
.pz-ph{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
.pz-ph div{border:2px solid #17211e;border-radius:10px;padding:8px 4px}.pz-ph b{display:block;font:800 32px/1 Bahnschrift,sans-serif}.pz-ph span{font-size:12px}
.pz-url{font:11px ui-monospace,Consolas,monospace;color:#5b6b66;word-break:break-all}
</style>
<div class="pz">
  <div class="pz-h">🚨 ¿Emergencia?</div>
  <div class="pz-s">Escanea y avisa</div>
  <div class="pz-qr">${qrSvg(url)}</div>
  <div class="pz-site">${esc(site.name)}</div>
  <ol>
    <li><b>Ponte a salvo.</b> Ayuda solo si no te arriesgas.</li>
    <li><b>Escanea el código</b> con la cámara del celular (no necesitas cuenta).</li>
    <li>Elige <b>qué pasó</b> y la <b>gravedad</b>, escribe tu nombre y teléfono y toca <b>ENVIAR ALERTA</b>.</li>
    <li>Prevención y la jefatura reciben el aviso al instante. <b>Si hay heridos o fuego, llama también:</b></li>
  </ol>
  <div class="pz-ph">${phones.map(([n, l, i]) => `<div><b>${esc(n)}</b><span>${esc(i)} ${esc(l)}</span></div>`).join('')}</div>
  <p class="pz-url">${esc(url)}</p>
</div>`;
    const html = reportPage({ org, title: '¿Emergencia? Escanea y avisa', subtitle: site.name, body });
    return new Reply(200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/alerts/:id', { perm: 'dashboard.read' }, (ctx) => {
    const a = loadAlert(ctx, ctx.params.id);
    const protocolRole = canProtocol(ctx.user.role) && !ctx.user.platform;
    // El protocolo de respuesta (y sus marcas en la línea de tiempo) solo lo ven supervisión y prevención.
    const people = can(ctx.user, 'people.read');
    const events = visibleEvents(ctx, a, protocolRole);
    const deliveries = ctx.db.prepare('SELECT level, recipient, user_id, contact_id, name, channel, status, error, at FROM alert_deliveries WHERE alert_id = ? ORDER BY level, id').all(a.id);
    const mine = ctx.user.role !== 'mandante' && !ctx.user.platform;
    const recipient = deliveries.some((d) => d.user_id === ctx.user.id);
    const manager = can(ctx.user, 'config.write');
    const myAcks = events.filter((e) => e.user_id === ctx.user.id && (e.kind === 'recibido' || e.kind === 'voy')).map((e) => e.kind);
    const { plan_json: plan, next_at: nextAt, bitacora_json: bitacoraJson, captured_json: capturedJson, ...rest } = a;
    const snap = bitacoraOf({ bitacora_json: bitacoraJson });
    let captured = null;
    try { captured = JSON.parse(capturedJson ?? 'null'); } catch { captured = null; }
    let pending = [];
    try { pending = JSON.parse(plan).filter((s) => !s.done).map((s) => ({ level: s.level, rule_name: s.rule_name, at: new Date(Date.parse(a.created_at) + s.after_min * 60000).toISOString() })); } catch { pending = []; }
    return {
      ...rest, false_alarm: Boolean(a.false_alarm), critical: isCritical(a),
      worker: snap?.worker ? { id: snap.worker.id, full_name: snap.worker.full_name, job_title: snap.worker.job_title, site_name: snap.worker.site_name, ...(people ? { rut_fmt: snap.worker.rut_fmt } : {}) } : null,
      bitacora: people && snap ? { items: bitacoraItems(snap, ctx.user), faltas: snap.faltas, date: snap.date, computed_at: snap.computed_at } : null,
      captured, corrected: events.some((e) => e.kind === 'corregida'), report_url: alertReportUrl(a.id),
      ...(protocolRole ? { protocol: protocolState(ctx.db, a) } : {}), photo_url: a.photo_file_id ? `/api/alerts/${a.id}/photo` : null,
      events, deliveries, pending: a.status === 'activa' ? pending : [], next_at: nextAt,
      contacts: listContacts(ctx.db, ctx.user.org_id).filter((c) => c.phone && c.call).map((c) => ({ name: c.name, role_label: c.role_label, phone: c.phone })),
      me: {
        recipient, my_acks: myAcks, reporter: a.reporter_user_id === ctx.user.id,
        can_ack: mine && a.status !== 'cerrada' && (recipient || manager),
        can_close: mine && a.status !== 'cerrada' && (recipient || manager || a.reporter_user_id === ctx.user.id),
        can_accident: mine && can(ctx.user, 'accidents.write') && !a.accident_id && ['accidente_trabajo', 'accidente_trayecto'].includes(a.type) && Boolean(a.site_id),
        can_correct: canCorrect(ctx.user),
      },
    };
  });

  // Corregir hora y ubicación (solo administración de la empresa o de la plataforma), con motivo.
  router.add('POST', '/api/alerts/:id/correct', { perm: 'dashboard.read' }, (ctx) => {
    if (!canCorrect(ctx.user)) throw new HttpError(403, 'Solo el administrador puede corregir la hora o la ubicación de una alerta.');
    const a = loadAlert(ctx, ctx.params.id);
    const b = ctx.body;
    const reason = str(b.reason, 'El motivo de la corrección', { min: 5, max: 300 });
    const fix = { reason };
    if (b.event_at !== undefined && b.event_at !== null && b.event_at !== '') fix.eventAt = eventAt(b.event_at, ctx.now());
    if (b.site_id !== undefined) {
      const site = b.site_id ? requireSite(ctx, uuid(b.site_id, 'La obra')) : null;
      fix.siteId = site?.id ?? null;
      fix.siteName = site?.name ?? null;
      fix.oldSiteName = a.site_name ?? null;
    }
    if (b.lat !== undefined || b.lon !== undefined) {
      const lat = coord(b.lat, 90, 'La latitud');
      const lon = coord(b.lon, 180, 'La longitud');
      if ((lat === null) !== (lon === null)) throw new HttpError(400, 'Indica latitud y longitud.');
      fix.lat = lat; fix.lon = lon;
    }
    const updated = correctAlert(ctx.db, a, ctx.user, fix, ctx.now());
    return { id: a.id, event_at: updated.event_at, site_id: updated.site_id, lat: updated.lat, lon: updated.lon };
  });

  // Reporte de la alerta para imprimir o guardar como PDF: datos, ubicación, bitácora con sus documentos y línea de tiempo.
  router.add('GET', '/api/reports/alerta/:id', { perm: 'dashboard.read' }, (ctx) => {
    const a = loadAlert(ctx, ctx.params.id);
    const org = ctx.db.prepare('SELECT name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const protocolRole = canProtocol(ctx.user.role) && !ctx.user.platform;
    const people = can(ctx.user, 'people.read');
    const events = visibleEvents(ctx, a, protocolRole);
    const snap = bitacoraOf(a);
    let captured = null;
    try { captured = JSON.parse(a.captured_json ?? 'null'); } catch { captured = null; }
    const w = snap?.worker;
    const ST = { activa: 'Activa', recibida: 'Recibida', en_atencion: 'En atención', cerrada: 'Cerrada' };
    const SRC = { app: 'App', qr: 'Código QR de la obra', dispositivo: 'Botón del celular (sin sesión)' };
    const row = (k, v) => `<tr><th style="width:30%">${esc(k)}</th><td>${v}</td></tr>`;
    const corrections = events.filter((e) => e.kind === 'corregida');
    const capSite = captured?.site_id ? ctx.db.prepare('SELECT name FROM sites WHERE id = ?').get(captured.site_id)?.name : null;
    const ICON = { ok: '✅', aviso: '🟡', falta: '⚠️', info: 'ℹ️' };
    const EV = { creada: 'Alerta enviada', recibido: 'Recibida', voy: 'Va en camino', escalada: 'Escalada', cerrada: 'Cerrada', accidente: 'Registrada como accidente', protocolo: 'Protocolo', bitacora: 'Bitácora del trabajador', faltas: 'Faltas detectadas', faltas_aviso: 'Prevención avisada', corregida: 'Hora/ubicación corregida' };
    const body = `
<h2>Datos de la alerta</h2>
<table>${[
    row('Tipo', esc(typeLabel(a.type))), row('Gravedad', esc(severityLabel(a.severity))), row('Estado', esc(ST[a.status] ?? a.status) + (a.false_alarm ? ' (falsa alarma)' : '')),
    row('Obra', esc(a.site_name ?? 'Sin obra indicada')),
    row('Hora del evento', esc(fmtDateTime(a.event_at ?? a.created_at))), row('Aviso enviado', esc(fmtDateTime(a.created_at))),
    row('Avisó', `${esc(a.reporter_name ?? '—')}${a.reporter_phone ? ` · ${esc(a.reporter_phone)}` : ''} · ${esc(SRC[a.source] ?? a.source)}`),
    row('Afectado', w ? `${esc(w.full_name)}${people && w.rut_fmt ? ` · RUT ${esc(w.rut_fmt)}` : ''}${w.job_title ? ` · ${esc(w.job_title)}` : ''}${w.site_name ? ` · trabaja en ${esc(w.site_name)}` : ''}` : esc(a.affected ?? '—')),
    ...(a.description ? [row('Qué pasó', esc(a.description))] : []),
    ...(a.outcome || a.closed_at ? [row('Cierre', `${esc(fmtDateTime(a.closed_at))} · ${esc(a.outcome ?? '')}`)] : []),
  ].join('')}</table>
${corrections.length && captured ? `<p class="muted" style="font-size:11px">Valores capturados al reportar: hora ${esc(fmtDateTime(captured.event_at))} · obra ${esc(capSite ?? 'sin obra')} · GPS ${captured.lat !== null ? esc(`${Number(captured.lat).toFixed(5)}, ${Number(captured.lon).toFixed(5)}`) : 'sin GPS'}. Corregidos por la administración (ver línea de tiempo).</p>` : ''}
<h2>Ubicación</h2>
${gpsBlock({ lat: a.lat, lon: a.lon, accuracy: a.accuracy, at: a.event_at ?? a.created_at, label: 'Ubicación GPS del aviso' })}
${a.photo_file_id ? `<h2>Foto</h2><p><img src="/api/alerts/${esc(a.id)}/photo" alt="Foto de la emergencia" style="max-width:100%;max-height:320px;border:1px solid #ccc;border-radius:4px"></p>` : ''}
${people && snap ? `<h2>Bitácora del trabajador ${snap.faltas ? `· ${snap.faltas} falta(s)` : '· todo lo exigido al día'}</h2>
<p class="muted" style="font-size:11px">Registro tomado al crear la alerta (${esc(fmtDateTime(snap.computed_at))}). Exigidos para salir a trabajar: AST del día, EPP, documentos obligatorios y permiso de trabajo; la charla y la inducción son informativas.</p>
<table><thead><tr><th>Ítem</th><th>Estado</th><th>Detalle</th><th>Documento (PDF)</th></tr></thead><tbody>
${bitacoraItems(snap, ctx.user).map((i) => `<tr><td>${esc(i.label)}${i.required === false ? ' <span class="muted">(informativo)</span>' : ''}</td><td>${ICON[i.status] ?? ''} ${esc(i.status === 'falta' ? 'Falta' : i.status === 'info' ? 'Información' : i.status === 'aviso' ? 'Por vencer' : 'Al día')}</td><td>${esc(i.detail)}</td>
<td>${i.links.length ? i.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join('<br>') : '—'}</td></tr>`).join('')}
</tbody></table>` : ''}
${protocolRole ? `<h2>Protocolo de respuesta</h2><table><tbody>${protocolState(ctx.db, a).map((i) => `<tr><td>${i.done ? '☑' : '☐'} ${esc(i.label)}</td><td>${i.done ? `${esc(i.by ?? '')} · ${esc(fmtDateTime(i.at))}` : ''}</td></tr>`).join('')}</tbody></table>` : ''}
<h2>Línea de tiempo</h2>
<table><thead><tr><th style="width:16%">Hora</th><th style="width:22%">Evento</th><th>Detalle</th><th style="width:16%">Quién</th></tr></thead><tbody>
${events.map((e) => `<tr><td>${esc(fmtDateTime(e.at))}</td><td>${esc(EV[e.kind] ?? e.kind)}</td><td>${esc(e.detail ?? '')}</td><td>${esc(e.actor_name ?? '')}</td></tr>`).join('')}
</tbody></table>
<h2>Entregas del aviso</h2>
<table><thead><tr><th>Nivel</th><th>Destinatario</th><th>Canal</th><th>Estado</th></tr></thead><tbody>
${ctx.db.prepare('SELECT level, name, channel, status, error FROM alert_deliveries WHERE alert_id = ? ORDER BY level, id').all(a.id).map((d) => `<tr><td>${d.level}</td><td>${esc(d.name ?? '')}</td><td>${esc(d.channel)}</td><td>${esc(d.status)}${d.error ? ` <span class="muted">(${esc(d.error)})</span>` : ''}</td></tr>`).join('')}
</tbody></table>`;
    const html = reportPage({ org, title: 'Reporte de la alerta de emergencia', subtitle: `${typeLabel(a.type)} · ${a.site_name ?? 'sin obra'} · ${fmtDateTime(a.event_at ?? a.created_at)}`, body });
    return new Reply(200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/alerts/:id/photo', { perm: 'dashboard.read' }, async (ctx) => {
    const a = loadAlert(ctx, ctx.params.id);
    const file = a.photo_file_id ? ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(a.photo_file_id, ctx.user.org_id) : null;
    if (!file) throw new HttpError(404, 'La alerta no tiene foto.');
    let body;
    try { body = await loadStored(ctx.dataDir, file, ctx.db); } catch { throw new HttpError(404, 'La foto no está disponible.'); }
    return new Reply(200, body, { 'Content-Type': file.mime, 'Cache-Control': 'private, max-age=3600' });
  });

  router.add('POST', '/api/alerts/:id/ack', { perm: 'dashboard.read' }, (ctx) => {
    noWrite(ctx);
    const a = loadAlert(ctx, ctx.params.id);
    const kind = oneOf(ctx.body.kind ?? 'recibido', ['recibido', 'voy'], 'La respuesta');
    if (!isRecipient(ctx.db, a.id, ctx.user.id) && !can(ctx.user, 'config.write')) throw new HttpError(403, 'Esta alerta no fue dirigida a ti.');
    const updated = ackAlert(ctx.db, a, ctx.user, kind, ctx.now());
    return { id: a.id, status: updated.status, acknowledged_at: updated.acknowledged_at };
  });

  router.add('POST', '/api/alerts/:id/close', { perm: 'dashboard.read' }, (ctx) => {
    noWrite(ctx);
    const a = loadAlert(ctx, ctx.params.id);
    const allowed = can(ctx.user, 'config.write') || isRecipient(ctx.db, a.id, ctx.user.id) || a.reporter_user_id === ctx.user.id;
    if (!allowed) throw new HttpError(403, 'Solo prevención, quienes recibieron la alerta o quien la reportó pueden cerrarla.');
    const falseAlarm = bool(ctx.body.false_alarm, 'Falsa alarma') ?? false;
    const outcome = str(ctx.body.outcome, 'Cómo terminó', { min: 3, max: 1000, optional: falseAlarm });
    const updated = closeAlert(ctx.db, a, ctx.user, { outcome, falseAlarm }, ctx.now());
    return { id: a.id, status: updated.status };
  });

  // Protocolo de respuesta: marcar o desmarcar un paso (solo supervisor, prevencionista y administración).
  router.add('POST', '/api/alerts/:id/protocol', { perm: 'dashboard.read' }, (ctx) => {
    noWrite(ctx);
    if (!canProtocol(ctx.user.role)) throw new HttpError(403, 'Solo supervisión y prevención pueden marcar el protocolo de respuesta.');
    const a = loadAlert(ctx, ctx.params.id);
    const item = str(ctx.body.item, 'El paso', { max: 40 });
    const done = bool(ctx.body.done, 'El estado', { optional: false });
    return { protocol: markProtocol(ctx.db, a, ctx.user, item, done, ctx.now()) };
  });

  // Vincula el registro de accidente creado desde la alerta.
  router.add('POST', '/api/alerts/:id/accident', { perm: 'accidents.write' }, (ctx) => {
    noWrite(ctx);
    const a = loadAlert(ctx, ctx.params.id);
    const accId = uuid(ctx.body.accident_id, 'El accidente');
    const acc = ctx.db.prepare('SELECT id, number FROM accidents WHERE id = ? AND org_id = ?').get(accId, ctx.user.org_id);
    if (!acc) throw new HttpError(404, 'El accidente no existe.');
    if (a.accident_id && a.accident_id !== acc.id) throw new HttpError(409, 'La alerta ya tiene un accidente registrado.');
    if (!a.accident_id) {
      ctx.db.prepare('UPDATE alerts SET accident_id = ? WHERE id = ?').run(acc.id, a.id);
      ctx.db.prepare('INSERT INTO alert_events (alert_id, org_id, kind, user_id, actor_name, detail, at) VALUES (?,?,?,?,?,?,?)')
        .run(a.id, a.org_id, 'accidente', ctx.user.id, ctx.user.full_name, `Registrado como accidente A-${String(acc.number).padStart(4, '0')}`, ctx.now().toISOString());
    }
    return { id: a.id, accident_id: acc.id };
  });

  // ── Página pública del QR (sin cuenta)
  const byToken = (ctx) => {
    const s = siteByToken(ctx.db, String(ctx.params.token ?? ''));
    if (!s) throw new HttpError(404, 'El código no es válido o fue cambiado. Avisa por teléfono a tu supervisor.');
    return s;
  };

  router.add('GET', '/api/public/alert/:token', { auth: false }, (ctx) => {
    const s = byToken(ctx);
    // Solo nombre y cargo de quienes trabajan en la obra (nunca el RUT en la página pública).
    const workers = ctx.db.prepare('SELECT id, full_name, job_title FROM workers WHERE org_id = ? AND site_id = ? AND active = 1 ORDER BY full_name LIMIT 1000').all(s.org_id, s.site_id);
    return { org: s.org_name, site: s.site_name, types: ALERT_TYPES, severities: SEVERITIES, phones: Object.values(PHONES), contacts: publicContacts(ctx.db, s.org_id), workers };
  });

  router.add('POST', '/api/public/alert/:token', { auth: false }, async (ctx) => {
    if (!publicLimiter.check(ctx.ip)) throw new HttpError(429, 'Recibimos muchas alertas desde esta conexión. Llama directamente al 131, 132 o 133.');
    const s = byToken(ctx);
    if (!emergencyOpen(ctx.db, s.org_id)) throw new HttpError(402, BLOCKED_MSG);
    const b = ctx.body;
    // Campo trampa: las personas no lo ven; los robots lo llenan.
    if (typeof b.website === 'string' && b.website.trim()) { publicLimiter.fail(ctx.ip); return new Reply(201, { ok: true, id: randomUUID() }); }
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = getAlert(ctx.db, id);
    if (existing) {
      if (existing.org_id !== s.org_id) throw new HttpError(409, 'El identificador ya está en uso.');
      return { ok: true, id, duplicate: true };
    }
    const name = str(b.name, 'Tu nombre', { min: 2, max: 120 });
    const phoneRaw = str(b.phone, 'Tu teléfono', { min: 8, max: 30 });
    if (!normalizePhone(phoneRaw)) throw new HttpError(400, 'El teléfono no es válido (ej.: 9 1234 5678).');
    let rut = null;
    if (b.rut) {
      if (!isValidRut(b.rut)) throw new HttpError(400, 'El RUT no es válido.');
      rut = normalizeRut(b.rut);
    }
    const data = validateReport(ctx, b);
    const w = workerOf(ctx.db, s.org_id, b.worker_id, { siteId: s.site_id });
    const photo = photoOf(b, ctx.now());
    publicLimiter.fail(ctx.ip);
    const photoId = photo ? storeUpload(ctx.db, ctx.dataDir, { orgId: s.org_id, userId: null }, photo, 'alerta.jpg') : null;
    await createAlertWithBitacora(ctx.db, {
      id, org_id: s.org_id, site_id: s.site_id, site_from: 'qr', ...data, affected: w ? w.full_name : data.affected, worker_id: w?.id ?? null, photo_file_id: photoId,
      reporter_user_id: null, reporter_name: name, reporter_phone: phoneRaw, reporter_rut: rut, source: 'qr',
    }, ctx.now());
    return new Reply(201, { ok: true, id });
  });

  // ── Botón del celular sin sesión (token del dispositivo en "Authorization: Device <token>" o en el cuerpo)
  const deviceOf = (ctx) => {
    if (!deviceBadLimiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos desde esta conexión. Llama directamente al 131, 132 o 133.');
    const h = String(ctx.req.headers.authorization ?? '');
    const m = /^(?:Device|Bearer)\s+(\S+)$/i.exec(h);
    const token = m?.[1] ?? (typeof ctx.req.headers['x-device-token'] === 'string' ? ctx.req.headers['x-device-token'] : null) ?? (typeof ctx.body?.token === 'string' ? ctx.body.token : null);
    const d = token ? deviceByToken(ctx.db, token, ctx.now()) : null;
    if (!d) {
      deviceBadLimiter.fail(ctx.ip);
      throw new HttpError(401, 'Este celular ya no tiene el botón de emergencia activo. Llama al 131, 132 o 133 y avisa a tu supervisor; luego entra con tu cuenta para activarlo de nuevo.');
    }
    return d;
  };

  router.add('GET', '/api/public/alert-device/meta', { auth: false }, (ctx) => {
    const d = deviceOf(ctx);
    touchDevice(ctx.db, d.id, ctx.now());
    const sites = deviceSites(ctx.db, d);
    const ids = sites.map((s) => s.id);
    const contacts = listContacts(ctx.db, d.org_id).filter((c) => c.phone && c.call).map((c) => ({ id: c.id, name: c.name, role_label: c.role_label, phone: c.phone }));
    return {
      org: d.org_name, user: { full_name: d.full_name }, device: { id: d.id, label: d.label, site_id: ids.includes(d.site_id) ? d.site_id : null },
      sites, workers: reportWorkers(ctx.db, d.org_id, ids).map(workerRow),
      types: ALERT_TYPES, severities: SEVERITIES, phones: Object.values(PHONES), contacts,
    };
  });

  router.add('POST', '/api/public/alert-device', { auth: false }, async (ctx) => {
    const d = deviceOf(ctx);
    if (!emergencyOpen(ctx.db, d.org_id)) throw new HttpError(402, BLOCKED_MSG);
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = getAlert(ctx.db, id);
    if (existing) {
      if (existing.org_id !== d.org_id) throw new HttpError(409, 'El identificador ya está en uso.');
      return { ok: true, id, duplicate: true, recipients: recipientsOf(ctx.db, id) };
    }
    if (!deviceLimiter.check(d.id)) throw new HttpError(429, 'Este celular envió muchas alertas seguidas. Llama directamente al 131, 132 o 133.');
    const data = validateReport(ctx, b);
    const sites = deviceSites(ctx.db, d);
    const w = workerOf(ctx.db, d.org_id, b.worker_id);
    const site = resolveSite(ctx.db, d.org_id, { worker: w, fallback: d.site_id, lat: data.lat, lon: data.lon, allowed: sites.map((x) => x.id) }); // b.site_id se ignora
    const photo = photoOf(b, ctx.now());
    deviceLimiter.fail(d.id);
    touchDevice(ctx.db, d.id, ctx.now());
    const photoId = photo ? storeUpload(ctx.db, ctx.dataDir, { orgId: d.org_id, userId: d.user_id }, photo, 'alerta.jpg') : null;
    const { alert } = await createAlertWithBitacora(ctx.db, {
      id, org_id: d.org_id, ...site, ...data, affected: w ? w.full_name : data.affected, worker_id: w?.id ?? null, photo_file_id: photoId,
      reporter_user_id: d.user_id, reporter_name: d.full_name, reporter_phone: d.phone ?? null, source: 'dispositivo', device_id: d.id, device_label: d.label,
    }, ctx.now());
    return new Reply(201, { ok: true, id, status: alert.status, recipients: recipientsOf(ctx.db, id) });
  });

  // Quién confirmó (para la pantalla de "enviada" del celular sin sesión). Solo alertas de este celular.
  router.add('GET', '/api/public/alert-device/alerts/:id', { auth: false }, (ctx) => {
    const d = deviceOf(ctx);
    const a = ctx.db.prepare('SELECT id, status FROM alerts WHERE id = ? AND device_id = ?').get(ctx.params.id, d.id);
    if (!a) throw new HttpError(404, 'La alerta no existe.');
    return { id: a.id, status: a.status, acks: ackNames(ctx.db, a.id) };
  });

  // "Quitar el botón de este celular" desde la pantalla de ingreso (sin sesión).
  router.add('POST', '/api/public/alert-device/revoke', { auth: false }, (ctx) => {
    const d = deviceOf(ctx);
    revokeDevice(ctx.db, d.id, { by: d.user_id, reason: 'Quitado desde el celular' }, ctx.now());
    return { ok: true };
  });
}
