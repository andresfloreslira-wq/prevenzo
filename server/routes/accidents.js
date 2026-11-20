import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { int, oneOf, str, uuid } from '../lib/validate.js';
import { SEVERITIES, diffDays } from '../lib/rules.js';
import { decorateFinding, findExisting, requireOrgUser, requireSite, scopeClause } from '../lib/queries.js';
import { insertFinding } from '../lib/findings.js';
import { CLASSES, KINDS, countsForIndex, monthlyIndices, needsImmediateNotice } from '../lib/accidents.js';
import { lastMonths } from './riskmap.js';
import { dispatch, notifyRoles } from '../lib/notify.js';
import { senders } from './notifications.js';
import { formatRut } from '../lib/rut.js';
import { readGps } from '../lib/gps-block.js';

const STATUSES = ['abierto', 'investigado', 'cerrado'];
const MAX_PAST_MS = 400 * 86400000;

export const accidentCode = (n) => `A-${String(n).padStart(4, '0')}`;

function occurred(value, now) {
  const d = new Date(value);
  if (typeof value !== 'string' || Number.isNaN(d.getTime())) throw new HttpError(400, 'La fecha y hora del accidente no son válidas.');
  if (d.getTime() > now.getTime() + 10 * 60000) throw new HttpError(400, 'La fecha del accidente no puede ser futura.');
  if (now.getTime() - d.getTime() > MAX_PAST_MS) throw new HttpError(400, 'La fecha del accidente es demasiado antigua.');
  return d.toISOString();
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function loadAccident(ctx, id) {
  const scope = scopeClause(ctx, 'a.site_id');
  const row = ctx.db
    .prepare(`SELECT a.*, s.name AS site_name, w.full_name AS worker_name, w.rut AS worker_rut, w.job_title AS worker_job, u.full_name AS reported_by_name
              FROM accidents a JOIN sites s ON s.id = a.site_id LEFT JOIN workers w ON w.id = a.worker_id JOIN users u ON u.id = a.reported_by
              WHERE a.id = ? AND a.org_id = ?${scope.sql}`)
    .get(id, ctx.user.org_id, ...scope.params);
  if (!row) throw new HttpError(404, 'El accidente no existe.');
  return row;
}

const decorate = (a) => ({
  ...a,
  code: accidentCode(a.number),
  person: a.worker_name ?? a.injured_name ?? null,
  counts_for_index: countsForIndex(a),
  immediate_notice: needsImmediateNotice(a),
});

// Datos para los índices de un período (también lo usan Inicio y los informes).
export function indicesData(ctx, { siteId = null, months = 12 } = {}) {
  const monthList = lastMonths(ctx.today, months);
  const scope = scopeClause(ctx, 'site_id');
  const siteSql = siteId ? ' AND site_id = ?' : '';
  const siteParams = siteId ? [siteId] : [];
  const accidents = ctx.db
    .prepare(`SELECT kind, classification, lost_days, charged_days, date(occurred_at, 'localtime') AS occurred_local FROM accidents
              WHERE org_id = ? AND date(occurred_at, 'localtime') >= ?${siteSql}${scope.sql}`)
    .all(ctx.user.org_id, `${monthList[0]}-01`, ...siteParams, ...scope.params);
  const hours = ctx.db
    .prepare(`SELECT month, hours, workers_avg FROM worked_hours WHERE org_id = ? AND month >= ?${siteSql}${scope.sql}`)
    .all(ctx.user.org_id, monthList[0], ...siteParams, ...scope.params);
  const last = ctx.db
    .prepare(`SELECT MAX(date(occurred_at, 'localtime')) AS d FROM accidents WHERE org_id = ? AND kind = 'trabajo'
              AND classification IN ('con_tiempo_perdido','grave','fatal')${siteSql}${scope.sql}`)
    .get(ctx.user.org_id, ...siteParams, ...scope.params).d;
  return {
    ...monthlyIndices(accidents, hours, monthList),
    last_lost_time: last,
    days_without: last ? diffDays(ctx.today, last) : null,
  };
}

export default function register(router) {
  router.add('GET', '/api/accidents', { module: 'accidentes', perm: 'accidents.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'a.site_id');
    const where = ['a.org_id = ?'];
    const params = [ctx.user.org_id];
    if (ctx.query.site) { where.push('a.site_id = ?'); params.push(ctx.query.site); }
    if (ctx.query.year) {
      if (!/^\d{4}$/.test(ctx.query.year)) throw new HttpError(400, 'El año no es válido.');
      where.push("substr(date(a.occurred_at, 'localtime'), 1, 4) = ?"); params.push(ctx.query.year);
    }
    if (ctx.query.kind) { where.push('a.kind = ?'); params.push(oneOf(ctx.query.kind, KINDS, 'El tipo')); }
    const rows = ctx.db
      .prepare(`SELECT a.*, s.name AS site_name, w.full_name AS worker_name,
                       (SELECT COUNT(*) FROM findings f WHERE f.accident_id = a.id) AS actions,
                       (SELECT COUNT(*) FROM findings f WHERE f.accident_id = a.id AND f.status <> 'cerrado') AS open_actions
                FROM accidents a JOIN sites s ON s.id = a.site_id LEFT JOIN workers w ON w.id = a.worker_id
                WHERE ${where.join(' AND ')}${scope.sql} ORDER BY a.occurred_at DESC LIMIT 500`)
      .all(...params, ...scope.params)
      .map(decorate);
    return { accidents: rows };
  });

  router.add('GET', '/api/accidents/:id', { module: 'accidentes', perm: 'accidents.read' }, (ctx) => {
    const a = loadAccident(ctx, ctx.params.id);
    const actions = ctx.db
      .prepare(`SELECT f.id, f.number, f.description, f.severity, f.status, f.due_on, f.created_at, f.closed_at, u.full_name AS assignee_name
                FROM findings f LEFT JOIN users u ON u.id = f.assignee_id WHERE f.accident_id = ? ORDER BY f.number`)
      .all(a.id)
      .map((f) => decorateFinding(f, ctx.today));
    return { ...decorate(a), worker_rut_fmt: a.worker_rut ? formatRut(a.worker_rut) : null, actions };
  });

  router.add('POST', '/api/accidents', { module: 'accidentes', perm: 'accidents.write' }, (ctx) => {
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    const existing = findExisting(ctx.db, 'accidents', id, ctx.user.org_id);
    if (existing) return { id, code: accidentCode(existing.number), duplicate: true };

    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const kind = oneOf(b.kind, KINDS, 'El tipo');
    const classification = kind === 'incidente' ? 'sin_lesion' : oneOf(b.classification, CLASSES.filter((c) => c !== 'sin_lesion'), 'La clasificación');
    let workerId = null;
    if (b.worker_id) {
      workerId = uuid(b.worker_id, 'El trabajador');
      if (!ctx.db.prepare('SELECT 1 FROM workers WHERE id = ? AND org_id = ?').get(workerId, ctx.user.org_id)) throw new HttpError(400, 'El trabajador no existe.');
    }
    const injuredName = workerId ? null : str(b.injured_name, 'El nombre del afectado', { max: 160, optional: true });
    if (kind !== 'incidente' && !workerId && !injuredName) throw new HttpError(400, 'Indica quién se accidentó.');
    const data = {
      occurredAt: occurred(b.occurred_at, ctx.now()),
      description: str(b.description, 'La descripción', { max: 4000 }),
      area: str(b.area, 'El área', { max: 200, optional: true }),
      bodyPart: str(b.body_part, 'La parte del cuerpo', { max: 120, optional: true }),
      injury: str(b.injury, 'La lesión', { max: 200, optional: true }),
      gps: readGps(b, ctx.now()),
    };
    const created = tx(ctx.db, () => {
      const number = ctx.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS n FROM accidents WHERE org_id = ?').get(ctx.user.org_id).n;
      ctx.db.prepare(`INSERT INTO accidents (id, org_id, number, site_id, occurred_at, kind, classification, worker_id, injured_name, area, description,
                                             body_part, injury, lat, lon, gps_accuracy, gps_at, reported_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, ctx.user.org_id, number, site.id, data.occurredAt, kind, classification, workerId, injuredName, data.area, data.description,
          data.bodyPart, data.injury, data.gps.lat, data.gps.lon, data.gps.accuracy, data.gps.at, ctx.user.id);
      return { id, number, code: accidentCode(number) };
    });
    const urgent = needsImmediateNotice({ kind, classification });
    if (urgent) {
      // Aviso inmediato a prevención, administración y gerencia (bandeja, correo y WhatsApp según configuración).
      notifyRoles(ctx.db, ctx.user.org_id, ['admin_org', 'prevencionista', 'gerencia'], {
        topic: 'accident_serious', refId: id, link: '#/accidentes',
        title: `Accidente ${classification === 'fatal' ? 'FATAL' : 'GRAVE'} en ${site.name}`,
        body: `${created.code} · ${data.description.slice(0, 300)} · Suspender la faena y notificar a la Inspección del Trabajo y SEREMI de Salud.`,
      });
      dispatch(ctx.db, { now: ctx.now(), senders }).catch((err) => console.error('Error al enviar aviso de accidente:', err));
    }
    return new Reply(201, { ...created, immediate_notice: urgent });
  });

  router.add('PATCH', '/api/accidents/:id', { module: 'accidentes', perm: 'accidents.manage' }, (ctx) => {
    const a = loadAccident(ctx, ctx.params.id);
    const b = ctx.body;
    const pick = (key, fn) => (b[key] !== undefined ? fn(b[key]) : a[key]);
    const kind = pick('kind', (v) => oneOf(v, KINDS, 'El tipo'));
    let classification = pick('classification', (v) => oneOf(v, CLASSES, 'La clasificación'));
    if (kind === 'incidente') classification = 'sin_lesion';
    else if (classification === 'sin_lesion') throw new HttpError(400, 'Un accidente con lesión necesita otra clasificación.');
    const lost = pick('lost_days', (v) => int(v, 'Los días perdidos', { min: 0, max: 20000 }));
    const charged = pick('charged_days', (v) => int(v, 'Los días cargo', { min: 0, max: 20000 }));
    const status = pick('status', (v) => oneOf(v, STATUSES, 'El estado'));
    const rootCauses = pick('root_causes', (v) => str(v, 'Las causas básicas', { max: 4000, optional: true }));
    if (status !== 'abierto' && kind !== 'incidente' && !String(rootCauses ?? '').trim()) {
      throw new HttpError(409, 'Para dar por investigado o cerrar, registra las causas básicas.');
    }
    if (status === 'cerrado') {
      const open = ctx.db.prepare("SELECT COUNT(*) AS n FROM findings WHERE accident_id = ? AND status <> 'cerrado'").get(a.id).n;
      if (open > 0) throw new HttpError(409, `Quedan ${open} acción(es) correctiva(s) abiertas.`);
    }
    ctx.db.prepare(`UPDATE accidents SET kind = ?, classification = ?, lost_days = ?, charged_days = ?, status = ?, root_causes = ?,
                    immediate_causes = ?, diat_number = ?, body_part = ?, injury = ?, area = ?, description = ? WHERE id = ?`)
      .run(kind, classification, lost, charged, status, rootCauses,
        pick('immediate_causes', (v) => str(v, 'Las causas inmediatas', { max: 4000, optional: true })),
        pick('diat_number', (v) => str(v, 'El número de DIAT', { max: 60, optional: true })),
        pick('body_part', (v) => str(v, 'La parte del cuerpo', { max: 120, optional: true })),
        pick('injury', (v) => str(v, 'La lesión', { max: 200, optional: true })),
        pick('area', (v) => str(v, 'El área', { max: 200, optional: true })),
        pick('description', (v) => str(v, 'La descripción', { max: 4000 })),
        a.id);
    return { id: a.id, status };
  });

  // Acción correctiva: un hallazgo ligado al accidente, con plazo, responsable y cierre verificado.
  router.add('POST', '/api/accidents/:id/actions', { module: 'accidentes', perm: 'accidents.manage' }, (ctx) => {
    const a = loadAccident(ctx, ctx.params.id);
    if (a.status === 'cerrado') throw new HttpError(409, 'El accidente está cerrado.');
    const description = str(ctx.body.description, 'La acción', { max: 2000 });
    const severity = oneOf(ctx.body.severity ?? 'grave', SEVERITIES, 'La criticidad');
    const assigneeId = ctx.body.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(ctx.body.assignee_id, 'El responsable'), 'El responsable').id : null;
    const created = tx(ctx.db, () => insertFinding(ctx, {
      id: randomUUID(), siteId: a.site_id, accidentId: a.id, origin: 'incidente', description: `${accidentCode(a.number)}: ${description}`,
      area: a.area, severity, assigneeId, lat: a.lat, lon: a.lon, gpsAccuracy: a.gps_accuracy, gpsAt: a.gps_at,
    }));
    return new Reply(201, created);
  });

  router.add('GET', '/api/indices', { module: 'accidentes', perm: 'accidents.read' }, (ctx) => {
    const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
    const months = Number(ctx.query.months ?? 12);
    if (![3, 6, 12, 24].includes(months)) throw new HttpError(400, 'El período no es válido.');
    return indicesData(ctx, { siteId, months });
  });

  // Horas hombre por obra y mes (las ingresa el prevencionista; normalmente salen de remuneraciones).
  router.add('GET', '/api/hours', { module: 'accidentes', perm: 'accidents.read' }, (ctx) => {
    const year = ctx.query.year ?? ctx.today.slice(0, 4);
    if (!/^\d{4}$/.test(year)) throw new HttpError(400, 'El año no es válido.');
    const scope = scopeClause(ctx, 'site_id');
    const rows = ctx.db
      .prepare(`SELECT site_id, month, hours, workers_avg FROM worked_hours WHERE org_id = ? AND substr(month, 1, 4) = ?${scope.sql} ORDER BY month`)
      .all(ctx.user.org_id, year, ...scope.params);
    return { year, hours: rows };
  });

  router.add('PUT', '/api/hours', { module: 'accidentes', perm: 'accidents.manage' }, (ctx) => {
    const site = requireSite(ctx, uuid(ctx.body.site_id, 'La obra'));
    const month = String(ctx.body.month ?? '');
    if (!MONTH_RE.test(month)) throw new HttpError(400, 'El mes no es válido (AAAA-MM).');
    if (month > ctx.today.slice(0, 7)) throw new HttpError(400, 'No se pueden cargar horas de meses futuros.');
    const hours = Number(ctx.body.hours);
    const workers = Number(ctx.body.workers_avg ?? 0);
    if (!Number.isFinite(hours) || hours < 0 || hours > 50_000_000) throw new HttpError(400, 'Las horas trabajadas no son válidas.');
    if (!Number.isFinite(workers) || workers < 0 || workers > 100_000) throw new HttpError(400, 'La dotación promedio no es válida.');
    ctx.db.prepare(`INSERT INTO worked_hours (org_id, site_id, month, hours, workers_avg) VALUES (?,?,?,?,?)
                    ON CONFLICT (org_id, site_id, month) DO UPDATE SET hours = excluded.hours, workers_avg = excluded.workers_avg`)
      .run(ctx.user.org_id, site.id, month, hours, workers);
    return { site_id: site.id, month, hours, workers_avg: workers };
  });
}


