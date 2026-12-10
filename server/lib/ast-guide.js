// AST guiada: en vez de escribir peligro → riesgo → control paso a paso, el trabajador marca el tipo de trabajo y las
// condiciones del lugar, y el sistema le propone los riesgos (con su código de la matriz), las medidas de control,
// el EPP y los pasos de la tarea. Responde una verificación antes de iniciar: con un «No», la AST queda detenida
// (pendiente de autorización) y se avisa a supervisión y prevención.
// Por dentro se guarda como cualquier AST (pasos con peligro, riesgo, control y responsable) más lo marcado en guide_json.
import { HttpError } from './http.js';
import { ACTIVITIES } from './ast-library.js';

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);

const R = (id, code, label, harm, measures, epp = []) => ({ id, code, label, harm, measures, epp });
// Paso de la tarea: qué se hace, riesgo de la matriz, ¿qué puede pasar? (harm) y ¿cómo lo evito? (control).
const S = (text_, risk, control, harm) => ({ text: text_, risk, control, ...(harm ? { harm } : {}) });
const TRUCK = [
  S('Traslado al punto de trabajo, estacionar el camión en un lugar seguro y estabilizarlo; señalizar y delimitar la zona de trabajo',
    'atropello',
    'Respetar la Ley de Tránsito y la velocidad; cinturón puesto. Estacionar fuera del flujo o usar el camión como barrera con baliza encendida. Conos y señalización con anticipación según el Manual de Señalización (Cap. 5); paletero si se ocupa la calzada. Estabilizadores con placas de apoyo en terreno firme y nivelado. Ropa de alta visibilidad todo el turno.',
    'Atropello o golpe por vehículos que pasan; choque o colisión en el traslado; volcamiento del camión por terreno blando o mal estabilizado.'),
  S('Revisar el entorno y verificar ausencia de tensión en el punto de trabajo antes de intervenir',
    'electrico',
    'Identificar el circuito y desenergizarlo cuando sea posible. Probar el detector de tensión antes y después de usarlo y verificar en cada conductor. Guantes dieléctricos con prueba vigente y herramientas aisladas 1000 V. Respetar la distancia a la red de media tensión y mantener un vigía dedicado.',
    'Contacto eléctrico directo o indirecto con partes energizadas: electrocución, quemaduras o paro cardiorrespiratorio; acercamiento a la red de media tensión.'),
]
const DOWN = S('Bajar el canastillo, probar el funcionamiento de la luminaria, ordenar herramientas y retirar la señalización',
  'caida_objetos',
  'Bajar herramientas y materiales en bolso o con cuerda, nunca lanzarlos. Zona bajo el canastillo despejada hasta terminar. Probar el encendido desde el suelo. Recoger los conos en orden inverso, de frente al tránsito, y dejar el lugar limpio. Retirar residuos y luminarias en desuso.',
  'Caída de herramientas o materiales sobre trabajadores o terceros; atropello al retirar los conos; cortes al manipular piezas.');

// Guía para mantención de alumbrado público (formato B&M-SGI-HSEQ-F020; códigos de la matriz de riesgos MR-001).
const ALUMBRADO = {
  key: 'alumbrado',
  name: 'Alumbrado público',
  format_code: 'B&M-SGI-HSEQ-F020',
  matrix_ref: 'MR-001',
  activities: ['alumbrado'],
  intro: 'Hazla en terreno, con toda la cuadrilla y antes de empezar.',
  fields: [
    { k: 'ot', label: 'N° OT / folio mandante' },
    { k: 'poste', label: 'N° poste / luminaria' },
    { k: 'patente', label: 'Patente camión / vehículo' },
  ],
  weather: ['Despejado', 'Lluvia', 'Viento'],
  // Lo marcado en «El trabajo» deja marcadas estas condiciones del lugar (se pueden desmarcar).
  auto: { night: 'nocturno', weather: { Lluvia: 'lluvia', Viento: 'viento' } },
  types: [
    { id: 'mantencion', label: 'Mantención / recambio de luminaria', risks: ['electrico', 'altura', 'volcamiento', 'atropello', 'caida_objetos'],
      steps: [...TRUCK, S('Subir en el canastillo, retirar la luminaria dañada e instalar la nueva (desconectar, fijar al brazo y conectar)', 'altura',
        'Arnés de cuerpo completo con estrobo anclado al punto del canastillo antes de elevar. No sobrepasar la baranda ni la carga máxima. Respetar la distancia a la red de media tensión. Manos y cuerpo fuera de partes energizadas; conectar con guantes dieléctricos. Casco con barbiquejo.',
        'Caída de altura desde el canastillo; contacto eléctrico al desconectar o conectar; golpes o cortes con la luminaria; caída de la luminaria sobre quien está abajo.'), DOWN] },
    { id: 'equipo', label: 'Cambio de equipo (driver, ballast, fotocelda)', risks: ['electrico', 'altura', 'volcamiento', 'atropello', 'caida_objetos'],
      steps: [...TRUCK, S('Subir en el canastillo, abrir la luminaria y cambiar el equipo (driver, ballast o fotocelda); cerrar y asegurar la tapa', 'electrico',
        'Circuito desenergizado y verificado con detector probado. Guantes dieléctricos y herramientas aisladas 1000 V. Arnés con estrobo anclado al canastillo. Guardar piezas y tornillos en bolso; no dejar nada suelto sobre la luminaria. Revisar que la tapa quede cerrada antes de bajar.',
        'Contacto eléctrico con bornes o conductores energizados; arco o cortocircuito al conectar; caída de altura; caída de piezas o herramientas hacia abajo.'), DOWN] },
    { id: 'instalacion', label: 'Instalación de luminaria nueva', risks: ['electrico', 'altura', 'volcamiento', 'atropello', 'caida_objetos', 'sobreesfuerzo'],
      steps: [...TRUCK, S('Subir la luminaria nueva en el canastillo, fijarla al brazo, conectarla y orientarla', 'caida_objetos',
        'Izar la luminaria con cuerda o dentro del canastillo, nunca en la mano mientras se sube. Zona bajo el canastillo delimitada y sin personas. Apretar pernos con la herramienta adecuada. Conectar sin tensión y con guantes dieléctricos. Arnés anclado todo el tiempo.',
        'Caída de la luminaria o herramientas sobre personas; sobreesfuerzo al levantarla; caída de altura; contacto eléctrico al conectar.'), DOWN] },
    { id: 'poste', label: 'Montaje o retiro de poste', activities: ['postes'], risks: ['volcamiento', 'atropello', 'caida_objetos', 'sobreesfuerzo', 'electrico', 'excavacion'],
      steps: [S('Señalizar y cerrar la zona; revisar redes aéreas cercanas y servicios subterráneos', 'atropello',
        'Conos, barreras y paletero según el Manual de Señalización. Ropa de alta visibilidad. Revisar planos y detectar servicios (agua, gas, electricidad, telecomunicaciones) antes de excavar. Medir la distancia a las líneas aéreas.',
        'Atropello por vehículos; daño a cañerías o cables enterrados; contacto con redes aéreas al izar el poste.'),
        S('Estabilizar el camión pluma y estrobar el poste', 'volcamiento',
        'Estabilizadores extendidos con placas de apoyo en terreno firme y nivelado. Eslingas y grilletes revisados y certificados; estrobar en el centro de gravedad. Operador con licencia vigente. Nadie bajo la carga ni en el radio de giro; un solo encargado da las señales.',
        'Volcamiento del camión pluma; corte de eslinga y caída del poste; aplastamiento o golpe por la carga suspendida.'),
        S('Izar, aplomar y fijar (o retirar) el poste', 'electrico',
        'Vigía dedicado mirando las líneas todo el tiempo y distancia de seguridad a las redes energizadas. Guiar el poste con cuerdas, nunca con las manos. Nadie bajo la carga. Aplomar antes de soltar las eslingas.',
        'Contacto de la pluma o el poste con líneas energizadas; aplastamiento o atrapamiento de manos; caída del poste.'),
        S('Rellenar, compactar, limpiar y retirar la señalización', 'sobreesfuerzo',
        'Levantar entre dos o con ayuda mecánica; máximo 25 kg por persona; espalda recta y piernas flectadas. Guantes y calzado de seguridad. Retirar los conos de frente al tránsito.',
        'Lesión lumbar o muscular por levantar peso; golpes con herramientas; atropello al retirar la señalización.')] },
    { id: 'tendido', label: 'Tendido / reparación de conductor o acometida BT', risks: ['electrico', 'altura', 'volcamiento', 'atropello', 'cortes'],
      steps: [...TRUCK, S('Tender, empalmar o reparar el conductor o la acometida', 'electrico',
        'Trabajar sin tensión: circuito abierto, verificado con detector probado y con puesta a tierra. Guantes dieléctricos y herramientas aisladas 1000 V. Arnés anclado si se trabaja en altura. Aislar bien cada empalme y revisarlo antes de energizar.',
        'Contacto eléctrico o cortocircuito; quemaduras por arco; cortes con cuchillo o alicate; caída de altura.'), DOWN] },
    { id: 'tablero', label: 'Maniobra en tablero, empalme o fusibles NH', risks: ['electrico', 'arco', 'cortes'],
      steps: [S('Señalizar la zona, abrir el tablero y revisar su estado', 'arco',
        'Ropa ignífuga y careta facial antiarco puestas antes de abrir. Ubicarse al costado, fuera de la línea del tablero. Revisar que no haya humedad, partes sueltas ni signos de calentamiento.',
        'Arco eléctrico al abrir: quemaduras graves y daño a la vista; contacto con partes energizadas.'),
        S('Maniobrar protecciones o retirar fusibles NH', 'arco',
        'Dejar el circuito sin carga antes de maniobrar. Usar la manilla extractora NH, nunca la mano ni otra herramienta. Careta facial, ropa ignífuga y guantes dieléctricos. Un compañero atento a la maniobra.',
        'Arco eléctrico o explosión del fusible; quemaduras; contacto eléctrico.'),
        S('Verificar ausencia de tensión e intervenir', 'electrico',
        'Detector de tensión probado antes y después de usarlo; verificar en cada fase. Bloquear y rotular para que nadie energice. Guantes dieléctricos y herramientas aisladas 1000 V.',
        'Contacto eléctrico directo o indirecto: electrocución, quemaduras o paro cardiorrespiratorio.'),
        S('Normalizar, cerrar el tablero y probar', 'electrico',
        'Retirar herramientas y materiales del tablero. Avisar a toda la cuadrilla antes de energizar y confirmar que nadie está trabajando en el circuito. Cerrar el tablero con llave.',
        'Energizar con alguien trabajando en el circuito; arco al cerrar protecciones; contacto eléctrico.')] },
    { id: 'civiles', label: 'Obras civiles (excavación, fundación, cámara)', activities: ['excavacion'], risks: ['excavacion', 'sobreesfuerzo', 'atropello', 'cortes', 'particulas'],
      steps: [S('Señalizar la zona y detectar servicios subterráneos', 'excavacion',
        'Revisar planos y detectar servicios (agua, gas, electricidad, telecomunicaciones) antes de excavar. Barreras, conos y señalización alrededor de la zona. Excavar a mano cerca de servicios detectados.',
        'Daño a cañerías o cables enterrados: contacto eléctrico, fuga de gas o inundación; atropello.'),
        S('Excavar y dejar el material lejos del borde', 'excavacion',
        'Material a más de 0,6 m del borde. Taludes o entibación según la profundidad y el tipo de suelo. Barrera o cinta alrededor de la zanja. Nadie dentro de la zanja si hay equipos trabajando al borde.',
        'Derrumbe y atrapamiento; caída a la zanja; golpes con herramientas.'),
        S('Construir la fundación o cámara', 'sobreesfuerzo',
        'Levantar entre dos o con ayuda mecánica; máximo 25 kg por persona; postura correcta. Guantes y lentes al manipular hormigón. Pausas para descansar.',
        'Lesión lumbar o muscular; dermatitis o quemaduras por cemento; cortes y golpes.'),
        S('Rellenar, compactar, limpiar y retirar la señalización', 'atropello',
        'Mantener los conos y la ropa de alta visibilidad hasta terminar. Retirar la señalización de frente al tránsito. Dejar la vereda limpia y sin desniveles.',
        'Atropello al retirar los conos; caídas de peatones por desniveles; sobreesfuerzo.')] },
    { id: 'soldadura', label: 'Soldadura o corte (brazos, soportes)', activities: ['caliente'], risks: ['soldadura', 'particulas', 'cortes'],
      steps: [S('Despejar la zona de materiales combustibles y ubicar el extintor', 'soldadura',
        'Retirar o cubrir materiales combustibles en un radio de 10 m. Extintor PQS cargado a mano. Biombo para proteger a terceros. Revisar cables y pinzas de la máquina.',
        'Incendio por chispas; quemaduras; contacto eléctrico con la máquina de soldar.'),
        S('Soldar o cortar la pieza', 'soldadura',
        'Ropa de cuero, guantes y careta de soldador. Trabajar con ventilación o de espaldas al viento para alejar los humos. Piso seco y máquina con conexión a tierra.',
        'Quemaduras por chispas o metal caliente; daño a la vista por radiación; intoxicación por humos.'),
        S('Enfriar, esmerilar, revisar que no queden puntos calientes y ordenar', 'particulas',
        'Lentes de seguridad y careta facial al esmerilar. Disco en buen estado y con protección puesta. Revisar la zona 30 minutos después por si queda algo encendido.',
        'Proyección de partículas a los ojos o la cara; quemaduras; incendio posterior.')] },
    { id: 'poda', label: 'Poda de ramas que interfieren', risks: ['altura', 'caida_objetos', 'cortes', 'particulas', 'electrico', 'volcamiento', 'atropello'],
      steps: [...TRUCK, S('Podar desde el canastillo las ramas que interfieren con la luminaria', 'caida_objetos',
        'Zona bajo la poda cerrada y sin personas. Cortar en trozos chicos y bajarlos con cuerda. No tocar ramas que estén en contacto con líneas energizadas. Respetar la distancia a la red de media tensión. Lentes y guantes anticorte.',
        'Caída de ramas sobre trabajadores, vehículos o peatones; cortes con la herramienta; contacto eléctrico por ramas en las líneas; proyección de astillas.'), DOWN] },
    { id: 'inspeccion', label: 'Inspección / levantamiento nocturno', risks: ['atropello', 'agresion', 'fatiga'],
      steps: [S('Recorrer el sector en vehículo y registrar las luminarias apagadas o dañadas', 'fatiga',
        'Conductor descansado; pausas cada 2 horas y rotación de tareas. No conducir con sueño ni usar el celular manejando: el acompañante registra. Respetar la velocidad y la Ley de Tránsito.',
        'Accidente de tránsito por somnolencia o distracción; colisión.'),
        S('Detenerse y bajar a revisar un punto', 'atropello',
        'Estacionar fuera de la pista con baliza encendida. Ropa de alta visibilidad y linterna. Bajar por el lado de la vereda. Mirar el tránsito antes de cruzar.',
        'Atropello por vehículos; caída al mismo nivel por veredas en mal estado.'),
        S('Tratar con vecinos o terceros', 'agresion',
        'No confrontar: hablar con calma, retirarse si hay riesgo y avisar al supervisor. Trabajar siempre en pareja. Observar el entorno antes de bajar del vehículo.',
        'Agresión verbal o física de terceros; mordedura de perros; robo.')] },
    { id: 'escala', label: 'Trabajo con escala portátil', risks: ['altura', 'caida_objetos', 'electrico', 'atropello'],
      steps: [S('Revisar la escala y ubicarla en terreno firme', 'altura',
        'Escala dieléctrica en buen estado, sin peldaños dañados. Apoyarla en terreno firme con ángulo 1:4 y amarrarla arriba. Zona alrededor señalizada.',
        'Caída de altura por escala dañada o mal apoyada; golpes a terceros.'),
        S('Subir y ejecutar el trabajo', 'altura',
        'Subir con 3 puntos de apoyo y las manos libres. Arnés anclado; no sobrepasar el tercer peldaño desde arriba. Un compañero afirma la escala todo el tiempo. Verificar ausencia de tensión antes de intervenir.',
        'Caída de altura; contacto eléctrico; caída de herramientas.'),
        S('Bajar herramientas y retirar la escala', 'caida_objetos',
        'Herramientas en bolso o con cuerda. Zona bajo la escala delimitada. Retirar la escala entre dos y guardarla amarrada en el vehículo.',
        'Caída de herramientas sobre personas; golpes al transportar la escala.')] },
    { id: 'otro', label: 'Otro trabajo', other: true, risks: [], steps: [] },
  ],
  conditions: [
    { id: 'nocturno', label: 'Trabajo nocturno', risks: ['atropello', 'fatiga'] },
    { id: 'alto_flujo', label: 'Vía de alto flujo vehicular', risks: ['atropello'] },
    { id: 'peatones', label: 'Peatones, ciclovía o colegio cerca', risks: ['atropello', 'caida_objetos'] },
    { id: 'mt', label: 'Red de media tensión (MT) cerca', risks: ['electrico'], alert: 'Red de media tensión cerca: vigía dedicado y distancia de seguridad en todo momento.' },
    { id: 'telecom', label: 'Cables de telecomunicaciones', risks: ['electrico'] },
    { id: 'arboles', label: 'Árboles o ramas en la zona', risks: ['caida_objetos', 'electrico'] },
    { id: 'terreno', label: 'Terreno blando, irregular o en pendiente', risks: ['volcamiento'], alert: 'Terreno blando o en pendiente: placas de apoyo en los estabilizadores y nivelar antes de subir.' },
    { id: 'lluvia', label: 'Lluvia o piso mojado', risks: ['electrico', 'altura'], alert: 'Con lluvia no se interviene con tensión: evalúa con tu supervisor antes de seguir.' },
    { id: 'viento', label: 'Viento fuerte', risks: ['volcamiento', 'altura', 'caida_objetos'], alert: 'Viento fuerte: no subas al canastillo si supera el límite del fabricante.' },
    { id: 'tormenta', label: 'Tormenta eléctrica', risks: ['electrico'], stop: true, alert: 'Con tormenta eléctrica NO se trabaja: aplica la Política «Detenerse».' },
    { id: 'calor', label: 'Calor extremo / radiación UV alta', risks: ['uv'] },
    { id: 'perros', label: 'Perros o terceros conflictivos', risks: ['agresion'] },
  ],
  risks: [
    R('electrico', 'F1', 'Contacto eléctrico (baja o media tensión)', 'Electrocución, quemaduras, paro cardiorrespiratorio',
      ['5 reglas de oro', 'Detector de tensión probado', 'Guantes dieléctricos con prueba vigente', 'Herramientas aisladas 1000 V', 'Puesta a tierra', 'Distancia a red MT respetada', 'Vigía dedicado'],
      ['Guantes dieléctricos (1000 V)', 'Calzado de seguridad dieléctrico']),
    R('arco', 'H1', 'Arco eléctrico (tableros, fusibles NH)', 'Quemaduras graves y daño a la vista',
      ['Ropa ignífuga', 'Careta facial', 'Manilla extractora NH', 'Maniobrar sin carga', 'Fuera de la línea del tablero'], ['Careta facial antiarco', 'Ropa ignífuga']),
    R('altura', 'A3', 'Caída de altura (canastillo, escala, poste)', 'Caída de distinto nivel: fracturas, lesiones graves o muerte',
      ['Arnés + estrobo anclado al canastillo', 'Curso y examen de altura vigentes', 'Escala amarrada y 3 puntos de apoyo', 'No sobrepasar baranda del canastillo'], ['Arnés de cuerpo completo + estrobo']),
    R('volcamiento', 'I2', 'Volcamiento del camión hidroelevador', 'Aplastamiento o caída desde el canastillo',
      ['Check list del camión', 'Estabilizadores con placas de apoyo', 'Terreno firme y nivelado', 'No exceder carga del canastillo', 'Viento bajo el límite del fabricante']),
    R('atropello', 'I1', 'Atropello o golpe por vehículos', 'Atropello, golpes, lesiones graves o muerte',
      ['Conos y señalización (Manual de Señalización, Cap. 5)', 'Ropa de alta visibilidad', 'Paletero', 'Camión con baliza como barrera', 'Iluminación en trabajo nocturno'], ['Ropa de alta visibilidad']),
    R('caida_objetos', 'B2', 'Caída de objetos desde altura', 'Golpes a trabajadores o terceros bajo el punto de trabajo',
      ['Zona bajo el canastillo delimitada', 'Casco con barbiquejo', 'Bolso o cuerda para subir herramientas']),
    R('cortes', 'B3·B4', 'Cortes y golpes con herramientas', 'Cortes, contusiones y atrapamiento de manos',
      ['Guantes de cabritilla o anticorte', 'Herramientas en buen estado', 'Manos fuera de la línea de fuego'], ['Guantes de cabritilla']),
    R('particulas', 'H2', 'Proyección de partículas', 'Lesión ocular y heridas en el rostro', ['Lentes de seguridad', 'Careta facial (esmeril, corte)']),
    R('soldadura', 'J·O1', 'Soldadura: quemaduras, humos, incendio', 'Quemaduras, intoxicación por humos e incendio',
      ['Ropa y careta de soldador', 'Biombo', 'Extintor PQS a mano', 'Sin combustibles cerca'], ['Ropa de soldador']),
    R('excavacion', 'A2·B1', 'Excavación: derrumbe o caída a zanja', 'Atrapamiento por derrumbe, caída a la zanja o daño a servicios',
      ['Detección de servicios subterráneos', 'Barreras y señalización', 'Material a más de 0,6 m del borde', 'Taludes o entibación']),
    R('sobreesfuerzo', 'R1', 'Sobreesfuerzo (luminarias, postes, cables)', 'Lesión lumbar o musculoesquelética',
      ['Máximo 25 kg por persona', 'Levantar entre dos o con ayuda mecánica', 'Postura correcta']),
    R('uv', 'P4·P5·P6', 'Radiación UV, calor o frío', 'Golpe de calor, quemaduras solares o hipotermia',
      ['Bloqueador solar', 'Hidratación', 'Legionario / manga larga', 'Pausas'], ['Bloqueador solar / legionario']),
    R('agresion', 'C1·C2', 'Agresión de terceros / mordedura de perros', 'Lesiones y mordeduras',
      ['No confrontar: retirarse y avisar', 'Trabajar siempre en pareja', 'Observar el entorno antes de bajar']),
    R('fatiga', 'D1', 'Fatiga y somnolencia (turno nocturno)', 'Pérdida de atención y accidente de tránsito', ['Pausas activas', 'Rotación de tareas', 'No conducir con sueño']),
  ],
  epp: ['Casco clase E con barbiquejo', 'Lentes de seguridad', 'Careta facial antiarco', 'Guantes dieléctricos (1000 V)', 'Guantes de cabritilla', 'Ropa ignífuga', 'Ropa de alta visibilidad',
    'Calzado de seguridad dieléctrico', 'Arnés de cuerpo completo + estrobo', 'Protector auditivo', 'Bloqueador solar / legionario', 'Ropa de soldador'],
  epp_base: ['Casco clase E con barbiquejo', 'Lentes de seguridad', 'Calzado de seguridad dieléctrico'],
  checks: [
    { id: 'c1', text: '¿Todos tienen la capacitación, cursos y exámenes vigentes para esta tarea?' },
    { id: 'c2', text: '¿Herramientas, equipos y EPP fueron revisados y están en buen estado?' },
    { id: 'c3', text: '¿El camión hidroelevador tiene check list del día y certificación vigente?' },
    { id: 'c4', text: '¿La zona de trabajo está señalizada y delimitada para vehículos y peatones?' },
    { id: 'c5', text: '¿Se aplicaron las 5 reglas de oro y se verificó ausencia de tensión con detector probado?' },
    { id: 'c6', text: '¿Se aseguraron las distancias de seguridad a la red de media tensión?' },
    { id: 'c7', text: '¿El clima permite trabajar (sin lluvia intensa, viento fuerte ni tormenta eléctrica)?' },
    { id: 'c8', text: '¿Se hizo la charla operacional y todos entienden los pasos y riesgos de la tarea?' },
    { id: 'c9', text: '¿Todos saben a quién llamar en emergencia (ACHS 1404) y dónde está el centro asistencial más cercano?' },
  ],
  // Etiquetas del formato Word de la empresa (F020): Prevenzo escribe cada dato en el recuadro que lleva esa etiqueta
  // y marca cada casilla por su texto.
  doc: {
    date: ['Fecha'], start: ['Hora inicio', 'Hora de inicio'], end: ['Hora término', 'Hora de término'],
    address: ['Comuna / dirección exacta del trabajo', 'Dirección exacta del trabajo', 'Dirección del trabajo', 'Dirección'],
    supervisor: ['Supervisor a cargo', 'Supervisor', 'Jefe de cuadrilla'],
    shift: { dia: 'Día', noche: 'Noche' },
    stop: { no: 'No fue necesario', yes: 'Sí → complete abajo', reason: ['Motivo de la detención'], fixed: ['Qué se corrigió'], resume: ['Reanudación autorizada por'] },
    approve: ['Supervisor que revisa y aprueba el AST'],
    vb: ['V°B° Prevención de Riesgos'],
  },
  stop: {
    title: 'Política «Detenerse» (B&M-SGI-HSEQ-POL-001)',
    steps: ['DETENER y asegurar el área', 'INFORMAR al supervisor', 'EVALUAR con supervisor y Prevención', 'CORREGIR el riesgo', 'REANUDAR solo con autorización'],
    motives: ['Condición insegura', 'Acción insegura', 'Clima adverso', 'EPP o herramienta dañada', 'Sin bloqueo / sin verificar tensión', 'Otro'],
    note: 'Todo trabajador tiene el derecho y el deber de detener un trabajo inseguro. Nadie será sancionado por detenerse de buena fe.',
  },
};

// Guía para el formato REG-SSTMA-012 (AST que usa todo B&M): mismas tareas y riesgos de la matriz MR-001, con las
// «Condiciones del entorno» y los «Riesgos previstos» exactamente como vienen en el Word, para que se marquen solos.
// Sin «5 reglas de oro»: en terreno se verifica ausencia de tensión con detector o se trabaja con EPP dieléctrico.
const NO_GOLDEN = (o) => JSON.parse(JSON.stringify(o)
  .replaceAll('5 reglas de oro, detector de tensión probado y guantes dieléctricos', 'Detector de tensión probado y guantes dieléctricos')
  .replaceAll('5 reglas de oro y detector de tensión probado', 'Detector de tensión probado antes de intervenir'));
const LC_ELEC = 'Contactos eléctricos (directo / indirecto, cortocircuito)';
const ALUMBRADO_LC = {
  ...NO_GOLDEN(ALUMBRADO),
  key: 'alumbrado_lc',
  name: 'Alumbrado público (REG-SSTMA-012)',
  format_code: 'REG-SSTMA-012',
  word_file: 'REG-SSTMA-012.docx',
  // Registro de charlas de B&M: se activa junto con la AST.
  charla_file: { file: 'B&M-SGI-HSEQ-F019.docx', name: 'B&M-SGI-HSEQ-F019 · Registro de asistencia a charlas y capacitaciones' },
  // Solo lo que pide el Word: el permiso de trabajo. Turno y clima no se preguntan (el turno sale de la hora).
  fields: [{ k: 'permiso', label: 'Nº de permiso de trabajo' }],
  ask_shift: false,
  // El Word no trae EPP ni verificación: no se preguntan (el EPP se toma de los riesgos marcados).
  skip: ['epp', 'checks'],
  // Las 8 primeras son las del Word; las demás no tienen casilla, pero activan alertas y riesgos, y van en Observaciones.
  conditions: [
    { id: 'lineas', label: 'Elementos interviniendo líneas (Árboles, letreros, otros)', risks: ['caida_objetos', 'electrico'], alert: 'Árboles o letreros tocando las líneas: no los muevas con la mano; aléjate y avisa si hay que podar o despejar.' },
    { id: 'carretera', label: 'Carreteras de alta velocidad o mucho tránsito', risks: ['atropello'], alert: 'Mucho tránsito: conos con anticipación, camión como barrera con baliza y paletero si se usa la calzada.' },
    { id: 'barrio', label: 'Barrio potencialmente peligroso', risks: ['agresion'], alert: 'Barrio peligroso: trabaja siempre en pareja, no confrontes y retírate si hay riesgo.' },
    { id: 'estrechas', label: 'Calles estrechas', risks: ['atropello', 'volcamiento'] },
    { id: 'peatonal', label: 'Alto flujo tránsito peatonal', risks: ['atropello', 'caida_objetos'], alert: 'Muchos peatones: delimita bien la zona bajo el canastillo; nadie pasa por debajo.' },
    { id: 'cruzamiento', label: 'Cruzamiento especiales (Ferrocarriles, carreteras, líneas eléctricas)', risks: ['electrico', 'atropello'], alert: 'Cruzamiento especial: coordina con tu supervisor antes de iniciar (puede requerir permiso o corte).' },
    { id: 'animales', label: 'Animales sueltos, potencialmente peligrosos', risks: ['agresion'] },
    { id: 'terceros', label: 'Interferencia con terceros (Empresas Telecomunicaciones, gas, Electricidad)', risks: ['electrico'] },
    { id: 'nocturno', label: 'Trabajo nocturno', risks: ['atropello', 'fatiga'] },
    { id: 'mt', label: 'Red de media tensión (MT) cerca', risks: ['electrico'], alert: 'Red de media tensión cerca: vigía dedicado y distancia de seguridad en todo momento.' },
    { id: 'terreno', label: 'Terreno blando, irregular o en pendiente', risks: ['volcamiento'], alert: 'Terreno blando o en pendiente: placas de apoyo en los estabilizadores y nivelar antes de subir.' },
    { id: 'lluvia', label: 'Lluvia o piso mojado', risks: ['electrico', 'altura'], alert: 'Con lluvia no se interviene con tensión: evalúa con tu supervisor antes de seguir.' },
    { id: 'viento', label: 'Viento fuerte', risks: ['volcamiento', 'altura', 'caida_objetos'], alert: 'Viento fuerte: no subas al canastillo si supera el límite del fabricante.' },
    { id: 'tormenta', label: 'Tormenta eléctrica', risks: ['electrico'], stop: true, alert: 'Con tormenta eléctrica NO se trabaja: aplica la Política «Detenerse».' },
    { id: 'calor', label: 'Calor extremo / radiación UV alta', risks: ['uv'] },
  ],
  // Cada riesgo de la matriz marca su casilla en «Riesgos previstos»; lo que no tiene casilla va en «Otros riesgos».
  prev: {
    all: ['Caída a distinto nivel', 'Manejo de materiales', 'Caída al mismo nivel', 'Resbalones / Torceduras', 'Caída de objetos', 'Choques / Golpes contra / por objetos',
      'Manejo de herramientas', 'Proyección de partículas', 'Manejo de máquinas o equipos', 'Atrapamiento', 'Esfuerzos', 'Sustancias tóxicas', 'Contactos térmicos',
      'Izaje de cargas', LC_ELEC, 'Explosiones / Incendios'],
    base: ['Caída al mismo nivel', 'Resbalones / Torceduras', 'Manejo de herramientas'],
    by_risk: {
      electrico: [LC_ELEC], arco: [LC_ELEC, 'Contactos térmicos', 'Explosiones / Incendios'], altura: ['Caída a distinto nivel'],
      volcamiento: ['Manejo de máquinas o equipos', 'Atrapamiento'], atropello: ['Choques / Golpes contra / por objetos'], caida_objetos: ['Caída de objetos'],
      cortes: ['Choques / Golpes contra / por objetos', 'Atrapamiento'], particulas: ['Proyección de partículas'],
      soldadura: ['Contactos térmicos', 'Explosiones / Incendios', 'Sustancias tóxicas'], excavacion: ['Caída a distinto nivel', 'Atrapamiento'],
      sobreesfuerzo: ['Esfuerzos', 'Manejo de materiales'],
    },
    by_type: { poste: ['Izaje de cargas', 'Manejo de materiales'], instalacion: ['Manejo de materiales'] },
    others: { uv: 'Radiación UV / temperatura', agresion: 'Agresión de terceros o animales', fatiga: 'Fatiga y somnolencia (turno nocturno)' },
  },
  doc: {
    date: ['fecha'], start: ['hora de inicio'], end: ['hora termino'], address: ['ubicacion'], supervisor: ['supervisor'], approve: ['firma'],
    activity: ['actividad'], site: ['obra/proyecto'], others: ['otros riesgos'], notes: ['observaciones'], permit: ['nº de permiso de trabajo'],
  },
};
ALUMBRADO_LC.risks = ALUMBRADO_LC.risks.map((r) => (r.id === 'electrico' ? { ...r, measures: r.measures.filter((m) => m !== '5 reglas de oro') } : r));
ALUMBRADO_LC.checks = [];

export const GUIDES = { alumbrado: ALUMBRADO, alumbrado_lc: ALUMBRADO_LC };
export const GUIDE_LIST = Object.values(GUIDES).map((g) => ({ key: g.key, name: g.name, format_code: g.format_code }));
export const guideOf = (template) => GUIDES[template?.guide] ?? null;

// Riesgos, pasos, EPP y alertas que corresponden a lo marcado (sin IA): es lo mismo que calcula el teléfono sin señal.
export function suggestFor(guide, { types = [], conditions = [] }) {
  const ts = guide.types.filter((t) => types.includes(t.id));
  const cs = guide.conditions.filter((c) => conditions.includes(c.id));
  const risks = [...new Set([...ts.flatMap((t) => t.risks), ...cs.flatMap((c) => c.risks)])];
  const seen = new Set();
  const steps = ts.flatMap((t) => t.steps).filter((s) => !seen.has(s.text) && seen.add(s.text)).slice(0, 10);
  const epp = [...new Set([...guide.epp_base, ...guide.risks.filter((r) => risks.includes(r.id)).flatMap((r) => r.epp)])];
  return { risks, steps, epp, alerts: cs.filter((c) => c.alert).map((c) => c.alert), stop: cs.some((c) => c.stop) };
}

// Valida lo que marcó el trabajador y arma la AST completa. `emitter` queda como responsable de las medidas.
export function buildGuidedAst(guide, g, { emitter }) {
  if (!g || typeof g !== 'object') throw new HttpError(400, 'Faltan los datos de la AST.');
  const types = [...new Set(arr(g.types, 12))].filter((id) => guide.types.some((t) => t.id === id));
  if (!types.length) throw new HttpError(400, 'Marca al menos un tipo de trabajo.');
  const typeDefs = guide.types.filter((t) => types.includes(t.id));
  const other = text(g.other, 200);
  if (typeDefs.some((t) => t.other) && other.length < 5) throw new HttpError(400, 'Describe el otro trabajo que harán.');
  const address = text(g.address, 200);
  if (address.length < 4) throw new HttpError(400, 'Falta la dirección exacta del trabajo.');
  const conditions = [...new Set(arr(g.conditions, 20))].filter((id) => guide.conditions.some((c) => c.id === id));
  const condDefs = guide.conditions.filter((c) => conditions.includes(c.id));
  const fields = Object.fromEntries(guide.fields.map((f) => [f.k, text(g.fields?.[f.k], 80)]).filter(([, v]) => v));
  const shift = g.shift === 'noche' ? 'noche' : 'dia';
  const weather = [...new Set(arr(g.weather, 5))].filter((w) => guide.weather.includes(w));
  const notes = text(g.notes, 600);

  // Riesgos con las medidas que se van a aplicar (de la guía, o propios sacados de la matriz IPER o la biblioteca).
  const risks = [];
  const seen = new Set();
  for (const x of arr(g.risks, 30)) {
    const def = guide.risks.find((r) => r.id === x?.id);
    if (def) {
      if (seen.has(def.id)) continue;
      seen.add(def.id);
      const measures = [...new Set([...arr(x.measures, 20).filter((m) => def.measures.includes(m)), ...arr(x.extra, 5).map((m) => text(m, 200)).filter(Boolean)])];
      if (!measures.length) throw new HttpError(400, `«${def.label}»: marca al menos una medida de control.`);
      risks.push({ id: def.id, code: def.code, label: def.label, harm: def.harm, measures });
    } else if (x?.custom) {
      const label = text(x.label, 200);
      const measures = [...new Set(arr(x.measures, 12).map((m) => text(m, 200)).filter(Boolean))];
      if (!label) continue;
      if (!measures.length) throw new HttpError(400, `«${label}»: agrega al menos una medida de control.`);
      risks.push({ id: null, code: text(x.code, 20) || null, label, harm: text(x.harm, 200) || label, measures });
    }
  }
  if (!risks.length) throw new HttpError(400, 'Marca los riesgos del trabajo y sus medidas de control.');

  // Verificación antes de iniciar: todas respondidas. Un «No» detiene el trabajo.
  const checks = guide.checks.map((c) => {
    const a = g.checks?.[c.id];
    if (!['si', 'no', 'na'].includes(a)) throw new HttpError(400, 'Responde todas las preguntas de la verificación antes de iniciar.');
    return { id: c.id, text: c.text, answer: a };
  });
  const failed = checks.filter((c) => c.answer === 'no');
  const stopped = failed.length > 0 || condDefs.some((c) => c.stop);
  let stop = null;
  if (stopped) {
    let motives = [...new Set(arr(g.stop?.motives, 6))].filter((m) => guide.stop.motives.includes(m));
    let note = text(g.stop?.note, 600);
    // Sin paso de verificación (formatos que no lo traen): la condición que detiene el trabajo es el motivo.
    if (!motives.length && !note && !guide.checks.length) { motives = guide.stop.motives.includes('Clima adverso') ? ['Clima adverso'] : []; note = condDefs.filter((c) => c.stop).map((c) => c.label).join(', '); }
    if (!motives.length && !note) throw new HttpError(400, 'Hay una condición que impide iniciar: indica el motivo de la detención.');
    stop = { motives, note };
  }

  // Pasos de la tarea: qué voy a hacer, qué puede pasar y cómo lo evito.
  const steps = arr(g.steps, 12).map((s) => ({ text: text(s?.text, 300), risk: text(s?.risk, 300), control: text(s?.control, 600), risk_id: guide.risks.some((r) => r.id === s?.risk_id) ? s.risk_id : null }))
    .filter((s) => s.text || s.risk || s.control);
  if (!steps.length) throw new HttpError(400, 'Agrega al menos un paso de la tarea.');
  steps.forEach((s, i) => {
    if (s.text.length < 3) throw new HttpError(400, `Paso ${i + 1}: falta describir qué se va a hacer.`);
    if (!s.risk) throw new HttpError(400, `Paso ${i + 1}: falta el riesgo principal.`);
    if (!s.control) throw new HttpError(400, `Paso ${i + 1}: falta cómo se controla.`);
  });
  const epp = [...new Set(arr(g.epp, 30).map((e) => text(e, 80)).filter(Boolean))];
  if (!epp.length) throw new HttpError(400, 'Marca el EPP que usará la cuadrilla.');

  const labels = typeDefs.map((t) => (t.other ? other : t.label));
  const topic = labels.join(' + ').slice(0, 200);
  const parts = [
    `${labels.join('; ')} en ${address}.`,
    fields.poste ? `Poste / luminaria ${fields.poste}.` : '',
    fields.ot ? `OT ${fields.ot}.` : '',
    fields.patente ? `Vehículo ${fields.patente}.` : '',
    `Turno ${shift === 'noche' ? 'noche' : 'día'}${weather.length ? `, clima ${weather.join(' y ').toLowerCase()}` : ''}.`,
    condDefs.length ? `Condiciones del lugar: ${condDefs.map((c) => c.label.toLowerCase()).join(', ')}.` : '',
    notes ? `Observaciones: ${notes}` : '',
  ];
  const harmOf = (id) => guide.risks.find((r) => r.id === id)?.harm;
  const labelOf = (id) => guide.risks.find((r) => r.id === id)?.label;
  const astSteps = [
    { text: 'Antes de iniciar: riesgos del trabajo y medidas de control que se aplicarán',
      rows: risks.map((r) => ({ hazard: `${r.label}${r.code ? ` (${guide.matrix_ref} ${r.code})` : ''}`, risk: r.harm, control: r.measures.join('; '), responsible: emitter })) },
    ...steps.map((s) => ({ text: s.text, rows: [{ hazard: s.risk, risk: s.risk && s.risk !== labelOf(s.risk_id) ? s.risk : (harmOf(s.risk_id) ?? s.risk), control: s.control, responsible: emitter }] })),
  ];
  return {
    topic, area: address,
    ast: {
      description: parts.filter(Boolean).join(' '), area: address, routine: !stopped && !typeDefs.some((t) => t.other),
      activities: [...new Set([...guide.activities, ...typeDefs.flatMap((t) => t.activities ?? [])])].filter((a) => ACTIVITIES[a]),
      steps: astSteps, epp, extra: {},
    },
    guide: { key: guide.key, name: guide.name, format_code: guide.format_code, types: typeDefs.map((t) => ({ id: t.id, label: t.other ? other : t.label })),
      conditions: condDefs.map((c) => ({ id: c.id, label: c.label })), fields: guide.fields.filter((f) => fields[f.k]).map((f) => ({ ...f, value: fields[f.k] })),
      shift, weather, notes, risks: risks.map(({ id, code, label, measures }) => ({ id, code, label, measures })), checks, stopped, stop,
      // Formatos con «Riesgos previstos»: lo que el trabajador dejó marcado y lo que escribió en «Otros riesgos».
      ...(guide.prev && Array.isArray(g.prev) ? { prev: [...new Set(g.prev)].filter((l) => guide.prev.all.includes(l)) } : {}),
      ...(guide.prev && g.prev_other ? { prev_other: text(g.prev_other, 300) } : {}) },
    stopped, failed: failed.map((c) => c.text),
  };
}

// ───────────── Revisión con IA ─────────────
export const GUIDE_AI = (guide) => `Eres prevencionista de riesgos en Chile y revisas un Análisis Seguro de Trabajo (AST) de una cuadrilla de ${guide.name.toLowerCase()} antes de que empiece a trabajar.
Recibes lo que marcó la cuadrilla y el catálogo de riesgos de la empresa (con su id). Responde SOLO un objeto JSON válido, sin texto adicional:
{"risks":["<id del catálogo que falta marcar>"],"extra_measures":{"<id>":["medida concreta que no está en el catálogo"]},"steps":[{"text":"qué se hace","risk_id":"<id del catálogo>","risk":"qué puede pasar, en pocas palabras","control":"cómo se evita, concreto"}],"alerts":["advertencia breve y directa para la cuadrilla"]}
Reglas: usa solo ids del catálogo; en "risks" pon solo los que faltan según el trabajo y las condiciones; máximo 2 medidas extra por riesgo y solo si de verdad faltan; entre 3 y 6 pasos en orden, cortos y en lenguaje de terreno;
máximo 3 alertas, solo por algo que hoy cambia el riesgo (clima, tránsito, media tensión, noche); no inventes datos de la empresa ni normas; si algo impide trabajar con seguridad, dilo en una alerta que empiece con "DETENERSE:".`;

export function parseGuideAi(guide, answer) {
  if (typeof answer !== 'string') return null;
  try {
    const j = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1));
    const ids = new Set(guide.risks.map((r) => r.id));
    const steps = arr(j.steps, 8).map((s) => ({ text: text(s?.text, 300), risk_id: ids.has(s?.risk_id) ? s.risk_id : null, risk: text(s?.risk, 300), control: text(s?.control, 600) })).filter((s) => s.text.length >= 3 && s.risk && s.control);
    const extra = {};
    for (const [id, list] of Object.entries(j.extra_measures ?? {})) {
      if (!ids.has(id)) continue;
      const known = new Set(guide.risks.find((r) => r.id === id).measures.map((m) => m.toLowerCase()));
      const ms = arr(list, 2).map((m) => text(m, 200)).filter((m) => m && !known.has(m.toLowerCase()));
      if (ms.length) extra[id] = ms;
    }
    return { risks: arr(j.risks, 14).filter((id) => ids.has(id)), extra_measures: extra, steps, alerts: arr(j.alerts, 3).map((a) => text(a, 300)).filter(Boolean) };
  } catch {
    return null;
  }
}

// ───────────── Formato Word de la empresa ─────────────
// Lo que se escribe y se marca en el Word de la AST (lo usa fillDocx): cada casilla se ubica por su texto.
// who: { emitter, signature, date, start, end, authorizer: { name, signature, time, prevention } | null }
// «Riesgos previstos» del formato: los de cada riesgo marcado, los del tipo de trabajo y los que siempre están en vía pública.
function prevMarks(guide, g) {
  const p = guide.prev;
  const on = new Set(p.base);
  for (const r of g.risks.filter((x) => x.id)) for (const l of p.by_risk[r.id] ?? []) on.add(l);
  for (const t of g.types) for (const l of p.by_type[t.id] ?? []) on.add(l);
  return [...on];
}
function prevOthers(guide, g) {
  const p = guide.prev;
  if (!p) return [];
  if (g.prev_other !== undefined) return g.prev_other ? [g.prev_other] : [];
  return [...g.risks.filter((x) => x.id && p.others[x.id]).map((x) => p.others[x.id]), ...g.risks.filter((x) => !x.id).map((x) => x.label)];
}
// Observaciones: condiciones sin casilla en el formato, N° de OT y notas del trabajo.
function docNotes(guide, g, ast) {
  const boxed = new Set((guide.prev ? guide.conditions.slice(0, 8) : guide.conditions).map((c) => c.id));
  const extra = guide.conditions.filter((c) => !boxed.has(c.id) && g.conditions.some((x) => x.id === c.id)).map((c) => c.label);
  const ot = g.fields.find((f) => f.k === 'ot')?.value;
  return [extra.length ? `Condiciones: ${extra.join(', ')}` : '', ot ? `N° OT: ${ot}` : '', g.stopped ? 'Trabajo detenido (Política «Detenerse»)' : '', g.notes ?? ''].filter(Boolean).join(' · ');
}

export function guideDocData(guide, ast, who) {
  const g = ast.guide;
  const d = guide.doc ?? {};
  const typeIds = new Set(g.types.map((t) => t.id));
  const condIds = new Set(g.conditions.map((c) => c.id));
  const typeLabel = (t) => (t.other ? 'Otro' : t.label);
  const otherType = guide.types.find((t) => t.other && typeIds.has(t.id));
  const known = new Set(guide.epp.map((e) => e.toLowerCase()));
  const std = g.risks.filter((r) => r.id);
  const auth = who.authorizer;
  // Motivo «Otro» de la detención: el detalle se escribe en su misma línea.
  const otherMotive = Boolean(g.stop?.note) && (g.stop.motives ?? []).includes('Otro');
  // Quien autoriza: si el trabajo se detuvo, firma la reanudación; si no, el visto bueno de prevención o la aprobación del supervisor.
  const approve = auth && !g.stopped && !auth.prevention ? auth : { name: who.emitter, signature: who.signature };
  return {
    cells: [
      { labels: d.date ?? [], value: who.date },
      { labels: d.start ?? [], value: who.start },
      { labels: d.end ?? [], value: who.end },
      ...guide.fields.map((f) => ({ labels: [f.label], value: g.fields.find((x) => x.k === f.k)?.value })),
      { labels: d.address ?? [], value: ast.area },
      { labels: d.supervisor ?? [], value: who.emitter },
      { labels: d.stop?.reason ?? [], value: otherMotive ? null : g.stop?.note, side: true },
      { labels: d.stop?.fixed ?? [], value: g.stopped && auth ? auth.note : null, side: true },
      ...(d.activity ? [{ labels: d.activity, value: g.types.map((t) => t.label).join(' · ') }] : []),
      ...(d.site ? [{ labels: d.site, value: who.site }] : []),
      ...(d.others ? [{ labels: d.others, value: prevOthers(guide, g).join(' · ') }] : []),
      ...(d.notes ? [{ labels: d.notes, value: docNotes(guide, g, ast) }] : []),
    ],
    sections: [
      { all: guide.types.map(typeLabel), on: guide.types.filter((t) => typeIds.has(t.id)).map(typeLabel), other: otherType ? g.types.find((t) => t.id === otherType.id)?.label : null },
      { all: guide.conditions.map((c) => c.label), on: guide.conditions.filter((c) => condIds.has(c.id)).map((c) => c.label), extra: g.notes && !d.notes ? [g.notes] : [], extra_label: 'Observaciones' },
      { all: guide.epp, on: ast.epp, extra: ast.epp.filter((e) => !known.has(e.toLowerCase())), extra_label: 'Otro EPP' },
      ...(d.shift ? [{ all: Object.values(d.shift), on: [d.shift[g.shift]].filter(Boolean) }] : []),
      { all: guide.weather, on: g.weather },
      ...(d.stop ? [{ all: [d.stop.no, d.stop.yes], on: [g.stopped ? d.stop.yes : d.stop.no] }] : []),
      { all: guide.stop.motives, on: g.stop?.motives ?? [], other: otherMotive ? g.stop.note : null },
      ...(guide.prev ? [{ all: [...guide.prev.all, 'Otros riesgos'], on: [...(g.prev ?? prevMarks(guide, g)), ...(prevOthers(guide, g).length ? ['Otros riesgos'] : [])] }] : []),
    ],
    rows: guide.risks.map((r) => { const sel = std.find((x) => x.id === r.id); return { anchor: r.label, on: Boolean(sel), labels: sel?.measures ?? [] }; }),
    other_rows: g.risks.filter((r) => !r.id).map((r) => ({ label: `${r.label}${r.code ? ` (${r.code})` : ''}`, measures: r.measures })),
    checks: g.checks.map((c) => ({ text: c.text, answer: c.answer })),
    steps: ast.steps.slice(1).map((s) => ({ text: s.text, risk: guide.prev ? s.rows.map((r) => r.risk || r.hazard).filter(Boolean).join('; ') : (s.rows[0]?.hazard ?? ''), control: s.rows.map((r) => r.control).filter(Boolean).join('; ') })),
    signs: [
      { labels: d.approve ?? [], name: approve.name, signature: approve.signature },
      ...(auth && g.stopped ? [{ labels: d.stop?.resume ?? [], name: auth.name, time: auth.time, signature: auth.signature }] : []),
      ...(auth && !g.stopped && auth.prevention ? [{ labels: d.vb ?? [], name: auth.name, signature: auth.signature }] : []),
    ],
  };
}

// AST de ejemplo (lo primero que propone la guía) para la vista previa del formato.
export function guideSample(guide) {
  const types = [guide.types[0].id];
  const conditions = guide.conditions.filter((c) => !c.stop).slice(0, 2).map((c) => c.id);
  const sug = suggestFor(guide, { types, conditions });
  const built = buildGuidedAst(guide, {
    types, conditions, address: '«Comuna / dirección del trabajo»', shift: 'noche', weather: guide.weather.slice(0, 1),
    fields: Object.fromEntries(guide.fields.map((f) => [f.k, `«${f.label}»`])),
    risks: sug.risks.map((id) => ({ id, measures: guide.risks.find((r) => r.id === id).measures.slice(0, 3) })),
    checks: Object.fromEntries(guide.checks.map((c) => [c.id, 'si'])),
    steps: sug.steps.map((s) => ({ text: s.text, risk: s.harm ?? guide.risks.find((r) => r.id === s.risk)?.label ?? s.risk, control: s.control, risk_id: s.risk })),
    epp: sug.epp,
  }, { emitter: '«Supervisor»' });
  return { ...built.ast, guide: built.guide };
}

// ───────────── AST hecha con el «formato completo» en una empresa con guía ─────────────
// El Word de la empresa (p. ej. F020) se arma por secciones; sin esto, la secuencia de pasos terminaba en «Qué se
// corrigió» y la dirección quedaba con el nombre de la obra. Aquí la AST completa se traduce a la forma de la guía:
// dirección, OT/poste/patente, turno, riesgos marcados por palabra clave, pasos en la sección de pasos y EPP.
const RISK_WORDS = [
  ['electrico', /el[eé]ctric|energiz|tensi[oó]n|electrocu/], ['arco', /arco|fusible|tablero/], ['altura', /altura|ca[ií]da de distinto|canastillo|escala|andamio|arn[eé]s/],
  ['volcamiento', /volcamiento|hidroelevador|gr[uú]a/], ['atropello', /atropell|veh[ií]cul|tr[aá]nsito/], ['caida_objetos', /ca[ií]da de objeto|objetos/],
  ['cortes', /corte|golpe|herramienta/], ['particulas', /part[ií]cula|esmeril/], ['soldadura', /soldad|incendio/], ['excavacion', /excava|zanja|derrumbe/],
  ['sobreesfuerzo', /sobreesfuerzo|carga manual|levant/], ['uv', /\buv\b|radiaci[oó]n|calor|fr[ií]o/], ['agresion', /agresi|perro|tercero/], ['fatiga', /fatiga|somnolen|sue[nñ]o/],
];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function guideFromFullAst(guide, ast, { topic = '', hour = null } = {}) {
  const extra = ast.extra ?? {};
  const extraBy = (re) => Object.entries(extra).find(([k]) => re.test(norm(k)))?.[1] ?? '';
  const fields = guide.fields.map((f) => ({
    k: f.k, label: f.label,
    value: text(f.k === 'ot' ? extraBy(/(^|_)ot(_|$)|folio|orden/) : f.k === 'poste' ? extraBy(/poste|luminaria/) : f.k === 'patente' ? extraBy(/patente|vehiculo|camion/) : '', 80),
  })).filter((f) => f.value);
  const turno = norm(extraBy(/turno/));
  const shift = /noche/.test(turno) ? 'noche' : /dia/.test(turno) ? 'dia' : hour !== null && (hour >= 20 || hour < 7) ? 'noche' : 'dia';
  const rows = (ast.steps ?? []).flatMap((s) => s.rows ?? []);
  const hit = new Set();
  for (const r of rows) {
    const t = norm(`${r.hazard} ${r.risk}`);
    for (const [id, re] of RISK_WORDS) if (re.test(t)) { hit.add(id); break; }
  }
  const other = guide.types.find((t) => t.other);
  const label = text(topic || ast.description, 200);
  return {
    key: guide.key, format_code: guide.format_code,
    types: other && label ? [{ id: other.id, label }] : [],
    conditions: [], fields, shift, weather: [], notes: text(ast.description, 600),
    // Se marca la casilla de cada riesgo de la matriz que se reconoce; el detalle (peligro y controles) va en los pasos.
    risks: guide.risks.filter((r) => hit.has(r.id)).map((r) => ({ id: r.id, code: r.code, label: r.label, harm: r.harm, measures: [] })),
    checks: [], stop: { motives: [], note: '' }, stopped: false,
  };
}

// AST guardada con otra guía (p. ej. la del F020): se traduce a la guía vigente para descargarla en su formato.
// Las condiciones equivalentes se renombran; los riesgos, pasos y firmas son los mismos (misma matriz MR-001).
const SAME_CONDITION = { alto_flujo: 'carretera', peatones: 'peatonal', arboles: 'lineas', telecom: 'terceros', perros: 'animales' };
export function translateGuide(g, target) {
  const ids = new Set(target.conditions.map((c) => c.id));
  const conditions = g.conditions.map((c) => ({ ...c, id: ids.has(c.id) ? c.id : SAME_CONDITION[c.id] ?? c.id })).filter((c) => ids.has(c.id));
  const fieldKeys = new Set(target.fields.map((f) => f.k));
  const lost = (g.fields ?? []).filter((f) => !fieldKeys.has(f.k) && f.value).map((f) => `${f.label ?? f.k}: ${f.value}`);
  return { ...g, key: target.key, format_code: target.format_code, conditions, fields: (g.fields ?? []).filter((f) => fieldKeys.has(f.k)), notes: [g.notes, ...lost].filter(Boolean).join(' · ') };
}
