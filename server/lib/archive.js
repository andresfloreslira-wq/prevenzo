// Repositorio externo: nunca perder información y liberar espacio en el servidor.
// Regla:
//  1. Todo archivo nuevo (fotos, PDF, documentos) se copia al repositorio en la nube y se verifica (huella SHA-256).
//  2. La copia local se borra SOLO si está verificada en el repositorio y tiene más de N días,
//     o antes si el disco pasa el umbral de liberación (empezando por los más antiguos, mínimo 7 días).
//  3. La base de datos se respalda completa cada día (de madrugada), comprimida, con retención:
//     los últimos N días más el primero de cada mes para siempre.
//     Las plantillas de formatos y documentos del SGI nunca se liberan.
//  4. Si alguien abre un archivo liberado, la app lo trae del repositorio de forma transparente.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { getSetting, setSetting } from './plans.js';
import { s3Config, s3Delete, s3Get, s3Head, s3Put, s3PutStream, sha256Hex } from './s3.js';

const GB = 1024 ** 3;
const DAY = 86400000;
export const DEFAULT_ARCHIVE = { enabled: true, free_after_days: 90, free_when_pct: 60, min_days: 7, batch: 300, db_backup: true, db_hour: 3, db_keep_days: 30, keep_monthly: true };

export function archiveRules(db) {
  const s = getSetting(db, 'archive_rules');
  let v = {};
  try { v = s ? JSON.parse(s.value) : {}; } catch { v = {}; }
  return { ...DEFAULT_ARCHIVE, ...v };
}
export const saveArchiveRules = (db, rules) => setSetting(db, 'archive_rules', JSON.stringify(rules));

const fileKey = (f) => `archivos/${f.org_id}/${f.id}.${f.ext}`;
const localPath = (dataDir, f) => path.join(dataDir, 'uploads', `${f.id}.${f.ext}`);
const log = (db, kind, key, bytes, status, error = null) => db.prepare('INSERT INTO archive_log (kind, key, bytes, status, error) VALUES (?,?,?,?,?)').run(kind, key, bytes, status, error ? String(error).slice(0, 300) : null);

// Lee un archivo guardado: del disco local o, si ya se liberó, del repositorio (verificando la huella).
export async function loadStored(dataDir, file, db = null) {
  try {
    return fs.readFileSync(localPath(dataDir, file));
  } catch (err) {
    if (err?.code !== 'ENOENT' || !file.remote_at) throw err;
  }
  const cfg = s3Config();
  if (!cfg) throw Object.assign(new Error('El archivo está en el repositorio, pero el repositorio no está configurado.'), { code: 'ENOENT' });
  const buf = await s3Get(cfg, fileKey(file));
  if (file.remote_sha && sha256Hex(buf) !== file.remote_sha) {
    if (db) log(db, 'lectura', fileKey(file), buf.length, 'error', 'La huella no coincide');
    throw new Error('El archivo del repositorio no coincide con el original.');
  }
  return buf;
}

function diskUsedPct(db, dataDir) {
  const snap = db.prepare('SELECT disk_bytes FROM capacity_snapshots ORDER BY day DESC LIMIT 1').get();
  const hostRaw = getSetting(db, 'capacity_host');
  let host = { disk_gb: 2, other_gb: 0.35 };
  try { if (hostRaw) host = { ...host, ...JSON.parse(hostRaw.value) }; } catch { /* valores por defecto */ }
  const used = (snap?.disk_bytes ?? 0) + (host.other_gb ?? 0) * GB;
  return host.disk_gb ? (used / (host.disk_gb * GB)) * 100 : 0;
}

// Paso 1: copiar al repositorio lo que aún no está.
async function uploadPending(db, dataDir, cfg, rules) {
  const pending = db.prepare('SELECT * FROM files WHERE remote_at IS NULL AND local_freed_at IS NULL ORDER BY created_at LIMIT ?').all(rules.batch);
  let n = 0; let bytes = 0; let errors = 0;
  for (const f of pending) {
    let buf;
    try { buf = fs.readFileSync(localPath(dataDir, f)); } catch { log(db, 'archivo', fileKey(f), null, 'error', 'No existe en el disco local'); errors += 1; continue; }
    try {
      await s3Put(cfg, fileKey(f), buf, f.mime);
      const head = await s3Head(cfg, fileKey(f));
      if (!head || (head.size >= 0 && head.size !== buf.length)) throw new Error('La copia en el repositorio no quedó completa');
      db.prepare('UPDATE files SET remote_at = ?, remote_sha = ? WHERE id = ?').run(new Date().toISOString(), sha256Hex(buf), f.id);
      n += 1; bytes += buf.length;
    } catch (err) {
      errors += 1;
      log(db, 'archivo', fileKey(f), buf.length, 'error', err.message);
      if (errors >= 5) break; // repositorio caído: se reintenta en el próximo ciclo
    }
  }
  if (n) log(db, 'archivo', `${n} archivo(s)`, bytes, 'ok');
  return { uploaded: n, bytes, errors, pending_left: db.prepare('SELECT COUNT(*) AS n FROM files WHERE remote_at IS NULL AND local_freed_at IS NULL').get().n };
}

// Paso 2: liberar copias locales ya verificadas.
async function freeLocal(db, dataDir, cfg, rules, now) {
  const oldCut = new Date(now - rules.free_after_days * DAY).toISOString();
  const minCut = new Date(now - rules.min_days * DAY).toISOString();
  const pressure = rules.free_when_pct && diskUsedPct(db, dataDir) >= rules.free_when_pct;
  // Las plantillas de formatos y los documentos del SGI se mantienen siempre en el servidor (son pocos y se usan seguido).
  const rows = db.prepare(`SELECT * FROM files f WHERE remote_at IS NOT NULL AND local_freed_at IS NULL AND created_at < ?
      AND NOT EXISTS (SELECT 1 FROM form_templates t WHERE t.file_id = f.id) AND NOT EXISTS (SELECT 1 FROM sgi_documents d WHERE d.file_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM sgi_doc_versions v WHERE v.file_id = f.id) ORDER BY created_at LIMIT ?`)
    .all(pressure ? minCut : oldCut, rules.batch);
  let n = 0; let bytes = 0;
  for (const f of rows) {
    try {
      const head = await s3Head(cfg, fileKey(f));
      if (!head || (head.size >= 0 && head.size !== f.size)) { db.prepare('UPDATE files SET remote_at = NULL WHERE id = ?').run(f.id); continue; } // se vuelve a subir
      try { fs.unlinkSync(localPath(dataDir, f)); } catch (err) { if (err.code !== 'ENOENT') throw err; }
      db.prepare('UPDATE files SET local_freed_at = ? WHERE id = ?').run(new Date().toISOString(), f.id);
      n += 1; bytes += f.size;
    } catch (err) {
      log(db, 'liberar', fileKey(f), f.size, 'error', err.message);
      break;
    }
  }
  if (n) log(db, 'liberar', `${n} archivo(s)${pressure ? ' por disco alto' : ''}`, bytes, 'ok');
  return { freed: n, bytes, pressure: Boolean(pressure) };
}

// Paso 3: respaldo diario de la base de datos.
function chileHour(now) { return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Santiago', hour: 'numeric', hourCycle: 'h23' }).format(now)); }
export async function backupDatabase(db, dataDir, cfg, { now = new Date(), force = false, rules = archiveRules(db) } = {}) {
  const last = db.prepare("SELECT at FROM archive_log WHERE kind = 'base' AND status = 'ok' ORDER BY id DESC LIMIT 1").get();
  const due = !last || now - new Date(last.at) > 20 * 3600000;
  if (!force && (!due || chileHour(now) !== rules.db_hour)) return null;
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const tmp = path.join(dataDir, `respaldo-${stamp}.db`);
  const gz = `${tmp}.gz`;
  const key = `base/hseq-${stamp}.db.gz`;
  try {
    db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    await pipeline(fs.createReadStream(tmp), zlib.createGzip({ level: 6 }), fs.createWriteStream(gz));
    fs.rmSync(tmp, { force: true });
    const size = fs.statSync(gz).size;
    await s3PutStream(cfg, key, fs.createReadStream(gz), size);
    const head = await s3Head(cfg, key);
    if (!head || (head.size >= 0 && head.size !== size)) throw new Error('El respaldo no quedó completo en el repositorio');
    log(db, 'base', key, size, 'ok');
    await pruneBackups(db, cfg, rules, now);
    return { key, bytes: size };
  } catch (err) {
    log(db, 'base', key, null, 'error', err.message);
    throw err;
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(gz, { force: true });
  }
}

async function pruneBackups(db, cfg, rules, now) {
  const cut = new Date(now - rules.db_keep_days * DAY).toISOString();
  const old = db.prepare("SELECT id, key, at FROM archive_log WHERE kind = 'base' AND status = 'ok' AND at < ? ORDER BY at").all(cut);
  const keptMonth = new Set();
  for (const b of old) {
    const month = b.at.slice(0, 7);
    if (rules.keep_monthly && !keptMonth.has(month) && !db.prepare("SELECT 1 FROM archive_log WHERE kind = 'base' AND status = 'mensual' AND substr(at, 1, 7) = ?").get(month)) {
      keptMonth.add(month);
      db.prepare("UPDATE archive_log SET status = 'mensual' WHERE id = ?").run(b.id);
      continue;
    }
    try { await s3Delete(cfg, b.key); db.prepare("UPDATE archive_log SET status = 'vencido' WHERE id = ?").run(b.id); } catch { /* se reintenta otro día */ }
  }
}

let running = null;
// Un ciclo completo (se llama cada 15 minutos). No corre dos veces en paralelo.
export async function runArchive(db, dataDir, { now = new Date(), forceBackup = false } = {}) {
  const rules = archiveRules(db);
  const cfg = s3Config();
  if (!cfg) return { configured: false };
  if (!rules.enabled && !forceBackup) return { configured: true, enabled: false };
  if (running) return running;
  running = (async () => {
    const up = await uploadPending(db, dataDir, cfg, rules);
    const free = await freeLocal(db, dataDir, cfg, rules, now);
    let base = null;
    if (rules.db_backup || forceBackup) {
      try { base = await backupDatabase(db, dataDir, cfg, { now, force: forceBackup, rules }); } catch (err) { base = { error: err.message }; }
    }
    return { configured: true, enabled: rules.enabled, ...up, freed: free.freed, freed_bytes: free.bytes, pressure: free.pressure, backup: base };
  })();
  try { return await running; } finally { running = null; }
}

// Prueba de conexión: sube, lee y borra un archivo pequeño.
export async function testRepository() {
  const cfg = s3Config();
  if (!cfg) return { ok: false, error: 'Faltan las variables HSEQ_S3_ENDPOINT, HSEQ_S3_BUCKET, HSEQ_S3_KEY y HSEQ_S3_SECRET.' };
  const key = `prueba/prevenzo-${Date.now()}.txt`;
  const body = Buffer.from(`Prueba de Prevenzo ${new Date().toISOString()}`);
  const t0 = performance.now();
  try {
    await s3Put(cfg, key, body, 'text/plain');
    const back = await s3Get(cfg, key);
    await s3Delete(cfg, key);
    if (!back.equals(body)) throw new Error('Lo leído no coincide con lo enviado.');
    return { ok: true, ms: Math.round(performance.now() - t0), endpoint: new URL(cfg.endpoint).host, bucket: cfg.bucket };
  } catch (err) {
    return { ok: false, error: err.message, endpoint: new URL(cfg.endpoint).host, bucket: cfg.bucket };
  }
}

export function archiveStatus(db) {
  const cfg = s3Config();
  const c = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(size),0) AS bytes,
      SUM(remote_at IS NOT NULL) AS remote, COALESCE(SUM(CASE WHEN remote_at IS NOT NULL THEN size END),0) AS remote_bytes,
      SUM(local_freed_at IS NOT NULL) AS freed, COALESCE(SUM(CASE WHEN local_freed_at IS NOT NULL THEN size END),0) AS freed_bytes,
      SUM(remote_at IS NULL AND local_freed_at IS NULL) AS pending, COALESCE(SUM(CASE WHEN remote_at IS NULL AND local_freed_at IS NULL THEN size END),0) AS pending_bytes,
      MIN(CASE WHEN remote_at IS NULL AND local_freed_at IS NULL THEN created_at END) AS oldest_pending FROM files`).get();
  const backups = db.prepare("SELECT key, bytes, status, at FROM archive_log WHERE kind = 'base' AND status IN ('ok','mensual') ORDER BY at DESC LIMIT 40").all();
  return {
    configured: Boolean(cfg), endpoint: cfg ? new URL(cfg.endpoint).host : null, bucket: cfg?.bucket ?? null,
    rules: archiveRules(db), files: { ...c, remote: c.remote ?? 0, freed: c.freed ?? 0, pending: c.pending ?? 0 },
    protected_pct: c.total ? Math.round(((c.remote ?? 0) / c.total) * 1000) / 10 : 100,
    last_backup: backups[0] ?? null, backups,
    log: db.prepare("SELECT kind, key, bytes, status, error, at FROM archive_log ORDER BY id DESC LIMIT 15").all(),
  };
}
