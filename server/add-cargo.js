// Crea cargos de terreno en una empresa (y, si se pide, los habilita en un checklist). Uso, con el usuario de la app:
//   HSEQ_DATA=/ruta/datos node server/add-cargo.js --org "B&M" --name "Técnico" --perfil supervisor --name "Jefe de turno" --checklist "AUTOCHEQUEO"
// Si el cargo ya existe no se duplica. Perfil por defecto: terreno (ver su panel, hacer checklists, reportar y ver hallazgos, ver charlas).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createCargo } from './lib/cargos.js';

import { PERMISSIONS } from './lib/rules.js';

// Perfiles de acceso: «terreno» es lo mínimo; los otros parten de los permisos de fábrica de ese tipo de cuenta.
const FIELD_PERMS = ['dashboard.read', 'findings.read', 'findings.create', 'charlas.read', 'inspections.read', 'inspections.write'];
const PROFILES = {
  terreno: { perms: FIELD_PERMS, base_role: 'supervisor', description: 'Terreno: hace los checklists asignados a su cargo y reporta hallazgos.' },
  supervisor: { perms: PERMISSIONS.supervisor, base_role: 'supervisor', description: 'Supervisión en terreno: hallazgos, charlas y AST, checklists, permisos de trabajo.' },
  prevencionista: { perms: PERMISSIONS.prevencionista, base_role: 'prevencionista', description: 'Gestión completa de prevención (sin administrar usuarios).' },
  gerencia: { perms: PERMISSIONS.gerencia, base_role: 'gerencia', description: 'Consulta de indicadores e informes.' },
};
// --perfil vale para los --name que vienen después de él (por defecto, terreno).
const args = { name: [] };
let profile = 'terreno';
for (let i = 2; i < process.argv.length; i += 2) {
  const k = process.argv[i]?.replace(/^--/, '');
  const v = process.argv[i + 1];
  if (!k || v === undefined) continue;
  if (k === 'perfil') { if (!PROFILES[v]) { process.stdout.write(`Perfil desconocido: ${v}. Usa ${Object.keys(PROFILES).join(', ')}.\n`); process.exit(1); } profile = v; }
  else if (k === 'name') args.name.push({ name: v, profile });
  else args[k] = v;
}
if (!args.org || !args.name.length) {
  process.stdout.write('Uso: node server/add-cargo.js --org "Empresa" [--perfil terreno|supervisor|prevencionista|gerencia] --name "Cargo" [--name "Otro"] [--checklist "parte del nombre"]\n');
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
for (const { name, profile: pf } of args.name) {
  const found = db.prepare('SELECT id FROM job_profiles WHERE org_id = ? AND lower(name) = lower(?)').get(org.id, name);
  if (found) { ids.push(found.id); process.stdout.write(`• El cargo «${name}» ya existía en ${org.name}.\n`); continue; }
  const P = PROFILES[pf];
  const c = createCargo(db, org.id, { name, description: P.description, perms: P.perms, base_role: P.base_role });
  ids.push(c.id);
  process.stdout.write(`✔ Cargo «${name}» creado en ${org.name} (perfil ${pf}).\n`);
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
      process.stdout.write(`✔ Checklist «${list[0].name}»: ahora también lo hacen ${args.name.map((n) => n.name).join(', ')}.\n`);
    }
  }
}
