// DS 44 (2024, vigente desde el 1 de febrero de 2025): gestión preventiva de los riesgos laborales.
// Perfil de la empresa → qué obligaciones aplican, con evidencia automática desde Prevenzo.
// Es una guía práctica: los artículos citados deben verificarse en el texto vigente (bcn.cl/leychile, idNorma 1205298).
import { addDaysISO } from './rules.js';
import { businessDaysBetween } from './programs.js';

export const PROFILE = [
  { id: 'dotacion', type: 'number', text: '¿Cuántas personas trabajan en la empresa en total (todas las obras, sucursales y oficinas)?' },
  { id: 'mandante', type: 'yesno', text: '¿Eres empresa principal (mandante) con contratistas o subcontratistas trabajando en tus obras o faenas?' },
  { id: 'faena_total', type: 'number', text: 'En tu obra o faena más grande, ¿cuántas personas trabajan sumando tu personal y el de los contratistas?', when: (p) => p.mandante === 'si' },
  { id: 'teletrabajo', type: 'yesno', text: '¿Hay personas en teletrabajo o trabajo a distancia?' },
  { id: 'sindicato', type: 'yesno', text: '¿Hay sindicato en la empresa?' },
  { id: 'sustancias', type: 'yesno', text: '¿Se usan o almacenan sustancias peligrosas (combustibles, químicos, gases)?' },
  { id: 'maquinas', type: 'yesno', text: '¿Hay máquinas o equipos con riesgo de atrapamiento, corte o amputación?' },
  { id: 'mineria', type: 'yesno', text: '¿Es una faena minera (extracción o procesamiento de minerales)?' },
  // dep: pregunta de la que depende (la ruta antigua solo conocía "mandante").
  { id: 'mina_subterranea', type: 'yesno', dep: 'mineria', text: '¿Hay minería subterránea?', when: (p) => p.mineria === 'si' },
  { id: 'mina_rajo', type: 'yesno', dep: 'mineria', text: '¿Hay explotación a rajo abierto?', when: (p) => p.mineria === 'si' },
  { id: 'mina_planta', type: 'yesno', dep: 'mineria', text: '¿Hay planta de procesamiento (chancado, concentradora, lixiviación, fundición)?', when: (p) => p.mineria === 'si' },
  { id: 'pequena_mineria', type: 'yesno', dep: 'mineria', text: '¿Es pequeña minería (hasta 5.000 toneladas al mes)?', when: (p) => p.mineria === 'si' },
  { id: 'explosivos', type: 'yesno', dep: 'mineria', text: '¿Se usan explosivos (tronadura)?', when: (p) => p.mineria === 'si' },
];

// Respuestas que comparten el filtro DS 44 y el perfil de la matriz legal: se responden una vez.
// En la matriz legal se guardan como true/false; aquí como 'si'/'no'. Gana la respuesta más reciente.
export const SHARED_KEYS = ['mandante', 'teletrabajo', 'sustancias', 'maquinas', 'mineria', 'mina_subterranea', 'mina_rajo', 'mina_planta', 'pequena_mineria', 'explosivos'];
// Nombres antiguos del perfil de la matriz legal.
const LEGAL_ALIASES = { mandante: 'contractors', sustancias: 'chemicals' };

export function readLegalProfile(db, orgId) {
  try { return JSON.parse(db.prepare("SELECT value FROM settings WHERE org_id = ? AND key = 'legal_profile'").get(orgId)?.value ?? '{}') ?? {}; } catch { return {}; }
}
const legalValue = (lp, k) => (typeof lp[k] === 'boolean' ? lp[k] : typeof lp[LEGAL_ALIASES[k]] === 'boolean' ? lp[LEGAL_ALIASES[k]] : undefined);

// Une las respuestas del filtro DS 44 con las del perfil legal (devuelve 'si'/'no').
export function mergeSharedProfile(db, orgId, ds44Profile = {}, legalProfile = readLegalProfile(db, orgId)) {
  const ds44At = db.prepare("SELECT updated_at FROM program_settings WHERE org_id = ? AND program = 'ds44_profile'").get(orgId)?.updated_at ?? '';
  const legalAt = legalProfile._updated_at ?? '';
  const out = { ...ds44Profile };
  for (const k of SHARED_KEYS) {
    const lv = legalValue(legalProfile, k);
    const dv = ds44Profile[k] === 'si' || ds44Profile[k] === 'no' ? ds44Profile[k] : undefined;
    if (lv === undefined) continue;
    if (dv === undefined || legalAt > ds44At) out[k] = lv ? 'si' : 'no';
  }
  if ((ds44Profile.dotacion === undefined || ds44Profile.dotacion === '' || ds44Profile.dotacion === null) && Number(legalProfile.workers_override) > 0) out.dotacion = Number(legalProfile.workers_override);
  return out;
}

// Módulos opcionales que otros desarrollos agregan (plan de emergencia y mapa de riesgos).
// Se cargan sin bloquear: si no existen, los chequeos automáticos se omiten.
const optional = { emergency: null, riskplan: null };
const optionalReady = Promise.all([
  import('./emergency.js').then((m) => { optional.emergency = m; }).catch(() => {}),
  import('./riskplan.js').then((m) => { optional.riskplan = m; }).catch(() => {}),
]);
export const ds44Ready = () => optionalReady;

const n = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const mine = (p) => p.mineria === 'si';
const notSmall = (p) => mine(p) && p.pequena_mineria !== 'si';

// Qué órgano de participación corresponde a cada obra según su dotación (arts. 23 y 66).
export function siteRequirement(count) {
  if (count > 25) return { need: 'comite', label: 'Comité Paritario', why: 'Más de 25 personas (art. 23)' };
  if (count >= 10) return { need: 'delegado', label: 'Delegado de SST', why: 'Entre 10 y 25 personas (art. 66)' };
  return { need: 'ninguno', label: 'Encargado de prevención', why: 'Menos de 10 personas: sistema simplificado (arts. 64 y 65)' };
}

const G = {
  base: 'Gestión preventiva',
  info: 'Información y capacitación',
  emerg: 'Emergencias, accidentes y riesgo grave',
  cphs: 'Comité Paritario de Higiene y Seguridad',
  deleg: 'Delegado de Seguridad y Salud en el Trabajo',
  estr: 'Estructura preventiva',
  contr: 'Contratistas y subcontratistas (Ley 16.744 art. 66 bis y DS 76)',
  regl: 'Reglamento interno',
  vig: 'Vigilancia, registros y estadísticas',
  mina: 'Minería (DS 132 Reglamento de Seguridad Minera)',
};

// when(p, ctx): ctx = { sites: [{name, count, need}], anyComite, anyDelegado, total }
export const OBLIGATIONS = [
  { id: 'matriz', group: G.base, art: 'Art. 7', title: 'Matriz de identificación de peligros y evaluación de riesgos (MIPER)', detail: 'Por cada lugar de trabajo, con la metodología de la guía del ISP. Disponible en terreno, entregada al Comité o Delegado y revisada **al menos una vez al año** y después de cada accidente, enfermedad profesional o riesgo grave e inminente.', when: () => true, auto: (f) => f.iper(), link: 'iper' },
  { id: 'programa', group: G.base, art: 'Art. 8', title: 'Programa de trabajo preventivo', detail: 'Elaborado o actualizado **dentro de 30 días corridos** desde la matriz: medidas, plazos y responsables, aprobado por el representante legal y con copia al Comité Paritario.', when: () => true, auto: (f) => f.doc('ds44_programa') },
  { id: 'jerarquia', group: G.base, art: 'Art. 9', title: 'Jerarquía de controles', detail: 'Eliminar el riesgo; si no se puede, controlarlo con ingeniería; luego medidas administrativas u organizacionales y, al final, elementos de protección personal.', when: () => true, auto: (f) => f.iperControls() },
  { id: 'evaluacion_anual', group: G.base, art: 'Art. 14', title: 'Evaluación anual del cumplimiento del programa', detail: 'Al menos una vez al año se evalúa qué se cumplió del programa preventivo y se actualiza.', when: () => true },
  { id: 'sgsst', group: G.base, art: 'Art. 22', title: 'Sistema de gestión de SST (si lo implementas)', detail: 'Debe tener política, organización, planificación, evaluación periódica (auditoría) y mejora continua. El módulo SGI ISO 45001 de Prevenzo lo cubre.', when: () => true, auto: (f) => f.doc('politica') },

  { id: 'informacion', group: G.info, art: 'Art. 15', title: 'Información de los riesgos laborales (derecho a saber)', detail: 'Antes de iniciar labores y cada vez que cambien: condiciones del lugar, riesgos, medidas preventivas, procedimientos de trabajo seguro y de emergencia. Dejar constancia firmada.', when: () => true, auto: (f) => f.doc('ds44_info_riesgos') },
  { id: 'capacitacion', group: G.info, art: 'Art. 16', title: 'Capacitación de al menos 8 horas', detail: 'Sobre riesgos, efectos en la salud, medidas de control, emergencias y señalización. Periodicidad **no mayor a 2 años**.', when: () => true, auto: (f) => f.trainingHours() },
  { id: 'epp', group: G.info, art: 'Art. 13', title: 'Capacitación en uso de EPP', detail: 'Programa de capacitación de al menos **1 hora**, con refuerzo **anual**, al ingresar y cada vez que cambie el elemento de protección. Registro de actividades, asistentes, instructores, evaluación y refuerzos. El EPP se entrega gratis y certificado.', when: () => true, auto: (f) => f.talkTopic(['epp', 'protección personal', 'proteccion personal'], 365), link: 'charlas' },
  { id: 'maquinas', group: G.base, art: 'Art. 10', title: 'Máquinas y equipos: procedimiento de trabajo seguro', detail: 'Informar el uso seguro de máquinas y equipos. Si hay riesgo de **atrapamiento, corte o amputación**: procedimiento de trabajo seguro, programa de mantención preventiva, resguardos y capacitación.', when: (p) => p.maquinas === 'si', link: 'iper' },
  { id: 'sensibles', group: G.base, art: 'Art. 11', title: 'Personas especialmente sensibles', detail: 'Considerar en la matriz y en el programa a personas con discapacidad, embarazadas o en lactancia, adolescentes y adultos mayores. **No asignarlas a puestos con riesgo grave** para su condición.', when: () => true, link: 'iper' },
  { id: 'coordinacion', group: G.base, art: 'Art. 20', title: 'Coordinación entre empleadores en un mismo lugar', detail: 'Cuando trabajan varias empresas en el mismo lugar, coordinarse para la prevención: **intercambiar los riesgos** y los **planes de emergencia**.', when: () => true },
  { id: 'teletrabajo', group: G.info, art: 'Arts. 15 y 16', title: 'Información y capacitación de teletrabajadores', detail: 'Los riesgos del puesto a distancia también se identifican, informan y capacitan. Pueden votar en el comité del lugar más cercano.', when: (p) => p.teletrabajo === 'si' },
  { id: 'sustancias', group: G.info, art: 'Art. 15', title: 'Información de sustancias peligrosas', detail: 'Hojas de datos de seguridad disponibles, etiquetado y capacitación de quienes las manipulan.', when: (p) => p.sustancias === 'si' },

  { id: 'emergencias', group: G.emerg, art: 'Art. 19', title: 'Plan de emergencia ensayado al menos una vez al año', detail: 'Plan para emergencias, catástrofes y desastres: escenarios, roles, comunicaciones y evacuación, informado a los trabajadores. **Ensayo al menos una vez al año** y revisión después de cada riesgo grave e inminente.', when: () => true, auto: (f) => f.emergencyPlan() ?? f.recentSgi('emergencias', 'fecha', 365), link: 'emergencia' },
  { id: 'simulacro', group: G.emerg, art: 'Art. 19', title: 'Simulacro o ensayo del plan en los últimos 12 meses', detail: 'El plan se ensaya **al menos una vez al año**, dejando registro de participantes, tiempos y mejoras.', when: () => true, auto: (f) => f.emergencyDrill() ?? f.recentSgi('emergencias', 'fecha', 365), link: 'emergencia' },
  { id: 'extintores', group: G.emerg, art: 'Art. 16 · DS 594 arts. 44 a 52', title: 'Extintores vigentes y personal instruido', detail: 'Extintores certificados, señalizados y a no más de **1,30 m** de altura, con **mantención anual** por servicio técnico. La capacitación incluye prevención de incendios y uso de extintores.', when: () => true, auto: (f) => f.extinguishers(), link: 'emergencia' },
  { id: 'mapa_riesgos', group: G.emerg, art: 'Art. 62', title: 'Mapa de riesgos visible en el lugar de trabajo', detail: 'Croquis con los principales riesgos, vías de evacuación y punto de encuentro, visible en las dependencias. Se **actualiza cuando cambia la matriz** y participa el Comité o Delegado (guía MINTRAB).', when: () => true, auto: (f) => f.riskMap(), link: 'plano' },
  { id: 'grave_fatal', group: G.emerg, art: 'Ley 16.744 art. 76 · Compendio SUSESO', title: 'Procedimiento ante accidente grave o fatal', detail: 'Suspender de inmediato la faena afectada, evacuar si es necesario e informar **de inmediato** a la Inspección del Trabajo y a la SEREMI de Salud (600 42 000 22). La faena se reanuda solo con autorización. Multa de 50 a 150 UTM si no se cumple.', when: () => true, auto: (f) => f.seriousAccidents(), link: 'accidentes' },
  { id: 'riesgo_grave', group: G.emerg, art: 'Art. 18 · Código del Trabajo art. 184 bis', title: 'Riesgo grave e inminente: detener y evacuar', detail: 'Procedimiento para que cualquier persona interrumpa la tarea y salga ante un riesgo grave e inminente, sin represalias, informando de inmediato.', when: () => true, auto: (f) => f.doc('ds44_riesgo_grave') },
  { id: 'accidentes', group: G.emerg, art: 'Art. 4 y art. 47 n°3', title: 'Notificación e investigación de accidentes', detail: 'Notificar al organismo administrador (DIAT), investigar las causas y aplicar medidas. Accidentes graves o fatales: suspender faena y avisar a la Inspección y la SEREMI de Salud.', when: () => true, auto: (f) => f.accidents(), link: 'accidentes' },

  { id: 'cphs_constituir', group: G.cphs, art: 'Arts. 23 a 25', title: 'Comité Paritario constituido en cada obra con más de 25 personas', detail: '3 representantes de la empresa y 3 de los trabajadores, cada uno con su suplente. Cada faena, sucursal o agencia con más de 25 personas tiene su propio comité.', when: (p, c) => c.anyComite, auto: (f, c) => f.committeesFor(c) },
  { id: 'cphs_eleccion', group: G.cphs, art: 'Arts. 27 a 29', title: 'Elección de los representantes de los trabajadores', detail: 'Votación secreta y directa, convocada con **al menos 15 días** de anticipación y realizada **al menos 5 días** antes de que termine el comité vigente. Titulares: las 3 más altas mayorías; suplentes: las 3 siguientes. Si entre los titulares no hay una mujer o un hombre, entra la persona más votada del sexo faltante. Empates: sorteo.', when: (p, c) => c.anyComite, auto: (f) => f.elections() },
  { id: 'cphs_empresa', group: G.cphs, art: 'Art. 26', title: 'Designación de los representantes de la empresa', detail: 'Se designan **15 días antes** de que termine el comité vigente (o antes de la elección), con el mismo criterio de equidad de género.', when: (p, c) => c.anyComite, auto: (f) => f.employerSide() },
  { id: 'cphs_acta', group: G.cphs, art: 'Arts. 33 y 36', title: 'Acta de elección y registro del acta de constitución en la Dirección del Trabajo', detail: 'Copia del acta de elección a la empresa de inmediato. El acta de constitución se registra en el sitio web de la Dirección del Trabajo **dentro de 15 días hábiles** desde la elección.', when: (p, c) => c.anyComite, auto: (f) => f.dtRegistered() },
  { id: 'cphs_aforado', group: G.cphs, art: 'Art. 33', title: 'Designación del representante aforado', detail: 'Los titulares de los trabajadores designan a quien tendrá fuero y lo comunican a la empresa a más tardar el día hábil siguiente.', when: (p, c) => c.anyComite, auto: (f) => f.aforado() },
  { id: 'cphs_sesiones', group: G.cphs, art: 'Art. 39', title: 'Sesiones ordinarias una vez al mes', detail: 'Con acta. Sesiones extraordinarias después de un accidente grave o fatal o ante un riesgo grave e inminente. Pueden ser remotas. Funciona con al menos un representante de cada parte (art. 40).', when: (p, c) => c.anyComite, auto: (f) => f.sessions() },
  { id: 'cphs_curso', group: G.cphs, art: 'Art. 32', title: 'Curso de orientación y curso de 20 horas', detail: 'Quien no tenga el curso de orientación del organismo administrador lo hace en el primer semestre. Al menos un representante de cada parte aprueba el curso de 20 horas durante el periodo.', when: (p, c) => c.anyComite, auto: (f) => f.courses() },
  { id: 'cphs_funciones', group: G.cphs, art: 'Art. 47', title: 'Funciones del comité al día', detail: 'Asesorar en el uso de EPP, vigilar el cumplimiento de las medidas, investigar accidentes y enfermedades, decidir si hubo negligencia inexcusable, indicar medidas, promover capacitación, participar en la matriz y el programa, e informar a la empresa los riesgos graves e inminentes.', when: (p, c) => c.anyComite, auto: (f) => f.agreements() },
  { id: 'cphs_vigencia', group: G.cphs, art: 'Arts. 43 a 45', title: 'Vigencia de 2 años y reemplazos', detail: 'Los miembros duran 2 años y pueden ser reelegidos (en empresas medianas y grandes, hasta dos periodos consecutivos). Cesan al dejar la empresa o faltar a 2 sesiones seguidas sin causa; los suplentes reemplazan a los titulares.', when: (p, c) => c.anyComite, auto: (f) => f.validity() },
  { id: 'cphs_facilidades', group: G.cphs, art: 'Art. 37', title: 'Facilidades de la empresa al comité', detail: 'Informar al comité los accidentes y enfermedades, permitir que acompañe las visitas del organismo administrador y de la Inspección, consultarlo antes de cambios importantes y darle acceso a los lugares de trabajo.', when: (p, c) => c.anyComite },

  { id: 'delegado', group: G.deleg, art: 'Art. 66', title: 'Delegado de SST en obras de 10 a 25 personas', detail: 'Elegido por los trabajadores en votación (presencial o electrónica) con acta. Dura hasta 2 años. Participa en la matriz, el programa y la investigación de accidentes. La empresa promueve la elección y le da facilidades.', when: (p, c) => c.anyDelegado, auto: (f, c) => f.delegatesFor(c) },

  { id: 'encargado', group: G.estr, art: 'Arts. 64 y 65', title: 'Encargado de prevención capacitado por el organismo administrador', detail: 'En empresas de hasta 100 personas, el representante legal pide al organismo administrador capacitar a quien estará a cargo de la gestión preventiva. Hasta 25 personas se usa el sistema simplificado (matriz, programa, información y capacitación).', when: (p) => n(p.dotacion) !== null && n(p.dotacion) <= 100 },
  { id: 'departamento', group: G.estr, art: 'Art. 50', title: 'Departamento de Prevención de Riesgos', detail: 'Obligatorio con **más de 100 personas**, a cargo de un experto en prevención. Su jefe integra el Comité Paritario sin derecho a voto.', when: (p) => n(p.dotacion) > 100 },

  { id: 'faena_reglamento', group: G.contr, art: 'DS 76', title: 'Reglamento especial para empresas contratistas y subcontratistas', detail: 'La empresa principal coordina la prevención de todos los que trabajan en su obra: reglamento especial, registro de contratistas y vigilancia del cumplimiento.', when: (p) => p.mandante === 'si' },
  { id: 'faena_sgsst', group: G.contr, art: 'DS 76', title: 'Sistema de gestión de SST de la faena', detail: 'Cuando en la obra trabajan **más de 50 personas** sumando contratistas, la empresa principal implementa un sistema de gestión de SST de la faena.', when: (p) => p.mandante === 'si' && n(p.faena_total) > 50 },
  { id: 'faena_comite', group: G.contr, art: 'Ley 16.744 art. 66 bis · DS 76', title: 'Comité Paritario de Faena', detail: 'Cuando la obra supera **25 personas** sumando contratistas, la empresa principal hace constituir un Comité Paritario de Faena.', when: (p) => p.mandante === 'si' && n(p.faena_total) > 25, auto: (f) => f.kindExists('faena') },
  { id: 'faena_depto', group: G.contr, art: 'Ley 16.744 art. 66 bis · DS 76', title: 'Departamento de Prevención de Faena', detail: 'Cuando la obra supera **100 personas** sumando contratistas.', when: (p) => p.mandante === 'si' && n(p.faena_total) > 100 },

  { id: 'rihs', group: G.regl, art: 'Ley 16.744 art. 67', title: 'Reglamento interno de higiene y seguridad', detail: 'Obligatorio para todas las empresas, con las obligaciones y prohibiciones en materia de seguridad. Debe incluir el procedimiento de la Ley Karin.', when: () => true },
  { id: 'rihs_anual', group: G.regl, art: 'Arts. 56 a 61', title: 'Reglamento interno revisado cada año', detail: 'Actualizado, entregado gratis a cada trabajador y registrado en la Dirección del Trabajo. El proyecto se pone en conocimiento de trabajadores, Comité y sindicatos **al menos 30 días antes** de su vigencia; se revisa **una vez al año**.', when: () => true },
  { id: 'riohs', group: G.regl, art: 'Código del Trabajo art. 153', title: 'Reglamento interno de orden, higiene y seguridad', detail: 'Con 10 o más personas: se entrega a cada trabajador y se envía copia a la SEREMI de Salud y a la Inspección del Trabajo.', when: (p) => n(p.dotacion) >= 10 },
  { id: 'registro_actividad', group: G.vig, art: 'Art. 72', title: 'Registro documentado de la actividad preventiva', detail: 'Mantener registros que acrediten lo realizado: matriz, programa, capacitaciones, entregas de EPP, inspecciones, investigaciones y medidas.', when: () => true },
  { id: 'estadisticas', group: G.vig, art: 'Arts. 73 a 75', title: 'Registros de accidentes y tasas de accidentabilidad', detail: 'Con Departamento de Prevención: registro de incidentes peligrosos, accidentes del trabajo y de trayecto, enfermedades y personas en vigilancia, con **tasas mensuales de frecuencia y semestrales de gravedad por sexo**. Sin Departamento: **tasa anual de accidentabilidad** y registro de accidentes y enfermedades.', when: () => true, auto: (f) => f.workedHours(), link: 'indicadores' },
  { id: 'informe_mensual', group: G.vig, art: 'Art. 52', title: 'Informe mensual del Departamento de Prevención', detail: 'El Departamento entrega un **informe mensual escrito** de avance del programa y un informe anual a la empresa.', when: (p) => n(p.dotacion) > 100 },
  { id: 'ds67_bienal', group: G.vig, art: 'DS 67/1999', title: 'Evaluación bienal de la cotización adicional', detail: 'Cada **2 años** el organismo administrador evalúa la siniestralidad y fija la cotización adicional. Para optar a rebaja: **cotizaciones al día** y comités paritarios funcionando, acreditado al **31 de octubre**.', when: () => true, auto: (f) => f.workedHours() },

  { id: 'dm_aviso', group: G.mina, art: 'DS 132 art. 21', title: 'Aviso de inicio o reinicio de faena a SERNAGEOMIN', detail: 'Por escrito con **al menos 15 días** de anticipación: ubicación (UTM), titular, representante y Experto o Monitor a cargo.', when: mine },
  { id: 'dm_libro', group: G.mina, art: 'DS 132 art. 17', title: 'Libro de SERNAGEOMIN foliado en cada faena', detail: 'Disponible para las anotaciones de los inspectores; las medidas indicadas se cumplen en el plazo fijado. Dar acceso a los inspectores (art. 16).', when: mine },
  { id: 'dm_contratistas', group: G.mina, art: 'DS 132 art. 21', title: 'Registro semestral de contratistas', detail: 'La empresa mandante lleva un registro de sus contratistas con sus **indicadores de accidentabilidad**, actualizado cada semestre.', when: (p) => mine(p) && p.mandante === 'si' },
  { id: 'dm_metodo', group: G.mina, art: 'DS 132 arts. 22 y 23', title: 'Método de explotación y plan de cierre aprobados', detail: 'El método de explotación y toda modificación mayor se aprueban **antes de operar**, igual que botaderos, relaves y ripios. Plan de cierre vigente (Ley 20.551).', when: notSmall },
  { id: 'dm_reglamentos', group: G.mina, art: 'DS 132 arts. 25, 26 y 28', title: 'Reglamentos internos y procedimientos de tareas críticas', detail: 'Reglamentos internos de las operaciones críticas, sistema documentado de procedimientos y **capacitación en el método correcto** de cada tarea, con registro de asistencia y materias.', when: mine },
  { id: 'dm_programa', group: G.mina, art: 'DS 132 art. 37', title: 'Programa de prevención enviado en 20 días y evaluado cada año', detail: 'Los planes y programas de prevención se envían a SERNAGEOMIN dentro de los **primeros 20 días** de iniciada la faena y se **evalúan anualmente**.', when: mine },
  { id: 'dm_departamento', group: G.mina, art: 'DS 132 art. 35', title: 'Departamento de Prevención con Experto calificado por SERNAGEOMIN', detail: 'A cargo de un Experto con categoría otorgada por SERNAGEOMIN, a **tiempo completo** (con menos de 100 trabajadores el Servicio define la jornada).', when: notSmall },
  { id: 'dm_estadistica', group: G.mina, art: 'DS 132 arts. 36 y 71', title: 'Estadística mensual de accidentes antes del día 15', detail: 'Informar a SERNAGEOMIN la estadística de accidentes (propia y de contratistas), producción y compras **antes del día 15** del mes siguiente.', when: notSmall, auto: (f) => f.workedHours(), link: 'indicadores' },
  { id: 'dm_notificacion', group: G.mina, art: 'DS 132 arts. 76 y 77', title: 'Notificación inmediata e informe técnico en 15 días', detail: 'Investigar todo accidente con lesión. Muertes, lesiones graves y eventos de alto potencial se informan **de inmediato** a SERNAGEOMIN, con informe técnico firmado por el ingeniero y el Experto **dentro de 15 días**.', when: mine, link: 'accidentes' },
  { id: 'dm_alcohol', group: G.mina, art: 'DS 132 arts. 40 y 43', title: 'Control de alcohol y drogas', detail: 'Prohibido ingresar u operar bajo la influencia de alcohol o drogas; control a petición de la supervisión, con procedimiento conocido por todos.', when: mine },
  { id: 'dm_licencias', group: G.mina, art: 'DS 132 art. 42', title: 'Licencia interna de conducción y examen psicosensotécnico', detail: 'Licencia interna para conducir equipos y vehículos. Psicosensotécnico **cada 4 años** (anual para equipo pesado y transporte de personal). Luces y alarma de retroceso en los equipos (art. 44).', when: mine },
  { id: 'dm_epp', group: G.mina, art: 'DS 132 arts. 30 y 32', title: 'EPP certificado y supervisión de su uso', detail: 'EPP certificado y gratuito, con supervisión de su uso. Especificaciones técnicas en español.', when: mine, auto: (f) => f.eppDeliveries(365), link: 'epp' },
  { id: 'dm_altura', group: G.mina, art: 'DS 132 arts. 47 a 50', title: 'Trabajos en altura', detail: 'Barandas en plataformas y arnés de seguridad **anclado** al trabajar en altura.', when: mine },
  { id: 'dm_mantencion', group: G.mina, art: 'DS 132 art. 51', title: 'Programas de mantención de equipos', detail: 'Programa de mantención preventiva de equipos e instalaciones, con registro.', when: mine },
  { id: 'dm_bloqueo', group: G.mina, art: 'DS 132 arts. 52 a 54 y 409', title: 'Bloqueo y tarjeteo de energías', detail: 'Antes de intervenir equipos: **bloqueo y tarjeteo** de todas las energías. Ingreso a silos, buzones y chancadores con procedimiento, supervisión, control de gases y doble cola (art. 55).', when: mine },
  { id: 'dm_higiene', group: G.mina, art: 'DS 132 arts. 64 a 66', title: 'Servicios higiénicos, agua potable y comedores', detail: 'Servicios higiénicos según dotación, **agua potable muestreada**, vestidores y comedores calefaccionados.', when: mine },
  { id: 'dm_primeros_auxilios', group: G.mina, art: 'DS 132 arts. 72 a 74', title: 'Primeros auxilios y vehículo de emergencia', detail: 'Camillas, botiquín y personal con primeros auxilios **reentrenado cada año**. Vehículo de emergencia a no más de **5 km** (15 km con radio); ambulancia 24 h si el centro médico está a más de 50 km.', when: mine },
  { id: 'dm_emergencia', group: G.mina, art: 'DS 132 art. 75', title: 'Procedimientos de emergencia y rescate', detail: 'Procedimientos escritos de emergencia y rescate, conocidos y ensayados.', when: mine, link: 'emergencia' },
  { id: 'dm_polvo', group: G.mina, art: 'DS 132 arts. 140 y 539', title: 'Control de polvo y perforación húmeda', detail: 'Control de polvo en las labores y **perforación húmeda** o con captación de polvo.', when: mine },
  { id: 'dm_transporte', group: G.mina, art: 'DS 132 arts. 128 y 358', title: 'Reglamento interno de tránsito y transporte de personal', detail: 'Reglamento interno de transporte; los buses en mina operan con reglamento aprobado.', when: mine },
  { id: 'dm_explosivos', group: G.mina, art: 'DS 132 arts. 504 a 520', title: 'Explosivos: reglamento, almacenes y licencias', detail: 'Reglamento de explosivos aprobado, **almacenes autorizados**, manipuladores con licencia (Ley 17.798), capacitación **dentro de 60 días** y control de las tronaduras de terceros.', when: (p) => mine(p) && p.explosivos === 'si' },
  { id: 'dm_brigada', group: G.mina, art: 'DS 132 arts. 75, 92, 97 y 99 a 101', title: 'Brigada de rescate minero y refugios (subterránea)', detail: 'Brigada de Rescate Minero. Procedimiento de evacuación con simulacros, **refugios para 48 horas** con autorrescatadores, lámparas e iluminación de emergencia.', when: (p) => mine(p) && p.mina_subterranea === 'si' },
  { id: 'dm_accesos', group: G.mina, art: 'DS 132 arts. 78 a 80', title: 'Dos accesos a superficie y labores abandonadas (subterránea)', detail: 'Reglamentos específicos de la mina subterránea, **dos accesos** a superficie separados al menos 20 m e inspección de labores abandonadas.', when: (p) => mine(p) && p.mina_subterranea === 'si' },
  { id: 'dm_ventilacion', group: G.mina, art: 'DS 132 arts. 132 a 145', title: 'Ventilación y control de gases (subterránea)', detail: 'Al menos **3 m³/min por persona** y 2,83 m³/min por HP de equipos diésel. Aforos trimestrales y control general semestral. Gases: CO hasta 40 ppm, NOx hasta 20 ppm y oxígeno **no menor a 19,5 %**.', when: (p) => mine(p) && p.mina_subterranea === 'si' },
  { id: 'dm_taludes', group: G.mina, art: 'DS 132 arts. 237 a 243 y 339', title: 'Bancos, taludes y botaderos (rajo abierto)', detail: 'Diseño de bancos y taludes con monitoreo (especialmente cerca de agua), distancia de **100 m** a caminos y zonas urbanas y botaderos con proyecto aprobado.', when: (p) => mine(p) && p.mina_rajo === 'si' },
  { id: 'dm_planta', group: G.mina, art: 'DS 132 art. 315', title: 'Plantas y ampliaciones aprobadas', detail: 'Las plantas de procesamiento y sus ampliaciones cuentan con proyecto aprobado por SERNAGEOMIN antes de operar.', when: (p) => mine(p) && p.mina_planta === 'si' },
  { id: 'dm_pm_deberes', group: G.mina, art: 'DS 132 Título XV', title: 'Pequeña minería: declaración o proyecto y registro diario', detail: 'Hasta 5.000 t/mes: **Declaración Minera** (hasta 1.000 t/mes) o **Proyecto Minero** aprobado; registro diario de entrada y salida del personal; planos con no más de **6 meses** de desfase.', when: (p) => mine(p) && p.pequena_mineria === 'si' },
  { id: 'dm_pm_experto', group: G.mina, art: 'DS 132 Título XV', title: 'Pequeña minería: Experto, estadística y vehículo de emergencia', detail: 'Asesoría de un Experto categoría C con visita **cada 6 meses**, estadística **trimestral** a SERNAGEOMIN y vehículo de emergencia disponible.', when: (p) => mine(p) && p.pequena_mineria === 'si' },
];

export const OBLIGATION_IDS = OBLIGATIONS.map((o) => o.id);
export const STATUS_LABELS = { cumple: 'Cumple', en_proceso: 'En proceso', no_cumple: 'No cumple', no_aplica: 'No aplica' };

// Hechos con los datos de Prevenzo para la evidencia automática.
export function ds44Facts(db, orgId, today) {
  const committees = db.prepare('SELECT * FROM committees WHERE org_id = ? AND active = 1').all(orgId);
  const members = (cid) => db.prepare('SELECT * FROM committee_members WHERE committee_id = ? AND active = 1').all(cid);
  const live = (c) => !c.end_date || c.end_date >= today;
  const cphs = committees.filter((c) => c.kind !== 'delegado' && live(c));
  const res = (done, evidence) => ({ done: Boolean(done), evidence });
  let emergencyCache;
  const docs = db.prepare('SELECT template, status, version FROM sgi_documents WHERE org_id = ? AND template IS NOT NULL').all(orgId);
  return {
    doc: (tpl) => {
      const d = docs.find((x) => x.template === tpl);
      return res(d && d.version > 0 && d.status !== 'obsoleto', !d ? 'Documento sin crear' : d.version > 0 ? `Versión ${d.version} aprobada` : 'En borrador');
    },
    iper: () => {
      const r = db.prepare('SELECT COUNT(*) AS n, MAX(updated_at) AS last FROM iper_rows WHERE org_id = ?').get(orgId);
      const recent = r.last && r.last.slice(0, 10) >= addDaysISO(today, -365);
      return res(r.n > 0 && recent, r.n ? `${r.n} peligro(s) evaluados · última revisión ${r.last.slice(0, 10)}${recent ? '' : ' (más de un año)'}` : 'Sin matriz en Prevenzo');
    },
    iperControls: () => {
      const r = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN controls_json <> '[]' THEN 1 ELSE 0 END) AS c FROM iper_rows WHERE org_id = ?").get(orgId);
      return res(r.n > 0 && r.c === r.n, r.n ? `${r.c ?? 0} de ${r.n} peligros con controles` : 'Sin matriz');
    },
    trainingHours: () => {
      const r = db.prepare("SELECT COALESCE(SUM(c.duration_min),0) AS m, COUNT(DISTINCT c.id) AS n FROM charlas c WHERE c.org_id = ? AND c.performed_at >= ?").get(orgId, addDaysISO(today, -730));
      const h = Math.round(r.m / 6) / 10;
      return res(h >= 8, `${r.n} charla(s) y ${h} hora(s) de capacitación en 2 años`);
    },
    recentSgi: (reg, field, days) => {
      const last = db.prepare('SELECT data_json FROM sgi_records WHERE org_id = ? AND register = ?').all(orgId, reg).map((x) => JSON.parse(x.data_json)[field]).filter(Boolean).sort().at(-1);
      return res(last && last >= addDaysISO(today, -days), last ? `Último: ${last}` : 'Sin registros');
    },
    accidents: () => {
      const r = db.prepare('SELECT COUNT(*) AS n FROM accidents WHERE org_id = ?').get(orgId);
      return res(true, `${r.n} accidente(s) registrados con su investigación`);
    },
    committeesFor: (c) => {
      const need = c.sites.filter((s) => s.need === 'comite');
      const covered = need.filter((s) => cphs.some((k) => k.site_id === s.id || !k.site_id));
      const full = cphs.filter((k) => members(k.id).filter((m) => m.role === 'titular').length >= 6);
      return res(need.length && covered.length === need.length && full.length >= 1, `${covered.length} de ${need.length} obra(s) con comité vigente · ${full.length} comité(s) con los 6 titulares`);
    },
    delegatesFor: (c) => {
      const need = c.sites.filter((s) => s.need === 'delegado');
      const dl = committees.filter((k) => k.kind === 'delegado' && live(k));
      const covered = need.filter((s) => dl.some((k) => k.site_id === s.id) || cphs.some((k) => k.site_id === s.id));
      return res(covered.length === need.length, `${covered.length} de ${need.length} obra(s) con delegado o comité`);
    },
    elections: () => {
      const r = db.prepare("SELECT COUNT(*) AS n, MAX(closed_at) AS last FROM elections WHERE org_id = ? AND status = 'cerrada'").get(orgId);
      return res(r.n > 0, r.n ? `${r.n} elección(es) realizadas · última ${r.last.slice(0, 10)}` : 'Sin elecciones registradas');
    },
    employerSide: () => {
      const ok = cphs.length && cphs.every((k) => members(k.id).filter((m) => m.side === 'empresa' && m.role === 'titular').length >= 3);
      return res(ok, cphs.length ? (ok ? 'Representantes de la empresa designados' : 'Faltan representantes de la empresa') : 'Sin comité');
    },
    dtRegistered: () => {
      const pending = cphs.filter((k) => !k.dt_registered_at);
      return res(cphs.length && !pending.length, cphs.length ? (pending.length ? `${pending.length} comité(s) sin registro en la DT` : 'Actas registradas en la DT') : 'Sin comité');
    },
    aforado: () => {
      const ok = cphs.length && cphs.every((k) => k.aforado_id);
      return res(ok, ok ? 'Aforado designado' : 'Falta designar al aforado');
    },
    sessions: () => {
      if (!cphs.length) return res(false, 'Sin comité');
      const since = addDaysISO(today, -35);
      const late = cphs.filter((k) => !db.prepare('SELECT 1 FROM committee_sessions WHERE committee_id = ? AND held_on >= ?').get(k.id, since));
      return res(!late.length, late.length ? `${late.length} comité(s) sin sesión en el último mes` : 'Sesiones al día');
    },
    courses: () => {
      const all = cphs.flatMap((k) => members(k.id));
      const missing = all.filter((m) => !m.course_orientation).length;
      const ok20 = cphs.every((k) => ['empresa', 'trabajadores'].every((side) => members(k.id).some((m) => m.side === side && m.course_20h)));
      return res(cphs.length && !missing && ok20, cphs.length ? `${all.length - missing} de ${all.length} con curso de orientación · curso de 20 h ${ok20 ? 'OK por ambas partes' : 'pendiente'}` : 'Sin comité');
    },
    agreements: () => {
      const all = cphs.flatMap((k) => db.prepare('SELECT agreements_json FROM committee_sessions WHERE committee_id = ?').all(k.id).flatMap((s) => JSON.parse(s.agreements_json)));
      const late = all.filter((a) => a.estado !== 'Cumplido' && a.plazo && a.plazo < today).length;
      return res(cphs.length && !late, `${all.length} acuerdo(s) · ${late} vencido(s)`);
    },
    validity: () => {
      const soon = cphs.filter((k) => k.end_date && k.end_date <= addDaysISO(today, 60));
      return res(cphs.length && !soon.length, soon.length ? `${soon.length} comité(s) vencen en menos de 60 días: convoca la elección` : cphs.length ? 'Vigentes' : 'Sin comité');
    },
    // Plan de emergencia (server/lib/emergency.js, opcional). null = sin dato automático.
    emergency: () => {
      if (emergencyCache !== undefined) return emergencyCache;
      const fn = optional.emergency?.emergencyStatus;
      emergencyCache = null;
      if (typeof fn !== 'function') return null;
      // Se evalúa cada obra activa: cumple solo si todas cumplen (se informa cuáles faltan).
      try {
        const sites = db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND active = 1').all(orgId);
        const all = sites.map((x) => ({ site: x, s: fn(db, orgId, x.id, today) })).filter((x) => x.s && typeof x.s.then !== 'function');
        if (!all.length) { emergencyCache = null; return null; }
        const lack = (k) => all.filter((x) => !x.s[k]).map((x) => x.site.name);
        const lastDrills = all.map((x) => x.s.last_drill).filter(Boolean).sort();
        emergencyCache = {
          plan_approved: !lack('plan_approved').length, reviewed_within_year: !lack('reviewed_within_year').length, drill_within_year: !lack('drill_within_year').length,
          extinguishers_ok: !lack('extinguishers_ok').length, last_drill: lack('last_drill').length ? null : lastDrills[0] ?? null,
          next_review: all.map((x) => x.s.next_review).filter(Boolean).sort()[0] ?? null,
          missing: { plan: lack('plan_approved'), drill: lack('drill_within_year'), ext: lack('extinguishers_ok') },
        };
      } catch { emergencyCache = null; }
      return emergencyCache;
    },
    emergencyPlan() {
      const s = this.emergency();
      if (!s) return null;
      return res(s.plan_approved && s.reviewed_within_year, !s.plan_approved ? `Plan de emergencia sin aprobar en: ${s.missing.plan.join(', ')}` : s.reviewed_within_year ? `Plan aprobado y revisado${s.next_review ? ` · próxima revisión ${s.next_review}` : ''}` : 'Plan aprobado, sin revisión en el último año');
    },
    emergencyDrill() {
      const s = this.emergency();
      if (!s) return null;
      return res(s.drill_within_year, s.drill_within_year ? `Simulacro del último año en todas las obras${s.last_drill ? ` · el más antiguo: ${s.last_drill}` : ''}` : `Sin simulacro en el último año en: ${s.missing.drill.join(', ')}`);
    },
    extinguishers() {
      const s = this.emergency();
      if (!s || s.extinguishers_ok === undefined || s.extinguishers_ok === null) return null;
      return res(s.extinguishers_ok, s.extinguishers_ok ? 'Extintores con mantención vigente en todas las obras' : `Extintores vencidos o sin registrar en: ${s.missing.ext.join(', ')}`);
    },
    // Mapa de riesgos (server/lib/riskplan.js, opcional).
    riskMap: () => {
      const fn = optional.riskplan?.riskMapStatus;
      if (typeof fn !== 'function') return null;
      let list;
      try { list = db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND active = 1').all(orgId).map((x) => ({ name: x.name, s: fn(db, orgId, x.id) })); } catch { return null; }
      if (!list.length || list.some((x) => !x.s || typeof x.s.then === 'function')) return null;
      const issues = list.map((x) => {
        const m = !x.s.exists ? ['sin mapa'] : [x.s.outdated && 'desactualizado', !x.s.has_exit && 'sin salida', !x.s.has_meeting_point && 'sin punto de encuentro'].filter(Boolean);
        return m.length ? `${x.name}: ${m.join(', ')}` : null;
      }).filter(Boolean);
      return res(!issues.length, issues.length ? issues.join(' · ') : 'Mapas de riesgos vigentes en todas las obras');
    },
    talkTopic: (words, days) => {
      const like = words.map(() => 'lower(topic) LIKE ?').join(' OR ');
      const r = db.prepare(`SELECT COUNT(*) AS n, MAX(performed_at) AS last FROM charlas WHERE org_id = ? AND performed_at >= ? AND (${like})`).get(orgId, addDaysISO(today, -days), ...words.map((w) => `%${w}%`));
      return res(r.n > 0, r.n ? `${r.n} charla(s) sobre el tema en el último año · última ${String(r.last).slice(0, 10)}` : 'Sin charlas sobre el tema en el último año');
    },
    eppDeliveries: (days) => {
      const r = db.prepare('SELECT COUNT(*) AS n, COUNT(DISTINCT worker_id) AS w FROM epp_deliveries WHERE org_id = ? AND delivered_on >= ?').get(orgId, addDaysISO(today, -days));
      return res(r.n > 0, r.n ? `${r.n} entrega(s) firmadas a ${r.w} persona(s) en el último año` : 'Sin entregas de EPP registradas en el último año');
    },
    workedHours: () => {
      const since = addDaysISO(today, -62).slice(0, 7);
      const r = db.prepare('SELECT COUNT(*) AS n, MAX(month) AS last FROM worked_hours WHERE org_id = ? AND month >= ?').get(orgId, since);
      return res(r.n > 0, r.n ? `Horas trabajadas cargadas hasta ${r.last}: las tasas se calculan solas` : 'Faltan las horas trabajadas de los últimos meses para calcular las tasas');
    },
    seriousAccidents: () => {
      const rows = db.prepare("SELECT status FROM accidents WHERE org_id = ? AND classification IN ('grave','fatal') AND occurred_at >= ?").all(orgId, addDaysISO(today, -365));
      if (!rows.length) return null;
      const open = rows.filter((r) => r.status === 'abierto').length;
      return res(!open, `${rows.length} accidente(s) grave(s) o fatal(es) en 12 meses · ${open ? `${open} sin investigar` : 'investigados'}`);
    },
    kindExists: (kind) => {
      const ok = committees.some((k) => k.kind === kind && live(k));
      return res(ok, ok ? 'Comité de faena vigente' : 'Sin comité de faena');
    },
  };
}

// Dotación por obra: trabajadores activos en Prevenzo, salvo que la empresa indique otro número.
export function siteCounts(db, orgId, overrides = {}) {
  return db.prepare('SELECT s.id, s.name, (SELECT COUNT(*) FROM workers w WHERE w.site_id = s.id AND w.active = 1) AS workers FROM sites s WHERE s.org_id = ? AND s.active = 1 ORDER BY s.name').all(orgId)
    .map((s) => {
      const count = overrides[s.id] !== undefined && overrides[s.id] !== '' ? Number(overrides[s.id]) : s.workers;
      return { id: s.id, name: s.name, workers: s.workers, count, override: overrides[s.id] !== undefined && overrides[s.id] !== '', ...siteRequirement(count) };
    });
}

export function evaluateDs44(db, orgId, profile, overrides, manual, today) {
  const sites = siteCounts(db, orgId, overrides);
  profile = mergeSharedProfile(db, orgId, profile ?? {});
  const total = n(profile.dotacion) ?? sites.reduce((s, x) => s + x.count, 0);
  const c = { sites, total, anyComite: sites.some((s) => s.need === 'comite') || (total > 25 && !sites.length), anyDelegado: sites.some((s) => s.need === 'delegado') };
  const p = { ...profile, dotacion: profile.dotacion ?? total };
  const facts = ds44Facts(db, orgId, today);
  const items = OBLIGATIONS.map((o) => {
    const applies = Boolean(o.when(p, c));
    const auto = applies && o.auto ? o.auto(facts, c) : null;
    const m = manual[o.id];
    const status = !applies ? 'no_aplica' : m?.status ?? (auto ? (auto.done ? 'cumple' : 'no_cumple') : 'no_cumple');
    return { id: o.id, group: o.group, art: o.art, title: o.title, detail: o.detail, link: o.link ?? null, applies, auto, status, manual: Boolean(m), note: m?.note ?? '', updated_at: m?.updated_at ?? null };
  });
  const applicable = items.filter((i) => i.applies);
  const score = applicable.reduce((s, i) => s + (i.status === 'cumple' ? 1 : i.status === 'en_proceso' ? 0.5 : 0), 0);
  return { sites, total, context: { anyComite: c.anyComite, anyDelegado: c.anyDelegado }, profile_effective: profile, items, pct: applicable.length ? Math.round((100 * score) / applicable.length) : 0, applicable: applicable.length, cumple: applicable.filter((i) => i.status === 'cumple').length };
}

// Hitos de un comité: cuándo convocar, cuándo votar y cuándo registrar en la DT.
export function committeeMilestones(committee, today, lastElection = null) {
  const out = [];
  if (committee.end_date) {
    const convocar = addDaysISO(committee.end_date, -20);
    const designar = addDaysISO(committee.end_date, -15);
    const votar = addDaysISO(committee.end_date, -5);
    out.push({ key: 'convocar', label: 'Convocar la elección (al menos 15 días antes de votar)', date: convocar, late: today > convocar && !lastElection?.after_end });
    out.push({ key: 'designar', label: 'Designar a los representantes de la empresa', date: designar });
    out.push({ key: 'votar', label: 'Realizar la elección (al menos 5 días antes del término)', date: votar });
    out.push({ key: 'termino', label: 'Término del periodo de 2 años', date: committee.end_date });
  }
  if (lastElection?.closed_at && !committee.dt_registered_at) {
    const elected = lastElection.closed_at.slice(0, 10);
    let limit = elected; let k = 0;
    while (k < 15) { limit = addDaysISO(limit, 1); const w = new Date(`${limit}T12:00:00Z`).getUTCDay(); if (w !== 0 && w !== 6) k++; }
    out.push({ key: 'dt', label: 'Registrar el acta de constitución en la Dirección del Trabajo (15 días hábiles)', date: limit, late: today > limit, used: businessDaysBetween(elected, today) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
