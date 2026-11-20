import { HttpError } from './http.js';
import { DEFAULT_DUE_DAYS, diffDays, isOverdue } from './rules.js';

// Restringe una consulta a las obras visibles para el usuario (el mandante solo ve las suyas).
export function scopeClause(ctx, column) {
  if (ctx.user.role !== 'mandante') return { sql: '', params: [] };
  return { sql: ` AND ${column} IN (SELECT site_id FROM site_access WHERE user_id = ?)`, params: [ctx.user.id] };
}

export function getPolicies(db, orgId) {
  const rows = db.prepare('SELECT level, due_days FROM severity_policies WHERE org_id = ?').all(orgId);
  return { ...DEFAULT_DUE_DAYS, ...Object.fromEntries(rows.map((r) => [r.level, r.due_days])) };
}

export const SETTING_DEFAULTS = { target_inspections: 20, target_charlas: 40 };

export function getSettings(db, orgId) {
  const rows = db.prepare('SELECT key, value FROM settings WHERE org_id = ?').all(orgId);
  const stored = Object.fromEntries(rows.map((r) => [r.key, Number(r.value)]));
  return { ...SETTING_DEFAULTS, ...stored };
}

export function requireSite(ctx, siteId) {
  const scope = scopeClause(ctx, 's.id');
  const site = ctx.db
    .prepare(`SELECT s.* FROM sites s WHERE s.id = ? AND s.org_id = ?${scope.sql}`)
    .get(siteId, ctx.user.org_id, ...scope.params);
  if (!site) throw new HttpError(404, 'La obra no existe.');
  return site;
}

export function requireOrgUser(db, orgId, userId, label = 'El usuario') {
  const user = db.prepare('SELECT id, full_name, role FROM users WHERE id = ? AND org_id = ? AND active = 1').get(userId, orgId);
  if (!user) throw new HttpError(400, `${label} no existe o está inactivo.`);
  return user;
}

export const findingCode = (number) => `H-${String(number).padStart(4, '0')}`;

export function decorateFinding(row, today) {
  return { ...row, code: findingCode(row.number), overdue: isOverdue(row, today), days_left: diffDays(row.due_on, today) };
}

// Si el id ya existe en otra organización no se puede reutilizar; si existe en la propia, es un reintento.
export function findExisting(db, table, id, orgId) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!row) return null;
  if (row.org_id !== orgId) throw new HttpError(409, 'El identificador ya está en uso.');
  return row;
}

// Checklist en terreno por cargo: lista de cargos (ids) que lo hacen; vacía = todos.
export const templateCargos = (v) => { try { const a = JSON.parse(v ?? '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; } };
// Prevención y administración hacen cualquier checklist; el resto, los de su cargo (o los que no tienen cargos).
export const canDoTemplate = (user, cargos) => !cargos.length || user.role === 'prevencionista' || user.role === 'admin_org' || cargos.includes(user.cargo_id);
