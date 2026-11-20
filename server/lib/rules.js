// Reglas de negocio puras (sin base de datos): fáciles de probar.

export const SEVERITIES = ['leve', 'grave', 'critico'];
export const STATUSES = ['abierto', 'en_ejecucion', 'por_verificar', 'cerrado'];
export const DEFAULT_DUE_DAYS = { critico: 1, grave: 7, leve: 30 };

const pad = (n) => String(n).padStart(2, '0');
export const todayISO = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

// Día calendario local de un instante guardado en UTC (así "hoy" y los cierres usan la misma referencia).
export const localDate = (isoTimestamp) => todayISO(new Date(isoTimestamp));

const toUTC = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
export const addDaysISO = (iso, n) => new Date(toUTC(iso) + n * 86400000).toISOString().slice(0, 10);
export const diffDays = (aIso, bIso) => Math.round((toUTC(aIso) - toUTC(bIso)) / 86400000);

export function dueOn(severity, policies = {}, from = todayISO()) {
  const days = policies[severity] ?? DEFAULT_DUE_DAYS[severity];
  if (days === undefined) throw new Error(`Criticidad desconocida: ${severity}`);
  return addDaysISO(from, days);
}

// Semáforo de un documento. doc = null significa que el trabajador no lo tiene.
export function docLight(doc, type, today = todayISO()) {
  if (!doc) return 'rojo';
  if (!type.expires || !doc.expires_on) return 'verde';
  const left = diffDays(doc.expires_on, today);
  if (left < 0) return 'rojo';
  return left <= type.warn_days ? 'amarillo' : 'verde';
}

export const isOverdue = (finding, today = todayISO()) => finding.status !== 'cerrado' && finding.due_on < today;

// ───────────── Permisos por rol ─────────────
export const ALL_PERMISSIONS = [
  'dashboard.read', 'findings.read', 'findings.create', 'findings.advance', 'findings.verify',
  'people.read', 'people.write', 'charlas.read', 'charlas.write',
  'inspections.read', 'inspections.write', 'reports.read', 'config.write', 'users.admin',
  'accidents.read', 'accidents.write', 'accidents.manage', 'iper.read', 'iper.write',
  'permits.read', 'permits.request', 'permits.approve',
  'sgi.read', 'sgi.write', 'sgi.approve', 'sgi.participate', 'programs.read', 'karin.cases', 'committee.manage',
  // Bodega de EPP y ropa de trabajo: ver stock e informes, gestionar compras/ajustes, y entregar con firma.
  'bodega.read', 'bodega.write', 'epp.deliver',
];

export const PERMISSIONS = {
  admin_org: ALL_PERMISSIONS,
  prevencionista: ALL_PERMISSIONS.filter((p) => p !== 'users.admin'),
  supervisor: [
    'dashboard.read', 'findings.read', 'findings.create', 'findings.advance', 'people.read',
    'charlas.read', 'charlas.write', 'inspections.read', 'inspections.write',
    'accidents.read', 'accidents.write', 'iper.read', 'permits.read', 'permits.request', 'permits.approve', 'sgi.participate', 'programs.read',
    'bodega.read', 'epp.deliver',
  ],
  gerencia: ['dashboard.read', 'findings.read', 'people.read', 'charlas.read', 'inspections.read', 'reports.read', 'accidents.read', 'iper.read', 'permits.read', 'sgi.read', 'sgi.approve', 'sgi.participate', 'programs.read', 'karin.cases', 'bodega.read'],
  mandante: ['dashboard.read', 'findings.read', 'people.read', 'reports.read', 'accidents.read', 'iper.read', 'permits.read'],
};

// Permisos efectivos de un usuario: los de su cargo (perfil de acceso definido por la empresa) o, sin cargo, los de su rol base.
export const effectivePerms = (user) => (Array.isArray(user?.perms) ? user.perms : PERMISSIONS[user?.role] ?? []);

// Acepta el rol (texto) o el usuario (con sus permisos efectivos en .perms, o solo .role).
export const can = (who, permission) => {
  if (who && typeof who === 'object') return effectivePerms(who).includes(permission);
  return PERMISSIONS[who]?.includes(permission) ?? false;
};

// Nombre y grupo de cada permiso, para armar cargos (perfiles de acceso) en Configuración → Usuarios.
export const PERMISSION_LABELS = {
  'dashboard.read': ['Panel', 'Ver el panel de inicio e indicadores'],
  'findings.read': ['Hallazgos', 'Ver hallazgos'],
  'findings.create': ['Hallazgos', 'Reportar hallazgos'],
  'findings.advance': ['Hallazgos', 'Avanzar los hallazgos asignados'],
  'findings.verify': ['Hallazgos', 'Verificar, rechazar y reabrir hallazgos'],
  'people.read': ['Personas', 'Ver trabajadores, documentos y EPP'],
  'people.write': ['Personas', 'Crear y editar trabajadores y sus documentos'],
  'charlas.read': ['Charlas y AST', 'Ver charlas y AST'],
  'charlas.write': ['Charlas y AST', 'Registrar charlas y AST'],
  'inspections.read': ['Inspecciones', 'Ver inspecciones'],
  'inspections.write': ['Inspecciones', 'Realizar inspecciones'],
  'accidents.read': ['Accidentes', 'Ver accidentes e incidentes'],
  'accidents.write': ['Accidentes', 'Reportar accidentes e incidentes'],
  'accidents.manage': ['Accidentes', 'Investigar y cerrar accidentes'],
  'iper.read': ['IPER', 'Ver la matriz IPER'],
  'iper.write': ['IPER', 'Editar la matriz IPER'],
  'permits.read': ['Permisos de trabajo', 'Ver permisos de trabajo'],
  'permits.request': ['Permisos de trabajo', 'Solicitar permisos de trabajo'],
  'permits.approve': ['Permisos de trabajo', 'Aprobar y cerrar permisos de trabajo'],
  'sgi.read': ['SGI/ISO', 'Ver el sistema de gestión (SGI)'],
  'sgi.write': ['SGI/ISO', 'Editar documentos y registros del SGI'],
  'sgi.approve': ['SGI/ISO', 'Aprobar documentos del SGI'],
  'sgi.participate': ['SGI/ISO', 'Participar (consultas, votaciones y sugerencias)'],
  'programs.read': ['Programas y Ley Karin', 'Ver programas preventivos'],
  'karin.cases': ['Programas y Ley Karin', 'Ver y gestionar denuncias Ley Karin (confidencial)'],
  'committee.manage': ['Programas y Ley Karin', 'Gestionar el Comité Paritario'],
  'bodega.read': ['Bodega', 'Ver stock, compras e informes de bodega'],
  'bodega.write': ['Bodega', 'Registrar compras, ajustes y artículos'],
  'epp.deliver': ['Bodega', 'Entregar EPP y ropa con firma'],
  'reports.read': ['Informes', 'Ver y descargar informes'],
  'config.write': ['Configuración y usuarios', 'Cambiar la configuración de la empresa y obras'],
  'users.admin': ['Configuración y usuarios', 'Administrar usuarios y cargos'],
};
export const PERMISSION_GROUPS = ['Panel', 'Hallazgos', 'Personas', 'Charlas y AST', 'Inspecciones', 'Accidentes', 'IPER', 'Permisos de trabajo', 'SGI/ISO', 'Programas y Ley Karin', 'Bodega', 'Informes', 'Configuración y usuarios'];
export const permissionList = () => PERMISSION_GROUPS.flatMap((g) => ALL_PERMISSIONS
  .filter((key) => (PERMISSION_LABELS[key]?.[0] ?? 'Configuración y usuarios') === g)
  .map((key) => ({ key, group: g, label: PERMISSION_LABELS[key]?.[1] ?? key })));

// Plantillas sugeridas de cargos (el administrador las crea con un clic; no se crean solas).
export const CARGO_TEMPLATES = [
  { name: 'Bodega', description: 'Encargado de bodega: stock, compras y entrega de EPP y ropa.', perms: ['dashboard.read', 'people.read', 'bodega.read', 'bodega.write', 'epp.deliver'] },
  { name: 'Coordinador', description: 'Revisa y autoriza permisos de trabajo, AST y charlas de sus obras; entrega EPP.', perms: [...new Set([...PERMISSIONS.supervisor, 'permits.approve', 'epp.deliver', 'reports.read'])] },
  { name: 'Jefe de terreno', description: 'Supervisión en terreno con entrega de EPP.', perms: [...new Set([...PERMISSIONS.supervisor, 'epp.deliver'])] },
  { name: 'RRHH', description: 'Recursos humanos: fichas de trabajadores, informes y consulta de bodega.', perms: ['dashboard.read', 'people.read', 'people.write', 'reports.read', 'bodega.read'] },
];

// ───────────── Ciclo de vida de un hallazgo ─────────────
const FLOW = {
  abierto: ['en_ejecucion'],
  en_ejecucion: ['por_verificar'],
  por_verificar: ['cerrado', 'en_ejecucion'],
  cerrado: ['abierto'],
};

export function checkTransition({ from, to, role, isAssignee, hasEvidence, note }) {
  if (!FLOW[from]?.includes(to)) return { ok: false, reason: 'Ese cambio de estado no está permitido.' };

  const verifier = can(role, 'findings.verify');
  const needsVerifier = to === 'cerrado' || from === 'cerrado' || (from === 'por_verificar' && to === 'en_ejecucion');
  if (needsVerifier && !verifier) {
    return { ok: false, reason: 'Solo el prevencionista puede verificar, rechazar o reabrir.' };
  }
  if (!needsVerifier && !verifier && !(isAssignee && can(role, 'findings.advance'))) {
    return { ok: false, reason: 'Solo el responsable o el prevencionista puede avanzar esta acción.' };
  }
  if ((to === 'por_verificar' || to === 'cerrado') && !hasEvidence) {
    return { ok: false, reason: 'Falta la foto de evidencia del cierre.' };
  }
  const needsNote = from === 'cerrado' || (from === 'por_verificar' && to === 'en_ejecucion');
  if (needsNote && !String(note ?? '').trim()) return { ok: false, reason: 'Indica el motivo.' };
  return { ok: true };
}
