// Biblioteca de peligros → riesgos → medidas de control por actividad, para ayudar a llenar la AST/ART.
// Contenido referencial (DS 594, DS 44, NCh 1258, NCh 349, NCh 2458, Ley 16.744): el prevencionista lo adapta a cada faena.
// Cada empresa puede agregar sus propias entradas desde Configuración → Formularios (form_custom 'ast').

const H = (hazard, risk, controls) => ({ hazard, risk, controls });

export const ACTIVITIES = {
  altura: {
    name: 'Trabajo en altura',
    keywords: ['altura', 'andamio', 'escalera', 'techo', 'techumbre', 'arnes', 'plataforma', 'alza hombre', 'alzahombre', 'tijera', 'cubierta', 'fachada', 'linea de vida', 'borde', 'losa'],
    steps: ['Inspeccionar arnés, cabos y punto de anclaje', 'Armar o revisar andamio / plataforma', 'Ejecutar el trabajo en altura', 'Descender y retirar equipos'],
    hazards: [
      H('Trabajo sobre 1,8 m sin protección', 'Caída de distinto nivel', ['Arnés de cuerpo completo con doble cabo y absorbedor', 'Anclaje certificado o línea de vida sobre la espalda', 'Permiso de trabajo en altura aprobado']),
      H('Andamio mal armado o sin tarjeta', 'Caída de distinto nivel / colapso de estructura', ['Andamio con tarjeta verde, barandas y rodapiés', 'Armado por personal competente', 'No sobrecargar la plataforma']),
      H('Herramientas y materiales en altura', 'Golpeado por caída de objetos', ['Herramientas amarradas', 'Segregar y señalizar el área inferior', 'Casco con barbiquejo']),
      H('Escalera en mal estado o mal apoyada', 'Caída de distinto nivel', ['Inspeccionar escalera antes de usar', 'Ángulo 4:1 y sobresalir 1 m', 'Tres puntos de apoyo']),
      H('Viento, lluvia o baja iluminación', 'Caída de distinto nivel / resbalón', ['Suspender con viento sobre el límite', 'Iluminación adecuada', 'Superficies secas']),
    ],
    epp: ['Arnés de cuerpo completo', 'Casco con barbiquejo', 'Zapatos de seguridad', 'Guantes'],
  },
  electrico: {
    name: 'Trabajo eléctrico',
    keywords: ['electric', 'tablero', 'energizad', 'tension', 'voltaje', 'cable', 'conexion', 'empalme', 'enchufe', 'luminaria', 'motor', 'subestacion', 'loto', 'bloqueo'],
    steps: ['Identificar fuentes de energía', 'Bloquear y etiquetar (LOTO)', 'Verificar ausencia de tensión', 'Ejecutar la intervención', 'Retirar bloqueos y energizar'],
    hazards: [
      H('Equipos o circuitos energizados', 'Contacto eléctrico directo', ['Desenergizar con bloqueo y etiquetado personal (LOTO)', 'Verificar ausencia de tensión con instrumento probado', 'Solo personal autorizado SEC']),
      H('Partes metálicas con falla de aislación', 'Contacto eléctrico indirecto', ['Puesta a tierra temporal', 'Protección diferencial', 'Herramientas aisladas']),
      H('Arco eléctrico en tableros', 'Quemaduras / proyección de partículas', ['EPP categoría arco', 'Careta facial', 'Distancia de aproximación segura']),
      H('Energización inesperada por terceros', 'Contacto eléctrico / atrapamiento', ['Candado y tarjeta por cada trabajador', 'Coordinación con operaciones', 'Prueba de arranque']),
    ],
    epp: ['Guantes dieléctricos', 'Casco dieléctrico', 'Zapatos dieléctricos', 'Careta facial'],
  },
  izaje: {
    name: 'Izaje de cargas',
    keywords: ['izaje', 'grua', 'levantar', 'eslinga', 'rigger', 'carga suspendida', 'puente grua', 'tecle', 'maniobra', 'montaje'],
    steps: ['Revisar plan de izaje y capacidad', 'Inspeccionar elementos de izaje', 'Segregar el área', 'Izar y posicionar la carga', 'Desenganchar y retirar equipo'],
    hazards: [
      H('Carga suspendida', 'Golpeado o aplastado por caída de la carga', ['Nadie bajo la carga', 'Área segregada', 'Uso de vientos (cuerdas guía)']),
      H('Elementos de izaje dañados', 'Caída de la carga', ['Eslingas, grilletes y ganchos inspeccionados y con código de color', 'Retirar elementos dañados']),
      H('Sobrecarga o mal cálculo', 'Volcamiento de grúa', ['Plan de izaje con peso, radio y tabla de carga', 'Estabilizadores sobre terreno firme']),
      H('Líneas eléctricas aéreas', 'Contacto eléctrico', ['Distancia mínima a líneas', 'Señalero dedicado']),
      H('Comunicación deficiente', 'Golpeado por / atrapamiento', ['Rigger certificado con señales estándar', 'Radio en canal exclusivo']),
    ],
    epp: ['Casco', 'Guantes', 'Zapatos de seguridad', 'Chaleco reflectante'],
  },
  confinado: {
    name: 'Espacio confinado',
    keywords: ['confinado', 'estanque', 'tanque', 'camara', 'pozo', 'alcantarilla', 'silo', 'ducto', 'cisterna', 'tolva'],
    steps: ['Aislar energías y líneas', 'Ventilar y medir gases', 'Ingresar con vigía', 'Ejecutar el trabajo', 'Salir y registrar'],
    hazards: [
      H('Atmósfera deficiente de oxígeno o tóxica', 'Asfixia / intoxicación', ['Medición continua de O2, LIE, H2S y CO', 'Ventilación forzada', 'Vigía permanente en el exterior']),
      H('Atmósfera inflamable', 'Incendio / explosión', ['LIE bajo 10 %', 'Herramientas antichispa', 'Eliminar fuentes de ignición']),
      H('Ingreso de fluidos o energías', 'Atrapamiento / ahogamiento', ['Aislamiento y bloqueo de líneas', 'Doble bloqueo y purga']),
      H('Dificultad de rescate', 'Agravamiento de lesiones', ['Plan y equipo de rescate disponibles', 'Trípode y arnés de rescate', 'Comunicación permanente']),
    ],
    epp: ['Detector multigás', 'Arnés de rescate', 'Equipo de respiración (si aplica)', 'Casco'],
  },
  caliente: {
    name: 'Trabajo en caliente / soldadura',
    keywords: ['soldad', 'soldar', 'suelda', 'oxicorte', 'esmeril', 'galletera', 'corte', 'caliente', 'chispa', 'llama', 'esmerilado', 'amolad'],
    steps: ['Retirar combustibles y proteger el área', 'Revisar equipos de soldadura/oxicorte', 'Soldar o cortar con vigía de fuego', 'Vigilancia de 30 minutos al terminar'],
    hazards: [
      H('Chispas y material incandescente', 'Incendio', ['Área libre de combustibles en 11 m o mantas ignífugas', 'Extintor en el lugar', 'Vigía de fuego']),
      H('Radiación del arco', 'Quemaduras / daño ocular', ['Careta fotosensible', 'Biombos para terceros', 'Ropa ignífuga']),
      H('Humos metálicos', 'Intoxicación / enfermedad respiratoria', ['Ventilación o extracción localizada', 'Respirador con filtro para humos']),
      H('Cilindros de gases a presión', 'Explosión / incendio', ['Cilindros amarrados y verticales', 'Válvulas antirretroceso', 'Mangueras inspeccionadas']),
      H('Disco de esmeril', 'Cortes / proyección de partículas', ['Guarda instalada', 'Disco según RPM', 'Protector facial']),
    ],
    epp: ['Careta de soldar', 'Coleto y polainas', 'Guantes de soldador', 'Respirador para humos'],
  },
  excavacion: {
    name: 'Excavación y zanjas',
    keywords: ['excavac', 'zanja', 'retroexcavadora', 'movimiento de tierra', 'entibac', 'talud', 'fundacion', 'pique'],
    steps: ['Identificar interferencias subterráneas', 'Excavar con talud o entibación', 'Instalar accesos y barreras', 'Trabajar dentro de la excavación', 'Rellenar o cerrar'],
    hazards: [
      H('Paredes inestables', 'Atrapamiento por derrumbe', ['Talud o entibación según profundidad', 'Inspección diaria', 'Acopio a más de 0,6 m del borde']),
      H('Interferencias subterráneas', 'Contacto eléctrico / fuga de gas', ['Revisión de planos y detector', 'Excavación manual cerca de servicios']),
      H('Borde de excavación', 'Caída de distinto nivel', ['Barreras perimetrales y señalización', 'Iluminación nocturna']),
      H('Maquinaria en el borde', 'Atropello / derrumbe', ['Distancia de seguridad', 'Señalero']),
    ],
    epp: ['Casco', 'Zapatos de seguridad', 'Chaleco reflectante', 'Guantes'],
  },
  manual: {
    name: 'Manejo manual de cargas',
    keywords: ['carga', 'levantar', 'trasladar', 'mover', 'acarre', 'saco', 'cajas', 'bodega', 'manual', 'descarga', 'estiba'],
    steps: ['Evaluar peso y recorrido', 'Levantar con técnica correcta', 'Trasladar la carga', 'Depositar y ordenar'],
    hazards: [
      H('Cargas pesadas (sobre 25 kg)', 'Lesión musculoesquelética (lumbago)', ['Ayudas mecánicas (carro, transpaleta)', 'Levantamiento entre dos personas', 'Técnica de levantamiento (Ley 20.949)']),
      H('Posturas forzadas y repetición', 'Trastorno musculoesquelético', ['Pausas activas', 'Rotación de tareas']),
      H('Bordes cortantes', 'Cortes', ['Guantes de cabritilla o anticorte']),
      H('Superficies irregulares', 'Caída al mismo nivel', ['Vías despejadas y orden', 'Calzado adecuado']),
    ],
    epp: ['Guantes', 'Zapatos de seguridad'],
  },
  quimicos: {
    name: 'Manejo de sustancias químicas',
    keywords: ['quimic', 'solvente', 'acido', 'pintura', 'diluyente', 'combustible', 'sustancia', 'hds', 'aceite', 'desengras', 'cloro', 'limpieza'],
    steps: ['Revisar hoja de datos de seguridad (HDS)', 'Preparar área y contención', 'Manipular o aplicar la sustancia', 'Almacenar y disponer residuos'],
    hazards: [
      H('Sustancias corrosivas o tóxicas', 'Quemadura química / intoxicación', ['Hoja de datos de seguridad disponible', 'Guantes y antiparras químicas', 'Lavaojos y ducha cercanos']),
      H('Vapores de solventes', 'Intoxicación / mareo', ['Ventilación', 'Respirador con filtro para vapores orgánicos']),
      H('Sustancias inflamables', 'Incendio', ['Lejos de fuentes de calor', 'Envases rotulados y cerrados', 'Extintor']),
      H('Derrames', 'Contaminación / resbalón', ['Kit antiderrame', 'Bandeja de contención']),
    ],
    epp: ['Guantes de nitrilo', 'Antiparras químicas', 'Respirador', 'Delantal'],
  },
  vehiculos: {
    name: 'Vehículos y equipos móviles',
    keywords: ['vehicul', 'camion', 'grua horquilla', 'horquilla', 'maquinaria', 'conduc', 'retro', 'excavadora', 'cargador', 'transito', 'camioneta', 'transpaleta'],
    steps: ['Inspección pre-uso del equipo', 'Delimitar zona de operación', 'Operar el equipo', 'Estacionar y bloquear'],
    hazards: [
      H('Equipos en movimiento cerca de personas', 'Atropello / aplastamiento', ['Segregación peatón–equipo', 'Contacto visual con el operador', 'Alarma de retroceso y baliza']),
      H('Operador no autorizado o fatigado', 'Choque / volcamiento', ['Licencia interna y municipal', 'Control de fatiga', 'Respeto de velocidades']),
      H('Terreno irregular o pendiente', 'Volcamiento', ['Cinturón de seguridad', 'Evaluar el terreno', 'No exceder capacidad']),
      H('Puntos ciegos', 'Atropello', ['Señalero', 'Espejos y cámaras']),
    ],
    epp: ['Chaleco reflectante', 'Casco', 'Zapatos de seguridad'],
  },
  herramientas: {
    name: 'Herramientas manuales y eléctricas',
    keywords: ['herramienta', 'taladro', 'sierra', 'martillo', 'esmeril', 'galletera', 'atornill', 'disco', 'cortar', 'perfor', 'demoledor', 'rotomartillo'],
    steps: ['Inspeccionar herramientas y extensiones', 'Preparar la pieza y el área', 'Usar la herramienta', 'Desconectar, limpiar y guardar'],
    hazards: [
      H('Herramientas en mal estado', 'Cortes / golpes', ['Inspección previa con código de color', 'Retirar herramientas dañadas']),
      H('Partes móviles y discos', 'Atrapamiento / cortes / proyección de partículas', ['Guardas instaladas', 'No usar ropa suelta', 'Protector facial y antiparras']),
      H('Extensiones y cables dañados', 'Contacto eléctrico', ['Extensiones con enchufe industrial y protección diferencial', 'Cables sin uniones']),
      H('Ruido y vibración', 'Hipoacusia / trastorno por vibración', ['Protección auditiva', 'Pausas']),
    ],
    epp: ['Antiparras', 'Protector auditivo', 'Guantes', 'Protector facial'],
  },
  alumbrado: {
    name: 'Mantención de alumbrado público',
    keywords: ['alumbrado', 'luminaria', 'poste', 'farol', 'foco', 'reflector', 'proyector', 'fotocelda', 'fotocontrol', 'driver', 'ampolleta', 'lampara', 'canastillo', 'capacho', 'brazo', 'reloj programable', 'telegestion', 'bolardo'],
    steps: [
      'Señalizar y cerrar la zona de trabajo (barreras, conos, señalización de tránsito)',
      'Estacionar y estabilizar el camión plataforma; pre-uso del equipo',
      'Desenergizar el circuito o la luminaria, bloquear y verificar ausencia de tensión',
      'Subir en el canastillo con arnés anclado',
      'Reparar o reemplazar el componente (luminaria, driver, fotocelda, protecciones)',
      'Probar el encendido, bajar el canastillo y retirar la señalización',
    ],
    hazards: [
      H('Tránsito vehicular junto a la zona de trabajo', 'Atropello / choque contra el camión o el personal', ['Camión estacionado antes de la zona de trabajo, en el sentido del tránsito, con baliza encendida', 'Conos y barreras cerrando la zona; señal de aproximación antes del camión', 'Ropa de alta visibilidad; de noche, balizas y conos reflectantes']),
      H('Trabajo en canastillo sobre 1,8 m', 'Caída de distinto nivel', ['Arnés con estrobo corto anclado al punto del canastillo antes de subir', 'No salir del canastillo ni apoyarse en la baranda', 'El compañero queda abajo y sabe bajar el canastillo con los mandos de base']),
      H('Camión plataforma mal estabilizado o en pendiente', 'Volcamiento del camión / caída del canastillo', ['Estabilizadores abajo con placas, sobre pavimento firme (no sobre tapas de cámara ni bordes)', 'Freno de mano y cuñas en las ruedas', 'No subir más de lo que indica la placa del canastillo']),
      H('Circuito de alumbrado o luminaria energizada', 'Contacto eléctrico directo', ['Cortar en el tablero o empalme y dejar candado y tarjeta con el nombre del técnico', 'Probar el detector de tensión y luego verificar que no hay tensión en la luminaria', 'Guantes dieléctricos clase 0 y herramientas aisladas']),
      H('Líneas de distribución (baja y media tensión) cercanas al canastillo', 'Contacto eléctrico / arco eléctrico', ['Mirar las líneas antes de subir y posicionar el canastillo lejos de ellas', 'Si no se puede trabajar a distancia segura de la red, no subir y pedir corte a la distribuidora', 'El compañero de abajo vigila la distancia mientras se mueve el brazo']),
      H('Falla de aislación en poste, brazo o gabinete', 'Contacto eléctrico indirecto', ['Pasar el detector de tensión por el poste, la tapa de registro y el gabinete antes de tocarlos', 'Si hay tensión en partes metálicas: no tocar, cortar el circuito y cercar', 'Revisar que el conductor de tierra del poste esté conectado']),
      H('Herramientas y piezas en altura', 'Golpeado por caída de objetos (personal o peatones)', ['Herramientas y piezas dentro del canastillo o amarradas', 'Nadie bajo el canastillo; peatones desviados', 'Casco con barbiquejo para todos']),
      H('Trabajo nocturno o con baja visibilidad', 'Atropello / caída / golpes', ['Foco o luces del camión iluminando el área de trabajo', 'Balizas encendidas y conos reflectantes', 'El supervisor confirma al inicio del turno que el personal descansó']),
      H('Viento, lluvia o tormenta eléctrica', 'Caída / contacto eléctrico', ['Bajar el canastillo si el viento lo mueve o llueve fuerte', 'No trabajar con tormenta eléctrica', 'Guantes dieléctricos secos y en buen estado']),
    ],
    epp: ['Arnés de cuerpo completo con estrobo corto', 'Casco dieléctrico con barbiquejo', 'Guantes dieléctricos', 'Zapatos dieléctricos', 'Ropa de alta visibilidad', 'Lentes de seguridad'],
  },
  via_publica: {
    name: 'Trabajo en la vía pública',
    keywords: ['via publica', 'calzada', 'vereda', 'transito', 'calle', 'avenida', 'esquina', 'bandejon', 'desvio', 'senaliza', 'cono', 'barrera', 'peaton', 'rotonda', 'paradero'],
    steps: ['Evaluar el lugar y planificar el desvío', 'Instalar señalización y cierre de la zona', 'Ejecutar el trabajo dentro de la zona segregada', 'Retirar escombros, materiales y señalización'],
    hazards: [
      H('Vehículos que ingresan a la zona de trabajo', 'Atropello / choque', ['Camión de la brigada antes de la zona, con baliza, como protección', 'Conos y barreras cerrando la zona; señal de aproximación según DS 78 cap. 5', 'Un trabajador atento al tránsito mientras se instala la señalización']),
      H('Peatones que cruzan la zona', 'Golpeado por objetos / caída a excavación o cámara', ['Dejar un paso peatonal libre por fuera de la zona', 'Cinta de peligro alrededor de las barreras', 'Materiales y herramientas dentro de la zona o en el camión']),
      H('Señalización insuficiente de noche', 'Atropello', ['Conos reflectantes y balizas luminosas', 'Iluminar el área con focos del camión', 'Revisar que la señalización siga en su lugar durante el trabajo']),
      H('Terceros agresivos o hurto de materiales y herramientas', 'Agresión / lesiones', ['No discutir ni enfrentar: retirarse al camión y avisar a seguridad municipal o al 133', 'Trabajar siempre en pareja', 'Herramientas y materiales guardados en el camión']),
      H('Cámara subterránea abierta o sin tapa', 'Caída a distinto nivel', ['Cercar la cámara de inmediato con barreras o conos', 'Poner tapa provisoria si hay una compatible', 'Avisar a la empresa dueña y registrar con foto']),
    ],
    epp: ['Ropa de alta visibilidad', 'Casco', 'Zapatos de seguridad', 'Guantes'],
  },
  postes: {
    name: 'Montaje y retiro de postes',
    keywords: ['poste chocado', 'montaje de poste', 'retiro de poste', 'fundacion', 'canastillo de anclaje', 'hormigon', 'pernos de anclaje', 'camion grua', 'izar poste', 'reposicion de poste'],
    steps: ['Cortar la energía del circuito y aislar el poste dañado', 'Cerrar la zona y posicionar el camión grúa', 'Retirar el poste dañado', 'Preparar la fundación y los pernos de anclaje', 'Izar, aplomar y fijar el poste nuevo', 'Conectar, probar y retirar la señalización'],
    hazards: [
      H('Poste dañado inestable (choque)', 'Golpeado o aplastado por caída del poste', ['Tomar el poste con la grúa antes de soltar pernos o cortarlo', 'Nadie dentro de la altura del poste alrededor de la base', 'Bajar primero la luminaria y el brazo si están sueltos']),
      H('Izaje del poste con camión grúa', 'Golpeado por la carga / volcamiento de la grúa', ['Revisar en la tabla de carga que la grúa levanta el poste a ese radio', 'Estabilizadores abajo con placas', 'Cuerda guía para orientar el poste; un solo trabajador da las señales al operador']),
      H('Líneas eléctricas o de telecomunicaciones cercanas', 'Contacto eléctrico / corte de redes', ['Mirar las líneas antes de izar y elegir la posición de la grúa', 'Si la pluma queda cerca de la red, pedir corte a la distribuidora', 'Un trabajador vigila la distancia de la pluma a las líneas']),
      H('Excavación para la fundación', 'Caída a la excavación / contacto con redes enterradas', ['Pasar el detector de cables antes de excavar', 'Excavar a pala cerca de ductos y cables', 'Cercar la excavación y taparla si queda abierta']),
      H('Conductores energizados del poste', 'Contacto eléctrico', ['Cortar el circuito en el tablero con candado y tarjeta', 'Verificar con detector que los conductores no tienen tensión', 'Aislar con cinta o conectores las puntas que quedan expuestas']),
    ],
    epp: ['Casco con barbiquejo', 'Guantes', 'Zapatos de seguridad', 'Ropa de alta visibilidad', 'Guantes dieléctricos'],
  },
  telecom: {
    name: 'Cables y redes de telecomunicaciones',
    keywords: ['telecomunicacion', 'fibra', 'cable mensajero', 'cable colgando', 'cable bajo', 'camara de seguridad', 'videovigilancia', 'poste inteligente', 'gateway', 'sensor', 'antena', 'caseta'],
    steps: ['Evaluar el riesgo y cercar la zona', 'Identificar el cable y la empresa dueña', 'Instalar cable mensajero provisorio o retirar el elemento', 'Avisar a la empresa dueña y registrar'],
    hazards: [
      H('Cables colgando a baja altura sobre la calzada o vereda', 'Golpe o enganche de peatones y vehículos', ['Cercar la zona bajo el cable de inmediato', 'Levantar el cable con mensajero provisorio a altura segura', 'Avisar a la empresa dueña y registrar con foto']),
      H('Cable que puede estar energizado (confundido con red eléctrica)', 'Contacto eléctrico', ['Tratar todo cable caído como energizado', 'Verificar con detector de tensión antes de tocarlo', 'Manipular con guantes dieléctricos']),
      H('Trabajo desde escalera o canastillo', 'Caída de distinto nivel', ['Arnés anclado al canastillo', 'Escalera revisada, amarrada al poste y sujeta por el compañero', 'Tres puntos de apoyo al subir y bajar']),
    ],
    epp: ['Guantes dieléctricos', 'Casco con barbiquejo', 'Ropa de alta visibilidad', 'Lentes de seguridad'],
  },
  general: {
    name: 'Condiciones generales de faena',
    keywords: ['orden', 'aseo', 'limpieza', 'traslado', 'faena', 'obra', 'oficina', 'bodega', 'instalacion de faena'],
    steps: ['Revisión del área y condiciones', 'Ejecución de la tarea', 'Orden y aseo al terminar'],
    hazards: [
      H('Superficies resbaladizas o desniveles', 'Caída al mismo nivel', ['Orden y aseo permanente', 'Vías de tránsito despejadas', 'Señalizar desniveles']),
      H('Exposición a radiación UV', 'Quemaduras / daño ocular', ['Bloqueador solar FPS 50', 'Legionario y lentes con filtro UV', 'Hidratación (DS 594)']),
      H('Ruido de equipos', 'Hipoacusia', ['Protección auditiva', 'Programa PREXOR']),
      H('Clima (calor o frío extremo)', 'Estrés térmico', ['Pausas e hidratación', 'Ropa adecuada']),
    ],
    epp: ['Casco', 'Zapatos de seguridad', 'Lentes de seguridad', 'Bloqueador solar'],
  },
};

export const ACTIVITY_KEYS = Object.keys(ACTIVITIES);
// Actividad específica → genéricas que ya cubre (el asistente no las repite).
export const SUPERSEDES = { alumbrado: ['electrico', 'altura', 'via_publica'], postes: ['izaje', 'vehiculos', 'excavacion', 'alumbrado', 'electrico'], telecom: ['electrico'] };

// Texto normalizado para comparar: minúsculas, sin tildes, solo letras y números.
export const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['de', 'la', 'el', 'los', 'las', 'del', 'en', 'con', 'por', 'para', 'y', 'o', 'a', 'un', 'una', 'al', 'se', 'que', 'sin', 'sobre', 'trabajo', 'trabajos', 'realizar', 'tarea']);
export const tokens = (s) => norm(s).split(' ').filter((t) => t.length > 2 && !STOP.has(t));

// Actividades que el texto sugiere (por palabras clave).
export function detectActivities(text) {
  const t = ` ${norm(text)} `;
  return ACTIVITY_KEYS.filter((k) => k !== 'general' && ACTIVITIES[k].keywords.some((kw) => t.includes(` ${norm(kw)}`)));
}

// Entradas planas de la biblioteca: [{ activity, activity_name, hazard, risk, controls[], source }].
export function libraryEntries(companyEntries = []) {
  const out = [];
  for (const [k, a] of Object.entries(ACTIVITIES)) for (const h of a.hazards) out.push({ activity: k, activity_name: a.name, ...h, source: 'biblioteca' });
  for (const c of companyEntries) out.push({ activity: c.activity && ACTIVITIES[c.activity] ? c.activity : null, activity_name: ACTIVITIES[c.activity]?.name ?? 'Empresa', hazard: c.hazard, risk: c.risk, controls: c.controls ?? [], source: 'empresa' });
  return out;
}

// Filas IPER como entradas de sugerencia (las de la obra primero; coincide área o tarea cuando se informa).
export function iperEntries(rows, { siteId = null, area = '', task = '' } = {}) {
  const want = new Set([...tokens(area), ...tokens(task)]);
  return rows.map((r) => {
    const words = new Set(tokens(`${r.process} ${r.activity} ${r.hazard}`));
    let score = r.site_id === siteId ? 2 : 0;
    for (const w of want) if (words.has(w)) score += 1;
    return { activity: null, activity_name: `IPER · ${r.process}`, iper_id: r.id, hazard: r.hazard, risk: r.risk, controls: (r.controls ?? []).map((c) => c.text), level: r.level, source: 'iper', score };
  }).filter((e) => e.score > 0).sort((a, b) => b.score - a.score);
}

// Asistente local (sin IA): arma la secuencia de pasos con sus peligros, riesgos y controles desde la
// biblioteca, las entradas de la empresa y la matriz IPER de la obra que coinciden con la descripción.
export function localAssist({ description = '', task = '', area = '', activities = [], iper = [], company = [], responsible = '' }) {
  const text = `${task} ${description}`;
  const found = [...new Set([...activities.filter((a) => ACTIVITIES[a]), ...detectActivities(text)])];
  // Las actividades específicas ya incluyen los peligros de las genéricas: no se repiten pasos.
  const covered = new Set(found.flatMap((k) => SUPERSEDES[k] ?? []));
  const detected = found.filter((k) => !covered.has(k));
  const acts = detected.length ? detected : ['general'];
  const words = new Set(tokens(text));
  const matchScore = (e) => tokens(`${e.hazard} ${e.risk}`).filter((w) => words.has(w)).length;
  const row = (e) => ({ hazard: e.hazard, risk: e.risk, control: e.controls.join('; '), responsible });
  const steps = [];
  steps.push({ text: 'Preparación: revisar el área, herramientas y EPP; charla y firma de la AST', rows: [row(ACTIVITIES.general.hazards[0])] });
  for (const k of acts) {
    const a = ACTIVITIES[k];
    const own = company.filter((c) => c.activity === k);
    const pool = [...a.hazards, ...own.map((c) => ({ hazard: c.hazard, risk: c.risk, controls: c.controls ?? [] }))];
    // Repartimos los peligros entre los pasos típicos de la actividad (al menos uno por paso).
    a.steps.forEach((s, i) => {
      const mine = pool.filter((_, j) => j % a.steps.length === i);
      const picked = mine.length ? mine : [pool[i % pool.length]];
      steps.push({ text: s, rows: picked.map(row) });
    });
  }
  // Peligros de la IPER de la obra que coinciden con la tarea (máx. 4), como paso de revisión adicional.
  const fromIper = iper.filter((e) => e.score >= 2 || matchScore(e) > 0).slice(0, 4);
  if (fromIper.length) steps.splice(1, 0, { text: 'Controles de la matriz IPER de la obra para esta tarea', rows: fromIper.map((e) => ({ ...row(e), control: e.controls.join('; ') || 'Aplicar controles definidos en la IPER' })) });
  const extra = company.filter((c) => !c.activity && matchScore({ hazard: c.hazard, risk: c.risk }) > 0).slice(0, 3);
  if (extra.length) steps.push({ text: 'Riesgos propios de la empresa', rows: extra.map((c) => row({ ...c, controls: c.controls ?? [] })) });
  steps.push({ text: 'Término: orden y aseo, retiro de bloqueos y entrega del área', rows: [row(ACTIVITIES.general.hazards[0])] });
  const epp = [...new Set(acts.flatMap((k) => ACTIVITIES[k].epp))];
  return { activities: acts, steps, epp, notes: detected.length ? [] : ['No se reconoció una actividad específica: revisa y completa los peligros propios del trabajo.'] };
}
