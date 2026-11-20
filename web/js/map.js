// Mapa liviano sin dependencias: teselas de OpenStreetMap, arrastre, zoom (rueda, botones, doble toque, pellizco),
// marcadores HTML y una capa de calor en canvas. Si no hay señal, el mapa sigue funcionando sobre una grilla.

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 19;
// Las teselas pasan por Prevenzo (caché propia y sin depender de la política de seguridad del hosting).
const TILE_URL = (z, x, y) => `/api/tiles/${z}/${x}/${y}`;

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

export function project(lat, lon, zoom) {
  const scale = TILE * 2 ** zoom;
  const s = Math.sin((clamp(lat, -85.05112878, 85.05112878) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}

export function unproject(x, y, zoom) {
  const scale = TILE * 2 ** zoom;
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lon };
}

const metersPerPixel = (lat, zoom) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;

// Paleta del calor: verde → amarillo → naranjo → rojo.
let palette = null;
function getPalette() {
  if (palette) return palette;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 1;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0.15, '#2f9e5b');
  g.addColorStop(0.45, '#e8c42a');
  g.addColorStop(0.7, '#ef7d22');
  g.addColorStop(1, '#c81e1e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 1);
  palette = ctx.getImageData(0, 0, 256, 1).data;
  return palette;
}

export class TileMap {
  constructor(el, { center, zoom = 16, onMove = null, onClick = null } = {}) {
    this.el = el;
    this.center = center ?? { lat: -33.45, lon: -70.66 };
    this.zoom = zoom;
    this.onMove = onMove;
    this.onClick = onClick;
    this.markers = [];
    this.heat = [];
    this.heatRadiusM = 45;
    this.tiles = new Map();

    el.classList.add('tmap');
    el.innerHTML = `<div class="tmap-tiles"></div><canvas class="tmap-heat"></canvas><div class="tmap-markers"></div>
      <div class="tmap-zoom"><button type="button" data-z="1" aria-label="Acercar">+</button><button type="button" data-z="-1" aria-label="Alejar">−</button></div>
      <div class="tmap-attr">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · CARTO</div>`;
    this.tilePane = el.querySelector('.tmap-tiles');
    this.canvas = el.querySelector('.tmap-heat');
    this.markerPane = el.querySelector('.tmap-markers');
    el.querySelector('.tmap-zoom').addEventListener('click', (e) => {
      const b = e.target.closest('[data-z]');
      if (b) this.setZoom(this.zoom + Number(b.dataset.z));
    });
    this.bindGestures();
    this.resizeObserver = new ResizeObserver(() => this.render());
    this.resizeObserver.observe(el);
  }

  destroy() { this.resizeObserver.disconnect(); }

  size() { return { w: this.el.clientWidth, h: this.el.clientHeight }; }

  // Coordenadas de pantalla (px dentro del contenedor) de un punto geográfico.
  toScreen(lat, lon) {
    const c = project(this.center.lat, this.center.lon, this.zoom);
    const p = project(lat, lon, this.zoom);
    const { w, h } = this.size();
    return { x: p.x - c.x + w / 2, y: p.y - c.y + h / 2 };
  }

  fromScreen(x, y) {
    const c = project(this.center.lat, this.center.lon, this.zoom);
    const { w, h } = this.size();
    return unproject(c.x + x - w / 2, c.y + y - h / 2, this.zoom);
  }

  setView(center, zoom = this.zoom) {
    this.center = center;
    this.zoom = clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM);
    this.render();
  }

  setZoom(zoom, anchor = null) {
    const z = clamp(Math.round(zoom), MIN_ZOOM, MAX_ZOOM);
    if (z === this.zoom) return;
    if (anchor) {
      // Mantiene fijo el punto bajo el cursor.
      const geo = this.fromScreen(anchor.x, anchor.y);
      const { w, h } = this.size();
      const p = project(geo.lat, geo.lon, z);
      this.center = unproject(p.x - (anchor.x - w / 2), p.y - (anchor.y - h / 2), z);
    }
    this.zoom = z;
    this.render();
  }

  // Encuadra todos los puntos con un margen.
  fitPoints(points, { maxZoom = 18, padding = 48 } = {}) {
    if (!points.length) return;
    const { w, h } = this.size();
    if (points.length === 1) { this.setView(points[0], Math.min(maxZoom, 17)); return; }
    for (let z = maxZoom; z >= MIN_ZOOM; z--) {
      const ps = points.map((p) => project(p.lat, p.lon, z));
      const xs = ps.map((p) => p.x);
      const ys = ps.map((p) => p.y);
      if (Math.max(...xs) - Math.min(...xs) <= w - padding * 2 && Math.max(...ys) - Math.min(...ys) <= h - padding * 2) {
        const mid = unproject((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, z);
        this.setView(mid, z);
        return;
      }
    }
    this.setView(points[0], MIN_ZOOM);
  }

  setMarkers(list) {
    this.markerPane.replaceChildren(...list.map((m) => m.el));
    this.markers = list;
    this.render();
  }

  setHeat(points, radiusMeters = this.heatRadiusM) {
    this.heat = points;
    this.heatRadiusM = radiusMeters;
    this.render();
  }

  render() {
    const { w, h } = this.size();
    if (!w || !h) return;
    this.renderTiles(w, h);
    for (const m of this.markers) {
      const p = this.toScreen(m.lat, m.lon);
      m.el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
      m.el.hidden = p.x < -60 || p.y < -60 || p.x > w + 60 || p.y > h + 60;
    }
    this.renderHeat(w, h);
    this.onMove?.(this);
  }

  renderTiles(w, h) {
    const c = project(this.center.lat, this.center.lon, this.zoom);
    const left = c.x - w / 2;
    const top = c.y - h / 2;
    const n = 2 ** this.zoom;
    const keep = new Set();
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue;
        const wx = ((tx % n) + n) % n;
        const key = `${this.zoom}/${tx}/${ty}`;
        keep.add(key);
        let img = this.tiles.get(key);
        if (!img) {
          img = document.createElement('img');
          img.alt = '';
          img.draggable = false;
          img.decoding = 'async';
          img.onerror = () => { img.style.visibility = 'hidden'; };
          img.src = TILE_URL(this.zoom, wx, ty);
          this.tiles.set(key, img);
          this.tilePane.appendChild(img);
        }
        img.style.transform = `translate(${Math.round(tx * TILE - left)}px, ${Math.round(ty * TILE - top)}px)`;
      }
    }
    for (const [key, img] of this.tiles) if (!keep.has(key)) { img.remove(); this.tiles.delete(key); }
  }

  renderHeat(w, h) {
    const dpr = window.devicePixelRatio || 1;
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) { this.canvas.width = cw; this.canvas.height = ch; }
    const ctx = this.canvas.getContext('2d');
    ctx.clearRect(0, 0, cw, ch);
    if (!this.heat.length) return;
    const radius = clamp(this.heatRadiusM / metersPerPixel(this.center.lat, this.zoom), 14, 140) * dpr;
    const maxW = Math.max(...this.heat.map((p) => p.w ?? 1));
    for (const pt of this.heat) {
      const p = this.toScreen(pt.lat, pt.lon);
      const x = p.x * dpr;
      const y = p.y * dpr;
      if (x < -radius || y < -radius || x > cw + radius || y > ch + radius) continue;
      const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
      const a = clamp(((pt.w ?? 1) / maxW) * 0.55, 0.12, 0.55);
      g.addColorStop(0, `rgba(0,0,0,${a})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    // Colorea según la intensidad acumulada.
    const img = ctx.getImageData(0, 0, cw, ch);
    const d = img.data;
    const pal = getPalette();
    for (let i = 3; i < d.length; i += 4) {
      const a = d[i];
      if (!a) continue;
      const k = Math.min(255, Math.round(a * 1.6)) * 4;
      d[i - 3] = pal[k]; d[i - 2] = pal[k + 1]; d[i - 1] = pal[k + 2];
      d[i] = Math.min(200, 60 + a * 1.4);
    }
    ctx.putImageData(img, 0, 0);
  }

  bindGestures() {
    const el = this.el;
    const pointers = new Map();
    let last = null;
    let pinch = null;
    let downAt = null;
    const isUi = (t) => t.closest('.tmap-zoom, .tmap-attr, .tmap-pin, .tmap-zone, .tmap-ui');

    el.addEventListener('pointerdown', (e) => {
      if (isUi(e.target)) return;
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      last = { x: e.clientX, y: e.clientY };
      downAt = pointers.size === 1 ? { x: e.clientX, y: e.clientY } : null;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.zoom };
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2 && pinch) {
        const [a, b] = [...pointers.values()];
        const ratio = Math.hypot(a.x - b.x, a.y - b.y) / pinch.d;
        const target = pinch.zoom + Math.round(Math.log2(ratio));
        if (target !== this.zoom) this.setZoom(target);
        return;
      }
      if (pointers.size !== 1 || !last) return;
      const c = project(this.center.lat, this.center.lon, this.zoom);
      this.center = unproject(c.x - (e.clientX - last.x), c.y - (e.clientY - last.y), this.zoom);
      last = { x: e.clientX, y: e.clientY };
      el.classList.add('dragging');
      this.render();
    });
    const end = (e) => {
      if (!pointers.has(e.pointerId)) return;
      // Toque sin arrastre: se informa el punto geográfico.
      if (e.type === 'pointerup' && downAt && pointers.size === 1 && this.onClick && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6) {
        const r = el.getBoundingClientRect();
        this.onClick(this.fromScreen(e.clientX - r.left, e.clientY - r.top));
      }
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (pointers.size === 0) { last = null; el.classList.remove('dragging'); }
      else last = [...pointers.values()][0];
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);

    let wheelAt = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const now = Date.now();
      if (now - wheelAt < 180) return;
      wheelAt = now;
      const r = el.getBoundingClientRect();
      this.setZoom(this.zoom + (e.deltaY < 0 ? 1 : -1), { x: e.clientX - r.left, y: e.clientY - r.top });
    }, { passive: false });
    el.addEventListener('dblclick', (e) => {
      if (isUi(e.target)) return;
      const r = el.getBoundingClientRect();
      this.setZoom(this.zoom + 1, { x: e.clientX - r.left, y: e.clientY - r.top });
    });
  }
}
