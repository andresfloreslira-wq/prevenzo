// Crea la cuenta de administración de la plataforma. Uso:
//   npm run superadmin -- --email tu@correo.cl --name "Tu Nombre"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { ensureSuperadmin } from './lib/platform.js';

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) args[argv[i]?.replace(/^--/, '')] = argv[i + 1];
if (!args.email?.includes('@')) {
  process.stdout.write('Uso: npm run superadmin -- --email tu@correo.cl --name "Tu Nombre"\n');
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data'));
const db = openDb(path.join(dataDir, 'hseq.db'));
const pass = ensureSuperadmin(db, { email: args.email, name: args.name ?? 'Administración' });
if (!pass) {
  process.stdout.write('Ese correo ya existía: quedó marcado como administración de la plataforma.\n');
} else {
  const file = path.join(dataDir, 'credenciales-superadmin.txt');
  fs.writeFileSync(file, `Correo: ${args.email.trim().toLowerCase()}\nContraseña: ${pass}\nCámbiala al entrar.\n`, { mode: 0o600 });
  process.stdout.write(`Cuenta creada. Contraseña en: ${file}\n`);
}
