// Crea cargos de terreno en una empresa (y, si se pide, los habilita en un checklist). Uso, con el usuario de la app:
//   HSEQ_DATA=/ruta/datos node server/add-cargo.js --org "B&M" --name "Técnico" --name "Conductor" --checklist "AUTOCHEQUEO"
// Si el cargo ya existe no se duplica. Permisos: lo mínimo para terreno (ver su panel, hacer checklists, reportar y ver hallazgos, ver charlas).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createCargo } from './lib/cargos.js';

const FIELD_PERMS = ['dashboard.read', 'findings.read', 'findings.create', 'charlas.read', 'inspections.read', 'inspections.write'];
const args = { name: [] };
for (let i = 2; i < process.argv.length; i += 2) {
  const k = process.argv[i]?.replace(/^--/, '');
  const v = process.argv[i + 1];
  if (!k || v === undefined) continue;
  if (k === 'name') args.name.push(v); else args[k] = v;
}
if (!args.org || !args.name.length) {
  process.stdout.write('Uso: node server/add-cargo.js --org "Empresa" --name "Cargo" [--name "Otro cargo"] [--checklist "parte del nombre"]\n');
  process.exit(1);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb(path.join(path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data')), 'hseq.db'));
const orgs = db.prepare('SELECT id, name FROM organizations WHERE name LIKE ?').all(`%${args.org}%`);
if (orgs.length !== 1) {
  process.stdout.write(orgs.length ? `Hay ${orgs.length} empresas que calzan con "${args.org}": ${orgs.map((o) => o.name).join(' | ')}. Sé más específico.\n` : `No hay ninguna empresa que calce con "${args.org}".\n`);
  process.exit(1);
}
const org = orgs[0];
const ids = [];
for (const name of args.name) {
  const found = db.prepare('SELECT id FROM job_profiles WHERE org_id = ? AND name = ?').get(org.id, name);
  if (found) { ids.push(found.id); process.stdout.write(`• El cargo «${name}» ya existía en ${org.name}.\n`); continue; }
  const c = createCargo(db, org.id, { name, description: 'Terreno: hace los checklists asignados a su cargo y reporta hallazgos.', perms: FIELD_PERMS, base_role: 'supervisor' });
  ids.push(c.id);
  process.stdout.write(`✔ Cargo «${name}» creado en ${org.name}.\n`);
}
if (args.checklist) {
  const list = db.prepare('SELECT id, name, cargos FROM templates WHERE org_id = ? AND COALESCE(archived, 0) = 0 AND name LIKE ?').all(org.id, `%${args.checklist}%`);
  if (list.length !== 1) process.stdout.write(`No se tocó ningún checklist: ${list.length} calzan con "${args.checklist}".\n`);
  else {
    let cur = [];
    try { cur = JSON.parse(list[0].cargos ?? '[]') ?? []; } catch { cur = []; }
    // Sin cargos asignados el checklist ya lo puede hacer cualquiera: no se restringe.
    if (!cur.length) process.stdout.write(`• El checklist «${list[0].name}» no tiene cargos asignados: ya lo puede hacer cualquiera.\n`);
    else {
      db.prepare('UPDATE templates SET cargos = ? WHERE id = ?').run(JSON.stringify([...new Set([...cur, ...ids])]), list[0].id);
      process.stdout.write(`✔ Checklist «${list[0].name}»: ahora también lo hacen ${args.name.join(' y ')}.\n`);
    }
  }
}
