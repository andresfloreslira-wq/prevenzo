// Plataforma → Capacidad y velocidad: relojes en vivo con estándar óptimo, línea de tiempo hacia el límite
// del hosting, plan recomendado en Hosty y repositorio externo (copias, liberación y respaldos).
import { $, html, mount, raw, fmtDate, fmtDateTime } from '../util.js';
import { api } from '../api.js';
import { busy, closeButton, openDrawer, closeDrawer, showError, toast } from '../ui.js';
import { pageHead } from './shared.js';

const GB = 1024 ** 3;
const clp = (n) => `$${Math.round(n).toLocaleString('es-CL')}`;
const size = (b) => (b >= GB ? `${(b / GB).toLocaleString('es-CL', { maximumFractionDigits: 2 })} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(0, Math.round(b / 1024))} KB`);
const num = (n, d = 0) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('es-CL', { maximumFractionDigits: d }));
const secs = (ms) => (ms === null || ms === undefined ? '—' : ms < 10 ? '< 0,01 s' : ms < 1000 ? `${num(ms / 1000, 2)} s` : `${num(ms / 1000, 1)} s`);
const LEVEL = { ok: ['ok', '✅'], atento: ['info', '👀'], planificar: ['warn', '📅'], migrar: ['crit', '🚨'] };
const GRADE = { optimo: ['ok', 'Óptimo'], aceptable: ['warn', 'Aceptable'], fuera: ['crit', 'Fuera de estándar'], 'sin-dato': ['mute', 'Sin datos aún'] };
const COLOR = { ok: 'var(--ok)', warn: 'var(--warn)', crit: 'var(--crit)', info: 'var(--accent)', mute: 'var(--muted)' };
// Prueba de carga hecha el 15-10-2026 con 70 empresas simuladas (referencia fija).
const BENCH = { 'Hasta 7': [40, 140, 0], '8 a 30': [190, 430, 0], '31 a 100': [700, 1300, 0], 'Más de 100': null };

let rep = null;
let timer = null;

// ───────── Reloj (velocímetro SVG) ─────────
function polar(cx, cy, r, deg) { const a = (deg * Math.PI) / 180; return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; }
function arc(cx, cy, r, from, to) {
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} A${r} ${r} 0 ${from - to > 180 ? 1 : 0} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}
export function gauge({ value, max, opt, ok, higher = false, label, text, sub, grade }) {
  const deg = (v) => 180 - 180 * Math.min(1, Math.max(0, v / max));
  const zones = higher
    ? [[0, ok, 'crit'], [ok, opt, 'warn'], [opt, max, 'ok']]
    : [[0, opt, 'ok'], [opt, ok, 'warn'], [ok, max, 'crit']];
  const v = value ?? 0;
  const [nx, ny] = polar(100, 100, 70, deg(v));
  const g = GRADE[grade] ?? GRADE['sin-dato'];
  return html`<figure class="cap-gauge ${g[0]}">
    <svg viewBox="0 0 200 118" role="img" aria-label="${label}: ${text}">
      <path d="${arc(100, 100, 82, 180, 0)}" class="cap-g-bg"/>
      ${raw(zones.filter(([a, b]) => b > a).map(([a, b, c]) => `<path d="${arc(100, 100, 82, deg(Math.min(a, max)), deg(Math.min(b, max)))}" stroke="${COLOR[c]}" class="cap-g-zone"/>`).join(''))}
      ${raw(value === null || value === undefined ? '' : `<line x1="100" y1="100" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" class="cap-g-needle"/>`)}
      <circle cx="100" cy="100" r="7" class="cap-g-hub"/>
      <text x="18" y="116" class="cap-g-tick">0</text><text x="182" y="116" text-anchor="end" class="cap-g-tick">${max >= 1000 ? `${num(max / 1000, 1)}k` : num(max, 1)}</text>
    </svg>
    <figcaption><b class="cap-g-val">${text}</b><span>${label}</span><span class="pill ${g[0]}">${g[1]}</span>${sub ? html`<small class="hint">${sub}</small>` : ''}</figcaption>
  </figure>`;
}

// ───────── Gráfico de línea simple (SVG) ─────────
function lineChart(points, { height = 160, width = 640, yFmt = (v) => v, lines = [], marks = [], series = [] } = {}) {
  const W = width; const H = height; const L = 54; const B = 22; const T = 10; const R = 10;
  const all = series.flatMap((s) => s.points.map((p) => p.y)).concat(lines.map((l) => l.y));
  const max = Math.max(1, ...all) * 1.08;
  const xs = series.flatMap((s) => s.points.map((p) => p.x));
  const x0 = Math.min(...xs); const x1 = Math.max(x0 + 1, ...xs);
  const X = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const Y = (y) => T + (1 - y / max) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => max * t);
  const svg = [
    ...ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="cap-c-grid"/><text x="${L - 6}" y="${Y(t) + 4}" text-anchor="end" class="cap-c-ax">${yFmt(t)}</text>`),
    ...lines.map((l) => `<line x1="${L}" x2="${W - R}" y1="${Y(l.y)}" y2="${Y(l.y)}" stroke="${l.color}" class="cap-c-limit"/><text x="${W - R - 4}" y="${Y(l.y) - 4}" text-anchor="end" fill="${l.color}" class="cap-c-lbl">${l.label}</text>`),
    ...marks.filter((m) => m.x >= x0 && m.x <= x1).map((m) => `<line x1="${X(m.x)}" x2="${X(m.x)}" y1="${T}" y2="${H - B}" stroke="${m.color}" class="cap-c-mark"/>`),
    ...series.map((s) => `<polyline points="${s.points.map((p) => `${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ')}" stroke="${s.color}" class="cap-c-line${s.dashed ? ' dashed' : ''}"/>`),
    ...(points ?? []).map((p) => `<text x="${X(p.x)}" y="${H - 6}" text-anchor="middle" class="cap-c-ax">${p.label}</text>`),
  ];
  return raw(`<svg viewBox="0 0 ${W} ${H}" class="cap-chart" role="img">${svg.join('')}</svg>`);
}
const dayNum = (iso) => Date.parse(iso) / 86400000;
const MON = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export async function render(el) {
  clearInterval(timer);
  rep = await api.get('/api/platform/capacity');
  const r = rep;
  const lv = LEVEL[r.level];
  const rec = r.recommendation;
  const disk = r.resources.find((x) => x.key === 'disk');
  mount(el, html`
    ${pageHead('Capacidad y velocidad', 'Relojes en vivo, límite del servidor, cuándo migrar y repositorio para no perder nada', html`
      <button class="btn" id="cap-measure" type="button">Medir ahora</button>
      <button class="btn" id="cap-cfg" type="button">⚙️ Regla y estándares</button>
      <a class="btn" href="#/plataforma">← Plataforma</a>`)}

    <section class="panel cap-state ${lv[0]}">
      <div class="cap-state-ico" aria-hidden="true">${lv[1]}</div>
      <div><span class="hint">Estado del servidor · ${r.host.name}</span><h2>${r.label}</h2>
        <p>${r.level === 'ok' ? 'Hay capacidad de sobra para el crecimiento proyectado.' : r.level === 'atento' ? 'Todo funciona, pero el límite aparece dentro del próximo año. Sigue la línea de tiempo.' : r.level === 'planificar' ? html`Cotiza y agenda la migración. Fecha recomendada: <b>${fmtDate(r.migrate_by)}</b>.` : html`<b>Migra cuanto antes</b>: un recurso está sobre el ${r.rules.migrate_pct}% o se llena en menos de ${r.rules.lead_days} días.`}</p>
        <p class="hint">Crecimiento: ${size(r.growth.disk_per_month)} y ${num(r.growth.files_per_month)} archivos al mes (${r.growth.basis}). ${r.archive_on ? 'Repositorio activo: las fotos antiguas se liberan del servidor.' : ''}</p></div>
      ${rec ? html`<aside class="cap-rec"><span class="hint">Plan recomendado en Hosty · VPS + Backup</span><b>${rec.name}</b>
        <span class="cap-rec-price">${clp(rec.price_clp)} <small>+ IVA/mes · ${clp(rec.price_iva)} con IVA</small></span>
        <small>${rec.why}${rec.lasts_until ? ` Te alcanza hasta aprox. ${fmtDate(rec.lasts_until)}.` : ''}</small>
        <div class="cap-rec-act"><a class="btn primary small" href="${rec.url}" target="_blank" rel="noopener">Ver en Hosty</a><button class="btn small" type="button" id="cap-migrated" data-plan="${rec.key}">Ya migré a este plan</button></div></aside>`
        : html`<aside class="cap-rec"><span class="hint">Plan actual</span><b>${r.current_plan?.name ?? r.host.name}</b><small>Alcanza para el horizonte de ${r.rules.horizon_months} meses.</small></aside>`}
    </section>

    <h2 class="kp-g">Relojes en vivo <span class="hint" id="cap-live-at" style="text-transform:none;font-weight:400"></span></h2>
    <section class="panel"><div class="cap-gauges" id="cap-gauges"><p class="hint">Midiendo…</p></div></section>
    <section class="panel" style="margin-top:12px"><h3 style="margin-top:0">Velocidad según usuarios trabajando al mismo tiempo <span class="hint">· últimos 5 minutos vs. prueba de carga</span></h3>
      <div class="tw"><table class="cap-bands"><thead><tr><th>Usuarios al mismo tiempo</th><th class="num">Respuesta típica</th><th class="num">Peor caso (95 %)</th><th class="num">Errores</th><th class="num">Peticiones</th><th>Estándar</th><th class="num">Prueba de carga<br>típica / peor</th></tr></thead><tbody id="cap-bands"></tbody></table></div>
      <p class="hint">Estándar óptimo: respuesta típica ≤ ${secs(r.standards.p50_ms.optimo)}, peor caso ≤ ${secs(r.standards.p95_ms.optimo)} y errores ≤ ${num(r.standards.error_pct.optimo, 1)}%. Aceptable hasta ${secs(r.standards.p50_ms.aceptable)} / ${secs(r.standards.p95_ms.aceptable)} / ${num(r.standards.error_pct.aceptable, 1)}%. Sobre eso queda fuera de estándar.</p></section>

    <h2 class="kp-g">Recursos del servidor</h2>
    <div class="cap-res">${r.resources.map((x) => resCard(x, r))}</div>

    <h2 class="kp-g">Línea de tiempo hacia el límite</h2>
    <section class="panel cap-tl">
      <div>${timelineChart(r)}
        <p class="hint">Línea continua: uso real medido día a día. Punteada: proyección a ${r.rules.horizon_months} meses. Rojo: 100% del disco del plan actual (${num(r.host.disk_gb, 1)} GB) · naranjo: migrar (${r.rules.migrate_pct}%) · amarillo: planificar (${r.rules.warn_pct}%).</p></div>
      <ol class="cap-ms">${r.milestones.map((m) => html`<li class="${m.kind}"><time>${m.date === r.today ? 'Hoy' : fmtDate(m.date)}</time><span>${m.text}</span></li>`)}</ol>
    </section>

    <h2 class="kp-g">Historial diario</h2>
    <div class="cap-hist">${historyCharts(r)}</div>

    <h2 class="kp-g" id="cap-repo">Repositorio externo: nunca perder información</h2>
    ${repoPanel(r.archive)}
  `);

  $('#cap-measure', el).addEventListener('click', (e) => busy(e.target, async () => {
    try { const m = await api.post('/api/platform/capacity/measure', {}); toast(`Medición lista. Estado: ${m.level}${m.sent ? ` · aviso enviado a ${m.sent} correo(s)` : ''}.`); render(el).catch(showError); } catch (err) { showError(err); }
  }));
  $('#cap-cfg', el).addEventListener('click', () => openSettings(() => render(el).catch(showError)));
  $('#cap-migrated', el)?.addEventListener('click', (e) => {
    if (!e.target.dataset.plan) return;
    busy(e.target, async () => {
      try { await api.post('/api/platform/capacity/migrated', { plan_key: e.target.dataset.plan }); toast('Listo: los límites ahora son los del nuevo VPS.'); render(el).catch(showError); } catch (err) { showError(err); }
    });
  });
  bindRepo(el);
  const tick = async () => {
    if (!el.isConnected || !location.hash.startsWith('#/capacidad')) { clearInterval(timer); return; }
    try { paintLive(el, await api.get('/api/platform/capacity/live')); } catch { /* sin conexión: se reintenta */ }
  };
  tick();
  timer = setInterval(tick, 5000);
}

function paintLive(el, l) {
  const s = rep.standards;
  const box = $('#cap-gauges', el);
  if (!box) return;
  const conMax = rep.host.entry_procs ?? Math.max(20, l.peak_conc * 2);
  const usersMax = Math.max(10, (rep.host.entry_procs ?? 20) * 4, l.active_users * 1.5);
  mount(box, html`
    ${gauge({ label: 'Usuarios trabajando ahora', value: l.active_users, max: usersMax, opt: usersMax * 0.5, ok: usersMax * 0.8, text: num(l.active_users), sub: `${num(l.per_min)} peticiones en el último minuto`, grade: l.active_users ? 'optimo' : 'sin-dato' })}
    ${gauge({ label: 'Respuesta típica', value: l.p50_ms, max: s.p50_ms.aceptable * 2, opt: s.p50_ms.optimo, ok: s.p50_ms.aceptable, text: secs(l.p50_ms), sub: `Óptimo ≤ ${secs(s.p50_ms.optimo)}`, grade: l.grades.p50_ms })}
    ${gauge({ label: 'Peor caso (95 %)', value: l.p95_ms, max: s.p95_ms.aceptable * 2, opt: s.p95_ms.optimo, ok: s.p95_ms.aceptable, text: secs(l.p95_ms), sub: `Óptimo ≤ ${secs(s.p95_ms.optimo)}`, grade: l.grades.p95_ms })}
    ${gauge({ label: 'Errores', value: l.error_pct, max: Math.max(2, s.error_pct.aceptable * 3), opt: s.error_pct.optimo, ok: s.error_pct.aceptable, text: `${num(l.error_pct, 1)}%`, sub: `${num(l.errors)} de ${num(l.n)} peticiones`, grade: l.grades.error_pct })}
    ${gauge({ label: 'Conexiones simultáneas (peak)', value: l.peak_conc, max: conMax, opt: conMax * s.conc_pct.optimo / 100, ok: conMax * s.conc_pct.aceptable / 100, text: `${num(l.peak_conc)}${rep.host.entry_procs ? ` / ${rep.host.entry_procs}` : ''}`, sub: rep.host.entry_procs ? `Límite del hosting: ${rep.host.entry_procs}` : 'Sin límite fijo en el VPS', grade: rep.host.entry_procs ? l.grades.conc_pct : l.peak_conc ? 'optimo' : 'sin-dato' })}
    ${gauge({ label: 'Memoria de la app', value: l.rss_mb, max: rep.host.ram_mb, opt: rep.host.ram_mb * s.ram_pct.optimo / 100, ok: rep.host.ram_mb * s.ram_pct.aceptable / 100, text: `${num(l.rss_mb)} MB`, sub: `de ${num(rep.host.ram_mb)} MB`, grade: l.grades.ram_pct })}`);
  const at = $('#cap-live-at', el);
  if (at) at.textContent = `· se actualiza cada 5 s · ${new Date(l.at).toLocaleTimeString('es-CL')}`;
  mount($('#cap-bands', el), html`${l.bands.map((b) => {
    const g = GRADE[b.grade]; const ref = BENCH[b.label];
    return html`<tr><td><b>${b.label}</b></td><td class="num">${b.n ? secs(b.p50_ms) : '—'}</td><td class="num">${b.n ? secs(b.p95_ms) : '—'}</td><td class="num">${b.n ? num(b.errors) : '—'}</td><td class="num">${num(b.n)}</td>
      <td><span class="pill ${g[0]}">${g[1]}</span></td><td class="num hint">${ref ? `${secs(ref[0])} / ${secs(ref[1])}` : '—'}</td></tr>`;
  })}`);
}

function resCard(x, r) {
  const g = GRADE[r.grades[{ disk: 'disk_pct', ram: 'ram_pct', conn: 'conc_pct' }[x.key]]] ?? null;
  const used = x.unit === 'bytes' ? size(x.used) : x.unit === 'mb' ? `${num(x.used)} MB` : num(x.used);
  const lim = x.unit === 'bytes' ? size(x.limit) : x.unit === 'mb' ? `${num(x.limit)} MB` : num(x.limit);
  const color = x.level === 'migrar' ? 'var(--crit)' : x.level === 'planificar' ? 'var(--warn)' : 'var(--ok)';
  return html`<div class="panel cap-rc ${LEVEL[x.level][0]}">
    <div class="row"><b>${x.label}</b><span class="pill ${LEVEL[x.level][0]}">${({ ok: 'Bien', atento: 'Atento', planificar: 'Planificar', migrar: 'Migrar' })[x.level]}</span></div>
    <div class="cap-big" style="color:${color}">${num(x.pct, 1)}%</div>
    <div class="cap-bar"><i style="width:${Math.min(100, x.pct)}%;background:${color}"></i><s style="left:${r.rules.warn_pct}%" title="Planificar"></s><s class="m" style="left:${r.rules.migrate_pct}%" title="Migrar"></s></div>
    <span class="hint">${used} de ${lim}${g ? html` · estándar: <span class="pill ${g[0]}">${g[1]}</span>` : ''}</span>
    ${x.dates.full ? html`<span class="hint">Lleno aprox. <b>${fmtDate(x.dates.full)}</b>${x.dates.migrate ? ` · migrar antes del ${fmtDate(x.dates.migrate)}` : ''}</span>` : html`<span class="hint">${x.per_day > 0 ? 'Sin fecha de llenado en el horizonte.' : 'Se mide el peak de los últimos 30 días.'}</span>`}
    <small class="hint">${x.note}</small></div>`;
}

function timelineChart(r) {
  const hist = r.history.map((h) => ({ x: dayNum(h.day), y: h.disk_bytes / GB }));
  const proj = r.projection.map((p) => ({ x: dayNum(p.date), y: p.disk_bytes / GB }));
  const lim = r.host.disk_gb;
  const labels = r.projection.filter((_, i) => i % Math.max(1, Math.round(r.projection.length / 7)) === 0).map((p) => ({ x: dayNum(p.date), label: `${MON[Number(p.date.slice(5, 7)) - 1]} ${p.date.slice(2, 4)}` }));
  const markColor = { planificar: 'var(--warn)', aviso: 'var(--accent)', migrar: 'var(--crit)', lleno: 'var(--crit)', hoy: 'var(--muted)', siguiente: 'var(--muted)' };
  return lineChart(labels, {
    height: 230, yFmt: (v) => `${num(v, v < 10 ? 1 : 0)} GB`,
    lines: [{ y: lim, color: 'var(--crit)', label: `Límite ${num(lim, 1)} GB` }, { y: lim * r.rules.migrate_pct / 100, color: '#e8590c', label: `Migrar ${r.rules.migrate_pct}%` }, { y: lim * r.rules.warn_pct / 100, color: 'var(--warn)', label: `Planificar ${r.rules.warn_pct}%` }],
    marks: r.milestones.map((m) => ({ x: dayNum(m.date), color: markColor[m.kind] })),
    series: [{ points: hist.length > 1 ? hist : [], color: 'var(--accent)' }, { points: proj, color: 'var(--accent)', dashed: true }],
  });
}

function historyCharts(r) {
  const h = r.history;
  if (h.length < 2) return html`<section class="panel"><p class="hint">El historial se arma solo: la app toma una foto del uso cada hora. En unos días verás aquí las curvas de velocidad, peticiones y usuarios.</p></section>`;
  const pts = (k, f = (v) => v) => h.map((x) => ({ x: dayNum(x.day), y: f(x[k] ?? 0) }));
  const labels = h.filter((_, i) => i % Math.max(1, Math.round(h.length / 6)) === 0).map((x) => ({ x: dayNum(x.day), label: x.day.slice(8, 10) + '/' + x.day.slice(5, 7) }));
  const s = r.standards;
  return html`
    <section class="panel"><h3>Velocidad (segundos)</h3>${lineChart(labels, { width: 380, height: 190, yFmt: (v) => num(v, 2), lines: [{ y: s.p95_ms.optimo / 1000, color: 'var(--ok)', label: 'óptimo peor caso' }, { y: s.p95_ms.aceptable / 1000, color: 'var(--warn)', label: 'aceptable' }], series: [{ points: pts('p50_ms', (v) => v / 1000), color: 'var(--ok)' }, { points: pts('p95_ms', (v) => v / 1000), color: 'var(--accent)' }] })}<p class="hint">Verde: respuesta típica · azul: peor caso (95 %).</p></section>
    <section class="panel"><h3>Peticiones y errores por día</h3>${lineChart(labels, { width: 380, height: 190, yFmt: (v) => num(v), series: [{ points: pts('requests'), color: 'var(--accent)' }, { points: pts('errors'), color: 'var(--crit)' }] })}</section>
    <section class="panel"><h3>Peak de conexiones simultáneas</h3>${lineChart(labels, { width: 380, height: 190, yFmt: (v) => num(v), lines: r.host.entry_procs ? [{ y: r.host.entry_procs, color: 'var(--crit)', label: 'límite' }] : [], series: [{ points: pts('peak_conc'), color: 'var(--accent)' }] })}</section>
    <section class="panel"><h3>Memoria (MB)</h3>${lineChart(labels, { width: 380, height: 190, yFmt: (v) => num(v), lines: [{ y: r.host.ram_mb, color: 'var(--crit)', label: 'límite' }], series: [{ points: pts('rss_mb'), color: 'var(--accent)' }] })}</section>`;
}

// ───────── Repositorio ─────────
function repoPanel(a) {
  const f = a.files;
  const g = GRADE[a.protected_pct >= 99 ? 'optimo' : a.protected_pct >= 95 ? 'aceptable' : 'fuera'];
  if (!a.configured) {
    return html`<section class="panel cap-repo"><div class="banner" role="status"><span><b>Repositorio sin configurar.</b> Hoy las fotos y la base viven solo en el servidor: si el hosting falla, se pierden.</span></div>
      <h3>Cómo activarlo (15 minutos, una vez)</h3>
      <ol class="cap-steps">
        <li>Crea una cuenta en <b>Cloudflare R2</b> (10 GB gratis, luego ~USD 0,015 por GB al mes y sin costo por descargar). También sirve Backblaze B2 o Amazon S3.</li>
        <li>Crea un <b>bucket privado</b> llamado <code>prevenzo-archivo</code>.</li>
        <li>En "Manage API tokens", crea un token con permiso <b>Object Read &amp; Write</b> solo para ese bucket. Copia el endpoint, la Access Key y la Secret Key.</li>
        <li>Agrégalas como variables de la app (donde están las del correo): <code>HSEQ_S3_ENDPOINT</code>, <code>HSEQ_S3_BUCKET</code>, <code>HSEQ_S3_KEY</code>, <code>HSEQ_S3_SECRET</code>. Tú las escribes; no las compartas por chat.</li>
        <li>Reinicia la app y vuelve aquí: usa <b>Probar conexión</b>. Desde ese momento todo se copia solo.</li>
      </ol>
      <p class="hint">Pendiente de proteger: ${num(f.total)} archivos (${size(f.bytes)}) y la base de datos.</p></section>`;
  }
  const ru = a.rules;
  return html`<section class="panel cap-repo">
    <div class="cap-repo-top">
      ${gauge({ label: 'Archivos protegidos', value: a.protected_pct, max: 100, opt: 99, ok: 95, higher: true, text: `${num(a.protected_pct, 1)}%`, sub: `${a.endpoint} · ${a.bucket}`, grade: a.protected_pct >= 99 ? 'optimo' : a.protected_pct >= 95 ? 'aceptable' : 'fuera' })}
      <div class="kp-strip">
        <div><b>${num(f.remote)}</b><span>en el repositorio (${size(f.remote_bytes)})</span></div>
        <div><b>${num(f.freed)}</b><span>liberados del servidor (${size(f.freed_bytes)} ahorrados)</span></div>
        <div><b>${num(f.pending)}</b><span>por copiar (${size(f.pending_bytes)})${f.oldest_pending ? ` desde ${fmtDateTime(f.oldest_pending)}` : ''}</span></div>
        <div><b>${a.last_backup ? fmtDateTime(a.last_backup.at) : '—'}</b><span>último respaldo de la base${a.last_backup ? ` (${size(a.last_backup.bytes)})` : ''}</span></div>
      </div>
    </div>
    <p><span class="pill ${g[0]}">${g[1]}</span> ${ru.enabled ? html`<b>Regla activa:</b> todo archivo nuevo se copia y se verifica en el repositorio en menos de 15 minutos. La copia del servidor se borra a los <b>${ru.free_after_days} días</b>${ru.free_when_pct ? html`, o desde los ${ru.min_days} días si el disco pasa el <b>${ru.free_when_pct}%</b>` : ''}. La base se respalda cada día a las ${ru.db_hour}:00, se guardan ${ru.db_keep_days} días${ru.keep_monthly ? ' y el primero de cada mes para siempre' : ''}. Si alguien abre una foto liberada, la app la trae sola del repositorio.` : html`<b>Regla en pausa.</b> Actívala en "Regla y estándares".`}</p>
    <div class="btns"><button class="btn" type="button" data-repo="test">Probar conexión</button><button class="btn" type="button" data-repo="run">Copiar y liberar ahora</button><button class="btn" type="button" data-repo="backup">Respaldar base ahora</button></div>
    <div id="cap-repo-out"></div>
    ${a.log.length ? html`<details style="margin-top:10px"><summary>Últimos movimientos</summary><div class="tw"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Detalle</th><th class="num">Tamaño</th><th>Estado</th></tr></thead><tbody>
      ${a.log.map((x) => html`<tr><td class="mono">${fmtDateTime(x.at)}</td><td>${x.kind}</td><td class="mono">${x.key ?? ''}${x.error ? html`<br><span class="hint">${x.error}</span>` : ''}</td><td class="num">${x.bytes ? size(x.bytes) : ''}</td><td><span class="pill ${x.status === 'error' ? 'crit' : 'ok'}">${x.status}</span></td></tr>`)}</tbody></table></div></details>` : ''}
  </section>`;
}

function bindRepo(el) {
  el.querySelectorAll('[data-repo]').forEach((b) => b.addEventListener('click', () => busy(b, async () => {
    const out = $('#cap-repo-out', el);
    try {
      if (b.dataset.repo === 'test') {
        const t = await api.post('/api/platform/archive/test', {});
        mount(out, t.ok ? html`<div class="banner ok" role="status"><span>✅ Conexión correcta con ${t.endpoint} (${t.bucket}) en ${t.ms} ms: se subió, leyó y borró un archivo de prueba.</span></div>`
          : html`<div class="banner" role="alert" style="border-color:var(--crit)"><span><b>No se pudo conectar.</b> ${t.error}</span></div>`);
        return;
      }
      const r = await api.post('/api/platform/archive/run', { backup: b.dataset.repo === 'backup' });
      toast(`${r.uploaded ?? 0} copiado(s), ${r.freed ?? 0} liberado(s)${r.backup?.key ? ', base respaldada' : ''}${r.backup?.error ? ` · error en respaldo: ${r.backup.error}` : ''}.`);
      render(el).catch(showError);
    } catch (err) { showError(err); }
  })));
}

// ───────── Configuración de la regla ─────────
function openSettings(onDone) {
  const { host, rules, catalog, standards, archive } = rep;
  const ar = archive.rules;
  const f = (name, label, value, attrs = 'type="number" step="any" min="0"') => html`<label>${label}<input name="${name}" ${raw(attrs)} value="${value ?? ''}"></label>`;
  const drawer = openDrawer(html`${closeButton}<h3>Regla de capacidad y estándares</h3>
    <form class="form" id="cap-form">
      <h4>Hosting actual</h4>
      ${f('host.name', 'Nombre', host.name, 'type="text"')}
      <div class="row2">${f('host.disk_gb', 'Disco (GB)', host.disk_gb)}${f('host.other_gb', 'Ocupado por sitio web y correo (GB)', host.other_gb)}</div>
      <div class="row2">${f('host.ram_mb', 'Memoria RAM (MB)', host.ram_mb)}${f('host.cpu', 'Núcleos', host.cpu)}</div>
      <div class="row2">${f('host.inodes', 'Máx. archivos / inodos (vacío = sin límite)', host.inodes)}${f('host.entry_procs', 'Conexiones simultáneas (vacío = sin límite)', host.entry_procs)}</div>
      <h4>Regla de migración</h4>
      <div class="row2">${f('rules.warn_pct', 'Planificar desde (% de uso)', rules.warn_pct)}${f('rules.migrate_pct', 'Migrar desde (% de uso)', rules.migrate_pct)}</div>
      <div class="row2">${f('rules.lead_days', 'Anticipación para migrar (días)', rules.lead_days)}${f('rules.horizon_months', 'Proyectar a (meses)', rules.horizon_months)}</div>
      <div class="row2">${f('rules.headroom_pct', 'Holgura del plan recomendado (%)', rules.headroom_pct)}${f('rules.min_vcpu', 'Núcleos mínimos del VPS', rules.min_vcpu)}</div>
      <label class="check"><input type="checkbox" name="rules.email" ${rules.email ? 'checked' : ''}> Enviarme un correo cuando el estado pase a "Planificar" o "Migrar"</label>
      <h4>Estándar de servicio</h4>
      <div class="tw"><table><thead><tr><th>Indicador</th><th>Óptimo</th><th>Aceptable</th></tr></thead><tbody>
        ${Object.entries(standards).map(([k, s]) => html`<tr><td>${s.label} <span class="hint">(${s.unit}${s.higher ? ', mayor es mejor' : ''})</span></td><td><input name="std.${k}.optimo" type="number" step="any" min="0" value="${s.optimo}" aria-label="${s.label} óptimo"></td><td><input name="std.${k}.aceptable" type="number" step="any" min="0" value="${s.aceptable}" aria-label="${s.label} aceptable"></td></tr>`)}
      </tbody></table></div>
      <h4>Repositorio y liberación de espacio</h4>
      <label class="check"><input type="checkbox" name="ar.enabled" ${ar.enabled ? 'checked' : ''}> Copiar todo al repositorio y liberar el servidor</label>
      <div class="row2">${f('ar.free_after_days', 'Liberar copias locales después de (días)', ar.free_after_days)}${f('ar.free_when_pct', 'Liberar antes si el disco pasa el (%) · 0 = nunca', ar.free_when_pct)}</div>
      <div class="row2">${f('ar.min_days', 'Nunca liberar archivos con menos de (días)', ar.min_days)}${f('ar.batch', 'Archivos por ciclo de 15 min', ar.batch)}</div>
      <label class="check"><input type="checkbox" name="ar.db_backup" ${ar.db_backup ? 'checked' : ''}> Respaldar la base de datos cada día</label>
      <div class="row2">${f('ar.db_hour', 'Hora del respaldo (0–23, hora de Chile)', ar.db_hour)}${f('ar.db_keep_days', 'Guardar respaldos diarios por (días)', ar.db_keep_days)}</div>
      <label class="check"><input type="checkbox" name="ar.keep_monthly" ${ar.keep_monthly ? 'checked' : ''}> Guardar para siempre el primer respaldo de cada mes</label>
      <h4>Catálogo de planes Hosty (precio mensual sin IVA)</h4>
      <div class="tw"><table id="cap-cat"><thead><tr><th>Nombre</th><th>vCPU</th><th>RAM GB</th><th>Disco GB</th><th>Precio $</th></tr></thead><tbody>
        ${catalog.map((p) => html`<tr data-key="${p.key}"><td><input data-c="name" value="${p.name}" aria-label="Nombre"></td><td><input data-c="vcpu" type="number" min="1" value="${p.vcpu}" aria-label="vCPU"></td><td><input data-c="ram_gb" type="number" min="0.5" step="any" value="${p.ram_gb}" aria-label="RAM"></td><td><input data-c="disk_gb" type="number" min="1" value="${p.disk_gb}" aria-label="Disco"></td><td><input data-c="price_clp" type="number" min="0" value="${p.price_clp}" aria-label="Precio"></td></tr>`)}
      </tbody></table></div>
      <p class="hint">Precios de hosty.cl/cloud-vps-backup al 15-10-2026 (con oferta). Actualízalos cuando cambien.</p>
      <p class="form-error" id="cap-err" hidden></p>
      <div class="btns"><button class="btn primary" type="submit">Guardar</button><button class="btn" type="button" id="cap-reset">Volver a los valores originales</button></div>
    </form>`);
  const form = $('#cap-form', drawer);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (n) => form.elements[n].value;
    const c = (n) => form.elements[n].checked;
    const body = {
      host: { name: v('host.name'), disk_gb: v('host.disk_gb'), other_gb: v('host.other_gb'), ram_mb: v('host.ram_mb'), cpu: v('host.cpu'), inodes: v('host.inodes'), entry_procs: v('host.entry_procs') },
      rules: { warn_pct: v('rules.warn_pct'), migrate_pct: v('rules.migrate_pct'), lead_days: v('rules.lead_days'), horizon_months: v('rules.horizon_months'), headroom_pct: v('rules.headroom_pct'), min_vcpu: v('rules.min_vcpu'), email: c('rules.email') },
      standards: Object.fromEntries(Object.keys(standards).map((k) => [k, { optimo: v(`std.${k}.optimo`), aceptable: v(`std.${k}.aceptable`) }])),
      archive: { enabled: c('ar.enabled'), free_after_days: v('ar.free_after_days'), free_when_pct: v('ar.free_when_pct'), min_days: v('ar.min_days'), batch: v('ar.batch'), db_backup: c('ar.db_backup'), db_hour: v('ar.db_hour'), db_keep_days: v('ar.db_keep_days'), keep_monthly: c('ar.keep_monthly') },
      catalog: [...drawer.querySelectorAll('#cap-cat tbody tr')].map((tr) => ({ key: tr.dataset.key, ...Object.fromEntries([...tr.querySelectorAll('[data-c]')].map((i) => [i.dataset.c, i.value])) })),
    };
    busy($('button[type=submit]', form), async () => {
      try { await api.put('/api/platform/capacity/settings', body); toast('Regla guardada.'); closeDrawer(); onDone(); } catch (err) { const p = $('#cap-err', drawer); p.hidden = false; p.textContent = err.message; }
    });
  });
  $('#cap-reset', drawer).addEventListener('click', (e) => busy(e.target, async () => {
    try { await api.put('/api/platform/capacity/settings', { reset: 'all' }); toast('Valores originales restaurados.'); closeDrawer(); onDone(); } catch (err) { showError(err); }
  }));
}
