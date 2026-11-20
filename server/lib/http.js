import { Buffer } from 'node:buffer';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Respuesta explícita desde un handler (estado, cabeceras o cuerpo no JSON).
export class Reply {
  constructor(status, body, headers = {}) {
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

export const MAX_JSON_BYTES = 14 * 1024 * 1024;
export const MAX_ANON_JSON_BYTES = 64 * 1024;

export function send(res, status, body, headers = {}) {
  const isJson = body !== null && typeof body === 'object' && !Buffer.isBuffer(body);
  const payload = isJson ? JSON.stringify(body) : (body ?? '');
  const base = isJson ? { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } : {};
  res.writeHead(status, { ...base, 'Content-Length': Buffer.byteLength(payload), ...headers });
  res.end(payload);
}

export async function readJson(req, limit = MAX_JSON_BYTES) {
  const tooBig = () => new HttpError(413, 'El envío es demasiado grande.');
  if (Number(req.headers['content-length'] || 0) > limit) throw tooBig();
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw tooBig();
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('forma');
    return value;
  } catch {
    throw new HttpError(400, 'El envío no tiene un formato válido.');
  }
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // cookie mal codificada: se ignora
    }
  }
  return out;
}

// Cuerpo sin interpretar (p. ej. formularios que envía un proveedor de pagos).
export async function readRaw(req, limit = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'El envío es demasiado grande.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
