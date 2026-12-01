// Turnos de trabajo de las cuadrillas: semana, alta, patrón (4x4, 7x7…), carga desde planilla y eliminación.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { int, list, str, uuid } from '../lib/validate.js';
import { csvToObjects } from '../lib/csv.js';
import { formatRut, normalizeRut } from '../lib/rut.js';
import { addDays, insertShifts, parseDay, parseTime, patternDays } from '../lib/turnos.js';

const monday = (day) => { const d = new Date(`${day}T12:00:00`); const w = (d.getDay() + 6) % 7; return addDays(day, -w); };

export default function register(router) {
  const siteOf = (ctx, id) => {
    if (!id) return null;
    const s = ctx.db.prepare('SELECT id FROM sites WHERE id = ? AND org_id = ? AND active = 1').get(id, ctx.user.org_id);
    if (!s) throw new HttpError(400, 'La obra no existe.');
    return s.id;
  };
  const workersOf = (ctx, ids) => {
    const out = list(ids, 'Los trabajadores', { max: 300 }).map((id) => uuid(id, 'El trabajador'));
    if (!out.length) throw new HttpError(400, 'Elige al menos un trabajador.');
    for (const id of out) if (!ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ? AND active = 1').get(id, ctx.user.org_id)) throw new HttpError(400, 'Un trabajador no existe o está inactivo.');
    return out;
  };
  const hhmm = (v, label) => { const t = parseTime(v); if (!t) throw new HttpError(400, `${label} no es válida (hh:mm).`); return t; };
  const date = (v, label) => { const d = parseDay(v); if (!d) throw new HttpError(400, `${label} no es válida.`); return d; };

  router.add('GET', '/api/turnos', { perm: 'people.read' }, (ctx) => {
    const week = monday(parseDay(ctx.query.week) ?? ctx.today);
    const end = addDays(week, 6);
    const site = ctx.query.site || null;
    const shifts = ctx.db.prepare(`SELECT t.id, t.worker_id, t.site_id, t.day, t.starts_at, t.ends_at, w.full_name, w.rut, w.job_title, s.name AS site_name
      FROM work_shifts t JOIN workers w ON w.id = t.worker_id LEFT JOIN sites s ON s.id = t.site_id
      WHERE t.org_id = ? AND t.day BETWEEN ? AND ?${site ? ' AND t.site_id = ?' : ''} ORDER BY w.full_name, t.starts_at`)
      .all(ctx.user.org_id, week, end, ...(site ? [site] : []))
      .map((t) => ({ ...t, rut_fmt: formatRut(t.rut), hours: Math.round(((new Date(t.ends_at) - new Date(t.starts_at)) / 3600000) * 10) / 10 }));
    return { week, days: Array.from({ length: 7 }, (_, i) => addDays(week, i)), shifts };
  });

  // Uno o varios trabajadores, uno o varios días seguidos, con el mismo horario.
  router.add('POST', '/api/turnos', { perm: 'people.write' }, (ctx) => {
    const b = ctx.body;
    const workers = workersOf(ctx, b.worker_ids);
    const siteId = siteOf(ctx, b.site_id);
    const from = date(b.day, 'La fecha');
    const to = b.until ? date(b.until, 'La fecha final') : from;
    if (to < from || to > addDays(from, 92)) throw new HttpError(400, 'El rango de fechas no es válido (máximo 3 meses).');
    const start = hhmm(b.start, 'La hora de inicio'); const end = hhmm(b.end, 'La hora de término');
    const rows = [];
    for (let d = from; d <= to; d = addDays(d, 1)) for (const w of workers) rows.push({ ref: d, worker_id: w, site_id: siteId, day: d, start, end });
    let r; tx(ctx.db, () => { r = insertShifts(ctx.db, ctx.user.org_id, ctx.user.id, rows, { randomUUID }); });
    return new Reply(201, { created: r.created, skipped: r.skipped.slice(0, 200), skipped_total: r.skipped.length });
  });

  // Patrón por bloques: p. ej. 4 días de trabajo y 4 de descanso desde el primer día de trabajo.
  router.add('POST', '/api/turnos/patron', { perm: 'people.write' }, (ctx) => {
    const b = ctx.body;
    const workers = workersOf(ctx, b.worker_ids);
    const siteId = siteOf(ctx, b.site_id);
    const from = date(b.from, 'El primer día de trabajo');
    const to = date(b.until, 'La fecha final');
    if (to < from || to > addDays(from, 366)) throw new HttpError(400, 'El rango de fechas no es válido (máximo un año).');
    const on = int(b.on, 'Los días de trabajo', { min: 1, max: 31 }); const off = int(b.off, 'Los días de descanso', { min: 0, max: 31 });
    const start = hhmm(b.start, 'La hora de inicio'); const end = hhmm(b.end, 'La hora de término');
    const rows = [];
    for (const d of patternDays(from, to, on, off)) for (const w of workers) rows.push({ ref: d, worker_id: w, site_id: siteId, day: d, start, end });
    let r; tx(ctx.db, () => { r = insertShifts(ctx.db, ctx.user.org_id, ctx.user.id, rows, { randomUUID }); });
    return new Reply(201, { created: r.created, skipped: r.skipped.slice(0, 200), skipped_total: r.skipped.length });
  });

  // Planilla (Excel guardado como CSV): RUT; Fecha; Inicio; Término; Obra (opcional).
  router.add('POST', '/api/turnos/importar', { perm: 'people.write' }, (ctx) => {
    const data = csvToObjects(str(ctx.body.csv, 'La planilla', { max: 2_000_000 }));
    if (!data.length) throw new HttpError(400, 'La planilla está vacía.');
    if (data.length > 5000) throw new HttpError(400, 'Máximo 5.000 turnos por planilla.');
    const byRut = new Map(ctx.db.prepare('SELECT id, rut FROM workers WHERE org_id = ? AND active = 1').all(ctx.user.org_id).map((w) => [normalizeRut(w.rut), w.id]));
    const bySite = new Map(ctx.db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND active = 1').all(ctx.user.org_id).map((s) => [s.name.trim().toLowerCase(), s.id]));
    const get = (r, ...keys) => { for (const k of keys) if (r[k]) return r[k]; return ''; };
    const rows = []; const skipped = [];
    data.forEach((r, i) => {
      const ref = `Fila ${i + 2}`;
      const rut = get(r, 'rut', 'run');
      const workerId = byRut.get(normalizeRut(rut));
      if (!workerId) { skipped.push({ ref, reason: `El RUT ${rut || '(vacío)'} no está en Personas` }); return; }
      const day = parseDay(get(r, 'fecha', 'dia')); const start = parseTime(get(r, 'inicio', 'entrada')); const end = parseTime(get(r, 'termino', 'salida', 'fin'));
      if (!day || !start || !end) { skipped.push({ ref, reason: 'Fecha u hora no válida (use dd-mm-aaaa y hh:mm)' }); return; }
      const obra = get(r, 'obra', 'contrato');
      const siteId = obra ? bySite.get(obra.trim().toLowerCase()) : null;
      if (obra && !siteId) { skipped.push({ ref, reason: `La obra «${obra}» no existe` }); return; }
      rows.push({ ref, worker_id: workerId, site_id: siteId, day, start, end });
    });
    let r; tx(ctx.db, () => { r = insertShifts(ctx.db, ctx.user.org_id, ctx.user.id, rows, { randomUUID }); });
    const all = [...skipped, ...r.skipped];
    return { created: r.created, skipped: all.slice(0, 200), skipped_total: all.length };
  });

  router.add('DELETE', '/api/turnos/:id', { perm: 'people.write' }, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM work_shifts WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'El turno no existe.');
    return { ok: true };
  });
}
