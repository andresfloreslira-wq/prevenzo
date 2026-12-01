-- Esquema SQLite del MVP. El modelo PostgreSQL de producción está en db/001_schema_gestion.sql.
-- Fechas: 'YYYY-MM-DD' para días, ISO-8601 UTC para instantes.

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  rut TEXT NOT NULL UNIQUE,
  logo_data TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin_org','prevencionista','supervisor','gerencia','mandante')),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  client_name TEXT,
  address TEXT,
  lat REAL,
  lon REAL,
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS site_access (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (site_id, user_id)
);

CREATE TABLE IF NOT EXISTS severity_policies (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  level TEXT NOT NULL CHECK (level IN ('leve','grave','critico')),
  due_days INTEGER NOT NULL CHECK (due_days >= 0),
  PRIMARY KEY (org_id, level)
);

CREATE TABLE IF NOT EXISTS settings (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (org_id, key)
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS workers (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  rut TEXT NOT NULL,
  full_name TEXT NOT NULL,
  job_title TEXT,
  site_id TEXT REFERENCES sites(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, rut)
);

CREATE TABLE IF NOT EXISTS document_types (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  expires INTEGER NOT NULL DEFAULT 1,
  required INTEGER NOT NULL DEFAULT 1,
  warn_days INTEGER NOT NULL DEFAULT 30,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS worker_documents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  type_id TEXT NOT NULL REFERENCES document_types(id),
  issued_on TEXT,
  expires_on TEXT,
  file_id TEXT REFERENCES files(id),
  superseded INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS epp_items (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS epp_deliveries (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  worker_id TEXT NOT NULL REFERENCES workers(id),
  item_id TEXT NOT NULL REFERENCES epp_items(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  delivered_on TEXT NOT NULL,
  delivered_by TEXT REFERENCES users(id),
  signature_png TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS charlas (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  kind TEXT NOT NULL CHECK (kind IN ('charla5','ast')),
  topic TEXT NOT NULL,
  notes TEXT,
  performed_at TEXT NOT NULL,
  conducted_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS charla_attendees (
  charla_id TEXT NOT NULL REFERENCES charlas(id) ON DELETE CASCADE,
  worker_id TEXT NOT NULL REFERENCES workers(id),
  signature_png TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  PRIMARY KEY (charla_id, worker_id)
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  items_json TEXT NOT NULL,
  UNIQUE (org_id, name)
);

CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  template_id TEXT NOT NULL REFERENCES templates(id),
  inspector_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('programada','realizada')),
  scheduled_for TEXT,
  performed_at TEXT,
  answers_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS findings (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  number INTEGER NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id),
  inspection_id TEXT REFERENCES inspections(id),
  origin TEXT NOT NULL DEFAULT 'inspeccion',
  description TEXT NOT NULL,
  area TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('leve','grave','critico')),
  status TEXT NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto','en_ejecucion','por_verificar','cerrado')),
  reported_by TEXT NOT NULL REFERENCES users(id),
  assignee_id TEXT REFERENCES users(id),
  due_on TEXT NOT NULL,
  closed_at TEXT,
  verified_by TEXT REFERENCES users(id),
  lat REAL,
  lon REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, number)
);

CREATE TABLE IF NOT EXISTS finding_media (
  id TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  file_id TEXT NOT NULL REFERENCES files(id),
  kind TEXT NOT NULL CHECK (kind IN ('hallazgo','cierre')),
  lat REAL,
  lon REAL,
  taken_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS finding_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  finding_id TEXT NOT NULL REFERENCES findings(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_findings_org_status ON findings (org_id, status, due_on);
CREATE INDEX IF NOT EXISTS idx_findings_site ON findings (org_id, site_id);
CREATE INDEX IF NOT EXISTS idx_docs_worker ON worker_documents (worker_id, type_id, superseded);
CREATE INDEX IF NOT EXISTS idx_inspections_org ON inspections (org_id, status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_charlas_org ON charlas (org_id, performed_at);
CREATE INDEX IF NOT EXISTS idx_events_finding ON finding_events (finding_id);

-- ───────────── Accidentes e índices ─────────────
CREATE TABLE IF NOT EXISTS accidents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  number INTEGER NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id),
  occurred_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('trabajo','trayecto','incidente')),
  classification TEXT NOT NULL CHECK (classification IN ('sin_lesion','sin_tiempo_perdido','con_tiempo_perdido','grave','fatal')),
  worker_id TEXT REFERENCES workers(id),
  injured_name TEXT,
  area TEXT,
  description TEXT NOT NULL,
  body_part TEXT,
  injury TEXT,
  lost_days INTEGER NOT NULL DEFAULT 0 CHECK (lost_days >= 0),
  charged_days INTEGER NOT NULL DEFAULT 0 CHECK (charged_days >= 0),
  diat_number TEXT,
  immediate_causes TEXT,
  root_causes TEXT,
  status TEXT NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto','investigado','cerrado')),
  lat REAL,
  lon REAL,
  reported_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, number)
);
CREATE INDEX IF NOT EXISTS idx_accidents_org ON accidents (org_id, occurred_at);

-- Horas hombre trabajadas y dotación promedio por obra y mes: base de los índices.
CREATE TABLE IF NOT EXISTS worked_hours (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  month TEXT NOT NULL,
  hours REAL NOT NULL CHECK (hours >= 0),
  workers_avg REAL NOT NULL DEFAULT 0 CHECK (workers_avg >= 0),
  PRIMARY KEY (org_id, site_id, month)
);

-- ───────────── Avisos ─────────────
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('app','email','whatsapp')),
  topic TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  ref_key TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  read_at TEXT,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  UNIQUE (user_id, channel, topic, ref_id, ref_key)
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications (user_id, channel, read_at);
CREATE INDEX IF NOT EXISTS idx_notif_outbox ON notifications (channel, sent_at, attempts);

-- Credenciales de integraciones (correo, WhatsApp). Nunca se devuelven al navegador.
CREATE TABLE IF NOT EXISTS integrations (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (org_id, key)
);

-- ───────────── Matriz IPER ─────────────
CREATE TABLE IF NOT EXISTS iper_rows (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  process TEXT NOT NULL,
  activity TEXT NOT NULL,
  routine INTEGER NOT NULL DEFAULT 1,
  hazard TEXT NOT NULL,
  risk TEXT NOT NULL,
  probability INTEGER NOT NULL CHECK (probability IN (1,2,4)),
  consequence INTEGER NOT NULL CHECK (consequence IN (1,2,4)),
  controls_json TEXT NOT NULL DEFAULT '[]',
  responsible_id TEXT REFERENCES users(id),
  due_on TEXT,
  residual_probability INTEGER CHECK (residual_probability IN (1,2,4)),
  residual_consequence INTEGER CHECK (residual_consequence IN (1,2,4)),
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_iper_org ON iper_rows (org_id, site_id);

-- ───────────── Permisos de trabajo ─────────────
CREATE TABLE IF NOT EXISTS permits (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  number INTEGER NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id),
  type TEXT NOT NULL,
  area TEXT,
  description TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('solicitado','aprobado','rechazado','cerrado','anulado')),
  checklist_json TEXT NOT NULL,
  measurements_json TEXT,
  requested_by TEXT NOT NULL REFERENCES users(id),
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT,
  closed_by TEXT REFERENCES users(id),
  closed_at TEXT,
  note TEXT,
  lat REAL,
  lon REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, number)
);
CREATE INDEX IF NOT EXISTS idx_permits_org ON permits (org_id, status, ends_at);

CREATE TABLE IF NOT EXISTS permit_workers (
  permit_id TEXT NOT NULL REFERENCES permits(id) ON DELETE CASCADE,
  worker_id TEXT NOT NULL REFERENCES workers(id),
  signature_png TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  PRIMARY KEY (permit_id, worker_id)
);

CREATE TABLE IF NOT EXISTS permit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  permit_id TEXT NOT NULL REFERENCES permits(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────── Plataforma (administración de todas las empresas) ─────────────
CREATE TABLE IF NOT EXISTS platform_admins (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────── Formatos propios de cada empresa (Word) ─────────────
CREATE TABLE IF NOT EXISTS form_templates (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  kind TEXT NOT NULL CHECK (kind IN ('asistencia','ast','inspeccion','epp','permiso')),
  name TEXT NOT NULL,
  code TEXT,
  file_id TEXT NOT NULL REFERENCES files(id),
  mapping_json TEXT NOT NULL,
  inspection_template_id TEXT REFERENCES templates(id),
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_forms_org ON form_templates (org_id, kind, active);

-- ───────────── Sistema de gestión integrado (ISO 9001 / 14001 / 45001) ─────────────
CREATE TABLE IF NOT EXISTS sgi_settings (
  org_id TEXT PRIMARY KEY REFERENCES organizations(id),
  scope TEXT,
  norms_json TEXT NOT NULL DEFAULT '["9001","14001","45001"]',
  repo_provider TEXT,
  repo_url TEXT,
  public_token TEXT UNIQUE,
  updated_at TEXT
);

-- Registros del SGI (FODA, partes interesadas, riesgos, objetivos, no conformidades, participación, etc.).
CREATE TABLE IF NOT EXISTS sgi_records (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  register TEXT NOT NULL,
  number INTEGER NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'manual',
  created_by TEXT REFERENCES users(id),
  updated_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, register, number)
);
CREATE INDEX IF NOT EXISTS sgi_records_reg ON sgi_records (org_id, register);

-- Tareas manuales de la ruta de implementación.
CREATE TABLE IF NOT EXISTS sgi_tasks (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  task TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT,
  PRIMARY KEY (org_id, task)
);

-- Control de información documentada.
CREATE TABLE IF NOT EXISTS sgi_documents (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  clauses_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'borrador' CHECK (status IN ('borrador','en_revision','aprobado','obsoleto')),
  version INTEGER NOT NULL DEFAULT 0,
  content TEXT,
  file_id TEXT REFERENCES files(id),
  external_url TEXT,
  template TEXT,
  owner_id TEXT REFERENCES users(id),
  review_months INTEGER NOT NULL DEFAULT 12,
  approved_at TEXT,
  approved_by TEXT REFERENCES users(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS sgi_doc_versions (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL REFERENCES sgi_documents(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  file_id TEXT REFERENCES files(id),
  change_note TEXT,
  approved_by TEXT REFERENCES users(id),
  approved_at TEXT NOT NULL,
  UNIQUE (doc_id, version)
);

CREATE TABLE IF NOT EXISTS sgi_doc_reads (
  doc_id TEXT NOT NULL REFERENCES sgi_documents(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (doc_id, user_id, version)
);

-- Conversación con el asistente del SGI (una por usuario).
CREATE TABLE IF NOT EXISTS sgi_chat (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  proposals_json TEXT,
  engine TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS sgi_chat_user ON sgi_chat (user_id, id);

-- ───────────── Cuentas: enlaces para crear o recuperar la contraseña y registro de correos ─────────────
CREATE TABLE IF NOT EXISTS password_links (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('welcome','reset')),
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS mail_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  recipient TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────── Programas: Ley Karin y protocolos MINSAL ─────────────
CREATE TABLE IF NOT EXISTS program_settings (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  program TEXT NOT NULL,
  applies INTEGER,
  answers_json TEXT NOT NULL DEFAULT '{}',
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT,
  PRIMARY KEY (org_id, program)
);

-- ───────────── DS 44: obligaciones, comités paritarios, delegados y elecciones ─────────────
CREATE TABLE IF NOT EXISTS ds44_status (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  item TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT,
  PRIMARY KEY (org_id, item)
);

CREATE TABLE IF NOT EXISTS committees (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT REFERENCES sites(id),
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  president_id TEXT,
  secretary_id TEXT,
  aforado_id TEXT,
  dt_registered_at TEXT,
  dt_folio TEXT,
  acta_file_id TEXT REFERENCES files(id),
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS committee_members (
  id TEXT PRIMARY KEY,
  committee_id TEXT NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  side TEXT NOT NULL,
  role TEXT NOT NULL,
  worker_id TEXT REFERENCES workers(id),
  full_name TEXT NOT NULL,
  rut TEXT,
  gender TEXT,
  job_title TEXT,
  course_orientation TEXT,
  course_20h TEXT,
  votes INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  end_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS committee_sessions (
  id TEXT PRIMARY KEY,
  committee_id TEXT NOT NULL REFERENCES committees(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  held_on TEXT NOT NULL,
  kind TEXT NOT NULL,
  modality TEXT,
  attendees_json TEXT NOT NULL DEFAULT '[]',
  topics TEXT,
  agreements_json TEXT NOT NULL DEFAULT '[]',
  acta_file_id TEXT REFERENCES files(id),
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS elections (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  committee_id TEXT REFERENCES committees(id),
  site_id TEXT REFERENCES sites(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  convened_on TEXT,
  convened_by TEXT,
  opens_at TEXT,
  closes_at TEXT,
  status TEXT NOT NULL DEFAULT 'preparacion',
  votes_per_voter INTEGER NOT NULL DEFAULT 1,
  seats_titular INTEGER NOT NULL DEFAULT 3,
  seats_suplente INTEGER NOT NULL DEFAULT 3,
  token TEXT NOT NULL UNIQUE,
  paper_voters INTEGER NOT NULL DEFAULT 0,
  paper_blank INTEGER NOT NULL DEFAULT 0,
  tie_break_json TEXT,
  result_json TEXT,
  closed_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS election_candidates (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  worker_id TEXT REFERENCES workers(id),
  full_name TEXT NOT NULL,
  rut TEXT,
  gender TEXT,
  job_title TEXT,
  checks_json TEXT NOT NULL DEFAULT '{}',
  paper_votes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Padrón: quién vota y si ya votó. El voto (election_ballots) no guarda quién lo emitió.
CREATE TABLE IF NOT EXISTS election_voters (
  election_id TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  rut TEXT NOT NULL,
  full_name TEXT NOT NULL,
  worker_id TEXT REFERENCES workers(id),
  code_hash TEXT,
  ticket_hash TEXT,
  ticket_expires TEXT,
  voted_at TEXT,
  channel TEXT,
  PRIMARY KEY (election_id, rut)
);

CREATE TABLE IF NOT EXISTS election_ballots (
  id TEXT PRIMARY KEY,
  election_id TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  choices_json TEXT NOT NULL,
  receipt_hash TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS election_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id TEXT NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  user_id TEXT,
  event TEXT NOT NULL
);

-- ───────────── Formularios editables por empresa ─────────────
CREATE TABLE IF NOT EXISTS form_custom (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  data_json TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT,
  PRIMARY KEY (org_id, kind, key)
);

-- ───────────── Planes comerciales (los edita el superadministrador) ─────────────
CREATE TABLE IF NOT EXISTS plans (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  price_uf REAL NOT NULL DEFAULT 0,
  setup_uf REAL NOT NULL DEFAULT 0,
  annual_months INTEGER NOT NULL DEFAULT 11,
  max_workers INTEGER,
  max_sites INTEGER,
  max_users INTEGER,
  modules_json TEXT NOT NULL DEFAULT '[]',
  features TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT
);

-- Solicitudes de demo que llegan desde la página prevenzo.cl.
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  company TEXT,
  email TEXT NOT NULL,
  phone TEXT,
  message TEXT,
  plan TEXT,
  status TEXT NOT NULL DEFAULT 'nueva',
  note TEXT,
  org_id TEXT REFERENCES organizations(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ───────────── Índices para escalar (muchas empresas y años de datos) ─────────────
CREATE INDEX IF NOT EXISTS idx_media_finding ON finding_media (finding_id, kind);
CREATE INDEX IF NOT EXISTS idx_findings_created ON findings (org_id, created_at);
CREATE INDEX IF NOT EXISTS idx_findings_inspection ON findings (inspection_id);
CREATE INDEX IF NOT EXISTS idx_attendees_worker ON charla_attendees (worker_id);
CREATE INDEX IF NOT EXISTS idx_inspections_template ON inspections (template_id);
CREATE INDEX IF NOT EXISTS idx_workers_org ON workers (org_id, site_id, active);
CREATE INDEX IF NOT EXISTS idx_docs_org ON worker_documents (org_id, superseded);
CREATE INDEX IF NOT EXISTS idx_files_org ON files (org_id);
CREATE INDEX IF NOT EXISTS idx_users_org ON users (org_id, active);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_permit_workers ON permit_workers (worker_id);
CREATE INDEX IF NOT EXISTS idx_permit_events ON permit_events (permit_id);
CREATE INDEX IF NOT EXISTS idx_sgi_docs_org ON sgi_documents (org_id, template);
CREATE INDEX IF NOT EXISTS idx_doc_reads ON sgi_doc_reads (doc_id, version);
CREATE INDEX IF NOT EXISTS idx_committees_org ON committees (org_id, active);
CREATE INDEX IF NOT EXISTS idx_members_committee ON committee_members (committee_id);
CREATE INDEX IF NOT EXISTS idx_sessions_committee ON committee_sessions (committee_id, held_on);
CREATE INDEX IF NOT EXISTS idx_elections_org ON elections (org_id);
CREATE INDEX IF NOT EXISTS idx_candidates_election ON election_candidates (election_id);
CREATE INDEX IF NOT EXISTS idx_worked_hours ON worked_hours (org_id, month);

-- Capacidad del servidor: una foto por día (uso, crecimiento, velocidad).
CREATE TABLE IF NOT EXISTS capacity_snapshots (
  day TEXT PRIMARY KEY,
  taken_at TEXT NOT NULL,
  disk_bytes INTEGER NOT NULL DEFAULT 0,
  db_bytes INTEGER NOT NULL DEFAULT 0,
  uploads_bytes INTEGER NOT NULL DEFAULT 0,
  files INTEGER NOT NULL DEFAULT 0,
  rss_mb INTEGER,
  orgs INTEGER, workers INTEGER, users INTEGER,
  requests INTEGER NOT NULL DEFAULT 0,
  slow INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  peak_conc INTEGER,
  p50_ms REAL,
  p95_ms REAL
);

-- Repositorio externo: copias de archivos y respaldos de la base enviados a la nube.
CREATE TABLE IF NOT EXISTS archive_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  key TEXT,
  bytes INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_archive_log_kind ON archive_log (kind, at);

-- Contratos de suscripción con firma electrónica simple.
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  org_id TEXT REFERENCES organizations(id),
  status TEXT NOT NULL DEFAULT 'borrador',
  data_json TEXT NOT NULL,
  terms_version TEXT,
  provider_json TEXT,
  body_html TEXT,
  body_hash TEXT,
  provider_sig TEXT,
  provider_signer TEXT,
  provider_signed_at TEXT,
  token_hash TEXT UNIQUE,
  sent_at TEXT,
  expires_at TEXT,
  otp_hash TEXT,
  otp_expires TEXT,
  otp_attempts INTEGER NOT NULL DEFAULT 0,
  otp_sent INTEGER NOT NULL DEFAULT 0,
  otp_verified_at TEXT,
  signer_json TEXT,
  signer_sig TEXT,
  signed_at TEXT,
  signed_ip TEXT,
  signed_ua TEXT,
  final_hash TEXT,
  verify_code TEXT UNIQUE,
  rejected_reason TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_contracts_org ON contracts (org_id, created_at);
CREATE TABLE IF NOT EXISTS contract_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id TEXT NOT NULL REFERENCES contracts(id),
  event TEXT NOT NULL,
  detail TEXT,
  ip TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_contract_events ON contract_events (contract_id, id);

-- Cobros a las empresas clientes (mensualidades, anualidades e implementación), pagados con Flow o por transferencia.
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_uf REAL NOT NULL,
  uf_value REAL NOT NULL,
  net_clp INTEGER NOT NULL,
  iva_clp INTEGER NOT NULL,
  total_clp INTEGER NOT NULL,
  issued_on TEXT NOT NULL,
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente',
  commerce_order TEXT NOT NULL UNIQUE,
  flow_order TEXT,
  flow_token TEXT,
  pay_url TEXT,
  method TEXT,
  paid_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  reminders INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, kind, period)
);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status, due_on);
CREATE INDEX IF NOT EXISTS idx_invoices_org ON invoices (org_id, issued_on);

-- Plan Asesor: visitas a terreno a cada cliente (obra) e informes mensuales enviados.
CREATE TABLE IF NOT EXISTS advisor_visits (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  visit_date TEXT NOT NULL,
  hours REAL,
  activities TEXT NOT NULL,
  observations TEXT,
  contact_name TEXT,
  contact_signature TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_advisor_visits ON advisor_visits (org_id, site_id, visit_date);
CREATE TABLE IF NOT EXISTS advisor_reports (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  period TEXT NOT NULL,
  sent_to TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, site_id, period, sent_to)
);
CREATE TABLE IF NOT EXISTS advisor_agenda (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  site_id TEXT NOT NULL REFERENCES sites(id),
  date TEXT NOT NULL,
  time TEXT,
  purpose TEXT NOT NULL,
  notify_client INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pendiente',
  visit_id TEXT,
  reminded_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_advisor_agenda ON advisor_agenda (org_id, date);
CREATE TABLE IF NOT EXISTS advisor_quotes (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  number TEXT NOT NULL,
  client_name TEXT NOT NULL,
  client_rut TEXT,
  contact_name TEXT,
  contact_email TEXT,
  items_json TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CLP',
  valid_days INTEGER NOT NULL DEFAULT 15,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'borrador',
  site_id TEXT,
  sent_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, number)
);

-- Matriz legal: evaluación de cumplimiento de cada norma por empresa.
CREATE TABLE IF NOT EXISTS legal_status (
  org_id TEXT NOT NULL REFERENCES organizations(id),
  key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sin_evaluar',
  evidence TEXT,
  owner TEXT,
  review_on TEXT,
  notes TEXT,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT,
  PRIMARY KEY (org_id, key)
);
-- Inventario de EPP: compras/entradas y ajustes (las entregas descuentan stock).
CREATE TABLE IF NOT EXISTS epp_stock_moves (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  item_id TEXT NOT NULL REFERENCES epp_items(id),
  quantity INTEGER NOT NULL,
  unit_cost INTEGER,
  kind TEXT NOT NULL,
  note TEXT,
  moved_on TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_epp_moves ON epp_stock_moves (org_id, item_id);
-- Ausentismo laboral.
CREATE TABLE IF NOT EXISTS absences (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  worker_id TEXT NOT NULL REFERENCES workers(id),
  site_id TEXT,
  cause TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days INTEGER NOT NULL,
  license_number TEXT,
  notes TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_absences ON absences (org_id, start_date);
-- Sugerencias de los usuarios para mejorar Prevenzo.
CREATE TABLE IF NOT EXISTS feedback (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT REFERENCES users(id),
  page TEXT,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'nueva',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Verificación en dos pasos: inicio de sesión pendiente del código (5 minutos).
CREATE TABLE IF NOT EXISTS mfa_pending (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
-- Códigos de descuento (cupones) creados por la plataforma.
CREATE TABLE IF NOT EXISTS coupons (
  code TEXT PRIMARY KEY,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'pct',
  amount_clp INTEGER NOT NULL DEFAULT 0,
  email TEXT,
  campaign TEXT,
  token TEXT,
  reminders INTEGER NOT NULL DEFAULT 0,
  unsubscribed INTEGER NOT NULL DEFAULT 0,
  pct REAL NOT NULL DEFAULT 0,
  setup_pct REAL NOT NULL DEFAULT 0,
  months INTEGER,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  valid_until TEXT,
  plans_json TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL REFERENCES coupons(code),
  org_id TEXT REFERENCES organizations(id),
  source TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_coupons_email ON coupons (email);

-- Avisos (ventanas emergentes) de prevenzo.cl, cada uno con su imagen, textos, beneficio y fechas.
CREATE TABLE IF NOT EXISTS site_campaigns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 0,
  starts_on TEXT,
  ends_on TEXT,
  sort INTEGER NOT NULL DEFAULT 0,
  data_json TEXT NOT NULL DEFAULT '{}',
  image TEXT,
  preview_token TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT
);

-- Papelera: copia de lo eliminado por 30 días para poder recuperarlo.
CREATE TABLE IF NOT EXISTS trash (
  id TEXT PRIMARY KEY,
  org_id TEXT,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  label TEXT NOT NULL,
  snapshot_json TEXT,
  files_json TEXT,
  reason TEXT,
  deleted_by TEXT,
  deleted_by_name TEXT,
  deleted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  restored_at TEXT,
  purged_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_trash_org ON trash (org_id, deleted_at);

-- ───────────── AST/ART con detalle, autorización y control diario ─────────────
-- Detalle de una AST (registro de charlas con kind = 'ast'). Sin claves foráneas para que la papelera
-- pueda eliminar y recuperar la AST sin perder su detalle.
CREATE TABLE IF NOT EXISTS ast_records (
  charla_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  site_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  area TEXT,
  description TEXT NOT NULL,
  routine INTEGER NOT NULL DEFAULT 1,
  activities_json TEXT NOT NULL DEFAULT '[]',
  steps_json TEXT NOT NULL,
  epp_json TEXT,
  extra_json TEXT,
  status TEXT NOT NULL CHECK (status IN ('vigente','pendiente_autorizacion','autorizada','rechazada','cerrada')),
  ai_used INTEGER NOT NULL DEFAULT 0,
  authorized_by TEXT,
  authorized_at TEXT,
  auth_signature TEXT,
  auth_note TEXT,
  closed_by TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_ast_day ON ast_records (org_id, site_id, work_date);

CREATE TABLE IF NOT EXISTS ast_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  charla_id TEXT NOT NULL,
  actor_id TEXT,
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_ast_events ON ast_events (charla_id);

-- Cambios de sector informados durante una AST o un permiso de trabajo activo.
CREATE TABLE IF NOT EXISTS location_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id TEXT NOT NULL,
  entity TEXT NOT NULL CHECK (entity IN ('ast','permit')),
  entity_id TEXT NOT NULL,
  sector TEXT NOT NULL,
  note TEXT,
  lat REAL,
  lon REAL,
  gps_accuracy REAL,
  gps_at TEXT,
  by_user TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_location_changes ON location_changes (entity, entity_id);

-- Copias inmutables (HTML autocontenido) de AST, charlas y permisos terminados; el archivo se respalda en el repositorio.
CREATE TABLE IF NOT EXISTS doc_archive (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  site_id TEXT,
  event TEXT NOT NULL,
  label TEXT NOT NULL,
  file_id TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (entity, entity_id, event)
);
CREATE INDEX IF NOT EXISTS idx_doc_archive_org ON doc_archive (org_id, created_at);

-- Cargos: perfiles de acceso que define cada empresa (p. ej. Bodega, RRHH) con los permisos exactos que tienen.
CREATE TABLE IF NOT EXISTS job_profiles (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  description TEXT,
  perms_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (org_id, name)
);


-- Turnos de trabajo (programación de la cuadrilla). El control diario los usa para saber quién trabaja
-- cada día en cada obra y avisar si alguien en turno no tiene charla o AST.
CREATE TABLE IF NOT EXISTS work_shifts (
  id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(id),
  worker_id TEXT NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
  site_id TEXT REFERENCES sites(id),
  day TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (worker_id, starts_at)
);
CREATE INDEX IF NOT EXISTS idx_work_shifts_day ON work_shifts (org_id, day);
