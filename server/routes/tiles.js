// Teselas del mapa servidas desde Prevenzo: el navegador solo habla con app.prevenzo.cl
// (sin depender de la política de seguridad del hosting) y cada tesela se guarda 30 días.
// Fuente: OpenStreetMap con identificación del sitio, como pide su política de uso; respaldo: CARTO.
import fs from 'node:fs';
import path from 'node:path';
import { HttpError, Reply } from '../lib/http.js';
import { appUrl } from '../lib/accounts.js';

const TTL_MS = 30 * 86400000;
const SOURCES = [
  (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  (z, x, y) => `https://${'abcd'[(x + y) % 4]}.basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
];
const inflight = new Map();

async function download(z, x, y) {
  let lastErr = null;
  for (const src of SOURCES) {
    try {
      const res = await fetch(src(z, x, y), { headers: { 'User-Agent': 'Prevenzo/1.0 (+https://prevenzo.cl)', Referer: `${appUrl()}/` }, signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100 || buf[0] !== 0x89) throw new Error('respuesta no es PNG');
      return buf;
    } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

export default function register(router) {
  router.add('GET', '/api/tiles/:z/:x/:y', {}, async (ctx) => {
    const z = Number(ctx.params.z); const x = Number(ctx.params.x); const y = Number(String(ctx.params.y).replace(/\.png$/, ''));
    if (![z, x, y].every(Number.isInteger) || z < 0 || z > 19 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) throw new HttpError(400, 'Tesela no válida.');
    const file = path.join(ctx.dataDir, 'tiles', String(z), String(x), `${y}.png`);
    let body = null;
    try { const st = fs.statSync(file); if (Date.now() - st.mtimeMs < TTL_MS) body = fs.readFileSync(file); } catch { /* no está en caché */ }
    if (!body) {
      const key = `${z}/${x}/${y}`;
      if (!inflight.has(key)) inflight.set(key, download(z, x, y).finally(() => inflight.delete(key)));
      try {
        body = await inflight.get(key);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, body);
      } catch (err) {
        // Sin conexión con los servidores de mapas: se usa la copia vencida si existe.
        try { body = fs.readFileSync(file); } catch { throw new HttpError(502, `No se pudo cargar el mapa (${err.message}).`); }
      }
    }
    return new Reply(200, body, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=604800' });
  });
}
