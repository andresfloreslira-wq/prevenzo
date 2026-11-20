import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.js';

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 300 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const DOCUMENT_TYPES = [...IMAGE_TYPES, 'application/pdf'];

const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');
const KINDS = {
  'image/jpeg': { ext: 'jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/png': { ext: 'png', magic: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { ext: 'webp', magic: (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' },
  'application/pdf': { ext: 'pdf', magic: (b) => ascii(b, 0, 5) === '%PDF-' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { ext: 'docx', magic: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { ext: 'xlsx', magic: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
};
export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Valida un data URL y verifica que los bytes coincidan con el tipo declarado.
export function decodeDataUrl(dataUrl, allowed, label = 'El archivo', maxBytes = MAX_FILE_BYTES) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) throw new HttpError(400, `${label} no es válido.`);
  const comma = dataUrl.indexOf(',');
  const [mime, encoding] = dataUrl.slice(5, comma < 0 ? 5 : comma).split(';');
  if (comma < 0 || encoding !== 'base64' || !allowed.includes(mime) || !KINDS[mime]) {
    throw new HttpError(400, `${label} tiene un tipo no permitido.`);
  }
  const buf = Buffer.from(dataUrl.slice(comma + 1), 'base64');
  if (buf.length === 0 || buf.length > maxBytes) throw new HttpError(400, `${label} está vacío o es demasiado grande.`);
  if (!KINDS[mime].magic(buf)) throw new HttpError(400, `${label} está dañado o no coincide con su tipo.`);
  return { mime, ext: KINDS[mime].ext, buf };
}

const coord = (v, min, max, label) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${label} de la foto no es válida.`);
  return n;
};

// Fecha y hora de la toma informada por el teléfono. Se acepta hasta 30 días hacia atrás
// (registros sin señal) y nunca en el futuro; si no viene o no calza, se usa la hora de recepción.
function takenAt(v, now) {
  if (typeof v !== 'string' && typeof v !== 'number') return now.toISOString();
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return now.toISOString();
  const diff = now.getTime() - d.getTime();
  if (diff < -5 * 60000 || diff > 30 * 86400000) return now.toISOString();
  return d.toISOString();
}

// Cada foto puede venir como data URL o como { data, lat, lon, taken_at } (ubicación y hora de la toma).
export function prepareUploads(list, allowed, label, now = new Date()) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > 10) throw new HttpError(400, `${label}: máximo 10 archivos.`);
  return list.map((d) => {
    const isObj = d !== null && typeof d === 'object';
    const prepared = decodeDataUrl(isObj ? d.data : d, allowed, label);
    prepared.meta = {
      lat: isObj ? coord(d.lat, -90, 90, 'La latitud') : null,
      lon: isObj ? coord(d.lon, -180, 180, 'La longitud') : null,
      taken_at: takenAt(isObj ? d.taken_at : undefined, now),
    };
    if ((prepared.meta.lat === null) !== (prepared.meta.lon === null)) prepared.meta.lat = prepared.meta.lon = null;
    return prepared;
  });
}

// Las firmas se guardan como PNG dentro de la base de datos (son pequeñas).
export function checkSignature(dataUrl) {
  decodeDataUrl(dataUrl, ['image/png'], 'La firma', MAX_SIGNATURE_BYTES);
  return dataUrl;
}

export function storeUpload(db, dataDir, { orgId, userId }, prepared, filename = 'archivo') {
  const id = randomUUID();
  const dir = path.join(dataDir, 'uploads');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.${prepared.ext}`), prepared.buf);
  db.prepare('INSERT INTO files (id, org_id, filename, mime, ext, size, created_by) VALUES (?,?,?,?,?,?,?)')
    .run(id, orgId, filename, prepared.mime, prepared.ext, prepared.buf.length, userId);
  return id;
}

export const readStored = (dataDir, file) => fs.readFileSync(path.join(dataDir, 'uploads', `${file.id}.${file.ext}`));
