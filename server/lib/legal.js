// Matriz de Requisitos Legales y otros requisitos (SST y medio ambiente), a nivel de artículo.
// Cada fila: cuerpo legal, artículo, requisito en lenguaje simple, ámbito (SST / MA), evidencia esperada,
// a quién aplica (when) y dónde se gestiona en Prevenzo. Algunas filas se verifican solas (auto).
// Referencial: verificar la vigencia de cada norma en www.bcn.cl/leychile.
// `nota` es interna: "(verificar texto)" marca requisitos tomados de fuentes secundarias.
import { evaluateDs44, mergeSharedProfile, readLegalProfile, SHARED_KEYS, ds44Facts, ds44Ready } from './ds44.js';
import { getSetting, programStatus } from './program-status.js';
import { zip } from './zip.js';
import { esc, fmtDate, reportPage } from './report-html.js';

export const LEGAL_GROUPS = ['Organización preventiva', 'Gestión de riesgos', 'Información y capacitación', 'Condiciones de trabajo', 'Agentes y vigilancia de salud', 'Emergencias', 'Accidentes y enfermedades', 'Seguro y cotización', 'Contratistas', 'Acoso y violencia', 'Medio ambiente', 'Minería'];

export const NORMAS = {
  L16744: 'Ley 16.744',
  DS101: 'DS 101/1968 MINTRAB',
  DS67: 'DS 67/1999 MINTRAB',
  SUSESO: 'Compendio SUSESO (Ley 16.744)',
  DS44: 'DS 44/2024 MINTRAB',
  DS594: 'DS 594/1999 MINSAL',
  DS76: 'DS 76/2006 MINTRAB',
  CT: 'Código del Trabajo',
  KARIN: 'Ley 21.643 (Ley Karin)',
  L20001: 'Ley 20.001 / DS 63',
  DS43: 'DS 43 MINSAL',
  DS148: 'DS 148 MINSAL',
  MINSAL: 'Protocolos MINSAL',
  DS132: 'DS 132/2002 MINMINERÍA',
};
export const NORMA_ORDER = Object.values(NORMAS);

// Dónde se gestiona cada cosa en Prevenzo.
export const LINK_LABELS = {
  '#/iper': 'Matriz IPER', '#/emergencia': 'Plan de emergencia', '#/plano': 'Mapa de riesgos', '#/ds44': 'DS 44 y Comité Paritario', '#/epp': 'EPP e inventario',
  '#/accidentes': 'Accidentes', '#/charlas': 'Charlas y capacitación', '#/protocolos': 'Protocolos MINSAL', '#/karin': 'Ley Karin', '#/inspecciones': 'Inspecciones',
  '#/indicadores': 'Indicadores', '#/sgi': 'Sistema de gestión', '#/personas': 'Personas', '#/permisos': 'Permisos de trabajo',
};

// ── Aplicabilidad según el perfil normalizado (ver normalizeProfile) ──
const ALL = () => true;
const W = {
  w10: (p) => p.workers >= 10,
  le25: (p) => p.workers <= 25,
  d10_25: (p) => p.workers >= 10 && p.workers <= 25,
  le100: (p) => p.workers <= 100,
  gt100: (p) => p.workers > 100,
  comite: (p) => p.comite,
  delegado: (p) => p.delegado,
};
const mand = (p) => p.mandante;
const f25 = (p) => p.mandante && p.faena_total > 25;
const f50 = (p) => p.mandante && p.faena_total > 50;
const f100 = (p) => p.mandante && p.faena_total > 100;
const sust = (p) => p.sustancias;
const mine = (p) => p.mineria;
const mineBig = (p) => p.mineria && !p.pequena_mineria;

const rows = [];
// r(clave, norma, artículo, título corto, requisito, opciones)
function r(key, norma, articulo, titulo, requisito, o = {}) {
  rows.push({
    key, norma, articulo, titulo, requisito,
    ambito: o.amb ?? 'SST', grupo: o.g ?? 'Organización preventiva', evidencia: o.ev ?? 'Registro documentado',
    when: o.when ?? ALL, link: o.link ?? null, auto: o.auto ?? null, nota: o.s ? '(verificar texto)' : null,
  });
}

// ───────── Ley 16.744 ─────────
const L = NORMAS.L16744;
r('l16744_art4_afiliacion', L, 'Art. 4', 'Afiliación al seguro', 'Mantener a todos los trabajadores afiliados al seguro contra accidentes del trabajo y enfermedades profesionales, en el ISL o en una mutualidad.', { g: 'Seguro y cotización', ev: 'Certificado de afiliación al organismo administrador' });
r('l16744_art15_cotizacion', L, 'Art. 15', 'Cotización básica y adicional', 'Pagar la cotización básica (0,90 % de las remuneraciones) y la cotización adicional diferenciada según actividad y riesgo, ambas de cargo del empleador.', { g: 'Seguro y cotización', ev: 'Planillas de cotizaciones pagadas' });
r('l16744_art16_rebaja', L, 'Art. 16', 'Rebajas y recargos de la tasa', 'La cotización adicional se rebaja o recarga según las medidas de prevención y la siniestralidad efectiva de la empresa; gestionar la prevención para optar a rebaja.', { g: 'Seguro y cotización', ev: 'Resolución de tasa del organismo administrador' });
r('l16744_art66_comite', L, 'Art. 66', 'Comité Paritario', 'En toda empresa, faena, sucursal o agencia con más de 25 trabajadores funcionará un Comité Paritario de Higiene y Seguridad.', { g: 'Organización preventiva', ev: 'Acta de constitución y actas de sesiones', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_constituir') });
r('l16744_art66_depto', L, 'Art. 66', 'Departamento de Prevención', 'Las empresas mineras, industriales o comerciales con más de 100 trabajadores mantienen un Departamento de Prevención de Riesgos a cargo de un experto.', { g: 'Organización preventiva', ev: 'Contrato y registro del experto en prevención', when: W.gt100 });
r('l16744_art66_medidas', L, 'Art. 66', 'Medidas del Comité y del Departamento', 'Implementar las medidas de prevención que indiquen el Departamento de Prevención y el Comité Paritario; la empresa puede apelar ante el organismo administrador dentro de 30 días.', { g: 'Organización preventiva', ev: 'Actas con acuerdos y su seguimiento', when: (p) => p.comite || p.workers > 100, link: '#/ds44', auto: (f) => f.ds44('cphs_funciones') });
r('l16744_art66bis', L, 'Art. 66 bis', 'Obligaciones de la empresa principal', 'La empresa principal vigila el cumplimiento de la normativa de seguridad por parte de contratistas y subcontratistas. Con más de 50 trabajadores en la faena (sumando todos): sistema de gestión de SST y reglamento especial; además comité paritario y departamento de faena según dotación.', { g: 'Contratistas', ev: 'Registro de contratistas y reglamento especial', when: mand });
r('l16744_art67_reglamento', L, 'Art. 67', 'Reglamento interno de higiene y seguridad', 'Mantener al día un reglamento interno de higiene y seguridad, cuyo cumplimiento es obligatorio para los trabajadores, con las sanciones (multas) por infringirlo.', { g: 'Organización preventiva', ev: 'Reglamento vigente y comprobantes de entrega' });
r('l16744_art68', L, 'Art. 68', 'Medidas prescritas y EPP gratuito', 'Implementar todas las medidas de higiene y seguridad que prescriban la autoridad sanitaria o el organismo administrador, y proporcionar a los trabajadores los equipos e implementos de protección necesarios, sin cobrarles su valor.', { g: 'Condiciones de trabajo', ev: 'Registro de entrega de EPP firmado y seguimiento de prescripciones', link: '#/epp', auto: (f) => f.eppDeliveries(365) });
r('l16744_art69', L, 'Art. 69', 'Responsabilidad por culpa o dolo', 'Si el accidente o enfermedad se debe a culpa o dolo del empleador, el organismo administrador puede repetir lo pagado y la víctima puede demandar las demás indemnizaciones, incluido el daño moral. Mantener documentada la gestión preventiva.', { g: 'Accidentes y enfermedades', ev: 'Gestión preventiva documentada' });
r('l16744_art70', L, 'Art. 70', 'Negligencia inexcusable', 'Si el accidente ocurre por negligencia inexcusable de un trabajador se le aplica multa; corresponde al Comité Paritario decidir si medió negligencia inexcusable.', { g: 'Accidentes y enfermedades', ev: 'Actas del Comité con la calificación', when: W.comite, link: '#/ds44' });
r('l16744_art71', L, 'Art. 71', 'Reubicación y controles médicos', 'Reubicar al trabajador con enfermedad profesional en un puesto sin el agente causante; los controles médicos se consideran tiempo trabajado. Con riesgo de neumoconiosis, control radiográfico semestral.', { g: 'Agentes y vigilancia de salud', ev: 'Registro de reubicaciones y controles', link: '#/protocolos' });
r('l16744_art76_denuncia', L, 'Art. 76', 'Denuncia de accidentes y enfermedades', 'Denunciar de inmediato al organismo administrador todo accidente del trabajo o enfermedad profesional (DIAT o DIEP).', { g: 'Accidentes y enfermedades', ev: 'DIAT y DIEP emitidas', link: '#/accidentes', auto: (f) => f.diat() });
r('l16744_art76_grave', L, 'Art. 76', 'Accidente grave o fatal', 'Ante un accidente grave o fatal: suspender de inmediato la faena afectada, evacuar si es necesario e informar de inmediato a la Inspección del Trabajo y a la SEREMI de Salud. Se reanuda solo tras la fiscalización. Multa de 50 a 150 UTM.', { g: 'Accidentes y enfermedades', ev: 'Procedimiento de notificación inmediata', link: '#/accidentes', auto: (f) => f.ds44('grave_fatal') });

// ───────── Compendio SUSESO, DS 101 y DS 67 ─────────
r('suseso_grave', NORMAS.SUSESO, 'Libro IV, Título I, letra D', 'Calificación de accidente grave', 'Es grave el accidente con amputación, que obliga a reanimación o rescate, caída de más de 1,8 m, en condiciones hiperbáricas, o que afecta a un número de trabajadores que altera la faena. Se notifica al 600 42 000 22 y la DIAT indica si fue grave o fatal.', { g: 'Accidentes y enfermedades', ev: 'Procedimiento con criterios y teléfonos', link: '#/accidentes' });
r('suseso_reanudacion', NORMAS.SUSESO, 'Libro IV, Título I, letra D', 'Reanudación de faenas', 'La faena suspendida por accidente grave o fatal se reanuda solo con autorización escrita de la autoridad fiscalizadora.', { g: 'Accidentes y enfermedades', ev: 'Autorización de reanudación', link: '#/accidentes' });
r('ds101_art71_diat', NORMAS.DS101, 'Art. 71', 'Plazo de la DIAT', 'El empleador denuncia el accidente o enfermedad al organismo administrador dentro de 24 horas desde que lo conoce, mediante el formulario DIAT o DIEP.', { g: 'Accidentes y enfermedades', ev: 'DIAT con fecha y hora de emisión', link: '#/accidentes', auto: (f) => f.diat() });
r('ds67_evaluacion', NORMAS.DS67, 'Evaluación bienal', 'Evaluación de la cotización adicional', 'Cada 2 años el organismo administrador evalúa la siniestralidad de la empresa y fija su cotización adicional (rebaja o recargo).', { g: 'Seguro y cotización', ev: 'Resolución de evaluación vigente', link: '#/indicadores', s: true });
r('ds67_rebaja', NORMAS.DS67, 'Requisitos de rebaja', 'Requisitos para la rebaja', 'Para optar a rebaja: cotizaciones al día y comités paritarios funcionando, acreditado al 31 de octubre del año de evaluación.', { g: 'Seguro y cotización', ev: 'Certificado de cotizaciones y de funcionamiento del Comité', s: true });

// ───────── DS 44 / 2024 ─────────
const D = NORMAS.DS44;
const G = 'Gestión de riesgos';
r('ds44_art4_deber', D, 'Art. 4', 'Deber general de protección', 'Proteger eficazmente la vida y salud de los trabajadores: entornos de trabajo seguros (incluido riesgo grave e inminente y emergencias), gestión de riesgos con enfoque de género, información, capacitación, consulta y registros que acrediten el cumplimiento.', { ev: 'Sistema de gestión preventiva documentado' });
r('ds44_art4_fiscalizacion', D, 'Art. 4 N° 3', 'Acceso a fiscalizadores', 'Permitir el ingreso de los fiscalizadores y del organismo administrador a los lugares de trabajo.', { ev: 'Registro de visitas y actas de fiscalización' });
r('ds44_art4_promocion', D, 'Art. 4 N° 4', 'Promoción y sensibilización', 'Realizar actividades de promoción y sensibilización en seguridad y salud, incluida la prevención de accidentes de trayecto.', { g: 'Información y capacitación', ev: 'Registro de campañas y charlas', link: '#/charlas' });
r('ds44_art4_vigilancia', D, 'Art. 4 N° 9', 'Vigilancia ambiental y de salud', 'Ejecutar la vigilancia ambiental de los agentes y la vigilancia de la salud de los trabajadores expuestos.', { g: 'Agentes y vigilancia de salud', ev: 'Informes del organismo administrador', link: '#/protocolos' });
r('ds44_art7_miper', D, 'Art. 7', 'Matriz de peligros y riesgos (MIPER)', 'Elaborar la matriz de identificación de peligros y evaluación de riesgos por proceso, tarea y puesto, con enfoque de género, con la metodología de la guía del ISP. Considera riesgos ergonómicos, psicosociales, violencia y acoso, accidentes previos y vigilancia. Riesgos altos exigen medidas de control y de emergencia.', { g: G, ev: 'Matriz IPER fechada', link: '#/iper', auto: (f) => f.ds44('matriz') });
r('ds44_art7_difusion', D, 'Art. 7', 'Difusión de la matriz', 'Mantener la matriz disponible en el lugar de trabajo e informarla a los trabajadores, al Comité Paritario o Delegado y a los sindicatos.', { g: G, ev: 'Constancia de difusión de la matriz', link: '#/iper' });
r('ds44_art7_revision', D, 'Art. 7', 'Revisión de la matriz', 'Revisar la matriz al menos una vez al año y cada vez que cambien los procesos, ocurra un accidente o enfermedad profesional o se presente un riesgo grave e inminente.', { g: G, ev: 'Matriz con fecha de revisión del último año', link: '#/iper', auto: (f) => f.ds44('matriz') });
r('ds44_art8_programa', D, 'Art. 8', 'Programa de trabajo preventivo', 'Elaborar un programa escrito basado en la matriz, con medidas, plazos y responsables. Incluye prevención del consumo de alcohol y drogas, vida saludable y conducción segura cuando corresponda.', { g: G, ev: 'Programa preventivo vigente', link: '#/sgi', auto: (f) => f.ds44('programa') });
r('ds44_art8_aprobacion', D, 'Art. 8', 'Aprobación y plazo del programa', 'El programa se aprueba por el representante legal, se difunde y se entrega copia al Comité Paritario, dentro de 30 días corridos desde la matriz o su actualización.', { g: G, ev: 'Programa firmado y constancia de entrega al Comité', link: '#/sgi', auto: (f) => f.ds44('programa') });
r('ds44_art9_jerarquia', D, 'Art. 9', 'Jerarquía de controles', 'Aplicar las medidas en este orden: eliminar el riesgo, controlarlo con ingeniería, medidas administrativas o procedimientos de trabajo seguro y, al final, elementos de protección personal.', { g: G, ev: 'Controles registrados en la matriz', link: '#/iper', auto: (f) => f.ds44('jerarquia') });
r('ds44_art10_maquinas', D, 'Art. 10', 'Uso seguro de máquinas y equipos', 'Informar a los trabajadores el uso seguro de las máquinas, equipos y herramientas que operan.', { g: G, ev: 'Registro de instrucción por equipo', when: (p) => p.maquinas, link: '#/charlas' });
r('ds44_art10_pts', D, 'Art. 10', 'Máquinas con riesgo de atrapamiento o amputación', 'Si hay riesgo de atrapamiento, corte o amputación: procedimiento de trabajo seguro, programa de mantención preventiva, resguardos y capacitación de quienes las operan.', { g: G, ev: 'Procedimientos, programa de mantención y registros de capacitación', when: (p) => p.maquinas, link: '#/iper' });
r('ds44_art11_sensibles', D, 'Art. 11', 'Personas especialmente sensibles', 'Considerar en la matriz y en el programa a personas con discapacidad, embarazadas o en lactancia, adolescentes y adultos mayores, y no asignarlas a puestos con riesgo grave para su condición.', { g: G, ev: 'Matriz con evaluación de personas sensibles', link: '#/iper' });
r('ds44_art12_colectiva', D, 'Art. 12', 'Protección colectiva primero', 'Preferir las medidas de protección colectiva por sobre la protección individual.', { g: G, ev: 'Controles colectivos en la matriz', link: '#/iper' });
r('ds44_art13_epp', D, 'Art. 13', 'EPP gratuito y certificado', 'Entregar EPP gratuito y certificado, con un procedimiento de uso, mantención y reemplazo.', { g: 'Condiciones de trabajo', ev: 'Procedimiento de EPP y registro de entregas', link: '#/epp', auto: (f) => f.eppDeliveries(365) });
r('ds44_art13_capacitacion', D, 'Art. 13', 'Capacitación en uso de EPP', 'Programa de capacitación en EPP de al menos 1 hora, al ingreso, con refuerzo anual y cada vez que cambie el elemento; registro de actividades, asistentes, instructores, evaluación y refuerzos.', { g: 'Información y capacitación', ev: 'Registro de capacitación en EPP del último año', link: '#/charlas', auto: (f) => f.ds44('epp') });
r('ds44_art14_evaluacion', D, 'Art. 14', 'Evaluación anual del programa', 'Evaluar al menos una vez al año el cumplimiento y la eficacia del programa preventivo y actualizarlo.', { g: G, ev: 'Informe de evaluación anual' });
r('ds44_art15_informar', D, 'Art. 15', 'Derecho a saber', 'Informar antes de iniciar labores, y cada vez que cambien, las características del lugar, los riesgos y medidas (incluidas las de emergencia) y los procedimientos de trabajo seguro, dejando registro firmado.', { g: 'Información y capacitación', ev: 'Registro firmado de información de riesgos', link: '#/charlas', auto: (f) => f.ds44('informacion') });
r('ds44_art15_sustancias', D, 'Art. 15', 'Información de sustancias peligrosas', 'Informar los riesgos de las sustancias que se manipulan según su hoja de datos de seguridad.', { g: 'Información y capacitación', ev: 'Hojas de datos de seguridad y registro de difusión', when: sust, link: '#/charlas' });
r('ds44_art15_teletrabajo', D, 'Arts. 15 y 16', 'Teletrabajadores informados y capacitados', 'Identificar, informar y capacitar los riesgos del puesto de teletrabajo o trabajo a distancia.', { g: 'Información y capacitación', ev: 'Registro de información y capacitación a teletrabajadores', when: (p) => p.teletrabajo, link: '#/charlas' });
r('ds44_art16_capacitacion', D, 'Art. 16', 'Capacitación de 8 horas', 'Capacitación de al menos 8 horas, con periodicidad no mayor a 2 años, sobre peligros, efectos en la salud, medidas de control, prestaciones de la Ley 16.744, plan de emergencia, señalización, prevención de incendios y uso de extintores.', { g: 'Información y capacitación', ev: 'Registro de capacitación con horas por persona', link: '#/charlas', auto: (f) => f.ds44('capacitacion') });
r('ds44_art16_registro', D, 'Art. 16 · Res. Ex. 1117/2026', 'Registro de la capacitación', 'Completar la capacitación dentro de 3 meses desde el ingreso. Registro con fechas, facilitador, contenidos, nómina por RUN, aprobación y certificado, conservado 5 años (exigible desde el 01-11-2026).', { g: 'Información y capacitación', ev: 'Registro y certificados de capacitación', link: '#/charlas' });
r('ds44_art17_consulta', D, 'Art. 17', 'Consulta ante cambios', 'Consultar a los representantes de los trabajadores antes de cambios que puedan generar riesgos graves.', { g: G, ev: 'Actas de consulta' });
r('ds44_art18_riesgo_grave', D, 'Art. 18', 'Riesgo grave e inminente', 'Ante un riesgo grave e inminente: informar, suspender las labores y evacuar; comunicar la suspensión a la Inspección del Trabajo; sin represalias para quien se retire.', { g: 'Emergencias', ev: 'Procedimiento ante riesgo grave e inminente', auto: (f) => f.ds44('riesgo_grave') });
r('ds44_art19_plan', D, 'Art. 19', 'Plan de emergencias', 'Contar con un plan para emergencias, catástrofes y desastres, informado a los trabajadores y revisado después de cada riesgo grave e inminente.', { g: 'Emergencias', ev: 'Plan de emergencia aprobado', link: '#/emergencia', auto: (f) => f.ds44('emergencias') });
r('ds44_art19_ensayo', D, 'Art. 19', 'Ensayo anual del plan', 'Ensayar el plan de emergencia al menos una vez al año.', { g: 'Emergencias', ev: 'Registro del simulacro del último año', link: '#/emergencia', auto: (f) => f.ds44('simulacro') });
r('ds44_art20_coordinacion', D, 'Art. 20', 'Coordinación entre empleadores', 'Cuando varias empresas trabajan en un mismo lugar, coordinarse para la prevención e intercambiar información de riesgos y planes de emergencia.', { g: 'Contratistas', ev: 'Actas de coordinación', auto: null });
r('ds44_art22_sgsst', D, 'Art. 22', 'Sistema de gestión de SST', 'Cuando la normativa lo exija, implementar un sistema de gestión con política, estructura, diagnóstico y programa, auditoría y mejora continua.', { g: 'Organización preventiva', ev: 'Política y manual del sistema', link: '#/sgi', auto: (f) => f.ds44('sgsst') });
r('ds44_cphs_constitucion', D, 'Arts. 23 a 25', 'Comité Paritario constituido', 'Constituir un Comité Paritario en cada faena, sucursal o agencia con más de 25 trabajadores: 3 representantes de la empresa y 3 de los trabajadores, con sus suplentes.', { ev: 'Acta de constitución', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_constituir') });
r('ds44_cphs_designacion', D, 'Art. 26', 'Representantes de la empresa', 'Designar a los representantes de la empresa 15 días antes de que termine el comité vigente.', { ev: 'Carta de designación', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_empresa') });
r('ds44_cphs_eleccion', D, 'Arts. 27 a 29', 'Elección de los trabajadores', 'Convocar con al menos 15 días de anticipación y votar en forma secreta (presencial o electrónica) al menos 5 días antes del término del comité, informando a los teletrabajadores. Entre los titulares debe haber al menos un hombre y una mujer.', { ev: 'Convocatoria, padrón y acta de elección', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_eleccion') });
r('ds44_cphs_cursos', D, 'Art. 32', 'Cursos de los integrantes', 'Los integrantes sin curso de orientación lo realizan en el primer semestre; al menos un representante de cada parte aprueba el curso de 20 horas.', { g: 'Información y capacitación', ev: 'Certificados de los cursos', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_curso') });
r('ds44_cphs_acta', D, 'Arts. 33, 35 y 36', 'Actas y registro en la Dirección del Trabajo', 'Levantar acta de elección y de constitución, y registrar el acta en la Dirección del Trabajo dentro de 15 días hábiles.', { ev: 'Comprobante de registro en la DT', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_acta') });
r('ds44_cphs_aforado', D, 'Art. 33', 'Representante aforado', 'Los representantes titulares de los trabajadores designan al aforado y lo comunican a la empresa a más tardar el día hábil siguiente.', { ev: 'Comunicación del aforado', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_aforado') });
r('ds44_cphs_facilidades', D, 'Art. 37', 'Facilidades al Comité', 'Dar al Comité las facilidades para funcionar: información de accidentes, acceso a los lugares de trabajo y participación en visitas de fiscalización.', { ev: 'Actas y registros de participación', when: W.comite, link: '#/ds44' });
r('ds44_cphs_sesiones', D, 'Art. 39', 'Sesiones mensuales y extraordinarias', 'Sesión ordinaria una vez al mes y sesión extraordinaria obligatoria tras un accidente grave o fatal o una paralización por riesgo grave.', { ev: 'Actas de sesiones', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_sesiones') });
r('ds44_cphs_acuerdos', D, 'Arts. 40 a 42', 'Acuerdos con plazos', 'Registrar en acta los acuerdos con sus plazos y comunicarlos por escrito.', { ev: 'Actas con acuerdos y seguimiento', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_funciones') });
r('ds44_cphs_vigencia', D, 'Arts. 43 a 45', 'Vigencia y reemplazos', 'Los integrantes duran 2 años; cesan al dejar la empresa o faltar a 2 sesiones seguidas sin causa, y son reemplazados por los suplentes.', { ev: 'Nómina vigente del Comité', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_vigencia') });
r('ds44_cphs_informacion', D, 'Art. 46', 'Información al Comité', 'Entregar al Comité la matriz, los informes, los planes y los procedimientos de trabajo seguro.', { ev: 'Constancia de entrega al Comité', when: W.comite, link: '#/ds44' });
r('ds44_cphs_funciones', D, 'Art. 47', 'Funciones del Comité', 'El Comité elabora su programa de trabajo, investiga accidentes con la metodología del organismo administrador y decide si hubo negligencia inexcusable.', { ev: 'Programa del Comité e investigaciones', when: W.comite, link: '#/ds44', auto: (f) => f.ds44('cphs_funciones') });
r('ds44_art50_departamento', D, 'Arts. 50 y 51', 'Departamento de Prevención', 'Con más de 100 trabajadores: Departamento de Prevención de Riesgos a cargo de un experto, con los medios y el personal necesarios.', { ev: 'Contrato del experto y organigrama', when: W.gt100 });
r('ds44_art52_informes', D, 'Art. 52', 'Informes del Departamento', 'El Departamento entrega un informe mensual escrito de avance y un informe anual.', { ev: 'Informes mensuales y anual', when: W.gt100, s: true });
r('ds44_art53_experto', D, 'Arts. 53 a 55', 'Experto: categoría y horas', 'El experto tiene la categoría y las horas que corresponden según dotación y tasa, está inscrito en la SEREMI de Salud y se lleva registro de su asistencia.', { ev: 'Credencial SEREMI y registro de asistencia', when: W.gt100, s: true });
r('ds44_art56_rihs', D, 'Arts. 56 a 61', 'Reglamento interno: contenido y entrega', 'Reglamento interno de higiene y seguridad actualizado, con los capítulos mínimos, entregado gratis a cada trabajador y registrado en la Dirección del Trabajo. El proyecto se pone en conocimiento de trabajadores, Comité y sindicatos al menos 30 días antes; se revisa una vez al año.', { ev: 'Reglamento, comprobantes de entrega y registro DT', auto: (f) => f.ds44('rihs_anual'), s: true });
r('ds44_art62_mapa', D, 'Art. 62', 'Mapa de riesgos', 'Croquis con los principales riesgos, visible en las dependencias, actualizado cuando cambia la matriz y con participación del Comité o Delegado.', { g: G, ev: 'Mapa de riesgos publicado', link: '#/plano', auto: (f) => f.ds44('mapa_riesgos'), s: true });
r('ds44_art64_simplificado', D, 'Art. 64', 'Autoevaluación (hasta 25 trabajadores)', 'Las empresas de hasta 25 trabajadores pueden usar la herramienta de autoevaluación del organismo administrador (sistema simplificado).', { ev: 'Autoevaluación del organismo administrador', when: W.le25, s: true });
r('ds44_art65_encargado', D, 'Art. 65', 'Encargado de prevención', 'En empresas de hasta 100 trabajadores, designar un encargado de prevención capacitado por el organismo administrador.', { ev: 'Designación y certificado del curso', when: W.le100, s: true });
r('ds44_art66_delegado', D, 'Art. 66', 'Delegado de SST', 'En faenas de 10 a 25 trabajadores sin Comité, los trabajadores eligen un Delegado de SST cada 2 años, con acta.', { ev: 'Acta de elección del delegado', when: W.delegado, link: '#/ds44', auto: (f) => f.ds44('delegado'), s: true });
r('ds44_art67_protocolos', D, 'Art. 67', 'Vigilancia según protocolos MINSAL', 'Aplicar la vigilancia ambiental y de la salud según los protocolos del MINSAL que correspondan (PREXOR, PLANESI, TMERT, MMC, CEAL-SM, UV, hipobaria, plaguicidas).', { g: 'Agentes y vigilancia de salud', ev: 'Evaluaciones y nóminas de expuestos', link: '#/protocolos', s: true });
r('ds44_art68_examenes', D, 'Art. 68', 'Permitir exámenes', 'Permitir que los trabajadores asistan a los exámenes y evaluaciones de vigilancia.', { g: 'Agentes y vigilancia de salud', ev: 'Registro de asistencia a exámenes', link: '#/protocolos' });
r('ds44_art69_traslado', D, 'Art. 69', 'Traslado por enfermedad profesional', 'Trasladar al trabajador con enfermedad profesional a un puesto sin exposición al agente.', { g: 'Agentes y vigilancia de salud', ev: 'Registro de traslados' });
r('ds44_art70_medidas', D, 'Art. 70', 'Implementar medidas prescritas', 'Implementar las medidas prescritas por el organismo administrador o la autoridad.', { g: G, ev: 'Seguimiento de prescripciones' });
r('ds44_art71_investigacion', D, 'Art. 71', 'Investigación de accidentes', 'Investigar accidentes, enfermedades profesionales e incidentes peligrosos con enfoque de género y la metodología del organismo administrador.', { g: 'Accidentes y enfermedades', ev: 'Informes de investigación', link: '#/accidentes', auto: (f) => f.investigated(), s: true });
r('ds44_art72_registro', D, 'Art. 72', 'Registro de la actividad preventiva', 'Mantener un registro documentado de la actividad preventiva realizada.', { ev: 'Registros de actividades preventivas', s: true });
r('ds44_art73_estadisticas', D, 'Arts. 73 y 74', 'Registros y tasas (con Departamento)', 'Registro de incidentes peligrosos, accidentes del trabajo y de trayecto, enfermedades y personas en vigilancia; tasas de accidentabilidad, frecuencia mensual y gravedad semestral, por sexo.', { g: 'Accidentes y enfermedades', ev: 'Estadísticas mensuales', when: W.gt100, link: '#/indicadores', auto: (f) => f.ds44('estadisticas'), s: true });
r('ds44_art75_tasa', D, 'Art. 75', 'Tasa anual (sin Departamento)', 'Llevar la tasa anual de accidentabilidad y el registro de accidentes y enfermedades.', { g: 'Accidentes y enfermedades', ev: 'Registro de accidentes y tasa anual', when: W.le100, link: '#/indicadores', auto: (f) => f.ds44('estadisticas'), s: true });

// ───────── DS 594 ─────────
const S = NORMAS.DS594;
const C = 'Condiciones de trabajo';
r('ds594_art3', S, 'Art. 3', 'Condiciones sanitarias y ambientales', 'Mantener las condiciones sanitarias y ambientales necesarias para proteger la vida y salud de los trabajadores, incluidos los de contratistas.', { g: C, ev: 'Inspección DS 594 periódica', link: '#/inspecciones', auto: (f) => f.inspection('594', 365) });
r('ds594_art12_agua', S, 'Arts. 12 y 13', 'Agua potable', 'Disponer de agua potable que cumpla las normas; un sistema propio de abastecimiento requiere autorización sanitaria.', { g: C, ev: 'Análisis de agua o autorización sanitaria' });
r('ds594_art14_cantidad', S, 'Art. 14', 'Cantidad de agua', 'Asegurar al menos 100 litros de agua por persona al día.', { g: C, ev: 'Registro de abastecimiento' });
r('ds594_art15_sin_red', S, 'Art. 15', 'Faenas sin red de agua', 'En faenas sin red de agua potable: mínimo 30 litros por persona al día y control diario del cloro libre residual.', { g: C, ev: 'Registro diario de cloro', when: (p) => p.faena_sin_red });
r('ds594_art18_residuos', S, 'Arts. 18 a 20', 'Residuos industriales', 'Tratar y disponer los residuos con autorización sanitaria, declararlos y usar transportistas autorizados.', { amb: 'MA', g: 'Medio ambiente', ev: 'Declaraciones y guías de retiro' });
r('ds594_art21_banos', S, 'Arts. 21 a 27', 'Servicios higiénicos', 'Servicios higiénicos separados por sexo según dotación, a no más de 75 m del puesto; duchas cuando hay sustancias tóxicas, y casilleros.', { g: C, ev: 'Inspección de instalaciones', link: '#/inspecciones' });
r('ds594_art28_comedor', S, 'Arts. 28 a 31', 'Comedor', 'Comedor aislado de las áreas de trabajo, con agua potable, refrigerador y medio para calentar alimentos.', { g: C, ev: 'Inspección de instalaciones', link: '#/inspecciones' });
r('ds594_art32_ventilacion', S, 'Arts. 32 a 35', 'Ventilación', 'Ventilación natural o artificial suficiente (10 m³ por trabajador o las renovaciones de aire exigidas).', { g: C, ev: 'Evaluación de ventilación' });
r('ds594_art36_estructuras', S, 'Art. 36', 'Estructuras y pisos', 'Mantener en buen estado las construcciones, pisos, pasillos y estructuras.', { g: C, ev: 'Inspecciones', link: '#/inspecciones' });
r('ds594_art37_evacuacion', S, 'Art. 37', 'Vías de evacuación y señalización', 'Vías de evacuación señalizadas y despejadas hacia zonas de seguridad, puertas que abren hacia afuera y señalización en español.', { g: 'Emergencias', ev: 'Plano de evacuación e inspección de señalética', link: '#/plano', auto: (f) => f.ds44('mapa_riesgos') });
r('ds594_art42_sustancias', S, 'Art. 42', 'Almacenamiento de sustancias peligrosas', 'Almacenar sustancias peligrosas en recintos específicos, con plan de emergencia y hoja de datos de seguridad, más croquis de ubicación.', { g: C, ev: 'Inventario, HDS y croquis de bodega', when: sust });
r('ds594_art44_incendio', S, 'Art. 44', 'Prevención de incendios', 'Programa de orden y limpieza e inspección para prevenir incendios.', { g: 'Emergencias', ev: 'Programa e inspecciones', link: '#/inspecciones' });
r('ds594_art45_extintores', S, 'Arts. 45 y 46', 'Extintores', 'Extintores certificados, del tipo adecuado y en cantidad según la superficie a proteger.', { g: 'Emergencias', ev: 'Inventario de extintores', link: '#/emergencia', auto: (f) => f.ds44('extintores') });
r('ds594_art47_ubicacion', S, 'Art. 47', 'Ubicación de extintores', 'Extintores accesibles, señalizados y a no más de 1,30 m de altura.', { g: 'Emergencias', ev: 'Inspección de extintores', link: '#/emergencia', auto: (f) => f.ds44('extintores') });
r('ds594_art48_capacitacion', S, 'Art. 48', 'Personal instruido en extintores', 'Todo el personal debe estar instruido en el uso de extintores.', { g: 'Emergencias', ev: 'Registro de capacitación en extintores', link: '#/charlas', auto: (f) => f.talk(['extintor', 'incendio'], 730) });
r('ds594_art51_mantencion', S, 'Art. 51', 'Mantención de extintores', 'Revisión y mantención anual por servicio técnico autorizado, anotada en la etiqueta del extintor.', { g: 'Emergencias', ev: 'Certificados de mantención', link: '#/emergencia', auto: (f) => f.ds44('extintores') });
r('ds594_art53_epp', S, 'Arts. 53 y 54', 'EPP certificado', 'Proporcionar EPP gratuito, adecuado al riesgo y certificado.', { g: C, ev: 'Registro de entrega de EPP', link: '#/epp', auto: (f) => f.eppDeliveries(365) });
r('ds594_art55_limites', S, 'Arts. 55 a 66', 'Límites permisibles', 'Controlar que la exposición a agentes químicos no supere los límites permisibles y que no se trabaje con menos de 18 % de oxígeno.', { g: 'Agentes y vigilancia de salud', ev: 'Mediciones ambientales', when: (p) => p.sustancias || p.silice });
r('ds594_art70_ruido', S, 'Arts. 70 a 82', 'Ruido', 'Medir y controlar el ruido: 85 dB(A) para 8 horas y 95 dB(C) peak para ruido impulsivo.', { g: 'Agentes y vigilancia de salud', ev: 'Mediciones de ruido', when: (p) => p.ruido, link: '#/protocolos' });
r('ds594_art85_vibraciones', S, 'Arts. 85 a 91', 'Vibraciones', 'Evaluar y controlar la exposición a vibraciones de cuerpo entero y de mano-brazo.', { g: 'Agentes y vigilancia de salud', ev: 'Evaluación de vibraciones', when: (p) => p.maquinas || p.mineria });
r('ds594_art96_calor', S, 'Arts. 96 a 98', 'Calor', 'Evaluar la exposición a calor con el índice TGBH y aplicar los límites y pausas.', { g: 'Agentes y vigilancia de salud', ev: 'Evaluación de estrés térmico', when: (p) => p.aire_libre });
r('ds594_art98bis_calor_extremo', S, 'Art. 98 bis', 'Calor extremo', 'Ante alertas de calor extremo: revisar las alertas diarias y aplicar un plan de respuesta (hidratación, sombra, pausas, horarios).', { g: 'Agentes y vigilancia de salud', ev: 'Plan de respuesta ante calor extremo', when: (p) => p.aire_libre });
r('ds594_art99_frio', S, 'Arts. 99 a 101', 'Frío', 'Proteger a quienes trabajan expuestos a frío con ropa adecuada y pausas.', { g: 'Agentes y vigilancia de salud', ev: 'Evaluación y medidas', when: (p) => p.aire_libre });
r('ds594_art103_iluminacion', S, 'Arts. 103 a 106', 'Iluminación', 'Mantener la iluminación adecuada a cada tarea según los niveles del reglamento.', { g: C, ev: 'Mediciones de iluminación' });
r('ds594_art111_biologico', S, 'Arts. 111 a 116', 'Monitoreo biológico', 'Realizar monitoreo biológico a los expuestos a agentes con límite de tolerancia biológica.', { g: 'Agentes y vigilancia de salud', ev: 'Resultados de exámenes', when: sust, link: '#/protocolos' });

// ───────── DS 76 (subcontratación) ─────────
const T = NORMAS.DS76;
r('ds76_art5_registro', T, 'Art. 5', 'Registro de faena', 'Mantener un registro actualizado de la faena: cronograma, contratos, datos de cada empresa, historial de accidentes, evaluaciones de riesgo, visitas del organismo administrador y actas de fiscalización.', { g: 'Contratistas', ev: 'Registro de faena', when: mand });
r('ds76_art6_informe', T, 'Art. 6', 'Información de los contratistas', 'Exigir a los contratistas que informen su cumplimiento en seguridad y salud.', { g: 'Contratistas', ev: 'Informes de contratistas', when: mand });
r('ds76_art7_sgsst', T, 'Arts. 7 y 9', 'Sistema de gestión de la faena', 'Con más de 50 trabajadores en total en la faena: sistema de gestión de SST con política, organización, diagnóstico, programa (incluye emergencias e investigación de accidentes), evaluación y acciones correctivas.', { g: 'Contratistas', ev: 'Manual del sistema de gestión de la faena', when: f50, link: '#/sgi' });
r('ds76_art11_reglamento', T, 'Arts. 11 a 13', 'Reglamento especial para contratistas', 'Entregar el reglamento especial a los contratistas antes del inicio de sus trabajos, con registro de entrega.', { g: 'Contratistas', ev: 'Reglamento especial y comprobantes de entrega', when: f50 });
r('ds76_art14_comite', T, 'Arts. 14 a 25', 'Comité Paritario de Faena', 'Con más de 25 trabajadores en la faena por más de 30 días: constituir el Comité Paritario de Faena.', { g: 'Contratistas', ev: 'Acta de constitución', when: f25, link: '#/ds44', auto: (f) => f.ds44('faena_comite') });
r('ds76_art26_depto', T, 'Arts. 26 a 32', 'Departamento de Prevención de Faena', 'Con más de 100 trabajadores en la faena por más de 30 días: Departamento de Prevención de Faena con experto profesional a tiempo completo y estadísticas actualizadas.', { g: 'Contratistas', ev: 'Contrato del experto y estadísticas', when: f100 });

// ───────── Código del Trabajo ─────────
const CT = NORMAS.CT;
r('ct_184', CT, 'Art. 184', 'Deber de protección eficaz', 'Tomar todas las medidas necesarias para proteger eficazmente la vida y salud de los trabajadores, mantener las condiciones de higiene y seguridad y los implementos necesarios.', { ev: 'Gestión preventiva documentada' });
r('ct_184bis', CT, 'Art. 184 bis', 'Derecho a interrumpir labores', 'Ante un riesgo grave e inminente, el trabajador puede interrumpir sus labores y abandonar el lugar; el empleador informa y no puede tomar represalias.', { g: 'Emergencias', ev: 'Procedimiento y difusión', auto: (f) => f.ds44('riesgo_grave') });
r('ct_153_riohs', CT, 'Arts. 153 a 155', 'Reglamento interno de orden, higiene y seguridad', 'Con 10 o más trabajadores: dictar un reglamento interno de orden, higiene y seguridad.', { ev: 'RIOHS vigente', when: W.w10 });
r('ct_156_entrega', CT, 'Arts. 156 y 157', 'Entrega y envío del RIOHS', 'Entregar el RIOHS a cada trabajador y enviar copia a la SEREMI de Salud y a la Inspección del Trabajo.', { ev: 'Comprobantes de entrega y envío', when: W.w10 });
r('ct_183e', CT, 'Art. 183-E', 'Protección de trabajadores de contratistas', 'La empresa principal adopta las medidas para proteger la vida y salud de todos los trabajadores que laboran en su obra o faena, incluidos los de contratistas y subcontratistas.', { g: 'Contratistas', ev: 'Registro de contratistas y control documental', when: mand });
r('ct_209', CT, 'Art. 209', 'Responsabilidad de afiliación y cotización', 'El empleador responde de la afiliación y cotización al seguro de la Ley 16.744; el dueño de la obra responde subsidiariamente por los contratistas.', { g: 'Seguro y cotización', ev: 'Certificados de cotización propios y de contratistas' });
r('ct_210', CT, 'Art. 210', 'Medidas de higiene y seguridad', 'Adoptar y mantener las medidas de higiene y seguridad en la forma y con las sanciones que señala la Ley 16.744.', { ev: 'Programa preventivo vigente' });
r('ct_211', CT, 'Art. 211', 'Financiamiento del seguro', 'El seguro se financia con la cotización básica general y la adicional diferenciada, ambas de cargo del empleador.', { g: 'Seguro y cotización', ev: 'Planillas de cotización' });

// ───────── Ley Karin ─────────
const K = NORMAS.KARIN;
r('karin_protocolo', K, 'Art. 211-A CT', 'Protocolo de prevención del acoso', 'Contar con un protocolo de prevención del acoso sexual, laboral y la violencia en el trabajo, basado en la gestión de riesgos e informado a los trabajadores.', { g: 'Acoso y violencia', ev: 'Protocolo vigente y constancia de difusión', link: '#/karin', auto: (f) => f.program('karin') });
r('karin_procedimiento', K, 'Art. 211-B CT', 'Procedimiento de investigación', 'Procedimiento de investigación de denuncias con plazos, reserva y medidas de resguardo, incorporado al reglamento interno.', { g: 'Acoso y violencia', ev: 'Procedimiento y registro de denuncias', link: '#/karin', auto: (f) => f.doc('karin_investigacion') });
r('karin_canales', K, 'Art. 211-A y ss. CT', 'Canales de denuncia', 'Informar a los trabajadores los canales para denunciar y las medidas de resguardo disponibles.', { g: 'Acoso y violencia', ev: 'Instructivo de canales de denuncia', link: '#/karin', auto: (f) => f.doc('karin_canal') });

// ───────── Ley 20.001, DS 43, DS 148 ─────────
r('l20001_mmc', NORMAS.L20001, 'Arts. 211-F a 211-J CT', 'Límite de carga manual', 'Usar medios mecánicos para la manipulación de cargas; cuando no sea posible, no exigir cargas sobre 25 kg (20 kg para mujeres y menores).', { g: C, ev: 'Evaluación de manejo manual de carga', when: (p) => p.carga_manual, link: '#/protocolos' });
r('l20001_capacitacion', NORMAS.L20001, 'Art. 211-H CT · DS 63', 'Capacitación en manejo de carga', 'Capacitar a los trabajadores en técnicas de manejo manual de carga.', { g: 'Información y capacitación', ev: 'Registro de capacitación', when: (p) => p.carga_manual, link: '#/charlas', s: true });
r('ds43_almacenamiento', NORMAS.DS43, 'Reglamento de almacenamiento', 'Almacenamiento de sustancias peligrosas', 'Almacenar las sustancias peligrosas en bodegas o recintos adecuados, rotuladas, con hoja de datos de seguridad y separadas según compatibilidad.', { g: C, ev: 'Inventario de sustancias y hojas de seguridad', when: sust });
r('ds148_residuos', NORMAS.DS148, 'Reglamento sanitario de residuos peligrosos', 'Residuos peligrosos', 'Manejar, almacenar y eliminar los residuos peligrosos con empresas autorizadas, declarándolos y con plan de manejo cuando corresponda.', { amb: 'MA', g: 'Medio ambiente', ev: 'Declaraciones y registro de retiros', when: sust });

// ───────── Protocolos MINSAL ─────────
const M = NORMAS.MINSAL;
const H = 'Agentes y vigilancia de salud';
r('minsal_prexor', M, 'PREXOR', 'Exposición a ruido', 'Evaluar la exposición a ruido e incorporar a vigilancia de salud auditiva a los expuestos sobre el criterio de acción.', { g: H, ev: 'Evaluación de ruido y programa de vigilancia', when: (p) => p.ruido, link: '#/protocolos', auto: (f) => f.program('prexor') });
r('minsal_planesi', M, 'PLANESI', 'Exposición a sílice', 'Evaluar la exposición a sílice cristalina y mantener en vigilancia de salud a los expuestos.', { g: H, ev: 'Evaluación y nómina de expuestos', when: (p) => p.silice, link: '#/protocolos', auto: (f) => f.program('planesi') });
r('minsal_tmert', M, 'TMERT-EESS', 'Trabajo repetitivo', 'Identificar y evaluar los factores de riesgo de trastornos musculoesqueléticos de extremidades superiores y aplicar medidas.', { g: H, ev: 'Lista de chequeo TMERT y medidas', when: (p) => p.repetitivo, link: '#/protocolos', auto: (f) => f.program('tmert') });
r('minsal_mmc', M, 'Guía técnica MMC', 'Manejo manual de carga', 'Evaluar las tareas de manejo manual de carga con la guía técnica y aplicar medidas de control.', { g: H, ev: 'Evaluaciones MMC', when: (p) => p.carga_manual, link: '#/protocolos', auto: (f) => f.program('mmc') });
r('minsal_ceal', M, 'CEAL-SM', 'Riesgo psicosocial', 'Aplicar el cuestionario CEAL-SM, informar los resultados y ejecutar las medidas en los centros de trabajo que corresponda.', { g: H, ev: 'Informe de aplicación y plan de medidas', link: '#/protocolos', auto: (f) => f.program('psicosocial') });
r('minsal_uv', M, 'Ley 20.096 art. 19 · Guía UV', 'Radiación UV solar', 'Proteger a los expuestos a radiación UV solar: información del índice UV, sombra, ropa, EPP y bloqueador.', { g: H, ev: 'Medidas de control y difusión', when: (p) => p.aire_libre, link: '#/protocolos', auto: (f) => f.program('uv') });
r('minsal_hipobaria', M, 'Guía técnica hipobaria', 'Altura geográfica', 'Sobre 3.000 m de altitud: evaluar la exposición a hipobaria intermitente crónica, con exámenes y medidas para los expuestos.', { g: H, ev: 'Nómina de expuestos y exámenes', when: (p) => p.altitud, link: '#/protocolos', auto: (f) => f.program('hipobaria') });

// ───────── DS 132 Reglamento de Seguridad Minera ─────────
const MN = NORMAS.DS132;
const MG = 'Minería';
const sub = (p) => p.mineria && p.mina_subterranea;
const pm = (p) => p.mineria && p.pequena_mineria;
r('ds132_art16_acceso', MN, 'Art. 16', 'Acceso a inspectores', 'Dar acceso a los inspectores de SERNAGEOMIN a todas las instalaciones.', { g: MG, ev: 'Registro de visitas', when: mine });
r('ds132_art17_libro', MN, 'Art. 17', 'Libro de SERNAGEOMIN', 'Mantener en cada faena un libro foliado para las anotaciones del Servicio y cumplir las medidas en el plazo indicado.', { g: MG, ev: 'Libro foliado al día', when: mine });
r('ds132_art21_aviso', MN, 'Art. 21', 'Aviso de inicio de faena', 'Avisar por escrito el inicio o reinicio de faena con al menos 15 días de anticipación (ubicación UTM, titular, representante, Experto o Monitor).', { g: MG, ev: 'Comprobante del aviso', when: mine });
r('ds132_art21_contratistas', MN, 'Art. 21', 'Registro de contratistas', 'La empresa mandante lleva un registro semestral de sus contratistas con indicadores de accidentabilidad.', { g: MG, ev: 'Registro semestral', when: (p) => p.mineria && p.mandante });
r('ds132_art22_metodo', MN, 'Art. 22', 'Método de explotación aprobado', 'El método de explotación y toda modificación mayor se aprueban antes de operar, igual que botaderos, relaves y ripios.', { g: MG, ev: 'Resolución de aprobación', when: mineBig });
r('ds132_art23_cierre', MN, 'Art. 23 · Ley 20.551', 'Plan de cierre y paralización', 'Plan de cierre aprobado y revisado cada 5 años; la paralización temporal tiene plazo máximo y prórrogas acotadas.', { g: MG, ev: 'Plan de cierre aprobado', when: mineBig, s: true });
r('ds132_art25_reglamentos', MN, 'Arts. 25 y 26', 'Reglamentos y procedimientos', 'Reglamentos internos de las operaciones críticas y un sistema documentado de procedimientos.', { g: MG, ev: 'Reglamentos y procedimientos aprobados', when: mine, link: '#/sgi' });
r('ds132_art28_capacitacion', MN, 'Art. 28', 'Capacitación en el método correcto', 'Capacitar a cada trabajador en el método correcto de su tarea, con registro de asistencia y materias.', { g: MG, ev: 'Registros de capacitación', when: mine, link: '#/charlas' });
r('ds132_art30_espanol', MN, 'Art. 30', 'Especificaciones en español', 'Mantener en español las especificaciones técnicas e instrucciones de equipos.', { g: MG, ev: 'Manuales en español', when: mine });
r('ds132_art32_epp', MN, 'Art. 32', 'EPP en minería', 'Entregar EPP certificado y gratuito y supervisar su uso.', { g: MG, ev: 'Registro de entrega de EPP', when: mine, link: '#/epp', auto: (f) => f.eppDeliveries(365) });
r('ds132_art33_profesionales', MN, 'Arts. 33 y 34', 'Profesionales a cargo', 'Ingenieros de minas o metalurgia a cargo; el jefe de mina o planta con el título exigido.', { g: MG, ev: 'Títulos y designaciones', when: mineBig });
r('ds132_art35_departamento', MN, 'Art. 35', 'Departamento de Prevención minero', 'Departamento de Prevención a cargo de un Experto calificado por SERNAGEOMIN a tiempo completo (con menos de 100 trabajadores el Servicio decide la jornada).', { g: MG, ev: 'Credencial del Experto', when: mineBig });
r('ds132_art36_estadistica', MN, 'Arts. 36 y 71', 'Estadística mensual', 'Enviar la estadística mensual de accidentes (propia y de contratistas), producción y compras antes del día 15 del mes siguiente.', { g: MG, ev: 'Comprobantes de envío mensual', when: mineBig, link: '#/indicadores', auto: (f) => f.ds44('dm_estadistica') });
r('ds132_art37_programa', MN, 'Art. 37', 'Programa de prevención', 'Enviar los planes y programas de prevención dentro de los primeros 20 días de la faena y evaluarlos cada año.', { g: MG, ev: 'Programa enviado y evaluación anual', when: mine });
r('ds132_art40_alcohol', MN, 'Arts. 40 y 43', 'Alcohol y drogas', 'Prohibir el ingreso y la operación bajo la influencia de alcohol o drogas, con control a petición de la supervisión.', { g: MG, ev: 'Procedimiento y registros de control', when: mine });
r('ds132_art42_licencias', MN, 'Art. 42', 'Licencia interna y psicosensotécnico', 'Licencia interna de conducción y examen psicosensotécnico cada 4 años (anual para equipo pesado y transporte de personal).', { g: MG, ev: 'Nómina de licencias vigentes', when: mine, link: '#/personas' });
r('ds132_art44_equipos', MN, 'Art. 44', 'Luces y alarma de retroceso', 'Equipos y vehículos con luces y alarma de retroceso.', { g: MG, ev: 'Check list de equipos', when: mine });
r('ds132_art47_altura', MN, 'Arts. 47 a 50', 'Trabajos en altura', 'Barandas en plataformas y arnés de seguridad anclado en trabajos en altura.', { g: MG, ev: 'Procedimiento y permisos de trabajo en altura', when: mine, link: '#/permisos' });
r('ds132_art51_mantencion', MN, 'Art. 51', 'Mantención de equipos', 'Programas de mantención de equipos e instalaciones.', { g: MG, ev: 'Programa y registros de mantención', when: mine });
r('ds132_art52_bloqueo', MN, 'Arts. 52 a 54 y 409', 'Bloqueo de energías', 'Bloquear y tarjetear las energías antes de intervenir equipos.', { g: MG, ev: 'Procedimiento de bloqueo y registros', when: mine, link: '#/permisos' });
r('ds132_art55_espacios', MN, 'Art. 55', 'Ingreso a silos, buzones y chancadores', 'Ingresar con procedimiento, supervisión, control de gases y doble cola.', { g: MG, ev: 'Procedimiento y permisos de ingreso', when: mine, link: '#/permisos' });
r('ds132_art64_higiene', MN, 'Arts. 64 a 66', 'Servicios higiénicos y comedores', 'Servicios higiénicos según dotación, agua potable muestreada, vestidores y comedores calefaccionados.', { g: MG, ev: 'Inspecciones y análisis de agua', when: mine, link: '#/inspecciones' });
r('ds132_art72_auxilios', MN, 'Arts. 72 a 74', 'Primeros auxilios y vehículo de emergencia', 'Camillas, botiquín y personal en primeros auxilios reentrenado cada año; vehículo de emergencia a no más de 5 km (15 km con radio); ambulancia 24 h si el centro médico está a más de 50 km.', { g: MG, ev: 'Inventario, certificados y vehículo asignado', when: mine });
r('ds132_art75_emergencia', MN, 'Art. 75', 'Emergencia y rescate', 'Procedimientos escritos de emergencia y rescate.', { g: MG, ev: 'Procedimientos aprobados', when: mine, link: '#/emergencia' });
r('ds132_art75_brigada', MN, 'Art. 75', 'Brigada de rescate minero', 'Las minas subterráneas mantienen una Brigada de Rescate Minero.', { g: MG, ev: 'Nómina y entrenamiento de la brigada', when: sub });
r('ds132_art76_investigacion', MN, 'Art. 76', 'Investigación de accidentes', 'Investigar todo accidente con lesión.', { g: MG, ev: 'Informes de investigación', when: mine, link: '#/accidentes', auto: (f) => f.investigated() });
r('ds132_art77_notificacion', MN, 'Art. 77', 'Notificación a SERNAGEOMIN', 'Informar de inmediato muertes, lesiones graves y eventos de alto potencial; informe técnico firmado por ingeniero y Experto dentro de 15 días.', { g: MG, ev: 'Notificaciones e informes técnicos', when: mine, link: '#/accidentes' });
r('ds132_sub_accesos', MN, 'Arts. 78 a 80', 'Accesos y labores abandonadas', 'Reglamentos específicos, dos accesos a superficie separados al menos 20 m e inspección de labores abandonadas.', { g: MG, ev: 'Planos y registros de inspección', when: sub });
r('ds132_sub_refugios', MN, 'Arts. 92, 97 y 99 a 101', 'Evacuación y refugios', 'Procedimiento de evacuación con simulacros; refugios para 48 horas con autorrescatadores; lámparas e iluminación de emergencia.', { g: MG, ev: 'Procedimiento, simulacros e inventario de refugios', when: sub, link: '#/emergencia' });
r('ds132_sub_ventilacion', MN, 'Arts. 132 a 145', 'Ventilación', 'Al menos 3 m³/min por persona y 2,83 m³/min por HP de equipos diésel; aforos trimestrales y control general semestral.', { g: MG, ev: 'Aforos de ventilación', when: sub });
r('ds132_sub_gases', MN, 'Arts. 132 a 145', 'Control de gases', 'Controlar gases: CO hasta 40 ppm, NOx hasta 20 ppm y oxígeno no menor a 19,5 %.', { g: MG, ev: 'Mediciones de gases', when: sub });
r('ds132_art140_polvo', MN, 'Arts. 140 y 539', 'Control de polvo', 'Controlar el polvo en las labores y usar perforación húmeda.', { g: MG, ev: 'Mediciones y medidas de control', when: mine, link: '#/protocolos' });
r('ds132_art358_transporte', MN, 'Arts. 128 y 358', 'Transporte de personal', 'Reglamento interno de transporte; los buses en mina operan con reglamento aprobado.', { g: MG, ev: 'Reglamento de tránsito', when: mine });
r('ds132_explosivos_reglamento', MN, 'Arts. 504 a 520', 'Explosivos: reglamento y almacenes', 'Reglamento de explosivos aprobado y almacenes autorizados.', { g: MG, ev: 'Reglamento y autorizaciones', when: (p) => p.mineria && p.explosivos });
r('ds132_explosivos_personal', MN, 'Arts. 504 a 520 · Ley 17.798', 'Explosivos: licencias y capacitación', 'Manipuladores con licencia, capacitación dentro de 60 días y control de las tronaduras de terceros.', { g: MG, ev: 'Licencias vigentes y registros', when: (p) => p.mineria && p.explosivos });
r('ds132_rajo_taludes', MN, 'Arts. 237 a 243', 'Bancos y taludes', 'Diseño de bancos y taludes, monitoreo cerca de agua y distancia de 100 m a caminos y zonas urbanas.', { g: MG, ev: 'Diseño y monitoreo geotécnico', when: (p) => p.mineria && p.mina_rajo });
r('ds132_art339_botaderos', MN, 'Art. 339', 'Botaderos', 'Botaderos con proyecto aprobado.', { g: MG, ev: 'Resolución de aprobación', when: (p) => p.mineria && p.mina_rajo });
r('ds132_art315_plantas', MN, 'Art. 315', 'Plantas aprobadas', 'Plantas de procesamiento y sus ampliaciones con proyecto aprobado.', { g: MG, ev: 'Resolución de aprobación', when: (p) => p.mineria && p.mina_planta });
r('ds132_art590_sanciones', MN, 'Arts. 590 a 592', 'Sanciones', 'Los incumplimientos se sancionan con multas de 20 a 50 UTM (el doble si hay reincidencia) y pueden llevar al cierre de la faena.', { g: MG, ev: 'Libro de SERNAGEOMIN sin observaciones pendientes', when: mine });
r('ds132_pm_proyecto', MN, 'Título XV', 'Pequeña minería: declaración o proyecto', 'Hasta 5.000 t/mes: Declaración Minera (hasta 1.000 t/mes) o Proyecto Minero aprobado.', { g: MG, ev: 'Declaración o resolución', when: pm });
r('ds132_pm_registro', MN, 'Título XV', 'Pequeña minería: registro diario', 'Registro diario de entrada y salida del personal.', { g: MG, ev: 'Registro diario', when: pm });
r('ds132_pm_experto', MN, 'Título XV', 'Pequeña minería: Experto', 'Asesoría de un Experto categoría C con visita cada 6 meses.', { g: MG, ev: 'Informes de visita del Experto', when: pm });
r('ds132_pm_planos', MN, 'Título XV', 'Pequeña minería: planos', 'Planos de la mina con no más de 6 meses de desfase.', { g: MG, ev: 'Planos actualizados', when: pm });
r('ds132_pm_estadistica', MN, 'Título XV', 'Pequeña minería: estadística trimestral', 'Enviar la estadística trimestral a SERNAGEOMIN.', { g: MG, ev: 'Comprobantes de envío', when: pm, link: '#/indicadores' });
r('ds132_pm_vehiculo', MN, 'Título XV', 'Pequeña minería: vehículo de emergencia', 'Mantener un vehículo de emergencia disponible.', { g: MG, ev: 'Vehículo asignado', when: pm });

export const LEGAL_ITEMS = rows;
export const LEGAL_KEYS = new Set(rows.map((x) => x.key));

// Claves de la matriz anterior (por norma) → claves nuevas (por artículo). Se copia el estado si la nueva no tiene.
export const OLD_KEYS = {
  l16744_afiliacion: ['l16744_art4_afiliacion'],
  ds44_gestion: ['ds44_art7_miper'],
  ds44_comite: ['ds44_cphs_constitucion'],
  ds44_delegado: ['ds44_art66_delegado'],
  ds44_depto: ['ds44_art50_departamento'],
  ct_riohs: ['ct_153_riohs'],
  ds44_info: ['ds44_art15_informar'],
  ds44_capacitacion: ['ds44_art16_capacitacion'],
  l21012: ['ct_184bis'],
  ds594: ['ds594_art3'],
  ds594_extintores: ['ds594_art45_extintores'],
  epp_68: ['l16744_art68'],
  l20001: ['l20001_mmc'],
  ds43: ['ds43_almacenamiento'],
  ds148: ['ds148_residuos'],
  prexor: ['minsal_prexor'],
  planesi: ['minsal_planesi'],
  tmert: ['minsal_tmert'],
  psicosocial: ['minsal_ceal'],
  uv: ['minsal_uv'],
  diat: ['l16744_art76_denuncia'],
  fatal: ['l16744_art76_grave'],
  estadisticas: ['ds44_art73_estadisticas', 'ds44_art75_tasa'],
  l20123: ['l16744_art66bis'],
};
// Un PUT con una clave antigua escribe en la primera clave nueva.
export const resolveKey = (key) => (LEGAL_KEYS.has(key) ? key : OLD_KEYS[key]?.[0] ?? null);

export const STATUS = { sin_evaluar: 'Sin evaluar', en_proceso: 'En proceso', cumple: 'Cumple', no_cumple: 'No cumple', no_aplica: 'No aplica' };
export const normalizeStatus = (s) => (s === 'parcial' ? 'en_proceso' : STATUS[s] ? s : 'sin_evaluar');

// Perfil de la empresa para decidir qué aplica. Las preguntas marcadas con shared se comparten con el filtro DS 44.
export const PROFILE_QUESTIONS = [
  ['mandante', '¿Es empresa principal (mandante) con contratistas o subcontratistas en sus obras o faenas?', 'shared'],
  ['teletrabajo', '¿Hay personas en teletrabajo o trabajo a distancia?', 'shared'],
  ['sustancias', '¿Se usan o almacenan sustancias peligrosas (combustibles, químicos, gases)?', 'shared'],
  ['maquinas', '¿Hay máquinas o equipos con riesgo de atrapamiento, corte o amputación?', 'shared'],
  ['carga_manual', '¿Hay levantamiento o traslado manual de cargas?'],
  ['ruido', '¿Hay ruido fuerte (máquinas, herramientas, motores)?'],
  ['silice', '¿Hay polvo con sílice (corte de hormigón, áridos, minería)?'],
  ['repetitivo', '¿Hay tareas repetitivas con brazos y manos?'],
  ['aire_libre', '¿Hay trabajo al aire libre (radiación UV, calor o frío)?'],
  ['altitud', '¿Se trabaja sobre 3.000 metros de altitud (hipobaria)?'],
  ['faena_sin_red', '¿Hay faenas sin red de agua potable (agua en estanques o bidones)?'],
  ['mineria', '¿Es faena minera (extracción o procesamiento de minerales)?', 'shared'],
  ['mina_subterranea', 'Minería subterránea', 'shared', 'mineria'],
  ['mina_rajo', 'Rajo abierto', 'shared', 'mineria'],
  ['mina_planta', 'Planta de procesamiento', 'shared', 'mineria'],
  ['pequena_mineria', 'Pequeña minería (hasta 5.000 t/mes)', 'shared', 'mineria'],
  ['explosivos', 'Usa explosivos (tronadura)', 'shared', 'mineria'],
];
export const PROFILE_KEYS = PROFILE_QUESTIONS.map(([k]) => k);
// Nombres antiguos guardados en legal_profile.
const PROFILE_ALIASES = { carga_manual: 'manual_load', ruido: 'noise', silice: 'silica', repetitivo: 'repetitive', aire_libre: 'outdoor', mandante: 'contractors', sustancias: 'chemicals' };

// Perfil efectivo: respuestas de la matriz + respuestas del filtro DS 44 (la más reciente gana en las compartidas).
export function loadProfile(db, orgId, today) {
  const stored = readLegalProfile(db, orgId);
  const ds44 = getSetting(db, orgId, 'ds44_profile');
  const ds44Profile = ds44.answers.profile ?? {};
  const shared = mergeSharedProfile(db, orgId, ds44Profile, stored);
  const answers = {};
  for (const k of PROFILE_KEYS) {
    if (SHARED_KEYS.includes(k) && (shared[k] === 'si' || shared[k] === 'no')) answers[k] = shared[k] === 'si';
    else if (typeof stored[k] === 'boolean') answers[k] = stored[k];
    else if (typeof stored[PROFILE_ALIASES[k]] === 'boolean') answers[k] = stored[PROFILE_ALIASES[k]];
    else answers[k] = false;
  }
  const counted = db.prepare('SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND active = 1').get(orgId).n;
  const ev = evaluateDs44(db, orgId, ds44Profile, ds44.answers.sites ?? {}, {}, today);
  const workers = Number(stored.workers_override) || Number(ds44Profile.dotacion) || counted;
  const faenaTotal = Number(ds44Profile.faena_total) || Number(stored.faena_total) || 0;
  const p = {
    ...answers, workers, faena_total: faenaTotal,
    comite: ev.context.anyComite || workers > 25,
    delegado: ev.context.anyDelegado || (workers >= 10 && workers <= 25),
  };
  // Subtipos de minería solo cuentan si es minera.
  if (!p.mineria) for (const k of ['mina_subterranea', 'mina_rajo', 'mina_planta', 'pequena_mineria', 'explosivos']) p[k] = false;
  return {
    p, ds44: ev,
    view: { ...answers, workers, workers_counted: counted, workers_override: stored.workers_override ?? null, faena_total: faenaTotal || null, ds44_surveyed: ds44.surveyed, updated_at: stored._updated_at ?? null },
  };
}

// Hechos para las verificaciones automáticas.
export function legalFacts(db, orgId, today, ds44Eval) {
  const base = ds44Facts(db, orgId, today);
  const byId = Object.fromEntries((ds44Eval?.items ?? []).map((i) => [i.id, i]));
  const res = (done, evidence) => ({ done: Boolean(done), evidence });
  const since = (days) => new Date(Date.parse(`${today}T12:00:00Z`) - days * 86400000).toISOString().slice(0, 10);
  return {
    ...base,
    ds44: (id) => { const i = byId[id]; return i && i.applies && i.auto ? i.auto : null; },
    program: (key) => {
      try {
        const s = programStatus(db, orgId, key, today);
        return res(s.total && s.done === s.total, `${s.label}: ${s.done} de ${s.total} pasos`);
      } catch { return null; }
    },
    talk: (words, days) => base.talkTopic(words, days),
    diat: () => {
      const r = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN COALESCE(diat_number,'') <> '' THEN 1 ELSE 0 END) AS d FROM accidents WHERE org_id = ? AND kind <> 'incidente' AND classification <> 'sin_lesion' AND occurred_at >= ?").get(orgId, since(365));
      if (!r.n) return null;
      return res(r.d === r.n, `${r.d ?? 0} de ${r.n} accidente(s) del último año con N° de DIAT`);
    },
    investigated: () => {
      const r = db.prepare("SELECT COUNT(*) AS n, SUM(CASE WHEN status <> 'abierto' THEN 1 ELSE 0 END) AS i FROM accidents WHERE org_id = ? AND occurred_at >= ? AND occurred_at < ?").get(orgId, since(365), since(10));
      if (!r.n) return null;
      return res(r.i === r.n, `${r.i ?? 0} de ${r.n} accidente(s) e incidente(s) investigados`);
    },
    inspection: (word, days) => {
      const r = db.prepare("SELECT COUNT(*) AS n, MAX(i.performed_at) AS last FROM inspections i JOIN templates t ON t.id = i.template_id WHERE i.org_id = ? AND i.status = 'realizada' AND t.name LIKE ? AND i.performed_at >= ?").get(orgId, `%${word}%`, since(days));
      return res(r.n > 0, r.n ? `${r.n} inspección(es) en el último año · última ${String(r.last).slice(0, 10)}` : 'Sin inspecciones realizadas en el último año');
    },
  };
}

// ───────── Columnas nuevas de legal_status (sin tocar schema.sql) ─────────
const LEGAL_COLUMNS = { action_plan: 'TEXT', start_on: 'TEXT', resources: 'TEXT' };
const columnsReady = new WeakSet();
export function ensureLegalColumns(db) {
  if (columnsReady.has(db)) return;
  const have = new Set(db.prepare('PRAGMA table_info(legal_status)').all().map((c) => c.name));
  for (const [name, type] of Object.entries(LEGAL_COLUMNS)) if (!have.has(name)) db.exec(`ALTER TABLE legal_status ADD COLUMN ${name} ${type}`);
  columnsReady.add(db);
}

// Copia el estado de las claves antiguas a las nuevas (sin borrar las filas antiguas) y pasa "parcial" a "en proceso".
export function migrateLegalStatus(db, orgId) {
  const rowsOld = db.prepare(`SELECT * FROM legal_status WHERE org_id = ? AND key IN (${Object.keys(OLD_KEYS).map(() => '?').join(',')})`).all(orgId, ...Object.keys(OLD_KEYS));
  const has = db.prepare('SELECT 1 FROM legal_status WHERE org_id = ? AND key = ?');
  const ins = db.prepare(`INSERT INTO legal_status (org_id, key, status, evidence, owner, review_on, notes, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?,?)`);
  let copied = 0;
  for (const old of rowsOld) {
    for (const key of OLD_KEYS[old.key]) {
      if (has.get(orgId, key)) continue;
      ins.run(orgId, key, normalizeStatus(old.status), old.evidence, old.owner, old.review_on, old.notes, old.updated_by, old.updated_at);
      copied += 1;
    }
  }
  db.prepare("UPDATE legal_status SET status = 'en_proceso' WHERE org_id = ? AND status = 'parcial'").run(orgId);
  return copied;
}

// ───────── Vista de la matriz ─────────
export async function legalView(db, orgId, today) {
  await ds44Ready();
  ensureLegalColumns(db);
  migrateLegalStatus(db, orgId);
  const prof = loadProfile(db, orgId, today);
  const facts = legalFacts(db, orgId, today, prof.ds44);
  const saved = Object.fromEntries(db.prepare('SELECT * FROM legal_status WHERE org_id = ?').all(orgId).map((x) => [x.key, x]));
  const items = LEGAL_ITEMS.map((it, idx) => {
    const s = saved[it.key];
    const applies = Boolean(it.when(prof.p));
    let auto = null;
    if (applies && it.auto) { try { auto = it.auto(facts) ?? null; } catch { auto = null; } }
    const manual = s ? normalizeStatus(s.status) : 'sin_evaluar';
    let status = manual;
    if (manual === 'sin_evaluar') status = !applies ? 'no_aplica' : auto?.done ? 'cumple' : 'sin_evaluar';
    const done = status === 'cumple' || status === 'no_aplica';
    return {
      n: idx + 1, key: it.key, norma: it.norma, articulo: it.articulo, titulo: it.titulo, requisito: it.requisito, ambito: it.ambito, grupo: it.grupo,
      expected: it.evidencia, link: it.link, link_label: it.link ? LINK_LABELS[it.link] ?? it.link : null, nota: it.nota,
      applies, status, status_label: STATUS[status], manual: manual !== 'sin_evaluar', auto, auto_status: manual === 'sin_evaluar' && applies && Boolean(auto?.done),
      evidence: s?.evidence ?? null, owner: s?.owner ?? null, plan: s?.action_plan ?? null, start_on: s?.start_on ?? null, due_on: s?.review_on ?? null,
      resources: s?.resources ?? null, notes: s?.notes ?? null, updated_at: s?.updated_at ?? null,
      overdue: Boolean(s?.review_on && s.review_on < today && !done),
    };
  });
  const app = items.filter((i) => i.status !== 'no_aplica');
  const count = (st) => app.filter((i) => i.status === st).length;
  const score = app.reduce((t, i) => t + (i.status === 'cumple' ? 1 : i.status === 'en_proceso' ? 0.5 : 0), 0);
  const normas = NORMA_ORDER.map((name) => {
    const all = items.filter((i) => i.norma === name);
    const ap = all.filter((i) => i.status !== 'no_aplica');
    return { name, total: all.length, applicable: ap.length, cumple: ap.filter((i) => i.status === 'cumple').length };
  });
  return {
    items, groups: LEGAL_GROUPS, normas, status: STATUS, link_labels: LINK_LABELS,
    questions: PROFILE_QUESTIONS.map(([key, text, shared, dep]) => ({ key, text, shared: shared === 'shared', dep: dep ?? null })),
    profile: prof.view,
    summary: {
      total: items.length, applicable: app.length, cumple: count('cumple'), en_proceso: count('en_proceso'), no_cumple: count('no_cumple'), sin_evaluar: count('sin_evaluar'),
      auto: items.filter((i) => i.auto_status).length, vencidos: items.filter((i) => i.overdue).length,
      pct: app.length ? Math.round((score / app.length) * 100) : 0,
    },
  };
}

// ───────── Exportaciones en el formato de la "Matriz de Requisitos Legales y otros requisitos" ─────────
const ddmmyyyy = (iso) => (iso ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}` : '');
const exportRows = (view, all) => view.items.filter((i) => all || i.applies || i.manual);
const observation = (i) => [i.notes, i.auto ? `Verificación en Prevenzo: ${i.auto.evidence}` : null].filter(Boolean).join(' · ');
const evidenceText = (i) => i.evidence || (i.status === 'no_aplica' ? '' : `Esperada: ${i.expected}`);

const xe = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const col = (i) => { let n = i + 1; let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="9"/><name val="Calibri"/></font><font><b/><sz val="9"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF92D050"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2EFDA"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF7F7F7F"/></left><right style="thin"><color rgb="FF7F7F7F"/></right><top style="thin"><color rgb="FF7F7F7F"/></top><bottom style="thin"><color rgb="FF7F7F7F"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
// Estilos: 1 encabezado verde, 2 título, 3 celda, 4 celda centrada (X y fechas), 5 dato del encabezado, 6 empresa.
const XLSX_COLS = [5, 18, 70, 5, 5, 7, 7, 7, 7, 30, 16, 10, 10, 18, 26, 26, 18];

export function legalMatrixXlsx({ view, org, meta, today, all = false }) {
  const list = exportRows(view, all);
  const NC = XLSX_COLS.length;
  const lines = [];
  const merges = [];
  const cellXml = (ref, v, st, rich = null) => {
    if (rich) return `<c r="${ref}" s="${st}" t="inlineStr"><is>${rich}</is></c>`;
    if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${st}"/>`;
    if (typeof v === 'number') return `<c r="${ref}" s="${st}"><v>${v}</v></c>`;
    return `<c r="${ref}" s="${st}" t="inlineStr"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
  };
  const row = (r, cells, ht) => lines.push(`<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells.join('')}</row>`);
  const full = (r, values, st) => Array.from({ length: NC }, (_, c) => cellXml(`${col(c)}${r}`, values[c], typeof st === 'function' ? st(c) : st));
  const merge = (a, b) => merges.push(`<mergeCell ref="${a}:${b}"/>`);
  // Encabezado del documento (filas 1 a 4).
  const metaTxt = [`Código: ${meta.code}`, `Versión: ${meta.version}`, `Fecha: ${ddmmyyyy(today)}`];
  for (let r = 1; r <= 3; r += 1) {
    const v = []; v[0] = r === 1 ? org.name : null; v[2] = r === 1 ? 'Matriz de Requisitos Legales y otros requisitos' : null; v[14] = metaTxt[r - 1];
    row(r, full(r, v, (c) => (c < 2 ? 6 : c < 14 ? 2 : 5)), 20);
    merge(`O${r}`, `Q${r}`);
  }
  merge('A1', 'B3'); merge('C1', 'N3');
  const s = view.summary;
  row(4, full(4, [`RUT ${org.rut ?? ''} · Dotación considerada: ${view.profile.workers} · ${s.applicable} requisitos aplicables · Cumplimiento ${s.pct}% · ${s.no_cumple} no cumple · ${s.vencidos} vencido(s)`], 5), 18);
  merge('A4', `${col(NC - 1)}4`);
  // Encabezado de columnas en dos filas, como el formato del cliente.
  const h1 = ['N°', 'Cuerpo legal o normativa', 'Artículo / requisito', 'Ámbito aplicado', null, 'Estado de cumplimiento', null, null, null, 'Plan de acción (actividades para asegurar el cumplimiento)', 'Responsable de las actividades', 'Fecha de ejecución', null, 'Recursos que se requieren', 'Observación', 'Evidencia', 'Vínculo en Prevenzo'];
  const h2 = [null, null, null, 'SST', 'MA', 'En proceso', 'Cumple', 'No cumple', 'No aplica', null, null, 'Inicio', 'Término'];
  row(5, full(5, h1, 1), 30); row(6, full(6, h2, 1), 24);
  for (const c of [0, 1, 2, 9, 10, 13, 14, 15, 16]) merge(`${col(c)}5`, `${col(c)}6`);
  merge('D5', 'E5'); merge('F5', 'I5'); merge('L5', 'M5');
  let r = 6;
  list.forEach((i, idx) => {
    r += 1;
    const X = (st) => (i.status === st ? 'X' : '');
    const v = [idx + 1, i.norma, null, i.ambito === 'SST' ? 'X' : '', i.ambito === 'MA' ? 'X' : '', X('en_proceso'), X('cumple'), X('no_cumple'), X('no_aplica'),
      i.plan ?? '', i.owner ?? '', ddmmyyyy(i.start_on), ddmmyyyy(i.due_on), i.resources ?? '', observation(i), evidenceText(i), i.link_label ? `${i.link_label} (${i.link})` : ''];
    const cells = v.map((val, c) => (c === 2
      ? cellXml(`C${r}`, null, 3, `<r><rPr><b/><sz val="9"/><rFont val="Calibri"/></rPr><t xml:space="preserve">${xe(i.articulo)}. ${xe(i.titulo)}. </t></r><r><rPr><sz val="9"/><rFont val="Calibri"/></rPr><t xml:space="preserve">${xe(i.requisito)}</t></r>`)
      : cellXml(`${col(c)}${r}`, val, [0, 3, 4, 5, 6, 7, 8, 11, 12].includes(c) ? 4 : 3)));
    row(r, cells);
  });
  const last = Math.max(r, 7);
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0" zoomScale="90"><pane ySplit="6" topLeftCell="A7" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${XLSX_COLS.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${lines.join('')}</sheetData>
${list.length ? `<autoFilter ref="A6:${col(NC - 1)}${last}"/>` : ''}
<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>
<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  const name = 'Matriz legal';
  return zip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><definedNames>${list.length ? `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name}'!$A$6:$${col(NC - 1)}$${last}</definedName>` : ''}<definedName name="_xlnm.Print_Titles" localSheetId="0">'${name}'!$5:$6</definedName></definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: XLSX_STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: sheet },
  ]);
}

export function legalMatrixHtml({ view, org, meta, today, all = false }) {
  const list = exportRows(view, all);
  const s = view.summary;
  const X = (i, st) => (i.status === st ? 'X' : '');
  const css = `<style>@media print{@page{size:A4 landscape;margin:8mm}}
.mrl{font-size:8.5px;line-height:1.3;table-layout:fixed}.mrl th,.mrl td{border:1px solid #9aa5a1;padding:3px 4px}
.mrl th{background:#92d050;color:#17211e;text-align:center;font-size:8px;letter-spacing:0}.mrl td.c{text-align:center;font-weight:700}
.mrl tr{page-break-inside:avoid}.mrl thead{display:table-header-group}.mrl b{font-weight:700}.mrl .na td{color:#6b7773}
.mrl-meta{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 8px}.mrl-meta span{border:1px solid #c9d1ce;padding:3px 8px;font-size:10px}</style>`;
  const head = `<div class="mrl-meta"><span><b>Código:</b> ${esc(meta.code)}</span><span><b>Versión:</b> ${esc(meta.version)}</span><span><b>Fecha:</b> ${esc(fmtDate(today))}</span>
<span><b>Cumplimiento:</b> ${s.pct}%</span><span><b>Requisitos aplicables:</b> ${s.applicable}</span><span><b>Cumple:</b> ${s.cumple}</span><span><b>En proceso:</b> ${s.en_proceso}</span><span><b>No cumple:</b> ${s.no_cumple}</span><span><b>Sin evaluar:</b> ${s.sin_evaluar}</span><span><b>Vencidos:</b> ${s.vencidos}</span></div>`;
  const W = [3, 8, 27, 2.5, 2.5, 3.5, 3.5, 3.5, 3.5, 10, 6.5, 4.5, 4.5, 6, 8, 8];
  const table = `<table class="mrl"><colgroup>${W.map((w) => `<col style="width:${w}%">`).join('')}</colgroup><thead>
<tr><th rowspan="2">N°</th><th rowspan="2">Cuerpo legal o normativa</th><th rowspan="2">Artículo / requisito</th><th colspan="2">Ámbito</th><th colspan="4">Estado de cumplimiento</th><th rowspan="2">Plan de acción</th><th rowspan="2">Responsable</th><th colspan="2">Fecha de ejecución</th><th rowspan="2">Recursos</th><th rowspan="2">Observación</th><th rowspan="2">Evidencia / vínculo</th></tr>
<tr><th>SST</th><th>MA</th><th>En proceso</th><th>Cumple</th><th>No cumple</th><th>No aplica</th><th>Inicio</th><th>Término</th></tr></thead><tbody>
${list.map((i, idx) => `<tr${i.status === 'no_aplica' ? ' class="na"' : ''}><td class="c">${idx + 1}</td><td>${esc(i.norma)}</td><td><b>${esc(i.articulo)}. ${esc(i.titulo)}.</b> ${esc(i.requisito)}</td>
<td class="c">${i.ambito === 'SST' ? 'X' : ''}</td><td class="c">${i.ambito === 'MA' ? 'X' : ''}</td><td class="c">${X(i, 'en_proceso')}</td><td class="c">${X(i, 'cumple')}</td><td class="c">${X(i, 'no_cumple')}</td><td class="c">${X(i, 'no_aplica')}</td>
<td>${esc(i.plan ?? '')}</td><td>${esc(i.owner ?? '')}</td><td class="c">${esc(ddmmyyyy(i.start_on))}</td><td class="c"${i.overdue ? ' style="color:#8f1d17"' : ''}>${esc(ddmmyyyy(i.due_on))}</td><td>${esc(i.resources ?? '')}</td>
<td>${esc(observation(i))}</td><td>${esc(evidenceText(i))}${i.link_label ? `<br><i>${esc(i.link_label)}</i>` : ''}</td></tr>`).join('')}
</tbody></table><p style="color:#5b6b66;font-size:9px">Matriz referencial elaborada con los textos oficiales. Verifica la vigencia de cada norma en www.bcn.cl/leychile.${all ? '' : ' Se omiten los requisitos que no aplican según el perfil de la empresa.'}</p>`;
  return reportPage({ org, title: 'Matriz de Requisitos Legales y otros requisitos', subtitle: `${meta.code} · versión ${meta.version}`, body: css + head + table });
}
