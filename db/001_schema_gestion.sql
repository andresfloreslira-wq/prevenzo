-- HSEQ · Modelo de datos del módulo de Gestión (PostgreSQL 15+)
-- Principios:
--  * Multi-tenant: toda tabla de negocio lleva org_id y está protegida con RLS.
--  * Offline-first: ids UUID generados en el cliente, updated_at/deleted_at para sincronizar.
--  * "Vencido" y el semáforo NO se guardan: se calculan desde fechas (vistas al final).
--  * Trazabilidad legal: cambios de estado y firmas son registros de solo inserción.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ───────────── Tipos ─────────────
CREATE TYPE role_kind        AS ENUM ('admin_org','prevencionista','supervisor','gerencia','mandante');
CREATE TYPE severity         AS ENUM ('leve','grave','critico');
CREATE TYPE finding_status   AS ENUM ('abierto','en_ejecucion','por_verificar','cerrado');
CREATE TYPE finding_origin   AS ENUM ('inspeccion','near_miss','auditoria','incidente','otro');
CREATE TYPE signer_kind      AS ENUM ('worker','user');
CREATE TYPE notif_channel    AS ENUM ('push','email','whatsapp');

-- ───────────── Organización y acceso ─────────────
CREATE TABLE organizations (            -- el cliente que paga (empresa contratista)
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  rut         text NOT NULL UNIQUE,     -- normalizado: 76123456-7
  logo_url    text,
  plan        text NOT NULL DEFAULT 'pyme',
  active_sites_limit int NOT NULL DEFAULT 3,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (                    -- perfil; la contraseña la maneja el proveedor de login
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_id     uuid UNIQUE,              -- id en el proveedor de autenticación (ej. Supabase Auth)
  email       text NOT NULL UNIQUE,
  full_name   text NOT NULL,
  phone       text,                     -- para WhatsApp
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (              -- un usuario puede estar en varias organizaciones
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  role        role_kind NOT NULL,
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE sites (                    -- obra o faena
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name        text NOT NULL,
  client_name text,                     -- mandante
  address     text,
  geo         point,                    -- (lon, lat) referencial
  active      boolean NOT NULL DEFAULT true,
  starts_on   date, ends_on date,
  UNIQUE (org_id, name)
);

CREATE TABLE site_access (              -- qué usuarios ven qué obras (mandante: solo lectura)
  site_id     uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  PRIMARY KEY (site_id, user_id)
);

-- ───────────── Política de criticidad (configurable por organización) ─────────────
CREATE TABLE severity_policies (
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  level       severity NOT NULL,
  due_days    int NOT NULL CHECK (due_days >= 0),   -- crítico 1, grave 7, leve 30 por defecto
  PRIMARY KEY (org_id, level)
);

-- ───────────── Personas ─────────────
CREATE TABLE workers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  rut         text NOT NULL,
  full_name   text NOT NULL,
  job_title   text,
  hired_on    date,
  active      boolean NOT NULL DEFAULT true,
  pin_hash    text,                     -- firma en terreno sin contraseña
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  UNIQUE (org_id, rut)
);

CREATE TABLE worker_sites (             -- asignación a obras con vigencia
  worker_id   uuid NOT NULL REFERENCES workers ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  from_date   date NOT NULL DEFAULT current_date,
  to_date     date,
  PRIMARY KEY (worker_id, site_id, from_date)
);

CREATE TABLE document_types (           -- catálogo editable por organización
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name        text NOT NULL,            -- Contrato, ODI, Inducción, Examen altura, Licencia…
  expires     boolean NOT NULL DEFAULT true,
  required    boolean NOT NULL DEFAULT true,   -- obligatorio para ingresar a faena
  warn_days   int NOT NULL DEFAULT 30,         -- umbral amarillo
  UNIQUE (org_id, name)
);

CREATE TABLE worker_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  worker_id   uuid NOT NULL REFERENCES workers ON DELETE CASCADE,
  type_id     uuid NOT NULL REFERENCES document_types,
  issued_on   date,
  expires_on  date,
  file_url    text,
  uploaded_by uuid REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now(),
  superseded_by uuid REFERENCES worker_documents   -- renovación: queda el historial
);
CREATE INDEX ON worker_documents (org_id, expires_on) WHERE superseded_by IS NULL;

CREATE TABLE epp_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name        text NOT NULL,            -- Casco, Arnés doble cabo, Lentes…
  useful_life_days int
);

CREATE TABLE epp_deliveries (           -- kardex: solo inserción
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  worker_id   uuid NOT NULL REFERENCES workers,
  item_id     uuid NOT NULL REFERENCES epp_items,
  quantity    int NOT NULL DEFAULT 1 CHECK (quantity > 0),
  delivered_on date NOT NULL DEFAULT current_date,
  delivered_by uuid REFERENCES users,
  signature_id uuid                     -- FK a signatures, se agrega abajo
);

-- ───────────── Firmas (evidencia legal, inmutable) ─────────────
CREATE TABLE signatures (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  signer_type signer_kind NOT NULL,
  signer_id   uuid NOT NULL,
  image_url   text,                     -- trazo de la firma
  doc_hash    text NOT NULL,            -- hash del contenido firmado
  signed_at   timestamptz NOT NULL,     -- hora del dispositivo
  received_at timestamptz NOT NULL DEFAULT now(),
  geo         point,
  device_id   text
);
ALTER TABLE epp_deliveries
  ADD FOREIGN KEY (signature_id) REFERENCES signatures;

-- ───────────── Inspecciones (origen de hallazgos) ─────────────
CREATE TABLE inspection_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name        text NOT NULL,
  version     int NOT NULL DEFAULT 1,
  schema      jsonb NOT NULL,           -- secciones y preguntas del checklist
  UNIQUE (org_id, name, version)
);

CREATE TABLE inspections (
  id          uuid PRIMARY KEY,         -- generado en el dispositivo
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  site_id     uuid NOT NULL REFERENCES sites,
  template_id uuid NOT NULL REFERENCES inspection_templates,
  inspector_id uuid NOT NULL REFERENCES users,
  scheduled_for date,                   -- permite medir "realizadas vs. programadas"
  performed_at timestamptz,
  answers     jsonb NOT NULL DEFAULT '{}',
  geo         point,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE INDEX ON inspections (org_id, site_id, scheduled_for);

-- ───────────── Hallazgos y acciones correctivas (CAPA) ─────────────
CREATE SEQUENCE finding_number_seq;

CREATE TABLE findings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- la app offline envía el suyo
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  number      int  NOT NULL DEFAULT nextval('finding_number_seq'),   -- H-0142
  site_id     uuid NOT NULL REFERENCES sites,
  inspection_id uuid REFERENCES inspections,
  origin      finding_origin NOT NULL DEFAULT 'inspeccion',
  description text NOT NULL,
  area        text,
  severity    severity NOT NULL,
  status      finding_status NOT NULL DEFAULT 'abierto',
  reported_by uuid NOT NULL REFERENCES users,
  assignee_id uuid REFERENCES users,
  due_on      date NOT NULL,            -- hoy + severity_policies.due_days (editable con motivo)
  closed_at   timestamptz,
  verified_by uuid REFERENCES users,
  geo         point,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (status <> 'cerrado' OR (closed_at IS NOT NULL AND verified_by IS NOT NULL))
);
CREATE INDEX ON findings (org_id, status, due_on);
CREATE INDEX ON findings (org_id, site_id, severity);

CREATE TABLE finding_media (            -- fotos del hallazgo y de la evidencia de cierre
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_id  uuid NOT NULL REFERENCES findings ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('hallazgo','cierre')),
  url         text NOT NULL,
  annotations jsonb,                    -- círculos, flechas y texto sobre la foto
  taken_at    timestamptz NOT NULL,
  geo         point
);

CREATE TABLE finding_events (            -- bitácora: solo inserción
  id          bigserial PRIMARY KEY,
  finding_id  uuid NOT NULL REFERENCES findings ON DELETE CASCADE,
  actor_id    uuid NOT NULL REFERENCES users,
  from_status finding_status,
  to_status   finding_status,
  note        text,                     -- obligatorio al cambiar plazo o responsable
  at          timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Notificaciones y auditoría ─────────────
CREATE TABLE notifications (
  id          bigserial PRIMARY KEY,
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users,
  channel     notif_channel NOT NULL,
  topic       text NOT NULL,            -- 'finding_due', 'doc_expiring'…
  ref_id      uuid NOT NULL,
  sent_at     timestamptz,
  UNIQUE (user_id, channel, topic, ref_id)   -- evita avisar dos veces lo mismo
);

CREATE TABLE report_exports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  kind        text NOT NULL,            -- 'inspeccion','mensual','nomina','charlas','epp'
  params      jsonb NOT NULL,
  file_url    text,
  created_by  uuid NOT NULL REFERENCES users,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Vistas derivadas ─────────────
CREATE VIEW v_findings AS
SELECT f.*,
       (f.status <> 'cerrado' AND f.due_on < current_date) AS overdue,
       (f.due_on - current_date)                           AS days_left
FROM findings f
WHERE f.deleted_at IS NULL;

CREATE VIEW v_worker_doc_status AS      -- semáforo: rojo / amarillo / verde
SELECT w.org_id, w.id AS worker_id, t.id AS type_id, t.name AS doc_name, d.expires_on,
       CASE
         WHEN d.id IS NULL                                     THEN 'rojo'   -- falta
         WHEN t.expires AND d.expires_on < current_date        THEN 'rojo'   -- vencido
         WHEN t.expires AND d.expires_on - current_date <= t.warn_days THEN 'amarillo'
         ELSE 'verde'
       END AS light
FROM workers w
JOIN document_types t ON t.org_id = w.org_id AND t.required
LEFT JOIN worker_documents d
       ON d.worker_id = w.id AND d.type_id = t.id AND d.superseded_by IS NULL
WHERE w.deleted_at IS NULL AND w.active;

CREATE VIEW v_site_kpis AS
SELECT f.org_id, f.site_id,
       count(*) FILTER (WHERE f.overdue)                         AS overdue,
       count(*) FILTER (WHERE f.status = 'cerrado')              AS closed,
       count(*)                                                  AS total,
       round(100.0 * count(*) FILTER (WHERE f.status = 'cerrado') / NULLIF(count(*), 0), 1) AS closed_pct
FROM v_findings f GROUP BY f.org_id, f.site_id;

-- ───────────── Aislamiento por organización (RLS) ─────────────
-- La API fija la organización por conexión: SET LOCAL app.org_id = '<uuid>';
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sites','workers','document_types','worker_documents','epp_items',
    'epp_deliveries','signatures','inspection_templates','inspections','findings',
    'notifications','report_exports','severity_policies']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY org_isolation ON %I
      USING (org_id = current_setting('app.org_id')::uuid)$p$, t);
  END LOOP;
END $$;
