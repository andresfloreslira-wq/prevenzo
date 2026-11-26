// Deja en una empresa solo el cargo Administrador: elimina los demás y pasa a sus usuarios a Administrador.
// Sin --aplicar solo muestra lo que haría. Uso, con el usuario de la app:
//   HSEQ_DATA=/ruta/datos node server/purge-cargos.js --org "B&M"            (revisión, no cambia nada)
//   HSEQ_DATA=/ruta/datos node server/purge-cargos.js --org "B&M" --aplicar  (elimina; no se puede deshacer)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, tx } from './db.js';
import { deleteCargo, ensureStandardCargos } from './lib/cargos.js';

const argv = process.argv.slice(2);
const apply = argv.includes('--aplicar');
const orgArg = argv[argv.indexOf('--org') + 1];
const out = (s) => process.stdout.write(`${s}\n`);
if (!argv.includes('--org') || !orgArg) { out('Uso: node server/purge-cargos.js --org "Empresa" [--aplicar]'); process.exit(1); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb(path.join(path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data')), 'hseq.db'));
const orgs = db.prepare('SELECT id, name FROM organizations WHERE name LIKE ?').all(`%${orgArg}%`);
if (orgs.length !== 1) { out(orgs.length ? `Hay ${orgs.length} empresas que calzan con "${orgArg}": ${orgs.map((o) => o.name).join(' | ')}.` : `Ninguna empresa calza con "${orgArg}".`); process.exit(1); }
const org = orgs[0];
if (apply) ensureStandardCargos(db, org.id); // si no, los cargos de fábrica se volverían a crear solos más adelante

const cargos = db.prepare('SELECT id, name, base_role, std_perms FROM job_profiles WHERE org_id = ? ORDER BY name').all(org.id);
const admins = cargos.filter((c) => c.base_role === 'admin_org' && c.std_perms === 1);
if (admins.length !== 1) { out(`No se hizo nada: se esperaba un cargo Administrador de fábrica en ${org.name} y hay ${admins.length}. Cargos: ${cargos.map((c) => c.name).join(', ') || '(ninguno todavía)'}.`); process.exit(1); }
const admin = admins[0];
const rest = cargos.filter((c) => c.id !== admin.id);
const usersOf = (id) => db.prepare('SELECT full_name, email FROM users WHERE org_id = ? AND cargo_id = ? ORDER BY full_name').all(org.id, id);

out(`${org.name}: se conserva «${admin.name}» (${usersOf(admin.id).length} usuario(s)).`);
if (!rest.length) { out('No hay otros cargos que eliminar.'); process.exit(0); }
const plan = rest.map((c) => ({ c, us: usersOf(c.id) }));
const moving = plan.reduce((n, x) => n + x.us.length, 0);
const report = () => { for (const { c, us } of plan) out(`${apply ? '✔ Eliminado' : '• Se eliminaría'} «${c.name}»${us.length ? ` · ${us.length} usuario(s) ${apply ? 'pasaron' : 'pasarían'} a Administrador: ${us.map((u) => `${u.full_name} <${u.email}>`).join(', ')}` : ' · sin usuarios'}`); };
if (!apply) {
  report();
  if (moving) out(`\nOJO: ${moving} usuario(s) quedarían como Administrador, con acceso total a ${org.name}.`);
  out('\nNo se cambió nada. Para eliminar, repite el comando agregando --aplicar (no se puede deshacer).');
  process.exit(0);
}
tx(db, () => {
  const gone = new Set(rest.map((c) => c.id));
  for (const c of rest) deleteCargo(db, org.id, c.id, { moveTo: admin.id });
  // Los checklists asignados a cargos eliminados quedan sin esos cargos (sin ninguno = lo puede hacer cualquiera).
  for (const t of db.prepare('SELECT id, cargos FROM templates WHERE org_id = ? AND cargos IS NOT NULL').all(org.id)) {
    let cur = [];
    try { cur = JSON.parse(t.cargos) ?? []; } catch { cur = []; }
    const next = cur.filter((id) => !gone.has(id));
    if (next.length !== cur.length) db.prepare('UPDATE templates SET cargos = ? WHERE id = ?').run(next.length ? JSON.stringify(next) : null, t.id);
  }
});
report();
out(`\nListo: en ${org.name} queda solo el cargo «${admin.name}».`);
