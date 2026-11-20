import crypto from 'node:crypto';
import { promisify } from 'node:util';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

const scryptAsync = promisify(crypto.scrypt);

// Igual que verifyPassword pero sin bloquear el servidor mientras calcula (se usa en el login).
export async function verifyPasswordAsync(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Se verifica contra este hash cuando el usuario no existe, para no delatarlo por tiempo de respuesta.
export const DUMMY_HASH = hashPassword('contraseña-de-relleno');

export const newToken = () => crypto.randomBytes(32).toString('hex');
export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const PASSWORD_ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generatePassword(length = 14) {
  let out = '';
  for (const byte of crypto.randomBytes(length)) out += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
  return out;
}

// Limita intentos fallidos por clave dentro de una ventana de tiempo.
export function createRateLimiter({ max, windowMs, now = Date.now }) {
  const failures = new Map();
  const recent = (key) => (failures.get(key) ?? []).filter((t) => now() - t < windowMs);
  return {
    check: (key) => recent(key).length < max,
    fail: (key) => {
      if (failures.size > 5000) {
        for (const [k, times] of failures) if (!times.some((t) => now() - t < windowMs)) failures.delete(k);
      }
      failures.set(key, [...recent(key), now()]);
    },
    reset: (key) => failures.delete(key),
  };
}
