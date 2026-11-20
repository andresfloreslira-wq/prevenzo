// Papelera: eliminar registros subidos por error sin perder nada de golpe.
// Al eliminar se guarda una copia completa (el registro, sus partes y los archivos) durante 30 días;
// en ese plazo se puede recuperar desde Configuración → Papelera. Después se borra definitivamente.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.js';

export const KEEP_DAYS = 30;
const short = (s, n = 70) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const fmt = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('-') : '');

// Qué se puede eliminar, con qué permiso, qué partes se van con el registro y qué se desvincula.
export const ENTITIES = {
  hallazgo: {
    table: 'findings', perm: 'findings.verify', name: 'hallazgo',
    label: (r) => `Hallazgo N° ${r.number}: ${short(r.description)}`,
    children: [['finding_media', 'finding_id'], ['finding_events', 'finding_id']],
    files: { finding_media: 'file_id' },
  },
  foto_hallazgo: {
    table: 'finding_media', perm: 'findings.advance', name: 'foto',
    org: (db, r) => db.prepare('SELECT org_id FROM findings WHERE id = ?').get(r.finding_id)?.org_id,
    label: (r, db) => `Foto del hallazgo N° ${db.prepare('SELECT number FROM findings WHERE id = ?').get(r.finding_id)?.number ?? ''}`,
    files: { self: 'file_id' },
  },
  charla: {
    table: 'charlas', perm: 'charlas.write', name: 'charla',
    label: (r) => `Charla: ${short(r.topic)} (${fmt(r.performed_at)})`,
    children: [['charla_attendees', 'charla_id']],
    warn: (db, r) => { const n = db.prepare('SELECT COUNT(*) AS n FROM charla_attendees WHERE charla_id = ?').get(r.id).n; return n ? `Tiene ${n} firma${n > 1 ? 's' : ''} de asistencia. Es un registro legal (DS 44): elimínala solo si se registró por error.` : null; },
  },
  inspeccion: {
    table: 'inspections', perm: 'inspections.write', name: 'inspección',
    label: (r, db) => `Inspección ${db.prepare('SELECT name FROM templates WHERE id = ?').get(r.template_id)?.name ?? ''} (${fmt(r.performed_at ?? r.scheduled_for)})`,
    detach: [['findings', 'inspection_id', 'hallazgo(s) quedan, pero sin la inspección de origen']],
  },
  documento: {
    table: 'worker_documents', perm: 'people.write', name: 'documento',
    label: (r, db) => `${db.prepare('SELECT name FROM document_types WHERE id = ?').get(r.type_id)?.name ?? 'Documento'} de ${db.prepare('SELECT full_name FROM workers WHERE id = ?').get(r.worker_id)?.full_name ?? ''}`,
    files: { self: 'file_id' },
    // Si era el documento vigente, vuelve a quedar vigente el anterior del mismo tipo (y al recuperarlo, al revés).
    afterDelete: (db, r) => { if (!r.superseded) db.prepare('UPDATE worker_documents SET superseded = 0 WHERE id = (SELECT id FROM worker_documents WHERE worker_id = ? AND type_id = ? ORDER BY created_at DESC LIMIT 1)').run(r.worker_id, r.type_id); },
    afterRestore: (db, r) => { if (!r.superseded) db.prepare('UPDATE worker_documents SET superseded = 1 WHERE worker_id = ? AND type_id = ? AND id <> ?').run(r.worker_id, r.type_id, r.id); },
  },
  entrega_epp: {
    table: 'epp_deliveries', perm: 'people.write', name: 'entrega de EPP',
    label: (r, db) => `Entrega de ${db.prepare('SELECT name FROM epp_items WHERE id = ?').get(r.item_id)?.name ?? 'EPP'} a ${db.prepare('SELECT full_name FROM workers WHERE id = ?').get(r.worker_id)?.full_name ?? ''} (${fmt(r.delivered_on)})`,
    warn: (db, r) => (r.signature_png ? 'Tiene la firma del trabajador.' : null),
  },
  accidente: {
    table: 'accidents', perm: 'accidents.manage', name: 'accidente',
    label: (r) => `Accidente N° ${r.number}: ${short(r.description)}`,
    detach: [['findings', 'accident_id', 'medida(s) correctiva(s) quedan como hallazgos sueltos']],
    warn: (db, r) => (r.diat_number ? `Tiene DIAT N° ${r.diat_number}. La denuncia ante el organismo administrador no se anula desde aquí.` : null),
  },
  permiso: {
    table: 'permits', perm: 'permits.approve', name: 'permiso de trabajo',
    label: (r) => `Permiso N° ${r.number}: ${short(r.description || r.type)}`,
    children: [['permit_workers', 'permit_id'], ['permit_events', 'permit_id']],
    detach: [['findings', 'permit_id', 'hallazgo(s) quedan sin el permiso de origen']],
  },
  trabajador: {
    table: 'workers', perm: 'people.write', name: 'trabajador',
    label: (r) => `Trabajador ${r.full_name} (${r.rut})`,
    children: [['worker_documents', 'worker_id'], ['epp_deliveries', 'worker_id'], ['absences', 'worker_id']],
    files: { worker_documents: 'file_id' },
    block: (db, r) => {
      const uses = [['charla_attendees', 'firmas en charlas'], ['permit_workers', 'permisos de trabajo'], ['accidents', 'accidentes'], ['committee_members', 'el comité paritario'], ['election_candidates', 'elecciones'], ['election_voters', 'elecciones']]
        .filter(([t]) => db.prepare(`SELECT 1 FROM ${t} WHERE worker_id = ? LIMIT 1`).get(r.id)).map(([, w]) => w);
      return uses.length ? `${r.full_name} aparece en ${[...new Set(uses)].join(', ')}. Para conservar ese historial no se puede eliminar: márcalo como inactivo (deja de aparecer en las listas).` : null;
    },
  },
  obra: {
    table: 'sites', perm: 'config.write', name: 'obra',
    label: (r) => `Obra ${r.name}`,
    children: [['site_access', 'site_id']],
    block: (db, r) => {
      const uses = [['findings', 'hallazgos'], ['charlas', 'charlas'], ['inspections', 'inspecciones'], ['accidents', 'accidentes'], ['permits', 'permisos'], ['iper_rows', 'la matriz IPER'], ['worked_hours', 'horas trabajadas'], ['workers', 'trabajadores'], ['advisor_visits', 'visitas'], ['advisor_reports', 'informes'], ['advisor_agenda', 'la agenda'], ['committees', 'comités'], ['elections', 'elecciones']]
        .filter(([t]) => db.prepare(`SELECT 1 FROM ${t} WHERE site_id = ? LIMIT 1`).get(r.id)).map(([, w]) => w);
      return uses.length ? `La obra tiene ${uses.join(', ')}. Para no perder ese historial no se puede eliminar: desactívala (deja de aparecer al registrar).` : null;
    },
  },
};

const cols = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

function load(db, entity, id, orgId) {
  const e = ENTITIES[entity];
  if (!e) throw new HttpError(404, 'No se puede eliminar este tipo de registro.');
  const row = db.prepare(`SELECT * FROM ${e.table} WHERE id = ?`).get(String(id ?? ''));
  const rowOrg = row ? (e.org ? e.org(db, row) : row.org_id) : null;
  if (!row || (orgId && rowOrg !== orgId)) throw new HttpError(404, 'El registro no existe o ya fue eliminado.');
  return { e, row, orgId: rowOrg };
}

// Lo que se mostrará en la alerta antes de eliminar.
export function preview(db, entity, id, orgId) {
  const { e, row } = load(db, entity, id, orgId);
  const parts = [];
  for (const [t, fk] of e.children ?? []) {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${fk} = ?`).get(row.id).n;
    if (n) parts.push(`${n} ${({ finding_media: 'foto(s)', finding_events: 'movimiento(s) del historial', charla_attendees: 'firma(s) de asistencia', permit_workers: 'trabajador(es) firmantes', permit_events: 'movimiento(s) del historial', worker_documents: 'documento(s)', epp_deliveries: 'entrega(s) de EPP', absences: 'ausencia(s)', site_access: 'acceso(s) de usuarios' })[t] ?? t}`);
  }
  const detached = [];
  for (const [t, col, text] of e.detach ?? []) {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${col} = ?`).get(row.id).n;
    if (n) detached.push(`${n} ${text}`);
  }
  return { entity, id: row.id, name: e.name, label: e.label(row, db), parts, detached, warning: e.warn?.(db, row) ?? null, blocked: e.block?.(db, row) ?? null, keep_days: KEEP_DAYS };
}

export function moveToTrash(db, { entity, id, orgId, user, reason = null }) {
  const { e, row, orgId: rowOrg } = load(db, entity, id, orgId);
  const blocked = e.block?.(db, row);
  if (blocked) throw new HttpError(409, blocked);
  const snap = { row, children: {}, detached: {} };
  for (const [t, fk] of e.children ?? []) snap.children[t] = { fk, rows: db.prepare(`SELECT * FROM ${t} WHERE ${fk} = ?`).all(row.id) };
  for (const [t, col] of e.detach ?? []) snap.detached[t] = { col, ids: db.prepare(`SELECT id FROM ${t} WHERE ${col} = ?`).all(row.id).map((x) => x.id) };
  const files = [];
  for (const [t, col] of Object.entries(e.files ?? {})) {
    if (t === 'self') { if (row[col]) files.push(row[col]); } else for (const r of snap.children[t]?.rows ?? []) if (r[col]) files.push(r[col]);
  }
  const trashId = randomUUID();
  db.exec('BEGIN');
  try {
    for (const [t, { fk }] of Object.entries(snap.children)) db.prepare(`DELETE FROM ${t} WHERE ${fk} = ?`).run(row.id);
    for (const [t, { col }] of Object.entries(snap.detached)) db.prepare(`UPDATE ${t} SET ${col} = NULL WHERE ${col} = ?`).run(row.id);
    db.prepare(`DELETE FROM ${e.table} WHERE id = ?`).run(row.id);
    e.afterDelete?.(db, row);
    db.prepare('INSERT INTO trash (id, org_id, entity, entity_id, label, snapshot_json, files_json, reason, deleted_by, deleted_by_name) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(trashId, rowOrg, entity, row.id, e.label(row, db), JSON.stringify(snap), JSON.stringify(files), reason, user?.id ?? null, user?.full_name ?? null);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (/FOREIGN KEY/.test(err.message)) throw new HttpError(409, `Este ${e.name} está vinculado a otros registros y no se puede eliminar.`);
    throw err;
  }
  return { trash_id: trashId, label: e.label(row, db), keep_days: KEEP_DAYS };
}

function insertRow(db, table, row) {
  const have = new Set(cols(db, table));
  const keys = Object.keys(row).filter((k) => have.has(k));
  db.prepare(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...keys.map((k) => row[k]));
}

export function restore(db, trashId, orgId) {
  const t = db.prepare('SELECT * FROM trash WHERE id = ?').get(String(trashId));
  if (!t || (orgId && t.org_id !== orgId)) throw new HttpError(404, 'No está en la papelera.');
  if (t.restored_at) throw new HttpError(409, 'Ya fue recuperado.');
  if (t.purged_at || !t.snapshot_json) throw new HttpError(410, 'Ya se eliminó definitivamente (pasaron más de 30 días).');
  const e = ENTITIES[t.entity];
  const snap = JSON.parse(t.snapshot_json);
  if (snap.row.site_id && !db.prepare('SELECT 1 FROM sites WHERE id = ?').get(snap.row.site_id)) throw new HttpError(409, 'Primero recupera la obra a la que pertenecía.');
  if (snap.row.worker_id && t.entity !== 'trabajador' && !db.prepare('SELECT 1 FROM workers WHERE id = ?').get(snap.row.worker_id)) throw new HttpError(409, 'Primero recupera al trabajador al que pertenecía.');
  if (snap.row.finding_id && !db.prepare('SELECT 1 FROM findings WHERE id = ?').get(snap.row.finding_id)) throw new HttpError(409, 'Primero recupera el hallazgo al que pertenecía.');
  db.exec('BEGIN');
  try {
    insertRow(db, e.table, snap.row);
    for (const [table, { rows }] of Object.entries(snap.children ?? {})) for (const r of rows) insertRow(db, table, r);
    for (const [table, { col, ids }] of Object.entries(snap.detached ?? {})) {
      for (const id of ids) db.prepare(`UPDATE ${table} SET ${col} = ? WHERE id = ? AND ${col} IS NULL`).run(snap.row.id, id);
    }
    e.afterRestore?.(db, snap.row);
    db.prepare('UPDATE trash SET restored_at = ? WHERE id = ?').run(new Date().toISOString(), t.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (/UNIQUE|PRIMARY/.test(err.message)) throw new HttpError(409, 'Ya existe un registro igual (se volvió a crear después de eliminarlo).');
    throw err;
  }
  return { ok: true, entity: t.entity, id: snap.row.id, label: t.label };
}

// Borra los archivos que ya nadie usa.
function unlinkFiles(db, dataDir, ids) {
  let n = 0;
  for (const id of ids) {
    const f = db.prepare('SELECT * FROM files WHERE id = ?').get(id);
    if (!f) continue;
    try { db.prepare('DELETE FROM files WHERE id = ?').run(id); } catch { continue; } // aún referenciado
    if (dataDir) { try { fs.unlinkSync(path.join(dataDir, 'uploads', `${f.id}.${f.ext}`)); } catch { /* ya no estaba */ } }
    n += 1;
  }
  return n;
}

// Pasados 30 días se borra definitivamente (queda solo la constancia: qué, quién y cuándo).
export function purgeTrash(db, { dataDir = null, now = new Date(), trashId = null, orgId = null } = {}) {
  const limit = new Date(now.getTime() - KEEP_DAYS * 86400000).toISOString();
  const rows = trashId
    ? db.prepare('SELECT * FROM trash WHERE id = ? AND restored_at IS NULL AND purged_at IS NULL' + (orgId ? ' AND org_id = ?' : '')).all(...[trashId, orgId].filter(Boolean))
    : db.prepare('SELECT * FROM trash WHERE restored_at IS NULL AND purged_at IS NULL AND deleted_at < ?').all(limit);
  let files = 0;
  for (const t of rows) {
    files += unlinkFiles(db, dataDir, JSON.parse(t.files_json || '[]'));
    db.prepare('UPDATE trash SET purged_at = ?, snapshot_json = NULL WHERE id = ?').run(now.toISOString(), t.id);
  }
  return { purged: rows.length, files };
}

// ───────── Empresas completas (solo Plataforma) ─────────
// Eliminar una empresa la deja oculta y sin acceso; se puede recuperar en 30 días.
// Borrarla definitivamente elimina todos sus datos y archivos (pide escribir el nombre).
export function purgeOrg(db, orgId, dataDir) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
  const fileRows = db.prepare('SELECT id, ext FROM files WHERE org_id = ?').all(orgId);
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN');
    for (const t of tables) if (t !== 'organizations' && cols(db, t).includes('org_id')) db.prepare(`DELETE FROM ${t} WHERE org_id = ?`).run(orgId);
    // Partes sin org_id cuyo registro principal ya no existe (fotos, firmas, sesiones, historiales…).
    for (let pass = 0; pass < 4; pass += 1) {
      for (const t of tables) {
        for (const fk of db.prepare(`PRAGMA foreign_key_list(${t})`).all()) {
          if (fk.table === 'organizations' || fk.table === 'coupons') continue;
          db.prepare(`DELETE FROM ${t} WHERE ${fk.from} IS NOT NULL AND ${fk.from} NOT IN (SELECT ${fk.to ?? 'id'} FROM ${fk.table})`).run();
        }
      }
    }
    db.prepare('UPDATE leads SET org_id = NULL WHERE org_id = ?').run(orgId);
    db.prepare('UPDATE coupon_redemptions SET org_id = NULL WHERE org_id = ?').run(orgId);
    db.prepare('DELETE FROM organizations WHERE id = ?').run(orgId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  for (const f of fileRows) { try { fs.unlinkSync(path.join(dataDir, 'uploads', `${f.id}.${f.ext}`)); } catch { /* ya no estaba */ } }
  return { files: fileRows.length };
}
