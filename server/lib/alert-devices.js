// Botón de emergencia en el celular sin sesión: un usuario deja su teléfono "inscrito" y desde la
// pantalla de ingreso puede avisar una emergencia a su nombre. El teléfono guarda un token largo al azar;
// el servidor solo guarda su huella (sha256). Se revoca a mano, o solo si el usuario o la empresa se desactivan.
import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from './http.js';
import { sha256 } from './security.js';
import { ensureAlertSchema } from './alerts.js';

export const MAX_DEVICES_PER_USER = 10;
export const DEVICE_TOKEN_RE = /^pzd_[A-Za-z0-9_-]{43}$/;
const ELIGIBLE_ROLES = ['admin_org', 'prevencionista', 'supervisor', 'gerencia'];

export const newDeviceToken = () => `pzd_${randomBytes(32).toString('base64url')}`;

export function enrollDevice(db, user, { label = null, siteId = null, userAgent = null } = {}, now = new Date()) {
  ensureAlertSchema(db);
  const active = db.prepare('SELECT COUNT(*) AS n FROM alert_devices WHERE user_id = ? AND revoked_at IS NULL').get(user.id).n;
  if (active >= MAX_DEVICES_PER_USER) throw new HttpError(409, `Ya tienes ${MAX_DEVICES_PER_USER} celulares con el botón activo. Desactiva alguno para agregar este.`);
  const id = randomUUID();
  const token = newDeviceToken();
  db.prepare('INSERT INTO alert_devices (id, org_id, user_id, site_id, token_hash, label, user_agent, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, user.org_id, user.id, siteId, sha256(token), label, userAgent ? String(userAgent).slice(0, 300) : null, now.toISOString());
  return { id, token };
}

export function revokeDevice(db, id, { by = null, reason = 'Desactivado' } = {}, now = new Date()) {
  db.prepare('UPDATE alert_devices SET revoked_at = ?, revoked_by = ?, revoked_reason = ? WHERE id = ? AND revoked_at IS NULL').run(now.toISOString(), by, reason, id);
}

// Dispositivo vigente para un token, con su usuario y empresa. Si el usuario o la empresa ya no están
// activos, se revoca en el acto. Devuelve null si el token no sirve.
export function deviceByToken(db, token, now = new Date()) {
  ensureAlertSchema(db);
  if (typeof token !== 'string' || !DEVICE_TOKEN_RE.test(token)) return null;
  const d = db.prepare(`SELECT d.*, u.full_name, u.phone, u.role, u.active AS user_active, u.org_id AS user_org, o.name AS org_name, o.active AS org_active, o.deleted_at AS org_deleted
    FROM alert_devices d JOIN users u ON u.id = d.user_id JOIN organizations o ON o.id = d.org_id WHERE d.token_hash = ?`).get(sha256(token));
  if (!d || d.revoked_at) return null;
  let reason = null;
  if (!d.user_active || d.user_org !== d.org_id) reason = 'Usuario desactivado';
  else if (!ELIGIBLE_ROLES.includes(d.role)) reason = 'El usuario ya no puede reportar emergencias';
  else if (!d.org_active || d.org_deleted) reason = 'Empresa inactiva';
  if (reason) { revokeDevice(db, d.id, { reason }, now); return null; }
  return d;
}

export const touchDevice = (db, id, now = new Date()) => db.prepare('UPDATE alert_devices SET last_used_at = ? WHERE id = ?').run(now.toISOString(), id);

// Revoca de una vez los dispositivos cuyo usuario o empresa quedaron inactivos (al listar).
export function sweepDevices(db, orgId, now = new Date()) {
  ensureAlertSchema(db);
  const rows = db.prepare(`SELECT d.id, u.active AS ua, u.role, o.active AS oa, o.deleted_at AS od FROM alert_devices d JOIN users u ON u.id = d.user_id JOIN organizations o ON o.id = d.org_id
    WHERE d.org_id = ? AND d.revoked_at IS NULL`).all(orgId);
  for (const r of rows) {
    if (!r.ua) revokeDevice(db, r.id, { reason: 'Usuario desactivado' }, now);
    else if (!ELIGIBLE_ROLES.includes(r.role)) revokeDevice(db, r.id, { reason: 'El usuario ya no puede reportar emergencias' }, now);
    else if (!r.oa || r.od) revokeDevice(db, r.id, { reason: 'Empresa inactiva' }, now);
  }
}

export function listDevices(db, orgId, { userId = null, includeRevoked = false } = {}) {
  sweepDevices(db, orgId);
  const where = ['d.org_id = ?'];
  const params = [orgId];
  if (userId) { where.push('d.user_id = ?'); params.push(userId); }
  if (!includeRevoked) where.push('d.revoked_at IS NULL');
  return db.prepare(`SELECT d.id, d.user_id, u.full_name AS user_name, d.site_id, s.name AS site_name, d.label, d.user_agent, d.created_at, d.last_used_at, d.revoked_at, d.revoked_reason
    FROM alert_devices d JOIN users u ON u.id = d.user_id LEFT JOIN sites s ON s.id = d.site_id WHERE ${where.join(' AND ')} ORDER BY d.revoked_at IS NOT NULL, d.created_at DESC LIMIT 300`).all(...params);
}

// Obras que el usuario puede ver: las asignadas (si tiene) o todas las activas de la empresa.
export function deviceSites(db, device) {
  const assigned = db.prepare('SELECT site_id FROM site_access WHERE user_id = ?').all(device.user_id).map((r) => r.site_id);
  const all = db.prepare('SELECT id, name, lat, lon FROM sites WHERE org_id = ? AND active = 1 ORDER BY name').all(device.org_id);
  return assigned.length ? all.filter((s) => assigned.includes(s.id)) : all;
}

// Trabajadores activos (datos mínimos para elegir al afectado).
export function reportWorkers(db, orgId, siteIds = null) {
  const rows = db.prepare(`SELECT w.id, w.full_name, w.rut, w.job_title, w.site_id, s.name AS site_name FROM workers w LEFT JOIN sites s ON s.id = w.site_id
    WHERE w.org_id = ? AND w.active = 1 ORDER BY w.full_name LIMIT 3000`).all(orgId);
  return siteIds ? rows.filter((w) => !w.site_id || siteIds.includes(w.site_id)) : rows;
}
