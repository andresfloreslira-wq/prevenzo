// Ubicación GPS de los registros de terreno: validación de lo que envía el teléfono y bloque
// imprimible (minimapa de teselas OpenStreetMap servidas por /api/tiles, coordenadas y enlace a Google Maps).
// Las teselas piden sesión iniciada: en informes que salen por correo se usa solo texto y enlace (tiles: false).
import { HttpError } from './http.js';
import { esc, fmtDateTime } from './report-html.js';

export const GPS_ZOOM = 16;
const TILE = 256;
const MAX_LAT = 85.05112878;
const MAX_AGE_MS = 30 * 86400000; // registros guardados sin señal y enviados días después
const MAX_FUTURE_MS = 5 * 60000;

const blank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const round6 = (n) => Math.round(n * 1e6) / 1e6;

// Campos GPS de un envío: lat y lon (obligatorios juntos), accuracy en metros y gps_at (hora de la lectura).
// Coordenadas fuera de rango → 400. Precisión u hora dudosas se descartan sin rechazar el registro.
export function readGps(b, now = new Date()) {
  const none = { lat: null, lon: null, accuracy: null, at: null };
  if (!b || (blank(b.lat) && blank(b.lon))) return none;
  const num = (v) => (typeof v === 'number' || typeof v === 'string' ? Number(typeof v === 'string' ? v.replace(',', '.') : v) : NaN);
  if (blank(b.lat) || blank(b.lon)) throw new HttpError(400, 'La ubicación GPS no es válida: faltan la latitud o la longitud.');
  const lat = num(b.lat);
  const lon = num(b.lon);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) throw new HttpError(400, 'La latitud no es válida (debe estar entre -90 y 90).');
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) throw new HttpError(400, 'La longitud no es válida (debe estar entre -180 y 180).');
  const acc = num(b.accuracy ?? b.gps_accuracy);
  const accuracy = Number.isFinite(acc) && acc >= 0 && acc < 100000 ? Math.round(acc * 10) / 10 : null;
  const rawAt = b.gps_at ?? b.captured_at;
  let at = null;
  if (typeof rawAt === 'string' && rawAt) {
    const d = new Date(rawAt);
    const off = d.getTime() - now.getTime();
    if (!Number.isNaN(d.getTime()) && off <= MAX_FUTURE_MS && off >= -MAX_AGE_MS) at = d.toISOString();
  }
  return { lat: round6(lat), lon: round6(lon), accuracy, at };
}

// ───────────── Proyección Web Mercator (la de las teselas) ─────────────
export function project(lat, lon, z) {
  const scale = TILE * 2 ** z;
  const s = Math.sin((Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}
export function tileOf(lat, lon, z = GPS_ZOOM) {
  const p = project(lat, lon, z);
  const n = 2 ** z;
  return { x: Math.min(n - 1, Math.max(0, Math.floor(p.x / TILE))), y: Math.min(n - 1, Math.max(0, Math.floor(p.y / TILE))) };
}
export const metersPerPixel = (lat, z) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

export const hasGps = (r) => Boolean(r) && Number.isFinite(r.lat) && Number.isFinite(r.lon);
export const mapsUrl = (lat, lon) => `https://www.google.com/maps?q=${lat},${lon}`;
export const fmtCoord = (lat, lon) => `${Number(lat).toFixed(6)}, ${Number(lon).toFixed(6)}`;

// 33°27'24.4"S 70°39'15.6"O
export function toDms(lat, lon) {
  const part = (v, pos, neg) => {
    const a = Math.abs(v);
    let d = Math.floor(a);
    let m = Math.floor((a - d) * 60);
    let s = Math.round(((a - d) * 60 - m) * 600) / 10;
    if (s >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"${v < 0 ? neg : pos}`;
  };
  return `${part(lat, 'N', 'S')} ${part(lon, 'E', 'O')}`;
}

// Teselas que cubren una caja de w×h px cuyo vértice superior izquierdo está en (left, top) px globales.
function tileImgs(left, top, w, h, z) {
  const n = 2 ** z;
  const out = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h - 1) / TILE); ty += 1) {
    if (ty < 0 || ty >= n) continue;
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w - 1) / TILE); tx += 1) {
      const x = ((tx % n) + n) % n;
      out.push(`<img class="gps-tile" src="/api/tiles/${z}/${x}/${ty}" alt="" width="256" height="256" loading="eager" style="left:${Math.round(tx * TILE - left)}px;top:${Math.round(ty * TILE - top)}px">`);
    }
  }
  return out.join('');
}

const PIN = '<svg viewBox="0 0 24 34" width="24" height="34" aria-hidden="true"><path d="M12 0C5.4 0 0 5.3 0 11.9 0 20.8 12 34 12 34s12-13.2 12-22.1C24 5.3 18.6 0 12 0z" fill="#d32f2f" stroke="#7f1010" stroke-width="1.2"/><circle cx="12" cy="12" r="4.6" fill="#fff"/></svg>';

const NO_GPS = '<div class="gps gps-none">📍 Sin ubicación GPS registrada</div>';

// Texto breve para listas: "📍 -33.456789, -70.654321 (±12 m) · Ver en Google Maps".
export function gpsInline(r, { email = false } = {}) {
  if (!hasGps(r)) return email ? '' : '<span class="gps-inline gps-none">Sin GPS</span>';
  const acc = Number.isFinite(r.accuracy) ? ` (±${Math.round(r.accuracy)} m)` : '';
  const style = email ? ' style="font-size:11px;color:#5b6b66"' : '';
  return `<span class="gps-inline"${style}>📍 ${esc(fmtCoord(r.lat, r.lon))}${acc} · <a href="${esc(mapsUrl(r.lat, r.lon))}" target="_blank" rel="noopener">Ver en Google Maps</a></span>`;
}

// Bloque imprimible con minimapa (≈360×200 px a zoom 16), pin, círculo de precisión y datos.
// { lat, lon, accuracy, at, label, tiles = true }
export function gpsBlock({ lat, lon, accuracy = null, at = null, label = 'Ubicación GPS del registro', tiles = true, width = 360, height = 200, zoom = GPS_ZOOM } = {}) {
  if (!hasGps({ lat, lon })) return NO_GPS;
  const acc = Number.isFinite(accuracy) && accuracy > 0 ? accuracy : null;
  const info = `<div class="gps-info"><b>${esc(label)}</b>
<div>${esc(fmtCoord(lat, lon))}</div><div class="gps-dms">${esc(toDms(lat, lon))}</div>
${acc !== null ? `<div>Precisión: ±${esc(Math.round(acc))} m</div>` : ''}${at ? `<div>Capturada: ${esc(fmtDateTime(at))}</div>` : ''}
<div><a href="${esc(mapsUrl(lat, lon))}" target="_blank" rel="noopener">Abrir en Google Maps</a></div></div>`;
  if (!tiles) return `<div class="gps gps-text">${info}</div>`;
  const c = project(lat, lon, zoom);
  const left = c.x - width / 2;
  const top = c.y - height / 2;
  const r = acc !== null ? Math.max(4, Math.min(2000, acc / metersPerPixel(lat, zoom))) : 0;
  const circle = r ? `<div class="gps-acc" style="left:${Math.round(width / 2 - r)}px;top:${Math.round(height / 2 - r)}px;width:${Math.round(r * 2)}px;height:${Math.round(r * 2)}px"></div>` : '';
  return `<div class="gps"><div class="gps-map" style="width:${width}px;height:${height}px" role="img" aria-label="Mapa de la ubicación ${esc(fmtCoord(lat, lon))}">
${tileImgs(left, top, width, height, zoom)}${circle}<div class="gps-pin" style="left:${width / 2 - 12}px;top:${height / 2 - 34}px">${PIN}</div>
<div class="gps-attr">© OpenStreetMap</div></div>${info}</div>`;
}

// Mapa general con pines numerados (listas: hallazgos, entregas de EPP, visitas del mes).
// points: [{ lat, lon, n }] — se elige el mayor zoom (≤ 17) en que todos caben.
export function gpsOverview(points, { width = 640, height = 260, label = 'Ubicaciones registradas', note = 'El número corresponde a la fila del listado.' } = {}) {
  const pts = points.filter(hasGps).slice(0, 200);
  if (!pts.length) return '';
  const pad = 28;
  let zoom = 17;
  for (; zoom > 3; zoom -= 1) {
    const ps = pts.map((p) => project(p.lat, p.lon, zoom));
    const w = Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x));
    const h = Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
    if (w <= width - pad * 2 && h <= height - pad * 2 - 20) break;
  }
  const ps = pts.map((p) => ({ ...project(p.lat, p.lon, zoom), n: p.n }));
  const cx = (Math.max(...ps.map((p) => p.x)) + Math.min(...ps.map((p) => p.x))) / 2;
  const cy = (Math.max(...ps.map((p) => p.y)) + Math.min(...ps.map((p) => p.y))) / 2;
  const left = cx - width / 2;
  const top = cy - height / 2 + 8;
  const pins = ps.map((p) => `<div class="gps-num" style="left:${Math.round(p.x - left)}px;top:${Math.round(p.y - top)}px">${esc(p.n)}</div>`).join('');
  return `<div class="gps gps-overview"><div class="gps-map" style="width:${width}px;height:${height}px" role="img" aria-label="${esc(label)}">
${tileImgs(left, top, width, height, zoom)}${pins}<div class="gps-attr">© OpenStreetMap</div></div>
<div class="gps-info"><b>${esc(label)}</b><div>${pts.length} punto(s) con GPS. ${esc(note)}</div></div></div>`;
}
