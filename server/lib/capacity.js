// Capacidad del servidor: mide cada día el uso (disco, archivos, memoria, conexiones y velocidad),
// proyecta cuándo se llega al límite del hosting y recomienda a qué plan de Hosty migrar.
// La regla (umbrales, límites del hosting actual y catálogo de planes) se edita desde Plataforma.
import fs from 'node:fs';
import path from 'node:path';
import { getSetting, setSetting } from './plans.js';
import { appUrl, queueMail } from './accounts.js';
import { s3Config } from './s3.js';
import { archiveRules } from './archive.js';

const GB = 1024 ** 3;
const DAY = 86400000;

// Hosting compartido actual (límites leídos del cPanel el 15-10-2026).
export const DEFAULT_HOST = { name: 'Hosting compartido actual (cPanel)', disk_gb: 2, ram_mb: 500, inodes: 50000, entry_procs: 7, cpu: 1, other_gb: 0.35, plan_key: null };
// Hosty.cl · VPS + BACKUP, precios mensuales en pesos sin IVA (oferta publicada el 15-10-2026).
export const DEFAULT_CATALOG = [
  { key: 'vps1', name: 'VPS 1 · 1 vCPU · 1 GB · 20 GB', vcpu: 1, ram_gb: 1, disk_gb: 20, price_clp: 3000 },
  { key: 'vps2', name: 'VPS · 1 vCPU · 2 GB · 50 GB', vcpu: 1, ram_gb: 2, disk_gb: 50, price_clp: 7200 },
  { key: 'vps3', name: 'VPS · 2 vCPU · 4 GB · 80 GB', vcpu: 2, ram_gb: 4, disk_gb: 80, price_clp: 14400 },
  { key: 'vps4', name: 'VPS · 4 vCPU · 8 GB · 160 GB', vcpu: 4, ram_gb: 8, disk_gb: 160, price_clp: 30000 },
  { key: 'vps5', name: 'VPS · 6 vCPU · 16 GB · 320 GB', vcpu: 6, ram_gb: 16, disk_gb: 320, price_clp: 60000 },
  { key: 'vps7', name: 'VPS 7 · 8 vCPU · 32 GB · 640 GB', vcpu: 8, ram_gb: 32, disk_gb: 640, price_clp: 120000 },
  { key: 'vps8', name: 'VPS · 12 vCPU · 48 GB · 960 GB', vcpu: 12, ram_gb: 48, disk_gb: 960, price_clp: 180000 },
  { key: 'vps9', name: 'VPS · 16 vCPU · 64 GB · 1.280 GB', vcpu: 16, ram_gb: 64, disk_gb: 1280, price_clp: 240000 },
];
export const CATALOG_URL = 'https://www.hosty.cl/cloud-vps-backup';
// planificar: desde este % o si el límite llega antes de 2× la anticipación.
// migrar: desde este % o si el límite llega antes de los días de anticipación.
export const DEFAULT_RULES = { warn_pct: 70, migrate_pct: 85, lead_days: 60, horizon_months: 12, headroom_pct: 30, min_vcpu: 2, slow_ms: 1500, email: true };
// Estándar de servicio: óptimo (verde) y aceptable (amarillo); sobre lo aceptable queda fuera de estándar (rojo).
// Referencias: una respuesta bajo 0,2 s se percibe instantánea; sobre 1 s el usuario nota la espera.
export const DEFAULT_STANDARDS = {
  p50_ms: { label: 'Respuesta típica', unit: 'ms', optimo: 200, aceptable: 500 },
  p95_ms: { label: 'Peor caso (95 %)', unit: 'ms', optimo: 500, aceptable: 1500 },
  error_pct: { label: 'Errores', unit: '%', optimo: 0.1, aceptable: 1 },
  conc_pct: { label: 'Uso de conexiones', unit: '%', optimo: 50, aceptable: 80 },
  ram_pct: { label: 'Uso de memoria', unit: '%', optimo: 60, aceptable: 80 },
  disk_pct: { label: 'Uso de disco', unit: '%', optimo: 60, aceptable: 80 },
  protected_pct: { label: 'Archivos protegidos en el repositorio', unit: '%', optimo: 99, aceptable: 95, higher: true },
};
export function grade(key, value, standards = DEFAULT_STANDARDS) {
  const st = standards[key];
  if (!st || value === null || value === undefined) return 'sin-dato';
  if (st.higher) return value >= st.optimo ? 'optimo' : value >= st.aceptable ? 'aceptable' : 'fuera';
  return value <= st.optimo ? 'optimo' : value <= st.aceptable ? 'aceptable' : 'fuera';
}

const read = (db, key, fallback) => {
  const s = getSetting(db, key);
  if (!s) return structuredClone(fallback);
  try { return JSON.parse(s.value); } catch { return structuredClone(fallback); }
};
export const capacityConfig = (db) => ({
  host: { ...DEFAULT_HOST, ...read(db, 'capacity_host', {}) },
  rules: { ...DEFAULT_RULES, ...read(db, 'capacity_rules', {}) },
  standards: Object.fromEntries(Object.entries(DEFAULT_STANDARDS).map(([k, v]) => [k, { ...v, ...(read(db, 'capacity_standards', {})[k] ?? {}) }])),
  catalog: read(db, 'capacity_catalog', DEFAULT_CATALOG),
});
export const saveCapacityConfig = (db, part, value) => setSetting(db, `capacity_${part}`, JSON.stringify(value));

// ───────── Medición de peticiones (en memoria; se guarda en la foto diaria) ─────────
export const metrics = { count: 0, slow: 0, errors: 0, inFlight: 0, peak: 0, samples: [], peakRss: 0, recent: [], since: Date.now() };
const RECENT_MS = 5 * 60000;
export function requestStarted() {
  metrics.inFlight += 1;
  if (metrics.inFlight > metrics.peak) metrics.peak = metrics.inFlight;
  return { t0: performance.now(), conc: metrics.inFlight };
}
export function requestEnded(start, { status = 200, user = null, slowMs = DEFAULT_RULES.slow_ms } = {}) {
  metrics.inFlight = Math.max(0, metrics.inFlight - 1);
  const ms = performance.now() - start.t0;
  const err = status >= 500;
  metrics.count += 1;
  if (ms > slowMs) metrics.slow += 1;
  if (err) metrics.errors += 1;
  // Muestra acotada: suficiente para el percentil 95 sin crecer en memoria.
  if (metrics.samples.length < 5000) metrics.samples.push(ms);
  else metrics.samples[Math.floor(Math.random() * 5000)] = ms;
  // Últimos 5 minutos para los relojes en vivo.
  const now = Date.now();
  metrics.recent.push({ t: now, ms, conc: start.conc, err, user });
  if (metrics.recent.length > 30000 || metrics.recent[0].t < now - RECENT_MS) {
    const cut = metrics.recent.findIndex((r) => r.t >= now - RECENT_MS);
    metrics.recent.splice(0, cut < 0 ? metrics.recent.length : Math.max(cut, metrics.recent.length - 30000));
  }
}
const pct = (sorted, p) => (sorted.length ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] * 10) / 10 : null);
function stats(rows) {
  const s = rows.map((r) => r.ms).sort((a, b) => a - b);
  return { n: rows.length, p50_ms: pct(s, 0.5), p95_ms: pct(s, 0.95), errors: rows.filter((r) => r.err).length };
}
// Relojes en vivo: últimos 5 minutos, y la misma tabla de la prueba de carga según cuántas peticiones había en paralelo.
export const LOAD_BANDS = [[1, 7, 'Hasta 7'], [8, 30, '8 a 30'], [31, 100, '31 a 100'], [101, Infinity, 'Más de 100']];
export function liveMetrics({ windowMs = RECENT_MS, standards = DEFAULT_STANDARDS, host = DEFAULT_HOST } = {}) {
  const now = Date.now();
  const rows = metrics.recent.filter((r) => r.t >= now - windowMs);
  const minute = rows.filter((r) => r.t >= now - 60000);
  const users = new Set(rows.filter((r) => r.user && r.t >= now - 60000).map((r) => r.user));
  const out = {
    window_s: windowMs / 1000, at: new Date(now).toISOString(),
    active_users: users.size, in_flight: metrics.inFlight, peak_conc: Math.max(0, ...rows.map((r) => r.conc)),
    per_min: minute.length, ...stats(rows), error_pct: rows.length ? Math.round((rows.filter((r) => r.err).length / rows.length) * 1000) / 10 : 0,
    rss_mb: Math.round(process.memoryUsage().rss / 1048576), uptime_s: Math.round(process.uptime()),
    bands: LOAD_BANDS.map(([a, b, label]) => {
      const st = stats(rows.filter((r) => r.conc >= a && r.conc <= b));
      return { label, ...st, grade: st.n ? worst([grade('p50_ms', st.p50_ms, standards), grade('p95_ms', st.p95_ms, standards), st.errors ? 'fuera' : 'optimo']) : 'sin-dato' };
    }),
  };
  out.conc_pct = host.entry_procs ? Math.round((out.peak_conc / host.entry_procs) * 1000) / 10 : null;
  out.ram_pct = host.ram_mb ? Math.round((out.rss_mb / host.ram_mb) * 1000) / 10 : null;
  out.grades = Object.fromEntries(['p50_ms', 'p95_ms', 'error_pct', 'conc_pct', 'ram_pct'].map((k) => [k, out.n ? grade(k, out[k], standards) : k === 'ram_pct' ? grade(k, out[k], standards) : 'sin-dato']));
  out.overall = worst(Object.values(out.grades));
  return out;
}
const ORDER = ['sin-dato', 'optimo', 'aceptable', 'fuera'];
const worst = (list) => list.reduce((a, g) => (ORDER.indexOf(g) > ORDER.indexOf(a) ? g : a), 'sin-dato');
function takeWindow() {
  const s = [...metrics.samples].sort((a, b) => a - b);
  const w = { requests: metrics.count, slow: metrics.slow, errors: metrics.errors, peak_conc: metrics.peak, p50_ms: pct(s, 0.5), p95_ms: pct(s, 0.95) };
  metrics.count = 0; metrics.slow = 0; metrics.errors = 0; metrics.peak = metrics.inFlight; metrics.samples = [];
  return w;
}

// Recorre la carpeta de datos: bytes y cantidad de archivos (los inodos que cuenta el hosting).
function walk(dir) {
  let bytes = 0; let files = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    files += 1;
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else { files += 1; try { bytes += fs.statSync(p).size; } catch { /* movido */ } }
    }
  }
  return { bytes, files };
}

// Toma (o completa) la foto del día. Se llama desde el ciclo de avisos; mide como máximo una vez por hora.
export function recordCapacity(db, dataDir, { now = new Date(), force = false } = {}) {
  const day = now.toISOString().slice(0, 10);
  const prev = db.prepare('SELECT * FROM capacity_snapshots WHERE day = ?').get(day);
  if (prev && !force && now - new Date(prev.taken_at) < 3600000) return prev;
  const all = walk(dataDir);
  const up = walk(path.join(dataDir, 'uploads'));
  const dbFile = db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get()?.file;
  let dbBytes = 0;
  for (const f of [dbFile, `${dbFile}-wal`]) { try { dbBytes += fs.statSync(f).size; } catch { /* sin archivo */ } }
  const rss = Math.round(process.memoryUsage().rss / 1048576);
  metrics.peakRss = Math.max(metrics.peakRss, rss);
  const c = db.prepare(`SELECT (SELECT COUNT(*) FROM organizations WHERE is_platform = 0 AND active = 1) AS orgs,
    (SELECT COUNT(*) FROM workers WHERE active = 1) AS workers, (SELECT COUNT(*) FROM users WHERE active = 1) AS users`).get();
  const w = takeWindow();
  const row = {
    day, taken_at: now.toISOString(), disk_bytes: all.bytes, db_bytes: dbBytes, uploads_bytes: up.bytes, files: all.files,
    rss_mb: Math.max(prev?.rss_mb ?? 0, metrics.peakRss), orgs: c.orgs, workers: c.workers, users: c.users,
    requests: (prev?.requests ?? 0) + w.requests, slow: (prev?.slow ?? 0) + w.slow,
    peak_conc: Math.max(prev?.peak_conc ?? 0, w.peak_conc),
    p95_ms: Math.max(prev?.p95_ms ?? 0, w.p95_ms ?? 0) || null,
    p50_ms: Math.max(prev?.p50_ms ?? 0, w.p50_ms ?? 0) || null,
    errors: (prev?.errors ?? 0) + w.errors,
  };
  db.prepare(`INSERT INTO capacity_snapshots (day, taken_at, disk_bytes, db_bytes, uploads_bytes, files, rss_mb, orgs, workers, users, requests, slow, peak_conc, p95_ms, p50_ms, errors)
    VALUES (@day, @taken_at, @disk_bytes, @db_bytes, @uploads_bytes, @files, @rss_mb, @orgs, @workers, @users, @requests, @slow, @peak_conc, @p95_ms, @p50_ms, @errors)
    ON CONFLICT(day) DO UPDATE SET taken_at = excluded.taken_at, disk_bytes = excluded.disk_bytes, db_bytes = excluded.db_bytes, uploads_bytes = excluded.uploads_bytes,
      files = excluded.files, rss_mb = excluded.rss_mb, orgs = excluded.orgs, workers = excluded.workers, users = excluded.users, requests = excluded.requests,
      slow = excluded.slow, peak_conc = excluded.peak_conc, p95_ms = excluded.p95_ms, p50_ms = excluded.p50_ms, errors = excluded.errors`).run(row);
  metrics.peakRss = rss;
  return row;
}

// Pendiente (por día) por mínimos cuadrados.
function slope(points) {
  if (points.length < 2) return 0;
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  const num = points.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0);
  const den = points.reduce((s, p) => s + (p.x - mx) ** 2, 0);
  return den ? Math.max(0, num / den) : 0;
}

// Crecimiento diario: con 14+ días de historia se usa la tendencia real; antes, lo subido en los últimos 30 días.
function growth(db, snaps, field, fallback) {
  const recent = snaps.slice(-90);
  const span = recent.length ? (Date.parse(recent.at(-1).day) - Date.parse(recent[0].day)) / DAY : 0;
  const trend = slope(recent.map((s) => ({ x: Date.parse(s.day) / DAY, y: s[field] })));
  if (span >= 14) return { per_day: trend, basis: `tendencia de los últimos ${Math.round(span)} días` };
  return { per_day: Math.max(trend, fallback), basis: 'lo subido en los últimos 30 días (aún hay poca historia)' };
}

// Más de 10 años se considera "sin fecha" (crecimiento despreciable).
const daysTo = (current, perDay, target) => { if (current >= target) return 0; if (!(perDay > 0)) return null; const d = Math.ceil((target - current) / perDay); return d > 3650 ? null : d; };
const addDays = (today, d) => (d === null ? null : new Date(Date.parse(today) + d * DAY).toISOString().slice(0, 10));
const LEVELS = ['ok', 'atento', 'planificar', 'migrar'];
const LABEL = { ok: 'Todo bien', atento: 'Atento', planificar: 'Planificar migración', migrar: 'Migrar ya' };

export function capacityReport(db, dataDir, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const { host, rules, catalog, standards } = capacityConfig(db);
  const ar = archiveRules(db);
  const archiveOn = Boolean(s3Config()) && ar.enabled;
  const snaps = db.prepare('SELECT * FROM capacity_snapshots ORDER BY day DESC LIMIT 400').all().reverse();
  const last = snaps.at(-1) ?? recordCapacity(db, dataDir);
  const sinceFiles = new Date(Date.parse(today) - 30 * DAY).toISOString();
  const f30 = db.prepare('SELECT COALESCE(SUM(size), 0) AS b, COUNT(*) AS n FROM files WHERE created_at >= ?').get(sinceFiles);
  // La base crece aprox. un 15 % de lo que suben en archivos (firmas, registros, textos).
  // Con el repositorio activo, en el servidor solo quedan los archivos de los últimos días: el disco crece casi solo por la base.
  const disk = growth(db, snaps, 'disk_bytes', archiveOn ? (f30.b * 0.15) / 30 : (f30.b * 1.15) / 30);
  const inod = growth(db, snaps, 'files', archiveOn ? 0 : f30.n / 30);
  if (archiveOn && !disk.basis.startsWith('tendencia')) disk.basis += ' · con repositorio activo (fotos antiguas se liberan)';
  const rssPeak = Math.max(...snaps.slice(-30).map((s) => s.rss_mb ?? 0), last.rss_mb ?? 0);
  const conPeak = Math.max(...snaps.slice(-30).map((s) => s.peak_conc ?? 0), 0);
  const p95 = Math.max(...snaps.slice(-7).map((s) => s.p95_ms ?? 0), 0) || null;
  const other = (host.other_gb ?? 0) * GB;

  const resources = [];
  const push = (key, label, used, limit, perDay, unit, basis, note) => {
    if (!limit) return;
    const pct = Math.round((used / limit) * 1000) / 10;
    const d = { warn: daysTo(used, perDay, limit * rules.warn_pct / 100), migrate: daysTo(used, perDay, limit * rules.migrate_pct / 100), full: daysTo(used, perDay, limit) };
    let level = 'ok';
    if (pct >= rules.migrate_pct || (d.full !== null && d.full <= rules.lead_days)) level = 'migrar';
    else if (pct >= rules.warn_pct || (d.full !== null && d.full <= rules.lead_days * 2)) level = 'planificar';
    else if (pct >= rules.warn_pct * 0.7 || (d.full !== null && d.full <= 365)) level = 'atento';
    resources.push({ key, label, used, limit, pct, unit, per_day: perDay, basis, note, level, days: d, dates: { warn: addDays(today, d.warn), migrate: addDays(today, d.migrate), full: addDays(today, d.full) } });
  };
  push('disk', 'Espacio en disco', last.disk_bytes + other, host.disk_gb * GB, disk.per_day, 'bytes', disk.basis, `Incluye ${host.other_gb ?? 0} GB del sitio web y correo (ajustable).`);
  push('inodes', 'Cantidad de archivos (inodos)', last.files, host.inodes, inod.per_day, 'n', inod.basis, 'Cada foto, firma o PDF es un archivo.');
  push('ram', 'Memoria RAM (peak 30 días)', rssPeak, host.ram_mb, 0, 'mb', 'peak medido', 'La memoria sube con empresas grandes y con varios informes a la vez.');
  push('conn', 'Conexiones simultáneas (peak 30 días)', conPeak, host.entry_procs, 0, 'n', 'peak medido', 'Fotos subiendo lento por 4G ocupan una conexión cada una.');
  // Un peak de conexiones en un solo día (pruebas, una actualización, una ráfaga de visitas) no es sobrecarga.
  // Solo se pide migrar si se repite (3 días o más cerca del tope) o si ese día hubo errores o respuestas lentas.
  const conn = resources.find((r) => r.key === 'conn');
  if (conn && host.entry_procs && conn.level !== 'ok') {
    const near = snaps.slice(-30).filter((x) => (x.peak_conc ?? 0) >= host.entry_procs * rules.migrate_pct / 100);
    const hurt = near.filter((x) => (x.errors ?? 0) > 0 || (x.slow ?? 0) > 0);
    if (near.length < 3 && !hurt.length) {
      conn.level = 'atento';
      conn.spike = { days: near.map((x) => x.day), sustained: false };
      conn.note = `Peak puntual (${near.map((x) => x.day.split('-').reverse().join('-')).join(', ')}) sin errores ni lentitud: no es sobrecarga. Pasa a "migrar" si se repite 3 días en un mes o si hay errores. ${conn.note}`;
    } else {
      conn.spike = { days: near.map((x) => x.day), sustained: true, with_errors: hurt.length };
    }
  }
  const speed = { p95_ms: p95, slow_ms: rules.slow_ms, level: p95 && p95 > rules.slow_ms ? 'atento' : 'ok' };

  let level = resources.reduce((acc, r) => (LEVELS.indexOf(r.level) > LEVELS.indexOf(acc) ? r.level : acc), speed.level);
  // Fecha que manda: la más próxima entre los recursos que crecen.
  const firstMigrate = resources.filter((r) => r.dates.migrate).sort((a, b) => a.dates.migrate.localeCompare(b.dates.migrate))[0] ?? null;
  const firstFull = resources.filter((r) => r.dates.full).sort((a, b) => a.dates.full.localeCompare(b.dates.full))[0] ?? null;

  // Proyección mensual del disco para el gráfico.
  const months = rules.horizon_months;
  const projection = Array.from({ length: months + 1 }, (_, m) => ({ month: m, date: addDays(today, Math.round(m * 30.4)), disk_bytes: Math.round(last.disk_bytes + other + disk.per_day * m * 30.4) }));

  // Plan recomendado: el más chico que aguante el horizonte con holgura.
  const needDisk = (projection.at(-1).disk_bytes - other) * (1 + rules.headroom_pct / 100) / GB + 10; // +10 GB para sistema y respaldos locales
  const needRamGb = Math.max(2, (rssPeak * 2) / 1024 + 1.5); // app ×2 + sistema operativo
  const fits = catalog.filter((p) => p.disk_gb >= needDisk && p.ram_gb >= needRamGb && p.vcpu >= rules.min_vcpu).sort((a, b) => a.price_clp - b.price_clp);
  const plan = fits[0] ?? [...catalog].sort((a, b) => b.disk_gb - a.disk_gb)[0] ?? null;
  const current = host.plan_key ? catalog.find((p) => p.key === host.plan_key) ?? null : null;
  let recommendation = null;
  if (plan && (!current || plan.disk_gb > current.disk_gb || plan.ram_gb > current.ram_gb)) {
    const usedNow = last.disk_bytes;
    const lasts = daysTo(usedNow, disk.per_day, plan.disk_gb * GB * rules.migrate_pct / 100);
    recommendation = {
      ...plan, price_iva: Math.round(plan.price_clp * 1.19), url: CATALOG_URL,
      need_disk_gb: Math.ceil(needDisk), need_ram_gb: Math.ceil(needRamGb), lasts_until: addDays(today, lasts), lasts_days: lasts,
      why: `Aguanta ${months} meses de crecimiento con ${rules.headroom_pct}% de holgura (necesitas ~${Math.ceil(needDisk)} GB de disco y ${Math.ceil(needRamGb)} GB de RAM).`,
    };
  }
  const recommendedBy = firstMigrate?.dates.migrate ?? null;
  const migrateBy = level === 'migrar' ? today : recommendedBy && addDays(recommendedBy, -rules.lead_days) < today ? today : recommendedBy ? addDays(recommendedBy, -rules.lead_days) : null;

  const milestones = [{ date: today, kind: 'hoy', text: `Hoy: ${LABEL[level].toLowerCase()}` }];
  if (firstMigrate) {
    const r = firstMigrate;
    if (r.dates.warn && r.dates.warn > today) milestones.push({ date: r.dates.warn, kind: 'planificar', text: `${r.label} llega al ${rules.warn_pct}%: cotizar y agendar la migración` });
    if (migrateBy && migrateBy > today) milestones.push({ date: migrateBy, kind: 'aviso', text: `Fecha para migrar a ${recommendation?.name ?? 'un VPS'} (${rules.lead_days} días de anticipación)` });
    milestones.push({ date: r.dates.migrate, kind: 'migrar', text: `${r.label} llega al ${rules.migrate_pct}%: límite para haber migrado` });
  }
  if (firstFull?.dates.full) milestones.push({ date: firstFull.dates.full, kind: 'lleno', text: `${firstFull.label} al 100%: la app deja de guardar fotos y archivos` });
  if (recommendation?.lasts_until) milestones.push({ date: recommendation.lasts_until, kind: 'siguiente', text: `${recommendation.name} llegaría al ${rules.migrate_pct}%: siguiente revisión de plan` });
  milestones.sort((a, b) => a.date.localeCompare(b.date));

  return {
    today, level, label: LABEL[level], host, rules, catalog, catalog_url: CATALOG_URL,
    last, resources, speed, projection, milestones, recommendation, migrate_by: migrateBy, current_plan: current,
    growth: { disk_per_month: Math.round(disk.per_day * 30.4), files_per_month: Math.round(inod.per_day * 30.4), basis: disk.basis, uploaded_30d: f30.b, files_30d: f30.n },
    history: snaps.slice(-120).map((s) => ({ day: s.day, disk_bytes: s.disk_bytes + other, files: s.files, rss_mb: s.rss_mb, peak_conc: s.peak_conc, p95_ms: s.p95_ms, p50_ms: s.p50_ms, requests: s.requests, errors: s.errors, orgs: s.orgs, workers: s.workers })),
    alert: read(db, 'capacity_alert', { level: 'ok', at: null }),
    standards, archive_on: archiveOn,
    grades: {
      disk_pct: grade('disk_pct', resources.find((r) => r.key === 'disk')?.pct, standards),
      ram_pct: grade('ram_pct', resources.find((r) => r.key === 'ram')?.pct, standards),
      conc_pct: grade('conc_pct', resources.find((r) => r.key === 'conn')?.pct, standards),
    },
  };
}

// Aviso por correo a la administración cuando el estado empeora a "planificar" o "migrar".
export function checkCapacityAlert(db, dataDir, { today } = {}) {
  const r = capacityReport(db, dataDir, { today });
  const prev = read(db, 'capacity_alert', { level: 'ok', at: null });
  const worse = LEVELS.indexOf(r.level) > LEVELS.indexOf(prev.level);
  if (r.level !== prev.level) saveCapacityConfig(db, 'alert', { level: r.level, at: new Date().toISOString(), from: prev.level });
  if (!worse || LEVELS.indexOf(r.level) < LEVELS.indexOf('planificar') || !r.rules.email) return { level: r.level, sent: 0 };
  const to = db.prepare('SELECT u.email FROM platform_admins p JOIN users u ON u.id = p.user_id WHERE u.active = 1').all().map((x) => x.email);
  const rec = r.recommendation;
  const lines = [
    `Estado de capacidad de Prevenzo: ${r.label.toUpperCase()}.`, '',
    ...r.resources.map((x) => `- ${x.label}: ${x.pct}%${x.dates.full ? ` (lleno aprox. ${x.dates.full})` : ''}`), '',
    r.migrate_by ? `Migrar a más tardar: ${r.migrate_by}.` : '',
    rec ? `Plan recomendado en Hosty: ${rec.name} · $${rec.price_clp.toLocaleString('es-CL')} + IVA al mes (${CATALOG_URL}).` : '',
    rec ? rec.why : '', '', `Detalle y línea de tiempo: ${appUrl()}/#/plataforma`,
  ];
  for (const email of to) queueMail(db, { to: email, kind: 'capacidad', subject: `Prevenzo · Capacidad del servidor: ${r.label}`, text: lines.filter((l, i, a) => l || a[i - 1]).join('\n') });
  return { level: r.level, sent: to.length };
}
