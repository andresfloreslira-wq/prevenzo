// Crea tu organización real y su primer administrador. Uso:
//   npm run init-org -- --org "Mi Empresa SpA" --rut 76123456-7 --email yo@miempresa.cl --name "Mi Nombre"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openDb, tx } from './db.js';
import { bootstrapOrg } from './bootstrap.js';
import { generatePassword, hashPassword } from './lib/security.js';
import { isValidRut, normalizeRut } from './lib/rut.js';

const USAGE = 'Uso: npm run init-org -- --org "Empresa SpA" --rut 76123456-7 --email correo@empresa.cl --name "Tu Nombre"\n';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i]?.startsWith('--')) return null;
    out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const rut = normalizeRut(args?.rut);
if (!args?.org || !rut || !isValidRut(rut) || !args.email?.includes('@') || !args.name) {
  process.stdout.write(`Faltan datos o el RUT no es válido.\n${USAGE}`);
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data'));
const db = openDb(path.join(dataDir, 'hseq.db'));

if (db.prepare('SELECT 1 FROM organizations WHERE rut = ?').get(rut)) {
  process.stdout.write('Ya existe una organización con ese RUT.\n');
  process.exit(1);
}

const password = process.env.HSEQ_ADMIN_PASSWORD ?? generatePassword();
tx(db, () => {
  const orgId = randomUUID();
  db.prepare('INSERT INTO organizations (id, name, rut) VALUES (?,?,?)').run(orgId, args.org.trim(), rut);
  bootstrapOrg(db, orgId);
  db.prepare("INSERT INTO users (id, org_id, email, full_name, role, password_hash) VALUES (?,?,?,?,'admin_org',?)")
    .run(randomUUID(), orgId, args.email.trim().toLowerCase(), args.name.trim(), hashPassword(password));
});

const file = path.join(dataDir, 'credenciales-admin.txt');
fs.writeFileSync(file, `Correo: ${args.email.trim().toLowerCase()}\nContraseña: ${password}\nCámbiala al entrar por primera vez.\n`);
process.stdout.write(`Organización creada. Tus credenciales están en: ${file}\n`);
