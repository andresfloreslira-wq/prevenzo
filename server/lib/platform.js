// Administración de la plataforma: la cuenta superadmin y la creación de empresas.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { tx } from '../db.js';
import { bootstrapOrg } from '../bootstrap.js';
import { generatePassword, hashPassword } from './security.js';

export const PLATFORM_RUT = 'plataforma';

// Crea (una sola vez) la organización de la plataforma y la cuenta superadmin.
// Devuelve la contraseña generada, o null si la cuenta ya existía.
export function ensureSuperadmin(db, { email, name = 'Administración', password = null, platformName = 'AFL Solutions' }) {
  const mail = String(email).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(mail);
  if (existing) {
    db.prepare('INSERT OR IGNORE INTO platform_admins (user_id) VALUES (?)').run(existing.id);
    return null;
  }
  const pass = password ?? generatePassword(16);
  tx(db, () => {
    let org = db.prepare('SELECT id FROM organizations WHERE is_platform = 1').get();
    if (!org) {
      org = { id: randomUUID() };
      db.prepare("INSERT INTO organizations (id, name, rut, is_platform, modules) VALUES (?,?,?,1,'[]')").run(org.id, platformName, PLATFORM_RUT);
    }
    const id = randomUUID();
    db.prepare("INSERT INTO users (id, org_id, email, full_name, role, password_hash) VALUES (?,?,?,?,'admin_org',?)").run(id, org.id, mail, name, hashPassword(pass));
    db.prepare('INSERT INTO platform_admins (user_id) VALUES (?)').run(id);
  });
  return pass;
}

// Al arrancar el servidor: si HSEQ_SUPERADMIN_EMAIL está definido y la cuenta no existe, la crea
// y deja la contraseña en un archivo dentro de la carpeta de datos (no se muestra en la consola).
export function bootstrapFromEnv(db, dataDir, env = process.env) {
  if (!env.HSEQ_SUPERADMIN_EMAIL) return null;
  const pass = ensureSuperadmin(db, { email: env.HSEQ_SUPERADMIN_EMAIL, name: env.HSEQ_SUPERADMIN_NAME || 'Administración', password: env.HSEQ_SUPERADMIN_PASSWORD || null });
  if (!pass || env.HSEQ_SUPERADMIN_PASSWORD) return null;
  const file = path.join(dataDir, 'credenciales-superadmin.txt');
  fs.writeFileSync(file, `Acceso de administración de la plataforma\nCorreo: ${env.HSEQ_SUPERADMIN_EMAIL.trim().toLowerCase()}\nContraseña: ${pass}\n\nEntra y cámbiala en Configuración → Mi cuenta. Luego borra este archivo.\n`, { mode: 0o600 });
  return file;
}

// Empresa nueva lista para usar: catálogos por defecto y su primer administrador.
export function createCompany(db, { name, rut, adminEmail, adminName, plan = 'pyme', modules = null, maxSites = null, maxUsers = null, contactEmail = null, notes = null }) {
  const password = generatePassword();
  const ids = tx(db, () => {
    const orgId = randomUUID();
    db.prepare(`INSERT INTO organizations (id, name, rut, plan, modules, max_sites, max_users, contact_email, notes) VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(orgId, name, rut, plan, modules ? JSON.stringify(modules) : null, maxSites, maxUsers, contactEmail, notes);
    bootstrapOrg(db, orgId);
    const userId = randomUUID();
    db.prepare("INSERT INTO users (id, org_id, email, full_name, role, password_hash, must_change_password) VALUES (?,?,?,?,'admin_org',?,1)").run(userId, orgId, adminEmail, adminName, hashPassword(password));
    return { orgId, userId };
  });
  return { ...ids, password };
}

// Tamaño en disco de una carpeta (bytes).
export function dirSize(dir) {
  let total = 0;
  let stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else try { total += fs.statSync(p).size; } catch { /* archivo movido: se ignora */ }
    }
  }
  stack = null;
  return total;
}
