// Deja lista la AST guiada de una empresa: activa la guía y carga el Word que Prevenzo llena. Uso, con el usuario de la app:
//   HSEQ_DATA=/ruta/datos node server/set-ast-format.js --org "B&M" [--guide alumbrado] [--file ruta/al/formato.docx]
// Sin --file usa el Word del repositorio (server/formats/BM-SGI-HSEQ-F020.docx). Si se repite, el formato anterior queda inactivo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { DOCX_MIME } from './lib/uploads.js';
import { GUIDES } from './lib/ast-guide.js';
import { astTemplate, cleanAstTemplate, saveAstTemplate } from './lib/ast.js';
import { uploadForm } from './routes/forms.js';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) { const k = process.argv[i]?.replace(/^--/, ''); if (k && process.argv[i + 1] !== undefined) args[k] = process.argv[i + 1]; }
const say = (s) => process.stdout.write(`${s}\n`);
if (!args.org) { say('Uso: node server/set-ast-format.js --org "Empresa" [--guide alumbrado] [--file formato.docx]'); process.exit(1); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const guide = GUIDES[args.guide ?? 'alumbrado'];
if (!guide) { say(`Guía desconocida: ${args.guide}. Usa ${Object.keys(GUIDES).join(', ')}.`); process.exit(1); }
const file = path.resolve(args.file ?? path.join(root, 'server/formats/BM-SGI-HSEQ-F020.docx'));
if (!fs.existsSync(file)) { say(`No existe el archivo ${file}.`); process.exit(1); }

const dataDir = path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data'));
const db = openDb(path.join(dataDir, 'hseq.db'));
const orgs = db.prepare('SELECT id, name FROM organizations WHERE name LIKE ?').all(`%${args.org}%`);
if (orgs.length !== 1) {
  say(orgs.length ? `Hay ${orgs.length} empresas que calzan con "${args.org}": ${orgs.map((o) => o.name).join(' | ')}. Sé más específico.` : `No hay ninguna empresa que calce con "${args.org}".`);
  process.exit(1);
}
const org = orgs[0];
const admin = db.prepare("SELECT id, full_name FROM users WHERE org_id = ? AND role = 'admin_org' ORDER BY created_at LIMIT 1").get(org.id);
if (!admin) { say(`${org.name} no tiene un administrador a nombre de quien registrar el formato.`); process.exit(1); }

const now = new Date();
const ctx = { db, dataDir, user: { id: admin.id, org_id: org.id }, now: () => now };
const buf = fs.readFileSync(file);
const form = uploadForm(ctx, org.id, { data_url: `data:${DOCX_MIME};base64,${buf.toString('base64')}`, filename: path.basename(file), kind: 'ast', name: `${guide.format_code} · AST ${guide.name.toLowerCase()}` });
saveAstTemplate(db, org.id, cleanAstTemplate({ ...astTemplate(db, org.id), guide: guide.key }), admin.id, now.toISOString());

say(`✔ Formato de AST cargado en ${org.name}: ${form.name}.`);
say(`✔ AST guiada activa: ${guide.name}.`);
say('Vista previa: Configuración → Formularios → Formato AST/ART → Vista previa (PDF).');
