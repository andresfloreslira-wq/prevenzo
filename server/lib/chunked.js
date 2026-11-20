// Envíos grandes en partes: algunos hostings (LiteSpeed en Hosty) rechazan cualquier envío de más de ~1 MB
// antes de que llegue a la app. El navegador parte el JSON en trozos de ~600 KB, los sube a /api/uploads/chunk
// y luego hace la petición real con { __chunked: id }; aquí se vuelve a armar el cuerpo completo.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http.js';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_PARTS = 40;
const dirOf = (dataDir, userId, id) => path.join(dataDir, 'upload-chunks', String(userId).replace(/[^\w-]/g, ''), id);

// Borra envíos a medio terminar de más de 6 horas.
function sweep(dataDir) {
  const root = path.join(dataDir, 'upload-chunks');
  let users = [];
  try { users = fs.readdirSync(root); } catch { return; }
  const limit = Date.now() - 6 * 3600000;
  for (const u of users) {
    for (const id of fs.readdirSync(path.join(root, u), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
      const dir = path.join(root, u, id);
      try { if (fs.statSync(dir).mtimeMs < limit) fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ya no está */ }
    }
  }
}

export function saveChunk(dataDir, userId, body, maxTotal) {
  const id = String(body?.id ?? '');
  const index = Number(body?.index);
  const total = Number(body?.total);
  if (!ID.test(id)) throw new HttpError(400, 'Envío en partes no válido.');
  if (!Number.isInteger(total) || total < 1 || total > MAX_PARTS) throw new HttpError(413, 'El archivo es demasiado grande. Divídelo en partes más pequeñas.');
  if (!Number.isInteger(index) || index < 0 || index >= total) throw new HttpError(400, 'Parte fuera de rango.');
  if (typeof body.data !== 'string' || body.data.length === 0) throw new HttpError(400, 'Parte vacía.');
  if (index === 0) sweep(dataDir);
  const dir = dirOf(dataDir, userId, id);
  fs.mkdirSync(dir, { recursive: true });
  const used = fs.readdirSync(dir).filter((f) => f !== String(index)).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  if (used + Buffer.byteLength(body.data) > maxTotal) throw new HttpError(413, 'El envío es demasiado grande.');
  fs.writeFileSync(path.join(dir, String(index)), body.data, 'utf8');
  fs.writeFileSync(path.join(dir, 'total'), String(total));
  return { ok: true, index, total };
}

export function assembleChunks(dataDir, userId, id) {
  if (!ID.test(String(id))) throw new HttpError(400, 'Envío en partes no válido.');
  const dir = dirOf(dataDir, userId, id);
  let total;
  try { total = Number(fs.readFileSync(path.join(dir, 'total'), 'utf8')); } catch { throw new HttpError(400, 'El envío en partes no se encontró o ya se usó. Vuelve a intentarlo.'); }
  const parts = [];
  for (let i = 0; i < total; i += 1) {
    try { parts.push(fs.readFileSync(path.join(dir, String(i)), 'utf8')); } catch { throw new HttpError(400, 'Faltó una parte del envío. Vuelve a intentarlo.'); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  try { return JSON.parse(parts.join('')); } catch { throw new HttpError(400, 'El envío llegó dañado. Vuelve a intentarlo.'); }
}
