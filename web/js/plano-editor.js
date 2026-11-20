// Editor del plano (SVG): zoom y desplazamiento, cuadrícula con ajuste, dibujo de áreas, muros, puertas,
// vías de evacuación y textos, señales, mover/redimensionar/girar, deshacer/rehacer, teclado y táctil.
import {
  SIGN_IDS, areaAt, areaPolygon, distToPolyline, isArea, pointInPoly, rectCorners, renderMapInner, signBody, syncRiskMarkers,
} from './plano-signs.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
export const uid = () => `${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
const R = (n) => Math.round(n * 10) / 10;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const normDeg = (a) => { let x = ((a % 360) + 360) % 360; if (x > 180) x -= 360; return R(x); };
const MIN = 10;
// Elementos chicos o delgados: se toman y arrastran de inmediato. Las áreas grandes se seleccionan primero
// (así arrastrar sobre un área sin seleccionar mueve la vista, cómodo en el celular).
const GRAB_NOW = new Set(['sign', 'risk', 'text', 'door', 'wall', 'route']);
const POLY_TOOLS = { zone: 3, wall: 2, route: 2 };
export const TOOL_HINT = {
  area: 'Arrastra para dibujar un área rectangular.',
  zone: 'Toca cada esquina del área. Termina tocando el primer punto, con doble clic o Enter.',
  wall: 'Toca cada punto del muro. Termina con doble clic o Enter.',
  route: 'Traza la vía desde el área hacia la salida o el punto de encuentro. Termina con doble clic o Enter.',
  door: 'Toca sobre un muro para poner la puerta (se alinea sola).',
  text: 'Toca donde quieres escribir.',
  sign: 'Toca el plano donde va la señal (Mayús para poner varias).',
};

export function createEditor(host, opts = {}) {
  let doc = clone(opts.doc);
  let rowsById = {};
  const readOnly = Boolean(opts.readOnly);
  let bgHref = opts.bgHref ?? null;
  const view = { x: 0, y: 0, k: 1 };
  let sel = null;
  let selV = null;
  let tool = 'select';
  let placing = null;
  let draft = null;
  let hover = null;
  let ghosts = [];
  let snapOn = true;
  let hist = [];
  let fut = [];
  let drag = null;
  const pointers = new Map();
  let pinch = null;
  let raf = 0;
  let need = 0;
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

  host.classList.add('pe-host');
  host.innerHTML = `<svg class="pe-svg" tabindex="0" role="application" aria-label="Plano del lugar de trabajo" xmlns="http://www.w3.org/2000/svg" font-family="Segoe UI, Arial, sans-serif">
    <defs><pattern id="pe-g1" patternUnits="userSpaceOnUse"><path class="pe-g1p" fill="none" stroke="#dfe5e2"/></pattern>
    <pattern id="pe-g5" patternUnits="userSpaceOnUse"><path class="pe-g5p" fill="none" stroke="#c9d2ce"/></pattern>
    <filter id="pe-shadow" x="-5%" y="-5%" width="110%" height="110%"><feDropShadow dx="0" dy="2" stdDeviation="6" flood-opacity=".18"/></filter></defs>
    <rect class="pe-page" fill="#ffffff" filter="url(#pe-shadow)"/><rect class="pe-grid1" fill="url(#pe-g1)"/><rect class="pe-grid5" fill="url(#pe-g5)"/>
    <g class="pe-content"></g><g class="pe-over"></g></svg>
    <div class="pe-zoom" role="group" aria-label="Zoom"><button type="button" data-z="in" title="Acercar (+)" aria-label="Acercar">+</button><button type="button" data-z="out" title="Alejar (−)" aria-label="Alejar">−</button><button type="button" data-z="fit" title="Ver todo (0)" aria-label="Ver todo el plano">⤢</button></div>
    <div class="pe-hint" hidden><span></span><button type="button" class="btn small primary" data-hint="done">Terminar</button><button type="button" class="btn small" data-hint="cancel">Cancelar</button></div>`;
  const svg = host.querySelector('svg');
  const content = svg.querySelector('.pe-content');
  const over = svg.querySelector('.pe-over');
  const hintEl = host.querySelector('.pe-hint');

  const byId = (id) => doc.items.find((it) => it.id === id) ?? null;
  const g = () => doc.grid || 20;
  const snap = (v, step = g()) => (snapOn ? Math.round(v / step) * step : R(v));
  const snapP = (p, step = g()) => [snap(p[0], step), snap(p[1], step)];
  const hs = () => (coarse ? 11 : 6.5) / view.k;

  function toDoc(clientX, clientY) {
    const r = svg.getBoundingClientRect();
    return [view.x + (clientX - r.left) / view.k, view.y + (clientY - r.top) / view.k];
  }

  // ───────────── Dibujo ─────────────
  function applyView() {
    const w = svg.clientWidth || 800;
    const h = svg.clientHeight || 500;
    svg.setAttribute('viewBox', `${R(view.x)} ${R(view.y)} ${R(w / view.k)} ${R(h / view.k)}`);
    const gs = g();
    const p1 = svg.querySelector('#pe-g1');
    const p5 = svg.querySelector('#pe-g5');
    p1.setAttribute('width', gs); p1.setAttribute('height', gs);
    p5.setAttribute('width', gs * 5); p5.setAttribute('height', gs * 5);
    svg.querySelector('.pe-g1p').setAttribute('d', `M${gs} 0H0V${gs}`);
    svg.querySelector('.pe-g1p').setAttribute('stroke-width', 1 / view.k);
    svg.querySelector('.pe-g5p').setAttribute('d', `M${gs * 5} 0H0V${gs * 5}`);
    svg.querySelector('.pe-g5p').setAttribute('stroke-width', 1.2 / view.k);
    const showMinor = gs * view.k >= 7;
    for (const cls of ['.pe-page', '.pe-grid1', '.pe-grid5']) {
      const el = svg.querySelector(cls);
      el.setAttribute('width', doc.w); el.setAttribute('height', doc.h);
    }
    svg.querySelector('.pe-grid1').style.display = showMinor && !readOnly ? '' : 'none';
    svg.querySelector('.pe-grid5').style.display = readOnly ? 'none' : '';
    opts.onView?.(view.k);
  }
  function renderContent() {
    const { defs, body } = renderMapInner(doc, { rows: rowsById, bgHref, ids: true, ghosts, titles: true });
    content.innerHTML = defs + body;
  }
  const h = (name, x, y, shape = 'rect', cls = '') => {
    const s = hs();
    return shape === 'circle'
      ? `<circle data-h="${name}" class="pe-h ${cls}" cx="${R(x)}" cy="${R(y)}" r="${R(s * 0.95)}" stroke-width="${R(1.6 / view.k)}"/>`
      : `<rect data-h="${name}" class="pe-h ${cls}" x="${R(x - s)}" y="${R(y - s)}" width="${R(s * 2)}" height="${R(s * 2)}" rx="${R(s * 0.3)}" stroke-width="${R(1.6 / view.k)}"/>`;
  };
  function renderOverlay() {
    let o = '';
    const sw = R(1.5 / view.k);
    const it = sel ? byId(sel) : null;
    if (it) {
      const dash = `stroke-dasharray="${R(5 / view.k)} ${R(4 / view.k)}"`;
      if (it.t === 'area') {
        const c = rectCorners(it);
        o += `<polygon class="pe-sel" points="${c.map((p) => p.map(R).join(',')).join(' ')}" stroke-width="${sw}" ${dash}/>`;
        if (!readOnly) {
          const cx = it.x + it.w / 2;
          const cy = it.y + it.h / 2;
          const a = rad(it.rot || 0);
          const L = (lx, ly) => [cx + lx * Math.cos(a) - ly * Math.sin(a), cy + lx * Math.sin(a) + ly * Math.cos(a)];
          const top = L(0, -it.h / 2);
          const rh = L(0, -it.h / 2 - 26 / view.k);
          o += `<path class="pe-sel" d="M${R(top[0])} ${R(top[1])}L${R(rh[0])} ${R(rh[1])}" stroke-width="${sw}"/>${h('rot', rh[0], rh[1], 'circle', 'rot')}`;
          for (const sx of [-1, 0, 1]) for (const sy of [-1, 0, 1]) if (sx || sy) { const p = L((sx * it.w) / 2, (sy * it.h) / 2); o += h(`r:${sx}:${sy}`, p[0], p[1]); }
        }
      } else if (it.t === 'zone' || it.t === 'wall' || it.t === 'route') {
        const closed = it.t === 'zone';
        o += `<${closed ? 'polygon' : 'polyline'} class="pe-sel" points="${it.pts.map((p) => p.map(R).join(',')).join(' ')}" stroke-width="${sw}" ${dash}/>`;
        if (!readOnly) {
          const n = it.pts.length;
          for (let i = 0; i < (closed ? n : n - 1); i++) {
            const a = it.pts[i];
            const b = it.pts[(i + 1) % n];
            o += h(`m:${i}`, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 'circle', 'mid');
          }
          it.pts.forEach((p, i) => { o += h(`v:${i}`, p[0], p[1], 'rect', selV === i ? 'on' : ''); });
        }
      } else if (it.t === 'sign') {
        const s = it.s / 2 + 3 / view.k;
        o += `<rect class="pe-sel" x="${R(it.x - s)}" y="${R(it.y - s)}" width="${R(s * 2)}" height="${R(s * 2)}" stroke-width="${sw}" ${dash}/>`;
        if (!readOnly) for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) o += h(`s:${sx}:${sy}`, it.x + sx * s, it.y + sy * s);
      } else if (it.t === 'door') {
        const a = rad(it.rot || 0);
        const e = [it.x + Math.cos(a) * it.w, it.y + Math.sin(a) * it.w];
        o += `<path class="pe-sel" d="M${R(it.x)} ${R(it.y)}L${R(e[0])} ${R(e[1])}" stroke-width="${R(3 / view.k)}"/>`;
        if (!readOnly) o += h('dw', e[0], e[1], 'circle', 'rot');
      } else if (it.t === 'text') {
        const w = String(it.text).length * it.fs * 0.56;
        o += `<rect class="pe-sel" x="${R(it.x - w / 2 - 4)}" y="${R(it.y - it.fs * 0.9)}" width="${R(w + 8)}" height="${R(it.fs * 1.25)}" stroke-width="${sw}" ${dash} transform="rotate(${it.rot || 0} ${it.x} ${it.y})"/>`;
        if (!readOnly) { const a = rad(it.rot || 0); const d = it.fs + 20 / view.k; o += h('rot', it.x + Math.sin(a) * d, it.y - Math.cos(a) * d, 'circle', 'rot'); }
      } else if (it.t === 'risk') {
        o += `<circle class="pe-sel" cx="${it.x}" cy="${it.y}" r="${R(15)}" stroke-width="${sw}" ${dash}/>`;
      }
    }
    // Dibujo en curso
    if (draft?.kind === 'rect') {
      const x = Math.min(draft.a[0], draft.b[0]);
      const y = Math.min(draft.a[1], draft.b[1]);
      o += `<rect class="pe-draft" x="${x}" y="${y}" width="${Math.abs(draft.b[0] - draft.a[0])}" height="${Math.abs(draft.b[1] - draft.a[1])}" stroke-width="${sw * 1.4}"/>`;
      o += `<text class="pe-dim" x="${x + 4 / view.k}" y="${y - 6 / view.k}" font-size="${R(12 / view.k)}">${Math.abs(draft.b[0] - draft.a[0])} × ${Math.abs(draft.b[1] - draft.a[1])}</text>`;
    } else if (draft?.kind === 'poly') {
      const pts = [...draft.pts, ...(hover ? [hover] : [])];
      const cls = draft.tool === 'route' ? 'pe-draft route' : draft.tool === 'wall' ? 'pe-draft wall' : 'pe-draft';
      o += `<polyline class="${cls}" points="${pts.map((p) => p.map(R).join(',')).join(' ')}" stroke-width="${draft.tool === 'wall' ? 8 : draft.tool === 'route' ? 4.5 : sw * 1.4}"/>`;
      draft.pts.forEach((p, i) => { o += `<circle class="pe-dot${i === 0 && draft.tool === 'zone' && draft.pts.length >= 3 ? ' first' : ''}" cx="${p[0]}" cy="${p[1]}" r="${R((i === 0 ? 6 : 4) / view.k)}"/>`; });
    }
    if (tool === 'sign' && placing && hover) {
      const s = 34;
      o += `<g transform="translate(${hover[0]} ${hover[1]})" opacity=".75" pointer-events="none"><svg x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" viewBox="0 0 100 100">${placingBody}</svg></g>`;
    }
    if (hover && tool !== 'select' && tool !== 'sign' && !readOnly) {
      const c = 5 / view.k;
      o += `<path class="pe-cross" d="M${hover[0] - c} ${hover[1]}h${c * 2}M${hover[0]} ${hover[1] - c}v${c * 2}" stroke-width="${sw}"/>`;
    }
    over.innerHTML = o;
  }
  let placingBody = '';
  function schedule(what = 3) {
    need |= what;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const n = need;
      need = 0;
      if (n & 4) applyView();
      if (n & 1) renderContent();
      if (n & 2) renderOverlay();
    });
  }
  const renderAll = () => schedule(7);

  // ───────────── Historia ─────────────
  function keepMarkers() {
    if (!Object.keys(rowsById).length) return;
    // Un marcador que quedó fuera de su área (por mover o achicar el área) se vuelve a ubicar.
    doc.items = doc.items.filter((it) => {
      if (it.t !== 'risk') return true;
      const a = byId(it.area);
      return a && pointInPoly([it.x, it.y], areaPolygon(a));
    });
    syncRiskMarkers(doc, rowsById, uid);
  }
  function commit({ markers = true } = {}) {
    if (markers) keepMarkers();
    const s = JSON.stringify(doc);
    if (hist[hist.length - 1] === s) return;
    hist.push(s);
    if (hist.length > 150) hist.shift();
    fut = [];
    renderAll();
    opts.onChange?.(doc, true);
  }
  function restore(s) {
    doc = JSON.parse(s);
    if (sel && !byId(sel)) setSel(null);
    renderAll();
    opts.onChange?.(doc, true);
    opts.onSelect?.(sel ? byId(sel) : null);
  }
  const undo = () => { if (hist.length < 2) return; fut.push(hist.pop()); restore(hist[hist.length - 1]); };
  const redo = () => { if (!fut.length) return; const s = fut.pop(); hist.push(s); restore(s); };

  function setSel(id, v = null) {
    sel = id;
    selV = v;
    schedule(2);
    opts.onSelect?.(id ? byId(id) : null);
  }
  function setTool(t, signId = null) {
    if (readOnly && t !== 'select') return;
    tool = t;
    placing = t === 'sign' ? signId : null;
    placingBody = placing ? signBody(placing) : '';
    draft = null;
    svg.classList.toggle('pe-drawing', t !== 'select');
    const msg = TOOL_HINT[t];
    hintEl.hidden = !msg;
    if (msg) hintEl.querySelector('span').textContent = msg;
    hintEl.querySelectorAll('[data-hint="done"]').forEach((b) => { b.style.display = POLY_TOOLS[t] ? '' : 'none'; });
    if (t !== 'select') setSel(null);
    schedule(2);
    opts.onTool?.(t, placing);
  }

  // ───────────── Crear y modificar ─────────────
  function add(item, { select = true } = {}) {
    doc.items.push(item);
    commit();
    if (select) setSel(item.id);
    return item;
  }
  function remove(id) {
    const it = byId(id);
    if (!it) return;
    doc.items = doc.items.filter((x) => x.id !== id);
    if (isArea(it)) doc.items = doc.items.filter((x) => !(x.t === 'risk' && x.area === id));
    if (sel === id) setSel(null);
    commit();
  }
  function duplicate(id) {
    const it = byId(id);
    if (!it || it.t === 'risk') return null;
    const c = clone(it);
    c.id = uid();
    const d = g() * 2;
    if (c.pts) c.pts = c.pts.map(([x, y]) => [x + d, y + d]);
    else { c.x += d; c.y += d; }
    if (isArea(c)) { c.iper = []; c.name = c.name ? `${c.name} (copia)` : ''; }
    if (c.res) delete c.res;
    return add(c);
  }
  function update(id, patch, { commit: doCommit = true } = {}) {
    const it = byId(id);
    if (!it) return;
    Object.assign(it, patch);
    if (doCommit) commit(); else { schedule(3); opts.onChange?.(doc, false); }
  }
  function placeSign(signId, p, extra = {}) {
    if (!SIGN_IDS.has(signId)) return null;
    const s = extra.s ?? 34;
    return add({ id: uid(), t: 'sign', sign: signId, x: R(snap(p[0], g() / 2)), y: R(snap(p[1], g() / 2)), s, rot: 0, ...extra });
  }
  function finishDraft() {
    if (draft?.kind !== 'poly') return;
    const pts = draft.pts.filter((p, i, a) => i === 0 || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
    const t = draft.tool;
    if (t === 'zone' && pts.length > 3 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    draft = null;
    if (pts.length < POLY_TOOLS[t]) { setTool('select'); return; }
    const item = t === 'zone' ? { id: uid(), t: 'zone', name: '', kind: 'otro', pts, iper: [] } : t === 'wall' ? { id: uid(), t: 'wall', pts, th: 8 } : { id: uid(), t: 'route', pts };
    setTool('select');
    add(item);
    if (t === 'zone') opts.onEditName?.(item);
  }
  function placeDoor(p) {
    let best = null;
    for (const w of doc.items.filter((x) => x.t === 'wall')) {
      for (let i = 1; i < w.pts.length; i++) {
        const a = w.pts[i - 1];
        const b = w.pts[i];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
        const q = [a[0] + t * dx, a[1] + t * dy];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d < 40 && (!best || d < best.d)) best = { d, q, ang: deg(Math.atan2(dy, dx)), len: Math.sqrt(l2), t };
      }
    }
    const w = 40;
    if (best) {
      const a = rad(best.ang);
      const start = [best.q[0] - (Math.cos(a) * w) / 2, best.q[1] - (Math.sin(a) * w) / 2];
      add({ id: uid(), t: 'door', x: R(snap(start[0], g() / 2)), y: R(snap(start[1], g() / 2)), w, rot: normDeg(best.ang) });
    } else {
      const s = snapP(p, g() / 2);
      add({ id: uid(), t: 'door', x: s[0], y: s[1], w, rot: 0 });
    }
    setTool('select');
  }

  // ───────────── Arrastres ─────────────
  function childrenOf(area) {
    const poly = areaPolygon(area);
    return doc.items.filter((x) => (x.t === 'risk' && x.area === area.id) || ((x.t === 'sign' || x.t === 'text') && pointInPoly([x.x, x.y], poly) && areaAt(doc, [x.x, x.y])?.id === area.id));
  }
  function startMove(it, p) {
    drag = { mode: 'move', id: it.id, p0: p, orig: clone(it), kids: isArea(it) ? childrenOf(it).map((k) => ({ id: k.id, x: k.x, y: k.y })) : [], moved: false };
  }
  function doMove(p, e) {
    const it = byId(drag.id);
    if (!it) return;
    const o = drag.orig;
    let dx = p[0] - drag.p0[0];
    let dy = p[1] - drag.p0[1];
    if (Math.abs(dx) + Math.abs(dy) > 0.5) drag.moved = true;
    const sOn = snapOn && !e.altKey;
    const sn = (v, step = g()) => (sOn ? Math.round(v / step) * step : R(v));
    if (o.pts) {
      dx = sn(dx); dy = sn(dy);
      it.pts = o.pts.map(([x, y]) => [R(x + dx), R(y + dy)]);
    } else if (it.t === 'area') {
      it.x = sn(o.x + dx); it.y = sn(o.y + dy);
      dx = it.x - o.x; dy = it.y - o.y;
    } else {
      const step = it.t === 'door' ? g() / 2 : g() / 2;
      it.x = sn(o.x + dx, step); it.y = sn(o.y + dy, step);
    }
    if (it.t === 'zone') { dx = it.pts[0][0] - o.pts[0][0]; dy = it.pts[0][1] - o.pts[0][1]; }
    for (const k of drag.kids) { const c = byId(k.id); if (c) { c.x = R(k.x + dx); c.y = R(k.y + dy); } }
    schedule(3);
  }
  function doHandle(p, e) {
    const it = byId(drag.id);
    if (!it) return;
    const o = drag.orig;
    const hname = drag.h;
    drag.moved = true;
    const sOn = snapOn && !e.altKey;
    if (hname === 'rot') {
      const c = it.t === 'area' ? [o.x + o.w / 2, o.y + o.h / 2] : [o.x, o.y];
      let a = deg(Math.atan2(p[1] - c[1], p[0] - c[0])) + 90;
      if (!e.altKey) a = Math.round(a / 15) * 15;
      it.rot = normDeg(a);
    } else if (hname.startsWith('r:')) {
      const [, sxs, sys] = hname.split(':');
      const sx = Number(sxs);
      const sy = Number(sys);
      const a = rad(o.rot || 0);
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const c0 = [o.x + o.w / 2, o.y + o.h / 2];
      let q = p;
      if (sOn && !o.rot) q = snapP(p);
      const lx = (q[0] - c0[0]) * cos + (q[1] - c0[1]) * sin;
      const ly = -(q[0] - c0[0]) * sin + (q[1] - c0[1]) * cos;
      let L = -o.w / 2; let Rr = o.w / 2; let T = -o.h / 2; let B = o.h / 2;
      if (sx === 1) Rr = Math.max(lx, L + MIN);
      if (sx === -1) L = Math.min(lx, Rr - MIN);
      if (sy === 1) B = Math.max(ly, T + MIN);
      if (sy === -1) T = Math.min(ly, B - MIN);
      const w = Rr - L;
      const hh = B - T;
      const lc = [(L + Rr) / 2, (T + B) / 2];
      const nc = [c0[0] + lc[0] * cos - lc[1] * sin, c0[1] + lc[0] * sin + lc[1] * cos];
      Object.assign(it, { x: R(nc[0] - w / 2), y: R(nc[1] - hh / 2), w: R(w), h: R(hh) });
    } else if (hname.startsWith('s:')) {
      const s = Math.max(Math.abs(p[0] - o.x), Math.abs(p[1] - o.y)) * 2;
      it.s = Math.max(12, Math.min(240, Math.round(s / 2) * 2));
    } else if (hname === 'dw') {
      let a = deg(Math.atan2(p[1] - o.y, p[0] - o.x));
      if (!e.altKey) a = Math.round(a / 15) * 15;
      const len = Math.hypot(p[0] - o.x, p[1] - o.y);
      it.rot = normDeg(a);
      it.w = Math.max(16, Math.min(400, sOn ? Math.round(len / (g() / 2)) * (g() / 2) : R(len)));
    } else if (hname.startsWith('v:')) {
      const i = Number(hname.slice(2));
      it.pts[i] = sOn ? snapP(p) : [R(p[0]), R(p[1])];
    }
    schedule(3);
  }

  // ───────────── Eventos del puntero ─────────────
  function onDown(e) {
    if (e.button === 2) return;
    svg.focus({ preventScroll: true });
    svg.setPointerCapture?.(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      // Dos dedos: zoom y desplazamiento (se cancela lo que se estaba arrastrando).
      if (drag?.mode === 'move' || drag?.mode === 'handle') { restore(hist[hist.length - 1]); }
      drag = null;
      const [a, b] = [...pointers.values()];
      pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: view.k, mid: toDoc((a.x + b.x) / 2, (a.y + b.y) / 2) };
      return;
    }
    if (pointers.size > 2) return;
    const p = toDoc(e.clientX, e.clientY);
    if (e.button === 1 || (e.button === 0 && spaceDown)) { drag = { mode: 'pan', c0: [e.clientX, e.clientY], v0: { ...view } }; svg.classList.add('pe-panning'); return; }
    if (!readOnly && tool !== 'select') {
      if (tool === 'area') { const a = snapP(p); draft = { kind: 'rect', a, b: a }; drag = { mode: 'rect' }; return; }
      if (POLY_TOOLS[tool]) {
        const q = snapOn && !e.altKey ? snapP(p) : [R(p[0]), R(p[1])];
        if (!draft) draft = { kind: 'poly', tool, pts: [] };
        if (tool === 'zone' && draft.pts.length >= 3 && Math.hypot(q[0] - draft.pts[0][0], q[1] - draft.pts[0][1]) < 14 / view.k) { finishDraft(); return; }
        draft.pts.push(q);
        schedule(2);
        return;
      }
      if (tool === 'door') { placeDoor(p); return; }
      if (tool === 'text') {
        const q = snapP(p, g() / 2);
        setTool('select');
        Promise.resolve(opts.onText?.(q)).then((txt) => { if (txt && txt.trim()) add({ id: uid(), t: 'text', x: q[0], y: q[1], text: txt.trim().slice(0, 120), fs: 16, rot: 0 }); });
        return;
      }
      if (tool === 'sign' && placing) {
        const id = placing;
        placeSign(id, p);
        if (!e.shiftKey) setTool('select');
        return;
      }
    }
    const ghost = e.target.closest?.('[data-ghost]');
    if (ghost) { opts.onGhost?.(ghost.dataset.ghost); return; }
    const hd = e.target.closest?.('[data-h]');
    if (hd && sel && !readOnly) {
      const it = byId(sel);
      let name = hd.dataset.h;
      if (name.startsWith('m:')) {
        const i = Number(name.slice(2));
        it.pts.splice(i + 1, 0, snapOn ? snapP(p) : [R(p[0]), R(p[1])]);
        name = `v:${i + 1}`;
      }
      if (name.startsWith('v:')) selV = Number(name.slice(2));
      drag = { mode: 'handle', h: name, id: sel, orig: clone(it), moved: name !== hd.dataset.h };
      schedule(2);
      return;
    }
    const hit = e.target.closest?.('[data-id]');
    const it = hit ? byId(hit.dataset.id) : null;
    if (it && !readOnly && (GRAB_NOW.has(it.t) || it.id === sel)) {
      if (it.id !== sel) setSel(it.id);
      else if (selV !== null) { selV = null; schedule(2); }
      startMove(it, p);
      return;
    }
    drag = { mode: 'pending', id: it?.id ?? null, c0: [e.clientX, e.clientY], v0: { ...view } };
  }
  function onMove(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const k = clampK(pinch.k0 * (d / pinch.d0));
      const r = svg.getBoundingClientRect();
      const mx = (a.x + b.x) / 2 - r.left;
      const my = (a.y + b.y) / 2 - r.top;
      view.k = k;
      view.x = pinch.mid[0] - mx / k;
      view.y = pinch.mid[1] - my / k;
      schedule(6);
      return;
    }
    const p = toDoc(e.clientX, e.clientY);
    if (!drag) {
      if (tool !== 'select') {
        hover = tool === 'sign' ? p : (snapOn && !e.altKey ? snapP(p) : p);
        schedule(2);
      }
      return;
    }
    if (drag.mode === 'pending') {
      if (Math.hypot(e.clientX - drag.c0[0], e.clientY - drag.c0[1]) < 5) return;
      drag = { mode: 'pan', c0: drag.c0, v0: drag.v0 };
      svg.classList.add('pe-panning');
    }
    if (drag.mode === 'pan') {
      view.x = drag.v0.x - (e.clientX - drag.c0[0]) / view.k;
      view.y = drag.v0.y - (e.clientY - drag.c0[1]) / view.k;
      schedule(4);
    } else if (drag.mode === 'move') doMove(p, e);
    else if (drag.mode === 'handle') doHandle(p, e);
    else if (drag.mode === 'rect') { draft.b = snapOn && !e.altKey ? snapP(p) : [R(p[0]), R(p[1])]; schedule(2); }
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pinch) { if (pointers.size < 2) pinch = null; drag = null; return; }
    svg.classList.remove('pe-panning');
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.mode === 'pending') {
      setSel(d.id);
      if (d.id && readOnly) opts.onInfo?.(byId(d.id));
    } else if ((d.mode === 'move' || d.mode === 'handle') && d.moved) commit();
    else if (d.mode === 'rect') {
      const x = Math.min(draft.a[0], draft.b[0]);
      const y = Math.min(draft.a[1], draft.b[1]);
      let w = Math.abs(draft.b[0] - draft.a[0]);
      let hh = Math.abs(draft.b[1] - draft.a[1]);
      draft = null;
      if (w < MIN || hh < MIN) { w = g() * 8; hh = g() * 6; }
      const item = { id: uid(), t: 'area', name: '', kind: 'otro', x, y, w, h: hh, rot: 0, iper: [] };
      setTool('select');
      add(item);
      opts.onEditName?.(item);
    }
  }
  function onDbl(e) {
    if (readOnly) return;
    if (draft?.kind === 'poly') { finishDraft(); return; }
    const p = toDoc(e.clientX, e.clientY);
    const hd = e.target.closest?.('[data-h]');
    const it = sel ? byId(sel) : null;
    if (hd && it?.pts && hd.dataset.h.startsWith('v:')) {
      const i = Number(hd.dataset.h.slice(2));
      if (it.pts.length > (it.t === 'zone' ? 3 : 2)) { it.pts.splice(i, 1); selV = null; commit(); }
      return;
    }
    const hit = e.target.closest?.('[data-id]');
    const target = hit ? byId(hit.dataset.id) : null;
    if (target?.pts && target.id === sel && (target.t === 'wall' || target.t === 'route' || target.t === 'zone')) {
      const pts = target.t === 'zone' ? [...target.pts, target.pts[0]] : target.pts;
      let best = 0;
      let bd = Infinity;
      for (let i = 1; i < pts.length; i++) { const dd = distToPolyline(p, [pts[i - 1], pts[i]]); if (dd < bd) { bd = dd; best = i; } }
      target.pts.splice(best, 0, snapP(p));
      commit();
      return;
    }
    if (target && isArea(target)) opts.onEditName?.(target);
    if (target?.t === 'text') opts.onEditName?.(target);
  }
  const clampK = (k) => Math.max(0.08, Math.min(8, k));
  function zoomAt(f, cx, cy) {
    const r = svg.getBoundingClientRect();
    const px = cx ?? r.left + r.width / 2;
    const py = cy ?? r.top + r.height / 2;
    const before = toDoc(px, py);
    view.k = clampK(view.k * f);
    view.x = before[0] - (px - r.left) / view.k;
    view.y = before[1] - (py - r.top) / view.k;
    schedule(6);
  }
  function fit() {
    const w = svg.clientWidth || 800;
    const hh = svg.clientHeight || 500;
    const pad = Math.min(40, w * 0.04);
    view.k = clampK(Math.min((w - pad * 2) / doc.w, (hh - pad * 2) / doc.h));
    view.x = doc.w / 2 - w / 2 / view.k;
    view.y = doc.h / 2 - hh / 2 / view.k;
    schedule(6);
  }
  function onWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
    else { view.x += e.deltaY / view.k; schedule(4); }
  }
  let spaceDown = false;

  // ───────────── Teclado ─────────────
  function handleKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (k === ' ' && !mod) { spaceDown = e.type === 'keydown'; return true; }
    if (e.type !== 'keydown') return false;
    if (mod && (k === 'z' || k === 'Z')) { if (readOnly) return false; if (e.shiftKey) redo(); else undo(); return true; }
    if (mod && (k === 'y' || k === 'Y')) { if (!readOnly) redo(); return true; }
    if (mod && (k === 'd' || k === 'D')) { if (sel && !readOnly) { const c = duplicate(sel); if (c) setSel(c.id); } return true; }
    if (mod) return false;
    if (k === 'Escape') { if (draft || tool !== 'select') setTool('select'); else setSel(null); return true; }
    if (k === 'Enter' && draft?.kind === 'poly') { finishDraft(); return true; }
    if (k === '+' || k === '=') { zoomAt(1.25); return true; }
    if (k === '-' || k === '_') { zoomAt(0.8); return true; }
    if (k === '0') { fit(); return true; }
    if (readOnly) return false;
    if (k === 'Delete' || k === 'Backspace') {
      if (draft?.kind === 'poly') { draft.pts.pop(); if (!draft.pts.length) draft = null; schedule(2); return true; }
      const it = sel ? byId(sel) : null;
      if (it?.pts && selV !== null && it.pts.length > (it.t === 'zone' ? 3 : 2)) { it.pts.splice(selV, 1); selV = null; commit(); return true; }
      if (it && it.t !== 'risk') { remove(it.id); return true; }
      return false;
    }
    if (k.startsWith('Arrow') && sel) {
      const it = byId(sel);
      if (!it || it.t === 'risk') return false;
      const st = e.shiftKey ? g() : 1;
      const dx = k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0;
      const dy = k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0;
      const kids = isArea(it) ? childrenOf(it) : [];
      if (it.pts) it.pts = it.pts.map(([x, y]) => [R(x + dx), R(y + dy)]); else { it.x = R(it.x + dx); it.y = R(it.y + dy); }
      for (const c of kids) { c.x = R(c.x + dx); c.y = R(c.y + dy); }
      clearTimeout(nudgeT);
      schedule(3);
      nudgeT = setTimeout(() => commit(), 400);
      return true;
    }
    if ((k === 'r' || k === 'R') && sel) {
      const it = byId(sel);
      if (it && 'rot' in it && it.t !== 'sign') { it.rot = normDeg((it.rot || 0) + (e.shiftKey ? -90 : 90)); commit(); opts.onSelect?.(it); return true; }
      return false;
    }
    const tools = { v: 'select', a: 'area', p: 'zone', m: 'wall', d: 'door', e: 'route', t: 'text' };
    if (tools[k]) { setTool(tools[k]); return true; }
    return false;
  }
  let nudgeT = 0;

  // ───────────── Conexión de eventos ─────────────
  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', onUp);
  svg.addEventListener('pointerleave', () => { if (!drag && hover) { hover = null; schedule(2); } });
  svg.addEventListener('dblclick', onDbl);
  svg.addEventListener('wheel', onWheel, { passive: false });
  svg.addEventListener('contextmenu', (e) => { if (!readOnly) e.preventDefault(); });
  svg.addEventListener('dragover', (e) => { if (!readOnly && e.dataTransfer?.types?.includes('text/x-plano-sign')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  svg.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData('text/x-plano-sign');
    if (!id || readOnly) return;
    e.preventDefault();
    const it = placeSign(id, toDoc(e.clientX, e.clientY));
    if (it) setTool('select');
  });
  host.querySelector('.pe-zoom').addEventListener('click', (e) => {
    const z = e.target.closest('[data-z]')?.dataset.z;
    if (z === 'in') zoomAt(1.3); else if (z === 'out') zoomAt(1 / 1.3); else if (z === 'fit') fit();
  });
  hintEl.addEventListener('click', (e) => {
    const a = e.target.closest('[data-hint]')?.dataset.hint;
    if (a === 'done') finishDraft(); else if (a === 'cancel') setTool('select');
  });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => schedule(6)) : null;
  ro?.observe(svg);

  hist = [JSON.stringify(doc)];
  renderContent();
  requestAnimationFrame(() => { fit(); });

  return {
    svg,
    get doc() { return doc; },
    get tool() { return tool; },
    get selected() { return sel ? byId(sel) : null; },
    get zoom() { return view.k; },
    get snap() { return snapOn; },
    canUndo: () => hist.length > 1,
    canRedo: () => fut.length > 0,
    setDoc(next, { resetHistory = false } = {}) {
      doc = clone(next);
      if (sel && !byId(sel)) setSel(null);
      if (resetHistory) { hist = [JSON.stringify(doc)]; fut = []; renderAll(); } else commit();
    },
    setRows(rows) { rowsById = Object.fromEntries(rows.map((r) => [r.id, r])); schedule(1); },
    setBg(href) { bgHref = href; schedule(1); },
    setGhosts(list) { ghosts = list ?? []; schedule(1); },
    setSnap(v) { snapOn = Boolean(v); },
    select: (id) => setSel(id),
    setTool,
    add,
    remove,
    duplicate,
    update,
    placeSign,
    commit,
    undo,
    redo,
    fit,
    zoomBy: (f) => zoomAt(f),
    handleKey,
    refresh: renderAll,
    center() { const w = svg.clientWidth || 800; const hh = svg.clientHeight || 500; return [view.x + w / 2 / view.k, view.y + hh / 2 / view.k]; },
    destroy() { ro?.disconnect(); cancelAnimationFrame(raf); },
  };
}
