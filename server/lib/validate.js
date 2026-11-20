import { HttpError } from './http.js';

const bad = (message) => new HttpError(400, message);
const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

export function str(v, field, { min = 1, max = 500, optional = false } = {}) {
  if (isBlank(v)) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  if (typeof v !== 'string') throw bad(`${field} no es válido.`);
  const s = v.trim();
  if (s.length < min || s.length > max) throw bad(`${field} debe tener entre ${min} y ${max} caracteres.`);
  return s;
}

export function oneOf(v, list, field, { optional = false } = {}) {
  if (isBlank(v)) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  if (!list.includes(v)) throw bad(`${field} no es válido.`);
  return v;
}

// Verifica forma y calendario (rechaza 2026-13-01 y 2026-02-30 sin lanzar excepciones).
export function isValidIsoDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
  if (!m) return false;
  const [y, mo, d] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export function isoDate(v, field, { optional = false } = {}) {
  if (isBlank(v)) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  if (typeof v !== 'string' || !isValidIsoDate(v)) throw bad(`${field} debe ser una fecha válida (AAAA-MM-DD).`);
  return v;
}

export function int(v, field, { min = 0, max = 1_000_000, optional = false } = {}) {
  if (isBlank(v)) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${field} debe ser un número entero entre ${min} y ${max}.`);
  return n;
}

export function bool(v, field, { optional = true } = {}) {
  if (v === undefined || v === null) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  if (typeof v !== 'boolean') throw bad(`${field} no es válido.`);
  return v;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v, field, { optional = false } = {}) {
  if (isBlank(v)) {
    if (optional) return null;
    throw bad(`Falta ${field}.`);
  }
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad(`${field} no es válido.`);
  return v.toLowerCase();
}

export function list(v, field, { max = 200, optional = true } = {}) {
  if (v === undefined || v === null) {
    if (optional) return [];
    throw bad(`Falta ${field}.`);
  }
  if (!Array.isArray(v) || v.length > max) throw bad(`${field} no es válido.`);
  return v;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function email(v) {
  const s = str(v, 'El correo', { max: 200 }).toLowerCase();
  if (!EMAIL_RE.test(s)) throw bad('El correo no es válido.');
  return s;
}

export function password(v, field = 'La contraseña') {
  const s = typeof v === 'string' ? v : '';
  if (s.length < 10 || s.length > 200) throw bad(`${field} debe tener al menos 10 caracteres.`);
  return s;
}
