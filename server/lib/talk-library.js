// Biblioteca de charlas de 5 minutos por rubro, listas para dictar y registrar con firma.
// Contenido referencial: el prevencionista lo adapta a la realidad de cada faena.
export const RUBROS = {
  construccion: 'Construcción', mineria: 'Minería', industrial: 'Industria y manufactura', electrico: 'Eléctrico y mantención',
  agricola: 'Agrícola y forestal', transporte: 'Transporte y logística', servicios: 'Oficinas, comercio y servicios', general: 'Todos los rubros',
};

const T = (rubro, topic, objective, points, questions) => ({ rubro, topic, objective, points, questions });

export const TALKS = [
  T('construccion', 'Trabajo en altura y uso de arnés', 'Prevenir caídas de distinto nivel, primera causa de accidentes graves en construcción.', [
    'Todo trabajo sobre 1,8 m requiere protección contra caídas y permiso cuando corresponda.',
    'Revisa el arnés antes de usarlo: costuras, argollas, hebillas y etiqueta vigente.',
    'Ancla siempre a un punto resistente, por sobre el nivel de tu espalda.',
    'Andamios armados, nivelados, con barandas, rodapiés y tarjeta verde.',
    'Nunca subas con herramientas en las manos: usa bolso o cuerda de izaje.'], ['¿Dónde está el punto de anclaje en tu tarea de hoy?', '¿Qué haces si el andamio tiene tarjeta roja?']),
  T('construccion', 'Excavaciones y zanjas', 'Evitar derrumbes y atrapamientos en excavaciones.', [
    'Sobre 1,5 m de profundidad la excavación debe tener entibación o talud seguro.',
    'Deja el material extraído a más de 60 cm del borde.',
    'Usa escalas para entrar y salir cada 15 m de zanja.',
    'Señaliza y cerca el perímetro, sobre todo de noche.',
    'Ante grietas, filtraciones o desprendimientos: sal de inmediato y avisa.'], ['¿Qué señales anuncian un derrumbe?', '¿Cuántos metros debe haber entre el acopio y el borde?']),
  T('construccion', 'Orden y aseo en la obra', 'Reducir caídas al mismo nivel, cortes y golpes por materiales sueltos.', [
    'Un lugar de trabajo ordenado previene la mayoría de las caídas al mismo nivel.',
    'Retira clavos, despuntes y escombros al terminar cada tarea.',
    'Mantén despejadas las vías de circulación y las salidas de emergencia.',
    'Apila materiales estables y a una altura segura.'], ['¿Qué tarea de hoy deja más desechos?', '¿Dónde se depositan los residuos en esta obra?']),
  T('mineria', 'Fatiga y somnolencia', 'Reconocer la fatiga como riesgo crítico en turnos largos.', [
    'Dormir menos de 6 horas multiplica el riesgo de accidente.',
    'Señales: bostezos, ojos pesados, microsueños, errores frecuentes.',
    'Avisa a tu supervisor si no estás en condiciones: es una conducta segura, no una falta.',
    'Hidrátate y usa las pausas activas del turno.',
    'Nunca conduzcas con sueño: detente en un lugar seguro.'], ['¿Cuántas horas dormiste antes de este turno?', '¿Qué haces si un compañero se ve fatigado?']),
  T('mineria', 'Aislamiento y bloqueo de energías', 'Evitar la puesta en marcha inesperada de equipos durante mantención.', [
    'Toda intervención requiere identificar todas las energías: eléctrica, hidráulica, neumática, mecánica.',
    'Cada trabajador pone su propio candado y tarjeta.',
    'Verifica energía cero antes de intervenir (prueba de arranque).',
    'Solo quien puso el candado lo retira.'], ['¿Qué energías tiene el equipo que vas a intervenir?', '¿Por qué cada uno debe tener su candado?']),
  T('mineria', 'Interacción equipo–persona', 'Prevenir atropellos y aplastamientos con equipos móviles.', [
    'Mantén contacto visual con el operador antes de acercarte.',
    'Respeta las zonas de exclusión y los puntos ciegos.',
    'Usa ropa de alta visibilidad y radio cuando corresponda.',
    'Nunca camines detrás de un equipo en retroceso.'], ['¿Dónde están los puntos ciegos del camión?', '¿Cuál es la señal acordada con el operador?']),
  T('industrial', 'Protección de máquinas', 'Evitar atrapamientos y amputaciones en equipos con partes móviles.', [
    'Nunca retires ni anules las protecciones de una máquina.',
    'No uses ropa suelta, joyas ni pelo largo suelto cerca de partes rotatorias.',
    'Para limpiar o destrabar: detén, bloquea y verifica.',
    'Reporta de inmediato cualquier protección dañada.'], ['¿Qué máquina de tu área tiene más puntos de atrapamiento?', '¿Qué haces si la máquina se traba?']),
  T('industrial', 'Manejo manual de carga (Ley 20.949)', 'Prevenir lesiones de espalda al levantar y trasladar cargas.', [
    'El límite legal para hombres es 25 kg y para mujeres y menores, 20 kg.',
    'Flecta las rodillas, mantén la espalda recta y la carga pegada al cuerpo.',
    'No gires el tronco con carga: mueve los pies.',
    'Usa ayudas mecánicas o pide ayuda para cargas pesadas o voluminosas.'], ['¿Cuánto pesa la carga más pesada que mueves hoy?', '¿Qué ayuda mecánica tenemos disponible?']),
  T('industrial', 'Uso de grúa horquilla', 'Prevenir volcamientos y atropellos con grúas horquilla.', [
    'Solo opera quien tiene licencia clase D y autorización interna.',
    'Revisión preoperacional diaria: frenos, bocina, luces, cadenas, horquillas.',
    'Circula con la carga baja y a velocidad reducida.',
    'Peatones: nunca camines bajo la carga ni cerca de la grúa en maniobra.'], ['¿Qué revisas antes de operar?', '¿Por dónde deben circular los peatones?']),
  T('electrico', 'Las 5 reglas de oro', 'Trabajar sin tensión de forma segura.', [
    '1. Cortar todas las fuentes de tensión.',
    '2. Bloquear y señalizar los equipos de corte.',
    '3. Verificar ausencia de tensión con instrumento probado.',
    '4. Poner a tierra y en cortocircuito.',
    '5. Delimitar y señalizar la zona de trabajo.'], ['¿Por qué se prueba el detector antes y después?', '¿Quién autoriza reenergizar?']),
  T('electrico', 'Riesgo de arco eléctrico', 'Conocer el arco eléctrico y la ropa de protección adecuada.', [
    'El arco eléctrico alcanza miles de grados y produce quemaduras graves en milisegundos.',
    'Usa ropa ignífuga con la categoría indicada en el análisis de riesgo.',
    'Nada de ropa sintética bajo la ropa ignífuga.',
    'Mantén las distancias de aproximación definidas.'], ['¿Qué categoría de ropa requiere tu tablero?', '¿Qué es la distancia de aproximación?']),
  T('electrico', 'Herramientas eléctricas portátiles', 'Prevenir contactos eléctricos con herramientas manuales.', [
    'Revisa cables, enchufes y carcasas antes de usar.',
    'Conecta solo a enchufes con protección diferencial.',
    'No uses herramientas en ambientes mojados si no son aptas.',
    'Retira de servicio y etiqueta lo que esté dañado.'], ['¿Dónde está el diferencial de tu circuito?', '¿Qué haces con una herramienta con cable pelado?']),
  T('agricola', 'Aplicación segura de plaguicidas', 'Proteger la salud al preparar y aplicar plaguicidas.', [
    'Lee la etiqueta: banda de color, dosis y período de reingreso.',
    'Usa el EPP indicado: guantes de nitrilo, protección respiratoria, traje y antiparras.',
    'No comas, bebas ni fumes durante la aplicación.',
    'Respeta el período de reingreso señalizado en el cuartel.',
    'Lávate y cámbiate de ropa al terminar.'], ['¿Qué significa la banda roja de la etiqueta?', '¿Cuándo se puede volver a entrar al cuartel?']),
  T('agricola', 'Radiación UV y calor', 'Prevenir quemaduras solares, golpe de calor y daño ocular.', [
    'Entre las 10 y las 17 horas el índice UV es más alto.',
    'Usa bloqueador FPS 50, legionario, lentes con filtro UV y ropa manga larga.',
    'Hidrátate cada 15 a 20 minutos aunque no tengas sed.',
    'Síntomas de golpe de calor: mareo, dolor de cabeza, piel caliente y seca. Avisa de inmediato.'], ['¿Cuál es el índice UV de hoy?', '¿Cada cuánto debes reaplicar el bloqueador?']),
  T('agricola', 'Uso seguro de motosierra', 'Prevenir cortes y lesiones en faenas forestales.', [
    'EPP obligatorio: casco con protector facial y auditivo, pantalón y botas anticorte, guantes.',
    'Arranca la motosierra apoyada en el suelo, con el freno de cadena activado.',
    'Cuidado con el rebote: no cortes con la punta de la espada.',
    'Mantén la cadena afilada y tensada.'], ['¿Qué es el rebote y cómo se evita?', '¿Qué EPP falta hoy en tu equipo?']),
  T('transporte', 'Conducción defensiva', 'Prevenir accidentes de tránsito en la ruta.', [
    'Respeta los límites de velocidad y mantén distancia (regla de los 3 segundos).',
    'Celular: solo con manos libres y detenido, mejor aún.',
    'Anticipa los errores de otros conductores.',
    'Descansa 2 horas por cada 5 de conducción.',
    'Cinturón siempre, para todos los ocupantes.'], ['¿Qué es la regla de los 3 segundos?', '¿Cuándo fue tu última pausa?']),
  T('transporte', 'Estiba y amarre de carga', 'Evitar caídas o desplazamientos de carga durante el traslado.', [
    'Distribuye el peso de forma pareja y centrada.',
    'Usa eslingas y trinquetes en buen estado y del tipo adecuado.',
    'Revisa el amarre antes de salir y después de los primeros kilómetros.',
    'Nunca superes la capacidad del vehículo.'], ['¿Cómo revisas una eslinga?', '¿Qué carga es más inestable?']),
  T('transporte', 'Carga y descarga en andenes', 'Prevenir caídas y atrapamientos en andenes de carga.', [
    'Calza el camión y verifica el freno antes de cargar.',
    'Usa niveladores de andén en buen estado.',
    'Nunca saltes desde el andén o la carrocería.',
    'Coordina con el conductor: nadie mueve el camión con gente trabajando.'], ['¿Quién da la autorización para mover el camión?', '¿Dónde están las cuñas?']),
  T('servicios', 'Ergonomía en el puesto de trabajo', 'Prevenir trastornos musculoesqueléticos en trabajo con computador.', [
    'Pantalla a la altura de los ojos y a un brazo de distancia.',
    'Espalda apoyada, pies en el suelo o en un apoyapiés.',
    'Codos a 90° y muñecas rectas al escribir.',
    'Pausas activas de 5 minutos cada hora.'], ['¿Tu pantalla está a la altura correcta?', '¿Qué pausa activa podemos hacer ahora?']),
  T('servicios', 'Prevención del acoso laboral y sexual (Ley Karin)', 'Conocer los derechos y el procedimiento de denuncia.', [
    'La Ley 21.643 obliga a prevenir el acoso laboral, el acoso sexual y la violencia en el trabajo.',
    'Toda persona puede denunciar ante la empresa o la Inspección del Trabajo.',
    'La denuncia es confidencial y está prohibido tomar represalias.',
    'Conoce el protocolo y el canal de denuncia de tu empresa.'], ['¿Dónde está publicado nuestro protocolo?', '¿Qué conductas constituyen acoso?']),
  T('servicios', 'Prevención de caídas en escaleras', 'Evitar caídas en escaleras y pisos resbaladizos.', [
    'Usa el pasamanos y no lleves cosas que te tapen la vista.',
    'No uses el celular al subir o bajar.',
    'Señaliza los pisos mojados y avisa los desniveles.',
    'Calzado con suela antideslizante.'], ['¿Qué escalera de este lugar es más riesgosa?', '¿Quién avisa cuando el piso está mojado?']),
  T('general', 'Uso correcto del EPP', 'Usar y mantener el equipo de protección personal.', [
    'El EPP es la última barrera: no reemplaza otras medidas de control.',
    'Úsalo durante toda la tarea, no solo cuando te ven.',
    'Revísalo antes de cada uso y repón lo dañado.',
    'Firma la entrega y pide reposición cuando lo necesites.'], ['¿Qué EPP requiere tu tarea de hoy?', '¿Qué haces si tu EPP está dañado?']),
  T('general', 'Reporte de incidentes y condiciones inseguras', 'Fomentar el reporte para prevenir accidentes.', [
    'Por cada accidente grave hay decenas de incidentes que avisaron antes.',
    'Reportar no es acusar: es cuidar a tus compañeros.',
    'Saca una foto y regístrala como hallazgo en la app.',
    'Si es grave, detén la tarea: tienes derecho a hacerlo.'], ['¿Qué condición insegura viste esta semana?', '¿Cómo se reporta un hallazgo?']),
  T('general', 'Prevención y uso de extintores', 'Actuar ante un amago de incendio.', [
    'Conoce la ubicación de los extintores y vías de evacuación.',
    'Técnica PAS: Presionar, Apuntar a la base del fuego, Sostener y barrer.',
    'Si el fuego crece o hay humo denso, evacúa y llama a bomberos (132).',
    'Revisa que el extintor tenga carga y mantención vigente.'], ['¿Dónde está el extintor más cercano?', '¿Qué tipo de fuego apaga el extintor PQS?']),
  T('general', 'Derecho a saber (DS 44)', 'Informar los riesgos del puesto de trabajo y sus medidas.', [
    'Tienes derecho a conocer los riesgos de tu trabajo y cómo controlarlos.',
    'La empresa debe informarte al ingresar y cuando cambian las condiciones.',
    'Pregunta si no entiendes un procedimiento: es tu derecho.',
    'Firma la constancia de la información recibida.'], ['¿Cuáles son los 3 riesgos principales de tu puesto?', '¿A quién le preguntas si tienes dudas?']),
];

export const talkNotes = (t) => `Objetivo: ${t.objective}\n\nPuntos clave:\n${t.points.map((p) => `• ${p}`).join('\n')}\n\nPreguntas para el grupo:\n${t.questions.map((q) => `• ${q}`).join('\n')}`;
