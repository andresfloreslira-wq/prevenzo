import { normTitle, parseTitles } from '../lib/people.js';
import { randomUUID } from 'node:crypto';
import { sendWelcome } from '../lib/accounts.js';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { bool, email as emailField, int, list, oneOf, password as passwordField, str, uuid } from '../lib/validate.js';
import { can } from '../lib/rules.js';
import { generatePassword, hashPassword } from '../lib/security.js';
import { IMAGE_TYPES, decodeDataUrl } from '../lib/uploads.js';
import { getPolicies, getSettings, scopeClause } from '../lib/queries.js';
import { userProfile } from '../lib/user-profile.js';
import { itemUsage } from '../lib/bodega.js';
import { ensureStandardCargos, resolveAccess, withinMandante } from '../lib/cargos.js';
import { importUsers, parseUsersSheet, reviewUsers } from '../lib/user-import.js';
import { XLSX_MIME } from '../lib/xlsx.js';

const ROLES = ['admin_org', 'prevencionista', 'supervisor', 'gerencia', 'mandante'];
const MAX_LOGO_BYTES = 500 * 1024;

function loadUser(ctx, id) {
  const user = ctx.db.prepare('SELECT id, email, full_name, role, active FROM users WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!user) throw new HttpError(404, 'El usuario no existe.');
  return user;
}

// Coordenadas de la obra (centro del mapa de riesgo). Ambas o ninguna.
function siteCoords(b, current = { lat: null, lon: null }) {
  if (b.lat === undefined && b.lon === undefined) return current;
  const blank = (v) => v === null || v === '' || v === undefined;
  if (blank(b.lat) && blank(b.lon)) return { lat: null, lon: null };
  const lat = Number(b.lat);
  const lon = Number(b.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    throw new HttpError(400, 'Las coordenadas de la obra no son válidas.');
  }
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

const uniqueName = (fn) => {
  try {
    return fn();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, 'Ya existe un registro con ese nombre.');
    throw err;
  }
};

// Cargos para un documento: lista de textos (sin repetidos); vacía = se pide a todos.
function titlesField(v) {
  if (!Array.isArray(v)) throw new HttpError(400, 'Los cargos no son válidos.');
  const out = new Map();
  for (const t of v.slice(0, 60)) { const x = String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 120); if (x) out.set(normTitle(x), x); }
  return out.size ? JSON.stringify([...out.values()]) : null;
}

export default function register(router) {
  // ───────────── Obras ─────────────
  router.add('GET', '/api/sites', { perm: 'dashboard.read' }, (ctx) => {
    const scope = scopeClause(ctx, 's.id');
    const sites = ctx.db
      .prepare(`SELECT s.id, s.name, s.client_name, s.address, s.lat, s.lon, s.active FROM sites s WHERE s.org_id = ?${scope.sql} ORDER BY s.active DESC, s.name`)
      .all(ctx.user.org_id, ...scope.params)
      .map((s) => ({ ...s, active: Boolean(s.active) }));
    return { sites };
  });

  router.add('POST', '/api/sites', { perm: 'config.write' }, (ctx) => {
    const cap = ctx.db.prepare('SELECT max_sites FROM organizations WHERE id = ?').get(ctx.user.org_id).max_sites;
    const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM sites WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
    if (cap && used >= cap) throw new HttpError(409, `Tu plan permite ${cap} obra(s) activa(s). Desactiva una o pide ampliar el plan.`);
    const id = randomUUID();
    const { lat, lon } = siteCoords(ctx.body);
    uniqueName(() => ctx.db.prepare('INSERT INTO sites (id, org_id, name, client_name, address, lat, lon) VALUES (?,?,?,?,?,?,?)').run(
      id, ctx.user.org_id, str(ctx.body.name, 'El nombre', { max: 160 }),
      str(ctx.body.client_name, 'El mandante', { max: 160, optional: true }), str(ctx.body.address, 'La dirección', { max: 240, optional: true }),
      lat, lon,
    ));
    return new Reply(201, { id });
  });

  router.add('PATCH', '/api/sites/:id', { perm: 'config.write' }, (ctx) => {
    const site = ctx.db.prepare('SELECT * FROM sites WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!site) throw new HttpError(404, 'La obra no existe.');
    const b = ctx.body;
    // Reactivar una obra también respeta el límite del plan.
    if (b.active !== undefined && bool(b.active, 'El estado') && !site.active) {
      const cap = ctx.db.prepare('SELECT max_sites FROM organizations WHERE id = ?').get(ctx.user.org_id).max_sites;
      const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM sites WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
      if (cap && used >= cap) throw new HttpError(409, `Tu plan permite ${cap} obra(s) activa(s). Desactiva una o pide ampliar el plan.`);
    }
    const coords = siteCoords(b, { lat: site.lat, lon: site.lon });
    uniqueName(() => ctx.db.prepare('UPDATE sites SET name = ?, client_name = ?, address = ?, lat = ?, lon = ?, active = ? WHERE id = ?').run(
      b.name !== undefined ? str(b.name, 'El nombre', { max: 160 }) : site.name,
      b.client_name !== undefined ? str(b.client_name, 'El mandante', { max: 160, optional: true }) : site.client_name,
      b.address !== undefined ? str(b.address, 'La dirección', { max: 240, optional: true }) : site.address,
      coords.lat, coords.lon,
      b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : site.active, site.id,
    ));
    return { id: site.id };
  });

  // ───────────── Usuarios ─────────────
  router.add('GET', '/api/users', { perm: 'findings.read' }, (ctx) => {
    if (ctx.user.role === 'mandante') return { users: [] };
    const full = ctx.query.full === '1' && can(ctx.user, 'users.admin');
    if (full) ensureStandardCargos(ctx.db, ctx.user.org_id);
    const rows = ctx.db.prepare(`SELECT u.id, u.email, u.full_name, u.role, u.active, u.cargo_id, j.name AS cargo_name FROM users u
      LEFT JOIN job_profiles j ON j.id = u.cargo_id AND j.org_id = u.org_id WHERE u.org_id = ? ORDER BY u.full_name`).all(ctx.user.org_id);
    const users = full
      ? rows.map((u) => ({ ...u, active: Boolean(u.active) }))
      : rows.filter((u) => u.active && u.role !== 'mandante').map((u) => ({ id: u.id, full_name: u.full_name, role: u.role }));
    return { users };
  });

  router.add('POST', '/api/users', { perm: 'users.admin' }, (ctx) => {
    const cap = ctx.db.prepare('SELECT max_users FROM organizations WHERE id = ?').get(ctx.user.org_id).max_users;
    const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
    if (cap && used >= cap) throw new HttpError(409, `Tu plan permite ${cap} usuario(s) activo(s). Desactiva uno o pide ampliar el plan.`);
    const email = emailField(ctx.body.email);
    // Se crea con un cargo ("role:x" o "cargo:id"); se acepta también el rol solo, como antes.
    const acc = resolveAccess(ctx.db, ctx.user.org_id, ctx.body.access ?? `role:${oneOf(ctx.body.role, ROLES, 'El rol')}`);
    const role = acc.role;
    const provided = ctx.body.password ? passwordField(ctx.body.password) : null;
    const temp = provided ?? generatePassword();
    const id = randomUUID();
    try {
      ctx.db.prepare('INSERT INTO users (id, org_id, email, full_name, role, password_hash, must_change_password, cargo_id) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, ctx.user.org_id, email, str(ctx.body.full_name, 'El nombre', { max: 160 }), role, hashPassword(temp), provided ? 0 : 1, acc.cargo_id);
    } catch (err) {
      if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, 'Ya existe un usuario con ese correo.');
      throw err;
    }
    return new Reply(201, { id, temp_password: provided ? null : temp, welcome_email: sendWelcome(ctx.db, id) });
  });

  // Carga masiva desde Excel. «review» no crea nada: muestra qué pasaría con cada fila.
  const sheetRows = (ctx) => parseUsersSheet(decodeDataUrl(ctx.body.data_url, [XLSX_MIME], 'La planilla').buf);
  const publicReview = ({ list, ...rest }) => ({ ...rest, list: list.map(({ _cargo, _phone, ...row }) => row) });
  router.add('POST', '/api/users/import/review', { perm: 'users.admin' }, (ctx) => publicReview(reviewUsers(ctx.db, ctx.user.org_id, sheetRows(ctx))));
  router.add('POST', '/api/users/import', { perm: 'users.admin' }, (ctx) => {
    const b = ctx.body;
    const password = b.password ? passwordField(b.password, 'La contraseña inicial') : null;
    const message = str(b.message, 'El mensaje de bienvenida', { max: 1200 });
    const signature = str(b.signature, 'La firma', { max: 160 });
    return new Reply(201, importUsers(ctx.db, ctx.user.org_id, sheetRows(ctx), { password, message, signature, sendEmail: b.send_email !== false }));
  });

  router.add('PATCH', '/api/users/:id', { perm: 'users.admin' }, (ctx) => {
    const user = loadUser(ctx, ctx.params.id);
    const b = ctx.body;
    if (user.id === ctx.user.id && (b.role !== undefined || b.active !== undefined)) {
      throw new HttpError(400, 'No puedes cambiar tu propio rol ni desactivarte.');
    }
    const role = b.role !== undefined ? oneOf(b.role, ROLES, 'El rol') : user.role;
    // Un mandante (cliente externo) no puede quedar con un cargo que supere los permisos de mandante.
    if (role === 'mandante' && user.role !== 'mandante') {
      const c = ctx.db.prepare('SELECT j.perms_json FROM users u JOIN job_profiles j ON j.id = u.cargo_id WHERE u.id = ?').get(user.id);
      if (c && !withinMandante(JSON.parse(c.perms_json || '[]'))) throw new HttpError(400, 'Quita primero el cargo de este usuario: un mandante solo puede tener permisos de consulta de mandante.');
    }
    const active = b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : user.active;
    // Reactivar un usuario también respeta el límite del plan.
    if (active && !user.active) {
      const cap = ctx.db.prepare('SELECT max_users FROM organizations WHERE id = ?').get(ctx.user.org_id).max_users;
      const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
      if (cap && used >= cap) throw new HttpError(409, `Tu plan permite ${cap} usuario(s) activo(s). Desactiva uno o pide ampliar el plan.`);
    }
    const name = b.full_name !== undefined ? str(b.full_name, 'El nombre', { max: 160 }) : user.full_name;
    let tempPassword = null;
    tx(ctx.db, () => {
      ctx.db.prepare('UPDATE users SET role = ?, active = ?, full_name = ? WHERE id = ?').run(role, active, name, user.id);
      // Cambio de rol a la antigua: pasa al cargo estándar del nuevo tipo.
      if (role !== user.role) ctx.db.prepare('UPDATE users SET cargo_id = ? WHERE id = ?').run(resolveAccess(ctx.db, ctx.user.org_id, `role:${role}`).cargo_id, user.id);
      if (b.reset_password === true) {
        tempPassword = generatePassword();
        ctx.db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(hashPassword(tempPassword), user.id);
      }
      if (!active || b.reset_password === true || role !== user.role) ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
    });
    return { id: user.id, temp_password: tempPassword };
  });

  // Perfil de un usuario: cada uno ve el suyo ("me"); el administrador ve el de todos los de su empresa.
  router.add('GET', '/api/users/:id/profile', {}, (ctx) => {
    const id = ctx.params.id === 'me' ? ctx.user.id : ctx.params.id;
    if (id !== ctx.user.id && !can(ctx.user, 'users.admin')) throw new HttpError(403, 'Solo puedes ver tu propio perfil.');
    const p = userProfile(ctx.db, ctx.user.org_id, id, { today: ctx.today });
    if (!p) throw new HttpError(404, 'El usuario no existe.');
    return { ...p, self: id === ctx.user.id, can_admin: can(ctx.user, 'users.admin') };
  });
  // Vincular el usuario con su ficha de trabajador (para sus documentos, EPP y datos de emergencia).
  router.add('PUT', '/api/users/:id/worker', { perm: 'users.admin' }, (ctx) => {
    const u = ctx.db.prepare('SELECT id FROM users WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!u) throw new HttpError(404, 'El usuario no existe.');
    const wid = ctx.body?.worker_id || null;
    if (wid && !ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ?').get(wid, ctx.user.org_id)) throw new HttpError(400, 'El trabajador no existe.');
    ctx.db.prepare('UPDATE users SET worker_id = ? WHERE id = ?').run(wid, u.id);
    return { ok: true, worker_id: wid };
  });

  router.add('GET', '/api/users/:id/sites', { perm: 'users.admin' }, (ctx) => {
    const user = loadUser(ctx, ctx.params.id);
    return { site_ids: ctx.db.prepare('SELECT site_id FROM site_access WHERE user_id = ?').all(user.id).map((r) => r.site_id) };
  });

  router.add('PUT', '/api/users/:id/sites', { perm: 'users.admin' }, (ctx) => {
    const user = loadUser(ctx, ctx.params.id);
    const ids = list(ctx.body.site_ids, 'Las obras', { max: 200 }).map((id) => uuid(id, 'La obra'));
    for (const id of ids) {
      if (!ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id)) throw new HttpError(400, 'Una obra no existe.');
    }
    tx(ctx.db, () => {
      ctx.db.prepare('DELETE FROM site_access WHERE user_id = ?').run(user.id);
      for (const id of ids) ctx.db.prepare('INSERT INTO site_access (site_id, user_id) VALUES (?,?)').run(id, user.id);
    });
    return { site_ids: ids };
  });

  // ───────────── Configuración ─────────────
  router.add('GET', '/api/config', { perm: 'dashboard.read' }, (ctx) => {
    const orgId = ctx.user.org_id;
    return {
      policies: getPolicies(ctx.db, orgId),
      settings: getSettings(ctx.db, orgId),
      doc_types: ctx.db.prepare('SELECT id, name, expires, required, warn_days, job_titles FROM document_types WHERE org_id = ? AND COALESCE(archived, 0) = 0 ORDER BY rowid').all(orgId)
        .map((t) => ({ ...t, expires: Boolean(t.expires), required: Boolean(t.required), job_titles: parseTitles(t.job_titles) })),
      // Cargos que figuran en las fichas de los trabajadores (para pedir documentos por cargo).
      job_titles: [...new Map(ctx.db.prepare("SELECT job_title FROM workers WHERE org_id = ? AND TRIM(COALESCE(job_title,'')) <> '' ORDER BY job_title").all(orgId).map((w) => [normTitle(w.job_title), w.job_title.trim()])).values()],
      epp_items: ctx.db.prepare('SELECT id, name FROM epp_items WHERE org_id = ? AND COALESCE(archived, 0) = 0 ORDER BY name').all(orgId),
    };
  });

  router.add('PUT', '/api/config/policies', { perm: 'config.write' }, (ctx) => {
    const values = { critico: int(ctx.body.critico, 'El plazo crítico', { min: 0, max: 365 }), grave: int(ctx.body.grave, 'El plazo grave', { min: 0, max: 365 }), leve: int(ctx.body.leve, 'El plazo leve', { min: 0, max: 365 }) };
    tx(ctx.db, () => {
      for (const [level, days] of Object.entries(values)) {
        ctx.db.prepare('INSERT INTO severity_policies (org_id, level, due_days) VALUES (?,?,?) ON CONFLICT (org_id, level) DO UPDATE SET due_days = excluded.due_days').run(ctx.user.org_id, level, days);
      }
    });
    return values;
  });

  router.add('PUT', '/api/config/settings', { perm: 'config.write' }, (ctx) => {
    const values = { target_inspections: int(ctx.body.target_inspections, 'La meta de inspecciones', { min: 0, max: 10000 }), target_charlas: int(ctx.body.target_charlas, 'La meta de charlas', { min: 0, max: 10000 }) };
    tx(ctx.db, () => {
      for (const [key, value] of Object.entries(values)) {
        ctx.db.prepare('INSERT INTO settings (org_id, key, value) VALUES (?,?,?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value').run(ctx.user.org_id, key, String(value));
      }
    });
    return values;
  });

  router.add('POST', '/api/config/doc-types', { perm: 'config.write' }, (ctx) => {
    const old = ctx.db.prepare('SELECT id FROM document_types WHERE org_id = ? AND lower(name) = lower(?) AND archived = 1').get(ctx.user.org_id, String(ctx.body.name ?? '').trim());
    if (old) { // estaba dado de baja: se reactiva con sus documentos
      ctx.db.prepare('UPDATE document_types SET archived = 0, required = ?, warn_days = ? WHERE id = ?').run(bool(ctx.body.required) === false ? 0 : 1, int(ctx.body.warn_days ?? 30, 'Los días de aviso', { min: 0, max: 365 }), old.id);
      return { id: old.id, restored: true };
    }
    const id = randomUUID();
    uniqueName(() => ctx.db.prepare('INSERT INTO document_types (id, org_id, name, expires, required, warn_days) VALUES (?,?,?,?,?,?)').run(
      id, ctx.user.org_id, str(ctx.body.name, 'El nombre', { max: 120 }), bool(ctx.body.expires) === false ? 0 : 1,
      bool(ctx.body.required) === false ? 0 : 1, int(ctx.body.warn_days ?? 30, 'Los días de aviso', { min: 0, max: 365 }),
    ));
    return new Reply(201, { id });
  });

  router.add('PATCH', '/api/config/doc-types/:id', { perm: 'config.write' }, (ctx) => {
    const type = ctx.db.prepare('SELECT * FROM document_types WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!type) throw new HttpError(404, 'El tipo de documento no existe.');
    const b = ctx.body;
    uniqueName(() => ctx.db.prepare('UPDATE document_types SET name = ?, expires = ?, required = ?, warn_days = ?, job_titles = ? WHERE id = ?').run(
      b.name !== undefined ? str(b.name, 'El nombre', { max: 120 }) : type.name,
      b.expires !== undefined ? (bool(b.expires, 'Vence') ? 1 : 0) : type.expires,
      b.required !== undefined ? (bool(b.required, 'Obligatorio') ? 1 : 0) : type.required,
      b.warn_days !== undefined ? int(b.warn_days, 'Los días de aviso', { min: 0, max: 365 }) : type.warn_days,
      b.job_titles !== undefined ? titlesField(b.job_titles) : type.job_titles, type.id,
    ));
    return { id: type.id };
  });

  // Eliminar un tipo de documento: sin documentos cargados se borra; con documentos se da de baja
  // (deja de pedirse y de aparecer al cargar, pero lo ya subido se conserva en cada ficha).
  router.add('DELETE', '/api/config/doc-types/:id', { perm: 'config.write' }, (ctx) => {
    const type = ctx.db.prepare('SELECT id FROM document_types WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!type) throw new HttpError(404, 'El tipo de documento no existe.');
    const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_documents WHERE type_id = ?').get(type.id).n
      + (ctx.db.prepare("SELECT COUNT(*) AS n FROM trash WHERE org_id = ? AND snapshot_json LIKE ?").get(ctx.user.org_id, `%${type.id}%`)?.n ?? 0);
    if (used) {
      ctx.db.prepare('UPDATE document_types SET archived = 1, required = 0 WHERE id = ?').run(type.id);
      return { archived: true, documents: used };
    }
    ctx.db.prepare('DELETE FROM document_types WHERE id = ?').run(type.id);
    return { deleted: true };
  });

  // Elementos de EPP desde Configuración: renombrar y eliminar (con historial se dan de baja, igual que en Bodega).
  router.add('PATCH', '/api/config/epp-items/:id', { perm: 'config.write' }, (ctx) => {
    const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!it) throw new HttpError(404, 'El elemento no existe.');
    const name = str(ctx.body.name, 'El nombre', { max: 120 });
    if (ctx.db.prepare('SELECT 1 FROM epp_items WHERE org_id = ? AND lower(name) = lower(?) AND id <> ?').get(ctx.user.org_id, name, it.id)) throw new HttpError(409, 'Ya existe otro elemento con ese nombre.');
    ctx.db.prepare('UPDATE epp_items SET name = ? WHERE id = ?').run(name, it.id);
    return { id: it.id };
  });
  router.add('DELETE', '/api/config/epp-items/:id', { perm: 'config.write' }, (ctx) => {
    const it = ctx.db.prepare('SELECT id FROM epp_items WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!it) throw new HttpError(404, 'El elemento no existe.');
    const u = itemUsage(ctx.db, ctx.user.org_id, it.id);
    if (u.deliveries || u.moves || u.trash) { ctx.db.prepare('UPDATE epp_items SET archived = 1 WHERE id = ?').run(it.id); return { archived: true, ...u }; }
    ctx.db.prepare('DELETE FROM epp_items WHERE id = ?').run(it.id);
    return { deleted: true };
  });

  router.add('POST', '/api/config/epp-items', { perm: 'config.write' }, (ctx) => {
    const back = ctx.db.prepare('SELECT id FROM epp_items WHERE org_id = ? AND lower(name) = lower(?) AND archived = 1').get(ctx.user.org_id, String(ctx.body.name ?? '').trim());
    if (back) { ctx.db.prepare('UPDATE epp_items SET archived = 0 WHERE id = ?').run(back.id); return { id: back.id, restored: true }; }
    const id = randomUUID();
    uniqueName(() => ctx.db.prepare('INSERT INTO epp_items (id, org_id, name) VALUES (?,?,?)').run(id, ctx.user.org_id, str(ctx.body.name, 'El nombre', { max: 120 })));
    return new Reply(201, { id });
  });

  // Logo del cliente de una obra (sale en sus informes, actas y registros impresos).
  router.add('PUT', '/api/sites/:id/logo', { perm: 'config.write' }, (ctx) => {
    const site = ctx.db.prepare('SELECT id FROM sites WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!site) throw new HttpError(404, 'La obra no existe.');
    if (ctx.body.data_url) decodeDataUrl(ctx.body.data_url, IMAGE_TYPES, 'El logo', MAX_LOGO_BYTES);
    ctx.db.prepare('UPDATE sites SET logo_data = ? WHERE id = ?').run(ctx.body.data_url || null, site.id);
    return { ok: true };
  });

  router.add('PUT', '/api/config/logo', { perm: 'config.write' }, (ctx) => {
    if (ctx.body.data_url === null) {
      ctx.db.prepare('UPDATE organizations SET logo_data = NULL WHERE id = ?').run(ctx.user.org_id);
      return { ok: true };
    }
    decodeDataUrl(ctx.body.data_url, IMAGE_TYPES, 'El logo', MAX_LOGO_BYTES);
    ctx.db.prepare('UPDATE organizations SET logo_data = ? WHERE id = ?').run(ctx.body.data_url, ctx.user.org_id);
    return { ok: true };
  });
}
