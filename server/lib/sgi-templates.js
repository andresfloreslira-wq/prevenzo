import { PROGRAM_TEMPLATES } from './program-templates.js';
// Plantillas editables de documentos del SGI. Formato de texto simple:
// "# " título, "## " subtítulo, "- " viñeta, línea en blanco = párrafo nuevo.
// Variables: {{empresa}}, {{alcance}}, {{fecha}}.

export const DOC_KINDS = {
  politica: { label: 'Política', prefix: 'POL' },
  manual: { label: 'Manual', prefix: 'MAN' },
  procedimiento: { label: 'Procedimiento', prefix: 'PRO' },
  instructivo: { label: 'Instructivo', prefix: 'INS' },
  plan: { label: 'Plan o programa', prefix: 'PLA' },
  formato: { label: 'Formato o registro', prefix: 'FOR' },
  material: { label: 'Material de apoyo y charlas', prefix: 'MAT' },
  otro: { label: 'Otro documento', prefix: 'DOC' },
};

const responsables = `## Responsabilidades
- Gerencia: aprobar este documento y asignar los recursos necesarios.
- Encargado del SGI: mantenerlo actualizado y verificar su cumplimiento.
- Supervisores y jefaturas: aplicarlo en sus áreas y reportar desviaciones.
- Trabajadores: cumplirlo y proponer mejoras.`;

const registros = (list) => `## Registros asociados\n${list.map((x) => `- ${x}`).join('\n')}`;

export const TEMPLATES = [
  {
    key: 'politica', kind: 'politica', code: 'POL-01', title: 'Política del sistema de gestión integrado', clauses: ['5.2'], norms: ['9001', '14001', '45001'],
    why: 'Las tres normas exigen una política aprobada por la alta dirección, comunicada y disponible. Es lo primero que lee el auditor.',
    content: `# Política del sistema de gestión integrado

{{empresa}} presta sus servicios con el compromiso de entregar calidad a sus clientes, cuidar la vida y la salud de las personas y proteger el medio ambiente. Para ello, la dirección se compromete a:

- Proporcionar condiciones de trabajo seguras y saludables para prevenir lesiones y deterioro de la salud, eliminando los peligros y reduciendo los riesgos.
- Satisfacer los requisitos de nuestros clientes y mejorar su satisfacción.
- Proteger el medio ambiente, incluida la prevención de la contaminación, el uso eficiente de recursos y el manejo responsable de residuos.
- Cumplir los requisitos legales y otros requisitos que la empresa suscriba.
- Consultar y promover la participación de los trabajadores y de sus representantes.
- Establecer objetivos medibles y revisarlos periódicamente.
- Mejorar continuamente el sistema de gestión integrado y su desempeño.

Esta política se aplica a: {{alcance}}

Se comunica a todos los trabajadores y contratistas, está disponible para las partes interesadas y se revisa al menos una vez al año.

Fecha: {{fecha}}

Firma: ______________________ Gerente General`,
  },
  {
    key: 'alcance', kind: 'manual', code: 'MAN-01', title: 'Alcance y mapa de procesos del SGI', clauses: ['4.3', '4.4'], norms: ['9001', '14001', '45001'],
    why: 'El alcance debe estar documentado (4.3) y los procesos del sistema definidos con sus interacciones (4.4).',
    content: `# Alcance y mapa de procesos del SGI

## Alcance
El sistema de gestión integrado de {{empresa}} se aplica a: {{alcance}}

## Normas de referencia
- ISO 9001:2015 Sistemas de gestión de la calidad.
- ISO 14001:2015 Sistemas de gestión ambiental.
- ISO 45001:2018 Sistemas de gestión de la seguridad y salud en el trabajo.

## Exclusiones (solo ISO 9001)
Indicar requisitos que no aplican y su justificación (por ejemplo, 8.3 Diseño, si la empresa no diseña).

## Mapa de procesos
- Procesos estratégicos: planificación y revisión por la dirección; gestión del SGI.
- Procesos operativos: comercial y contratos; planificación de obras; ejecución de servicios; entrega y cierre.
- Procesos de apoyo: personas y competencias; compras y proveedores; mantención de equipos; prevención de riesgos; gestión ambiental; información documentada.

## Interacción
Cada proceso tiene un responsable, entradas, salidas e indicadores definidos en su ficha de proceso.`,
  },
  {
    key: 'control_documentos', kind: 'procedimiento', code: 'PRO-01', title: 'Control de la información documentada', clauses: ['7.5'], norms: ['9001', '14001', '45001'],
    why: 'La cláusula 7.5 exige controlar la creación, aprobación, distribución, versiones y conservación de los documentos y registros.',
    content: `# Control de la información documentada

## Objetivo
Asegurar que los documentos del SGI estén aprobados, vigentes, disponibles y protegidos, y que los registros se conserven.

## Alcance
Todos los documentos y registros del sistema de gestión integrado de {{empresa}}.

## Desarrollo
- Codificación: POL (políticas), MAN (manuales), PRO (procedimientos), INS (instructivos), PLA (planes), FOR (formatos), seguido de un número correlativo.
- Elaboración: el responsable del proceso redacta en Prevenzo (estado borrador).
- Revisión y aprobación: el encargado del SGI revisa y la gerencia aprueba. Al aprobar se genera una nueva versión y se conserva la anterior como histórica.
- Distribución: los documentos vigentes se consultan en Prevenzo y en el repositorio de la empresa. Los trabajadores registran su toma de conocimiento.
- Cambios: todo cambio genera una nueva versión con el motivo del cambio.
- Documentos obsoletos: se marcan como obsoletos y se conservan solo como referencia.
- Documentos externos: leyes, normas y documentos del mandante se identifican en el listado maestro.
- Registros: se conservan al menos 5 años, protegidos contra pérdida y modificaciones no autorizadas.

${responsables}

${registros(['Listado maestro de documentos', 'Historial de versiones', 'Registro de toma de conocimiento'])}`,
  },
  {
    key: 'riesgos_oportunidades', kind: 'procedimiento', code: 'PRO-02', title: 'Contexto, partes interesadas, riesgos y oportunidades', clauses: ['4.1', '4.2', '6.1'], norms: ['9001', '14001', '45001'],
    why: 'Documenta cómo la empresa analiza su contexto y aborda riesgos y oportunidades.',
    content: `# Contexto, partes interesadas, riesgos y oportunidades

## Objetivo
Determinar las cuestiones internas y externas, las necesidades de las partes interesadas y los riesgos y oportunidades del SGI.

## Desarrollo
- Al menos una vez al año, la gerencia y el encargado del SGI actualizan el análisis FODA.
- Se identifican las partes interesadas pertinentes y sus necesidades; las que son obligatorias se agregan a requisitos legales y otros requisitos.
- Cada debilidad y amenaza relevante se evalúa como riesgo; cada fortaleza y oportunidad, como oportunidad.
- Nivel = probabilidad (1 a 5) × impacto (1 a 5). Bajo: hasta 6. Medio: 7 a 14. Alto: 15 o más.
- Los riesgos medios y altos requieren una acción con responsable y plazo.
- La eficacia de las acciones se revisa en la revisión por la dirección.

${responsables}

${registros(['Contexto (FODA)', 'Partes interesadas', 'Riesgos y oportunidades'])}`,
  },
  {
    key: 'iper', kind: 'procedimiento', code: 'PRO-03', title: 'Identificación de peligros y evaluación de riesgos (IPER)', clauses: ['6.1'], norms: ['45001'],
    why: 'ISO 45001 (6.1.2) y el DS 44 exigen un proceso documentado para identificar peligros y evaluar riesgos con participación de los trabajadores.',
    content: `# Identificación de peligros y evaluación de riesgos (IPER)

## Objetivo
Identificar los peligros, evaluar los riesgos de seguridad y salud y definir controles según la jerarquía de controles.

## Desarrollo
- La matriz IPER se elabora por obra o instalación en Prevenzo, con participación de supervisores y trabajadores.
- Se consideran actividades rutinarias y no rutinarias, factores humanos, contratistas, visitas y situaciones de emergencia.
- Valoración: probabilidad (1, 2, 4) × consecuencia (1, 2, 4). Tolerable: hasta 2. Moderado: 4. Importante: 8. Intolerable: 16.
- Jerarquía de controles: eliminación, sustitución, controles de ingeniería, controles administrativos y EPP.
- Los riesgos importantes e intolerables no se ejecutan hasta reducirlos; se evalúa el riesgo residual.
- La matriz se revisa ante accidentes, cambios en los procesos o al menos una vez al año.

${responsables}

${registros(['Matriz IPER', 'Charlas de difusión de riesgos', 'Análisis seguro de trabajo (AST)'])}`,
  },
  {
    key: 'aspectos', kind: 'procedimiento', code: 'PRO-04', title: 'Identificación y evaluación de aspectos ambientales', clauses: ['6.1'], norms: ['14001'],
    why: 'ISO 14001 (6.1.2) exige determinar los aspectos ambientales y los criterios de significancia.',
    content: `# Identificación y evaluación de aspectos ambientales

## Objetivo
Identificar los aspectos ambientales de las actividades y servicios, y determinar cuáles son significativos.

## Desarrollo
- Se revisa cada actividad en condición normal, anormal y de emergencia, con perspectiva de ciclo de vida.
- Significancia = frecuencia (1 a 5) × severidad (1 a 5). Significativo: 12 o más.
- Los aspectos significativos tienen control operacional y se consideran al fijar objetivos ambientales.
- La evaluación se actualiza ante cambios o al menos una vez al año.

${responsables}

${registros(['Registro de aspectos ambientales'])}`,
  },
  {
    key: 'legal', kind: 'procedimiento', code: 'PRO-05', title: 'Identificación y evaluación de requisitos legales', clauses: ['6.1', '9.1'], norms: ['9001', '14001', '45001'],
    why: 'Exigido por ISO 14001 (6.1.3 y 9.1.2) e ISO 45001 (6.1.3 y 9.1.2).',
    content: `# Identificación y evaluación de requisitos legales y otros requisitos

## Objetivo
Identificar, tener acceso y evaluar el cumplimiento de los requisitos legales y otros requisitos aplicables.

## Desarrollo
- El encargado del SGI revisa mensualmente nuevas publicaciones en el Diario Oficial y en www.bcn.cl.
- Cada requisito aplicable se registra indicando qué exige, a qué proceso aplica y la evidencia de cumplimiento.
- El cumplimiento se evalúa al menos una vez al año (Cumple / Cumple parcialmente / No cumple).
- Todo incumplimiento genera una acción con responsable y plazo.
- Se incluyen requisitos de mandantes, contratos y compromisos voluntarios.

${responsables}

${registros(['Matriz de requisitos legales y otros requisitos', 'Evaluación de cumplimiento'])}`,
  },
  {
    key: 'participacion', kind: 'procedimiento', code: 'PRO-06', title: 'Consulta y participación de los trabajadores', clauses: ['5.4'], norms: ['45001'],
    why: 'ISO 45001 (5.4) exige mecanismos de consulta y participación de los trabajadores no directivos.',
    content: `# Consulta y participación de los trabajadores

## Objetivo
Asegurar que los trabajadores participen en el desarrollo, evaluación y mejora del sistema de seguridad y salud.

## Mecanismos
- Comité Paritario de Higiene y Seguridad (cuando corresponda por ley).
- Canal de participación de Prevenzo: enlace o código QR para enviar sugerencias, reportes de peligro y consultas desde el celular, de forma anónima si se desea.
- Charlas diarias y AST con participación de la cuadrilla.
- Consulta en la identificación de peligros, en la definición de controles, de objetivos y en la investigación de incidentes.

## Respuesta
- Toda participación se responde en un máximo de 15 días y se informa al trabajador o en la charla siguiente.
- Se eliminan barreras: tiempo durante la jornada, idioma, anonimato y protección contra represalias.

${responsables}

${registros(['Registro de participación', 'Actas del comité paritario'])}`,
  },
  {
    key: 'competencias', kind: 'procedimiento', code: 'PRO-07', title: 'Competencia, formación y toma de conciencia', clauses: ['7.2', '7.3'], norms: ['9001', '14001', '45001'],
    why: 'Cláusulas 7.2 y 7.3: personal competente y consciente de la política, los riesgos y su contribución.',
    content: `# Competencia, formación y toma de conciencia

## Desarrollo
- Cada cargo crítico tiene definidos sus requisitos de educación, formación y experiencia.
- Todo trabajador nuevo recibe inducción antes de iniciar sus labores (riesgos, política, emergencias, derecho a saber).
- Se elabora un programa anual de capacitación según las brechas detectadas.
- La eficacia de la formación se evalúa (prueba, observación en terreno o desempeño).
- Las charlas de 5 minutos y AST registradas en Prevenzo son evidencia de toma de conciencia.

${responsables}

${registros(['Matriz de competencias', 'Registro de charlas y capacitaciones', 'Inducciones firmadas'])}`,
  },
  {
    key: 'operacional', kind: 'procedimiento', code: 'PRO-08', title: 'Control operacional y trabajos críticos', clauses: ['8.1'], norms: ['9001', '14001', '45001'],
    why: 'Cláusula 8.1: planificar y controlar los procesos operacionales, incluidos los trabajos de alto riesgo.',
    content: `# Control operacional y trabajos críticos

## Desarrollo
- Antes de iniciar cada tarea se realiza charla de 5 minutos o AST.
- Los trabajos críticos requieren permiso de trabajo aprobado en Prevenzo: trabajo en altura, en caliente, espacios confinados, excavaciones, energía eléctrica e izaje.
- Las inspecciones planeadas se programan por obra y sus hallazgos se gestionan hasta el cierre con evidencia.
- Los aspectos ambientales significativos tienen controles en terreno (segregación de residuos, kits antiderrame, humectación).
- Los servicios se verifican antes de su entrega al cliente (liberación del servicio, ISO 9001 8.6).
- Los cambios relevantes se evalúan con el registro de gestión del cambio.

${responsables}

${registros(['Permisos de trabajo', 'Inspecciones y hallazgos', 'Charlas y AST'])}`,
  },
  {
    key: 'emergencias', kind: 'plan', code: 'PLA-01', title: 'Plan de preparación y respuesta ante emergencias', clauses: ['8.2'], norms: ['14001', '45001'],
    why: 'ISO 14001 y 45001 (8.2) exigen planificar la respuesta ante emergencias y probarla periódicamente.',
    content: `# Plan de preparación y respuesta ante emergencias

## Escenarios
- Incendio.
- Sismo.
- Accidente grave o fatal.
- Derrame de sustancias peligrosas.
- Rescate en altura o en espacio confinado.

## Organización
- Jefe de emergencia: supervisor a cargo de la obra.
- Brigada: trabajadores capacitados en primeros auxilios y uso de extintores.
- Comunicaciones: teléfonos de emergencia publicados en cada instalación (ambulancia 131, bomberos 132, carabineros 133 y mutual).

## Accidente grave o fatal
- Suspender de inmediato las faenas afectadas y evacuar si es necesario.
- Notificar de inmediato a la Inspección del Trabajo y a la SEREMI de Salud, y denunciar a la mutual.
- No alterar el lugar del accidente hasta la investigación.

## Simulacros
Al menos un simulacro anual por obra y escenario principal, con registro de tiempos y mejoras.

${registros(['Registro de simulacros', 'Listado de brigadistas', 'Teléfonos de emergencia'])}`,
  },
  {
    key: 'proveedores', kind: 'procedimiento', code: 'PRO-09', title: 'Compras, proveedores y contratistas', clauses: ['8.4', '8.1'], norms: ['9001', '14001', '45001'],
    why: 'ISO 9001 (8.4) e ISO 45001 (8.1.4) exigen controlar a proveedores y contratistas.',
    content: `# Compras, proveedores y contratistas

## Desarrollo
- Los proveedores críticos se seleccionan según criterios de calidad, seguridad y medio ambiente.
- Se evalúan al menos una vez al año con nota de 0 a 100: aprobado desde 80, condicional entre 60 y 79, rechazado bajo 60.
- Los contratistas deben cumplir el reglamento especial de empresas contratistas, acreditar afiliación a mutual y presentar la documentación de sus trabajadores antes de ingresar.
- Se coordina con los contratistas la identificación de peligros y los controles de las tareas compartidas.

${responsables}

${registros(['Evaluación de proveedores', 'Documentación de contratistas'])}`,
  },
  {
    key: 'auditorias', kind: 'procedimiento', code: 'PRO-10', title: 'Auditorías internas', clauses: ['9.2'], norms: ['9001', '14001', '45001'],
    why: 'La cláusula 9.2 exige un programa de auditorías internas con criterios, alcance y auditores objetivos.',
    content: `# Auditorías internas

## Desarrollo
- Se establece un programa anual que cubre todas las cláusulas y procesos del SGI.
- Los auditores tienen formación en las normas y no auditan su propio trabajo.
- Cada auditoría tiene plan (alcance, criterios, fechas), reunión de apertura, evidencia, reunión de cierre e informe.
- Las no conformidades se registran y gestionan según el procedimiento de no conformidades y acciones correctivas.
- Los resultados se informan a la gerencia y son entrada de la revisión por la dirección.

${responsables}

${registros(['Programa de auditorías', 'Informes de auditoría', 'No conformidades'])}`,
  },
  {
    key: 'revision', kind: 'procedimiento', code: 'PRO-11', title: 'Revisión por la dirección', clauses: ['9.3'], norms: ['9001', '14001', '45001'],
    why: 'La cláusula 9.3 exige que la alta dirección revise el sistema a intervalos planificados.',
    content: `# Revisión por la dirección

## Frecuencia
Al menos una vez al año, y antes de la auditoría de certificación.

## Entradas
- Estado de las acciones de revisiones anteriores.
- Cambios en el contexto, partes interesadas, requisitos legales, riesgos y oportunidades.
- Desempeño: objetivos, indicadores de accidentabilidad, satisfacción del cliente, desempeño ambiental, proveedores.
- Resultados de auditorías, no conformidades y acciones correctivas.
- Consulta y participación de los trabajadores; comunicaciones de partes interesadas.
- Adecuación de los recursos y oportunidades de mejora.

## Salidas
Decisiones sobre mejora, cambios en el sistema, recursos y acciones cuando los objetivos no se cumplen.

${registros(['Acta de revisión por la dirección'])}`,
  },
  {
    key: 'nc', kind: 'procedimiento', code: 'PRO-12', title: 'Incidentes, no conformidades y acciones correctivas', clauses: ['10.2'], norms: ['9001', '14001', '45001'],
    why: 'La cláusula 10.2 exige reaccionar ante no conformidades e incidentes, analizar causas y verificar la eficacia de las acciones.',
    content: `# Incidentes, no conformidades y acciones correctivas

## Desarrollo
- Toda no conformidad, accidente o incidente se registra en Prevenzo.
- Corrección: se controla y corrige de inmediato.
- Análisis de causa: 5 porqués o árbol de causas, con participación de los trabajadores involucrados.
- Acción correctiva: actúa sobre la causa raíz, con responsable y plazo.
- Verificación de eficacia: se comprueba que el problema no se repite antes de cerrar.
- Si es necesario, se actualizan la matriz IPER, los aspectos ambientales y los riesgos del SGI.

${responsables}

${registros(['Registro de no conformidades', 'Investigación de accidentes', 'Hallazgos y acciones'])}`,
  },
  {
    key: 'karin', kind: 'procedimiento', code: 'PRO-13', title: 'Protocolo de prevención del acoso laboral, sexual y la violencia en el trabajo', clauses: ['8.1'], norms: ['45001'],
    why: 'Exigido por la Ley 21.643 (Ley Karin). ISO 45001 incluye los riesgos psicosociales. Verifica el texto con tu asesor legal.',
    content: `# Protocolo de prevención del acoso laboral, sexual y la violencia en el trabajo

## Compromiso
{{empresa}} rechaza toda forma de acoso laboral, acoso sexual y violencia en el trabajo, y promueve relaciones de respeto.

## Prevención
- Identificación y evaluación de riesgos psicosociales.
- Capacitación y difusión de este protocolo a todos los trabajadores.
- Canal de denuncias accesible, con resguardo de confidencialidad.

## Denuncia e investigación
- La denuncia puede presentarse ante la empresa o ante la Dirección del Trabajo.
- Se adoptan medidas de resguardo inmediatas para la persona denunciante.
- La investigación se realiza en los plazos que establece la ley, con informe y medidas.

Este protocolo debe revisarse con el asesor legal de la empresa y mantenerse actualizado.

${registros(['Registro de difusión', 'Registro de denuncias (confidencial)'])}`,
  },
];

TEMPLATES.find((x) => x.key === 'karin').program = 'karin';
TEMPLATES.push(...PROGRAM_TEMPLATES);
export const TEMPLATE_KEYS = TEMPLATES.map((x) => x.key);

export function fillTemplate(content, vars) {
  return String(content).replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
}

// Clasificación automática de un documento por su nombre y contenido (sin IA).
const KIND_RULES = [
  [/pol[ií]tica/i, 'politica'], [/\bmanual\b/i, 'manual'], [/instructivo|\bins[-_ ]?\d/i, 'instructivo'],
  [/procedimiento|protocolo|\bpro[-_ ]?\d/i, 'procedimiento'], [/\bplan\b|programa/i, 'plan'],
  [/registro|formato|formulario|check ?list|lista de (chequeo|verificaci)|\bfor[-_ ]?\d|\breg[-_ ]?\d/i, 'formato'],
];
const CLAUSE_RULES = [
  [/revisi[oó]n por la direcci[oó]n/i, '9.3'], [/auditor[ií]a/i, '9.2'], [/no conformidad|acci[oó]n correctiva|investigaci[oó]n de (accidente|incidente)|accidente|incidente/i, '10.2'],
  [/mejora continua/i, '10.3'], [/alcance|mapa de procesos/i, '4.3'], [/contexto|foda|partes interesadas/i, '4.1'],
  [/pol[ií]tica/i, '5.2'], [/roles|responsabilidades|organigrama/i, '5.3'], [/participaci[oó]n|consulta|comit[eé] paritario/i, '5.4'],
  [/requisitos? legal|normativa|matriz legal/i, '6.1'], [/aspectos? ambiental/i, '6.1'], [/\biper\b|peligro|evaluaci[oó]n de riesgo|riesgos y oportunidades/i, '6.1'],
  [/objetivo|metas?\b/i, '6.2'], [/gesti[oó]n del cambio/i, '8.1'], [/competencia|capacitaci[oó]n|formaci[oó]n|inducci[oó]n|entrenamiento/i, '7.2'],
  [/comunicaci[oó]n/i, '7.4'], [/control de documentos|informaci[oó]n documentada|listado maestro/i, '7.5'],
  [/emergencia|evacuaci[oó]n|simulacro|brigada/i, '8.2'], [/proveedor|compras?\b|contratista|subcontrat/i, '8.4'],
  [/satisfacci[oó]n|reclamo|encuesta/i, '9.1'], [/inspecci[oó]n|seguimiento|medici[oó]n|indicador/i, '9.1'],
  [/altura|izaje|caliente|confinado|excavaci|bloqueo|el[eé]ctric|epp|operaci[oó]n|trabajo seguro|ast\b|charla/i, '8.1'],
];

export function classifyDocument(text) {
  const s = String(text ?? '');
  const kind = KIND_RULES.find(([re]) => re.test(s))?.[1] ?? 'otro';
  const clause = CLAUSE_RULES.find(([re]) => re.test(s))?.[1] ?? '7.5';
  return { kind, clauses: [clause] };
}
