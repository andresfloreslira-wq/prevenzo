// Programas de cumplimiento chilenos: Ley Karin y protocolos de vigilancia del MINSAL.
// Cada programa trae: explicación, encuesta de aplicabilidad, obligaciones, pasos de implementación,
// documentos editables, registros, charlas (material de apoyo) y su aporte a ISO 45001.
// Los textos legales son una guía: verificar siempre la versión vigente (bcn.cl, minsal.cl, suseso.cl).

export const MUTUALES = ['ACHS (Asociación Chilena de Seguridad)', 'Mutual de Seguridad CChC', 'IST (Instituto de Seguridad del Trabajo)', 'ISL (Instituto de Seguridad Laboral)'];

// Días hábiles (lunes a viernes) entre dos fechas ISO. Los feriados no se descuentan: es una alerta, no un cómputo legal.
export function businessDaysBetween(fromIso, toIso) {
  if (!fromIso || !toIso) return null;
  let d = new Date(`${fromIso.slice(0, 10)}T12:00:00Z`);
  const end = new Date(`${toIso.slice(0, 10)}T12:00:00Z`);
  let n = 0;
  while (d < end) {
    d = new Date(d.getTime() + 86400000);
    const w = d.getUTCDay();
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}
const daysBetween = (a, b) => (a && b ? Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000) : null);

export const PROGRAMS = {
  ds44: {
    module: 'ds44', label: 'DS 44 · Gestión preventiva', short: 'Matriz, programa preventivo, información, capacitación y Comité Paritario', icon: '🛡️', color: '#1c5a4c',
    norma: 'DS 44 de 2024 del Ministerio del Trabajo (vigente desde el 1 de febrero de 2025), que reemplaza al DS 40 y al DS 54; Ley 16.744 y DS 76 para contratistas.',
    que: 'El DS 44 ordena la gestión preventiva de toda empresa: matriz de riesgos, programa de trabajo preventivo, información de los riesgos, capacitación, emergencias y la participación de los trabajadores mediante el Comité Paritario o el Delegado de SST, según la dotación de cada obra.',
    always: true,
    questions: [{ id: 'trabajadores', text: '¿La empresa tiene al menos un trabajador con contrato?' }],
    obligaciones: [
      'Matriz de identificación de peligros y evaluación de riesgos por lugar de trabajo, revisada **al menos una vez al año** (art. 7).',
      '**Programa de trabajo preventivo** dentro de 30 días desde la matriz, aprobado por el representante legal (art. 8).',
      '**Información de los riesgos** antes de iniciar labores (art. 15) y **capacitación** de al menos 8 horas cada 2 años como máximo (art. 16).',
      'Plan de emergencia ensayado **al menos una vez al año** (art. 19) y derecho a detener el trabajo ante riesgo grave e inminente (art. 18).',
      '**Comité Paritario** en cada obra con más de 25 personas (art. 23); **Delegado de SST** entre 10 y 25 personas (art. 66).',
      '**Departamento de Prevención** con más de 100 personas (art. 50).',
    ],
    iso: [['5.4', 'Consulta y participación: Comité Paritario y Delegado de SST'], ['6.1.2', 'Matriz de peligros y riesgos'], ['6.1.3', 'Requisito legal identificado y evaluado'], ['6.2', 'Programa de trabajo preventivo con metas'], ['7.2 · 7.3', 'Información y capacitación'], ['8.2', 'Emergencias ensayadas'], ['10.2', 'Investigación de accidentes por el comité']],
    templates: ['ds44_programa', 'ds44_info_riesgos', 'ds44_riesgo_grave', 'cphs_reglamento', 'cphs_programa', 'cphs_eleccion'],
    registers: [],
    talks: ['talk_ds44_1', 'talk_ds44_2', 'talk_cphs_1'],
    legal: [{ norma: 'DS 44 (2024) Reglamento sobre gestión preventiva de los riesgos laborales', articulo: 'Arts. 4 a 66', requisito: 'Matriz de riesgos, programa preventivo, información y capacitación, emergencias, Comité Paritario o Delegado de SST y Departamento de Prevención según dotación.', aplica: 'Toda la empresa', normas: ['45001'] }],
    steps: [
      { id: 'filtro', text: 'Responder el filtro de qué te aplica (dotación y contratistas)', auto: (f) => f.ds44Profile() },
      { id: 'matriz', text: 'Matriz de riesgos revisada en el último año', auto: (f) => f.ds44('iper') },
      { id: 'programa', text: 'Programa de trabajo preventivo aprobado', auto: (f) => f.doc('ds44_programa') },
      { id: 'informacion', text: 'Información de riesgos laborales aprobada', auto: (f) => f.doc('ds44_info_riesgos') },
      { id: 'riesgo_grave', text: 'Procedimiento ante riesgo grave e inminente aprobado', auto: (f) => f.doc('ds44_riesgo_grave') },
      { id: 'capacitacion', text: 'Capacitación de 8 horas en los últimos 2 años', auto: (f) => f.ds44('trainingHours') },
      { id: 'comite', text: 'Comité Paritario o Delegado de SST vigente donde corresponde', auto: (f) => f.ds44Participation() },
      { id: 'sesiones', text: 'Sesiones del comité al día', auto: (f) => f.ds44('sessions') },
      { id: 'charlas', text: 'Charla del DS 44 en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  karin: {
    module: 'karin', label: 'Ley Karin', short: 'Prevención del acoso laboral, sexual y la violencia en el trabajo', icon: '🤝', color: '#7b4bb7',
    norma: 'Ley 21.643 (vigente desde el 1 de agosto de 2024), su reglamento y las instrucciones de la SUSESO y la Dirección del Trabajo.',
    que: 'La Ley Karin obliga a todas las empresas a prevenir, investigar y sancionar el acoso laboral, el acoso sexual y la violencia en el trabajo ejercida por terceros (clientes, proveedores, público). Exige un protocolo de prevención, un procedimiento de investigación en el reglamento interno, canales de denuncia y medidas de resguardo para quien denuncia.',
    always: true,
    questions: [{ id: 'trabajadores', text: '¿La empresa tiene al menos un trabajador con contrato?' }],
    obligaciones: [
      'Tener un **protocolo de prevención** del acoso y la violencia, con evaluación de riesgos psicosociales y medidas preventivas.',
      'Incorporar el **procedimiento de investigación y sanción** al Reglamento Interno de Orden, Higiene y Seguridad.',
      'Mantener **canales de denuncia** (escrita o verbal) e informarlos a los trabajadores al menos **cada seis meses**.',
      'Al recibir una denuncia: adoptar **medidas de resguardo** de inmediato y avisar a la **Inspección del Trabajo dentro de 3 días hábiles** si investigará la empresa o la derivará.',
      'La investigación interna dura **máximo 30 días**; el informe se envía a la **Dirección del Trabajo dentro de 2 días hábiles** de terminada.',
      'Aplicar las **medidas y sanciones** dentro de los plazos que indique la ley tras el pronunciamiento de la Dirección del Trabajo.',
      'Ofrecer **atención psicológica temprana** a través del organismo administrador.',
      'Capacitar a los trabajadores y registrar la difusión.',
    ],
    iso: [['5.4', 'Consulta a los trabajadores al elaborar el protocolo y canal de denuncias'], ['6.1.2', 'Peligros psicosociales identificados y evaluados'], ['6.1.3', 'Requisito legal identificado y evaluado'], ['7.3 · 7.4', 'Capacitación y difusión de canales'], ['8.1', 'Controles preventivos y medidas de resguardo'], ['10.2', 'Denuncias investigadas con medidas correctivas']],
    templates: ['karin', 'karin_investigacion', 'karin_canal'],
    registers: ['karin_denuncias', 'karin_difusion'],
    talks: ['talk_karin_1', 'talk_karin_2'],
    legal: [{ norma: 'Ley 21.643 (Ley Karin)', articulo: 'Modifica el Código del Trabajo (arts. 2, 153, 154, 211-A y siguientes)', requisito: 'Protocolo de prevención del acoso laboral, sexual y violencia en el trabajo; procedimiento de investigación en el reglamento interno; canales de denuncia informados semestralmente; medidas de resguardo; aviso a la Inspección del Trabajo.', aplica: 'Toda la empresa', normas: ['45001'] }],
    steps: [
      { id: 'encargado', text: 'Designar a quién recibe las denuncias y a quién investiga (con capacitación)' },
      { id: 'protocolo', text: 'Protocolo de prevención aprobado y publicado', auto: (f) => f.doc('karin') },
      { id: 'riohs', text: 'Procedimiento de investigación incorporado al reglamento interno', auto: (f) => f.doc('karin_investigacion') },
      { id: 'canal', text: 'Canal de denuncias definido y difundido', auto: (f) => f.doc('karin_canal') },
      { id: 'difusion', text: 'Difusión de los canales en los últimos 6 meses', auto: (f) => f.recentRecord('karin_difusion', 'fecha', 183) },
      { id: 'capacitacion', text: 'Charla o capacitación de Ley Karin en los últimos 12 meses', auto: (f) => f.talksDone(365) },
      { id: 'psicosocial', text: 'Riesgos psicosociales evaluados (CEAL-SM)', auto: (f) => f.records('psicosocial_ceal', 1) },
      { id: 'plazos', text: 'Denuncias gestionadas dentro de los plazos legales', auto: (f) => f.noWarnings('karin_denuncias', true) },
      { id: 'mutual', text: 'Atención psicológica temprana coordinada con el organismo administrador' },
    ],
  },

  prexor: {
    module: 'minsal', label: 'PREXOR · Ruido', short: 'Protocolo de exposición ocupacional a ruido', icon: '🔊', color: '#d9622b',
    norma: 'Protocolo PREXOR del MINSAL y DS 594 (arts. 70 a 82).',
    que: 'Previene la hipoacusia (sordera) por ruido. Las tareas con ruido sobre el nivel de acción (82 dB(A) en 8 horas, dosis 50%) entran a vigilancia ambiental y de salud con audiometrías periódicas a cargo del organismo administrador.',
    questions: [
      { id: 'gritar', text: '¿Hay que levantar la voz para conversar a un metro de distancia en algún puesto?' },
      { id: 'equipos', text: '¿Se usan esmeriles, sierras, martillos neumáticos, compresores, chancadores o maquinaria pesada?' },
      { id: 'zumbido', text: '¿Algún trabajador refiere zumbido de oídos al terminar la jornada?' },
      { id: 'evaluacion', text: '¿Una evaluación anterior midió 82 dB(A) o más?' },
    ],
    obligaciones: [
      'Identificar las fuentes y puestos con ruido y pedir la **evaluación cuantitativa** al organismo administrador.',
      'Puestos **sobre 82 dB(A)**: ingresar a los trabajadores a **vigilancia de salud** (audiometrías).',
      'Puestos **sobre 85 dB(A)** en 8 horas: implementar **controles** (ingeniería, administrativos) y **protección auditiva** certificada.',
      'Capacitar a los expuestos sobre el riesgo y el uso correcto de protectores auditivos.',
      'Reevaluar cuando cambien los procesos o según la periodicidad del protocolo.',
    ],
    iso: [['6.1.2', 'Peligro físico ruido identificado y evaluado'], ['8.1.2', 'Jerarquía de controles aplicada'], ['9.1', 'Seguimiento con mediciones y audiometrías'], ['7.3', 'Charlas sobre el riesgo y el uso de protectores']],
    templates: ['prexor_programa'], registers: ['prexor_evaluaciones', 'vigilancia_salud'], talks: ['talk_prexor_1', 'talk_prexor_2'],
    legal: [{ norma: 'Protocolo PREXOR (MINSAL) y DS 594', articulo: 'Arts. 70 a 82 DS 594', requisito: 'Evaluación de exposición a ruido, vigilancia de salud de expuestos sobre el nivel de acción y medidas de control sobre 85 dB(A).', aplica: 'Puestos con ruido', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Programa de protección auditiva aprobado', auto: (f) => f.doc('prexor_programa') },
      { id: 'evaluacion', text: 'Evaluación de ruido por puesto registrada', auto: (f) => f.records('prexor_evaluaciones', 1) },
      { id: 'informe', text: 'Informe técnico del organismo administrador cargado', auto: (f) => f.reports() },
      { id: 'vigilancia', text: 'Trabajadores expuestos en vigilancia de salud (audiometrías)', auto: (f) => f.records('vigilancia_salud', 1, (r) => r.data.protocolo === 'PREXOR (ruido)') },
      { id: 'controles', text: 'Puestos sobre el límite con medidas de control', auto: (f) => f.noWarnings('prexor_evaluaciones') },
      { id: 'charlas', text: 'Charla de protección auditiva en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  planesi: {
    module: 'minsal', label: 'PLANESI · Sílice', short: 'Plan nacional de erradicación de la silicosis', icon: '🪨', color: '#8a7a64',
    norma: 'Protocolo de vigilancia del ambiente de trabajo y de la salud de trabajadores expuestos a sílice (MINSAL) y DS 594.',
    que: 'La sílice cristalina (cuarzo) está en rocas, arena, hormigón y ladrillos. Respirar su polvo causa silicosis, una enfermedad pulmonar irreversible. El protocolo exige evaluar la exposición, controlar el polvo y hacer vigilancia de salud con radiografías.',
    questions: [
      { id: 'corte', text: '¿Se corta, perfora, pule o demuele hormigón, ladrillo, piedra o roca?' },
      { id: 'arena', text: '¿Se usa arena (arenado, fundición, mezclas) o se trabaja en minería o canteras?' },
      { id: 'polvo', text: '¿Hay polvo visible en el aire durante alguna tarea?' },
    ],
    obligaciones: [
      'Identificar tareas con generación de polvo con sílice y solicitar **evaluación ambiental** al organismo administrador.',
      'Controlar el polvo: **corte en húmedo**, aspiración localizada, encerramiento, orden y aseo sin barrido en seco.',
      'Protección respiratoria certificada con **prueba de ajuste**.',
      'Incorporar a los expuestos a **vigilancia de salud** (radiografía de tórax según el protocolo).',
      'Capacitar sobre el riesgo de silicosis y las medidas de control.',
    ],
    iso: [['6.1.2', 'Agente químico identificado y evaluado'], ['8.1.2', 'Control de polvo en la fuente'], ['9.1', 'Mediciones ambientales y vigilancia de salud']],
    templates: ['planesi_programa'], registers: ['planesi_evaluaciones', 'vigilancia_salud'], talks: ['talk_planesi_1'],
    legal: [{ norma: 'Protocolo de vigilancia de sílice (PLANESI, MINSAL) y DS 594', articulo: 'Límites permisibles DS 594', requisito: 'Evaluación de la exposición a sílice cristalina, control del polvo y vigilancia de salud de expuestos.', aplica: 'Tareas con polvo de sílice', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Programa de control de sílice aprobado', auto: (f) => f.doc('planesi_programa') },
      { id: 'evaluacion', text: 'Evaluación de sílice por tarea registrada', auto: (f) => f.records('planesi_evaluaciones', 1) },
      { id: 'informe', text: 'Informe técnico del organismo administrador cargado', auto: (f) => f.reports() },
      { id: 'vigilancia', text: 'Expuestos en vigilancia de salud', auto: (f) => f.records('vigilancia_salud', 1, (r) => r.data.protocolo === 'PLANESI (sílice)') },
      { id: 'controles', text: 'Tareas sobre el límite con medidas de control', auto: (f) => f.noWarnings('planesi_evaluaciones') },
      { id: 'charlas', text: 'Charla de prevención de silicosis en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  tmert: {
    module: 'minsal', label: 'TMERT · Extremidad superior', short: 'Trastornos musculoesqueléticos de extremidades superiores', icon: '✋', color: '#2f7fb8',
    norma: 'Protocolo TMERT-EESS del MINSAL y DS 594 (art. 110 a.1 y siguientes).',
    que: 'Previene lesiones de manos, muñecas, codos y hombros por trabajo repetitivo, posturas forzadas o fuerza. Se aplica una lista de chequeo por puesto que entrega un resultado verde, amarillo o rojo; los rojos requieren medidas de control.',
    questions: [
      { id: 'repetitivo', text: '¿Hay tareas que repiten el mismo movimiento de brazos o manos durante gran parte de la jornada?' },
      { id: 'postura', text: '¿Se trabaja con las manos sobre la altura de los hombros o con muñecas dobladas?' },
      { id: 'fuerza', text: '¿Se usan herramientas manuales que exigen fuerza o vibran (atornillador, esmeril)?' },
    ],
    obligaciones: [
      'Identificar los puestos con tareas repetitivas y aplicar la **lista de chequeo** del protocolo.',
      'Puestos en **rojo**: implementar medidas (rediseño, rotación, pausas, herramientas) y reevaluar.',
      'Puestos en **amarillo**: evaluación avanzada o seguimiento.',
      'Capacitar en pausas activas e higiene postural; derivar síntomas al organismo administrador.',
    ],
    iso: [['6.1.2', 'Peligro ergonómico identificado por puesto'], ['8.1.2', 'Rediseño de puestos y pausas'], ['9.1', 'Reevaluación de puestos']],
    templates: ['tmert_programa'], registers: ['tmert_evaluaciones'], talks: ['talk_tmert_1'],
    legal: [{ norma: 'Protocolo TMERT-EESS (MINSAL) y DS 594', articulo: 'Art. 110 a.1 y siguientes', requisito: 'Identificación y evaluación de factores de riesgo de trastornos musculoesqueléticos de extremidades superiores y medidas de control.', aplica: 'Puestos con tareas repetitivas', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Programa TMERT aprobado', auto: (f) => f.doc('tmert_programa') },
      { id: 'evaluacion', text: 'Lista de chequeo aplicada a los puestos', auto: (f) => f.records('tmert_evaluaciones', 1) },
      { id: 'rojos', text: 'Puestos en rojo con medidas de control', auto: (f) => f.noWarnings('tmert_evaluaciones') },
      { id: 'charlas', text: 'Charla de pausas activas y posturas en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  psicosocial: {
    module: 'minsal', label: 'Riesgo psicosocial · CEAL-SM', short: 'Protocolo de vigilancia de riesgos psicosociales (CEAL-SM/SUSESO)', icon: '🧠', color: '#c2417a',
    norma: 'Protocolo de vigilancia de riesgos psicosociales en el trabajo (MINSAL) y cuestionario CEAL-SM/SUSESO.',
    que: 'Mide factores como la carga de trabajo, el apoyo de jefaturas y el equilibrio trabajo-vida con el cuestionario CEAL-SM, aplicado por centro de trabajo con un comité de aplicación. Según el resultado se diseñan medidas de intervención. Es la base de la evaluación de riesgos que exige la Ley Karin.',
    questions: [{ id: 'trabajadores', text: '¿La empresa tiene trabajadores con contrato? (el protocolo aplica a todas las empresas)' }],
    always: true,
    obligaciones: [
      'Conformar el **comité de aplicación** con representantes de la empresa y de los trabajadores.',
      'Aplicar el cuestionario **CEAL-SM** por centro de trabajo con el apoyo del organismo administrador, resguardando la confidencialidad.',
      'Analizar los resultados y elaborar un **plan de intervención** para las dimensiones en riesgo.',
      'Reevaluar según el nivel de riesgo obtenido y difundir los resultados.',
    ],
    iso: [['5.4', 'Participación de trabajadores en el comité'], ['6.1.2', 'Peligros psicosociales evaluados'], ['8.1', 'Medidas de intervención'], ['9.1', 'Reevaluación periódica']],
    templates: ['psicosocial_programa'], registers: ['psicosocial_ceal'], talks: ['talk_psico_1'],
    legal: [{ norma: 'Protocolo de vigilancia de riesgos psicosociales (MINSAL)', articulo: 'Cuestionario CEAL-SM/SUSESO', requisito: 'Evaluar los riesgos psicosociales por centro de trabajo, con comité de aplicación, y ejecutar medidas de intervención.', aplica: 'Toda la empresa', normas: ['45001'] }],
    steps: [
      { id: 'comite', text: 'Comité de aplicación conformado (empresa y trabajadores)' },
      { id: 'documento', text: 'Plan de gestión de riesgos psicosociales aprobado', auto: (f) => f.doc('psicosocial_programa') },
      { id: 'aplicacion', text: 'Cuestionario CEAL-SM aplicado y registrado', auto: (f) => f.records('psicosocial_ceal', 1) },
      { id: 'plan', text: 'Plan de intervención para las dimensiones en riesgo', auto: (f) => f.noWarnings('psicosocial_ceal') },
      { id: 'charlas', text: 'Charla de salud mental y buen trato en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  uv: {
    module: 'minsal', label: 'Radiación UV solar', short: 'Protección de trabajadores expuestos al sol', icon: '☀️', color: '#e0a100',
    norma: 'Ley 20.096, DS 594 (art. 109 a y b) y Guía técnica de radiación UV de origen solar (MINSAL).',
    que: 'Quienes trabajan al aire libre están expuestos a radiación ultravioleta, que causa quemaduras, daño ocular y cáncer de piel. La empresa debe informar el índice UV diario y entregar medidas de protección.',
    questions: [
      { id: 'exterior', text: '¿Hay trabajadores que realizan labores al aire libre entre septiembre y marzo?' },
      { id: 'horario', text: '¿Trabajan al sol entre las 10:00 y las 17:00 horas?' },
    ],
    obligaciones: [
      'Identificar a los trabajadores expuestos y **publicar el índice UV** diario.',
      'Entregar **bloqueador solar**, legionario o sombrero de ala ancha, lentes con filtro UV y ropa de manga larga.',
      'Habilitar **sombra** y organizar las tareas para reducir la exposición en las horas de mayor radiación.',
      'Capacitar sobre los efectos de la radiación UV y el autocuidado.',
    ],
    iso: [['6.1.2', 'Peligro físico identificado'], ['8.1.2', 'Controles administrativos y EPP'], ['7.3', 'Toma de conciencia']],
    templates: ['uv_procedimiento'], registers: ['uv_controles'], talks: ['talk_uv_1'],
    legal: [{ norma: 'Ley 20.096 y DS 594', articulo: 'Art. 109 a y b DS 594', requisito: 'Medidas de protección para trabajadores expuestos a radiación UV de origen solar e información del índice UV.', aplica: 'Trabajos al aire libre', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Procedimiento de protección UV aprobado', auto: (f) => f.doc('uv_procedimiento') },
      { id: 'controles', text: 'Medidas registradas por área o puesto', auto: (f) => f.records('uv_controles', 1) },
      { id: 'charlas', text: 'Charla de radiación UV en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  mmc: {
    module: 'minsal', label: 'Manejo manual de carga', short: 'Prevención de lesiones por levantar y trasladar carga', icon: '📦', color: '#5b8c3a',
    norma: 'Ley 20.001, Ley 20.949, DS 63 y Guía técnica para la evaluación y control de riesgos asociados al manejo manual de carga (MINSAL).',
    que: 'Levantar, empujar o trasladar carga puede lesionar la espalda. La ley prohíbe que un trabajador maneje cargas sobre 25 kg (20 kg para mujeres y menores de 18 años) y obliga a evaluar las tareas, usar ayudas mecánicas y capacitar.',
    questions: [
      { id: 'levantar', text: '¿Hay tareas de levantar, bajar, empujar o trasladar bultos, sacos o materiales a mano?' },
      { id: 'peso', text: '¿Algún bulto pesa más de 3 kg y se maneja con frecuencia?' },
    ],
    obligaciones: [
      'Evaluar las tareas de manejo manual con la **guía técnica**.',
      'Respetar los límites: **25 kg** hombres; **20 kg** mujeres y menores de 18 años.',
      'Implementar **ayudas mecánicas** (carros, transpaletas, tecles) y reorganizar tareas.',
      'Capacitar en técnicas de manejo manual de carga.',
    ],
    iso: [['6.1.2', 'Peligro ergonómico evaluado'], ['8.1.2', 'Ayudas mecánicas como control de ingeniería'], ['7.2', 'Capacitación obligatoria']],
    templates: ['mmc_procedimiento'], registers: ['mmc_evaluaciones'], talks: ['talk_mmc_1'],
    legal: [{ norma: 'Ley 20.001, Ley 20.949 y DS 63', articulo: 'Arts. 211-F a 211-J Código del Trabajo', requisito: 'Límite de carga manual de 25 kg (20 kg mujeres y menores), evaluación de tareas, ayudas mecánicas y capacitación.', aplica: 'Bodega, montaje y obra', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Procedimiento de manejo manual de carga aprobado', auto: (f) => f.doc('mmc_procedimiento') },
      { id: 'evaluacion', text: 'Tareas evaluadas', auto: (f) => f.records('mmc_evaluaciones', 1) },
      { id: 'limites', text: 'Ninguna tarea sobre el límite legal sin medidas', auto: (f) => f.noWarnings('mmc_evaluaciones') },
      { id: 'charlas', text: 'Capacitación en manejo manual de carga en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  hipobaria: {
    module: 'minsal', label: 'Hipobaria', short: 'Trabajo en gran altitud geográfica', icon: '🏔️', color: '#4a6fa5',
    norma: 'Guía técnica sobre exposición ocupacional a hipobaria intermitente crónica por gran altitud (MINSAL) y DS 594 (art. 110 a).',
    que: 'Trabajar sobre 3.000 metros sobre el nivel del mar con sistema de turnos expone a hipobaria intermitente crónica. Se requieren exámenes de aptitud, vigilancia de salud y medidas de aclimatación.',
    questions: [{ id: 'altura', text: '¿Hay faenas a 3.000 metros sobre el nivel del mar o más?' }],
    obligaciones: [
      'Identificar las faenas sobre 3.000 m y a los trabajadores expuestos.',
      'Exámenes de **aptitud** preocupacional y **vigilancia de salud** periódica con el organismo administrador.',
      'Medidas de aclimatación, hidratación, descanso y oxigenación cuando corresponda.',
      'Capacitar sobre síntomas del mal agudo de montaña y cómo actuar.',
    ],
    iso: [['6.1.2', 'Peligro identificado por faena'], ['8.1', 'Controles de aclimatación'], ['9.1', 'Vigilancia de salud']],
    templates: ['hipobaria_programa'], registers: ['hipobaria_faenas', 'vigilancia_salud'], talks: ['talk_hipobaria_1'],
    legal: [{ norma: 'Guía técnica de hipobaria (MINSAL) y DS 594', articulo: 'Art. 110 a DS 594', requisito: 'Evaluación de aptitud, vigilancia de salud y medidas para trabajadores en gran altitud.', aplica: 'Faenas sobre 3.000 m', normas: ['45001'] }],
    steps: [
      { id: 'documento', text: 'Programa de hipobaria aprobado', auto: (f) => f.doc('hipobaria_programa') },
      { id: 'faenas', text: 'Faenas en altitud registradas', auto: (f) => f.records('hipobaria_faenas', 1) },
      { id: 'vigilancia', text: 'Trabajadores en vigilancia de salud', auto: (f) => f.records('vigilancia_salud', 1, (r) => r.data.protocolo === 'Hipobaria') },
      { id: 'charlas', text: 'Charla de mal agudo de montaña en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },

  plaguicidas: {
    module: 'minsal', label: 'Plaguicidas', short: 'Exposición ocupacional a plaguicidas', icon: '🧪', color: '#3e9a8a',
    norma: 'Protocolo de vigilancia de trabajadores expuestos a plaguicidas (MINSAL), DS 594 y Ley 20.308.',
    que: 'Aplicar, preparar o reingresar a zonas tratadas con plaguicidas expone a intoxicaciones agudas y crónicas. Se debe registrar cada aplicación, respetar los periodos de reingreso, usar EPP adecuado y vigilar la salud de los expuestos.',
    questions: [
      { id: 'aplica', text: '¿La empresa aplica, prepara o almacena plaguicidas (incluye control de plagas propio)?' },
      { id: 'reingreso', text: '¿Hay trabajadores que ingresan a zonas recién tratadas con plaguicidas?' },
    ],
    obligaciones: [
      'Registrar cada **aplicación**: producto, categoría toxicológica, área y periodo de reingreso.',
      '**Señalizar** y avisar a los trabajadores antes de aplicar; respetar el periodo de reingreso.',
      'EPP según la hoja de seguridad y bodega de plaguicidas autorizada.',
      'Vigilancia de salud de los expuestos y notificación de intoxicaciones (REVEP).',
    ],
    iso: [['6.1.2', 'Agente químico identificado'], ['8.1', 'Control operacional de aplicaciones'], ['8.2', 'Respuesta ante intoxicaciones']],
    templates: ['plaguicidas_procedimiento'], registers: ['plaguicidas_aplicaciones', 'vigilancia_salud'], talks: ['talk_plaguicidas_1'],
    legal: [{ norma: 'Protocolo de plaguicidas (MINSAL), DS 594 y Ley 20.308', articulo: 'Ley 20.308 sobre protección de trabajadores en el uso de productos fitosanitarios', requisito: 'Registro de aplicaciones, aviso y periodo de reingreso, EPP y vigilancia de salud de expuestos.', aplica: 'Aplicación de plaguicidas', normas: ['45001', '14001'] }],
    steps: [
      { id: 'documento', text: 'Procedimiento de aplicación de plaguicidas aprobado', auto: (f) => f.doc('plaguicidas_procedimiento') },
      { id: 'registro', text: 'Aplicaciones registradas', auto: (f) => f.records('plaguicidas_aplicaciones', 1) },
      { id: 'aviso', text: 'Todas las aplicaciones avisadas a los trabajadores', auto: (f) => f.noWarnings('plaguicidas_aplicaciones') },
      { id: 'charlas', text: 'Charla de manejo seguro de plaguicidas en los últimos 12 meses', auto: (f) => f.talksDone(365) },
    ],
  },
};

export const PROGRAM_KEYS = Object.keys(PROGRAMS);
export const PROGRAM_LABELS = ['General', ...PROGRAM_KEYS.map((k) => PROGRAMS[k].label)];
export const programByLabel = (label) => PROGRAM_KEYS.find((k) => PROGRAMS[k].label === label) ?? null;
export { daysBetween };
