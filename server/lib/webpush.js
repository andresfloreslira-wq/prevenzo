// Notificaciones push estándar (Web Push): llegan aunque el celular esté bloqueado y la app cerrada.
// Sin dependencias: VAPID (RFC 8292) y cifrado del mensaje aes128gcm (RFC 8291 / RFC 8188) con node:crypto.
import crypto from 'node:crypto';
import { getSetting, setSetting } from './plans.js';

const SETTING_KEY = 'webpush_vapid';
const DEFAULT_SUBJECT = 'mailto:notificaciones@prevenzo.cl';
const RECORD_SIZE = 4096;
// Los servicios de push aceptan cuerpos de hasta 4096 bytes: 86 de cabecera + 16 de etiqueta + 1 de relleno.
const MAX_PLAINTEXT = 4096 - 86 - 16 - 1;
const SEND_TIMEOUT_MS = 10_000;
const MAX_FAILS = 15; // tras tantas fallas seguidas (no 404/410) la suscripción se descarta
export const URGENCIES = ['very-low', 'low', 'normal', 'high'];

// Envío HTTP reemplazable en las pruebas.
export const pushTransport = { fetch: (...a) => fetch(...a) };

export const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const fromB64u = (s) => Buffer.from(String(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'), 'base64url');

// ---------- Claves VAPID ----------

const jwkFromRaw = (d, pub) => ({ kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) });

// Clave privada desde texto: PEM (PKCS8/SEC1), JWK en JSON o el valor "d" en base64url (formato habitual de web-push).
function parsePrivateKey(text, publicKey) {
  const s = String(text).trim();
  if (s.startsWith('-----')) return crypto.createPrivateKey(s);
  if (s.startsWith('{')) return crypto.createPrivateKey({ key: JSON.parse(s), format: 'jwk' });
  const d = fromB64u(s);
  if (d.length !== 32) throw new Error('Clave VAPID privada inválida.');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(d);
  return crypto.createPrivateKey({ key: jwkFromRaw(d, publicKey ? fromB64u(publicKey) : ecdh.getPublicKey()), format: 'jwk' });
}

const rawPublicFromKey = (key) => {
  const jwk = crypto.createPublicKey(key).export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]);
};

export function generateVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  return { publicKey: b64u(rawPublicFromKey(privateKey)), privateKey: jwk };
}

const vapidCache = new WeakMap();
// Claves del servidor: variables de entorno o, si no hay, un par generado una vez y guardado en la plataforma.
export function vapidKeys(db) {
  const cached = vapidCache.get(db);
  if (cached) return cached;
  const subject = process.env.HSEQ_VAPID_SUBJECT || DEFAULT_SUBJECT;
  let keys;
  if (process.env.HSEQ_VAPID_PRIVATE) {
    const key = parsePrivateKey(process.env.HSEQ_VAPID_PRIVATE, process.env.HSEQ_VAPID_PUBLIC);
    const derived = b64u(rawPublicFromKey(key));
    if (process.env.HSEQ_VAPID_PUBLIC && b64u(fromB64u(process.env.HSEQ_VAPID_PUBLIC)) !== derived) throw new Error('HSEQ_VAPID_PUBLIC no corresponde a HSEQ_VAPID_PRIVATE.');
    keys = { publicKey: derived, key, subject };
  } else {
    let saved = null;
    const row = getSetting(db, SETTING_KEY);
    if (row) { try { saved = JSON.parse(row.value); } catch { saved = null; } }
    if (!saved?.publicKey || !saved?.privateKey) {
      saved = generateVapidKeys();
      setSetting(db, SETTING_KEY, JSON.stringify(saved));
    }
    const key = typeof saved.privateKey === 'string' ? parsePrivateKey(saved.privateKey, saved.publicKey) : crypto.createPrivateKey({ key: saved.privateKey, format: 'jwk' });
    keys = { publicKey: b64u(rawPublicFromKey(key)), key, subject };
  }
  vapidCache.set(db, keys);
  return keys;
}

export const vapidPublicKey = (db) => vapidKeys(db).publicKey;

// JWT ES256 (firma r||s) para la cabecera Authorization: vapid t=..., k=...
export function vapidJwt(audience, { key, subject }, { now = Date.now(), ttlSeconds = 12 * 3600 } = {}) {
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({ aud: audience, exp: Math.floor(now / 1000) + Math.min(ttlSeconds, 24 * 3600), sub: subject }));
  const input = `${head}.${claims}`;
  const sig = crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${b64u(sig)}`;
}

export function vapidHeader(endpoint, keys, opts) {
  const aud = new URL(endpoint).origin;
  return `vapid t=${vapidJwt(aud, keys, opts)}, k=${keys.publicKey}`;
}

// ---------- Cifrado del mensaje (RFC 8291, aes128gcm) ----------

// Interna y determinista: recibe la clave efímera (privada, 32 bytes) y la sal para poder probarla con el vector del RFC.
export function encryptPayloadWith(plaintext, { p256dh, auth }, { asPrivate, salt }) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('Clave p256dh inválida.');
  if (authSecret.length !== 16) throw new Error('Secreto auth inválido.');
  if (salt.length !== 16) throw new Error('La sal debe tener 16 bytes.');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(asPrivate);
  const asPublic = ecdh.getPublicKey(); // sin comprimir, 65 bytes
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const data = Buffer.from(plaintext);
  if (data.length > MAX_PLAINTEXT) throw new Error('El mensaje es demasiado largo para una notificación push.');
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

export function encryptPayload(plaintext, keys) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return encryptPayloadWith(plaintext, keys, { asPrivate: ecdh.getPrivateKey(), salt: crypto.randomBytes(16) });
}

// ---------- Suscripciones ----------

const ready = new WeakSet();
export function ensureWebpushSchema(db) {
  if (ready.has(db)) return;
  db.exec(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    org_id TEXT,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    user_agent TEXT,
    created_at TEXT NOT NULL,
    last_ok_at TEXT,
    last_error TEXT,
    fail_count INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions (user_id);`);
  ready.add(db);
}

export function saveSubscription(db, { userId, orgId, endpoint, p256dh, auth, userAgent = null, at = new Date().toISOString() }) {
  ensureWebpushSchema(db);
  const row = db.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?').get(endpoint);
  if (row) {
    db.prepare('UPDATE push_subscriptions SET user_id = ?, org_id = ?, p256dh = ?, auth = ?, user_agent = ?, fail_count = 0, last_error = NULL WHERE id = ?')
      .run(userId, orgId ?? null, p256dh, auth, userAgent, row.id);
    return row.id;
  }
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO push_subscriptions (id, user_id, org_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, userId, orgId ?? null, endpoint, p256dh, auth, userAgent, at);
  return id;
}

export function removeSubscription(db, endpoint, userId = null) {
  ensureWebpushSchema(db);
  const r = userId
    ? db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, userId)
    : db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
  return Number(r.changes);
}

export function countSubscriptions(db, userId) {
  ensureWebpushSchema(db);
  return db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(userId).n;
}

// ---------- Envío ----------

const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

// Mensaje que entiende web/sw.js.
export function buildPayload(p = {}) {
  const out = {
    title: cut(p.title || 'Prevenzo', 120),
    body: cut(p.body, 600),
    url: typeof p.url === 'string' && p.url ? p.url : '/',
    tag: p.tag ? cut(p.tag, 64) : undefined,
    kind: p.kind ? cut(p.kind, 32) : 'aviso',
    requireInteraction: Boolean(p.requireInteraction),
  };
  if (Array.isArray(p.vibrate)) out.vibrate = p.vibrate.slice(0, 20).map((n) => Math.max(0, Math.min(5000, Number(n) || 0)));
  if (Array.isArray(p.actions)) out.actions = p.actions.slice(0, 2).map((a) => ({ action: cut(a.action, 32), title: cut(a.title, 40) }));
  out.ts = Date.now();
  let json = JSON.stringify(out);
  if (Buffer.byteLength(json) > MAX_PLAINTEXT) { out.body = cut(out.body, 200); json = JSON.stringify(out); }
  return json;
}

async function sendOne(db, sub, json, keys, { urgency, ttl, topic }) {
  const headers = {
    Authorization: vapidHeader(sub.endpoint, keys),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(ttl),
    Urgency: urgency,
  };
  if (topic) headers.Topic = topic;
  const at = new Date().toISOString();
  try {
    const body = encryptPayload(json, { p256dh: sub.p256dh, auth: sub.auth });
    const res = await pushTransport.fetch(sub.endpoint, { method: 'POST', headers, body, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) });
    if (res.status >= 200 && res.status < 300) {
      db.prepare('UPDATE push_subscriptions SET last_ok_at = ?, fail_count = 0, last_error = NULL WHERE id = ?').run(at, sub.id);
      return true;
    }
    if (res.status === 404 || res.status === 410) { // el navegador anuló la suscripción
      db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
      return false;
    }
    let detail = '';
    try { detail = (await res.text()).slice(0, 200); } catch { /* sin cuerpo */ }
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
  } catch (err) {
    const msg = cut(err?.name === 'TimeoutError' ? 'Tiempo de espera agotado' : err?.message || String(err), 300);
    db.prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1, last_error = ? WHERE id = ?').run(msg, sub.id);
    db.prepare('DELETE FROM push_subscriptions WHERE id = ? AND fail_count >= ?').run(sub.id, MAX_FAILS);
    return false;
  }
}

function normOpts({ urgency = 'normal', ttl = 3600, topic } = {}) {
  return {
    urgency: URGENCIES.includes(urgency) ? urgency : 'normal',
    ttl: Math.max(0, Math.min(2419200, Math.floor(Number(ttl)) || 0)),
    // Topic: hasta 32 caracteres del alfabeto base64url (reemplaza un aviso aún no entregado con el mismo tema).
    topic: topic ? String(topic).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) || undefined : undefined,
  };
}

// Envía a todos los dispositivos del usuario. Nunca lanza error: devuelve cuántos llegaron y cuántos fallaron.
export async function pushToUser(db, userId, payload, opts = {}) {
  ensureWebpushSchema(db);
  const subs = db.prepare('SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').all(userId);
  if (!subs.length) return { sent: 0, failed: 0 };
  const keys = vapidKeys(db);
  const json = buildPayload(payload);
  const o = normOpts(opts);
  const results = await Promise.all(subs.map((s) => sendOne(db, s, json, keys, o)));
  const sent = results.filter(Boolean).length;
  return { sent, failed: results.length - sent };
}

export async function pushToUsers(db, userIds, payload, opts = {}) {
  const ids = [...new Set((userIds ?? []).filter(Boolean))];
  const total = { sent: 0, failed: 0 };
  // De a 8 usuarios a la vez para no saturar la conexión.
  for (let i = 0; i < ids.length; i += 8) {
    const parts = await Promise.all(ids.slice(i, i + 8).map((id) => pushToUser(db, id, payload, opts)));
    for (const r of parts) { total.sent += r.sent; total.failed += r.failed; }
  }
  return total;
}
