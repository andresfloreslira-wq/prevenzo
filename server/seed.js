// Datos de demostración (sintéticos). Uso: npm run seed
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openDb, tx } from './db.js';
import { bootstrapOrg } from './bootstrap.js';
import { generatePassword, hashPassword } from './lib/security.js';
import { addDaysISO, todayISO } from './lib/rules.js';
import { computeDv } from './lib/rut.js';
import { demoSignature } from './lib/demo-signature.js';
import { demoPhoto } from './lib/demo-photo.js';
import { seedSgi } from './lib/sgi-seed.js';

const DEMO_RUT = '76123456-7';
export const DEMO_USERS = [
  ['admin@demo.hseq.cl', 'Daniela Pizarro', 'admin_org'],
  ['prevencion@demo.hseq.cl', 'A. Flores', 'prevencionista'],
  ['gerencia@demo.hseq.cl', 'Ricardo Salazar', 'gerencia'],
  ['munoz@demo.hseq.cl', 'J. Muñoz', 'supervisor'],
  ['rojas@demo.hseq.cl', 'C. Rojas', 'supervisor'],
  ['araya@demo.hseq.cl', 'M. Araya', 'supervisor'],
  ['soto@demo.hseq.cl', 'P. Soto', 'supervisor'],
  ['mandante@demo.hseq.cl', 'Cliente Minera Demo', 'mandante'],
];

// [nombre, mandante, dirección, latitud, longitud] (coordenadas de ejemplo en zonas despobladas).
const SITES = [
  ['Planta Concentradora, Antofagasta', 'Minera Demo', 'Antofagasta', -23.7562, -70.3089],
  ['Ampliación Subestación Norte', 'Energía Demo', 'Copiapó', -27.3412, -70.3624],
  ['Montaje Línea 220 kV', 'Transmisión Demo', 'Vallenar', -28.5528, -70.7186],
];

// Zonas de cada obra: desplazamiento (lat, lon) desde el centro de la obra. Alimentan el mapa de riesgo.
const ZONES = {
  0: { Molienda: [0, 0], 'Subestación eléctrica': [0.0019, 0.0024], Taller: [-0.0016, 0.0018], Bodega: [-0.0013, -0.0021], 'Patio de combustibles': [0.0021, -0.0016], 'Excavación E-2': [-0.0026, 0.0004], Comedor: [0.0006, 0.0031] },
  1: { 'Sala de control': [0, 0], 'Acceso poniente': [-0.0008, -0.0022], 'Patio de equipos': [0.0011, 0.0013] },
  2: { 'Patio de combustibles': [0, 0], 'Camino de acceso': [-0.0022, -0.0018], 'Torre T-14': [0.0025, 0.0021] },
};

// Historial de hallazgos ya cerrados en la planta, repartidos en los últimos meses: el riesgo se concentra
// en Molienda y va bajando, como se vería después de actuar. [zona, criticidad, meses atrás, días de cierre]
const HISTORY = [
  ['Molienda', 'critico', 5, 1], ['Molienda', 'grave', 5, 5], ['Molienda', 'grave', 5, 9], ['Molienda', 'critico', 4, 1],
  ['Molienda', 'grave', 4, 6], ['Molienda', 'leve', 4, 20], ['Molienda', 'grave', 3, 4], ['Molienda', 'critico', 3, 2],
  ['Molienda', 'leve', 2, 12], ['Molienda', 'grave', 2, 7], ['Molienda', 'leve', 1, 25],
  ['Subestación eléctrica', 'critico', 5, 1], ['Subestación eléctrica', 'grave', 4, 6], ['Subestación eléctrica', 'grave', 2, 8], ['Subestación eléctrica', 'grave', 1, 5],
  ['Taller', 'leve', 5, 15], ['Taller', 'grave', 3, 6], ['Taller', 'leve', 2, 30], ['Taller', 'grave', 1, 4],
  ['Patio de combustibles', 'grave', 4, 7], ['Patio de combustibles', 'critico', 2, 1], ['Patio de combustibles', 'grave', 1, 6],
  ['Bodega', 'leve', 3, 18], ['Comedor', 'leve', 4, 10], ['Excavación E-2', 'grave', 3, 5],
];
const HISTORY_TEXT = {
  critico: ['Trabajo en altura sin línea de vida', 'Tablero eléctrico energizado sin protección', 'Carga suspendida sobre personal en tránsito'],
  grave: ['Baranda de pasillo suelta', 'Extintor sin señalizar', 'Herramienta eléctrica con cable dañado', 'Derrame de aceite sin contener'],
  leve: ['Orden y aseo deficiente', 'Señalética desteñida', 'Pasillo con material acopiado'],
};

// docs: días hasta el vencimiento (negativo = vencido). Un documento ausente = falta.
const WORKERS = [
  ['12345678', 'Luis Contreras', 'Soldador', 0, { Contrato: 400, ODI: 200, Inducción: 90, 'Examen altura': -4, EPP: 60 }],
  ['13456789', 'Marcelo Vera', 'Operador grúa', 1, { Contrato: 300, ODI: 150, Inducción: 120, 'Examen altura': 15, Licencia: 5, EPP: 80 }],
  ['15234567', 'Pedro Álvarez', 'Montajista', 2, { Contrato: 500, ODI: 220, Inducción: 200, 'Examen altura': 22, Licencia: 300, EPP: 40 }],
  ['11987654', 'Jorge Tapia', 'Eléctrico', 1, { Contrato: 600, Inducción: 180, 'Examen altura': 90, Licencia: 250, EPP: 100 }],
  ['16543210', 'Rodrigo Mena', 'Ayudante', 0, { Contrato: 100, ODI: 100, Inducción: 100, 'Examen altura': 300, Licencia: 400, EPP: -2 }],
  ['17111222', 'Camilo Ibáñez', 'Capataz', 2, { Contrato: 700, ODI: 300, Inducción: 250, 'Examen altura': 200, Licencia: 180, EPP: 150 }],
  ['14765432', 'Fabián Núñez', 'Andamiero', 0, { Contrato: 250, ODI: 100, Inducción: 28, 'Examen altura': 10, Licencia: 400, EPP: 25 }],
];

// [n°, descripción, área, criticidad, estado, plazo (días desde hoy), obra, responsable, cerrado hace (días)]
const FINDINGS = [
  [133, 'Cierre perimetral de excavación incompleto', 'Excavación E-2', 'critico', 'cerrado', -10, 0, 'munoz', 12],
  [134, 'Falta kit antiderrames en zona de combustibles', 'Patio de combustibles', 'grave', 'abierto', 5, 2, 'araya'],
  [135, 'Cables de extensión en suelo con aislación dañada', 'Sala de control', 'grave', 'cerrado', -8, 1, 'soto', 6],
  [136, 'Orden y aseo deficiente en comedor de faena', 'Comedor', 'leve', 'por_verificar', 9, 0, 'araya'],
  [137, 'Señalética de velocidad máxima deteriorada', 'Camino de acceso', 'leve', 'abierto', 12, 2, 'rojas'],
  [138, 'Trabajador sin arnés con doble cabo en trabajo en altura', 'Torre T-14', 'critico', 'por_verificar', 3, 2, 'munoz'],
  [139, 'Acopio de enfierradura bloquea vía de evacuación', 'Acceso poniente', 'grave', 'en_ejecucion', 2, 1, 'rojas'],
  [140, 'Tablero eléctrico sin tapa frontal junto a zona de soldadura', 'Patio de equipos', 'critico', 'en_ejecucion', 0, 1, 'araya'],
  [141, 'Extintor PQS de la bodega con inspección vencida', 'Bodega', 'grave', 'en_ejecucion', -3, 0, 'soto'],
  [142, 'Andamio sin barandas en nivel 3, trabajadores en tránsito', 'Molienda', 'critico', 'abierto', -1, 0, 'munoz'],
];

const STEPS = ['abierto', 'en_ejecucion', 'por_verificar', 'cerrado'];
const DUE_DAYS = { critico: 1, grave: 7, leve: 30 };
const clampBack = (offset, today) => Math.min(offset, Number(today.slice(8, 10)) - 1);

// Punto GPS dentro de una zona, con una pequeña dispersión determinística (unos 20 a 40 m).
function zonePoint(site, area, k) {
  const [dLat, dLon] = ZONES[site.idx]?.[area] ?? [0, 0];
  const jLat = (((k * 37) % 11) - 5) * 0.00007;
  const jLon = (((k * 53) % 13) - 6) * 0.00007;
  return { lat: Number((site.lat + dLat + jLat).toFixed(6)), lon: Number((site.lon + dLon + jLon).toFixed(6)) };
}

const monthsBack = (today, n, day) => {
  const [y, m] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - n, day));
  return d.toISOString().slice(0, 10);
};

export function seedDemo(db, { password, today = todayISO(), dataDir = null }) {
  const hash = hashPassword(password);
  return tx(db, () => {
    const orgId = randomUUID();
    db.prepare('INSERT INTO organizations (id, name, rut) VALUES (?,?,?)').run(orgId, 'Montajes Demo SpA', DEMO_RUT);
    bootstrapOrg(db, orgId);

    const users = {};
    for (const [email, name, role] of DEMO_USERS) {
      const id = randomUUID();
      users[email.split('@')[0]] = id;
      db.prepare('INSERT INTO users (id, org_id, email, full_name, role, password_hash) VALUES (?,?,?,?,?,?)').run(id, orgId, email, name, role, hash);
    }

    const siteRows = SITES.map(([name, client, address, lat, lon], idx) => {
      const id = randomUUID();
      db.prepare('INSERT INTO sites (id, org_id, name, client_name, address, lat, lon) VALUES (?,?,?,?,?,?,?)').run(id, orgId, name, client, address, lat, lon);
      return { id, idx, lat, lon };
    });
    const sites = siteRows.map((x) => x.id);

    // Fotos de ejemplo (solo si hay carpeta de datos donde guardarlas).
    let photoSeq = 0;
    const addPhoto = (findingId, severity, at, point, by, kind = 'hallazgo') => {
      if (!dataDir) return;
      photoSeq += 1;
      const buf = demoPhoto(photoSeq, severity);
      const fileId = randomUUID();
      fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
      fs.writeFileSync(path.join(dataDir, 'uploads', `${fileId}.png`), buf);
      db.prepare('INSERT INTO files (id, org_id, filename, mime, ext, size, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(fileId, orgId, kind, 'image/png', 'png', buf.length, by, at);
      db.prepare('INSERT INTO finding_media (id, finding_id, file_id, kind, lat, lon, taken_at, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomUUID(), findingId, fileId, kind, point?.lat ?? null, point?.lon ?? null, at, at);
    };
    db.prepare('INSERT INTO site_access (site_id, user_id) VALUES (?,?)').run(sites[0], users.mandante);

    const typeIds = Object.fromEntries(db.prepare('SELECT name, id FROM document_types WHERE org_id = ?').all(orgId).map((t) => [t.name, t.id]));
    const workers = WORKERS.map(([body, name, job, siteIdx, docs]) => {
      const id = randomUUID();
      db.prepare('INSERT INTO workers (id, org_id, rut, full_name, job_title, site_id) VALUES (?,?,?,?,?,?)').run(id, orgId, `${body}-${computeDv(body)}`, name, job, sites[siteIdx]);
      for (const [docName, days] of Object.entries(docs)) {
        db.prepare('INSERT INTO worker_documents (id, org_id, worker_id, type_id, issued_on, expires_on, uploaded_by) VALUES (?,?,?,?,?,?,?)')
          .run(randomUUID(), orgId, id, typeIds[docName], addDaysISO(today, -60), addDaysISO(today, days), users.prevencion);
      }
      return { id, siteIdx };
    });

    FINDINGS.forEach(([num, description, area, severity, status, due, siteIdx, assignee, closedAgo], i) => {
      const id = randomUUID();
      const createdOn = addDaysISO(today, due - DUE_DAYS[severity]);
      const closedAt = status === 'cerrado' ? `${addDaysISO(today, -closedAgo)}T15:00:00.000Z` : null;
      const point = zonePoint(siteRows[siteIdx], area, num);
      db.prepare(`INSERT INTO findings (id, org_id, number, site_id, description, area, severity, status, reported_by, assignee_id, due_on, closed_at, verified_by, created_at, lat, lon)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, orgId, num, sites[siteIdx], description, area, severity, status, users.prevencion, users[assignee], addDaysISO(today, due), closedAt, closedAt ? users.prevencion : null, `${createdOn}T12:00:00.000Z`, point.lat, point.lon);
      addPhoto(id, severity, `${createdOn}T12:00:00.000Z`, point, users.prevencion);
      if (status === 'por_verificar' || status === 'cerrado') addPhoto(id, 'leve', `${addDaysISO(today, -(closedAgo ?? 1))}T14:00:00.000Z`, point, users[assignee], 'cierre');
      STEPS.slice(0, STEPS.indexOf(status) + 1).forEach((step, k) => {
        db.prepare('INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note, at) VALUES (?,?,?,?,?,?)')
          .run(id, users.prevencion, k === 0 ? null : STEPS[k - 1], step, k === 0 ? 'Hallazgo creado' : null, `${createdOn}T1${Math.min(k, 9)}:00:00.000Z`);
      });
      return i;
    });

    // Historial cerrado de la planta (números 100 a 132, antes de los hallazgos vigentes).
    HISTORY.forEach(([area, severity, back, closeDays], k) => {
      const id = randomUUID();
      const num = 100 + k;
      const createdOn = monthsBack(today, back, 3 + ((k * 7) % 22));
      const closedOn = addDaysISO(createdOn, closeDays);
      const point = zonePoint(siteRows[0], area, num);
      const texts = HISTORY_TEXT[severity];
      const by = [users.munoz, users.rojas, users.araya, users.soto][k % 4];
      db.prepare(`INSERT INTO findings (id, org_id, number, site_id, description, area, severity, status, reported_by, assignee_id, due_on, closed_at, verified_by, created_at, lat, lon)
                  VALUES (?,?,?,?,?,?,?,'cerrado',?,?,?,?,?,?,?,?)`)
        .run(id, orgId, num, sites[0], texts[k % texts.length], area, severity, by, by, addDaysISO(createdOn, DUE_DAYS[severity]),
          `${closedOn}T15:00:00.000Z`, users.prevencion, `${createdOn}T12:00:00.000Z`, point.lat, point.lon);
      db.prepare("INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note, at) VALUES (?,?,NULL,'abierto','Hallazgo creado',?)").run(id, by, `${createdOn}T12:00:00.000Z`);
      db.prepare("INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note, at) VALUES (?,?,'por_verificar','cerrado',NULL,?)").run(id, users.prevencion, `${closedOn}T15:00:00.000Z`);
      addPhoto(id, severity, `${createdOn}T12:00:00.000Z`, point, by);
    });

    seedExtras(db, { orgId, today, siteRows, users, workers });

    const siteAt = (i) => sites[i % sites.length];
    [0, 1, 2, 3, 5, 6].forEach((back, i) => {
      const id = randomUUID();
      const performed = `${addDaysISO(today, -clampBack(back, today))}T13:00:00.000Z`;
      db.prepare('INSERT INTO charlas (id, org_id, site_id, kind, topic, notes, performed_at, conducted_by) VALUES (?,?,?,?,?,?,?,?)')
        .run(id, orgId, siteAt(i), i % 3 === 2 ? 'ast' : 'charla5', ['Trabajo en altura', 'Orden y aseo', 'Uso de EPP', 'Riesgo eléctrico', 'Manejo manual de cargas', 'Prevención de caídas'][i], null, performed, users.munoz);
      workers.filter((w, k) => (k + i) % 2 === 0 || k < 2).slice(0, 5).forEach((w, k) => {
        db.prepare('INSERT INTO charla_attendees (charla_id, worker_id, signature_png, signed_at) VALUES (?,?,?,?)').run(id, w.id, demoSignature(i * 7 + k), performed);
      });
    });

    const templates = db.prepare('SELECT id, items_json FROM templates WHERE org_id = ? ORDER BY name').all(orgId);
    [0, 2, 4].forEach((back, i) => {
      const t = templates[i % templates.length];
      const answers = JSON.parse(t.items_json).map((it, k) => ({ item_id: it.id, result: i === 0 && k === 0 ? 'no_cumple' : 'cumple', note: i === 0 && k === 0 ? 'Acopio de material en pasillo' : null, finding_id: null }));
      const performed = `${addDaysISO(today, -clampBack(back, today))}T14:00:00.000Z`;
      db.prepare("INSERT INTO inspections (id, org_id, site_id, template_id, inspector_id, status, scheduled_for, performed_at, answers_json) VALUES (?,?,?,?,?,'realizada',?,?,?)")
        .run(randomUUID(), orgId, siteAt(i), t.id, users.prevencion, performed.slice(0, 10), performed, JSON.stringify(answers));
    });
    [3, -2].forEach((ahead, i) => {
      db.prepare("INSERT INTO inspections (id, org_id, site_id, template_id, inspector_id, status, scheduled_for) VALUES (?,?,?,?,?,'programada',?)")
        .run(randomUUID(), orgId, siteAt(i + 1), templates[i].id, users.prevencion, addDaysISO(today, ahead));
    });

    const epp = db.prepare('SELECT id FROM epp_items WHERE org_id = ? ORDER BY name').all(orgId);
    workers.slice(0, 4).forEach((w, i) => {
      db.prepare('INSERT INTO epp_deliveries (id, org_id, worker_id, item_id, quantity, delivered_on, delivered_by, signature_png) VALUES (?,?,?,?,?,?,?,?)')
        .run(randomUUID(), orgId, w.id, epp[i].id, 1, addDaysISO(today, -20 - i), users.prevencion, demoSignature(i + 3));
    });
    seedSgi(db, { orgId, users, today });
    return { orgId };
  });
}

// Datos de ejemplo de los módulos de accidentes, IPER y permisos (se pueden agregar a una demo ya cargada).
export function seedExtras(db, { orgId, today = todayISO(), siteRows, users, workers }) {
  const sites = siteRows.map((x) => x.id);
  // Horas hombre y dotación de los últimos 12 meses por obra (base de los índices).
  const DOTACION = [62, 38, 45];
  for (let back = 0; back < 12; back++) {
    const month = monthsBack(today, back, 1).slice(0, 7);
    siteRows.forEach((site, i) => {
      const workersAvg = DOTACION[i] + ((back * 3 + i * 5) % 7) - 3;
      const hours = Math.round(workersAvg * 180 * (back === 0 ? Number(today.slice(8, 10)) / 30 : 1));
      db.prepare('INSERT INTO worked_hours (org_id, site_id, month, hours, workers_avg) VALUES (?,?,?,?,?)').run(orgId, site.id, month, hours, workersAvg);
    });
  }

  // Accidentes e incidentes del último año, ya investigados, con sus acciones cerradas.
  // [meses atrás, día, obra, tipo, clasificación, trabajador, zona, descripción, parte, lesión, días perdidos, causa inmediata, causa básica, acción]
  const ACCIDENTS = [
    [10, 14, 0, 'trabajo', 'con_tiempo_perdido', 4, 'Molienda', 'Al bajar del andamio sin tres puntos de apoyo, el trabajador resbala y cae desde 1,2 m.', 'Tobillo izquierdo', 'Esguince', 12,
      'Descenso sin tres puntos de apoyo; peldaño con barro.', 'Falta de supervisión en cambio de turno; procedimiento de andamios no instruido al personal nuevo.', 'Instruir procedimiento de andamios a todo el personal nuevo'],
    [7, 3, 0, 'trabajo', 'sin_tiempo_perdido', 0, 'Taller', 'Corte superficial en la mano al manipular plancha sin guantes anticorte.', 'Mano derecha', 'Corte', 0,
      'Manipulación de plancha sin guantes adecuados.', 'Guantes anticorte no disponibles en bodega.', 'Mantener stock mínimo de guantes anticorte'],
    [5, 21, 1, 'trayecto', 'con_tiempo_perdido', 3, null, 'Caída en bicicleta camino a la faena.', 'Muñeca derecha', 'Fractura', 30, null, null, null],
    [3, 9, 0, 'trabajo', 'con_tiempo_perdido', 6, 'Patio de combustibles', 'Proyección de partícula al ojo durante esmerilado sin careta facial.', 'Ojo derecho', 'Cuerpo extraño', 3,
      'Esmerilado sin careta facial.', 'Análisis de riesgo de la tarea no consideró proyección de partículas.', 'Actualizar AST de esmerilado e incluir careta facial'],
    [2, 16, 2, 'incidente', 'sin_lesion', null, 'Torre T-14', 'Caída de herramienta desde 15 m sin personas en la zona de exclusión.', null, null, 0,
      'Herramienta sin amarra.', 'No se exige amarre de herramientas en trabajos en altura.', 'Exigir amarre de herramientas en altura'],
    [1, 6, 0, 'incidente', 'sin_lesion', null, 'Subestación eléctrica', 'Camioneta retrocede sin señalero y casi golpea a un peatón.', null, null, 0,
      'Retroceso sin señalero.', 'Falta de segregación de vías peatonales.', 'Demarcar vía peatonal en acceso a subestación'],
  ];
  let actionNumber = 90;
  ACCIDENTS.forEach(([back, day, siteIdx, kind, cls, workerIdx, area, desc, part, injury, lost, imm, root, action], k) => {
    const id = randomUUID();
    const occurredOn = monthsBack(today, back, day);
    const point = area ? zonePoint(siteRows[siteIdx], area, 200 + k) : { lat: null, lon: null };
    db.prepare(`INSERT INTO accidents (id, org_id, number, site_id, occurred_at, kind, classification, worker_id, area, description, body_part, injury,
                                       lost_days, diat_number, immediate_causes, root_causes, status, lat, lon, reported_by)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'cerrado',?,?,?)`)
      .run(id, orgId, k + 1, sites[siteIdx], `${occurredOn}T14:30:00.000Z`, kind, cls, workerIdx === null ? null : workers[workerIdx].id, area, desc, part, injury,
        lost, kind === 'incidente' ? null : `DIAT-${2026000 + k * 17}`, imm, root, point.lat, point.lon, users.prevencion);
    if (action) {
      const fid = randomUUID();
      const created = addDaysISO(occurredOn, 2);
      db.prepare(`INSERT INTO findings (id, org_id, number, site_id, accident_id, origin, description, area, severity, status, reported_by, assignee_id, due_on, closed_at, verified_by, created_at, lat, lon)
                  VALUES (?,?,?,?,?,'incidente',?,?,'grave','cerrado',?,?,?,?,?,?,?,?)`)
        .run(fid, orgId, actionNumber++, sites[siteIdx], id, `A-${String(k + 1).padStart(4, '0')}: ${action}`, area, users.prevencion, users.munoz,
          addDaysISO(created, 7), `${addDaysISO(created, 5)}T15:00:00.000Z`, users.prevencion, `${created}T12:00:00.000Z`, point.lat, point.lon);
      db.prepare("INSERT INTO finding_events (finding_id, actor_id, from_status, to_status, note, at) VALUES (?,?,NULL,'abierto','Acción correctiva del accidente',?)").run(fid, users.prevencion, `${created}T12:00:00.000Z`);
    }
  });

  // Matriz IPER de la planta: [proceso, actividad, peligro, riesgo, P, C, controles, P residual, C residual]
  const IPER = [
    ['Mantención mecánica', 'Cambio de revestimientos de molino', 'Energía mecánica almacenada', 'Atrapamiento', 4, 4,
      [['ingenieria', 'Bloqueo y etiquetado (LOTO) con candado personal'], ['administrativo', 'Procedimiento de trabajo seguro y AST'], ['epp', 'Guantes anticorte y casco']], 1, 4],
    ['Mantención mecánica', 'Trabajo en altura en estructura de chancado', 'Trabajo sobre 1,8 m', 'Caída a distinto nivel', 2, 4,
      [['ingenieria', 'Andamio certificado con barandas'], ['epp', 'Arnés con doble cabo y línea de vida']], 1, 4],
    ['Operación planta', 'Recorrido de inspección en molienda', 'Ruido sobre 85 dB(A)', 'Hipoacusia', 4, 2,
      [['administrativo', 'Señalización de zona de ruido'], ['epp', 'Protector auditivo tipo fono']], 2, 2],
    ['Operación planta', 'Manejo de reactivos', 'Sustancias corrosivas', 'Quemadura química', 2, 4,
      [['ingenieria', 'Ducha y lavaojos de emergencia operativos'], ['administrativo', 'Hojas de seguridad disponibles'], ['epp', 'Careta facial y guantes de nitrilo']], 1, 2],
    ['Logística', 'Tránsito de camionetas en patio', 'Vehículos en movimiento', 'Atropello', 2, 4, [['administrativo', 'Velocidad máxima 20 km/h']], null, null],
    ['Bodega', 'Almacenamiento de materiales', 'Material apilado en altura', 'Golpeado por caída de objetos', 2, 2, [], null, null],
    ['Eléctrica', 'Intervención de tableros', 'Energía eléctrica', 'Contacto eléctrico', 4, 4, [['administrativo', 'Permiso de trabajo eléctrico']], null, null],
  ];
  for (const [process, activity, hazard, risk, p, c, ctrls, rp, rc] of IPER) {
    db.prepare(`INSERT INTO iper_rows (id, org_id, site_id, process, activity, hazard, risk, probability, consequence, controls_json, responsible_id,
                residual_probability, residual_consequence, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(randomUUID(), orgId, sites[0], process, activity, hazard, risk, p, c, JSON.stringify(ctrls.map(([type, text]) => ({ type, text }))),
        users.prevencion, rp, rc, users.prevencion);
  }

  // Permisos de trabajo: uno vigente, uno por aprobar y uno cerrado.
  const nowMs = Date.now();
  const iso = (h) => new Date(nowMs + h * 3600000).toISOString();
  const PERMITS = [
    ['altura', 'Torre de chancado', 'Cambio de luminarias en estructura a 12 m', -2, 6, 'aprobado', [5, 2]],
    ['caliente', 'Taller', 'Soldadura de soportes de cañería', 1, 9, 'solicitado', [1, 5]],
    ['electrico', 'Subestación eléctrica', 'Cambio de interruptor en tablero TG-2', -30, -24, 'cerrado', [3]],
  ];
  PERMITS.forEach(([type, area, description, from, to, status, team], k) => {
    const id = randomUUID();
    const checklistDef = { altura: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'], caliente: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'], electrico: ['el1', 'el2', 'el3', 'el4', 'el5', 'el6'] }[type];
    const answers = checklistDef.map((cid) => ({ id: cid, answer: 'si' }));
    db.prepare(`INSERT INTO permits (id, org_id, number, site_id, type, area, description, starts_at, ends_at, status, checklist_json, measurements_json, requested_by,
                approved_by, approved_at, closed_by, closed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, orgId, k + 1, sites[0], type, area, description, iso(from), iso(to), status, JSON.stringify(answers), '{}', users.munoz,
        status === 'solicitado' ? null : users.prevencion, status === 'solicitado' ? null : iso(from - 0.5),
        status === 'cerrado' ? users.munoz : null, status === 'cerrado' ? iso(to - 0.2) : null);
    for (const wi of team) db.prepare('INSERT INTO permit_workers (permit_id, worker_id, signature_png, signed_at) VALUES (?,?,?,?)').run(id, workers[wi].id, demoSignature(20 + wi), iso(from - 1));
    db.prepare("INSERT INTO permit_events (permit_id, actor_id, from_status, to_status, note, at) VALUES (?,?,NULL,'solicitado','Permiso solicitado',?)").run(id, users.munoz, iso(from - 1));
  });

}

// Completa una empresa de demostración creada antes de que existieran estos módulos.
export function addDemoExtras(db, today = todayISO()) {
  const org = db.prepare('SELECT id FROM organizations WHERE rut = ?').get(DEMO_RUT);
  if (!org) return false;
  const people = Object.fromEntries(db.prepare('SELECT email, id FROM users WHERE org_id = ?').all(org.id).map((u) => [u.email.split('@')[0], u.id]));
  tx(db, () => seedSgi(db, { orgId: org.id, users: people, today }));
  const has = db.prepare('SELECT (SELECT COUNT(*) FROM iper_rows WHERE org_id = ?) + (SELECT COUNT(*) FROM accidents WHERE org_id = ?) + (SELECT COUNT(*) FROM permits WHERE org_id = ?) AS n').get(org.id, org.id, org.id).n;
  if (has > 0) return false;
  const users = Object.fromEntries(db.prepare('SELECT email, id FROM users WHERE org_id = ?').all(org.id).map((u) => [u.email.split('@')[0], u.id]));
  const siteRows = SITES.map(([name, , , lat, lon], idx) => {
    const row = db.prepare('SELECT id, lat, lon FROM sites WHERE org_id = ? AND name = ?').get(org.id, name);
    if (row && row.lat === null) db.prepare('UPDATE sites SET lat = ?, lon = ? WHERE id = ?').run(lat, lon, row.id);
    return row ? { id: row.id, idx, lat, lon } : null;
  });
  if (siteRows.some((x) => !x)) return false;
  const workers = WORKERS.map(([body]) => db.prepare('SELECT id FROM workers WHERE org_id = ? AND rut = ?').get(org.id, `${body}-${computeDv(body)}`));
  if (workers.some((w) => !w)) return false;
  tx(db, () => seedExtras(db, { orgId: org.id, today, siteRows, users, workers }));
  return true;
}

function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const dataDir = path.resolve(process.env.HSEQ_DATA ?? path.join(root, 'data'));
  const db = openDb(path.join(dataDir, 'hseq.db'));
  if (db.prepare('SELECT 1 FROM organizations WHERE rut = ?').get(DEMO_RUT)) {
    process.stdout.write('Los datos de demostración ya están cargados. Borra la carpeta data/ para empezar de nuevo.\n');
    return;
  }
  const password = process.env.HSEQ_DEMO_PASSWORD ?? generatePassword();
  seedDemo(db, { password, dataDir });
  const file = path.join(dataDir, 'credenciales-demo.txt');
  const lines = ['Usuarios de demostración (todos con la misma contraseña)', `Contraseña: ${password}`, '', ...DEMO_USERS.map(([email, name, role]) => `${email}  ${role}  ${name}`)];
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  process.stdout.write(`Datos de demostración cargados.\nUsuarios y contraseña guardados en: ${file}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
