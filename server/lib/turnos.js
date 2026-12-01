// Turnos de trabajo: alta individual, patrón por bloques (p. ej. 4x4) y carga desde planilla.
// Las horas se interpretan en la hora local del servidor (la misma que usa el control diario).

export const DAY_MS = 86400000;

export const parseDay = (v) => {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
};

export const parseTime = (v) => {
  const m = String(v ?? '').trim().match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
};

export const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Inicio y término de un turno: si el término es menor o igual al inicio, termina al día siguiente (turno de noche).
export function shiftTimes(day, start, end) {
  const s = new Date(`${day}T${start}:00`);
  const e = new Date(`${end <= start ? addDays(day, 1) : day}T${end}:00`);
  return { starts_at: s.toISOString(), ends_at: e.toISOString(), hours: (e - s) / 3600000 };
}

// Días de trabajo de un patrón de bloques: `on` días trabajando y `off` descansando, desde `from` (primer día
// de trabajo) hasta `to` inclusive.
export function patternDays(from, to, on, off) {
  const out = [];
  const cycle = on + off;
  for (let i = 0, day = from; day <= to && i < 400; i += 1, day = addDays(day, 1)) if (i % cycle < on) out.push(day);
  return out;
}

/**
 * Inserta turnos validando trabajador, duración y cruces. Devuelve { created, skipped: [{ ref, reason }] }.
 * @param rows [{ ref, worker_id, site_id, day, start, end }]
 */
export function insertShifts(db, orgId, userId, rows, { randomUUID }) {
  const overlap = db.prepare('SELECT 1 FROM work_shifts WHERE worker_id = ? AND starts_at < ? AND ends_at > ?');
  const insert = db.prepare('INSERT INTO work_shifts (id, org_id, worker_id, site_id, day, starts_at, ends_at, created_by) VALUES (?,?,?,?,?,?,?,?)');
  const skipped = [];
  let created = 0;
  for (const r of rows) {
    const t = shiftTimes(r.day, r.start, r.end);
    if (t.hours > 24) { skipped.push({ ref: r.ref, reason: 'El turno dura más de 24 horas' }); continue; }
    if (overlap.get(r.worker_id, t.ends_at, t.starts_at)) { skipped.push({ ref: r.ref, reason: 'Se cruza con un turno ya registrado' }); continue; }
    insert.run(randomUUID(), orgId, r.worker_id, r.site_id ?? null, r.day, t.starts_at, t.ends_at, userId);
    created += 1;
  }
  return { created, skipped };
}

// Trabajadores en turno un día en una obra (turnos con esa obra, o sin obra y el trabajador asignado a ella).
export function onShift(db, orgId, siteId, day) {
  return db.prepare(`SELECT t.worker_id, t.starts_at, t.ends_at FROM work_shifts t JOIN workers w ON w.id = t.worker_id
    WHERE t.org_id = ? AND t.day = ? AND w.active = 1 AND (t.site_id = ? OR (t.site_id IS NULL AND w.site_id = ?))`).all(orgId, day, siteId, siteId);
}
