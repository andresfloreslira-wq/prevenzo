import { readFileAsDataUrl } from './util.js';
import { getPosition } from './ui.js';
import { state } from './state.js';

const MAX_SIDE = 1280;
const QUALITY = 0.72;
const MAX_AGE_MS = 30 * 86400000;

const pad = (n) => String(n).padStart(2, '0');
const stampDate = (d) => `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Franja inferior con fecha, hora, autor y GPS: la evidencia queda escrita en la propia foto.
function drawStamp(ctx, width, height, lines) {
  const size = Math.max(12, Math.round(width / 42));
  const pad = Math.round(size * 0.6);
  const band = lines.length * size * 1.3 + pad * 1.4;
  ctx.fillStyle = 'rgba(0,0,0,0.58)';
  ctx.fillRect(0, height - band, width, band);
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  lines.forEach((line, i) => ctx.fillText(line, pad, height - band + pad * 0.7 + i * size * 1.3, width - pad * 2));
}

// Reduce la foto antes de enviarla: pesa unos 150 KB y cabe en la cola sin conexión.
export async function imageToJpeg(file, stampLines = null) {
  if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return readFileAsDataUrl(file);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  if (stampLines) drawStamp(ctx, canvas.width, canvas.height, stampLines);
  return canvas.toDataURL('image/jpeg', QUALITY);
}

// Hora de la toma: la del archivo si es reciente (la cámara la fija al disparar), si no, ahora.
function captureTime(file) {
  const t = file.lastModified;
  const now = Date.now();
  return Number.isFinite(t) && t <= now + 60000 && now - t < MAX_AGE_MS ? new Date(t) : new Date(now);
}

// Fotos de evidencia: cada una lleva fecha, hora, autor y ubicación GPS, dentro de la imagen y como datos.
// position: ubicación ya conocida (por ejemplo, la del hallazgo); si no se entrega, se pide al GPS.
export async function photosFromInput(files, max = 4, position) {
  const list = [...files].slice(0, max);
  if (list.length === 0) return [];
  const pos = position === undefined ? await getPosition() : position;
  const author = state.me?.full_name ?? '';
  return Promise.all(list.map(async (file) => {
    const when = captureTime(file);
    const lines = [`${stampDate(when)}${author ? ` · ${author}` : ''}`, pos ? `GPS ${pos.lat.toFixed(6)}, ${pos.lon.toFixed(6)}` : 'Sin señal GPS'];
    const data = await imageToJpeg(file, lines);
    return { data, taken_at: when.toISOString(), ...(pos ? { lat: pos.lat, lon: pos.lon } : {}) };
  }));
}
