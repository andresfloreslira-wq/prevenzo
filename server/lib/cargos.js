// Cargos: perfiles de acceso de cada empresa. Todo usuario tiene un cargo.
// Cada empresa parte con 5 cargos estándar (Administrador, Prevencionista, Supervisor, Gerencia, Mandante),
// que el administrador puede editar o eliminar, y crea los suyos (p. ej. "Bodega", "RRHH").
// Por dentro, cada cargo tiene un "tipo de cuenta" (users.role): define qué avisos recibe la persona y,
// si es mandante (cliente externo), que solo vea sus obras y nunca supere los permisos de consulta.
import { randomUUID } from 'node:crypto';
import { HttpError } from './http.js';
import { ALL_PERMISSIONS, PERMISSIONS } from './rules.js';
import { str } from './validate.js';

export const STANDARD_ROLES = ['admin_org', 'prevencionista', 'supervisor', 'gerencia', 'mandante'];
export const BASE_ROLES = {
  admin_org: 'Administrador', prevencionista: 'Prevencionista', supervisor: 'Supervisor', gerencia: 'Gerencia', mandante: 'Mandante (cliente externo)',
};
const STD_DESC = {
  admin_org: 'Acceso total: usuarios, cargos, configuración y todos los módulos.',
  prevencionista: 'Gestión completa de prevención: hallazgos, charlas, permisos, accidentes, personas.',
  supervisor: 'Terreno: reporta hallazgos, charlas y AST; entrega EPP.',
  gerencia: 'Consulta de indicadores e informes.',
  mandante: 'Cliente externo: solo consulta sus obras.',
};

const parse = (json) => {
  try {
    const v = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

// Permisos efectivos a partir del JSON del cargo (null si no tiene cargo o sigue los estándar → los del rol).
// Un mandante (cliente externo) nunca supera los permisos de mandante, aunque el cargo diga otra cosa.
export function cargoPermsOf(permsJson, role) {
  if (permsJson === null || permsJson === undefined) return PERMISSIONS[role] ?? [];
  const perms = parse(permsJson).filter((p) => ALL_PERMISSIONS.includes(p));
  return role === 'mandante' ? perms.filter((p) => PERMISSIONS.mandante.includes(p)) : perms;
}

export const withinMandante = (perms) => perms.every((p) => PERMISSIONS.mandante.includes(p));

// Valida la lista de permisos de un cargo (sin repetidos, en el orden del catálogo).
export function permsField(v) {
  if (!Array.isArray(v)) throw new HttpError(400, 'Los permisos del cargo no son válidos.');
  const unknown = v.filter((p) => typeof p !== 'string' || !ALL_PERMISSIONS.includes(p));
  if (unknown.length) throw new HttpError(400, `Permiso desconocido: ${String(unknown[0]).slice(0, 60)}.`);
  if (!v.length) throw new HttpError(400, 'Elige al menos un permiso para el cargo.');
  return ALL_PERMISSIONS.filter((p) => v.includes(p));
}

const COUNTS = `(SELECT COUNT(*) FROM users u WHERE u.cargo_id = j.id AND u.org_id = j.org_id) AS users_count,
  (SELECT COUNT(*) FROM users u WHERE u.cargo_id = j.id AND u.org_id = j.org_id AND u.role = 'mandante') AS mandantes_count`;
// Tipo de cuenta; los cargos antiguos sin tipo se deducen (si lo tiene un mandante, es de mandante).
const baseOf = (r) => (BASE_ROLES[r.base_role] ? r.base_role : r.mandantes_count ? 'mandante' : 'supervisor');
const row = (r) => {
  const base_role = baseOf(r);
  const standard = Boolean(r.std_perms);
  return {
    id: r.id, name: r.name, description: r.description ?? '', base_role, standard,
    perms: standard ? [...(PERMISSIONS[base_role] ?? [])] : parse(r.perms_json),
    users_count: r.users_count ?? 0,
  };
};

// Una vez por empresa: crea los 5 cargos estándar y deja a cada usuario sin cargo en el de su rol.
// Después el administrador puede editarlos o eliminarlos y no se vuelven a crear.
export function ensureStandardCargos(db, orgId) {
  const org = db.prepare('SELECT cargos_seeded FROM organizations WHERE id = ?').get(orgId);
  if (!org) return;
  if (org.cargos_seeded) {
    // Usuarios nuevos sin cargo (p. ej. creados desde la plataforma): al cargo estándar de su tipo, si aún existe.
    db.prepare(`UPDATE users SET cargo_id = (SELECT j.id FROM job_profiles j WHERE j.org_id = users.org_id AND j.base_role = users.role AND j.std_perms = 1 ORDER BY j.created_at LIMIT 1)
      WHERE org_id = ? AND cargo_id IS NULL`).run(orgId);
    return;
  }
  for (const role of STANDARD_ROLES) {
    const name = BASE_ROLES[role].replace(' (cliente externo)', '');
    let c = db.prepare('SELECT id FROM job_profiles WHERE org_id = ? AND lower(name) = lower(?)').get(orgId, name);
    if (!c) {
      c = { id: randomUUID() };
      db.prepare("INSERT INTO job_profiles (id, org_id, name, description, perms_json, base_role, std_perms) VALUES (?,?,?,?,'[]',?,1)").run(c.id, orgId, name, STD_DESC[role], role);
    }
    db.prepare('UPDATE users SET cargo_id = ? WHERE org_id = ? AND role = ? AND cargo_id IS NULL').run(c.id, orgId, role);
  }
  db.prepare('UPDATE organizations SET cargos_seeded = 1 WHERE id = ?').run(orgId);
}

export function listCargos(db, orgId) {
  ensureStandardCargos(db, orgId);
  const order = `CASE j.base_role ${STANDARD_ROLES.map((r, i) => `WHEN '${r}' THEN ${i}`).join(' ')} ELSE 9 END`;
  return db.prepare(`SELECT j.*, ${COUNTS} FROM job_profiles j WHERE j.org_id = ? ORDER BY j.std_perms DESC, ${order}, j.name COLLATE NOCASE`).all(orgId).map(row);
}

export function getCargo(db, orgId, id) {
  const r = db.prepare(`SELECT j.*, ${COUNTS} FROM job_profiles j WHERE j.id = ? AND j.org_id = ?`).get(String(id ?? ''), orgId);
  if (!r) throw new HttpError(404, 'El cargo no existe.');
  return row(r);
}

const unique = (fn) => {
  try {
    return fn();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, 'Ya existe un cargo con ese nombre.');
    throw err;
  }
};

export function cargoFields(body) {
  const f = {
    name: str(body?.name, 'El nombre del cargo', { max: 60 }),
    description: str(body?.description, 'La descripción', { max: 300, optional: true }),
    perms: permsField(body?.perms),
    base_role: BASE_ROLES[body?.base_role] ? body.base_role : body?.audience === 'mandante' ? 'mandante' : 'supervisor',
  };
  if (f.base_role === 'mandante' && !withinMandante(f.perms)) throw new HttpError(400, 'Un cargo de cliente externo (mandante) solo puede tener permisos de consulta de mandante.');
  return f;
}

export function createCargo(db, orgId, body) {
  ensureStandardCargos(db, orgId);
  const f = cargoFields(body);
  const id = randomUUID();
  unique(() => db.prepare('INSERT INTO job_profiles (id, org_id, name, description, perms_json, base_role, std_perms) VALUES (?,?,?,?,?,?,0)')
    .run(id, orgId, f.name, f.description, JSON.stringify(f.perms), f.base_role));
  return getCargo(db, orgId, id);
}

export function updateCargo(db, orgId, id, body, actor) {
  const current = getCargo(db, orgId, id);
  const f = cargoFields({ name: current.name, description: current.description, perms: current.perms, base_role: current.base_role, ...body });
  const mandantes = db.prepare("SELECT COUNT(*) AS n FROM users WHERE cargo_id = ? AND org_id = ? AND role = 'mandante'").get(id, orgId).n;
  // Mientras lo tenga un mandante y no se cambie a interno, no puede superar los permisos de mandante.
  if (mandantes && f.base_role === current.base_role && !withinMandante(f.perms)) throw new HttpError(400, 'Este cargo lo tiene un mandante (cliente externo): solo puede incluir permisos de consulta de mandante.');
  if (actor?.cargo_id === id && !f.perms.includes('users.admin')) throw new HttpError(400, 'No puedes quitar "Administrar usuarios y cargos" del cargo que tú mismo tienes.');
  if (actor?.cargo_id === id && f.base_role !== current.base_role) throw new HttpError(400, 'No puedes cambiar el tipo de cuenta del cargo que tú mismo tienes.');
  // Si los permisos no cambian, un cargo estándar sigue al día con los permisos de su tipo.
  const same = f.base_role === current.base_role && f.perms.join() === current.perms.join();
  const std = current.standard && same ? 1 : 0;
  unique(() => db.prepare("UPDATE job_profiles SET name = ?, description = ?, perms_json = ?, base_role = ?, std_perms = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND org_id = ?")
    .run(f.name, f.description, JSON.stringify(f.perms), f.base_role, std, id, orgId));
  if (f.base_role !== current.base_role) {
    // Cambió el tipo de cuenta: quienes lo tienen pasan a ese tipo y vuelven a entrar.
    const ids = db.prepare('SELECT id FROM users WHERE cargo_id = ? AND org_id = ?').all(id, orgId).map((u) => u.id);
    for (const uid of ids) {
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(f.base_role, uid);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
    }
  }
  return getCargo(db, orgId, id);
}

// Eliminar: si alguien lo tiene, se pasa a otro cargo (move_to). Con force (antiguo) quedan con los permisos de su tipo.
export function deleteCargo(db, orgId, id, { force = false, moveTo = null, actor } = {}) {
  const current = getCargo(db, orgId, id);
  if (actor?.cargo_id === id) throw new HttpError(400, 'No puedes eliminar el cargo que tú mismo tienes.');
  let moved = 0;
  if (current.users_count) {
    if (moveTo) {
      if (moveTo === id) throw new HttpError(400, 'Elige otro cargo para sus usuarios.');
      const to = getCargo(db, orgId, moveTo);
      const ids = db.prepare('SELECT id, role FROM users WHERE cargo_id = ? AND org_id = ?').all(id, orgId);
      for (const u of ids) {
        db.prepare('UPDATE users SET cargo_id = ?, role = ? WHERE id = ?').run(to.id, to.base_role, u.id);
        if (u.role !== to.base_role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
      }
      moved = ids.length;
    } else if (!force) {
      throw new HttpError(409, `El cargo "${current.name}" lo tienen ${current.users_count} usuario(s). Elige a qué cargo pasan.`);
    }
  }
  db.prepare('UPDATE users SET cargo_id = NULL WHERE cargo_id = ? AND org_id = ?').run(id, orgId);
  db.prepare('DELETE FROM job_profiles WHERE id = ? AND org_id = ?').run(id, orgId);
  return { ok: true, unassigned: current.users_count, moved };
}

export function assignCargo(db, orgId, userId, cargoId, actor) {
  const user = db.prepare('SELECT id, role FROM users WHERE id = ? AND org_id = ?').get(String(userId ?? ''), orgId);
  if (!user) throw new HttpError(404, 'El usuario no existe.');
  if (user.id === actor.id) throw new HttpError(400, 'No puedes cambiar tu propio cargo. Pídeselo a otro administrador.');
  if (cargoId === null || cargoId === undefined || cargoId === '') {
    db.prepare('UPDATE users SET cargo_id = NULL WHERE id = ?').run(user.id);
    return { id: user.id, cargo_id: null, cargo_name: null };
  }
  const cargo = getCargo(db, orgId, cargoId);
  if (user.role === 'mandante' && !withinMandante(cargo.perms)) {
    throw new HttpError(400, 'Un mandante (cliente externo) solo puede tener un cargo con permisos de consulta de mandante.');
  }
  db.prepare('UPDATE users SET cargo_id = ? WHERE id = ?').run(cargo.id, user.id);
  return { id: user.id, cargo_id: cargo.id, cargo_name: cargo.name };
}

// Acceso en un solo valor: "cargo:<id>" (o "role:<rol>", que usa el cargo estándar de ese tipo si existe).
// El tipo de cuenta del usuario pasa a ser el del cargo.
export function resolveAccess(db, orgId, access) {
  ensureStandardCargos(db, orgId);
  const [kind, value] = String(access ?? '').split(/:(.*)/s);
  if (kind === 'role' && STANDARD_ROLES.includes(value)) {
    const std = db.prepare('SELECT id, name FROM job_profiles WHERE org_id = ? AND base_role = ? AND std_perms = 1 ORDER BY created_at LIMIT 1').get(orgId, value);
    return { role: value, cargo_id: std?.id ?? null, cargo_name: std?.name ?? null };
  }
  if (kind === 'cargo') {
    const c = getCargo(db, orgId, value);
    return { role: c.base_role, cargo_id: c.id, cargo_name: c.name };
  }
  throw new HttpError(400, 'Elige un cargo de la lista.');
}

export function setAccess(db, orgId, userId, access, actor) {
  const user = db.prepare('SELECT id, role, cargo_id FROM users WHERE id = ? AND org_id = ?').get(String(userId ?? ''), orgId);
  if (!user) throw new HttpError(404, 'El usuario no existe.');
  if (user.id === actor.id) throw new HttpError(400, 'No puedes cambiar tu propio cargo. Pídeselo a otro administrador.');
  const a = resolveAccess(db, orgId, access);
  db.prepare('UPDATE users SET role = ?, cargo_id = ? WHERE id = ?').run(a.role, a.cargo_id, user.id);
  // Si cambió el tipo de cuenta, se cierra su sesión para que entre con lo nuevo.
  if (a.role !== user.role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  return { id: user.id, ...a };
}
