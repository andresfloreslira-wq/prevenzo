// Botón de emergencia: tipos, gravedades y "Qué hacer ahora". Módulo puro (sin DOM): lo usan el servidor
// (correos y WhatsApp), la app y la página pública del QR. Debe funcionar sin señal, por eso vive en el teléfono.

export const ALERT_TYPES = [
  { key: 'accidente_trabajo', label: 'Accidente del trabajo', icon: '🚑' },
  { key: 'accidente_trayecto', label: 'Accidente de trayecto', icon: '🚗' },
  { key: 'incendio', label: 'Incendio', icon: '🔥' },
  { key: 'emergencia_medica', label: 'Emergencia médica / persona descompensada', short: 'Emergencia médica', icon: '🩺' },
  { key: 'derrame', label: 'Derrame o fuga de sustancia', short: 'Derrame o fuga', icon: '🛢️' },
  { key: 'sismo', label: 'Sismo / evacuación', icon: '🌎' },
  { key: 'riesgo_grave', label: 'Riesgo grave e inminente', short: 'Riesgo grave', icon: '⛔' },
  { key: 'otro', label: 'Otro', icon: '❗' },
];
export const TYPE_KEYS = ALERT_TYPES.map((t) => t.key);
export const typeLabel = (k) => ALERT_TYPES.find((t) => t.key === k)?.label ?? 'Emergencia';
export const typeShort = (k) => { const t = ALERT_TYPES.find((x) => x.key === k); return t?.short ?? t?.label ?? 'Emergencia'; };
export const typeIcon = (k) => ALERT_TYPES.find((t) => t.key === k)?.icon ?? '🚨';

export const SEVERITIES = [
  { key: 'leve', label: 'Leve', hint: 'Sin riesgo para la vida' },
  { key: 'grave', label: 'Grave', hint: 'Lesión importante o daño mayor' },
  { key: 'fatal', label: 'Fatal o vida en riesgo', hint: 'Persona inconsciente, sin respirar, atrapada o fallecida' },
];
export const SEVERITY_KEYS = SEVERITIES.map((s) => s.key);
export const severityLabel = (k) => SEVERITIES.find((s) => s.key === k)?.label ?? k;

export const ACCIDENT_TYPES = ['accidente_trabajo', 'accidente_trayecto'];

// Flujo de aviso de fábrica (se crea la primera vez que la empresa usa el módulo).
const ALL_CHANNELS = ['push', 'email', 'whatsapp'];
export const DEFAULT_RULES = () => [
  {
    id: 'todo-aviso', name: 'Todo aviso', active: true, types: [], severities: [], sites: [],
    levels: [
      { after_min: 0, recipients: [{ kind: 'role', role: 'prevencionista', channels: ALL_CHANNELS }, { kind: 'role', role: 'admin_org', channels: ALL_CHANNELS }] },
      { after_min: 5, recipients: [{ kind: 'role', role: 'gerencia', channels: ALL_CHANNELS }] },
    ],
  },
  {
    id: 'grave-fatal', name: 'Grave o fatal', active: true, types: [], severities: ['grave', 'fatal'], sites: [],
    levels: [{ after_min: 0, recipients: [{ kind: 'role', role: 'gerencia', channels: ALL_CHANNELS }] }],
  },
];

// Teléfonos de emergencia de Chile (las llamadas funcionan sin datos móviles).
export const PHONES = {
  samu: { number: '131', label: 'SAMU (ambulancia)', icon: '🚑' },
  bomberos: { number: '132', label: 'Bomberos', icon: '🚒' },
  carabineros: { number: '133', label: 'Carabineros', icon: '🚓' },
};
export const NOTICE_PHONE = '600 42 000 22';

const SERIOUS_WORK = [
  'Protege la zona: detén la máquina o la energía y aleja a los demás.',
  'No muevas al accidentado, salvo peligro inmediato (fuego, derrumbe, gas).',
  'Llama al SAMU 131 o a la ambulancia de tu mutual.',
  'Avisa al organismo administrador (mutual) del accidente.',
  'Suspende de inmediato la faena afectada y evacúa si es necesario (Ley 16.744, art. 76).',
  `Notifica a la Inspección del Trabajo y a la SEREMI de Salud: ${NOTICE_PHONE}.`,
  'Preserva la escena: no ordenes ni retires nada hasta que llegue la autoridad.',
];

const GUIDE = {
  accidente_trabajo: {
    leve: [
      'Asegura la zona para que nadie más se lesione.',
      'Presta primeros auxilios básicos si sabes hacerlo.',
      'Lleva al trabajador a su organismo administrador (mutual); a otro centro solo si es urgencia vital.',
      'Avisa a tu jefatura y a prevención de riesgos.',
      'La empresa hace la DIAT (denuncia del accidente) dentro de 24 horas.',
    ],
    grave: SERIOUS_WORK,
    fatal: SERIOUS_WORK,
    phones: ['samu', 'bomberos', 'carabineros'],
  },
  accidente_trayecto: {
    all: [
      'Si hay heridos, presta primeros auxilios y llama al SAMU 131.',
      'Si fue un choque o atropello, llama a Carabineros 133 y pide la constancia o el parte.',
      'El trabajador debe atenderse en el organismo administrador (mutual).',
      'La DIAT la hace la empresa: junta pruebas del trayecto (parte, testigos, fotos, boletas).',
      'Avisa a la jefatura y a prevención de riesgos.',
    ],
    phones: ['samu', 'carabineros', 'bomberos'],
  },
  incendio: {
    all: [
      'Da la alarma y avisa a todos a viva voz.',
      'Evacúa por las vías señaladas hasta el punto de encuentro.',
      'Usa el extintor solo si es un amago y sabes usarlo; nunca dejes el fuego entre tú y la salida.',
      'Llama a Bomberos 132.',
      'Corta la energía y el gas solo si puedes hacerlo sin riesgo.',
      'No uses ascensores y no vuelvas a entrar.',
      'En el punto de encuentro, cuenta a las personas y avisa si falta alguien.',
    ],
    phones: ['bomberos', 'samu', 'carabineros'],
  },
  emergencia_medica: {
    all: [
      'Mantén la calma y no dejes sola a la persona.',
      'Llama al SAMU 131 (o a la ambulancia de tu mutual).',
      'Si no responde y no respira, inicia la RCP y pide el DEA si hay uno.',
      'Si es por calor, llévala a la sombra; dale agua solo si está consciente.',
      'No le des medicamentos.',
      'Busca a un brigadista o a quien sepa primeros auxilios.',
    ],
    phones: ['samu', 'bomberos', 'carabineros'],
  },
  derrame: {
    all: [
      'Aléjate y aleja a los demás; ubícate con el viento a tu espalda.',
      'No toques el producto ni generes chispas (no fumes ni enciendas equipos).',
      'Si es seguro, corta la fuente (válvula) y contén con material absorbente.',
      'Identifica el producto (etiqueta u hoja de datos de seguridad).',
      'Si hay fuga de gas o personas intoxicadas, llama a Bomberos 132 y al SAMU 131.',
      'Evita que llegue a desagües, suelo o cursos de agua.',
    ],
    phones: ['bomberos', 'samu', 'carabineros'],
  },
  sismo: {
    all: [
      'Durante el sismo: agáchate, cúbrete y afírmate; aléjate de ventanales y cargas suspendidas.',
      'Después: evacúa al punto de encuentro por las vías señaladas.',
      'Detén máquinas y corta la energía si es seguro.',
      'No uses ascensores.',
      'Cuenta a las personas y avisa de inmediato si falta alguien.',
      'En la costa, si el sismo te impidió estar de pie, evacúa a zona alta (sobre 30 m).',
    ],
    phones: ['bomberos', 'samu', 'carabineros'],
  },
  riesgo_grave: {
    all: [
      'Detén el trabajo y retira a las personas del lugar (Código del Trabajo, art. 184 bis).',
      'Señaliza y aísla la zona.',
      'Avisa a tu supervisor y a prevención de riesgos.',
      'No se reanuda hasta que el riesgo esté controlado.',
    ],
    phones: ['bomberos', 'samu', 'carabineros'],
  },
  otro: {
    all: [
      'Pon a salvo a las personas.',
      'Llama al número de emergencia que corresponda.',
      'Avisa a tu supervisor y a prevención de riesgos.',
    ],
    phones: ['samu', 'bomberos', 'carabineros'],
  },
};

// Pasos para un tipo y gravedad. Con vida en riesgo, la ambulancia va primero.
export function guideFor(type, severity) {
  const g = GUIDE[type] ?? GUIDE.otro;
  let steps = [...(g[severity] ?? g.all ?? g.grave ?? [])];
  if (severity === 'fatal' && !steps.some((s) => s.includes('131'))) steps = ['Llama de inmediato al SAMU 131.', ...steps];
  const phones = (g.phones ?? ['samu', 'bomberos', 'carabineros']).map((k) => PHONES[k]);
  return { steps, phones };
}

// Texto para compartir por WhatsApp (wa.me) desde el teléfono, sin la API.
export function shareText({ type, severity, siteName, description, affected, lat, lon, reporter }) {
  const lines = [`🚨 EMERGENCIA: ${typeLabel(type)} · ${severityLabel(severity)}`];
  if (siteName) lines.push(`Obra: ${siteName}`);
  if (affected) lines.push(`Afectado: ${affected}`);
  if (description) lines.push(`Detalle: ${description}`);
  if (lat !== null && lat !== undefined && lon !== null && lon !== undefined) lines.push(`Ubicación: https://maps.google.com/?q=${lat},${lon}`);
  if (reporter) lines.push(`Avisa: ${reporter}`);
  return lines.join('\n');
}

// Sirena y push urgente solo para accidentes (trabajo o trayecto) o gravedad grave / vida en riesgo.
// El resto llega como aviso normal (sin sirena). Lo usan el servidor y la app.
export const isCritical = (a) => Boolean(a) && (ACCIDENT_TYPES.includes(a.type) || a.severity === 'grave' || a.severity === 'fatal');

// ───────────── Protocolo de respuesta (lista de verificación) ─────────────
// Solo lo ven y marcan supervisión y prevención: son decisiones de quien dirige la respuesta.
export const PROTOCOL_ROLES = ['supervisor', 'prevencionista', 'admin_org'];
const I = {
  zona: 'Zona asegurada (energía detenida, personas alejadas)',
  auxilios: 'Atención de primeros auxilios',
  samu: 'SAMU 131 o ambulancia de la mutual llamada',
  traslado: 'Trabajador trasladado al organismo administrador (mutual)',
  mutual: 'Aviso al organismo administrador / DIAT',
  suspension: 'Faena suspendida (Ley 16.744 art. 76)',
  notificacion: `Notificación al ${NOTICE_PHONE} (Inspección del Trabajo y SEREMI)`,
  escena: 'Escena preservada hasta que llegue la autoridad',
  jefatura: 'Jefatura y prevención informadas',
  carabineros: 'Carabineros 133 llamado / constancia o parte',
  diat: 'DIAT de trayecto emitida por la empresa',
  pruebas: 'Pruebas del trayecto reunidas (parte, testigos, fotos)',
  alarma: 'Alarma dada',
  evacuacion: 'Evacuación y conteo completo',
  bomberos: 'Bomberos 132 llamado',
  energia: 'Energía y gas cortados',
  reingreso: 'Zona aislada: nadie reingresa sin autorización',
  acompanada: 'Persona acompañada en todo momento',
  rcp: 'RCP / DEA si corresponde',
  brigada: 'Brigadista o encargado a cargo',
  aislada: 'Zona aislada y personas alejadas',
  contencion: 'Fuente cortada y derrame contenido',
  producto: 'Producto identificado (hoja de datos de seguridad)',
  ambiente: 'Desagües, suelo y cursos de agua protegidos',
  maquinas: 'Máquinas detenidas y energía cortada',
  danos: 'Daños revisados antes de reingresar',
  detenido: 'Trabajo detenido y personas retiradas (art. 184 bis)',
  senalizada: 'Zona señalizada y aislada',
  controlado: 'Riesgo controlado antes de reanudar',
  personas: 'Personas a salvo',
  llamada: 'Emergencia llamada (131 / 132 / 133 según corresponda)',
};
const PROTOCOL = {
  accidente_trabajo: (sev) => (sev === 'leve'
    ? ['zona', 'auxilios', 'traslado', 'mutual', 'jefatura']
    : ['zona', 'auxilios', 'samu', 'mutual', 'suspension', 'notificacion', 'escena', 'jefatura']),
  accidente_trayecto: (sev) => [...(sev === 'leve' ? [] : ['samu']), 'auxilios', 'carabineros', 'traslado', 'diat', 'pruebas'],
  incendio: () => ['alarma', 'evacuacion', 'bomberos', 'energia', 'reingreso'],
  emergencia_medica: (sev) => ['acompanada', 'samu', 'auxilios', ...(sev === 'leve' ? [] : ['rcp']), 'brigada'],
  derrame: () => ['aislada', 'contencion', 'producto', 'bomberos', 'ambiente'],
  sismo: () => ['evacuacion', 'maquinas', 'danos'],
  riesgo_grave: () => ['detenido', 'senalizada', 'jefatura', 'controlado'],
  otro: () => ['personas', 'llamada', 'jefatura'],
};
export function protocolFor(type, severity) {
  const keys = (PROTOCOL[type] ?? PROTOCOL.otro)(severity);
  if (severity === 'fatal' && !keys.includes('samu')) keys.unshift('samu');
  return keys.map((key) => ({ key, label: I[key] }));
}
