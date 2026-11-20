// Códigos de un solo uso por tiempo (TOTP, RFC 6238): compatibles con Google Authenticator,
// Microsoft Authenticator, Authy, 1Password, etc. SHA-1, 6 dígitos, pasos de 30 segundos.
import { createHmac, randomBytes } from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0; let value = 0; let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let value = 0; const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const newSecret = () => base32Encode(randomBytes(20));
export const stepAt = (ms = Date.now()) => Math.floor(ms / 1000 / 30);

export function codeAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const bin = ((h[off] & 127) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 1_000_000).padStart(6, '0');
}

// Acepta el paso actual y uno antes o después (desfase de reloj). Devuelve el paso usado o null.
// lastStep evita reutilizar el mismo código.
export function verifyCode(secret, code, { now = Date.now(), lastStep = null } = {}) {
  const c = String(code ?? '').replace(/\D/g, '');
  if (c.length !== 6) return null;
  const s = stepAt(now);
  for (const st of [s, s - 1, s + 1]) {
    if (lastStep !== null && st <= lastStep) continue;
    if (codeAt(secret, st) === c) return st;
  }
  return null;
}

export const otpauthUri = ({ secret, account, issuer = 'Prevenzo' }) =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

// Códigos de respaldo: 8 códigos de 10 caracteres (se muestran una vez; se guardan con hash).
export const newRecoveryCodes = () => Array.from({ length: 8 }, () => base32Encode(randomBytes(7)).slice(0, 10).replace(/(.{5})(.{5})/, '$1-$2'));
export const normRecovery = (c) => String(c ?? '').toUpperCase().replace(/[^A-Z2-7]/g, '');
