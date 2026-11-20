// Integración con MantenPro.
//  · Configuración (sesión, permiso config.write): estado, conectar (genera la llave), cambiar obra, desconectar.
//  · API externa /api/ext/v1/* (llave "Authorization: Bearer pzk_…"): la usa el servidor de MantenPro.
//    Las escrituras reutilizan las mismas rutas y validaciones que la app (AST, hallazgos, horas).
import { HttpError, Reply } from '../lib/http.js';
import { uuid } from '../lib/validate.js';
import { listWorkers } from '../lib/people.js';
import { AST_OK, astTemplate } from '../lib/ast.js';
import { ACTIVITIES, localAssist } from '../lib/ast-library.js';
import { hasModule } from '../lib/modules.js';
import { normalizeRut } from '../lib/rut.js';
import {
  connectMantenpro, disconnectMantenpro, mantenproSiteId, mantenproStatus, orgForToken, serviceUser, setMantenproSite, touchMantenpro,
} from '../lib/mantenpro.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bearer(ctx) {
  const h = String(ctx.req.headers.authorization ?? '');
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

// Llave válida → contexto con el usuario técnico de la empresa y su obra.
function extContext(ctx, { write = false } = {}) {
  const orgId = orgForToken(ctx.db, bearer(ctx));
  if (!orgId) throw new HttpError(401, 'La llave de Prevenzo no es válida o fue reemplazada. Genera una nueva en Prevenzo → Configuración → Integraciones.');
  const user = serviceUser(ctx.db, orgId);
  if (!user) throw new HttpError(403, 'La empresa no está activa en Prevenzo.');
  if (write) {
    const ts = user.trial_status;
    const bs = user.billing_status;
    if (ts === 'vencida' || ts === 'suspendida' || bs === 'solo_lectura' || bs === 'suspendido') {
      throw new HttpError(402, 'La cuenta de la empresa en Prevenzo está en solo lectura (prueba terminada o pagos pendientes): no se pueden registrar AST ni hallazgos desde MantenPro.');
    }
  }
  const siteId = mantenproSiteId(ctx.db, orgId);
  const site = siteId ? ctx.db.prepare('SELECT id, name FROM sites WHERE id = ? AND org_id = ? AND COALESCE(active, 1) = 1').get(siteId, orgId) : null;
  if (!site) throw new HttpError(409, 'Falta elegir la obra de MantenPro en Prevenzo → Configuración → Integraciones.');
  touchMantenpro(ctx.db, orgId, ctx.now());
  return { orgId, user, site };
}

// Ejecuta una ruta interna de la app como el usuario técnico (mismas validaciones y efectos).
function runAs(router, ctx, ext, method, path, body) {
  const m = router.match(method, path);
  if (!m) throw new HttpError(500, 'Ruta interna no disponible.');
  return m.route.handler({ ...ctx, user: ext.user, params: m.params, body, query: {} });
}

const workersByRut = (db, orgId) => new Map(db.prepare('SELECT id, rut, full_name, active FROM workers WHERE org_id = ?').all(orgId).map((w) => [w.rut, w]));

export default function register(router) {
  // ───────────── Configuración (en Prevenzo) ─────────────
  router.add('GET', '/api/integrations/mantenpro', { perm: 'config.write' }, (ctx) => ({
    ...mantenproStatus(ctx.db, ctx.user.org_id),
    sites: ctx.db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND COALESCE(active, 1) = 1 ORDER BY name').all(ctx.user.org_id),
  }));

  router.add('POST', '/api/integrations/mantenpro/connect', { perm: 'config.write' }, (ctx) => {
    const siteId = uuid(ctx.body.site_id, 'La obra');
    if (!ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(siteId, ctx.user.org_id)) throw new HttpError(404, 'La obra no existe.');
    const token = connectMantenpro(ctx.db, ctx.user.org_id, siteId, ctx.now());
    return { token, ...mantenproStatus(ctx.db, ctx.user.org_id) };
  });

  router.add('PUT', '/api/integrations/mantenpro', { perm: 'config.write' }, (ctx) => {
    const siteId = uuid(ctx.body.site_id, 'La obra');
    if (!ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(siteId, ctx.user.org_id)) throw new HttpError(404, 'La obra no existe.');
    setMantenproSite(ctx.db, ctx.user.org_id, siteId);
    return mantenproStatus(ctx.db, ctx.user.org_id);
  });

  router.add('DELETE', '/api/integrations/mantenpro', { perm: 'config.write' }, (ctx) => {
    disconnectMantenpro(ctx.db, ctx.user.org_id);
    return mantenproStatus(ctx.db, ctx.user.org_id);
  });

  // ───────────── API externa (la llama MantenPro) ─────────────
  router.add('GET', '/api/ext/v1/ping', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx);
    const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ext.orgId);
    return { ok: true, org: org?.name ?? null, site: ext.site, user: ext.user.full_name };
  });

  // Trabajadores con su semáforo de documentos y su estado del día (charla y AST).
  router.add('GET', '/api/ext/v1/workers', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx);
    const date = DATE_RE.test(ctx.query.date ?? '') ? ctx.query.date : ctx.today;
    const workers = listWorkers(ctx.db, ext.orgId, { today: date });
    const day = (kind) => {
      const rows = ctx.db.prepare(`SELECT x.worker_id, COALESCE(a.status, 'vigente') AS status FROM charlas c JOIN charla_attendees x ON x.charla_id = c.id
        LEFT JOIN ast_records a ON a.charla_id = c.id
        WHERE c.org_id = ? AND c.kind = ? AND COALESCE(a.work_date, date(c.performed_at, 'localtime')) = ?`).all(ext.orgId, kind, date);
      const m = new Map();
      for (const r of rows) if (!m.has(r.worker_id) || AST_OK.includes(r.status)) m.set(r.worker_id, r.status);
      return m;
    };
    const asts = day('ast');
    const charlas = day('charla5');
    return {
      date,
      org_site: ext.site,
      workers: workers.map((w) => ({
        rut: w.rut, rut_fmt: w.rut_fmt, name: w.full_name, job_title: w.job_title, site: w.site_name, worst: w.worst,
        docs: w.docs.filter((d) => d.applies).map((d) => ({ name: d.name, light: d.light, expires_on: d.expires_on, has_file: Boolean(d.file_id) })),
        ast_today: asts.has(w.id) ? { status: asts.get(w.id), ok: AST_OK.includes(asts.get(w.id)) } : null,
        charla_today: charlas.has(w.id),
      })),
    };
  });

  // Plantilla de AST para la app de terreno (funciona sin señal): pasos, peligros y controles por tipo de trabajo,
  // con la biblioteca de Prevenzo y los peligros propios de la empresa.
  router.add('GET', '/api/ext/v1/ast/template', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx);
    const t = astTemplate(ctx.db, ext.orgId);
    const responsible = String(ctx.query.responsible ?? 'Jefe de cuadrilla').slice(0, 80);
    const keys = String(ctx.query.acts ?? 'alumbrado,via_publica,postes').split(',').map((k) => k.trim()).filter((k) => ACTIVITIES[k]).slice(0, 8);
    const presets = Object.fromEntries(keys.map((k) => [k, { name: ACTIVITIES[k].name, ...localAssist({ activities: [k], company: t.hazards ?? [], responsible }) }]));
    return { min_description: t.min_description, require_responsible: t.require_responsible, epp_options: t.epp_options, presets };
  });

  // AST del turno firmada en la app de terreno de MantenPro. Los asistentes llegan por RUT.
  router.add('POST', '/api/ext/v1/ast', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx, { write: true });
    const b = ctx.body ?? {};
    const byRut = workersByRut(ctx.db, ext.orgId);
    const unknown = [];
    const attendees = (Array.isArray(b.attendees) ? b.attendees : []).map((a) => {
      const rut = normalizeRut(a?.rut);
      const w = rut ? byRut.get(rut) : null;
      if (!w || !w.active) { unknown.push(a?.name || a?.rut || 'sin RUT'); return null; }
      return { worker_id: w.id, signature: a.signature, signed_at: a.signed_at };
    }).filter(Boolean);
    if (unknown.length) throw new HttpError(422, `No están en Prevenzo (o están inactivos): ${unknown.join(', ')}. Agrégalos en Personas con su RUT.`);
    return runAs(router, ctx, ext, 'POST', '/api/charlas', {
      id: b.id, site_id: ext.site.id, kind: 'ast', topic: b.topic, notes: b.notes, performed_at: b.performed_at,
      lat: b.lat, lon: b.lon, accuracy: b.accuracy, gps_at: b.gps_at, attendees, ast: b.ast,
    });
  });

  // Hallazgo de seguridad reportado en terreno (con fotos y GPS).
  router.add('POST', '/api/ext/v1/findings', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx, { write: true });
    const b = ctx.body ?? {};
    const by = typeof b.reported_by === 'string' ? b.reported_by.trim().slice(0, 80) : '';
    return runAs(router, ctx, ext, 'POST', '/api/findings', {
      id: b.id, site_id: ext.site.id, description: by ? `${String(b.description ?? '').trim()} (reportado por ${by} en MantenPro)` : b.description,
      area: b.area, severity: b.severity, lat: b.lat, lon: b.lon, accuracy: b.accuracy, gps_at: b.gps_at, photos: b.photos, origin: b.origin,
    });
  });

  // Horas hombre del mes (para los índices de frecuencia y gravedad).
  router.add('PUT', '/api/ext/v1/hours', { auth: false, ext: true }, (ctx) => {
    const ext = extContext(ctx, { write: true });
    if (!hasModule({ modules: ext.user.org_modules }, 'accidentes')) throw new HttpError(403, 'La empresa no tiene el módulo de accidentes e índices en Prevenzo.');
    const b = ctx.body ?? {};
    const r = runAs(router, ctx, ext, 'PUT', '/api/hours', { site_id: ext.site.id, month: b.month, hours: b.hours, workers_avg: b.workers_avg });
    return r instanceof Reply ? r : { ok: true, ...r };
  });
}
