// Permisos de trabajo de alto riesgo: tipos, verificaciones previas y mediciones exigidas.

const q = (id, text) => ({ id, text });

export const PERMIT_TYPES = {
  altura: {
    name: 'Trabajo en altura',
    requiredDoc: 'Examen altura',
    checklist: [
      q('a1', 'Arnés de cuerpo completo y cabos inspeccionados, sin daños'),
      q('a2', 'Punto de anclaje o línea de vida certificados'),
      q('a3', 'Andamio o plataforma con tarjeta verde de habilitación'),
      q('a4', 'Área inferior segregada y señalizada'),
      q('a5', 'Condiciones climáticas aptas (viento, lluvia, iluminación)'),
      q('a6', 'Plan de rescate definido y conocido por el equipo'),
      q('a7', 'Herramientas amarradas para evitar caídas de objetos'),
    ],
    measurements: [],
  },
  caliente: {
    name: 'Trabajo en caliente',
    checklist: [
      q('c1', 'Área libre de materiales combustibles en un radio de 11 m o protegidos con mantas ignífugas'),
      q('c2', 'Extintor operativo en el lugar del trabajo'),
      q('c3', 'Vigía de fuego designado durante el trabajo'),
      q('c4', 'Vigilancia de 30 minutos al terminar'),
      q('c5', 'Equipos de soldadura y oxicorte inspeccionados'),
      q('c6', 'EPP para soldadura: careta, coleto, polainas y guantes'),
    ],
    measurements: [{ id: 'lel', label: 'Explosividad (% LIE)', unit: '%', max: 10, optional: true }],
  },
  confinado: {
    name: 'Espacio confinado',
    checklist: [
      q('e1', 'Energías y líneas de proceso aisladas y bloqueadas'),
      q('e2', 'Ventilación forzada instalada y funcionando'),
      q('e3', 'Vigía en el exterior durante todo el trabajo'),
      q('e4', 'Equipo de rescate y comunicación disponibles'),
      q('e5', 'Detector de gases calibrado y en uso continuo'),
      q('e6', 'Registro de entrada y salida de personas'),
    ],
    measurements: [
      { id: 'o2', label: 'Oxígeno', unit: '%', min: 19.5, max: 23.5 },
      { id: 'lel', label: 'Explosividad (% LIE)', unit: '%', max: 10 },
      { id: 'h2s', label: 'Ácido sulfhídrico (H₂S)', unit: 'ppm', max: 10 },
      { id: 'co', label: 'Monóxido de carbono (CO)', unit: 'ppm', max: 25 },
    ],
  },
  electrico: {
    name: 'Trabajo eléctrico',
    checklist: [
      q('el1', 'Equipo desenergizado con bloqueo y etiquetado personal (LOTO)'),
      q('el2', 'Ausencia de tensión verificada con instrumento probado'),
      q('el3', 'Puesta a tierra temporal instalada'),
      q('el4', 'Personal autorizado y calificado para la tarea'),
      q('el5', 'EPP dieléctrico y herramientas aisladas'),
      q('el6', 'Área delimitada y señalizada'),
    ],
    measurements: [],
  },
  excavacion: {
    name: 'Excavación',
    checklist: [
      q('x1', 'Interferencias subterráneas identificadas (planos, detector)'),
      q('x2', 'Talud o entibación según profundidad y tipo de suelo'),
      q('x3', 'Accesos y salidas con escalera cada 7,5 m'),
      q('x4', 'Barreras perimetrales y señalización'),
      q('x5', 'Acopio de material a más de 0,6 m del borde'),
    ],
    measurements: [],
  },
  izaje: {
    name: 'Izaje de cargas',
    checklist: [
      q('i1', 'Plan de izaje revisado (peso, radio y capacidad del equipo)'),
      q('i2', 'Operador y rigger certificados'),
      q('i3', 'Eslingas, grilletes y ganchos inspeccionados'),
      q('i4', 'Área de izaje segregada; nadie bajo la carga'),
      q('i5', 'Velocidad del viento dentro del límite del equipo'),
      q('i6', 'Estabilizadores extendidos sobre terreno firme'),
    ],
    measurements: [],
  },
};

export const MAX_HOURS = 12;

// Una medición está dentro del rango permitido.
export function measurementOk(def, value) {
  if (value === null || value === undefined || value === '') return Boolean(def.optional);
  const n = Number(value);
  if (!Number.isFinite(n)) return false;
  if (def.min !== undefined && n < def.min) return false;
  if (def.max !== undefined && n > def.max) return false;
  return true;
}

// Estado visible: un permiso aprobado está "vigente" en su horario y "vencido" al pasar la hora de término.
export function displayStatus(p, now = new Date()) {
  if (p.status !== 'aprobado') return p.status;
  const t = now.toISOString();
  if (t > p.ends_at) return 'vencido';
  if (t < p.starts_at) return 'aprobado';
  return 'vigente';
}

// ───────────── Checklists: respuestas, obligatorios y bloqueos ─────────────
export const ANSWERS = ['si', 'no', 'na'];
export const ANSWER_LABEL = { si: 'Sí', no: 'No', na: 'N/A' };

// Una respuesta puede venir como 'si' o como { answer, choice, note }.
export function readAnswer(raw) {
  if (raw === undefined || raw === null || raw === '') return { answer: null, choice: null, note: null };
  if (typeof raw === 'string') return { answer: raw, choice: null, note: null };
  if (typeof raw !== 'object') return { answer: '__bad__', choice: null, note: null };
  const t = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, n) : null);
  return { answer: raw.answer ?? null, choice: t(raw.choice, 120), note: t(raw.note, 300) };
}

// Llena los ítems con las respuestas. Lanza { status, message } (vía onError) con la primera respuesta inválida.
// strict: los obligatorios deben venir respondidos (si falta alguno → error 400).
export function fillItems(items, answers = {}, { strict = true, fail }) {
  return items.map((item) => {
    const a = readAnswer(answers?.[item.id]);
    if (a.answer === null) {
      if (strict && item.required !== false) fail(400, `Falta responder "${item.text}".`);
      return { ...item, answer: null, choice: null, note: null };
    }
    if (!ANSWERS.includes(a.answer)) fail(400, `La respuesta "${item.text}" no es válida.`);
    if (a.answer === 'na' && item.allow_na === false) fail(400, `"${item.text}" no admite "No aplica": debe cumplirse.`);
    if (a.choice && item.options?.length && !item.options.includes(a.choice)) fail(400, `La opción elegida en "${item.text}" no es válida.`);
    return { ...item, answer: a.answer, choice: a.choice, note: a.note };
  });
}

// Problemas de un conjunto de ítems: obligatorio sin responder o con "No" (bloquean); opcional con "No" (advertencia).
export function itemIssues(items) {
  const blockers = []; const warnings = [];
  for (const it of items) {
    if (it.required !== false && !it.answer) blockers.push(`Sin responder: ${it.text}`);
    else if (it.answer === 'no' && it.required !== false) blockers.push(`No cumple: ${it.text}`);
    else if (it.answer === 'no') warnings.push(`No cumple (opcional): ${it.text}`);
  }
  return { blockers, warnings };
}

// Checklists adicionales guardados en el permiso, alineados con los del tipo (los nuevos del tipo aparecen sin responder).
export function mergeSections(typeSections = [], stored = []) {
  const byId = new Map((stored ?? []).map((s) => [s.id, s]));
  const out = typeSections.map((s) => {
    const st = byId.get(s.id);
    const answers = new Map((st?.items ?? []).map((i) => [i.id, i]));
    return { id: s.id, name: s.name, required: s.required !== false, filled_at: st?.filled_at ?? null, filled_by_name: st?.filled_by_name ?? null,
      items: s.items.map((it) => ({ ...it, answer: answers.get(it.id)?.answer ?? null, choice: answers.get(it.id)?.choice ?? null, note: answers.get(it.id)?.note ?? null })) };
  });
  // Checklists que el tipo ya no tiene pero el permiso sí respondió: se conservan como registro.
  for (const st of stored ?? []) if (!typeSections.some((s) => s.id === st.id)) out.push({ ...st, required: false, retired: true });
  return out;
}

export function sectionIssues(sections) {
  const blockers = []; const warnings = [];
  for (const s of sections) {
    if (s.retired) continue;
    const answered = s.items.some((i) => i.answer);
    if (!answered) { if (s.required) blockers.push(`Checklist obligatorio sin llenar: ${s.name}`); continue; }
    const r = itemIssues(s.required ? s.items : s.items.map((i) => ({ ...i, required: false })));
    blockers.push(...r.blockers.map((b) => `${s.name} · ${b}`));
    warnings.push(...r.warnings.map((b) => `${s.name} · ${b}`));
  }
  return { blockers, warnings };
}
