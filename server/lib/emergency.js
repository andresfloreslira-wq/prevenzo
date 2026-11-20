// Plan de emergencia por obra: DS 44 arts. 18-20, DS 594 arts. 37, 42, 44-52 y 98 bis, DS 132 (minería)
// y la guía SENAPRED (ex ONEMI, Res. Ex. 1280/2019) con la metodología ACCEDER.
// Las tablas se crean aquí (no en schema.sql) y se aseguran en cada uso.
import { randomUUID } from 'node:crypto';
import { addDaysISO, diffDays, todayISO } from './rules.js';
import { notifyRoles } from './notify.js';
import { esc, fmtDate } from './report-html.js';
import { gpsBlock } from './gps-block.js';

// ───────────── Esquema ─────────────
const READY = new WeakSet();
const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

export function ensureEmergencySchema(db) {
  if (READY.has(db)) return;
  db.exec(`
CREATE TABLE IF NOT EXISTS emergency_plans (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1, valid_from TEXT,
  activity TEXT, headcount INTEGER, shifts TEXT, address TEXT, surface_m2 REAL,
  meeting_point TEXT, alarm_signal TEXT,
  is_mining INTEGER NOT NULL DEFAULT 0, underground INTEGER NOT NULL DEFAULT 0, hazmat INTEGER NOT NULL DEFAULT 0,
  approved_by_name TEXT, approved_by_role TEXT, approved_on TEXT,
  procedures_json TEXT NOT NULL DEFAULT '{}', checklist_json TEXT NOT NULL DEFAULT '{}',
  training_verified_on TEXT, training_note TEXT, notes TEXT,
  created_by TEXT, created_at TEXT NOT NULL DEFAULT ${NOW}, updated_at TEXT,
  UNIQUE (org_id, site_id)
);
CREATE TABLE IF NOT EXISTS emergency_revisions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL, plan_id TEXT NOT NULL,
  version INTEGER NOT NULL, revised_on TEXT NOT NULL, reason TEXT NOT NULL, description TEXT,
  drill_id TEXT, previous_approver TEXT, user_id TEXT, user_name TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_emg_rev_site ON emergency_revisions (org_id, site_id, revised_on);
CREATE TABLE IF NOT EXISTS emergency_roles (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  kind TEXT NOT NULL, name TEXT NOT NULL, role_title TEXT, area TEXT, phone TEXT,
  worker_id TEXT, trained_on TEXT, notes TEXT, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_emg_roles_site ON emergency_roles (org_id, site_id);
CREATE TABLE IF NOT EXISTS emergency_threats (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  threat_key TEXT NOT NULL, name TEXT NOT NULL, grp TEXT NOT NULL DEFAULT 'opcional',
  mandatory INTEGER NOT NULL DEFAULT 0, selected INTEGER NOT NULL DEFAULT 0,
  likelihood INTEGER, impact INTEGER, history TEXT, notes TEXT,
  response_json TEXT NOT NULL DEFAULT '{}', custom INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT, created_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (org_id, site_id, threat_key)
);
CREATE TABLE IF NOT EXISTS emergency_contacts (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'externo', preset_key TEXT, name TEXT NOT NULL, organization TEXT,
  phone TEXT, alt_phone TEXT, notes TEXT, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_emg_contacts_site ON emergency_contacts (org_id, site_id);
CREATE TABLE IF NOT EXISTS emergency_resources (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  kind TEXT NOT NULL, code TEXT, location TEXT, details_json TEXT NOT NULL DEFAULT '{}',
  last_service TEXT, next_service TEXT, active INTEGER NOT NULL DEFAULT 1,
  lat REAL, lon REAL, updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_emg_res_site ON emergency_resources (org_id, site_id, kind);
CREATE TABLE IF NOT EXISTS emergency_vulnerable (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  full_name TEXT NOT NULL, condition TEXT NOT NULL, needs TEXT, helper_name TEXT, accessible_route TEXT,
  area TEXT, notes TEXT, created_by TEXT, created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS emergency_actions (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  measure TEXT NOT NULL, threat_key TEXT, priority TEXT NOT NULL DEFAULT 'media', owner TEXT,
  start_on TEXT, due_on TEXT, budget INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pendiente',
  verification TEXT, source TEXT NOT NULL DEFAULT 'manual', source_ref TEXT, done_on TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS idx_emg_actions_site ON emergency_actions (org_id, site_id);
CREATE TABLE IF NOT EXISTS emergency_drills (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'programado', kind TEXT NOT NULL DEFAULT 'terreno',
  threat_key TEXT, scenario TEXT, scheduled_on TEXT, held_on TEXT, held_time TEXT,
  scope TEXT, announced INTEGER, participants INTEGER, externals TEXT, observers TEXT,
  alarm_to_evac_s INTEGER, total_evac_s INTEGER, count_complete INTEGER, missing_people INTEGER,
  evaluation_json TEXT NOT NULL DEFAULT '{}', findings TEXT, conclusions TEXT,
  created_by TEXT, created_at TEXT NOT NULL DEFAULT ${NOW}, updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_emg_drills_site ON emergency_drills (org_id, site_id, held_on);
CREATE TABLE IF NOT EXISTS emergency_heat_log (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  log_date TEXT NOT NULL, level TEXT NOT NULL, max_temp REAL, source TEXT, measures TEXT,
  user_id TEXT, user_name TEXT, created_at TEXT NOT NULL DEFAULT ${NOW},
  UNIQUE (org_id, site_id, log_date)
);
CREATE TABLE IF NOT EXISTS emergency_coordination (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL, site_id TEXT NOT NULL,
  employer_name TEXT NOT NULL, rut TEXT, relation TEXT, contact_name TEXT, phone TEXT,
  plan_exchanged_on TEXT, joint_drill_on TEXT, notes TEXT,
  created_at TEXT NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS emergency_notify_log (
  org_id TEXT NOT NULL, site_id TEXT NOT NULL, kind TEXT NOT NULL, period TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT ${NOW},
  PRIMARY KEY (org_id, site_id, kind, period)
);`);
  // GPS del simulacro registrado en terreno (columnas agregadas después).
  const drillCols = new Set(db.prepare('PRAGMA table_info(emergency_drills)').all().map((c) => c.name));
  for (const [col, type] of [['lat', 'REAL'], ['lon', 'REAL'], ['gps_accuracy', 'REAL'], ['gps_at', 'TEXT']]) {
    if (!drillCols.has(col)) db.exec(`ALTER TABLE emergency_drills ADD COLUMN ${col} ${type}`);
  }
  READY.add(db);
}

// ───────────── Fechas ─────────────
export function addMonthsISO(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const maxDate = (...l) => l.filter(Boolean).sort().at(-1) ?? null;
// Semana ISO aproximada (lunes como inicio): clave para no avisar más de una vez por semana.
const weekKey = (iso) => addDaysISO(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

// ───────────── Catálogos ─────────────
export const THREAT_GROUPS = { obligatoria: 'Obligatorias (guía SENAPRED)', natural: 'Naturales y climáticas', antropica: 'Tecnológicas y de origen humano', mineria: 'Minería (DS 132)' };
export const THREATS = [
  ['sismo', 'Sismo', 'obligatoria', 3, 3],
  ['corte_agua', 'Corte de agua', 'obligatoria', 2, 1],
  ['corte_energia', 'Corte de energía eléctrica', 'obligatoria', 3, 1],
  ['incendio', 'Incendio estructural', 'obligatoria', 2, 3],
  ['robo_asalto', 'Robo o asalto', 'obligatoria', 2, 2],
  ['tsunami', 'Tsunami', 'natural'],
  ['aluvion', 'Aluvión o remoción en masa', 'natural'],
  ['desborde', 'Desborde de cauces', 'natural'],
  ['inundacion', 'Inundación por lluvias', 'natural'],
  ['erupcion', 'Erupción volcánica', 'natural'],
  ['nevazon', 'Nevazón o temporal', 'natural'],
  ['marejada', 'Marejada', 'natural'],
  ['incendio_forestal', 'Incendio forestal', 'natural'],
  ['calor_extremo', 'Calor extremo (DS 594 art. 98 bis)', 'natural'],
  ['orden_publico', 'Alteración del orden público', 'antropica'],
  ['fuga_gas', 'Fuga de gas', 'antropica'],
  ['derrame', 'Derrame de sustancias peligrosas', 'antropica'],
  ['accidente_grave', 'Accidente grave o fatal', 'antropica'],
  ['emergencia_medica', 'Emergencia médica', 'antropica'],
  ['explosion', 'Explosión', 'antropica'],
  ['derrumbe', 'Derrumbe o estallido de roca', 'mineria'],
  ['atrapamiento', 'Atrapamiento en mina subterránea', 'mineria'],
  ['incendio_mina', 'Incendio en mina', 'mineria'],
].map(([key, name, grp, likelihood = null, impact = null]) => ({ key, name, grp, mandatory: grp === 'obligatoria', likelihood, impact }));
export const MANDATORY_THREATS = THREATS.filter((t) => t.mandatory).map((t) => t.key);

// Probabilidad (1 baja, 2 media, 3 alta) × impacto (1 leve, 2 moderado, 3 grave).
export function threatPriority(likelihood, impact) {
  if (!likelihood || !impact) return null;
  const s = likelihood * impact;
  return s >= 6 ? 'alta' : s >= 3 ? 'media' : 'baja';
}

export const ACCEDER = [
  ['instrucciones', 'Qué hacen los trabajadores'],
  ['alerta', 'A · Alerta'],
  ['alarma', 'A · Alarma'],
  ['comunicaciones', 'C · Comunicaciones'],
  ['coordinacion', 'C · Coordinación'],
  ['evaluacion_primaria', 'E · Evaluación primaria'],
  ['decisiones', 'D · Decisiones'],
  ['evaluacion_secundaria', 'E · Evaluación secundaria'],
  ['readecuacion', 'R · Readecuación'],
];
const ACCEDER_KEYS = ACCEDER.map(([k]) => k);

const GENERIC = {
  comunicaciones: 'Quien detecta la emergencia avisa de inmediato al coordinador (radio, teléfono o en persona). El coordinador activa el árbol de llamadas: líderes de área, brigada, jefatura de la obra y, si corresponde, servicios externos (SAMU 131, Bomberos 132, Carabineros 133) y el organismo administrador. Al llamar, dar datos claros: qué pasó, dónde (dirección y referencia de acceso), cuántas personas afectadas y qué se necesita. Si cae la red celular, usar radios o mensajes de texto.',
  coordinacion: 'El coordinador de emergencia dirige la respuesta desde un lugar seguro; los líderes de área o piso guían a su gente y la brigada que corresponde actúa con su equipo. Cuando llegan Bomberos, SAMU o Carabineros, el coordinador los recibe, les informa (personas faltantes, riesgos presentes, ubicación de cortes de energía y gas) y se pone a su disposición.',
  evaluacion_secundaria: 'Pasada la emergencia, el coordinador y prevención revisan daños a personas, instalaciones, equipos y medio ambiente; registran lo ocurrido (horas, acciones, lesionados) y deciden con la jefatura si se puede retomar el trabajo y en qué condiciones. Si hubo lesionados, se hace la DIAT al organismo administrador.',
  readecuacion: 'Dentro de los 7 días siguientes, reunión de análisis: qué funcionó, qué falló y qué mejorar. Las mejoras quedan en el plan de acción con responsable y plazo; se actualiza el plan (revisión "post evento") y se informa a los trabajadores y al Comité Paritario o Delegado de SST.',
};

const SPECIFIC = {
  sismo: {
    instrucciones: 'Durante el sismo: mantén la calma y aléjate de ventanales, estanterías y objetos que puedan caer. AGÁCHATE, CÚBRETE Y AFÍRMATE: bajo una mesa firme o junto a un muro estructural, protegiendo cabeza y cuello. Si operas una máquina o un equipo, detenlo si puedes hacerlo sin riesgo. Si trabajas en altura, quédate anclado con tu arnés. No corras ni salgas mientras se mueve.\nCuando termine: espera la instrucción de tu líder, evacúa caminando por la vía señalizada hasta el punto de encuentro, sin usar ascensores y sin devolverte por tus cosas. En el punto de encuentro repórtate para el conteo.',
    alerta: 'El propio movimiento es la alerta. Después del sismo, el coordinador revisa la información oficial (Centro Sismológico Nacional, SENAPRED y mensajes SAE al celular): magnitud, epicentro y si hay precaución o evacuación por tsunami.',
    alarma: 'Durante el movimiento no se ordena evacuar. Terminado el sismo, si hay daños o fue de gran intensidad, el coordinador activa la señal de evacuación (sirena, megáfono o la señal definida en el plan).',
    evaluacion_primaria: 'Los líderes revisan si hay lesionados o personas atrapadas, daños visibles (grietas, caída de elementos, andamios o estructuras comprometidas), fugas de gas, cortocircuitos o principios de incendio. Se cuenta a todas las personas en el punto de encuentro con la nómina del turno.',
    decisiones: 'Evacuar si hay daños o el sismo fue fuerte. Primeros auxilios y SAMU 131 si hay lesionados. Cortar energía y gas si hay daños. Nadie reingresa hasta que una persona competente revise estructuras, andamios, excavaciones y grúas. Si la obra está en zona costera y el sismo impidió mantenerse en pie, evacuar de inmediato a la zona segura de tsunami sin esperar aviso oficial.',
  },
  corte_agua: {
    instrucciones: 'Si te quedas sin agua, avisa a tu supervisor. Toma agua solo de la reserva autorizada (bidones o estanque), nunca de fuentes desconocidas. Mantén la higiene de manos con alcohol gel.',
    alerta: 'Avisos de cortes programados de la empresa sanitaria o del proveedor de agua (camión aljibe) y detección de falta de presión. El encargado de servicios revisa los avisos de cortes de la comuna.',
    alarma: 'No requiere alarma de evacuación. Se informa por radio, WhatsApp del equipo o diario mural.',
    evaluacion_primaria: 'Duración estimada del corte, reserva de agua potable disponible (DS 594 art. 15: si se usa agua almacenada, al menos 100 litros por persona al día), estado de servicios higiénicos y si afecta la red húmeda contra incendios.',
    decisiones: 'Activar la reserva o pedir camión aljibe certificado. Si no se puede asegurar agua para beber y para los servicios higiénicos, reducir o suspender la jornada. Si la red húmeda quedó sin presión, reforzar extintores y suspender trabajos en caliente.',
  },
  corte_energia: {
    instrucciones: 'Quédate en tu lugar hasta que se enciendan las luces de emergencia o te guíe tu líder. Detén y deja seguros los equipos y herramientas (apágalos para que no partan solos al volver la energía). Si quedas en un ascensor, usa el citófono y espera el rescate. No uses velas ni llamas abiertas.',
    alerta: 'Avisos de cortes programados de la distribuidora eléctrica y detección del corte. Mantención verifica si es una falla interna (tablero, protecciones) o externa.',
    alarma: 'Si la falta de luz impide trabajar con seguridad, el coordinador da aviso por radio o a viva voz para detener las faenas.',
    evaluacion_primaria: 'Personas atrapadas en ascensores o montacargas, equipos críticos detenidos (bombas, ventilación, refrigeración, soporte vital), funcionamiento de luces de emergencia y del generador, y riesgo de energización imprevista al volver la energía.',
    decisiones: 'Bloquear y etiquetar equipos antes de reenergizar. Usar generador solo para servicios críticos y con personal autorizado. Evacuar en orden si la oscuridad impide trabajar seguro. Suspender trabajos en altura, espacios confinados y con maquinaria hasta que vuelva la energía.',
  },
  incendio: {
    instrucciones: 'Si ves fuego o humo: da la alarma de inmediato (grita "¡fuego!", activa el pulsador y avisa al coordinador). Si el fuego es pequeño, sabes usar el extintor y tienes la salida a tu espalda: saca el seguro, apunta a la base de las llamas, presiona y barre. Si no se apaga en segundos o hay mucho humo, sal y cierra las puertas (sin llave). Al evacuar, camina agachado si hay humo, toca las puertas antes de abrirlas, no uses ascensores, no te devuelvas y repórtate en el punto de encuentro.',
    alerta: 'Detección por personas, detectores de humo o calor, o aviso de terceros. Cualquier trabajador que note humo, olor a quemado o fuego da la alerta.',
    alarma: 'Pulsador de alarma, sirena o la señal definida en el plan; el coordinador ordena evacuar el sector o todo el recinto. La alarma debe oírse y verse en todo el lugar (considerar a personas con discapacidad auditiva).',
    evaluacion_primaria: 'Ubicación y tamaño del fuego, materiales comprometidos (combustibles, gases, tableros eléctricos), cantidad de humo, personas atrapadas o lesionadas, riesgo de propagación o de explosión.',
    decisiones: 'Amago: la brigada lo controla con extintores o red húmeda. Fuego declarado: evacuar, llamar a Bomberos 132, cortar energía y gas, y no exponer a la brigada. Atender y trasladar lesionados (quemaduras, inhalación de humo). Nadie reingresa hasta que Bomberos entregue el lugar.',
  },
  robo_asalto: {
    instrucciones: 'No opongas resistencia ni discutas: tu vida vale más que cualquier bien. Sigue las instrucciones sin movimientos bruscos y no intentes detener a los asaltantes. Fíjate en rasgos útiles (ropa, estatura, vehículo) sin mirarlos fijamente. Cuando se vayan, avisa a Carabineros 133 y no toques nada para no alterar evidencias.',
    alerta: 'Aviso del guardia o de cualquier trabajador ante personas o vehículos sospechosos, cámaras de seguridad y contacto con Carabineros del sector (plan cuadrante).',
    alarma: 'Botón de pánico silencioso o aviso discreto al guardia o al coordinador. No activar alarmas sonoras mientras los asaltantes estén presentes.',
    evaluacion_primaria: 'Personas lesionadas o en estado de shock, si los asaltantes siguen en el lugar, bienes sustraídos y áreas que deben resguardarse para el peritaje.',
    decisiones: 'Llamar a Carabineros 133 o PDI 134, y a SAMU 131 si hay lesionados. Aislar el sitio del suceso. Ofrecer contención y apoyo psicológico (organismo administrador). Si alguien resultó afectado, corresponde DIAT: un asalto en el trabajo está cubierto por la Ley 16.744.',
  },
  tsunami: {
    instrucciones: 'Si un sismo te impide mantenerte en pie, o SENAPRED ordena evacuar, sal de inmediato y a pie hacia la zona de seguridad (sobre la cota 30 o la indicada en el mapa de tsunami de la comuna) por las vías señalizadas. No esperes la alarma ni vuelvas por pertenencias. No regreses hasta que la autoridad levante la alerta.',
    alerta: 'Boletines del SHOA y de SENAPRED (mensajes SAE, radio y TV). Tras un sismo fuerte el coordinador monitorea los avisos oficiales.',
    alarma: 'Un sismo fuerte es la alarma natural. Además, sirenas comunales y la señal de evacuación de la obra.',
    evaluacion_primaria: 'Ubicación de la obra respecto de la zona de inundación, tiempo para llegar a la zona segura y personas con movilidad reducida.',
    decisiones: 'Evacuación total e inmediata a la zona segura. No usar vehículos salvo para trasladar a personas con movilidad reducida según el plan. Permanecer en la zona segura hasta que SENAPRED levante la alerta.',
  },
  aluvion: {
    instrucciones: 'Ante lluvias intensas en zonas de quebrada o cerro, mantente atento a la orden de evacuar. Si escuchas un ruido fuerte que baja por la quebrada o ves barro y piedras, aléjate del cauce hacia terrenos altos y laterales, nunca por el fondo de la quebrada.',
    alerta: 'Alertas meteorológicas de la Dirección Meteorológica de Chile (precipitaciones intensas, isoterma alta) y alertas de SENAPRED. El coordinador revisa el pronóstico en días de lluvia.',
    alarma: 'Sirena o aviso por radio del coordinador para evacuar los sectores expuestos.',
    evaluacion_primaria: 'Sectores de la obra cercanos a quebradas o laderas, estado de caminos de acceso, personas aisladas o arrastradas.',
    decisiones: 'Suspender faenas en sectores expuestos durante la alerta, evacuar a zonas altas y no usar caminos cortados. Rescate solo por Bomberos o Socorro Andino.',
  },
  desborde: {
    instrucciones: 'Aléjate del río o canal y de los puentes. No cruces cauces ni calles inundadas, ni a pie ni en vehículo: 30 cm de agua en movimiento pueden arrastrar un auto.',
    alerta: 'Alertas de la DGA y de SENAPRED sobre caudales y lluvias. El coordinador monitorea en días de lluvia intensa o deshielo.',
    alarma: 'Aviso por radio o sirena para retirar al personal y la maquinaria de la ribera.',
    evaluacion_primaria: 'Nivel del agua, sectores de la obra en zonas bajas, maquinaria y sustancias que podrían ser arrastradas.',
    decisiones: 'Retirar personas, maquinaria y sustancias peligrosas de zonas bajas; suspender trabajos en el cauce; evacuar hacia terrenos altos.',
  },
  inundacion: {
    instrucciones: 'Desconecta los equipos eléctricos si puedes hacerlo seco y seguro. No camines por zonas inundadas: puede haber cables energizados o cámaras abiertas. Sube a lugares altos y espera instrucciones.',
    alerta: 'Pronósticos de la Dirección Meteorológica de Chile y alertas de SENAPRED; revisión de canaletas, sumideros y bombas de achique antes de la temporada de lluvias.',
    alarma: 'Aviso por radio o a viva voz del coordinador.',
    evaluacion_primaria: 'Ingreso de agua, tableros eléctricos expuestos, excavaciones inundadas, estabilidad de taludes y acopios.',
    decisiones: 'Cortar la energía de los sectores afectados, achicar, suspender trabajos en excavaciones y subterráneos, y evacuar si el agua sigue subiendo.',
  },
  erupcion: {
    instrucciones: 'Sigue la orden de evacuación de la autoridad. Si cae ceniza, protege nariz y boca con mascarilla, usa lentes herméticos, cierra puertas y ventanas y no uses lentes de contacto.',
    alerta: 'Reportes de actividad volcánica de SERNAGEOMIN (alerta técnica verde, amarilla, naranja, roja) y alertas de SENAPRED.',
    alarma: 'Sirenas de la comuna y orden de evacuación de la autoridad; señal de evacuación de la obra.',
    evaluacion_primaria: 'Distancia al volcán y a las zonas de peligro (lahares, flujos piroclásticos, caída de ceniza), rutas de evacuación habilitadas.',
    decisiones: 'Evacuar según la orden de la autoridad; suspender faenas al aire libre con caída de ceniza; proteger equipos y fuentes de agua.',
  },
  nevazon: {
    instrucciones: 'No transites por caminos cortados ni sin cadenas. Abrígate por capas, mantente seco y avisa si sientes temblores intensos, confusión o pérdida de sensibilidad en manos o pies.',
    alerta: 'Alertas de la Dirección Meteorológica de Chile (nevadas, viento blanco, temporal) y estado de caminos y pasos fronterizos.',
    alarma: 'Aviso por radio del coordinador para detener faenas o recogerse en refugios.',
    evaluacion_primaria: 'Personas aisladas, acceso para emergencias, sobrecarga de nieve en techos y estructuras, suministro de energía y calefacción.',
    decisiones: 'Suspender trabajos en altura y a la intemperie, despejar techos con procedimiento seguro, mantener personas en refugios con agua, alimento y calefacción hasta que el camino sea seguro.',
  },
  marejada: {
    instrucciones: 'Aléjate del borde costero, muelles y rompeolas. No te acerques a mirar las olas.',
    alerta: 'Avisos de marejadas del SHOA y de la capitanía de puerto.',
    alarma: 'Aviso del coordinador para retirar personas y equipos del borde costero.',
    evaluacion_primaria: 'Trabajos y equipos en borde costero o muelles, estado de accesos.',
    decisiones: 'Suspender trabajos en borde costero durante el aviso y asegurar materiales que el mar pueda arrastrar.',
  },
  incendio_forestal: {
    instrucciones: 'Si ves humo o fuego en la vegetación, avisa de inmediato. Evacúa en la dirección contraria al avance del fuego y al viento, nunca hacia pendientes arriba ni por caminos con fuego. Protege nariz y boca del humo.',
    alerta: 'Índices de riesgo de incendio forestal de CONAF, alertas de SENAPRED y observación del entorno en temporada de verano.',
    alarma: 'Aviso por radio o sirena del coordinador; orden de evacuación de la autoridad.',
    evaluacion_primaria: 'Distancia y dirección del fuego, viento, rutas de salida habilitadas, combustibles acumulados en la obra.',
    decisiones: 'Evacuar hacia la zona segura definida antes de que el fuego se acerque; llamar a CONAF 130 y Bomberos 132; mantener cortafuegos y limpieza de vegetación alrededor de la obra.',
  },
  calor_extremo: {
    instrucciones: 'Toma agua fresca cada 15 a 20 minutos aunque no tengas sed. Usa ropa clara, manga larga y protección de cabeza y nuca. Respeta las pausas en sombra. Avisa si tú o un compañero tiene dolor de cabeza, mareo, náuseas, calambres o confusión: es una urgencia.',
    alerta: 'Revisión diaria de los avisos y alertas de calor de la Dirección Meteorológica de Chile y de SENAPRED (DS 594 art. 98 bis), registrada en la bitácora de calor.',
    alarma: 'Al haber alerta o alarma por calor, el supervisor activa las medidas del día y lo informa en la charla de inicio.',
    evaluacion_primaria: 'Tareas al sol y de alta exigencia física, disponibilidad de agua, sombra y pausas, trabajadores nuevos o con condiciones de salud que aumentan el riesgo.',
    decisiones: 'Reprogramar tareas pesadas a horarios frescos, aumentar pausas y rotación, asegurar agua y sombra. En alarma de calor, suspender tareas no esenciales al sol. Ante síntomas de golpe de calor: llevar a la sombra, enfriar con agua y llamar a SAMU 131 o al organismo administrador.',
  },
  orden_publico: {
    instrucciones: 'No te expongas ni participes. Mantente dentro de la obra si es más seguro, o sal por la ruta indicada por tu líder. Evita sectores con manifestaciones y no portes elementos llamativos.',
    alerta: 'Información de Carabineros, de la autoridad y de medios de comunicación; convocatorias conocidas cerca de la obra.',
    alarma: 'Aviso por radio o WhatsApp del coordinador.',
    evaluacion_primaria: 'Cercanía de los desórdenes, accesos y rutas de retorno a casa, transporte público disponible.',
    decisiones: 'Cerrar accesos y resguardar materiales y combustibles; adelantar el término de la jornada en forma coordinada; trasladar al personal en grupo por rutas seguras.',
  },
  fuga_gas: {
    instrucciones: 'Si sientes olor a gas: no enciendas ni apagues luces ni equipos, no uses el celular en el lugar y no fumes. Abre puertas y ventanas, cierra la llave de paso si está a tu alcance y evacúa avisando a tu líder.',
    alerta: 'Olor a gas, detectores de gas o aviso de la empresa distribuidora.',
    alarma: 'Aviso a viva voz o por radio (no activar alarmas eléctricas en la zona afectada); el coordinador ordena evacuar.',
    evaluacion_primaria: 'Lugar de la fuga, cantidad, si hay fuentes de ignición cerca y personas afectadas (mareos, dificultad para respirar).',
    decisiones: 'Cortar el suministro de gas, ventilar, evacuar y llamar a Bomberos 132 y a la empresa de gas. Reingresar solo cuando el personal competente confirme que no hay gas.',
  },
  derrame: {
    instrucciones: 'Aléjate del derrame y avisa de inmediato. No toques ni huelas la sustancia. Si te salpicó, usa la ducha de emergencia o el lavaojos por al menos 15 minutos y avisa.',
    alerta: 'Detección por los trabajadores o por inspección de bodegas y estanques. Las hojas de datos de seguridad (HDS) deben estar disponibles en el lugar (DS 594 art. 42).',
    alarma: 'Aviso a viva voz o por radio; si hay vapores tóxicos o inflamables, evacuación del sector.',
    evaluacion_primaria: 'Sustancia y cantidad (revisar la HDS), riesgo de incendio o de vapores tóxicos, personas expuestas, cercanía de desagües, suelo o cursos de agua.',
    decisiones: 'La brigada contiene con el kit antiderrame usando el EPP que indica la HDS; impedir que llegue a desagües; si el derrame supera la capacidad de la brigada, evacuar y llamar a Bomberos 132 (unidad de materiales peligrosos). Disponer los residuos como peligrosos.',
  },
  accidente_grave: {
    instrucciones: 'Avisa de inmediato al supervisor o coordinador. No muevas al lesionado salvo que corra un peligro mayor donde está. Si estás capacitado, presta primeros auxilios. Detén el trabajo en el lugar y no alteres la escena.',
    alerta: 'Aviso de cualquier trabajador que presencie el accidente.',
    alarma: 'Aviso por radio o teléfono al coordinador y a la brigada de primeros auxilios.',
    evaluacion_primaria: 'Estado del lesionado (consciencia, respiración, hemorragias), riesgos que persisten en el lugar y si se trata de un accidente grave (amputación, caída de altura de más de 1,8 m, caída a agua o al vacío, pérdida de conocimiento, atrapamiento, etc.) o fatal.',
    decisiones: 'Atender y trasladar al lesionado (SAMU 131 o rescate del organismo administrador). Si es grave o fatal: SUSPENDER de inmediato la faena afectada, llamar al 600 42 000 22 para notificar a la Inspección del Trabajo y a la SEREMI de Salud, enviar la DIAT indicando que es grave y no reanudar hasta que la autoridad lo autorice.',
  },
  emergencia_medica: {
    instrucciones: 'Si alguien se desmaya, tiene dolor en el pecho, convulsiona o no respira bien: avisa a la brigada de primeros auxilios y llama a SAMU 131. Si no responde y no respira normalmente, inicia RCP (compresiones fuertes y rápidas en el centro del pecho) y pide el desfibrilador (DEA).',
    alerta: 'Aviso del trabajador afectado o de sus compañeros.',
    alarma: 'Aviso por radio o teléfono a la brigada de primeros auxilios y al coordinador.',
    evaluacion_primaria: 'Consciencia y respiración del afectado, si existe causa laboral (golpe de calor, intoxicación, electrocución) y acceso para la ambulancia.',
    decisiones: 'RCP y DEA si corresponde; llamar a SAMU 131; despejar el acceso y enviar a una persona a guiar a la ambulancia. Si la causa es laboral, derivar al organismo administrador y hacer la DIAT.',
  },
  explosion: {
    instrucciones: 'Tírate al suelo y protege cabeza y cuello. Luego evacúa por la vía más segura, alejándote de vidrios y estructuras dañadas. Puede haber una segunda explosión: no te acerques a mirar.',
    alerta: 'Detección de fugas, sobrepresiones o fallas en equipos a presión, calderas, cilindros o polvorines.',
    alarma: 'Señal de evacuación total del recinto.',
    evaluacion_primaria: 'Lesionados, personas atrapadas, incendios derivados, daño estructural y riesgo de nuevas explosiones.',
    decisiones: 'Evacuación total, llamar a Bomberos 132 y SAMU 131, cortar energía y gas, aislar un perímetro amplio y no reingresar hasta que Bomberos lo autorice.',
  },
  derrumbe: {
    instrucciones: 'Si escuchas crujidos, ves caída de material o desprendimientos, retírate de inmediato hacia un sector fortificado o seguro y avisa por radio. No vuelvas al frente de trabajo.',
    alerta: 'Monitoreo geomecánico, inspección de techos y cajas, sismicidad inducida y reportes del personal.',
    alarma: 'Aviso por radio a la sala de control o al jefe de turno; señal de evacuación del sector.',
    evaluacion_primaria: 'Personas en el sector afectado, estado de la fortificación, ventilación y vías de escape.',
    decisiones: 'Evacuar el sector, prohibir el ingreso, activar la brigada de rescate minero si hay personas atrapadas y no reingresar hasta la evaluación geomecánica (DS 132).',
  },
  atrapamiento: {
    instrucciones: 'Si quedas aislado, dirígete al refugio más cercano, usa el autorrescatador si hay humo o gases, comunícate por radio o teléfono y espera al rescate. Mantén al grupo unido y racionaliza agua y alimentos.',
    alerta: 'Control de ingreso y salida (tarjeteo), comunicaciones con la sala de control y reportes del personal.',
    alarma: 'Activación del plan de rescate por el jefe de turno; aviso a la Brigada de Rescate Minero (DS 132 art. 75).',
    evaluacion_primaria: 'Número y ubicación de personas atrapadas (control de ingreso), estado de refugios (48 h de autonomía, DS 132 art. 100), ventilación y comunicaciones.',
    decisiones: 'Activar la Brigada de Rescate Minero, mantener ventilación y comunicación con el refugio, informar a SERNAGEOMIN y a las familias por un vocero único.',
  },
  incendio_mina: {
    instrucciones: 'Ante humo o fuego en interior mina, colócate el autorrescatador, avisa por radio y dirígete a la salida o al refugio según la vía de escape señalizada. Avanza contra el humo solo si esa es la vía indicada.',
    alerta: 'Detectores de CO y humo, monitoreo de ventilación, reportes del personal.',
    alarma: 'Alarma de evacuación (olor de alerta "stench gas" donde exista, radio, luces) desde la sala de control.',
    evaluacion_primaria: 'Ubicación del fuego, dirección del aire, personas en interior mina según control de ingreso, refugios disponibles.',
    decisiones: 'Evacuación del interior mina o ingreso a refugios, control de la ventilación según el plan, activación de la Brigada de Rescate Minero y aviso a SERNAGEOMIN (DS 132 arts. 99 y 100).',
  },
};

export function defaultResponse(key) {
  const s = SPECIFIC[key] ?? {};
  return Object.fromEntries(ACCEDER_KEYS.map((k) => [k, s[k] ?? GENERIC[k] ?? '']));
}

export const PROCEDURES = [
  ['evacuacion', 'Procedimiento de evacuación y traslado de afectados'],
  ['riesgo_grave', 'Riesgo grave e inminente (DS 44 art. 18)'],
  ['accidente_grave', 'Accidente grave o fatal'],
];
export const DEFAULT_PROCEDURES = {
  evacuacion: `1. Al oír la señal de evacuación, deja de trabajar y deja seguros los equipos (apagar, desenergizar) si puedes hacerlo sin riesgo.
2. Sigue las instrucciones de tu líder de área o piso. Camina rápido sin correr, por la derecha, por las vías de evacuación señalizadas. No uses ascensores.
3. No te devuelvas por pertenencias. Ayuda a quien lo necesite y a las personas con movilidad reducida según la nómina reservada.
4. Ve al punto de encuentro y quédate con tu grupo. El líder hace el conteo con la nómina del turno (incluye visitas y contratistas) y lo informa al coordinador.
5. Si falta alguien, el coordinador informa a Bomberos o al equipo de rescate; nadie entra a buscar por su cuenta.
6. Traslado de afectados: la brigada de primeros auxilios estabiliza al lesionado. Accidente del trabajo: traslado al centro del organismo administrador. Lesión grave o riesgo vital: SAMU 131 al centro asistencial más cercano. Se informa al organismo administrador y se hace la DIAT.
7. Solo se vuelve a ingresar cuando el coordinador lo autoriza, después de verificar que el lugar es seguro.`,
  riesgo_grave: `Ante un riesgo grave e inminente para la vida o la salud (DS 44 art. 18 y Código del Trabajo art. 184 bis):
1. INFORMAR de inmediato a todos los trabajadores afectados sobre el riesgo y las medidas que se adoptarán.
2. SUSPENDER las faenas afectadas.
3. EVACUAR a los trabajadores del lugar si el riesgo no se puede eliminar o controlar de inmediato.
4. AVISAR a la Inspección del Trabajo de la suspensión de faenas (y a la SEREMI de Salud cuando corresponda).
5. Todo trabajador tiene derecho a interrumpir sus labores y abandonar el lugar si considera, por motivos razonables, que hay un riesgo grave e inminente, avisando a su jefatura; no puede sufrir perjuicio por ello.
6. Reanudar solo cuando se hayan adoptado las medidas que eliminan o controlan el riesgo.
7. Después del evento: revisar el plan de emergencia y el programa preventivo e informarlo a los trabajadores y al Comité Paritario o Delegado de SST (DS 44 art. 19). El Comité sesiona en forma extraordinaria.`,
  accidente_grave: `1. Atender al accidentado y llamar a SAMU 131 o al servicio de rescate del organismo administrador. No mover al lesionado salvo peligro inminente.
2. SUSPENDER de inmediato la faena afectada y, si es necesario, evacuar el lugar. No alterar la escena.
3. NOTIFICAR de inmediato a la Inspección del Trabajo y a la SEREMI de Salud llamando al 600 42 000 22.
4. Enviar la DIAT al organismo administrador indicando que se trata de un accidente GRAVE o FATAL.
5. Reanudar solo cuando la Inspección del Trabajo o la SEREMI de Salud lo autoricen, con las medidas correctivas implementadas.
6. Convocar a sesión extraordinaria del Comité Paritario, investigar las causas y revisar el plan de emergencia (revisión "post evento").`,
};

export const CHECKLIST = [
  ['vias_senalizadas', 'Las vías de evacuación y salidas están señalizadas, iluminadas y sin obstáculos (DS 594 art. 37)', 'incendio'],
  ['puertas_afuera', 'Las puertas de salida abren hacia afuera, sin llave durante la jornada', 'incendio'],
  ['zona_seguridad', 'Hay una zona de seguridad y un punto de encuentro definidos y señalizados', 'sismo'],
  ['alarma_audible', 'Hay una alarma que se oye en todo el recinto', 'incendio'],
  ['alarma_visible', 'La alarma también se ve (luz o aviso) para personas con discapacidad auditiva', 'incendio'],
  ['extintores_altura', 'Los extintores están a 1,30 m o menos, señalizados y accesibles (DS 594 arts. 47 y 49)', 'incendio'],
  ['extintores_capacitacion', 'Todo el personal está capacitado en el uso de extintores (DS 594 art. 48)', 'incendio'],
  ['luces_emergencia', 'Hay luces de emergencia operativas en vías de evacuación', 'corte_energia'],
  ['botiquin', 'Hay botiquín de primeros auxilios completo y alguien capacitado en cada turno', 'emergencia_medica'],
  ['anclajes', 'Estanterías, equipos altos y acopios están anclados o asegurados contra sismos', 'sismo'],
  ['cortes_identificados', 'Están identificados los cortes generales de energía, gas y agua, y la brigada sabe operarlos', 'fuga_gas'],
  ['reserva_agua', 'Hay reserva de agua potable para una jornada', 'corte_agua'],
  ['comunicacion_alterna', 'Existe un medio de comunicación alterno al celular (radios)', 'sismo'],
  ['hds', 'Las hojas de datos de seguridad de las sustancias peligrosas están disponibles en el lugar (DS 594 art. 42)', 'derrame'],
  ['plan_informado', 'Todos los trabajadores fueron informados del plan y de la evacuación (DS 44 art. 15)', null],
  ['nomina_turno', 'Hay una nómina actualizada de las personas en la obra por turno para el conteo', null],
];

export const RESOURCE_KINDS = {
  extintor: 'Extintor', red_humeda: 'Red húmeda', alarma: 'Alarma o pulsador', detector: 'Detector de humo o calor',
  luz_emergencia: 'Luz de emergencia', botiquin: 'Botiquín', camilla: 'Camilla', desfibrilador: 'Desfibrilador (DEA)',
  ducha_emergencia: 'Ducha de emergencia', lavaojos: 'Lavaojos', salida: 'Salida de emergencia', via_evacuacion: 'Vía de evacuación',
  zona_seguridad: 'Zona de seguridad', punto_encuentro: 'Punto de encuentro', kit_derrames: 'Kit antiderrame', otro: 'Otro',
};
export const EXT_AGENTS = { pqs_abc: 'Polvo químico seco ABC', co2: 'CO2 (dióxido de carbono)', agua: 'Agua', espuma: 'Espuma (AFFF)', k: 'Acetato de potasio (clase K)', otro: 'Otro' };
export const ROLE_KINDS = {
  coordinador: 'Coordinador(a) de emergencia', suplente: 'Coordinador(a) suplente', comite: 'Comité de emergencia (CGRD)',
  brigada_incendio: 'Brigada de incendio', brigada_primeros_auxilios: 'Brigada de primeros auxilios', brigada_evacuacion: 'Brigada de evacuación',
  brigada_comunicaciones: 'Brigada de comunicaciones', brigada_rescate: 'Brigada de rescate minero (DS 132)', lider_area: 'Líder de área o piso',
};
export const REVISION_REASONS = {
  inicial: 'Elaboración inicial', anual: 'Revisión anual', cambio_proceso: 'Cambio de proceso, instalaciones o dotación',
  post_simulacro: 'Después de un simulacro', post_evento: 'Después de una emergencia real', riesgo_grave: 'Riesgo grave e inminente', otro: 'Otro motivo',
};
export const VULNERABLE_CONDITIONS = {
  embarazo: 'Embarazo', movilidad: 'Movilidad reducida o silla de ruedas', visual: 'Discapacidad visual', auditiva: 'Discapacidad auditiva',
  cognitiva: 'Discapacidad cognitiva o psicosocial', menor: 'Menor de edad', idioma: 'No hispanohablante', medica: 'Condición médica (requiere asistencia)', otra: 'Otra',
};
export const DRILL_ITEMS = [
  ['alerta_alarma', 'Alerta y alarma'], ['comunicaciones', 'Comunicaciones'], ['coordinacion', 'Coordinación'],
  ['evacuacion', 'Evacuación'], ['evaluacion', 'Evaluación'], ['decisiones', 'Decisiones'],
];
export const DRILL_RATINGS = { bueno: 'Bueno', regular: 'Regular', deficiente: 'Deficiente', no_aplica: 'No aplica' };
export const HEAT_LEVELS = { ninguna: 'Sin alerta', temprana_preventiva: 'Alerta temprana preventiva', alerta: 'Alerta', alarma: 'Alarma' };
export const COORD_RELATIONS = { mandante: 'Mandante', contratista: 'Contratista', subcontratista: 'Subcontratista', servicios_transitorios: 'Servicios transitorios', administrador: 'Administración del edificio o recinto', vecino: 'Otra empresa en el mismo recinto' };

export const DEFAULT_CONTACTS = [
  ['samu', 'Ambulancia SAMU', '131', ''],
  ['bomberos', 'Bomberos', '132', ''],
  ['carabineros', 'Carabineros', '133', ''],
  ['pdi', 'Policía de Investigaciones (PDI)', '134', ''],
  ['oal', 'Organismo administrador (rescate y urgencia)', '', 'Ejemplos: ACHS 1404 · Mutual de Seguridad 1407. Verifica el número de tu organismo (ACHS, Mutual, IST o ISL).'],
  ['centro_asistencial', 'Centro asistencial más cercano', '', 'Nombre, dirección y teléfono del servicio de urgencia más cercano.'],
  ['accidente_grave', 'Aviso de accidente grave o fatal (Inspección del Trabajo y SEREMI de Salud)', '600 42 000 22', 'Llamar de inmediato tras suspender la faena.'],
  ['inspeccion', 'Dirección del Trabajo', '600 450 4000', ''],
  ['senapred', 'SENAPRED (dirección regional)', '', 'Teléfono de la dirección regional de SENAPRED.'],
  ['socorro_andino', 'Socorro Andino (rescate en montaña)', '136', ''],
  ['conaf', 'CONAF (incendios forestales)', '130', ''],
  ['electricidad', 'Empresa eléctrica (emergencias)', '', ''],
  ['gas', 'Empresa de gas (emergencias)', '', ''],
  ['agua', 'Empresa sanitaria (emergencias)', '', ''],
];
const REQUIRED_CONTACTS = ['samu', 'bomberos', 'carabineros', 'oal', 'centro_asistencial'];

// ───────────── Extintores: DS 594 art. 46 ─────────────
// Superficie máxima cubierta por un extintor según su potencial de extinción mínimo (clase A).
export const EXT_TABLE = [
  { potential: '4A', rating: 4, coverage: 150, distance: 9 },
  { potential: '6A', rating: 6, coverage: 225, distance: 11 },
  { potential: '10A', rating: 10, coverage: 375, distance: 13 },
  { potential: '20A', rating: 20, coverage: 420, distance: 15 },
];
export const ratingA = (potential) => {
  const m = /(\d+)\s*A/i.exec(String(potential ?? ''));
  return m ? Number(m[1]) : 0;
};
export const coverageOf = (potential) => {
  const r = ratingA(potential);
  return [...EXT_TABLE].reverse().find((t) => r >= t.rating)?.coverage ?? 0;
};

// Mínimo de extintores por potencial y comparación con los registrados (activos).
export function extinguisherCalc(surface, extinguishers = []) {
  const s = Number(surface);
  if (!Number.isFinite(s) || s <= 0) return null;
  const ext = extinguishers.filter((e) => e.active !== 0);
  const rows = EXT_TABLE.map((t) => ({
    ...t, required: Math.ceil(s / t.coverage),
    registered: ext.filter((e) => ratingA(e.details?.potential) >= t.rating).length,
  }));
  const covered = ext.reduce((n, e) => n + coverageOf(e.details?.potential), 0);
  const noRating = ext.filter((e) => ratingA(e.details?.potential) < 4).length;
  return { surface: s, rows, covered, enough: covered >= s, registered: ext.length, without_class_a: noRating };
}

export function resourceState(r, today) {
  if (!r.next_service) return r.kind === 'extintor' ? 'sin_fecha' : 'sin_control';
  const left = diffDays(r.next_service, today);
  return left < 0 ? 'vencido' : left <= 30 ? 'por_vencer' : 'vigente';
}

// ───────────── Lectura ─────────────
const parse = (s, fallback = {}) => { try { const v = JSON.parse(s ?? ''); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; } };

export function getPlan(db, orgId, siteId) {
  ensureEmergencySchema(db);
  const p = db.prepare('SELECT * FROM emergency_plans WHERE org_id = ? AND site_id = ?').get(orgId, siteId);
  if (!p) return null;
  return { ...p, is_mining: Boolean(p.is_mining), underground: Boolean(p.underground), hazmat: Boolean(p.hazmat),
    procedures: { ...DEFAULT_PROCEDURES, ...parse(p.procedures_json) }, checklist: parse(p.checklist_json) };
}

function decorateResource(r, today) {
  const details = parse(r.details_json);
  return { ...r, details, details_json: undefined, active: r.active, state: resourceState(r, today), days_left: r.next_service ? diffDays(r.next_service, today) : null };
}

export function listResources(db, orgId, siteId, today = todayISO()) {
  ensureEmergencySchema(db);
  return db.prepare('SELECT * FROM emergency_resources WHERE org_id = ? AND site_id = ? ORDER BY kind, code, location').all(orgId, siteId).map((r) => decorateResource(r, today));
}

function decorateThreat(t) {
  const response = { ...defaultResponse(t.custom ? '' : t.threat_key), ...parse(t.response_json) };
  return { ...t, mandatory: Boolean(t.mandatory), selected: Boolean(t.selected), custom: Boolean(t.custom), response, response_json: undefined, priority: threatPriority(t.likelihood, t.impact) };
}

function decorateDrill(d) {
  return { ...d, announced: d.announced === null ? null : Boolean(d.announced), count_complete: d.count_complete === null ? null : Boolean(d.count_complete), evaluation: parse(d.evaluation_json), evaluation_json: undefined };
}

// Trabajadores de la obra informados o capacitados en emergencias (charlas con tema de emergencia en 2 años).
function trainingCoverage(db, orgId, siteId, plan, today) {
  const total = db.prepare('SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND site_id = ? AND active = 1').get(orgId, siteId).n;
  const since = addDaysISO(today, -730);
  const rows = db.prepare(`SELECT w.id, c.topic FROM workers w JOIN charla_attendees a ON a.worker_id = w.id JOIN charlas c ON c.id = a.charla_id
    WHERE w.org_id = ? AND w.site_id = ? AND w.active = 1 AND c.org_id = ? AND substr(c.performed_at,1,10) >= ?`).all(orgId, siteId, orgId, since);
  const re = /emergenc|evacua|extint|incendi|simulacro|sismo|primeros auxilios/i;
  const trained = new Set(rows.filter((r) => re.test(r.topic)).map((r) => r.id)).size;
  const manual = plan?.training_verified_on && plan.training_verified_on >= since ? plan.training_verified_on : null;
  const state = manual || (total > 0 && trained >= total) ? 'ok' : trained > 0 ? 'parcial' : 'pendiente';
  return { state, trained, total, manual_on: manual };
}

export function emergencyStatus(db, orgId, siteId, today = todayISO()) {
  ensureEmergencySchema(db);
  const plan = getPlan(db, orgId, siteId);
  const q = (sql, ...p) => db.prepare(sql).all(orgId, siteId, ...p);
  const lastRevision = db.prepare('SELECT MAX(revised_on) AS d FROM emergency_revisions WHERE org_id = ? AND site_id = ?').get(orgId, siteId).d;
  const lastReview = plan ? maxDate(lastRevision, plan.approved_on) : null;
  const nextReview = lastReview ? addMonthsISO(lastReview, 12) : null;
  const drills = q("SELECT * FROM emergency_drills WHERE org_id = ? AND site_id = ? ORDER BY COALESCE(held_on, scheduled_on)");
  const lastDrill = drills.filter((d) => d.status === 'realizado').map((d) => d.held_on).filter(Boolean).sort().at(-1) ?? null;
  const nextScheduled = drills.filter((d) => d.status === 'programado' && d.scheduled_on >= today).map((d) => d.scheduled_on).sort()[0] ?? null;
  const overdueScheduled = drills.filter((d) => d.status === 'programado' && d.scheduled_on && d.scheduled_on < today).length;
  const drillDue = lastDrill ? addMonthsISO(lastDrill, 12) : null;
  const drillRecommended = lastDrill ? addMonthsISO(lastDrill, 6) : null;
  const resources = listResources(db, orgId, siteId, today).filter((r) => r.active);
  const ext = resources.filter((r) => r.kind === 'extintor');
  const extOverdue = ext.filter((r) => r.state === 'vencido' || r.state === 'sin_fecha').length;
  const extSoon = ext.filter((r) => r.state === 'por_vencer').length;
  const roles = q('SELECT kind, name, phone FROM emergency_roles WHERE org_id = ? AND site_id = ?');
  const coordinator = roles.find((r) => r.kind === 'coordinador') ?? null;
  const contacts = q('SELECT preset_key, phone FROM emergency_contacts WHERE org_id = ? AND site_id = ?');
  const missing = REQUIRED_CONTACTS.filter((k) => !contacts.some((c) => c.preset_key === k && String(c.phone ?? '').trim()))
    .map((k) => DEFAULT_CONTACTS.find((c) => c[0] === k)[1]);
  if (!coordinator?.phone) missing.push('Teléfono del coordinador de emergencia');
  const threats = q('SELECT threat_key, name, selected, mandatory, response_json FROM emergency_threats WHERE org_id = ? AND site_id = ?');
  const mandatoryMissing = plan ? MANDATORY_THREATS.filter((k) => !threats.some((t) => t.threat_key === k && t.selected)) : [...MANDATORY_THREATS];
  const brigades = ['brigada_incendio', 'brigada_primeros_auxilios', 'brigada_evacuacion'];
  const brigadesMissing = brigades.filter((b) => !roles.some((r) => r.kind === b)).map((b) => ROLE_KINDS[b]);
  const training = trainingCoverage(db, orgId, siteId, plan, today);
  const coord = q('SELECT plan_exchanged_on FROM emergency_coordination WHERE org_id = ? AND site_id = ?');
  const coordPending = coord.filter((c) => !c.plan_exchanged_on).length;
  const openActions = q("SELECT due_on FROM emergency_actions WHERE org_id = ? AND site_id = ? AND status <> 'terminada'");
  const lateActions = openActions.filter((a) => a.due_on && a.due_on < today).length;
  const checklistNo = plan ? CHECKLIST.filter(([k]) => plan.checklist[k] === 'no').length : 0;

  const plan_approved = Boolean(plan?.approved_on && plan?.approved_by_name);
  const reviewed_within_year = Boolean(nextReview && nextReview >= today);
  const drill_within_year = Boolean(drillDue && drillDue >= today);
  const drill_within_semester = Boolean(drillRecommended && drillRecommended >= today);
  const extinguishers_ok = ext.length > 0 && extOverdue === 0;
  const directory_complete = Boolean(plan) && missing.length === 0;
  const coordinator_assigned = Boolean(coordinator);
  const calc = plan?.surface_m2 ? extinguisherCalc(plan.surface_m2, ext) : null;

  const checks = [
    { key: 'plan', label: 'Plan elaborado y aprobado por el representante legal', norm: 'DS 44 art. 19',
      state: plan_approved ? 'ok' : plan ? 'warn' : 'crit',
      detail: plan_approved ? `Versión ${plan.version} aprobada por ${plan.approved_by_name} el ${fmtDate(plan.approved_on)}` : plan ? `Versión ${plan.version} pendiente de aprobación` : 'Aún no hay plan para esta obra' },
    { key: 'revision', label: 'Revisado en los últimos 12 meses', norm: 'DS 44 art. 19',
      state: !plan ? 'crit' : reviewed_within_year ? (diffDays(nextReview, today) <= 30 ? 'warn' : 'ok') : 'crit',
      detail: nextReview ? (reviewed_within_year ? `Próxima revisión: ${fmtDate(nextReview)}` : `Revisión vencida desde el ${fmtDate(nextReview)}`) : 'Sin revisiones registradas' },
    { key: 'simulacro', label: 'Simulacro en los últimos 12 meses (se recomienda cada 6)', norm: 'DS 44 art. 19',
      state: drill_within_semester ? 'ok' : drill_within_year ? 'warn' : 'crit',
      detail: lastDrill ? `Último: ${fmtDate(lastDrill)} · ${drill_within_year ? `el próximo debe hacerse antes del ${fmtDate(drillDue)}` : 'pasó más de un año'}${nextScheduled ? ` · programado: ${fmtDate(nextScheduled)}` : ''}` : `Sin simulacros registrados${nextScheduled ? ` · programado: ${fmtDate(nextScheduled)}` : ''}` },
    { key: 'extintores', label: 'Extintores con mantención al día', norm: 'DS 594 arts. 45-51',
      state: !ext.length ? 'crit' : extOverdue ? 'crit' : extSoon || (calc && !calc.enough) ? 'warn' : 'ok',
      detail: !ext.length ? 'Sin extintores registrados' : `${ext.length} registrados · ${extOverdue} vencidos o sin fecha · ${extSoon} por vencer en 30 días${calc ? ` · ${calc.enough ? 'cubren' : 'NO cubren'} los ${calc.surface} m²` : ''}` },
    { key: 'capacitacion', label: 'Trabajadores informados y capacitados en emergencias y uso de extintores', norm: 'DS 44 arts. 15-16 · DS 594 art. 48',
      state: training.state === 'ok' ? 'ok' : training.state === 'parcial' ? 'warn' : 'pending',
      detail: training.manual_on ? `Verificado el ${fmtDate(training.manual_on)}` : training.total ? `${training.trained} de ${training.total} trabajadores con charla de emergencia en los últimos 2 años` : 'Pendiente de verificar (no hay trabajadores cargados en esta obra)' },
    { key: 'directorio', label: 'Directorio de emergencia completo', norm: 'Guía SENAPRED',
      state: !plan ? 'crit' : directory_complete ? 'ok' : 'warn', detail: !plan ? 'Sin plan' : directory_complete ? 'Teléfonos clave completos' : `Falta: ${missing.join(', ')}` },
    { key: 'coordinador', label: 'Coordinador de emergencia designado', norm: 'Guía SENAPRED',
      state: coordinator_assigned ? (roles.some((r) => r.kind === 'suplente') ? 'ok' : 'warn') : 'crit',
      detail: coordinator ? `${coordinator.name}${roles.some((r) => r.kind === 'suplente') ? '' : ' · falta suplente'}` : 'Sin coordinador' },
    { key: 'brigadas', label: 'Brigadas de incendio, primeros auxilios y evacuación', norm: 'Guía SENAPRED',
      state: brigadesMissing.length ? 'warn' : 'ok', detail: brigadesMissing.length ? `Falta: ${brigadesMissing.join(', ')}` : 'Brigadas con integrantes' },
    { key: 'amenazas', label: 'Amenazas obligatorias con plan de respuesta', norm: 'DS 44 art. 19 · Guía SENAPRED',
      state: mandatoryMissing.length ? 'crit' : 'ok', detail: mandatoryMissing.length ? `Falta: ${mandatoryMissing.map((k) => THREATS.find((t) => t.key === k).name).join(', ')}` : `${threats.filter((t) => t.selected).length} amenazas con respuesta definida` },
  ];
  if (plan?.underground) {
    const ok = roles.some((r) => r.kind === 'brigada_rescate');
    checks.push({ key: 'rescate', label: 'Brigada de rescate minero', norm: 'DS 132 art. 75', state: ok ? 'ok' : 'crit', detail: ok ? 'Con integrantes' : 'Faena subterránea sin brigada de rescate registrada' });
  }
  if (coord.length) checks.push({ key: 'coordinacion', label: 'Planes intercambiados con las otras empresas del lugar', norm: 'DS 44 art. 20', state: coordPending ? 'warn' : 'ok', detail: coordPending ? `${coordPending} de ${coord.length} sin intercambio registrado` : `${coord.length} empresa(s) coordinadas` });
  if (openActions.length || checklistNo) checks.push({ key: 'acciones', label: 'Plan de acción de reducción al día', norm: 'Guía SENAPRED', state: lateActions ? 'warn' : 'ok', detail: `${openActions.length} medida(s) abiertas · ${lateActions} vencidas` });

  const scored = checks.filter((c) => c.state !== 'pending');
  const score = scored.length ? Math.round((100 * scored.reduce((n, c) => n + (c.state === 'ok' ? 1 : c.state === 'warn' ? 0.5 : 0), 0)) / scored.length) : 0;
  return {
    site_id: siteId, has_plan: Boolean(plan), version: plan?.version ?? null,
    plan_approved, approved_on: plan?.approved_on ?? null, approved_by: plan?.approved_by_name ?? null,
    reviewed_within_year, last_review: lastReview, next_review: nextReview,
    drill_within_year, drill_within_semester, last_drill: lastDrill, next_drill_due: drillDue, next_drill_scheduled: nextScheduled, overdue_scheduled_drills: overdueScheduled,
    extinguishers_ok, extinguishers_total: ext.length, extinguishers_overdue: extOverdue, extinguishers_due_soon: extSoon,
    resources_overdue: resources.filter((r) => r.state === 'vencido').length,
    directory_complete, directory_missing: missing, coordinator_assigned, training,
    mandatory_threats_ok: mandatoryMissing.length === 0, open_actions: openActions.length, late_actions: lateActions,
    checks, score,
  };
}

const order = (t) => { const i = THREATS.findIndex((x) => x.key === t.threat_key); return i < 0 ? 1000 : i; };

export function emergencyBundle(db, orgId, siteId, { today = todayISO(), includeVulnerable = false } = {}) {
  ensureEmergencySchema(db);
  const all = (sql) => db.prepare(sql).all(orgId, siteId);
  const plan = getPlan(db, orgId, siteId);
  const resources = listResources(db, orgId, siteId, today);
  const ext = resources.filter((r) => r.kind === 'extintor' && r.active);
  return {
    plan,
    status: emergencyStatus(db, orgId, siteId, today),
    revisions: all('SELECT * FROM emergency_revisions WHERE org_id = ? AND site_id = ? ORDER BY revised_on DESC, version DESC'),
    roles: all('SELECT * FROM emergency_roles WHERE org_id = ? AND site_id = ? ORDER BY sort, created_at'),
    threats: all('SELECT * FROM emergency_threats WHERE org_id = ? AND site_id = ? ORDER BY created_at, name').map(decorateThreat)
      .sort((a, b) => order(a) - order(b)),
    contacts: all('SELECT * FROM emergency_contacts WHERE org_id = ? AND site_id = ? ORDER BY scope DESC, sort, created_at'),
    resources,
    calc: plan?.surface_m2 ? extinguisherCalc(plan.surface_m2, ext) : null,
    actions: all("SELECT * FROM emergency_actions WHERE org_id = ? AND site_id = ? ORDER BY CASE status WHEN 'terminada' THEN 1 ELSE 0 END, due_on IS NULL, due_on, created_at")
      .map((a) => ({ ...a, budget: Boolean(a.budget), overdue: a.status !== 'terminada' && Boolean(a.due_on) && a.due_on < today })),
    drills: all('SELECT * FROM emergency_drills WHERE org_id = ? AND site_id = ? ORDER BY COALESCE(held_on, scheduled_on) DESC, created_at DESC').map(decorateDrill),
    heat: all('SELECT * FROM emergency_heat_log WHERE org_id = ? AND site_id = ? ORDER BY log_date DESC LIMIT 90'),
    coordination: all('SELECT * FROM emergency_coordination WHERE org_id = ? AND site_id = ? ORDER BY employer_name'),
    vulnerable: includeVulnerable ? all('SELECT * FROM emergency_vulnerable WHERE org_id = ? AND site_id = ? ORDER BY full_name') : null,
  };
}

// ───────────── Escritura ─────────────
export function initPlan(db, orgId, siteId, { userId = null, today = todayISO(), userName = null, header = {} } = {}) {
  ensureEmergencySchema(db);
  const existing = getPlan(db, orgId, siteId);
  if (existing) return existing;
  const planId = randomUUID();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO emergency_plans (id, org_id, site_id, version, valid_from, activity, headcount, address, is_mining, underground, hazmat, procedures_json, created_by, updated_at)
      VALUES (?,?,?,1,?,?,?,?,?,?,?,?,?,?)`).run(planId, orgId, siteId, today, header.activity ?? null, header.headcount ?? null, header.address ?? null,
      header.is_mining ? 1 : 0, header.underground ? 1 : 0, header.hazmat ? 1 : 0, JSON.stringify(DEFAULT_PROCEDURES), userId, new Date().toISOString());
    const insT = db.prepare(`INSERT INTO emergency_threats (id, org_id, site_id, threat_key, name, grp, mandatory, selected, likelihood, impact, response_json)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
    for (const t of THREATS) {
      const selected = t.mandatory || (t.grp === 'mineria' && header.is_mining) || (t.key === 'derrame' && header.hazmat);
      insT.run(randomUUID(), orgId, siteId, t.key, t.name, t.grp, t.mandatory ? 1 : 0, selected ? 1 : 0, t.likelihood ?? (selected ? 2 : null), t.impact ?? (selected ? 2 : null), JSON.stringify(defaultResponse(t.key)));
    }
    const insC = db.prepare('INSERT INTO emergency_contacts (id, org_id, site_id, scope, preset_key, name, phone, notes, sort) VALUES (?,?,?,?,?,?,?,?,?)');
    DEFAULT_CONTACTS.forEach(([key, name, phone, notes], i) => insC.run(randomUUID(), orgId, siteId, 'externo', key, name, phone || null, notes || null, i));
    db.prepare('INSERT INTO emergency_revisions (id, org_id, site_id, plan_id, version, revised_on, reason, description, user_id, user_name) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(randomUUID(), orgId, siteId, planId, 1, today, 'inicial', 'Elaboración del plan de emergencia', userId, userName);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return getPlan(db, orgId, siteId);
}

// Nueva versión del plan: queda pendiente de aprobación por el representante legal.
export function addRevision(db, orgId, siteId, { reason, description = null, revised_on, drill_id = null, userId = null, userName = null }) {
  ensureEmergencySchema(db);
  const plan = getPlan(db, orgId, siteId);
  if (!plan) throw new Error('Sin plan');
  const version = plan.version + 1;
  db.prepare('UPDATE emergency_plans SET version = ?, approved_by_name = NULL, approved_by_role = NULL, approved_on = NULL, updated_at = ? WHERE id = ?').run(version, new Date().toISOString(), plan.id);
  const id = randomUUID();
  db.prepare('INSERT INTO emergency_revisions (id, org_id, site_id, plan_id, version, revised_on, reason, description, drill_id, previous_approver, user_id, user_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, orgId, siteId, plan.id, version, revised_on, reason, description, drill_id, plan.approved_by_name ? `${plan.approved_by_name} (${plan.approved_on})` : null, userId, userName);
  return { id, version };
}

// ───────────── Avisos automáticos ─────────────
// Para el ciclo diario: avisa a administradores y prevencionistas (campana y, si la empresa lo tiene, correo o
// WhatsApp mediante el sistema de avisos). Extintores: a lo más una vez por semana por obra; simulacro y revisión
// vencidos: una vez al mes por obra. Devuelve la lista de avisos detectados.
export function emergencyReminders(db, today = todayISO()) {
  ensureEmergencySchema(db);
  const out = [];
  const sites = db.prepare(`SELECT s.id, s.name, s.org_id FROM sites s JOIN organizations o ON o.id = s.org_id
    WHERE s.active = 1 AND o.active = 1 AND (EXISTS (SELECT 1 FROM emergency_plans p WHERE p.site_id = s.id AND p.org_id = s.org_id)
      OR EXISTS (SELECT 1 FROM emergency_resources r WHERE r.site_id = s.id AND r.org_id = s.org_id))`).all();
  const logged = db.prepare('INSERT OR IGNORE INTO emergency_notify_log (org_id, site_id, kind, period) VALUES (?,?,?,?)');
  const week = weekKey(today);
  const month = today.slice(0, 7);
  for (const s of sites) {
    const link = `#/emergencia?site=${s.id}`;
    const push = (kind, period, title, body, extra = {}) => {
      const item = { org_id: s.org_id, site_id: s.id, site_name: s.name, kind, title, body, ...extra, queued: 0 };
      if (logged.run(s.org_id, s.id, kind, period).changes) {
        item.queued = notifyRoles(db, s.org_id, ['admin_org', 'prevencionista'], { topic: `emergency_${kind}`, refId: s.id, refKey: period, title, body, link });
      }
      out.push(item);
    };
    const res = listResources(db, s.org_id, s.id, today).filter((r) => r.active && r.next_service && r.days_left <= 30);
    if (res.length) {
      const overdue = res.filter((r) => r.days_left < 0);
      const ext = res.filter((r) => r.kind === 'extintor');
      const label = ext.length === res.length ? 'extintor(es)' : 'recurso(s) de emergencia';
      push('resources', week, overdue.length ? `Mantención vencida: ${overdue.length} ${label} · ${s.name}` : `Mantención por vencer: ${res.length} ${label} · ${s.name}`,
        res.slice(0, 8).map((r) => `${RESOURCE_KINDS[r.kind]} ${r.code ?? ''} (${r.location ?? 'sin ubicación'}): ${r.days_left < 0 ? 'venció' : 'vence'} el ${fmtDate(r.next_service)}`).join(' · ') + (res.length > 8 ? ` · y ${res.length - 8} más` : ''),
        { count: res.length, overdue: overdue.length });
    }
    const st = emergencyStatus(db, s.org_id, s.id, today);
    if (st.has_plan && !st.drill_within_year) {
      push('drill', month, `Simulacro pendiente · ${s.name}`, st.last_drill ? `El último simulacro fue el ${fmtDate(st.last_drill)}. El DS 44 exige ensayar el plan al menos una vez al año.` : 'No hay simulacros registrados. El DS 44 exige ensayar el plan de emergencia al menos una vez al año.');
    }
    if (st.has_plan && !st.reviewed_within_year) {
      push('review', month, `Revisión anual del plan de emergencia vencida · ${s.name}`, st.next_review ? `Debía revisarse antes del ${fmtDate(st.next_review)}. Registra la revisión y su aprobación.` : 'Registra la revisión del plan y su aprobación por el representante legal.');
    }
  }
  return out;
}

// ───────────── Propuesta con IA (opcional) ─────────────
export function parseAiResponse(text) {
  if (!text) return null;
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    const out = {};
    for (const k of ACCEDER_KEYS) if (typeof obj[k] === 'string' && obj[k].trim()) out[k] = obj[k].trim().slice(0, 4000);
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

export function aiPrompt({ threat, site, plan }) {
  const system = `Eres un experto chileno en prevención de riesgos y gestión de emergencias. Redactas planes de respuesta según la metodología ACCEDER de la guía SENAPRED (ex ONEMI, Res. Ex. 1280/2019), el DS 44 (arts. 18-20) y el DS 594. Escribe en español de Chile, claro y práctico para trabajadores, sin tecnicismos innecesarios. Responde SOLO con un objeto JSON con estas claves de texto: ${ACCEDER_KEYS.join(', ')}. "instrucciones" son las acciones concretas de cualquier trabajador; las demás son las etapas ACCEDER para el coordinador y las brigadas. Usa los números de emergencia de Chile (SAMU 131, Bomberos 132, Carabineros 133, PDI 134; accidente grave 600 42 000 22). Cada campo de 2 a 6 frases.`;
  const user = `Amenaza: ${threat.name}.
Obra o centro de trabajo: ${site.name}${site.address ? `, ${site.address}` : ''}.
Actividad: ${plan?.activity || 'no indicada'}. Dotación aproximada: ${plan?.headcount ?? 'no indicada'}. Turnos: ${plan?.shifts || 'no indicados'}.
${plan?.is_mining ? 'Es una faena minera (DS 132).' : ''}${plan?.underground ? ' Tiene trabajos subterráneos.' : ''}${plan?.hazmat ? ' Maneja sustancias peligrosas.' : ''}
Punto de encuentro: ${plan?.meeting_point || 'no definido'}. Señal de alarma: ${plan?.alarm_signal || 'no definida'}.`;
  return { system, messages: [{ role: 'user', content: user }] };
}

// ───────────── Informes imprimibles ─────────────
const nl = (s) => esc(s ?? '').replace(/\n/g, '<br>');
const yes = (v) => (v === true || v === 1 ? 'Sí' : v === false || v === 0 ? 'No' : '—');
const CHECK_PILL = { ok: 'verde', warn: 'amarillo', crit: 'rojo', pending: '' };
const CHECK_LABEL = { ok: 'Cumple', warn: 'Atención', crit: 'Pendiente', pending: 'Por verificar' };
const mmss = (s) => (s === null || s === undefined ? '—' : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`);
const EXTRA_CSS = `<style>
h2.s{font:700 15px/1.2 Bahnschrift,"Arial Narrow",sans-serif;text-transform:uppercase;border-bottom:2px solid #1c5a4c;padding-bottom:4px;margin:22px 0 8px;page-break-after:avoid}
h3.t{font-size:13px;margin:14px 0 4px}
.acc td:first-child{width:28%;font-weight:600}
.box{border:1px solid #d5dbd8;padding:8px 10px;margin:6px 0 12px}
.sig-line{margin-top:40px;border-top:1px solid #17211e;width:260px;padding-top:4px;font-size:11px}
.conf{background:#fbe9c8;color:#7a4700;padding:6px 8px;font-size:11px}
.pb{page-break-before:always}
</style>`;

export function planReportBody(b, site) {
  const p = b.plan;
  const st = b.status;
  const roleRows = (kinds) => b.roles.filter((r) => kinds.includes(r.kind));
  const tbl = (head, rows) => (rows.length ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="sub">Sin registros.</p>');
  const selected = b.threats.filter((t) => t.selected);
  const ext = b.resources.filter((r) => r.kind === 'extintor' && r.active);
  const other = b.resources.filter((r) => r.kind !== 'extintor' && r.active);
  const realized = b.drills.filter((d) => d.status === 'realizado');
  return `${EXTRA_CSS}
<div class="meta"><div><b>Obra o centro de trabajo</b>${esc(site.name)}</div><div><b>Dirección</b>${esc(p.address || site.address || '—')}</div><div><b>Versión</b>${p.version}</div>
<div><b>Vigente desde</b>${fmtDate(p.valid_from)}</div><div><b>Aprobado por</b>${p.approved_by_name ? `${esc(p.approved_by_name)}${p.approved_by_role ? ` (${esc(p.approved_by_role)})` : ''} · ${fmtDate(p.approved_on)}` : 'Pendiente de aprobación'}</div>
<div><b>Próxima revisión</b>${fmtDate(st.next_review)}</div></div>
<div class="meta"><div><b>Actividad</b>${esc(p.activity || '—')}</div><div><b>Dotación</b>${esc(p.headcount ?? '—')}</div><div><b>Turnos</b>${esc(p.shifts || '—')}</div><div><b>Superficie</b>${p.surface_m2 ? `${esc(p.surface_m2)} m²` : '—'}</div>
<div><b>Punto de encuentro</b>${esc(p.meeting_point || '—')}</div><div><b>Señal de alarma</b>${esc(p.alarm_signal || '—')}</div></div>

<h2 class="s">1. Estado de cumplimiento</h2>
${tbl(['Requisito', 'Norma', 'Estado', 'Detalle'], st.checks.map((c) => `<tr><td>${esc(c.label)}</td><td>${esc(c.norm)}</td><td><span class="pill ${CHECK_PILL[c.state]}">${CHECK_LABEL[c.state]}</span></td><td>${esc(c.detail)}</td></tr>`))}

<h2 class="s">2. Objetivo y alcance</h2>
<p>Este plan establece cómo la empresa gestiona, reduce y responde a las emergencias, catástrofes y desastres que pueden afectar a la obra <b>${esc(site.name)}</b>, en cumplimiento del DS 44 (arts. 18 a 20), el DS 594 y la guía de SENAPRED para centros de trabajo${p.is_mining ? ', y del DS 132 (Reglamento de Seguridad Minera)' : ''}. Aplica a todas las personas que se encuentren en el lugar: trabajadores propios, contratistas, subcontratistas y visitas. Se ensaya al menos una vez al año y se revisa cada año, ante cambios de procesos o instalaciones, después de cada simulacro o emergencia real y cuando se constate un riesgo grave e inminente.</p>

<h2 class="s">3. Organización para emergencias</h2>
${tbl(['Rol', 'Nombre', 'Cargo o función', 'Área', 'Teléfono'], roleRows(['coordinador', 'suplente', 'comite', 'lider_area']).map((r) => `<tr><td>${esc(ROLE_KINDS[r.kind])}</td><td>${esc(r.name)}</td><td>${esc(r.role_title ?? '')}</td><td>${esc(r.area ?? '')}</td><td>${esc(r.phone ?? '')}</td></tr>`))}
<h3 class="t">Brigadas</h3>
${tbl(['Brigada', 'Integrante', 'Función', 'Capacitación', 'Teléfono'], roleRows(Object.keys(ROLE_KINDS).filter((k) => k.startsWith('brigada'))).map((r) => `<tr><td>${esc(ROLE_KINDS[r.kind])}</td><td>${esc(r.name)}</td><td>${esc(r.role_title ?? '')}</td><td>${fmtDate(r.trained_on)}</td><td>${esc(r.phone ?? '')}</td></tr>`))}

<h2 class="s">4. Diagnóstico: amenazas identificadas</h2>
${tbl(['Amenaza', 'Tipo', 'Probabilidad', 'Impacto', 'Prioridad', 'Observaciones'], selected.map((t) => `<tr><td><b>${esc(t.name)}</b></td><td>${esc(THREAT_GROUPS[t.grp] ?? 'Otra')}</td><td>${['—', 'Baja', 'Media', 'Alta'][t.likelihood ?? 0]}</td><td>${['—', 'Leve', 'Moderado', 'Grave'][t.impact ?? 0]}</td><td>${esc(t.priority ?? '—')}</td><td>${esc(t.notes ?? t.history ?? '')}</td></tr>`))}
${p.checklist && Object.keys(p.checklist).length ? `<h3 class="t">Lista de verificación de recursos y vulnerabilidades</h3>${tbl(['Pregunta', 'Respuesta'], CHECKLIST.map(([k, q]) => `<tr><td>${esc(q)}</td><td>${esc({ si: 'Sí', no: 'No', na: 'No aplica' }[p.checklist[k]] ?? 'Sin responder')}</td></tr>`))}` : ''}

<h2 class="s">5. Plan de acción de reducción del riesgo</h2>
${tbl(['Medida', 'Amenaza', 'Prioridad', 'Responsable', 'Plazo', 'Presupuesto', 'Estado'], b.actions.map((a) => `<tr><td>${esc(a.measure)}</td><td>${esc(THREATS.find((t) => t.key === a.threat_key)?.name ?? b.threats.find((t) => t.threat_key === a.threat_key)?.name ?? '—')}</td><td>${esc(a.priority)}</td><td>${esc(a.owner ?? '')}</td><td>${fmtDate(a.due_on)}</td><td>${a.budget ? 'Sí' : 'No'}</td><td>${esc(a.status.replace('_', ' '))}</td></tr>`))}

<h2 class="s pb">6. Planes de respuesta por amenaza (ACCEDER)</h2>
${selected.map((t) => `<h3 class="t">${esc(t.name)}</h3><table class="acc"><tbody>${ACCEDER.map(([k, l]) => `<tr><td>${esc(l)}</td><td>${nl(t.response[k])}</td></tr>`).join('')}</tbody></table>`).join('')}

<h2 class="s">7. Procedimientos generales</h2>
${PROCEDURES.map(([k, l]) => `<h3 class="t">${esc(l)}</h3><div class="box">${nl(p.procedures[k])}</div>`).join('')}

<h2 class="s">8. Directorio de emergencia</h2>
${tbl(['Contacto', 'Teléfono', 'Otro teléfono', 'Notas'], [
    ...b.roles.filter((r) => ['coordinador', 'suplente'].includes(r.kind)).map((r) => `<tr><td><b>${esc(ROLE_KINDS[r.kind])}</b>: ${esc(r.name)}</td><td>${esc(r.phone ?? '')}</td><td></td><td></td></tr>`),
    ...b.contacts.map((c) => `<tr><td>${esc(c.name)}${c.organization ? ` · ${esc(c.organization)}` : ''}</td><td><b>${esc(c.phone ?? '')}</b></td><td>${esc(c.alt_phone ?? '')}</td><td>${esc(c.notes ?? '')}</td></tr>`)])}

<h2 class="s">9. Recursos para emergencias</h2>
<h3 class="t">Extintores (DS 594 arts. 44 a 52)</h3>
${tbl(['Código', 'Ubicación', 'Agente', 'Potencial', 'Kg', 'Última mantención', 'Próxima', 'Altura ≤ 1,30 m', 'Señalizado', 'Servicio técnico'], ext.map((r) => `<tr><td>${esc(r.code ?? '')}</td><td>${esc(r.location ?? '')}</td><td>${esc(EXT_AGENTS[r.details.agent] ?? r.details.agent ?? '')}</td><td>${esc(r.details.potential ?? '')}</td><td>${esc(r.details.capacity_kg ?? '')}</td><td>${fmtDate(r.last_service)}</td><td><span class="pill ${r.state === 'vigente' ? 'verde' : r.state === 'por_vencer' ? 'amarillo' : 'rojo'}">${fmtDate(r.next_service)}</span></td><td>${yes(r.details.height_ok)}</td><td>${yes(r.details.signage_ok)}</td><td>${esc(r.details.service_company ?? '')}</td></tr>`))}
${b.calc ? `<p>Superficie a proteger: <b>${esc(b.calc.surface)} m²</b>. Mínimo según DS 594 art. 46: ${b.calc.rows.map((r) => `${r.required} de ${r.potential}`).join(' · ')}. Los extintores registrados cubren ${esc(b.calc.covered)} m²: <b>${b.calc.enough ? 'suficiente' : 'insuficiente'}</b>.</p>` : ''}
<h3 class="t">Otros recursos</h3>
${tbl(['Tipo', 'Código', 'Ubicación', 'Detalle', 'Próximo control'], other.map((r) => `<tr><td>${esc(RESOURCE_KINDS[r.kind])}</td><td>${esc(r.code ?? '')}</td><td>${esc(r.location ?? '')}</td><td>${esc([r.details.quantity ? `Cantidad: ${r.details.quantity}` : '', r.details.notes ?? ''].filter(Boolean).join(' · '))}</td><td>${fmtDate(r.next_service)}</td></tr>`))}

<h2 class="s">10. Ejercicios y simulacros</h2>
${tbl(['Fecha', 'Tipo', 'Escenario', 'Alcance', 'Participantes', 'Tiempo de evacuación', 'Conteo completo'], b.drills.map((d) => `<tr><td>${fmtDate(d.held_on ?? d.scheduled_on)}${d.status === 'programado' ? ' <span class="pill amarillo">programado</span>' : ''}</td><td>${d.kind === 'gabinete' ? 'Simulación de gabinete' : 'Simulacro en terreno'}</td><td>${esc(b.threats.find((t) => t.threat_key === d.threat_key)?.name ?? '')}${d.scenario ? ` · ${esc(d.scenario)}` : ''}</td><td>${esc(d.scope ?? '')}</td><td>${esc(d.participants ?? '')}</td><td>${mmss(d.total_evac_s)}</td><td>${yes(d.count_complete)}</td></tr>`))}
<p class="sub">${realized.length} ejercicio(s) realizado(s). Frecuencia mínima legal: anual (DS 44 art. 19); recomendada: semestral.</p>

${b.coordination.length ? `<h2 class="s">11. Coordinación con otras empresas (DS 44 art. 20)</h2>${tbl(['Empresa', 'Relación', 'Contacto', 'Plan intercambiado', 'Simulacro conjunto'], b.coordination.map((c) => `<tr><td>${esc(c.employer_name)}${c.rut ? ` · ${esc(c.rut)}` : ''}</td><td>${esc(COORD_RELATIONS[c.relation] ?? c.relation ?? '')}</td><td>${esc([c.contact_name, c.phone].filter(Boolean).join(' · '))}</td><td>${fmtDate(c.plan_exchanged_on)}</td><td>${fmtDate(c.joint_drill_on)}</td></tr>`))}` : ''}

${b.heat.length ? `<h2 class="s">12. Bitácora de calor extremo (DS 594 art. 98 bis)</h2>${tbl(['Fecha', 'Nivel', 'T° máx.', 'Fuente', 'Medidas'], b.heat.slice(0, 30).map((h) => `<tr><td>${fmtDate(h.log_date)}</td><td>${esc(HEAT_LEVELS[h.level])}</td><td>${h.max_temp ?? '—'}</td><td>${esc(h.source ?? '')}</td><td>${esc(h.measures ?? '')}</td></tr>`))}` : ''}

${b.vulnerable?.length ? `<h2 class="s">Personas que requieren asistencia</h2><p class="conf">Información reservada (Código del Trabajo art. 154 bis): solo para el coordinador y quienes asisten en la evacuación.</p>${tbl(['Persona', 'Condición', 'Necesidad', 'Asistente', 'Ruta accesible'], b.vulnerable.map((v) => `<tr><td>${esc(v.full_name)}</td><td>${esc(VULNERABLE_CONDITIONS[v.condition] ?? v.condition)}</td><td>${esc(v.needs ?? '')}</td><td>${esc(v.helper_name ?? '')}</td><td>${esc(v.accessible_route ?? '')}</td></tr>`))}` : ''}

<h2 class="s">Historial de revisiones</h2>
${tbl(['Versión', 'Fecha', 'Motivo', 'Descripción', 'Registró'], b.revisions.map((r) => `<tr><td>${r.version}</td><td>${fmtDate(r.revised_on)}</td><td>${esc(REVISION_REASONS[r.reason] ?? r.reason)}</td><td>${esc(r.description ?? '')}${r.previous_approver ? `<br><span class="sub">Versión anterior aprobada por ${esc(r.previous_approver)}</span>` : ''}</td><td>${esc(r.user_name ?? '')}</td></tr>`))}

<h2 class="s">Aprobación</h2>
<p>Aprobado por el representante legal: <b>${esc(p.approved_by_name || '______________________')}</b>${p.approved_on ? ` el ${fmtDate(p.approved_on)}` : ''}. Este plan se informa a todos los trabajadores (DS 44 art. 15) y al Comité Paritario o Delegado de SST.</p>
<div class="sig-line">Firma representante legal</div>`;
}

export function posterBody(b, site) {
  const p = b.plan;
  const coord = b.roles.find((r) => r.kind === 'coordinador');
  const sub = b.roles.find((r) => r.kind === 'suplente');
  const c = (k) => b.contacts.find((x) => x.preset_key === k);
  const th = (k) => b.threats.find((t) => t.threat_key === k)?.response?.instrucciones ?? defaultResponse(k).instrucciones;
  const phones = [
    ['Ambulancia SAMU', c('samu')?.phone ?? '131'], ['Bomberos', c('bomberos')?.phone ?? '132'], ['Carabineros', c('carabineros')?.phone ?? '133'],
    [c('oal')?.name ?? 'Organismo administrador', c('oal')?.phone ?? ''], ['Accidente grave o fatal', c('accidente_grave')?.phone ?? '600 42 000 22'],
    [c('centro_asistencial')?.organization ? `Centro asistencial: ${c('centro_asistencial').organization}` : 'Centro asistencial más cercano', c('centro_asistencial')?.phone ?? ''],
  ];
  return `<style>
.poster{border:6px solid #b3261e;padding:18px;min-height:250mm}
.poster h2{font:800 30px/1 Bahnschrift,"Arial Narrow",sans-serif;text-transform:uppercase;color:#b3261e;margin:0 0 4px}
.ph{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:14px 0}
.ph div{border:2px solid #17211e;border-radius:6px;padding:8px;text-align:center}
.ph b{display:block;font:800 34px/1.05 Bahnschrift,"Arial Narrow",sans-serif}
.ph span{font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.meet{background:#2c6b3a;color:#fff;padding:12px 14px;border-radius:6px;font-size:18px;margin:10px 0}
.meet b{font-size:22px}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.cols section{border:2px solid #d5dbd8;border-radius:6px;padding:10px}
.cols h3{font:800 18px Bahnschrift,"Arial Narrow",sans-serif;text-transform:uppercase;margin:0 0 6px}
.cols p{font-size:13px;line-height:1.45;margin:0}
.coord{font-size:15px;margin:10px 0}
.big{font:800 22px Bahnschrift,"Arial Narrow",sans-serif;text-transform:uppercase;text-align:center;margin-top:12px;color:#b3261e}
</style>
<div class="poster">
<h2>En caso de emergencia</h2><div class="sub">${esc(site.name)}${p.address || site.address ? ` · ${esc(p.address || site.address)}` : ''}</div>
<div class="ph">${phones.map(([l, n]) => `<div><b>${esc(n || '_______')}</b><span>${esc(l)}</span></div>`).join('')}</div>
<div class="coord"><b>Coordinador(a) de emergencia:</b> ${esc(coord?.name ?? '________________')} ${coord?.phone ? `· <b>${esc(coord.phone)}</b>` : ''}${sub ? ` &nbsp; <b>Suplente:</b> ${esc(sub.name)} ${sub.phone ? `· ${esc(sub.phone)}` : ''}` : ''}</div>
<div class="meet">Punto de encuentro: <b>${esc(p.meeting_point || '________________')}</b>${p.alarm_signal ? `<br>Señal de evacuación: <b>${esc(p.alarm_signal)}</b>` : ''}</div>
<div class="cols">
<section><h3>Sismo</h3><p>${nl(th('sismo'))}</p></section>
<section><h3>Incendio</h3><p>${nl(th('incendio'))}</p></section>
<section><h3>Accidente grave</h3><p>${nl(th('accidente_grave'))}<br><b>Suspender la faena y llamar al 600 42 000 22.</b></p></section>
<section><h3>Evacuación</h3><p>Al oír la señal: deja seguro tu equipo, sigue a tu líder por la vía señalizada, camina sin correr, no uses ascensores, no te devuelvas y repórtate en el punto de encuentro para el conteo.</p></section>
</div>
<div class="big">Mantén la calma · Sigue las instrucciones · Nunca te devuelvas</div>
</div>`;
}

export function drillReportBody(d, b, site) {
  const ev = d.evaluation ?? {};
  const improvements = b.actions.filter((a) => a.source === 'simulacro' && a.source_ref === d.id);
  const threat = b.threats.find((t) => t.threat_key === d.threat_key)?.name ?? '—';
  return `${EXTRA_CSS}
<div class="meta"><div><b>Obra</b>${esc(site.name)}</div><div><b>Estado</b>${d.status === 'realizado' ? 'Realizado' : 'Programado'}</div><div><b>Tipo</b>${d.kind === 'gabinete' ? 'Simulación de gabinete' : 'Simulacro en terreno'}</div>
<div><b>Amenaza</b>${esc(threat)}</div><div><b>Fecha y hora</b>${fmtDate(d.held_on ?? d.scheduled_on)} ${esc(d.held_time ?? '')}</div><div><b>Alcance</b>${esc(d.scope === 'total' ? 'Total' : d.scope === 'parcial' ? 'Parcial' : '—')}</div>
<div><b>Aviso previo</b>${yes(d.announced)}</div><div><b>Participantes</b>${esc(d.participants ?? '—')}</div><div><b>Organismos externos</b>${esc(d.externals || '—')}</div></div>
${d.status === 'realizado' ? `<h2 class="s">Ubicación del registro</h2>${gpsBlock({ lat: d.lat, lon: d.lon, accuracy: d.gps_accuracy, at: d.gps_at, label: 'GPS al registrar el simulacro' })}` : ''}
<h2 class="s">Escenario</h2><div class="box">${nl(d.scenario || '—')}</div>
<h2 class="s">Tiempos</h2>
<table><tbody><tr><td>Desde la alarma hasta el inicio de la evacuación</td><td><b>${mmss(d.alarm_to_evac_s)}</b></td></tr><tr><td>Tiempo total de evacuación (hasta el conteo en el punto de encuentro)</td><td><b>${mmss(d.total_evac_s)}</b></td></tr>
<tr><td>Conteo completo de personas</td><td><b>${yes(d.count_complete)}</b>${d.missing_people ? ` · ${esc(d.missing_people)} persona(s) sin ubicar` : ''}</td></tr></tbody></table>
<h2 class="s">Pauta de evaluación</h2>
<table><thead><tr><th>Aspecto</th><th>Evaluación</th></tr></thead><tbody>${DRILL_ITEMS.map(([k, l]) => `<tr><td>${esc(l)}</td><td>${esc(DRILL_RATINGS[ev[k]] ?? 'Sin evaluar')}</td></tr>`).join('')}</tbody></table>
<h2 class="s">Hallazgos</h2><div class="box">${nl(d.findings || '—')}</div>
${d.conclusions ? `<h2 class="s">Conclusiones</h2><div class="box">${nl(d.conclusions)}</div>` : ''}
<h2 class="s">Plan de mejora</h2>
${improvements.length ? `<table><thead><tr><th>Medida</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr></thead><tbody>${improvements.map((a) => `<tr><td>${esc(a.measure)}</td><td>${esc(a.owner ?? '')}</td><td>${fmtDate(a.due_on)}</td><td>${esc(a.status.replace('_', ' '))}</td></tr>`).join('')}</tbody></table>` : '<p class="sub">Sin medidas registradas.</p>'}
<p>Observadores o evaluadores: ${esc(d.observers || '—')}</p>
<div class="sig-line">Firma coordinador(a) de emergencia</div>`;
}
