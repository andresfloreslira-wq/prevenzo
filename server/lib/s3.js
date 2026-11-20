// Cliente mínimo para almacenamiento compatible con S3 (Cloudflare R2, Backblaze B2, Amazon S3, Wasabi)
// con firma AWS Signature V4. Sin dependencias. Configuración por variables de entorno:
//   HSEQ_S3_ENDPOINT  p. ej. https://<cuenta>.r2.cloudflarestorage.com
//   HSEQ_S3_BUCKET    nombre del bucket (privado)
//   HSEQ_S3_KEY / HSEQ_S3_SECRET   llaves de acceso
//   HSEQ_S3_REGION    "auto" en R2 (por defecto)
import { createHash, createHmac } from 'node:crypto';
import https from 'node:https';
import http from 'node:http';

export function s3Config(env = process.env) {
  if (!env.HSEQ_S3_ENDPOINT || !env.HSEQ_S3_BUCKET || !env.HSEQ_S3_KEY || !env.HSEQ_S3_SECRET) return null;
  return {
    endpoint: String(env.HSEQ_S3_ENDPOINT).replace(/\/$/, ''), bucket: env.HSEQ_S3_BUCKET,
    key: env.HSEQ_S3_KEY, secret: env.HSEQ_S3_SECRET, region: env.HSEQ_S3_REGION || 'auto',
  };
}

const sha = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

// El transporte se puede reemplazar en las pruebas.
export const s3Transport = {
  fetch: (...a) => fetch(...a),
  // Envío en flujo con Content-Length fijo (fetch no lo permite): para el respaldo de la base.
  stream: (url, { method, headers, body }) => new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = (u.protocol === 'http:' ? http : https).request(u, { method, headers, timeout: 3600000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, headers: { get: (k) => res.headers[k.toLowerCase()] ?? null }, text: async () => text });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('Tiempo de espera agotado')));
    body.on('error', reject);
    body.pipe(req);
  }),
};

export async function s3Request(cfg, method, objectKey, { body = null, contentType = null, query = {}, length = null, now = new Date() } = {}) {
  const url = new URL(`${cfg.endpoint}/${enc(cfg.bucket)}/${objectKey.split('/').map(enc).join('/')}`);
  const qs = Object.keys(query).sort().map((k) => `${enc(k)}=${enc(query[k])}`).join('&');
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  // Archivos grandes (respaldo de la base) se envían como flujo sin leerlos completos en memoria.
  const streaming = body && typeof body.pipe === 'function';
  const payloadHash = streaming ? 'UNSIGNED-PAYLOAD' : sha(body ?? '');
  const headers = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  if (contentType) headers['content-type'] = contentType;
  if (streaming) headers['content-length'] = String(length);
  const names = Object.keys(headers).sort();
  const canonical = [method, url.pathname, qs, names.map((n) => `${n}:${headers[n]}\n`).join(''), names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${cfg.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac(`AWS4${cfg.secret}`, day), cfg.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', kSign).update(toSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${cfg.key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`;
  delete headers.host;
  const target = `${url.origin}${url.pathname}${qs ? `?${qs}` : ''}`;
  const res = streaming
    ? await s3Transport.stream(target, { method, headers, body })
    : await s3Transport.fetch(target, { method, headers, body: body ?? undefined, signal: AbortSignal.timeout(120000) });
  if (!res.ok && !(method === 'HEAD' && res.status === 404)) {
    const text = await res.text().catch(() => '');
    const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1];
    throw new Error(`El repositorio respondió ${res.status}${code ? ` (${code})` : ''}.`);
  }
  return res;
}

export const s3Put = (cfg, key, body, contentType = 'application/octet-stream') => s3Request(cfg, 'PUT', key, { body, contentType });
export const s3PutStream = (cfg, key, stream, length, contentType = 'application/gzip') => s3Request(cfg, 'PUT', key, { body: stream, length, contentType });
export async function s3Get(cfg, key) { return Buffer.from(await (await s3Request(cfg, 'GET', key)).arrayBuffer()); }
export async function s3Head(cfg, key) {
  const r = await s3Request(cfg, 'HEAD', key);
  return r.status === 404 ? null : { size: Number(r.headers.get('content-length') ?? -1) };
}
export const s3Delete = (cfg, key) => s3Request(cfg, 'DELETE', key);
export const sha256Hex = sha;
