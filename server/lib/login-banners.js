// Banners de la pantalla de ingreso: diapositivas que la administración de la plataforma edita desde Plataforma.
// La tabla se crea sola la primera vez y se llena con las diapositivas por defecto (solo al crearla:
// si la plataforma después las borra todas, no vuelven a aparecer).
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.js';
import { bool, int, isoDate, oneOf, str } from './validate.js';

export const STYLES = ['verde', 'naranjo', 'oscuro'];
export const MAX_IMAGE_BYTES = 600 * 1024;

export const DEFAULT_BANNERS = [
  { title: '🎁 Recomienda Prevenzo y gana', text: 'Por cada empresa que contrate con tu código, ganas 1 mes gratis. Encuéntralo en Configuración → Plan y pagos.', style: 'naranjo' },
  { title: '🚨 Botón de emergencia', text: 'Tu equipo pide ayuda con un toque, incluso sin iniciar sesión, con GPS y aviso inmediato a prevención.', style: 'oscuro' },
  { title: '🗺️ Todo lo reportado en un mapa', text: 'Hallazgos, charlas, inspecciones, permisos y alertas con su ubicación GPS, filtrados por obra y fecha.', style: 'verde' },
  { title: '👷 ¿Eres prevencionista?', text: 'Maneja a todos tus clientes desde una cuenta con el plan Asesor. Prueba 10 días gratis.', cta_label: 'Probar gratis', cta_url: '/suscribir.html?plan=asesor', style: 'verde' },
];

const ready = new WeakSet();
export function ensureLoginBanners(db) {
  if (ready.has(db)) return;
  const existed = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'login_banners'").get());
  db.exec(`CREATE TABLE IF NOT EXISTS login_banners (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    cta_label TEXT,
    cta_url TEXT,
    image TEXT,
    style TEXT NOT NULL DEFAULT 'verde',
    active INTEGER NOT NULL DEFAULT 1,
    starts_on TEXT,
    ends_on TEXT,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  )`);
  if (!existed && !db.prepare('SELECT 1 FROM login_banners LIMIT 1').get()) {
    const ins = db.prepare('INSERT INTO login_banners (id, title, text, cta_label, cta_url, style, active, sort) VALUES (?,?,?,?,?,?,1,?)');
    DEFAULT_BANNERS.forEach((b, i) => ins.run(randomUUID(), b.title, b.text, b.cta_label ?? null, b.cta_url ?? null, b.style, i + 1));
  }
  ready.add(db);
}

const imageUrl = (r) => (r.image ? `/api/public/login-banners/${r.id}/image?v=${encodeURIComponent(r.updated_at)}` : null);

export function bannerOut(r) {
  return {
    id: r.id, title: r.title, text: r.text, cta_label: r.cta_label, cta_url: r.cta_url, style: r.style,
    active: Boolean(r.active), starts_on: r.starts_on, ends_on: r.ends_on, sort: r.sort,
    image: imageUrl(r), created_at: r.created_at, updated_at: r.updated_at,
  };
}

export function bannerState(r, today) {
  if (!r.active) return 'apagado';
  if (r.starts_on && r.starts_on > today) return 'programado';
  if (r.ends_on && r.ends_on < today) return 'terminado';
  return 'activo';
}

export function listBanners(db) {
  ensureLoginBanners(db);
  return db.prepare('SELECT * FROM login_banners ORDER BY sort, created_at').all();
}

export function publicBanners(db, today) {
  return listBanners(db).filter((r) => bannerState(r, today) === 'activo')
    .map((r) => ({ id: r.id, title: r.title, text: r.text, cta_label: r.cta_label, cta_url: r.cta_url, style: r.style, image: imageUrl(r) }));
}

export function getBanner(db, id) {
  ensureLoginBanners(db);
  return db.prepare('SELECT * FROM login_banners WHERE id = ?').get(String(id ?? '')) ?? null;
}

// Enlace del botón: dentro de la app (empieza con "/", no "//") o a un sitio seguro (https://).
export function ctaUrl(v) {
  const s = str(v, 'El enlace del botón', { max: 500, optional: true });
  if (s === null) return null;
  if (/\s/.test(s) || !(/^\/(?![/\\])/.test(s) || /^https:\/\/[^/\s]+/i.test(s))) {
    throw new HttpError(400, 'El enlace del botón debe empezar con "/" (página de Prevenzo) o con "https://".');
  }
  return s;
}

export function imageData(v) {
  if (v === null) return null;
  if (typeof v !== 'string') throw new HttpError(400, 'La imagen no es válida.');
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(v);
  if (!m) throw new HttpError(400, 'La imagen debe ser PNG, JPG o WebP.');
  if (Buffer.byteLength(m[2], 'base64') > MAX_IMAGE_BYTES) throw new HttpError(400, 'La imagen pesa más de 600 KB. Usa una más liviana.');
  return v;
}

// Limpia los datos del formulario. Los campos que no vienen conservan el valor actual (cur).
export function cleanBanner(b, cur = {}) {
  const pick = (k) => (b[k] !== undefined ? b[k] : cur[k]);
  const out = {
    title: str(pick('title'), 'El título', { max: 90 }),
    text: str(pick('text'), 'El texto', { max: 300, optional: true }) ?? '',
    cta_label: str(pick('cta_label'), 'El texto del botón', { max: 40, optional: true }),
    cta_url: ctaUrl(pick('cta_url')),
    style: oneOf(pick('style') ?? 'verde', STYLES, 'El estilo'),
    active: b.active !== undefined ? (bool(b.active, 'Activo') ? 1 : 0) : (cur.active ?? 1),
    starts_on: isoDate(pick('starts_on'), 'La fecha de inicio', { optional: true }),
    ends_on: isoDate(pick('ends_on'), 'La fecha de término', { optional: true }),
    sort: int(pick('sort'), 'El orden', { min: 0, max: 9999, optional: true }),
  };
  if (out.cta_label && !out.cta_url) throw new HttpError(400, 'Falta el enlace del botón.');
  if (out.cta_url && !out.cta_label) throw new HttpError(400, 'Falta el texto del botón.');
  if (out.starts_on && out.ends_on && out.ends_on < out.starts_on) throw new HttpError(400, 'La fecha de término es anterior a la de inicio.');
  const image = b.image === undefined ? undefined : imageData(b.image);
  return { out, image };
}
