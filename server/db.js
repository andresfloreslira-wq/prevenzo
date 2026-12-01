import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { seedPlans } from './lib/plans.js';
import { DS594_TEMPLATE } from './bootstrap.js';

const SCHEMA_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec(fs.readFileSync(SCHEMA_FILE, 'utf8'));
  migrate(db);
  seedPlans(db);
  seedOnce(db);
  removeContractModule(db);
  return db;
}

// Columnas agregadas después de la primera versión: se suman a bases ya creadas sin perder datos.
const ADDED_COLUMNS = [
  // «Ver perfil como»: cargo que el administrador está previsualizando en esta sesión (solo consulta).
  ['sessions', 'view_as_cargo_id', 'TEXT'],
  ['sites', 'lat', 'REAL'],
  ['sites', 'lon', 'REAL'],
  ['finding_media', 'lat', 'REAL'],
  ['finding_media', 'lon', 'REAL'],
  ['finding_media', 'taken_at', 'TEXT'],
  ['findings', 'accident_id', 'TEXT REFERENCES accidents(id)'],
  ['findings', 'iper_id', 'TEXT'],
  ['findings', 'permit_id', 'TEXT'],
  ['users', 'phone', 'TEXT'],
  ['users', 'notify_email', 'INTEGER NOT NULL DEFAULT 1'],
  ['users', 'notify_whatsapp', 'INTEGER NOT NULL DEFAULT 1'],
  ['users', 'last_login_at', 'TEXT'],
  ['charlas', 'duration_min', 'INTEGER'],
  ['charlas', 'relator_signature', 'TEXT'],
  ['organizations', 'active', 'INTEGER NOT NULL DEFAULT 1'],
  ['organizations', 'plan', "TEXT NOT NULL DEFAULT 'pyme'"],
  ['organizations', 'modules', 'TEXT'],
  ['organizations', 'max_sites', 'INTEGER'],
  ['organizations', 'max_users', 'INTEGER'],
  ['organizations', 'contact_email', 'TEXT'],
  ['organizations', 'notes', 'TEXT'],
  ['organizations', 'is_platform', 'INTEGER NOT NULL DEFAULT 0'],
  ['findings', 'sgi_ref', 'TEXT'],
  ['users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0'],
  ['ast_records', 'guide_json', 'TEXT'],
  ['charlas', 'program', 'TEXT'],
  ['charlas', 'material', 'TEXT'],
  ['organizations', 'price_uf', 'REAL'],
  ['organizations', 'discount_pct', 'INTEGER NOT NULL DEFAULT 0'],
  ['organizations', 'billing', "TEXT NOT NULL DEFAULT 'mensual'"],
  ['organizations', 'max_workers', 'INTEGER'],
  ['plans', 'commit_pct', 'REAL NOT NULL DEFAULT 5'],
  ['organizations', 'flow_customer_id', 'TEXT'],
  ['organizations', 'card_brand', 'TEXT'],
  ['organizations', 'card_last4', 'TEXT'],
  ['organizations', 'card_at', 'TEXT'],
  ['organizations', 'billing_status', "TEXT NOT NULL DEFAULT 'al_dia'"],
  ['organizations', 'billing_email', 'TEXT'],
  ['invoices', 'flow_commerce', 'TEXT'],
  ['plans', 'self_signup', 'INTEGER NOT NULL DEFAULT 0'],
  ['plans', 'trial_days', 'INTEGER NOT NULL DEFAULT 0'],
  ['plans', 'audience', 'TEXT'],
  ['sites', 'contact_name', 'TEXT'],
  ['sites', 'contact_email', 'TEXT'],
  ['sites', 'report_auto', 'INTEGER NOT NULL DEFAULT 0'],
  ['sites', 'logo_data', 'TEXT'],
  ['organizations', 'coupon_code', 'TEXT'],
  ['organizations', 'discount_until', 'TEXT'],
  ['organizations', 'discount_clp', 'INTEGER'],
  ['organizations', 'coupon_pct', 'REAL'],
  ['organizations', 'deleted_at', 'TEXT'],
  ['organizations', 'trial_status', 'TEXT'],
  ['organizations', 'trial_until', 'TEXT'],
  ['organizations', 'trial_plan', 'TEXT'],
  ['organizations', 'trial_started', 'TEXT'],
  ['organizations', 'trial_coupon', 'TEXT'],
  ['organizations', 'trial_accept_json', 'TEXT'],
  ['organizations', 'trial_mails', 'TEXT'],
  ['organizations', 'converted_at', 'TEXT'],
  ['organizations', 'onboarding_done', 'INTEGER'],
  ['organizations', 'deleted_reason', 'TEXT'],
  ['coupons', 'billing_scope', "TEXT NOT NULL DEFAULT 'todos'"],
  ['users', 'totp_secret', 'TEXT'],
  ['users', 'totp_pending', 'TEXT'],
  ['users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0'],
  ['users', 'totp_last_step', 'INTEGER'],
  ['users', 'totp_recovery', 'TEXT'],
  ['epp_items', 'min_stock', 'INTEGER'],
  ['epp_items', 'life_days', 'INTEGER'],
  ['epp_items', 'unit_cost', 'INTEGER'],
  ['files', 'remote_at', 'TEXT'],
  ['files', 'remote_sha', 'TEXT'],
  ['files', 'local_freed_at', 'TEXT'],
  ['organizations', 'started_on', 'TEXT'],
  ['organizations', 'signup_source', 'TEXT'],
  ['organizations', 'signup_campaign', 'TEXT'],
  // Entrega de EPP: talla y motivo (nuevo, reposición, cambio por desgaste, pérdida) para el formato y la trazabilidad.
  ['epp_deliveries', 'talla', 'TEXT'],
  ['epp_deliveries', 'motivo', 'TEXT'],
  // Bodega: categoría (EPP o ropa), tipo de talla, "para todo el personal"; compras con talla, monto, proveedor y documento.
  ['epp_items', 'category', 'TEXT'],
  ['epp_items', 'size_kind', 'TEXT'],
  ['epp_items', 'required_all', 'INTEGER NOT NULL DEFAULT 0'],
  // Artículo dado de baja: ya no se compra ni se entrega, pero su historial (entregas firmadas, compras) se conserva.
  ['epp_items', 'archived', 'INTEGER NOT NULL DEFAULT 0'],
  // Cargos: tipo de cuenta (avisos que recibe; mandante = cliente que solo ve sus obras) y si sigue los permisos estándar de ese tipo.
  ['job_profiles', 'base_role', 'TEXT'],
  ['job_profiles', 'std_perms', 'INTEGER NOT NULL DEFAULT 0'],
  ['organizations', 'cargos_seeded', 'INTEGER NOT NULL DEFAULT 0'],
  // Tipo de documento dado de baja: ya no se pide ni se carga, pero los documentos ya subidos se conservan.
  ['document_types', 'archived', 'INTEGER NOT NULL DEFAULT 0'],
  // Checklist de inspección dado de baja: ya no se usa en inspecciones nuevas; las hechas lo conservan.
  ['templates', 'archived', 'INTEGER NOT NULL DEFAULT 0'],
  // Documento del trabajador firmado (IRL, ODI, reglamento interno…) y una nota.
  ['worker_documents', 'signed', 'INTEGER NOT NULL DEFAULT 0'],
  ['worker_documents', 'note', 'TEXT'],
  ['epp_stock_moves', 'talla', 'TEXT'],
  ['epp_stock_moves', 'total_cost', 'INTEGER'],
  ['epp_stock_moves', 'supplier', 'TEXT'],
  ['epp_stock_moves', 'doc_number', 'TEXT'],
  ['workers', 'sizes_json', 'TEXT'],
  // Datos de emergencia del trabajador (datos sensibles de salud: solo los ve quien puede ver Personas).
  ['users', 'worker_id', 'TEXT'],
  ['workers', 'emergency_contacts', 'TEXT'],
  ['workers', 'blood_type', 'TEXT'],
  ['workers', 'allergies', 'TEXT'],
  ['workers', 'health_system', 'TEXT'],
  ['workers', 'isapre', 'TEXT'],
  ['workers', 'medical_notes', 'TEXT'],
  ['workers', 'emergency_center', 'TEXT'],
  // GPS automático de los registros de terreno (lat/lon en grados, precisión en metros, hora de la lectura).
  ...['charlas', 'inspections', 'epp_deliveries', 'advisor_visits'].flatMap((t) => [[t, 'lat', 'REAL'], [t, 'lon', 'REAL'], [t, 'gps_accuracy', 'REAL'], [t, 'gps_at', 'TEXT']]),
  ...['findings', 'accidents', 'permits'].flatMap((t) => [[t, 'gps_accuracy', 'REAL'], [t, 'gps_at', 'TEXT']]),
  // Permisos: AST/ART del trabajo y checklists adicionales (obligatorios u opcionales) por tipo de permiso.
  ['permits', 'ast_id', 'TEXT'],
  ['permits', 'sections_json', 'TEXT'],
  // Cargo (perfil de acceso definido por la empresa): reemplaza los permisos del rol base.
  ['users', 'cargo_id', 'TEXT'],
  // Documentos obligatorios solo para ciertos cargos (JSON con los cargos de la ficha del trabajador; vacío = todos).
  ['document_types', 'job_titles', 'TEXT'],
  // Checklist en terreno asignados a cargos (JSON con ids de job_profiles; vacío = todos).
  ['templates', 'cargos', 'TEXT'],
  ['templates', 'fields_json', 'TEXT'],
  ['inspections', 'extra_json', 'TEXT'],
  // Formato propio de un tipo de permiso de trabajo.
  ['form_templates', 'permit_type', 'TEXT'],
];

// Contenido nuevo para empresas que ya existían (una sola vez por instalación).
function seedOnce(db) {
  const done = db.prepare("SELECT 1 FROM platform_settings WHERE key = 'seed_ds594'").get();
  if (done) return;
  const tpl = DS594_TEMPLATE;
  for (const { id } of db.prepare('SELECT id FROM organizations WHERE is_platform = 0').all()) {
    db.prepare('INSERT OR IGNORE INTO templates (id, org_id, name, items_json) VALUES (?,?,?,?)').run(randomUUID(), id, tpl.name, JSON.stringify(tpl.items));
  }
  db.prepare("INSERT INTO platform_settings (key, value) VALUES ('seed_ds594', '1')").run();
}

// El módulo "contrato" (contratos eléctricos en vía pública) se retiró: se quita de las empresas y se borra
// lo que dejó sin usar (tablas vacías, permisos y documentos de ejemplo que nadie ocupó). Lo usado se conserva.
function removeContractModule(db) {
  const has = (t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t);
  for (const o of db.prepare(`SELECT id, modules FROM organizations WHERE modules LIKE '%"contrato"%'`).all()) {
    try { db.prepare('UPDATE organizations SET modules = ? WHERE id = ?').run(JSON.stringify(JSON.parse(o.modules).filter((m) => m !== 'contrato')), o.id); } catch { /* lista dañada: se deja */ }
  }
  db.prepare("DELETE FROM form_custom WHERE kind = 'ct_check'").run();
  for (const key of ['x_electrico_5_reglas', 'x_excavacion_via_publica', 'x_izaje_de_postes']) {
    db.prepare("DELETE FROM form_custom WHERE kind = 'permit' AND key = ? AND NOT EXISTS (SELECT 1 FROM permits p WHERE p.org_id = form_custom.org_id AND p.type = form_custom.key)").run(key);
  }
  // Los tipos de documento (licencias SEC y cursos) se conservan: ahora se piden por cargo.
  db.prepare("DELETE FROM settings WHERE key IN ('ct_seeded','ct_name','ct_start_on','ct_mutual','ct_week_hours')").run();
  // Requisitos por cargo del módulo: pasan a los tipos de documento (obligatorio para esos cargos).
  if (has('ct_requirements')) {
    const reqs = db.prepare('SELECT type_id, job_title FROM ct_requirements').all();
    const byType = new Map();
    for (const r of reqs) byType.set(r.type_id, [...(byType.get(r.type_id) ?? []), r.job_title]);
    for (const [typeId, titles] of byType) {
      db.prepare('UPDATE document_types SET required = 1, job_titles = ? WHERE id = ? AND required = 0').run(JSON.stringify([...new Set(titles)]), typeId);
    }
    db.exec('DROP TABLE ct_requirements');
  }
  for (const t of ['ct_alerts', 'ct_preuse', 'ct_equipment_docs', 'ct_shifts', 'ct_credentials', 'ct_zones', 'ct_events', 'ct_media', 'ct_equipment']) {
    if (has(t) && !db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get()) db.exec(`DROP TABLE ${t}`);
  }
}

function migrate(db) {
  for (const [table, column, type] of ADDED_COLUMNS) {
    const has = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
    if (!has) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  // Formatos propios: se agrega el tipo 'epp' (entrega de EPP). SQLite no modifica un CHECK: se rehace la tabla una vez.
  // Luego el tipo 'permiso' (formato propio de cada tipo de permiso de trabajo).
  const ft = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'form_templates'").get();
  if (ft && !ft.sql.includes("'permiso'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN IMMEDIATE');
      db.exec(ft.sql.replace(/CREATE TABLE (IF NOT EXISTS )?"?form_templates"?/, 'CREATE TABLE form_templates_new').replace(/\('asistencia','ast','inspeccion'(,'epp')?\)/, "('asistencia','ast','inspeccion','epp','permiso')"));
      const cols = db.prepare('PRAGMA table_info(form_templates)').all().map((c) => c.name).join(', ');
      db.exec(`INSERT INTO form_templates_new (${cols}) SELECT ${cols} FROM form_templates`);
      db.exec('DROP TABLE form_templates');
      db.exec('ALTER TABLE form_templates_new RENAME TO form_templates');
      db.exec('CREATE INDEX IF NOT EXISTS idx_forms_org ON form_templates (org_id, kind, active)');
      db.exec('COMMIT');
    } catch (err) { try { db.exec('ROLLBACK'); } catch { /* sin transacción */ } throw err; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
  // Índices sobre columnas agregadas después: se crean cuando la columna ya existe.
  db.exec('CREATE INDEX IF NOT EXISTS idx_charlas_program ON charlas (org_id, program, material)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_files_remote ON files (remote_at, created_at)');
}

// Ejecuta fn dentro de una transacción. No se puede anidar.
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
