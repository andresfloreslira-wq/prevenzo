import { $, html } from './util.js';

export function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.setAttribute('role', kind === 'err' ? 'alert' : 'status');
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 6000 : 3200);
}

export const showError = (err) => toast(err?.message || 'Ocurrió un error. Inténtalo de nuevo.', 'err');

export function openDrawer(tpl) {
  const layer = $('#layer');
  layer.innerHTML = `<div class="scrim" data-close></div><aside class="drawer" role="dialog" aria-modal="true" aria-label="Detalle">${tpl.s}</aside>`;
  layer.onclick = (e) => { if (e.target.closest('[data-close]')) closeDrawer(); };
  const drawer = $('.drawer', layer);
  drawer.querySelector('[data-close]')?.focus();
  return drawer;
}

export function closeDrawer() {
  const layer = $('#layer');
  layer.innerHTML = '';
  layer.onclick = null;
}

export const closeButton = html`<button class="btn small close" type="button" data-close>Cerrar</button>`;

// Deshabilita un botón mientras corre una acción asíncrona.
export async function busy(button, action) {
  button.disabled = true;
  try {
    return await action();
  } finally {
    button.disabled = false;
  }
}

// Ubicación del teléfono: { lat, lon, accuracy (m), gps_at } o null (sin permiso, sin señal o sin GPS). Nunca falla.
export function getPosition({ precise = false, timeout = 5000 } = {}) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({
          lat: Number(p.coords.latitude.toFixed(6)), lon: Number(p.coords.longitude.toFixed(6)),
          accuracy: Number.isFinite(p.coords.accuracy) ? Math.round(p.coords.accuracy) : null,
          gps_at: new Date(p.timestamp || Date.now()).toISOString(),
        }),
        () => resolve(null),
        { timeout, maximumAge: 60000, enableHighAccuracy: precise },
      );
    } catch { resolve(null); }
    return undefined;
  });
}

// GPS automático de los registros de terreno: se pide al abrir el formulario y nunca bloquea ni impide guardar.
// root: elemento donde viven las líneas de estado ([data-gps]); gps.line() las dibuja, gps.fields() va en el cuerpo del envío.
export function startGps(root) {
  const gps = {
    pos: null,
    done: false,
    off: false, // el formulario puede apagarlo (p. ej. visita registrada con otra fecha)
    fields: () => (gps.pos && !gps.off ? { ...gps.pos } : {}),
    text: () => {
      if (gps.off) return '📍 Sin GPS: la ubicación solo se registra para lo hecho hoy.';
      if (gps.pos) return `📍 Ubicación registrada${gps.pos.accuracy ? ` (±${gps.pos.accuracy} m)` : ''}`;
      return gps.done ? '📍 Sin GPS: el registro se guarda igual, sin ubicación.' : '📍 Buscando ubicación… (no es necesario esperar)';
    },
    line: () => html`<p class="hint gps-line" data-gps role="status">${gps.text()}</p>`,
    paint: () => root?.querySelectorAll('[data-gps]').forEach((el) => { el.textContent = gps.text(); }),
  };
  gps.ready = getPosition({ precise: true, timeout: 12000 })
    .then((p) => p ?? getPosition({ timeout: 6000 }))
    .then((p) => { gps.pos = p; gps.done = true; gps.paint(); return p; });
  return gps;
}

// Dirección «Calle número, comuna» de un punto GPS (OpenStreetMap). null si no hay respuesta. Nunca falla.
export async function reverseAddress(pos) {
  if (!pos || !Number.isFinite(pos.lat) || !Number.isFinite(pos.lon)) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&lat=${pos.lat}&lon=${pos.lon}`;
    const res = await fetch(url, { headers: { 'Accept-Language': 'es' }, referrerPolicy: 'strict-origin-when-cross-origin' });
    if (!res.ok) return null;
    const a = (await res.json())?.address ?? {};
    const street = a.road || a.pedestrian || a.footway || a.path || a.neighbourhood || '';
    const num = a.house_number ? ` ${a.house_number}` : '';
    const comuna = a.city || a.town || a.village || a.municipality || a.suburb || '';
    const text = [street ? `${street}${num}` : '', comuna].filter(Boolean).join(', ');
    return text || null;
  } catch { return null; }
}

// Enlace a la ubicación de un registro (detalle en la app).
export const gpsLink = (r) => (r && Number.isFinite(r.lat) && Number.isFinite(r.lon)
  ? html`<a class="gps-link" href="https://www.google.com/maps?q=${r.lat},${r.lon}" target="_blank" rel="noopener">📍 Ver en mapa</a>${Number.isFinite(r.gps_accuracy) ? html` <span class="hint">±${Math.round(r.gps_accuracy)} m</span>` : ''}`
  : html`<span class="hint">📍 Sin ubicación GPS</span>`);
