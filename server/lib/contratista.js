// Módulo "contrato": contratos de mantención eléctrica en vía pública (p. ej. alumbrado público municipal).
// Plazos de respuesta en horas, cierre de zona de trabajo, equipos con pre-uso, requisitos por cargo,
// credencial con QR, turnos y fatiga, e informe mensual. Solo lo ven las empresas con el módulo activado.
import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError } from './http.js';
import { hasModule } from './modules.js';
import { saveCustom } from './form-custom.js';
import { storeUpload } from './uploads.js';
import { docLight } from './rules.js';

export const MODULE = 'contrato';

// ───────────── Plazos de respuesta (horas) ─────────────
// control: horas para dejar el lugar seguro (cortar energía, cercar, señalizar); repair: horas para reparar.
export const EVENT_KINDS = {
  falla_aislacion: { label: 'Falla de aislación con riesgo de contacto eléctrico', control: 2, repair: 24, controlLabel: 'Suprimir el riesgo: cortar la energía o cercar y señalizar' },
  tapa_camara: { label: 'Tapa de cámara subterránea municipal faltante o dañada', control: 2, repair: 24, controlLabel: 'Señalizar e instalar barreras' },
  tapa_tercero: { label: 'Cámara de otra empresa dañada o sin tapa', control: 2, repair: 4, controlLabel: 'Señalizar e informar a la empresa dueña', repairLabel: 'Tapa provisoria instalada' },
  emergencia: { label: 'Emergencia eléctrica o de telecomunicaciones en la vía pública', control: 2, repair: null, controlLabel: 'Suprimir el riesgo o cercar la zona' },
  danado: { label: 'Elementos dañados con riesgo (choque, manifestación, evento natural)', control: 3, repair: null, controlLabel: 'Retirar elementos dañados y aislar el circuito' },
  cable_bajo: { label: 'Cable de telecomunicaciones a baja altura', control: 3, repair: null, controlLabel: 'Cable mensajero provisorio instalado' },
  caseta: { label: 'Falla eléctrica en caseta de seguridad', control: null, repair: 6 },
  suministro: { label: 'Sin suministro eléctrico en otras instalaciones', control: null, repair: 24 },
  luminaria: { label: 'Luminaria o componente en falla', control: null, repair: 24 },
  protecciones: { label: 'Falla en protecciones eléctricas', control: null, repair: 24 },
  poste: { label: 'Poste inclinado, faltante o con base corroída', control: null, repair: 48 },
  gabinete: { label: 'Gabinete o tablero dañado o faltante', control: null, repair: 48 },
  conductores: { label: 'Conductores sustraídos o en mal estado', control: null, repair: 72 },
  otro: { label: 'Otro (plazos a definir)', control: null, repair: null, custom: true },
};
export const EVENT_STATUS = { abierto: 'Abierto', controlado: 'Riesgo controlado', reparado: 'Reparado', anulado: 'Anulado' };
export const eventCode = (n) => `E-${String(n).padStart(4, '0')}`;
const addHours = (iso, h) => new Date(new Date(iso).getTime() + h * 3600000).toISOString();

// Paso pendiente de un evento: 'control', 'repair' o null (terminado).
export function pendingStep(e) {
  if (e.status === 'anulado' || e.status === 'reparado') return null;
  if (e.control_due_at && !e.controlled_at) return 'control';
  return 'repair';
}
// Vencimiento y estado del paso pendiente.
export function decorateEvent(e, now = new Date()) {
  const step = pendingStep(e);
  const due = step === 'control' ? e.control_due_at : step === 'repair' ? e.repair_due_at : null;
  const start = step === 'control' ? e.notified_at : (e.controlled_at ?? e.notified_at);
  const left = due ? Math.round((new Date(due).getTime() - now.getTime()) / 60000) : null;
  const total = due ? Math.max(1, (new Date(due).getTime() - new Date(start).getTime()) / 60000) : null;
  const controlLate = Boolean(e.control_due_at && (e.controlled_at ? e.controlled_at > e.control_due_at : now.toISOString() > e.control_due_at));
  const repairLate = Boolean(e.repair_due_at && (e.repaired_at ? e.repaired_at > e.repair_due_at : (e.status !== 'anulado' && now.toISOString() > e.repair_due_at)));
  const k = EVENT_KINDS[e.kind] ?? EVENT_KINDS.otro;
  return {
    ...e, code: eventCode(e.number), kind_label: k.label, status_label: EVENT_STATUS[e.status],
    step, due_at: due, minutes_left: left, pct_used: total && left !== null ? Math.round(100 - (left / total) * 100) : null,
    overdue: left !== null && left < 0, control_late: controlLate, repair_late: repairLate,
    control_label: k.controlLabel ?? 'Controlar el riesgo', repair_label: k.repairLabel ?? 'Reparación terminada',
  };
}
export function eventDeadlines(kind, notifiedAt, { controlHours, repairHours } = {}) {
  const k = EVENT_KINDS[kind];
  const c = k.custom ? controlHours : k.control;
  const r = k.custom ? repairHours : k.repair;
  return { control_due_at: c ? addHours(notifiedAt, c) : null, repair_due_at: r ? addHours(notifiedAt, r) : null };
}

// ───────────── Cierre de zona de trabajo (DS 78/2012, cap. 5) ─────────────
export const ZONE_ITEMS = [
  { id: 'z1', text: 'Zona cerrada con barreras modulares (metálicas o de PVC celeste), continuas, estables y autosoportadas. Sin cinta ni malla como cierre' },
  { id: 'z2', text: 'Cinta de peligro de alta visibilidad continua alrededor del cierre' },
  { id: 'z3', text: 'Señalización transitoria de tránsito según DS 78/2012 cap. 5 (conos, señales de aproximación y desvío)' },
  { id: 'z4', text: 'Paso peatonal seguro habilitado si se ocupa la vereda o la calzada' },
  { id: 'z5', text: 'Letrero de obra visible y en buen estado (cuando corresponde)' },
  { id: 'z6', text: 'Camión o plataforma estabilizado y dentro de la zona segregada' },
  { id: 'z7', text: 'Personal con ropa de alta visibilidad y credencial visible' },
  { id: 'z8', text: 'Noche: elementos retrorreflectantes o balizas luminosas operativas', night: true },
  { id: 'z9', text: 'Noche: iluminación suficiente del área de trabajo', night: true },
];
export const zoneItems = (night) => ZONE_ITEMS.filter((i) => night || !i.night);

// ───────────── Equipos y pre-uso ─────────────
export const EQUIPMENT_KINDS = {
  plataforma: 'Camión con plataforma alzable (capacho)',
  grua: 'Camión grúa',
  alzahombre: 'Plataforma alza-hombre',
  horquilla: 'Grúa horquilla',
  camioneta: 'Camioneta',
  otro: 'Otro equipo',
};
export const EQUIPMENT_DOCS = ['Revisión técnica', 'Permiso de circulación', 'SOAP', 'Certificación del equipo de levante', 'Mantención preventiva'];
const PRE = (id, text, critical = true) => ({ id, text, critical });
const VEHICLE = [
  PRE('v1', 'Neumáticos, frenos y luces (incluida baliza) en buen estado'),
  PRE('v2', 'Sin fugas de aceite, combustible ni hidráulico'),
  PRE('v3', 'Extintor vigente, botiquín, conos y cuñas a bordo'),
  PRE('v4', 'Documentos del vehículo a bordo (revisión técnica, permiso, SOAP)', false),
  PRE('v5', 'Espejos, parabrisas y cinturones en buen estado', false),
];
export const PREUSE_ITEMS = {
  plataforma: [...VEHICLE,
    PRE('p1', 'Estabilizadores operativos, con placas de apoyo'),
    PRE('p2', 'Brazo y canastillo sin grietas, deformaciones ni pernos sueltos'),
    PRE('p3', 'Mandos del canastillo y de base funcionando; parada de emergencia probada'),
    PRE('p4', 'Descenso de emergencia operativo'),
    PRE('p5', 'Punto de anclaje del arnés en el canastillo en buen estado'),
    PRE('p6', 'Canastillo aislado sin daños (si es dieléctrico)', false)],
  grua: [...VEHICLE,
    PRE('g1', 'Estabilizadores operativos, con placas de apoyo'),
    PRE('g2', 'Cable, gancho con seguro, eslingas y grilletes inspeccionados'),
    PRE('g3', 'Limitador de carga y tabla de carga visibles y operativos'),
    PRE('g4', 'Alarma de retroceso y luces operativas')],
  alzahombre: [
    PRE('a1', 'Barandas, puerta y piso de la plataforma en buen estado'),
    PRE('a2', 'Mandos, parada de emergencia y descenso de emergencia probados'),
    PRE('a3', 'Ruedas, frenos y estabilizadores en buen estado'),
    PRE('a4', 'Batería o combustible y sin fugas hidráulicas'),
    PRE('a5', 'Punto de anclaje del arnés en buen estado')],
  horquilla: [
    PRE('h1', 'Horquillas y mástil sin grietas ni deformaciones'),
    PRE('h2', 'Frenos, dirección, bocina y alarma de retroceso operativos'),
    PRE('h3', 'Cinturón de seguridad y protección del operador'),
    PRE('h4', 'Sin fugas hidráulicas')],
  camioneta: [...VEHICLE, PRE('c1', 'Elementos de inspección a bordo (escalera, conos de 70 cm, barreras)', false)],
  otro: [PRE('o1', 'Equipo en buen estado general y sin daños visibles'), PRE('o2', 'Dispositivos de seguridad operativos')],
};

// ───────────── Requisitos por cargo ─────────────
export const SUGGESTED_DOCS = [
  { name: 'Licencia SEC clase A', expires: 1 },
  { name: 'Licencia SEC clase C', expires: 1 },
  { name: 'Licencia SEC clase D', expires: 1 },
  { name: 'Licencia de conducir profesional', expires: 1 },
  { name: 'Curso Técnicas de Trabajo y Rescate en Altura', expires: 1 },
  { name: 'Curso manejo y uso de extintores', expires: 1 },
  { name: 'Curso primeros auxilios básicos', expires: 1 },
  { name: 'Curso manejo manual de carga', expires: 1 },
];
const CURSOS = ['Curso manejo y uso de extintores', 'Curso primeros auxilios básicos', 'Curso manejo manual de carga'];
// Cargo (texto del trabajador) → documentos sugeridos.
export const SUGGESTED_RULES = [
  { re: /administrador|jefe de contrato/i, docs: ['Licencia SEC clase A'] },
  { re: /supervisor/i, docs: ['Licencia SEC clase C', ...CURSOS] },
  { re: /t[eé]cnico|electricista|liniero/i, docs: ['Licencia SEC clase D', 'Curso Técnicas de Trabajo y Rescate en Altura', ...CURSOS] },
  { re: /chofer|conductor|operador/i, docs: ['Licencia de conducir profesional', 'Curso Técnicas de Trabajo y Rescate en Altura', ...CURSOS] },
  { re: /ayudante|maestro|jornal/i, docs: [...CURSOS] },
];
export const COURSE_DAYS = 90; // las bases dan 3 meses desde el inicio del servicio para acreditar los cursos

// Requisitos que le faltan (o están vencidos) a cada trabajador según su cargo.
export function workerRequirements(db, orgId, workerIds, today) {
  const ids = [...new Set(workerIds)];
  if (!ids.length) return new Map();
  const workers = db.prepare(`SELECT id, full_name, job_title FROM workers WHERE org_id = ? AND id IN (${ids.map(() => '?').join(',')})`).all(orgId, ...ids);
  const reqs = db.prepare(`SELECT r.job_title, t.id, t.name, t.expires, t.warn_days FROM ct_requirements r JOIN document_types t ON t.id = r.type_id WHERE r.org_id = ? AND COALESCE(t.archived,0) = 0`).all(orgId);
  const byTitle = new Map();
  for (const r of reqs) { const k = norm(r.job_title); if (!byTitle.has(k)) byTitle.set(k, []); byTitle.get(k).push(r); }
  const docs = db.prepare(`SELECT worker_id, type_id, expires_on FROM worker_documents WHERE org_id = ? AND superseded = 0 AND worker_id IN (${ids.map(() => '?').join(',')})`).all(orgId, ...ids);
  const have = new Map(docs.map((d) => [`${d.worker_id}|${d.type_id}`, d]));
  const out = new Map();
  for (const w of workers) {
    const list = byTitle.get(norm(w.job_title)) ?? [];
    const items = list.map((t) => {
      const doc = have.get(`${w.id}|${t.id}`) ?? null;
      return { type_id: t.id, name: t.name, expires_on: doc?.expires_on ?? null, light: docLight(doc, t, today) };
    });
    out.set(w.id, { worker_id: w.id, full_name: w.full_name, job_title: w.job_title, items, missing: items.filter((i) => i.light === 'rojo').map((i) => i.name) });
  }
  return out;
}
export const norm = (s) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

// Líneas que impiden pedir un permiso de trabajo (solo empresas con el módulo).
export function requirementLines(db, orgId, workerIds, today) {
  const org = db.prepare('SELECT modules FROM organizations WHERE id = ?').get(orgId);
  if (!hasModule(org, MODULE)) return [];
  const lines = [];
  for (const r of workerRequirements(db, orgId, workerIds, today).values()) {
    if (r.missing.length) lines.push(`${r.full_name}: le falta o tiene vencido ${r.missing.join(', ')} (requisito de su cargo)`);
  }
  return lines;
}

// ───────────── Turnos y fatiga ─────────────
export const FATIGUE_QUESTIONS = [
  { id: 'f1', text: '¿Durmió al menos 6 horas antes de este turno?', ok: 'si' },
  { id: 'f2', text: '¿Se siente en condiciones de trabajar con seguridad?', ok: 'si' },
  { id: 'f3', text: '¿Tomó algún medicamento o sustancia que cause somnolencia?', ok: 'no' },
];
export const SHIFT_LIMITS = { max_shift_hours: 12, min_rest_hours: 10, week_hours: 42 };

// Avisos de jornada para una lista de turnos (ordenados por inicio): turno largo, descanso corto y semana excedida.
export function shiftWarnings(shifts, weekHours = SHIFT_LIMITS.week_hours) {
  const byWorker = new Map();
  for (const s of shifts) { if (!byWorker.has(s.worker_id)) byWorker.set(s.worker_id, []); byWorker.get(s.worker_id).push(s); }
  const warn = [];
  for (const [workerId, list] of byWorker) {
    list.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const weeks = new Map();
    list.forEach((s, i) => {
      const h = hoursBetween(s.starts_at, s.ends_at);
      if (h > SHIFT_LIMITS.max_shift_hours) warn.push({ worker_id: workerId, shift_id: s.id, kind: 'largo', text: `Turno de ${fmtH(h)} (máximo ${SHIFT_LIMITS.max_shift_hours} h)` });
      const prev = list[i - 1];
      if (prev) {
        const rest = hoursBetween(prev.ends_at, s.starts_at);
        if (rest >= 0 && rest < SHIFT_LIMITS.min_rest_hours) warn.push({ worker_id: workerId, shift_id: s.id, kind: 'descanso', text: `Descanso de ${fmtH(rest)} entre turnos (mínimo ${SHIFT_LIMITS.min_rest_hours} h)` });
      }
      if (!s.fit) warn.push({ worker_id: workerId, shift_id: s.id, kind: 'fatiga', text: 'Respondió que no está en condiciones o con riesgo de fatiga' });
      const wk = weekOf(s.starts_at);
      weeks.set(wk, (weeks.get(wk) ?? 0) + h);
    });
    for (const [wk, h] of weeks) if (h > weekHours) warn.push({ worker_id: workerId, week: wk, kind: 'semana', text: `${fmtH(h)} en la semana del ${wk} (jornada ${weekHours} h)` });
  }
  return warn;
}
export const hoursBetween = (a, b) => (new Date(b).getTime() - new Date(a).getTime()) / 3600000;
const fmtH = (h) => `${Math.round(h * 10) / 10} h`.replace('.', ',');
// Lunes (AAAA-MM-DD, hora de Chile) de la semana de un instante.
export function weekOf(iso) {
  const local = new Date(new Date(iso).toLocaleString('en-US', { timeZone: 'America/Santiago' }));
  const day = (local.getDay() + 6) % 7;
  local.setDate(local.getDate() - day);
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
}

// ───────────── Ajustes del contrato ─────────────
const SETTING_KEYS = { ct_name: 'name', ct_start_on: 'start_on', ct_mutual: 'mutual', ct_week_hours: 'week_hours' };
export function contractSettings(db, orgId) {
  const rows = db.prepare(`SELECT key, value FROM settings WHERE org_id = ? AND key IN (${Object.keys(SETTING_KEYS).map(() => '?').join(',')})`).all(orgId, ...Object.keys(SETTING_KEYS));
  const out = { name: '', start_on: '', mutual: '', week_hours: SHIFT_LIMITS.week_hours };
  for (const r of rows) out[SETTING_KEYS[r.key]] = r.key === 'ct_week_hours' ? Number(r.value) || SHIFT_LIMITS.week_hours : r.value;
  return out;
}
export function saveContractSettings(db, orgId, b) {
  const set = (k, v) => {
    if (v === '' || v === null || v === undefined) db.prepare('DELETE FROM settings WHERE org_id = ? AND key = ?').run(orgId, k);
    else db.prepare('INSERT INTO settings (org_id, key, value) VALUES (?,?,?) ON CONFLICT (org_id, key) DO UPDATE SET value = excluded.value').run(orgId, k, String(v));
  };
  if (b.name !== undefined) set('ct_name', String(b.name ?? '').trim().slice(0, 160));
  if (b.start_on !== undefined) {
    if (b.start_on && !/^\d{4}-\d{2}-\d{2}$/.test(b.start_on)) throw new HttpError(400, 'La fecha de inicio no es válida.');
    set('ct_start_on', b.start_on);
  }
  if (b.mutual !== undefined) set('ct_mutual', String(b.mutual ?? '').trim().slice(0, 80));
  if (b.week_hours !== undefined) {
    const n = Number(b.week_hours);
    if (!Number.isInteger(n) || n < 20 || n > 60) throw new HttpError(400, 'Las horas semanales deben estar entre 20 y 60.');
    set('ct_week_hours', n);
  }
}

// ───────────── Contenido inicial (una vez por empresa) ─────────────
export const SEED_PERMITS = {
  x_electrico_5_reglas: {
    name: 'Trabajo eléctrico · 5 reglas de oro',
    checklist: [
      { id: 'r1', text: '1. Corte efectivo de todas las fuentes de tensión (corte visible)', allow_na: false },
      { id: 'r2', text: '2. Bloqueo de los equipos de corte con candado y tarjeta personal (LOTO)', allow_na: false },
      { id: 'r3', text: '3. Ausencia de tensión verificada con detector probado antes y después de usarlo', allow_na: false },
      { id: 'r4', text: '4. Puesta a tierra y en cortocircuito de todas las fuentes posibles' },
      { id: 'r5', text: '5. Zona de trabajo señalizada y delimitada', allow_na: false },
      { id: 'r6', text: 'Técnico con licencia SEC vigente a cargo del trabajo', allow_na: false },
      { id: 'r7', text: 'EPP dieléctrico (guantes según tensión, casco dieléctrico, careta) y herramientas aisladas', allow_na: false },
      { id: 'r8', text: 'Si no es posible cortar la energía: trabajo con tensión autorizado, con procedimiento y distancias de seguridad' },
    ],
    sections: [{ id: 'saltura', name: 'Trabajo en altura con camión plataforma', required: false, items: [
      { id: 'h1', text: 'Pre-uso del camión plataforma realizado hoy y sin fallas' },
      { id: 'h2', text: 'Camión estabilizado sobre terreno firme y calzado' },
      { id: 'h3', text: 'Arnés con estrobo corto anclado al punto del canastillo' },
      { id: 'h4', text: 'Área bajo el canastillo segregada' },
      { id: 'h5', text: 'Viento y lluvia dentro de límites seguros' },
      { id: 'h6', text: 'Plan de rescate conocido por la brigada (descenso de emergencia)' },
    ] }],
    requiredDocs: [], requiresAst: true, requiresCharla: true,
  },
  x_excavacion_via_publica: {
    name: 'Excavación en vía pública',
    checklist: [
      { id: 'x1', text: 'Detector de cables subterráneos usado y redes marcadas en el terreno', allow_na: false },
      { id: 'x2', text: 'Planos de servicios consultados (agua, gas, telecomunicaciones, eléctrico)' },
      { id: 'x3', text: 'Excavación manual en áreas verdes y junto a redes existentes' },
      { id: 'x4', text: 'Raíces de 10 cm o más no se cortan (si hay, se informa al ITM)' },
      { id: 'x5', text: 'Zona cerrada con barreras continuas y cinta de peligro', allow_na: false },
      { id: 'x6', text: 'Señalización según DS 78/2012 cap. 5 y paso peatonal seguro', allow_na: false },
      { id: 'x7', text: 'Acopio a más de 0,6 m del borde; escombros retirados en el día' },
      { id: 'x8', text: 'Talud o entibación si la profundidad supera 1,5 m' },
    ],
    sections: [], requiredDocs: [], requiresAst: true, requiresCharla: true,
  },
  x_izaje_de_postes: {
    name: 'Izaje y montaje de postes (camión grúa)',
    checklist: [
      { id: 'i1', text: 'Pre-uso del camión grúa realizado hoy y sin fallas', allow_na: false },
      { id: 'i2', text: 'Peso del poste y radio de trabajo dentro de la tabla de carga', allow_na: false },
      { id: 'i3', text: 'Estabilizadores extendidos sobre placas y terreno firme', allow_na: false },
      { id: 'i4', text: 'Eslingas, grilletes y gancho con seguro inspeccionados' },
      { id: 'i5', text: 'Nadie bajo la carga; zona segregada con barreras', allow_na: false },
      { id: 'i6', text: 'Líneas eléctricas cercanas identificadas y a distancia segura' },
      { id: 'i7', text: 'Rigger designado y comunicación con el operador' },
    ],
    sections: [], requiredDocs: [], requiresAst: true, requiresCharla: true,
  },
};

export function ensureContract(db, orgId, userId) {
  const done = db.prepare("SELECT 1 FROM settings WHERE org_id = ? AND key = 'ct_seeded'").get(orgId);
  if (done) return false;
  const now = new Date().toISOString();
  for (const d of SUGGESTED_DOCS) {
    const ex = db.prepare('SELECT id, archived FROM document_types WHERE org_id = ? AND name = ?').get(orgId, d.name);
    if (!ex) db.prepare('INSERT INTO document_types (id, org_id, name, expires, required, warn_days) VALUES (?,?,?,?,0,30)').run(randomUUID(), orgId, d.name, d.expires);
  }
  const existing = new Set(db.prepare("SELECT key FROM form_custom WHERE org_id = ? AND kind = 'permit'").all(orgId).map((r) => r.key));
  for (const [key, data] of Object.entries(SEED_PERMITS)) if (!existing.has(key)) saveCustom(db, orgId, 'permit', key, data, userId, now);
  db.prepare("INSERT INTO settings (org_id, key, value) VALUES (?, 'ct_seeded', '1')").run(orgId);
  return true;
}

// ───────────── Fotos y archivos ─────────────
export function attachMedia(ctx, refKind, refId, photo, step) {
  const fileId = storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, photo, `${refKind}-${step ?? 'foto'}`);
  const meta = photo.meta ?? {};
  ctx.db.prepare('INSERT INTO ct_media (id, org_id, ref_kind, ref_id, step, file_id, lat, lon, taken_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(), ctx.user.org_id, refKind, refId, step ?? null, fileId, meta.lat ?? null, meta.lon ?? null, meta.taken_at ?? ctx.now().toISOString());
  return fileId;
}
export const mediaOf = (db, refKind, refId) => db.prepare(`SELECT m.id, m.step, m.file_id, m.lat, m.lon, m.taken_at, u.full_name AS taken_by_name FROM ct_media m
  JOIN files f ON f.id = m.file_id LEFT JOIN users u ON u.id = f.created_by WHERE m.ref_kind = ? AND m.ref_id = ? ORDER BY m.created_at`).all(refKind, refId)
  .map((m) => ({ ...m, url: `/api/files/${m.file_id}` }));

export const newToken = () => randomBytes(18).toString('base64url');

// ───────────── Avisos automáticos (cada minuto) ─────────────
// Plazos en horas: aviso al 50 %, al 80 % y al vencer, al responsable y a prevención y supervisores de la obra.
// Documentos de equipos: aviso 15 días antes y al vencer. Nunca avisa dos veces lo mismo (ct_alerts).
const LEVELS = [[100, 'vencido'], [80, 'pronto'], [50, 'mitad']];
export async function contractTick(db, now = new Date(), { push = null } = {}) {
  const { fieldRecipients, notifyUsers } = await import('./ast.js');
  const orgs = db.prepare(`SELECT id FROM organizations WHERE active = 1 AND modules LIKE '%"contrato"%'`).all().map((o) => o.id);
  let sent = 0;
  const mark = db.prepare('INSERT OR IGNORE INTO ct_alerts (ref_id, key) VALUES (?,?)');
  const userRow = db.prepare('SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users WHERE id = ? AND active = 1');
  for (const orgId of orgs) {
    const events = db.prepare("SELECT * FROM ct_events WHERE org_id = ? AND status IN ('abierto','controlado')").all(orgId).map((e) => decorateEvent(e, now));
    for (const e of events) {
      if (!e.due_at || e.pct_used === null) continue;
      const level = LEVELS.find(([p]) => e.pct_used >= p)?.[1];
      if (!level) continue;
      if (!mark.run(e.id, `${e.step}:${level}`).changes) continue;
      // Si salta varios niveles de una vez (servidor detenido), los anteriores quedan marcados para no repetirlos.
      for (const [, l] of LEVELS) if (l !== level) mark.run(e.id, `${e.step}:${l}`);
      const users = [...fieldRecipients(db, orgId, e.site_id ?? ''), e.assignee_id ? userRow.get(e.assignee_id) : null].filter(Boolean);
      const what = e.step === 'control' ? e.control_label : e.repair_label;
      const left = e.minutes_left;
      const title = level === 'vencido' ? `⛔ VENCIDO ${e.code}: ${what}` : `⏱️ ${e.code}: quedan ${left >= 60 ? `${Math.floor(left / 60)} h ${left % 60} min` : `${left} min`}`;
      const body = `${e.kind_label}${e.place ? ` · ${e.place}` : ''}. ${level === 'vencido' ? 'Se pasó el plazo del contrato: registra la acción y el motivo.' : `Plazo: ${what.toLowerCase()}.`}`;
      sent += notifyUsers(db, orgId, users, { topic: 'ct_plazo', refId: e.id, refKey: `${e.step}:${level}`, title, body, link: `#/contrato?e=${e.id}`, critical: level !== 'mitad' });
      if (push) await push(db, users.map((u) => u.id), { title, body, url: `/#/contrato?e=${e.id}`, tag: `ct-${e.id}` }).catch(() => {});
    }
    // Documentos de equipos por vencer o vencidos.
    const soon = new Date(now.getTime() + 15 * 86400000).toISOString().slice(0, 10);
    const today = now.toISOString().slice(0, 10);
    const docs = db.prepare(`SELECT d.id, d.name, d.expires_on, e.name AS equipment, e.site_id FROM ct_equipment_docs d JOIN ct_equipment e ON e.id = d.equipment_id
      WHERE d.org_id = ? AND d.superseded = 0 AND e.active = 1 AND d.expires_on IS NOT NULL AND d.expires_on <= ?`).all(orgId, soon);
    for (const d of docs) {
      const level = d.expires_on < today ? 'vencido' : 'pronto';
      if (!mark.run(d.id, `doc:${d.expires_on}:${level}`).changes) continue;
      const users = fieldRecipients(db, orgId, d.site_id ?? '', { supervisors: true });
      sent += notifyUsers(db, orgId, users, {
        topic: 'ct_equipo_doc', refId: d.id, refKey: `${d.expires_on}:${level}`, link: '#/checklist',
        title: `${level === 'vencido' ? 'Vencido' : 'Por vencer'}: ${d.name} de ${d.equipment}`,
        body: `${d.name} de ${d.equipment} ${level === 'vencido' ? 'venció' : 'vence'} el ${d.expires_on.split('-').reverse().join('-')}. Actualízalo para seguir usando el equipo.`,
      });
    }
  }
  return { sent };
}

// ───────────── Checklist en terreno editables por empresa (cierre de zona y pre-uso) ─────────────
// Cada empresa guarda solo sus diferencias en form_custom (kind 'ct_check'): nombre, preguntas y cargos que lo hacen.
// Claves: 'zona' y 'preuso_<tipo de equipo>'. Sin cargos elegidos, lo puede hacer cualquiera con el permiso.
export const CHECK_KEYS = ['zona', ...Object.keys(EQUIPMENT_KINDS).map((k) => `preuso_${k}`)];
const defaultCheck = (key) => (key === 'zona'
  ? { name: 'Cierre de zona de trabajo', items: ZONE_ITEMS.map((i) => ({ ...i })) }
  : { name: `Pre-uso: ${EQUIPMENT_KINDS[key.slice(7)]}`, items: (PREUSE_ITEMS[key.slice(7)] ?? PREUSE_ITEMS.otro).map((i) => ({ ...i })) });

export function checklistsFor(db, orgId) {
  const custom = Object.fromEntries(db.prepare("SELECT key, data_json FROM form_custom WHERE org_id = ? AND kind = 'ct_check'").all(orgId).map((r) => [r.key, JSON.parse(r.data_json)]));
  const out = {};
  for (const key of CHECK_KEYS) {
    const base = defaultCheck(key);
    const c = custom[key];
    out[key] = { key, kind: key === 'zona' ? 'zona' : 'preuso', name: c?.name || base.name, items: c?.items?.length ? c.items : base.items, cargos: c?.cargos ?? [], customized: Boolean(c) };
  }
  return out;
}
export const zoneItemsFor = (db, orgId, night) => checklistsFor(db, orgId).zona.items.filter((i) => night || !i.night);
export const preuseItemsFor = (db, orgId, kind) => (checklistsFor(db, orgId)[`preuso_${kind}`] ?? checklistsFor(db, orgId).preuso_otro).items;

// ¿Puede este usuario hacer el checklist? Prevención y administración siempre; el resto, si su cargo está elegido.
export const canDoCheck = (user, def) => !def.cargos.length || user.role === 'prevencionista' || user.role === 'admin_org' || def.cargos.includes(user.cargo_id);

export function cleanCheck(db, orgId, key, b) {
  if (!CHECK_KEYS.includes(key)) throw new HttpError(404, 'El checklist no existe.');
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!name) throw new HttpError(400, 'Falta el nombre del checklist.');
  const seen = new Set();
  const items = (Array.isArray(b.items) ? b.items : []).slice(0, 60).map((it, i) => {
    const text = String(it?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!text) return null;
    let id = typeof it.id === 'string' && /^[a-z0-9_]{1,24}$/.test(it.id) ? it.id : `q${Date.now().toString(36)}${i}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    return key === 'zona' ? { id, text, night: it.night === true } : { id, text, critical: it.critical !== false };
  }).filter(Boolean);
  if (!items.length) throw new HttpError(400, 'Deja al menos una pregunta.');
  const valid = new Set(db.prepare('SELECT id FROM job_profiles WHERE org_id = ?').all(orgId).map((r) => r.id));
  const cargos = [...new Set((Array.isArray(b.cargos) ? b.cargos : []).filter((c) => valid.has(c)))];
  return { name, items, cargos };
}
