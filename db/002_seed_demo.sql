-- Datos de demostración (sintéticos). Reproduce el prototipo del panel.
-- Las fechas son relativas a hoy, así que siempre hay vencidos y por vencer.
-- Se ejecuta como superusuario del proyecto (omite RLS). No usar en producción.

BEGIN;

INSERT INTO organizations (name, rut, active_sites_limit)
VALUES ('Montajes Demo SpA', '76123456-7', 3);

-- ───────────── Usuarios (perfiles; el login lo crea el proveedor de autenticación) ─────────────
INSERT INTO users (email, full_name, phone) VALUES
  ('admin@demo.hseq.cl',       'Daniela Pizarro',  '+56900000001'),
  ('prevencion@demo.hseq.cl',  'A. Flores',        '+56900000002'),
  ('gerencia@demo.hseq.cl',    'Ricardo Salazar',  '+56900000003'),
  ('munoz@demo.hseq.cl',       'J. Muñoz',         '+56900000004'),
  ('rojas@demo.hseq.cl',       'C. Rojas',         '+56900000005'),
  ('araya@demo.hseq.cl',       'M. Araya',         '+56900000006'),
  ('soto@demo.hseq.cl',        'P. Soto',          '+56900000007'),
  ('mandante@demo.hseq.cl',    'Cliente Minera Demo', NULL);

INSERT INTO memberships (org_id, user_id, role)
SELECT o.id, u.id, v.role::role_kind
FROM (VALUES
  ('admin@demo.hseq.cl','admin_org'), ('prevencion@demo.hseq.cl','prevencionista'),
  ('gerencia@demo.hseq.cl','gerencia'), ('munoz@demo.hseq.cl','supervisor'),
  ('rojas@demo.hseq.cl','supervisor'), ('araya@demo.hseq.cl','supervisor'),
  ('soto@demo.hseq.cl','supervisor'), ('mandante@demo.hseq.cl','mandante')
) v(email, role)
JOIN users u ON u.email = v.email
JOIN organizations o ON o.rut = '76123456-7';

-- ───────────── Obras ─────────────
INSERT INTO sites (org_id, name, client_name, address)
SELECT o.id, v.name, v.client, v.addr
FROM (VALUES
  ('Planta Concentradora, Antofagasta', 'Minera Demo',   'Antofagasta'),
  ('Ampliación Subestación Norte',      'Energía Demo',  'Copiapó'),
  ('Montaje Línea 220 kV',              'Transmisión Demo', 'Vallenar')
) v(name, client, addr)
JOIN organizations o ON o.rut = '76123456-7';

-- El mandante solo ve la primera obra
INSERT INTO site_access (site_id, user_id)
SELECT s.id, u.id FROM sites s, users u
WHERE s.name LIKE 'Planta Concentradora%' AND u.email = 'mandante@demo.hseq.cl';

-- ───────────── Plazos por criticidad ─────────────
INSERT INTO severity_policies (org_id, level, due_days)
SELECT o.id, v.level::severity, v.days
FROM (VALUES ('critico',1), ('grave',7), ('leve',30)) v(level, days)
JOIN organizations o ON o.rut = '76123456-7';

-- ───────────── Catálogo de documentos ─────────────
INSERT INTO document_types (org_id, name)
SELECT o.id, v.name
FROM (VALUES ('Contrato'),('ODI'),('Inducción'),('Examen altura'),('Licencia'),('EPP')) v(name)
JOIN organizations o ON o.rut = '76123456-7';

-- ───────────── Trabajadores ─────────────
INSERT INTO workers (org_id, rut, full_name, job_title)
SELECT o.id, v.rut, v.name, v.job
FROM (VALUES
  ('12345678-5','Luis Contreras','Soldador'),
  ('13456789-0','Marcelo Vera','Operador grúa'),
  ('15234567-8','Pedro Álvarez','Montajista'),
  ('11987654-3','Jorge Tapia','Eléctrico'),
  ('16543210-K','Rodrigo Mena','Ayudante'),
  ('17111222-4','Camilo Ibáñez','Capataz'),
  ('14765432-1','Fabián Núñez','Andamiero')
) v(rut, name, job)
JOIN organizations o ON o.rut = '76123456-7';

INSERT INTO worker_sites (worker_id, site_id)
SELECT w.id, s.id
FROM (VALUES
  ('12345678-5','Planta Concentradora, Antofagasta'), ('13456789-0','Ampliación Subestación Norte'),
  ('15234567-8','Montaje Línea 220 kV'),              ('11987654-3','Ampliación Subestación Norte'),
  ('16543210-K','Planta Concentradora, Antofagasta'), ('17111222-4','Montaje Línea 220 kV'),
  ('14765432-1','Planta Concentradora, Antofagasta')
) v(rut, site)
JOIN workers w ON w.rut = v.rut
JOIN sites s ON s.name = v.site AND s.org_id = w.org_id;

-- Días hasta el vencimiento (negativo = vencido). Documento ausente = no hay fila.
INSERT INTO worker_documents (org_id, worker_id, type_id, issued_on, expires_on)
SELECT w.org_id, w.id, t.id, current_date - 60, current_date + v.days
FROM (VALUES
  ('12345678-5','Contrato',400),('12345678-5','ODI',200),('12345678-5','Inducción',90),('12345678-5','Examen altura',-4),('12345678-5','EPP',60),
  ('13456789-0','Contrato',300),('13456789-0','ODI',150),('13456789-0','Inducción',120),('13456789-0','Examen altura',15),('13456789-0','Licencia',5),('13456789-0','EPP',80),
  ('15234567-8','Contrato',500),('15234567-8','ODI',220),('15234567-8','Inducción',200),('15234567-8','Examen altura',22),('15234567-8','Licencia',300),('15234567-8','EPP',40),
  ('11987654-3','Contrato',600),('11987654-3','Inducción',180),('11987654-3','Examen altura',90),('11987654-3','Licencia',250),('11987654-3','EPP',100),
  ('16543210-K','Contrato',100),('16543210-K','ODI',100),('16543210-K','Inducción',100),('16543210-K','Examen altura',300),('16543210-K','Licencia',400),('16543210-K','EPP',-2),
  ('17111222-4','Contrato',700),('17111222-4','ODI',300),('17111222-4','Inducción',250),('17111222-4','Examen altura',200),('17111222-4','Licencia',180),('17111222-4','EPP',150),
  ('14765432-1','Contrato',250),('14765432-1','ODI',100),('14765432-1','Inducción',28),('14765432-1','Examen altura',10),('14765432-1','Licencia',400),('14765432-1','EPP',25)
) v(rut, doc, days)
JOIN workers w ON w.rut = v.rut
JOIN document_types t ON t.org_id = w.org_id AND t.name = v.doc;

-- ───────────── Hallazgos ─────────────
INSERT INTO findings (org_id, number, site_id, origin, description, area, severity, status,
                      reported_by, assignee_id, due_on, closed_at, verified_by)
SELECT o.id, v.num, s.id, 'inspeccion', v.descr, v.area, v.sev::severity, v.st::finding_status,
       rep.id, asg.id, current_date + v.due,
       CASE WHEN v.st = 'cerrado' THEN now() END,
       CASE WHEN v.st = 'cerrado' THEN rep.id END
FROM (VALUES
  (133,'Cierre perimetral de excavación incompleto','Excavación E-2','critico','cerrado',-10,'Planta Concentradora, Antofagasta','munoz@demo.hseq.cl'),
  (134,'Falta kit antiderrames en zona de combustibles','Patio de combustibles','grave','abierto',5,'Montaje Línea 220 kV','araya@demo.hseq.cl'),
  (135,'Cables de extensión en suelo con aislación dañada','Sala de control','grave','cerrado',-8,'Ampliación Subestación Norte','soto@demo.hseq.cl'),
  (136,'Orden y aseo deficiente en comedor de faena','Comedor','leve','por_verificar',9,'Planta Concentradora, Antofagasta','araya@demo.hseq.cl'),
  (137,'Señalética de velocidad máxima deteriorada','Camino de acceso','leve','abierto',12,'Montaje Línea 220 kV','rojas@demo.hseq.cl'),
  (138,'Trabajador sin arnés con doble cabo en trabajo en altura','Torre T-14','critico','por_verificar',3,'Montaje Línea 220 kV','munoz@demo.hseq.cl'),
  (139,'Acopio de enfierradura bloquea vía de evacuación','Acceso poniente','grave','en_ejecucion',2,'Ampliación Subestación Norte','rojas@demo.hseq.cl'),
  (140,'Tablero eléctrico sin tapa frontal junto a zona de soldadura','Patio de equipos','critico','en_ejecucion',0,'Ampliación Subestación Norte','araya@demo.hseq.cl'),
  (141,'Extintor PQS de la bodega con inspección vencida','Bodega','grave','en_ejecucion',-3,'Planta Concentradora, Antofagasta','soto@demo.hseq.cl'),
  (142,'Andamio sin barandas en nivel 3, trabajadores en tránsito','Sector molienda','critico','abierto',-1,'Planta Concentradora, Antofagasta','munoz@demo.hseq.cl')
) v(num, descr, area, sev, st, due, site, assignee)
JOIN organizations o ON o.rut = '76123456-7'
JOIN sites s ON s.org_id = o.id AND s.name = v.site
JOIN users rep ON rep.email = 'prevencion@demo.hseq.cl'
JOIN users asg ON asg.email = v.assignee;

-- La próxima numeración parte en H-0143
ALTER SEQUENCE finding_number_seq RESTART WITH 143;

-- Bitácora mínima: un registro de creación por hallazgo
INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note)
SELECT f.id, f.reported_by, NULL, 'abierto', 'Hallazgo creado (datos de demostración)'
FROM findings f;

COMMIT;

-- Comprobaciones rápidas:
--   SELECT * FROM v_site_kpis;
--   SELECT w.full_name, s.doc_name, s.light FROM v_worker_doc_status s JOIN workers w ON w.id = s.worker_id WHERE s.light <> 'verde';
--   SELECT number, severity, status, due_on, overdue FROM v_findings ORDER BY due_on;
