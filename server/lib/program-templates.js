// Documentos y charlas de los programas (Ley Karin y protocolos MINSAL). Se agregan a las plantillas del SGI:
// se crean como documentos editables, con versiones, aprobación y descarga/carga en Word.
const resp = `## Responsabilidades
- Gerencia: aprobar el documento y asignar recursos.
- Prevención de riesgos: coordinar con el organismo administrador, registrar y hacer seguimiento.
- Supervisores: aplicar las medidas en terreno y dictar las charlas.
- Trabajadores: cumplir las medidas, usar el EPP y reportar condiciones de riesgo.`;

const doc = (key, kind, code, title, clauses, program, content, why) => ({ key, kind, code, title, clauses, norms: ['45001'], program, why, content });
const talk = (key, code, title, program, content) => ({ key, kind: 'material', code, title, clauses: ['7.3'], norms: ['45001'], program, talk: true, why: 'Material de apoyo para una charla de 5 a 10 minutos. Al dictarla queda registrada con firmas en Charlas y AST.', content });

export const PROGRAM_TEMPLATES = [
  doc('karin_investigacion', 'procedimiento', 'PRO-14', 'Procedimiento de investigación y sanción del acoso y la violencia (Ley Karin)', ['10.2'], 'karin', `# Procedimiento de investigación y sanción del acoso y la violencia

Este procedimiento forma parte del Reglamento Interno de Orden, Higiene y Seguridad de {{empresa}}.

## Recepción de la denuncia
- La denuncia puede presentarse por escrito o verbalmente ante la persona designada; si es verbal, se levanta un acta que firma quien denuncia.
- También puede presentarse directamente ante la Inspección del Trabajo.
- Se entrega a quien denuncia información sobre el procedimiento y los canales de apoyo.

## Medidas de resguardo
- Se adoptan de inmediato, considerando la gravedad de los hechos: separación de espacios físicos, redistribución de la jornada, cambio de funciones o atención psicológica temprana del organismo administrador.

## Aviso a la Inspección del Trabajo
- Dentro de 3 días hábiles de recibida la denuncia, la empresa informa a la Inspección del Trabajo si realizará la investigación o la remitirá.

## Investigación interna
- La realiza una persona capacitada e imparcial, con resguardo de la confidencialidad y la dignidad de las personas.
- Se escucha a ambas partes, que pueden presentar pruebas.
- Plazo máximo: 30 días. El informe final se remite a la Dirección del Trabajo dentro de 2 días hábiles de terminada.

## Medidas y sanciones
- Recibido el pronunciamiento de la Dirección del Trabajo, o vencido su plazo, la empresa aplica las medidas y sanciones dentro del plazo legal.
- Las sanciones posibles son las que establece este reglamento y el Código del Trabajo.

## Prohibición de represalias
Ninguna persona que denuncie o participe como testigo podrá ser objeto de represalias.

Verifica este procedimiento con tu asesor legal y los dictámenes vigentes de la Dirección del Trabajo.`, 'Exigido por la Ley 21.643: debe incorporarse al Reglamento Interno.'),

  doc('karin_canal', 'instructivo', 'INS-01', 'Canales de denuncia y apoyo (Ley Karin)', ['7.4'], 'karin', `# Canales de denuncia y apoyo

En {{empresa}} no se tolera el acoso laboral, el acoso sexual ni la violencia en el trabajo.

## ¿Cómo denunciar?
- Por escrito o verbalmente ante: [nombre y cargo de la persona designada].
- Por correo a: [correo de denuncias].
- Directamente en la Inspección del Trabajo o en www.dt.gob.cl.

## ¿Qué pasa después?
- Se adoptan medidas de resguardo para ti de inmediato.
- Se investiga con confidencialidad en un máximo de 30 días.
- Puedes recibir atención psicológica temprana de [organismo administrador].

## Tus derechos
- Nadie puede tomar represalias contra ti por denunciar o declarar como testigo.
- Tu información se maneja con reserva.

Este instructivo se informa a todos los trabajadores al menos cada seis meses.`, 'Ayuda a cumplir la difusión semestral de canales. Imprímelo como afiche.'),

  doc('prexor_programa', 'plan', 'PLA-02', 'Programa de protección auditiva (PREXOR)', ['8.1', '9.1'], 'prexor', `# Programa de protección auditiva (PREXOR)

## Objetivo
Prevenir la hipoacusia por exposición ocupacional a ruido en {{empresa}}.

## Alcance
Puestos y tareas con exposición a ruido en: {{alcance}}

## Desarrollo
- Identificación de fuentes de ruido y puestos expuestos (catastro de equipos).
- Evaluación cuantitativa por el organismo administrador según el protocolo PREXOR.
- Nivel de acción 82 dB(A): los expuestos ingresan a vigilancia de salud con audiometrías.
- Límite 85 dB(A) en 8 horas: controles de ingeniería (encierros, silenciadores, mantención), controles administrativos (rotación, tiempos de exposición) y protección auditiva certificada.
- Capacitación anual sobre el riesgo y el uso correcto de protectores.
- Reevaluación ante cambios de proceso o según la periodicidad indicada.

${resp}

## Registros
- Evaluaciones de ruido por puesto
- Vigilancia de salud (audiometrías)
- Entrega de protectores auditivos
- Charlas de protección auditiva`, 'Exigido por el protocolo PREXOR para puestos con ruido.'),

  doc('planesi_programa', 'plan', 'PLA-03', 'Programa de control de exposición a sílice (PLANESI)', ['8.1', '9.1'], 'planesi', `# Programa de control de exposición a sílice (PLANESI)

## Objetivo
Prevenir la silicosis controlando la exposición a sílice cristalina respirable.

## Desarrollo
- Catastro de tareas que generan polvo con sílice: corte, perforación, demolición, pulido, arenado.
- Evaluación ambiental por el organismo administrador.
- Controles: corte y perforación en húmedo, aspiración localizada, encierro de procesos, aseo con aspiradora o en húmedo (nunca barrido en seco ni aire comprimido).
- Protección respiratoria certificada con prueba de ajuste y programa de mantención.
- Vigilancia de salud de expuestos con radiografía de tórax según el protocolo.
- Capacitación sobre silicosis y medidas de control.

${resp}

## Registros
- Evaluaciones de sílice por tarea
- Vigilancia de salud
- Entrega y prueba de ajuste de respiradores`, 'Exigido por el protocolo de sílice (PLANESI).'),

  doc('tmert_programa', 'plan', 'PLA-04', 'Programa de prevención de TMERT de extremidades superiores', ['6.1', '8.1'], 'tmert', `# Programa de prevención de TMERT de extremidades superiores

## Desarrollo
- Identificación de puestos con tareas repetitivas, posturas forzadas o uso de fuerza.
- Aplicación de la lista de chequeo del protocolo TMERT-EESS por puesto.
- Puestos en rojo: rediseño, ayudas mecánicas, rotación de tareas y pausas, con reevaluación.
- Puestos en amarillo: evaluación avanzada o seguimiento.
- Programa de pausas activas y capacitación en higiene postural.
- Derivación de trabajadores con síntomas al organismo administrador.

${resp}`, 'Exigido por el protocolo TMERT-EESS.'),

  doc('psicosocial_programa', 'plan', 'PLA-05', 'Plan de gestión de riesgos psicosociales (CEAL-SM)', ['5.4', '6.1', '8.1'], 'psicosocial', `# Plan de gestión de riesgos psicosociales (CEAL-SM)

## Comité de aplicación
Integrado por representantes de la empresa y de los trabajadores (comité paritario y/o sindicato).

## Desarrollo
- Difusión del proceso y sensibilización a los trabajadores.
- Aplicación del cuestionario CEAL-SM por centro de trabajo, con el apoyo del organismo administrador y resguardo de confidencialidad.
- Análisis de resultados por dimensión y definición de medidas de intervención con participación de los trabajadores.
- Ejecución y seguimiento del plan; reevaluación según el nivel de riesgo obtenido.
- Vinculación con el protocolo de prevención de la Ley Karin.

${resp}`, 'Exigido por el protocolo de vigilancia de riesgos psicosociales.'),

  doc('uv_procedimiento', 'procedimiento', 'PRO-15', 'Procedimiento de protección contra radiación UV solar', ['8.1'], 'uv', `# Procedimiento de protección contra radiación UV solar

## Desarrollo
- Identificar a los trabajadores con labores al aire libre.
- Publicar diariamente el índice UV y las medidas recomendadas.
- Entregar bloqueador solar FPS 30 o más, legionario o sombrero de ala ancha, lentes con filtro UV y ropa de manga larga.
- Habilitar zonas de sombra e hidratación; programar las tareas más expuestas fuera de 10:00 a 17:00 horas cuando sea posible.
- Capacitar sobre los efectos de la radiación UV y el autoexamen de piel.

${resp}`, 'Cumple la Ley 20.096 y el DS 594 (art. 109 a y b).'),

  doc('mmc_procedimiento', 'procedimiento', 'PRO-16', 'Procedimiento de manejo manual de carga', ['8.1'], 'mmc', `# Procedimiento de manejo manual de carga

## Desarrollo
- Identificar y evaluar las tareas de manejo manual con la guía técnica del MINSAL.
- Límite: 25 kg por persona; 20 kg para mujeres y menores de 18 años.
- Priorizar ayudas mecánicas: carros, transpaletas, tecles, mesas elevadoras.
- Reducir el peso de los bultos con los proveedores cuando sea posible.
- Capacitar en técnicas seguras: acercar la carga, doblar rodillas, no girar el tronco, pedir ayuda.

${resp}`, 'Exigido por la Ley 20.001, la Ley 20.949 y el DS 63.'),

  doc('hipobaria_programa', 'plan', 'PLA-06', 'Programa de exposición a hipobaria intermitente crónica', ['8.1', '9.1'], 'hipobaria', `# Programa de exposición a hipobaria intermitente crónica

## Desarrollo
- Catastro de faenas sobre 3.000 m s. n. m. y trabajadores expuestos.
- Exámenes de aptitud preocupacional y vigilancia de salud con el organismo administrador.
- Aclimatación, hidratación, descanso y alimentación adecuados; oxigenación cuando corresponda.
- Capacitación sobre síntomas del mal agudo de montaña y actuación ante ellos.

${resp}`, 'Exigido por la guía técnica de hipobaria del MINSAL.'),

  doc('plaguicidas_procedimiento', 'procedimiento', 'PRO-17', 'Procedimiento de aplicación segura de plaguicidas', ['8.1', '8.2'], 'plaguicidas', `# Procedimiento de aplicación segura de plaguicidas

## Desarrollo
- Solo aplica personal capacitado, con EPP según la hoja de seguridad.
- Antes de aplicar: avisar a los trabajadores y señalizar el área.
- Registrar cada aplicación: producto, ingrediente activo, categoría, área y periodo de reingreso.
- Respetar el periodo de reingreso indicado en la etiqueta.
- Almacenar en bodega autorizada, con hojas de seguridad disponibles.
- Ante una intoxicación: atención inmediata, aviso al organismo administrador y notificación según corresponda.

${resp}`, 'Exigido por el protocolo de plaguicidas y la Ley 20.308.'),

  talk('talk_karin_1', 'MAT-01', 'Charla: ¿Qué es la Ley Karin?', 'karin', `# ¿Qué es la Ley Karin?

**Duración:** 10 minutos · **Dirigida a:** todos los trabajadores

## Mensajes clave
- La Ley 21.643 protege a todas las personas del acoso laboral, el acoso sexual y la violencia en el trabajo.
- **Acoso laboral:** agresión u hostigamiento, incluso en una sola ocasión, que menoscaba, maltrata o humilla.
- **Acoso sexual:** requerimientos de carácter sexual no consentidos.
- **Violencia en el trabajo:** agresiones de clientes, proveedores o público.
- Puedes denunciar por escrito o verbalmente ante [persona designada], o en la Inspección del Trabajo.
- Nadie puede tomar represalias por denunciar o ser testigo.

## Pregunta al grupo
¿Qué harías si ves a un compañero recibir burlas constantes de otro?

## Compromiso
Tratarnos con respeto y no quedarnos callados ante el acoso.`),

  talk('talk_karin_2', 'MAT-02', 'Charla: Buen trato y cómo actuar ante el acoso', 'karin', `# Buen trato y cómo actuar ante el acoso

**Duración:** 5 minutos · **Dirigida a:** cuadrillas y jefaturas

## Mensajes clave
- Las bromas pesadas, apodos ofensivos y gritos no son "parte de la pega".
- Las jefaturas deben dar el ejemplo y detener cualquier maltrato.
- Si alguien te cuenta que vive acoso: escúchalo, no lo juzgues e infórmale los canales de denuncia.
- La empresa adopta medidas de resguardo de inmediato y ofrece apoyo psicológico.

## Pregunta al grupo
¿Qué podemos cambiar en nuestra obra para que todos se sientan respetados?`),

  talk('talk_prexor_1', 'MAT-03', 'Charla: El ruido daña tu audición', 'prexor', `# El ruido daña tu audición

**Duración:** 5 minutos · **Dirigida a:** trabajadores de puestos con ruido

## Mensajes clave
- La pérdida auditiva por ruido es permanente y avanza sin dolor.
- Si tienes que gritar para hablar a un metro, el ruido es peligroso.
- Usa el protector auditivo **todo el tiempo** que estés en la zona de ruido: sacarlo unos minutos reduce mucho su protección.
- Asiste a tus audiometrías: detectan el daño a tiempo.

## Pregunta al grupo
¿En qué tareas de hoy necesitamos protección auditiva?`),

  talk('talk_prexor_2', 'MAT-04', 'Charla: Uso correcto de protectores auditivos', 'prexor', `# Uso correcto de protectores auditivos

**Duración:** 5 minutos

## Mensajes clave
- Tapones: enróllalos, tira la oreja hacia arriba y atrás, insértalos y sostenlos 20 segundos.
- Fonos: que cubran toda la oreja, sin pelo, lentes gruesos ni gorros bajo las copas.
- Revisa que estén limpios y sin daños; pide recambio si no sellan.
- Guárdalos en su estuche.

## Práctica
Cada uno se coloca su protector y el supervisor revisa el ajuste.`),

  talk('talk_planesi_1', 'MAT-05', 'Charla: Silicosis, el polvo que no se ve', 'planesi', `# Silicosis: el polvo que no se ve

**Duración:** 5 minutos

## Mensajes clave
- Al cortar o perforar hormigón, ladrillo o roca se libera polvo de sílice que daña los pulmones para siempre.
- Corta y perfora **en húmedo** o con aspiración.
- Nunca barras en seco ni limpies la ropa con aire comprimido.
- Usa el respirador indicado y bien ajustado (sin barba en la zona de sello).
- Asiste a tus controles de salud.

## Compromiso
Hoy cortamos en húmedo y con respirador.`),

  talk('talk_tmert_1', 'MAT-06', 'Charla: Pausas activas y cuidado de manos y hombros', 'tmert', `# Pausas activas y cuidado de manos y hombros

**Duración:** 5 minutos

## Mensajes clave
- Los movimientos repetitivos y las posturas forzadas lesionan muñecas, codos y hombros.
- Haz las pausas activas: estira manos, muñecas y hombros cada hora.
- Mantén las muñecas rectas y trabaja a la altura de los codos.
- Avisa si sientes hormigueo, dolor o pérdida de fuerza.

## Práctica
Realizamos juntos 3 minutos de ejercicios de pausa activa.`),

  talk('talk_psico_1', 'MAT-07', 'Charla: Salud mental en el trabajo', 'psicosocial', `# Salud mental en el trabajo

**Duración:** 5 minutos

## Mensajes clave
- La carga de trabajo, la falta de apoyo o los conflictos afectan la salud igual que un riesgo físico.
- La empresa evaluará estos riesgos con el cuestionario CEAL-SM: es anónimo y tu opinión cuenta.
- Pedir ayuda es una muestra de fortaleza: puedes acudir a tu jefatura, al comité paritario o al organismo administrador.

## Pregunta al grupo
¿Qué nos ayudaría a trabajar con menos estrés?`),

  talk('talk_uv_1', 'MAT-08', 'Charla: Protégete del sol', 'uv', `# Protégete del sol

**Duración:** 5 minutos

## Mensajes clave
- Entre las 10:00 y las 17:00 la radiación UV es más intensa, incluso con nubes.
- Aplica bloqueador 30 minutos antes de exponerte y cada 2 a 3 horas.
- Usa legionario, lentes con filtro UV y manga larga.
- Hidrátate y descansa a la sombra.
- Revisa tu piel: consulta si un lunar cambia de forma o color.

## Dato del día
Índice UV de hoy: ____ (publicado en el diario mural).`),

  talk('talk_mmc_1', 'MAT-09', 'Charla: Levanta carga sin dañar tu espalda', 'mmc', `# Levanta carga sin dañar tu espalda

**Duración:** 5 minutos

## Mensajes clave
- Límite legal: 25 kg por persona (20 kg para mujeres y menores de 18 años).
- Usa carros, transpaletas o tecles siempre que puedas.
- Acerca la carga al cuerpo, dobla las rodillas y no gires el tronco.
- Si la carga es pesada o incómoda, pide ayuda.

## Práctica
Demostración de levantamiento correcto con una caja.`),

  talk('talk_hipobaria_1', 'MAT-10', 'Charla: Trabajo en gran altitud', 'hipobaria', `# Trabajo en gran altitud

**Duración:** 5 minutos

## Mensajes clave
- Sobre 3.000 m hay menos oxígeno: el cuerpo necesita aclimatarse.
- Síntomas de alerta: dolor de cabeza, náuseas, mareo, falta de aire, insomnio.
- Hidrátate, come liviano, evita el alcohol y descansa.
- Si tienes síntomas, avisa de inmediato a tu supervisor.`),

  talk('talk_plaguicidas_1', 'MAT-11', 'Charla: Manejo seguro de plaguicidas', 'plaguicidas', `# Manejo seguro de plaguicidas

**Duración:** 5 minutos

## Mensajes clave
- Lee la etiqueta: indica la categoría de peligro, el EPP y el periodo de reingreso.
- No entres a un área señalizada antes del tiempo de reingreso.
- Usa el EPP completo y lávate antes de comer o fumar.
- Síntomas de intoxicación: mareo, náuseas, sudoración, visión borrosa: avisa de inmediato.`),

  // ───────────── DS 44 y Comité Paritario ─────────────
  doc('ds44_programa', 'plan', 'PLA-07', 'Programa de trabajo preventivo (DS 44)', ['6.1', '6.2'], 'ds44', `# Programa de trabajo preventivo

Empresa: {{empresa}} · Fecha de elaboración: {{fecha}}

Este programa se elabora a partir de la matriz de identificación de peligros y evaluación de riesgos (MIPER), **dentro de 30 días corridos** desde su elaboración o actualización (DS 44, art. 8). Lo aprueba el representante legal y se entrega copia al Comité Paritario o al Delegado de SST.

## Objetivo
Eliminar o controlar los riesgos identificados en la matriz, con medidas, plazos y responsables, siguiendo la jerarquía de controles.

## Jerarquía de controles (art. 9)
- 1. Eliminar el peligro.
- 2. Controles de ingeniería (aislar, proteger, ventilar, encerrar).
- 3. Medidas administrativas u organizacionales (procedimientos, rotación, señalización, capacitación).
- 4. Elementos de protección personal, certificados y gratuitos.

## Actividades del programa
- **Matriz de riesgos**: revisión anual y tras cada accidente, enfermedad profesional o riesgo grave e inminente. Responsable: Prevención de riesgos. Plazo: [fecha].
- **Información de riesgos** a cada persona al ingresar y ante cambios. Responsable: Jefaturas. Plazo: permanente.
- **Capacitación** de al menos 8 horas (periodicidad máxima 2 años) y capacitación anual de EPP de 1 hora. Responsable: Prevención. Plazo: [fecha].
- **Inspecciones planificadas** de las áreas críticas. Responsable: Supervisores. Frecuencia: [semanal / mensual].
- **Simulacro** del plan de emergencia, al menos una vez al año. Responsable: Prevención. Plazo: [fecha].
- **Protocolos MINSAL** que apliquen (ruido, sílice, TMERT, psicosocial, UV, manejo manual): evaluación y vigilancia con el organismo administrador.
- **Comité Paritario o Delegado de SST**: participación en la matriz, el programa y la investigación de accidentes.

## Seguimiento y evaluación
- Avance revisado mensualmente en la sesión del Comité Paritario.
- **Evaluación anual** del cumplimiento del programa (art. 14) y actualización.
- Indicadores: % de actividades cumplidas, tasa de accidentabilidad, tasa de siniestralidad, días perdidos.

## Aprobación
Representante legal: ______________________ Firma: __________ Fecha: ________

Copia entregada al Comité Paritario / Delegado de SST el: ________`, 'Exigido por el DS 44 (art. 8): medidas, plazos y responsables a partir de la matriz de riesgos.'),

  doc('ds44_info_riesgos', 'instructivo', 'INS-02', 'Información de los riesgos laborales (derecho a saber)', ['7.3', '7.4'], 'ds44', `# Información de los riesgos laborales

Empresa: {{empresa}}

Antes de iniciar sus labores, y cada vez que cambien las condiciones, cada persona recibe esta información (DS 44, art. 15). Se deja constancia con su firma.

## Lugar de trabajo
- Obra o faena: ____________________ · Cargo: ____________________
- Condiciones del lugar: accesos, vías de evacuación, zonas de seguridad, baños y comedor.

## Peligros y riesgos del puesto
- Peligro: ____________ · Riesgo: ____________ · Medida preventiva: ____________
- Peligro: ____________ · Riesgo: ____________ · Medida preventiva: ____________
- Peligro: ____________ · Riesgo: ____________ · Medida preventiva: ____________

## Procedimientos de trabajo seguro
- Procedimientos que aplican al cargo y dónde consultarlos.
- Elementos de protección personal que se entregan y cómo usarlos.

## Emergencias
- Qué hacer ante incendio, sismo, derrame o accidente.
- Teléfonos: organismo administrador ________, emergencias 131 / 132 / 133.
- **Derecho a detener el trabajo** ante un riesgo grave e inminente (art. 184 bis del Código del Trabajo), avisando de inmediato a la jefatura.

## Sustancias peligrosas
- Productos que se usan, sus hojas de datos de seguridad y dónde están.

## Constancia
Declaro haber recibido y comprendido esta información.

Nombre: ______________________ RUT: ____________ Firma: __________ Fecha: ________`, 'Reemplaza la antigua ODI: el DS 44 exige informar los riesgos antes de iniciar labores.'),

  doc('ds44_riesgo_grave', 'procedimiento', 'PRO-18', 'Procedimiento ante riesgo grave e inminente', ['8.1', '8.2'], 'ds44', `# Procedimiento ante riesgo grave e inminente

Empresa: {{empresa}}

## Objetivo
Asegurar que cualquier persona pueda **interrumpir sus labores y abandonar el lugar** cuando exista un riesgo grave e inminente para su vida o salud, sin sufrir represalias (DS 44, art. 18, y Código del Trabajo, art. 184 bis).

## Qué es un riesgo grave e inminente
Una situación que puede causar un accidente grave o la muerte de forma inmediata: derrumbe, incendio, escape de gas, falla de un sistema de protección contra caídas, atmósfera peligrosa, entre otros.

## Qué hacer
- Detener la tarea y alejarse del peligro, ayudando a evacuar a quienes estén cerca.
- Avisar de inmediato a la jefatura directa y a Prevención de riesgos.
- No volver a la tarea hasta que se controle el riesgo y se autorice el reingreso.

## Qué hace la empresa
- Informa a las personas afectadas sobre el riesgo y las medidas.
- Adopta medidas para suspender las faenas y evacuar si corresponde.
- Investiga la situación con el Comité Paritario o el Delegado de SST y revisa la matriz y el plan de emergencia.
- Registra el evento en Prevenzo (Hallazgos) y hace seguimiento de las acciones.

## Rol del Comité Paritario
Si el Comité detecta un riesgo grave e inminente, lo informa a la empresa para que actúe, e informa a los trabajadores sobre sus derechos (DS 44, art. 47).

## Prohibición de represalias
Ninguna persona puede ser sancionada por ejercer este derecho de buena fe.`, 'Exigido por el DS 44 (art. 18) y el art. 184 bis del Código del Trabajo.'),

  doc('cphs_reglamento', 'procedimiento', 'PRO-19', 'Reglamento de funcionamiento del Comité Paritario', ['5.4'], 'ds44', `# Reglamento de funcionamiento del Comité Paritario de Higiene y Seguridad

Empresa: {{empresa}}

## Constitución
- 3 representantes de la empresa y 3 representantes de los trabajadores, cada uno con su suplente (DS 44, art. 25).
- En la primera sesión se eligen presidente y secretario (art. 41). Si existe Departamento de Prevención, su jefe integra el comité sin voto (art. 38).
- El acta de constitución se registra en el sitio web de la Dirección del Trabajo dentro de 15 días hábiles desde la elección (art. 36).

## Sesiones
- Ordinarias: una vez al mes, en día y hora fijados (art. 39).
- Extraordinarias: a petición conjunta de un representante de cada parte, y siempre después de un accidente grave o fatal o ante un riesgo grave e inminente.
- Pueden realizarse en forma presencial o remota.
- Quórum: al menos un representante de la empresa y uno de los trabajadores (art. 40).
- Acuerdos por simple mayoría; si hay empate, se pide resolver al organismo administrador (art. 42).
- De cada sesión se levanta un acta con asistentes, temas tratados, acuerdos, responsables y plazos.

## Funciones (art. 47)
- Asesorar e instruir sobre el uso correcto de los elementos de protección.
- Vigilar el cumplimiento de las medidas de prevención.
- Investigar las causas de los accidentes y enfermedades profesionales.
- Decidir si un accidente o enfermedad se debió a negligencia inexcusable.
- Indicar la adopción de medidas de higiene y seguridad.
- Promover la capacitación de los trabajadores.
- Participar en la elaboración de la matriz y del programa de trabajo preventivo.
- Informar a la empresa los riesgos graves e inminentes que detecte.

## Duración y reemplazos
- Los miembros duran 2 años y pueden ser reelegidos (art. 43).
- Cesan al dejar de trabajar en la empresa o al faltar a 2 sesiones consecutivas sin causa justificada (art. 44). Los suplentes reemplazan a los titulares (art. 45).

## Facilidades
La empresa otorga el tiempo y los medios para el funcionamiento del comité (art. 37).`, 'Ordena cómo funciona el comité: sesiones, quórum, acuerdos y funciones del DS 44.'),

  doc('cphs_programa', 'plan', 'PLA-08', 'Programa de trabajo anual del Comité Paritario', ['5.4', '6.2'], 'ds44', `# Programa de trabajo anual del Comité Paritario

Empresa: {{empresa}} · Periodo: ____________

## Objetivos del año
- Reducir la tasa de accidentabilidad a ___ %.
- Cumplir el 100% de las sesiones mensuales y el 90% de los acuerdos en plazo.
- Participar en la revisión anual de la matriz de riesgos y del programa preventivo.

## Actividades
- **Sesión ordinaria mensual** con acta. Responsable: Presidente. Mes: todos.
- **Inspección planeada** de áreas críticas por miembros del comité. Responsable: comité. Frecuencia: mensual.
- **Investigación de accidentes** con la metodología del organismo administrador. Responsable: comité. Plazo: dentro de la semana del accidente.
- **Campaña de difusión** (uso de EPP, orden y aseo, riesgos de la temporada). Responsable: comité. Trimestral.
- **Capacitación**: curso de orientación para miembros nuevos (primer semestre) y curso de 20 horas para al menos un representante de cada parte.
- **Revisión de la matriz y del programa preventivo** junto a Prevención. Anual.
- **Simulacro de emergencia** con observación del comité. Anual.
- **Reconocimiento** a la conducta segura. Semestral.

## Seguimiento
Avance revisado en cada sesión. Los acuerdos quedan en Prevenzo con responsable, plazo y estado.`, 'Planifica el trabajo del comité y facilita mostrar su gestión a la Inspección del Trabajo.'),

  doc('cphs_eleccion', 'procedimiento', 'PRO-20', 'Procedimiento de elección de representantes de los trabajadores', ['5.4'], 'ds44', `# Procedimiento de elección de representantes de los trabajadores

Empresa: {{empresa}}

## Convocatoria
- La convoca el presidente del comité saliente con **al menos 15 días** de anticipación (DS 44, art. 27). Si no hay comité, puede convocarla el presidente del sindicato o el trabajador más antiguo.
- La elección se realiza **al menos 5 días antes** del término del comité vigente (art. 28). Si es una primera elección, no antes de 15 ni después de 20 días desde la convocatoria.
- La convocatoria se publica en lugares visibles y se envía por los medios habituales.

## Candidatos (art. 32)
- Tener más de 18 años, saber leer y escribir.
- Trabajar en la empresa con al menos un año de antigüedad (salvo que más del 50% tenga menos de un año).
- Acreditar el curso de orientación del organismo administrador o al menos un año en el Departamento de Prevención; quien no lo tenga lo realiza en el primer semestre.

## Votación
- Secreta y directa. Votan todos los trabajadores de la entidad.
- Puede ser presencial o por medios electrónicos que garanticen anonimato, seguridad, transparencia, integridad y posibilidad de auditoría. Prevenzo usa credenciales personales con código o mesa de votación: el voto se guarda separado de la identidad de quien votó.
- Los teletrabajadores votan en el comité del lugar más cercano.

## Escrutinio (art. 29)
- Titulares: las 3 más altas mayorías. Suplentes: las 3 siguientes.
- Si entre los titulares no queda una mujer o un hombre, se incorpora como titular la persona más votada del sexo faltante.
- Empates: se resuelven por sorteo.

## Acta y registro
- El acta de elección indica la forma de votación, el número de votantes y los resultados; se entrega copia a la empresa de inmediato (art. 33).
- Los titulares designan al representante aforado y lo informan a la empresa a más tardar el día hábil siguiente.
- El acta de constitución se registra en el sitio web de la Dirección del Trabajo dentro de 15 días hábiles (art. 36).
- Reclamos: ante el Inspector del Trabajo (art. 34).`, 'Paso a paso de la elección conforme al DS 44, alineado con la votación online de Prevenzo.'),

  talk('talk_ds44_1', 'MAT-12', 'Charla: tu derecho a saber los riesgos de tu trabajo', 'ds44', `# Tu derecho a saber los riesgos de tu trabajo

## Mensaje clave
Antes de empezar cualquier tarea tienes derecho a conocer sus riesgos, cómo controlarlos y qué hacer en una emergencia (DS 44).

## Qué debes saber de tu puesto
- Los peligros principales y cómo pueden dañarte.
- Las medidas de control que existen y por qué no se deben saltar.
- El EPP que te corresponde y cómo usarlo.
- Dónde están las vías de evacuación y la zona de seguridad.

## Pregunta al grupo
¿Cuál es el riesgo más alto de tu tarea de hoy y cuál es su control?

## Compromiso
Si algo cambió o no lo tienes claro, pregunta antes de empezar.`),

  talk('talk_ds44_2', 'MAT-13', 'Charla: riesgo grave e inminente, detente y avisa', 'ds44', `# Riesgo grave e inminente: detente y avisa

## Mensaje clave
Si ves un peligro que puede causar un accidente grave en cualquier momento, tienes derecho a detener el trabajo y salir del lugar, sin represalias (art. 184 bis del Código del Trabajo).

## Ejemplos
- Talud o excavación con grietas o desprendimientos.
- Olor a gas o humo.
- Línea de vida o andamio dañado.
- Equipo sin protección o con falla de frenos.

## Qué hacer
- Detente, aléjate y avisa a tu jefatura y a prevención.
- Ayuda a evacuar a quienes estén cerca.
- No vuelvas hasta que se autorice el reingreso.

## Compromiso
Nadie hace una tarea con riesgo grave sin control.`),

  talk('talk_cphs_1', 'MAT-14', 'Charla: qué hace el Comité Paritario y cómo votar', 'ds44', `# El Comité Paritario: qué hace y cómo votar

## Mensaje clave
El Comité Paritario es la voz de todos en seguridad: 3 representantes de la empresa y 3 de los trabajadores que vigilan, investigan accidentes y proponen mejoras.

## Qué hace
- Revisa que se cumplan las medidas de prevención y el uso del EPP.
- Investiga los accidentes y propone medidas.
- Participa en la matriz de riesgos y el programa preventivo.
- Avisa a la empresa cuando detecta un riesgo grave e inminente.

## Cómo votar en Prevenzo
- Recibirás una credencial con tu código y un QR, o votarás en la mesa con tu carnet.
- Escanea el QR, ingresa tu RUT y elige a tu candidato.
- El voto es secreto: el sistema registra que votaste, pero no por quién.

## Compromiso
Vota y acércate a tus representantes con tus ideas y preocupaciones.`),
];
