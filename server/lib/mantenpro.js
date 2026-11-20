// Conexión con MantenPro (gestión de mantenimiento de alumbrado público de la misma empresa).
//
// La empresa genera en Configuración → Integraciones una llave privada que se pega en MantenPro. Con ella
// MantenPro consulta el semáforo de documentos de sus técnicos (por RUT) y envía desde la app de terreno
// las AST firmadas, los hallazgos de seguridad y las horas trabajadas. Todo queda registrado a nombre de un
// usuario técnico "MantenPro (app de terreno)" que no puede iniciar sesión.
//
// En la tabla integrations (org_id, key, value) se guarda solo el hash de la llave, nunca la llave.
import crypto, { randomUUID } from 'node:crypto';
import { hashPassword, sha256 } from './security.js';
import { cargoPermsOf } from './cargos.js';

const K = {
  hash: 'mantenpro_token_hash',
  site: 'mantenpro_site_id',
  user: 'mantenpro_user_id',
  since: 'mantenpro_connected_at',
  used: 'mantenpro_last_used_at',
};
export const TOKEN_PREFIX = 'pzk_';

const getKey = (db, orgId, key) => db.prepare('SELECT value FROM integrations WHERE org_id = ? AND key = ?').get(orgId, key)?.value ?? null;
const setKey = (db, orgId, key, value) => db
  .prepare('INSERT INTO integrations (org_id, key, value) VALUES (?,?,?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value')
  .run(orgId, key, String(value));

export function mantenproStatus(db, orgId) {
  const connected = Boolean(getKey(db, orgId, K.hash));
  const siteId = getKey(db, orgId, K.site);
  const site = siteId ? db.prepare('SELECT id, name FROM sites WHERE id = ? AND org_id = ?').get(siteId, orgId) : null;
  return { connected, site, connected_at: getKey(db, orgId, K.since), last_used_at: getKey(db, orgId, K.used) };
}

// Usuario técnico de la empresa a cuyo nombre quedan los registros que llegan desde MantenPro.
function ensureServiceUser(db, orgId) {
  const known = getKey(db, orgId, K.user);
  if (known && db.prepare('SELECT 1 FROM users WHERE id = ? AND org_id = ?').get(known, orgId)) return known;
  const id = randomUUID();
  const email = `mantenpro+${orgId.slice(0, 8)}-${id.slice(0, 4)}@integracion.prevenzo.cl`;
  db.prepare('INSERT INTO users (id, org_id, email, full_name, role, password_hash, active) VALUES (?,?,?,?,?,?,0)')
    .run(id, orgId, email, 'MantenPro (app de terreno)', 'supervisor', hashPassword(crypto.randomBytes(32).toString('hex')));
  setKey(db, orgId, K.user, id);
  return id;
}

// Crea (o reemplaza) la llave. Devuelve la llave en claro una sola vez.
export function connectMantenpro(db, orgId, siteId, now = new Date()) {
  const token = TOKEN_PREFIX + crypto.randomBytes(32).toString('base64url');
  ensureServiceUser(db, orgId);
  setKey(db, orgId, K.hash, sha256(token));
  setKey(db, orgId, K.site, siteId);
  setKey(db, orgId, K.since, now.toISOString());
  db.prepare('DELETE FROM integrations WHERE org_id = ? AND key = ?').run(orgId, K.used);
  return token;
}

export function setMantenproSite(db, orgId, siteId) { setKey(db, orgId, K.site, siteId); }

export function disconnectMantenpro(db, orgId) {
  db.prepare('DELETE FROM integrations WHERE org_id = ? AND key IN (?,?,?)').run(orgId, K.hash, K.since, K.used);
}

// Llave → empresa conectada (o null). Se compara por hash.
export function orgForToken(db, token) {
  if (typeof token !== 'string' || !token.startsWith(TOKEN_PREFIX) || token.length < 40 || token.length > 120) return null;
  const row = db.prepare('SELECT org_id FROM integrations WHERE key = ? AND value = ?').get(K.hash, sha256(token));
  return row?.org_id ?? null;
}

export function touchMantenpro(db, orgId, now = new Date()) {
  const last = getKey(db, orgId, K.used);
  // se anota a lo más una vez por minuto (evita escribir en cada consulta)
  if (!last || now.getTime() - new Date(last).getTime() > 60000) setKey(db, orgId, K.used, now.toISOString());
}

// Usuario con el que se ejecutan las acciones que llegan desde MantenPro (mismo formato que una sesión).
export function serviceUser(db, orgId) {
  const id = ensureServiceUser(db, orgId);
  const u = db.prepare(`SELECT u.id, u.org_id, u.email, u.full_name, u.role, o.modules AS org_modules, o.billing_status, o.trial_status
    FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = ? AND o.active = 1`).get(id);
  if (!u) return null;
  return { ...u, must_change_password: 0, cargo_id: null, cargo_name: null, platform: false, perms: cargoPermsOf(null, u.role), service: 'mantenpro' };
}

export const mantenproSiteId = (db, orgId) => getKey(db, orgId, K.site);
