// Plataforma → Capacidad: relojes de velocidad, línea de tiempo hacia el límite del hosting,
// plan recomendado en Hosty y repositorio externo (copias y liberación de espacio).
import { HttpError } from '../lib/http.js';
import { DEFAULT_CATALOG, DEFAULT_HOST, DEFAULT_RULES, DEFAULT_STANDARDS, capacityConfig, capacityReport, checkCapacityAlert, liveMetrics, recordCapacity, saveCapacityConfig } from '../lib/capacity.js';
import { DEFAULT_ARCHIVE, archiveRules, archiveStatus, runArchive, saveArchiveRules, testRepository } from '../lib/archive.js';

const P = { platform: true };

const num = (v, field, min, max) => {
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${field}: debe estar entre ${min} y ${max}.`);
  return Math.round(n * 100) / 100;
};
const optNum = (v, field, min, max) => (v === null || v === '' || v === undefined ? null : num(v, field, min, max));

function cleanHost(b, prev) {
  return {
    name: String(b.name ?? prev.name).trim().slice(0, 120) || DEFAULT_HOST.name,
    disk_gb: num(b.disk_gb ?? prev.disk_gb, 'El disco', 0.5, 100000),
    ram_mb: num(b.ram_mb ?? prev.ram_mb, 'La memoria', 128, 10000000),
    inodes: optNum(b.inodes !== undefined ? b.inodes : prev.inodes, 'Los inodos', 1000, 1e9),
    entry_procs: optNum(b.entry_procs !== undefined ? b.entry_procs : prev.entry_procs, 'Las conexiones', 1, 100000),
    cpu: num(b.cpu ?? prev.cpu, 'Los núcleos', 1, 512),
    other_gb: num(b.other_gb ?? prev.other_gb ?? 0, 'El espacio de sitio y correo', 0, 100000),
    plan_key: b.plan_key !== undefined ? (b.plan_key || null) : prev.plan_key ?? null,
  };
}
function cleanRules(b, prev) {
  const r = {
    warn_pct: num(b.warn_pct ?? prev.warn_pct, 'El umbral para planificar', 10, 99),
    migrate_pct: num(b.migrate_pct ?? prev.migrate_pct, 'El umbral para migrar', 10, 100),
    lead_days: num(b.lead_days ?? prev.lead_days, 'La anticipación', 7, 365),
    horizon_months: Math.round(num(b.horizon_months ?? prev.horizon_months, 'El horizonte', 3, 36)),
    headroom_pct: num(b.headroom_pct ?? prev.headroom_pct, 'La holgura', 0, 200),
    min_vcpu: Math.round(num(b.min_vcpu ?? prev.min_vcpu, 'Los núcleos mínimos', 1, 64)),
    slow_ms: Math.round(num(b.slow_ms ?? prev.slow_ms, 'El tiempo lento', 100, 60000)),
    email: b.email !== undefined ? Boolean(b.email) : prev.email,
  };
  if (r.migrate_pct <= r.warn_pct) throw new HttpError(400, 'El umbral para migrar debe ser mayor que el de planificar.');
  return r;
}
function cleanCatalog(list) {
  if (!Array.isArray(list) || !list.length || list.length > 30) throw new HttpError(400, 'El catálogo debe tener entre 1 y 30 planes.');
  const keys = new Set();
  return list.map((p, i) => {
    const key = String(p.key || `plan${i + 1}`).trim().slice(0, 30);
    if (keys.has(key)) throw new HttpError(400, `Plan repetido: ${key}.`);
    keys.add(key);
    return { key, name: String(p.name ?? '').trim().slice(0, 80) || key, vcpu: num(p.vcpu, 'vCPU', 1, 512), ram_gb: num(p.ram_gb, 'RAM', 0.5, 4096), disk_gb: num(p.disk_gb, 'Disco', 1, 100000), price_clp: Math.round(num(p.price_clp, 'Precio', 0, 100000000)) };
  });
}
function cleanStandards(b, prev) {
  const out = {};
  for (const [k, def] of Object.entries(DEFAULT_STANDARDS)) {
    const v = b?.[k] ?? prev[k];
    const optimo = num(v.optimo, `${def.label} óptimo`, 0, 1e7);
    const aceptable = num(v.aceptable, `${def.label} aceptable`, 0, 1e7);
    if (def.higher ? aceptable > optimo : aceptable < optimo) throw new HttpError(400, `${def.label}: el valor aceptable debe ser ${def.higher ? 'menor' : 'mayor'} que el óptimo.`);
    out[k] = { optimo, aceptable };
  }
  return out;
}
function cleanArchive(b, prev) {
  return {
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : prev.enabled,
    free_after_days: Math.round(num(b.free_after_days ?? prev.free_after_days, 'Los días para liberar', 7, 3650)),
    free_when_pct: Math.round(num(b.free_when_pct ?? prev.free_when_pct, 'El % de disco para liberar antes', 0, 100)),
    min_days: Math.round(num(b.min_days ?? prev.min_days, 'Los días mínimos', 1, 365)),
    batch: Math.round(num(b.batch ?? prev.batch, 'El lote', 10, 5000)),
    db_backup: b.db_backup !== undefined ? Boolean(b.db_backup) : prev.db_backup,
    db_hour: Math.round(num(b.db_hour ?? prev.db_hour, 'La hora del respaldo', 0, 23)),
    db_keep_days: Math.round(num(b.db_keep_days ?? prev.db_keep_days, 'Los días de respaldo', 3, 3650)),
    keep_monthly: b.keep_monthly !== undefined ? Boolean(b.keep_monthly) : prev.keep_monthly,
  };
}

export default function register(router) {
  router.add('GET', '/api/platform/capacity', P, (ctx) => ({
    ...capacityReport(ctx.db, ctx.dataDir, { today: ctx.today }),
    archive: archiveStatus(ctx.db),
    defaults: { host: DEFAULT_HOST, rules: DEFAULT_RULES, catalog: DEFAULT_CATALOG, standards: DEFAULT_STANDARDS, archive: DEFAULT_ARCHIVE },
  }));

  router.add('GET', '/api/platform/capacity/live', P, (ctx) => {
    const { standards, host } = capacityConfig(ctx.db);
    return liveMetrics({ standards, host });
  });

  router.add('POST', '/api/platform/capacity/measure', P, (ctx) => {
    recordCapacity(ctx.db, ctx.dataDir, { now: ctx.now(), force: true });
    return checkCapacityAlert(ctx.db, ctx.dataDir, { today: ctx.today });
  });

  router.add('PUT', '/api/platform/capacity/settings', P, (ctx) => {
    const cur = capacityConfig(ctx.db);
    const b = ctx.body;
    if (b.reset) {
      for (const k of ['host', 'rules', 'catalog', 'standards']) if (b.reset === k || b.reset === 'all') saveCapacityConfig(ctx.db, k, k === 'catalog' ? DEFAULT_CATALOG : {});
      return { ok: true };
    }
    if (b.host) saveCapacityConfig(ctx.db, 'host', cleanHost(b.host, cur.host));
    if (b.rules) saveCapacityConfig(ctx.db, 'rules', cleanRules(b.rules, cur.rules));
    if (b.catalog) saveCapacityConfig(ctx.db, 'catalog', cleanCatalog(b.catalog));
    if (b.standards) saveCapacityConfig(ctx.db, 'standards', cleanStandards(b.standards, cur.standards));
    if (b.archive) saveArchiveRules(ctx.db, cleanArchive(b.archive, archiveRules(ctx.db)));
    return { ok: true };
  });

  // "Ya migré": el hosting actual pasa a ser el plan elegido del catálogo (sin límite de inodos ni de conexiones).
  router.add('POST', '/api/platform/capacity/migrated', P, (ctx) => {
    const cur = capacityConfig(ctx.db);
    const plan = cur.catalog.find((p) => p.key === ctx.body.plan_key);
    if (!plan) throw new HttpError(400, 'Elige un plan del catálogo.');
    saveCapacityConfig(ctx.db, 'host', { name: `Hosty ${plan.name}`, disk_gb: plan.disk_gb, ram_mb: plan.ram_gb * 1024, inodes: null, entry_procs: null, cpu: plan.vcpu, other_gb: cur.host.other_gb ?? 0, plan_key: plan.key });
    saveCapacityConfig(ctx.db, 'alert', { level: 'ok', at: new Date().toISOString(), from: 'migración' });
    return { ok: true, host: capacityConfig(ctx.db).host };
  });

  router.add('POST', '/api/platform/archive/test', P, () => testRepository());
  router.add('POST', '/api/platform/archive/run', P, async (ctx) => runArchive(ctx.db, ctx.dataDir, { now: ctx.now(), forceBackup: Boolean(ctx.body.backup) }));
}
