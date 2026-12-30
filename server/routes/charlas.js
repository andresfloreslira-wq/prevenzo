import { PROGRAMS } from '../lib/programs.js';
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { list, oneOf, str, uuid } from '../lib/validate.js';
import { can } from '../lib/rules.js';
import { checkSignature } from '../lib/uploads.js';
import { findExisting, requireSite, scopeClause } from '../lib/queries.js';
import { formatRut } from '../lib/rut.js';
import { readGps } from '../lib/gps-block.js';
import { hasModule } from '../lib/modules.js';
import { loadStored } from '../lib/archive.js';
import { aiEnabled, askClaude } from '../lib/sgi-ai.js';
import { GUIDE_AI, buildGuidedAst, guideOf, parseGuideAi, suggestFor } from '../lib/ast-guide.js';
import { TALKS } from '../lib/talk-library.js';
import { listIper } from './iper.js';
import { ACTIVITIES, iperEntries, libraryEntries, localAssist } from '../lib/ast-library.js';
import {
  AST_STATUS, addAstEvent, astEvents, astTemplate, canAuthorize, charlaTopics, cleanAstBody, cleanDailyRules, dailyRules, fieldControl,
  fieldRecipients, loadAstRecord, localDay, locationHistory, notifyAuthor, notifyUsers, parseAiSteps, saveDailyRules, workerDocs,
} from '../lib/ast.js';
import { listArchive, tryArchive } from '../lib/doc-archive.js';
import { charlaDocHtml } from '../lib/field-docs.js';

const KINDS = ['charla5', 'ast'];
const MAX_ATTENDEES = 300;

const MAX_PAST_MS = 7 * 86400000; // tolerancia para registros hechos sin señal
const MAX_FUTURE_MS = 5 * 60000;

// Acepta la hora enviada por el teléfono solo si es razonable respecto de la hora del servidor.
function instant(value, fallback, now) {
  if (value === undefined || value === null || value === '') return fallback;
  const d = new Date(value);
  if (typeof value !== 'string' || Number.isNaN(d.getTime())) throw new HttpError(400, 'La fecha y hora no son válidas.');
  const offset = d.getTime() - now.getTime();
  if (offset < -MAX_PAST_MS || offset > MAX_FUTURE_MS) throw new HttpError(400, 'La fecha y hora del registro no son válidas. Revisa la hora del teléfono.');
  return d.toISOString();
}

function loadCharla(ctx, id) {
  const c = ctx.db.prepare(`SELECT c.*, s.name AS site_name, u.full_name AS conducted_by_name FROM charlas c
    JOIN sites s ON s.id = c.site_id JOIN users u ON u.id = c.conducted_by WHERE c.id = ? AND c.org_id = ?`).get(id, ctx.user.org_id);
  if (!c) throw new HttpError(404, 'El registro no existe.');
  return c;
}

function loadAst(ctx, id) {
  const c = loadCharla(ctx, id);
  if (c.kind !== 'ast') throw new HttpError(404, 'La AST no existe.');
  const ast = loadAstRecord(ctx.db, c.id);
  if (!ast) throw new HttpError(409, 'Esta AST es del formato simple anterior: no tiene autorización ni cambios de sector.');
  return { c, ast };
}

const archiveCharla = (ctx, c, event) => tryArchive({
  db: ctx.db, dataDir: ctx.dataDir, orgId: ctx.user.org_id, userId: ctx.user.id, entity: c.kind === 'ast' ? 'ast' : 'charla', entityId: c.id, event, siteId: c.site_id,
  label: `${localDay(c.performed_at)} ${c.topic}`, html: () => charlaDocHtml(ctx, c.id, { tiles: false }),
});

const SYSTEM_AI = `Eres prevencionista de riesgos en Chile (Ley 16.744, DS 44, DS 594) y ayudas a completar un Análisis Seguro de Trabajo (AST/ART) para un trabajo NO rutinario.
Responde SOLO un objeto JSON válido, sin texto adicional, con esta forma exacta:
{"activities":["<clave>"],"steps":[{"text":"paso de la secuencia","rows":[{"hazard":"peligro","risk":"riesgo","control":"medidas de control concretas separadas por ;","responsible":"cargo responsable"}]}],"epp":["..."],"notes":["advertencia breve"]}
Reglas: entre 3 y 10 pasos en orden de ejecución; cada paso con 1 a 4 filas; usa peligros y riesgos reales de la tarea; prioriza controles por jerarquía (eliminación, ingeniería, administrativos, EPP);
no inventes datos de la empresa; las claves válidas de actividad son: ${Object.keys(ACTIVITIES).join(', ')}.`;

export default function register(router) {
  router.add('GET', '/api/charlas', { perm: 'charlas.read' }, (ctx) => {
    const scope = scopeClause(ctx, 'c.site_id');
    const where = ['c.org_id = ?'];
    const params = [ctx.user.org_id];
    if (ctx.query.site) { where.push('c.site_id = ?'); params.push(ctx.query.site); }
    if (ctx.query.kind) { where.push('c.kind = ?'); params.push(oneOf(ctx.query.kind, KINDS, 'El tipo')); }
    if (ctx.query.month) { where.push("substr(date(c.performed_at, 'localtime'), 1, 7) = ?"); params.push(ctx.query.month); }
    if (ctx.query.status) { where.push("c.kind = 'ast' AND COALESCE(a.status, 'vigente') = ?"); params.push(oneOf(ctx.query.status, Object.keys(AST_STATUS), 'El estado')); }
    const charlas = ctx.db
      .prepare(`SELECT c.id, c.kind, c.topic, c.performed_at, c.site_id, c.lat, c.lon, s.name AS site_name, u.full_name AS conducted_by_name,
                       (SELECT COUNT(*) FROM charla_attendees x WHERE x.charla_id = c.id) AS attendees,
                       CASE WHEN c.kind = 'ast' THEN COALESCE(a.status, 'vigente') END AS ast_status, a.routine AS ast_routine, a.area AS ast_area
                FROM charlas c JOIN sites s ON s.id = c.site_id JOIN users u ON u.id = c.conducted_by LEFT JOIN ast_records a ON a.charla_id = c.id
                WHERE ${where.join(' AND ')}${scope.sql} ORDER BY c.performed_at DESC LIMIT 200`)
      .all(...params, ...scope.params)
      .map((c) => ({ ...c, ast_routine: c.ast_routine === null ? null : Boolean(c.ast_routine) }));
    return { charlas };
  });

  // ───────────── AST: ayudas para llenarla ─────────────
  // Plantilla de la empresa, actividades de la biblioteca y temas de charla.
  router.add('GET', '/api/ast/template', { perm: 'charlas.read' }, (ctx) => {
    const t = charlaTopics(ctx.db, ctx.user.org_id);
    const template = astTemplate(ctx.db, ctx.user.org_id);
    return {
      template,
      guide: guideOf(template),
      activities: Object.entries(ACTIVITIES).map(([key, a]) => ({ key, name: a.name, steps: a.steps, epp: a.epp })),
      ai: aiEnabled(),
      topics: [...t.topics.map((x) => ({ ...x, source: 'empresa' })), ...(t.hide_builtin ? [] : TALKS.map((x) => ({ topic: x.topic, points: x.points, category: x.rubro, source: 'biblioteca' })))],
    };
  });

  // Opciones de peligros → riesgos → medidas para la obra/área/tarea: matriz IPER, biblioteca y entradas de la empresa.
  router.add('GET', '/api/ast/options', { perm: 'charlas.write' }, (ctx) => {
    const site = ctx.query.site ? requireSite(ctx, uuid(ctx.query.site, 'La obra')) : null;
    const tpl = astTemplate(ctx.db, ctx.user.org_id);
    const iper = hasModule({ modules: ctx.user.org_modules }, 'iper') ? iperEntries(listIper(ctx), { siteId: site?.id, area: ctx.query.area ?? '', task: ctx.query.task ?? '' }) : [];
    return { entries: [...iper.slice(0, 80), ...libraryEntries(tpl.hazards)], epp_options: tpl.epp_options };
  });

  // Asistente: propone la secuencia de pasos con peligros, riesgos y controles (IA si está disponible; si no, reglas locales).
  router.add('POST', '/api/ast/assist', { perm: 'charlas.write' }, async (ctx) => {
    const b = ctx.body;
    const description = str(b.description, 'La descripción del trabajo', { min: 15, max: 4000 });
    const task = str(b.task, 'El trabajo', { max: 200, optional: true }) ?? '';
    const area = str(b.area, 'El área', { max: 200, optional: true }) ?? '';
    const site = b.site_id ? requireSite(ctx, uuid(b.site_id, 'La obra')) : null;
    const activities = list(b.activities, 'Las actividades', { max: 12 }).filter((a) => ACTIVITIES[a]);
    const tpl = astTemplate(ctx.db, ctx.user.org_id);
    const iper = hasModule({ modules: ctx.user.org_modules }, 'iper') ? iperEntries(listIper(ctx), { siteId: site?.id, area, task }) : [];
    const local = () => ({ source: 'reglas', ...localAssist({ description, task, area, activities, iper, company: tpl.hazards, responsible: str(b.responsible, 'El responsable', { max: 120, optional: true }) ?? '' }) });
    if (!aiEnabled()) return local();
    const context = {
      trabajo: task, area, obra: site?.name ?? '', descripcion: description, actividades_marcadas: activities,
      iper_de_la_obra: iper.slice(0, 15).map((e) => ({ peligro: e.hazard, riesgo: e.risk, controles: e.controls })),
      biblioteca_empresa: tpl.hazards.slice(0, 20),
    };
    const run = askClaude(SYSTEM_AI, [{ role: 'user', content: `Completa la AST de este trabajo no rutinario:\n${JSON.stringify(context)}` }], 2500).catch(() => null);
    const answer = await Promise.race([run, new Promise((r) => setTimeout(() => r(null), 30000))]);
    const parsed = parseAiSteps(answer);
    if (!parsed) return { ...local(), notes: ['El asistente de IA no respondió a tiempo o su respuesta no era válida: se usó la biblioteca de Prevenzo y la IPER de la obra.', ...local().notes] };
    return { source: 'ia', ...parsed, epp: parsed.epp.length ? parsed.epp : local().epp };
  });

  // AST guiada: revisa lo marcado y propone lo que falta (riesgos, medidas, pasos y alertas). Con IA si está activa;
  // si no, con las reglas de la guía. Usa la matriz IPER de la obra como contexto.
  router.add('POST', '/api/ast/guide/assist', { perm: 'charlas.write' }, async (ctx) => {
    const guide = guideOf(astTemplate(ctx.db, ctx.user.org_id));
    if (!guide) throw new HttpError(404, 'La empresa no usa la AST guiada.');
    const b = ctx.body;
    const types = list(b.types, 'Los tipos de trabajo', { max: 12 }).filter((id) => guide.types.some((t) => t.id === id));
    if (!types.length) throw new HttpError(400, 'Marca al menos un tipo de trabajo.');
    const conditions = list(b.conditions ?? [], 'Las condiciones', { max: 20 }).filter((id) => guide.conditions.some((c) => c.id === id));
    const marked = list(b.risks ?? [], 'Los riesgos', { max: 30 }).filter((id) => guide.risks.some((r) => r.id === id));
    const base = suggestFor(guide, { types, conditions });
    const local = { source: 'reglas', risks: base.risks.filter((id) => !marked.includes(id)), extra_measures: {}, steps: base.steps.map((s) => ({ text: s.text, risk_id: s.risk, risk: guide.risks.find((r) => r.id === s.risk)?.label ?? s.risk, control: s.control })), alerts: base.alerts };
    if (!aiEnabled()) return local;
    const site = b.site_id ? requireSite(ctx, uuid(b.site_id, 'La obra')) : null;
    const other = str(b.other, 'El otro trabajo', { max: 200, optional: true }) ?? '';
    const notes = str(b.notes, 'Las observaciones', { max: 600, optional: true }) ?? '';
    const address = str(b.address, 'La dirección', { max: 200, optional: true }) ?? '';
    const iper = hasModule({ modules: ctx.user.org_modules }, 'iper') ? iperEntries(listIper(ctx), { siteId: site?.id, area: address, task: `${other} ${guide.types.filter((t) => types.includes(t.id)).map((t) => t.label).join(' ')}` }) : [];
    const context = {
      tipos_de_trabajo: guide.types.filter((t) => types.includes(t.id)).map((t) => (t.other ? other || t.label : t.label)),
      condiciones_del_lugar: guide.conditions.filter((c) => conditions.includes(c.id)).map((c) => c.label),
      turno: b.shift === 'noche' ? 'noche' : 'día', clima: list(b.weather ?? [], 'El clima', { max: 5 }).filter((w) => guide.weather.includes(w)),
      observaciones_de_la_cuadrilla: notes, riesgos_ya_marcados: marked,
      catalogo_de_riesgos: guide.risks.map((r) => ({ id: r.id, riesgo: r.label, medidas: r.measures })),
      matriz_iper_de_la_obra: iper.slice(0, 12).map((e) => ({ peligro: e.hazard, riesgo: e.risk, controles: e.controls, nivel: e.level })),
    };
    const run = askClaude(GUIDE_AI(guide), [{ role: 'user', content: `Revisa esta AST antes de iniciar el trabajo:\n${JSON.stringify(context)}` }], 1800).catch(() => null);
    const parsed = parseGuideAi(guide, await Promise.race([run, new Promise((r) => { setTimeout(() => r(null), 25000); })]));
    if (!parsed) return { ...local, alerts: [...local.alerts, 'La IA no respondió a tiempo: se usaron las reglas de la guía.'] };
    return { source: 'ia', risks: [...new Set([...local.risks, ...parsed.risks.filter((id) => !marked.includes(id))])], extra_measures: parsed.extra_measures, steps: parsed.steps.length >= 2 ? parsed.steps : local.steps, alerts: [...new Set([...local.alerts, ...parsed.alerts])].slice(0, 5) };
  });

  router.add('GET', '/api/charlas/:id', { perm: 'charlas.read' }, (ctx) => {
    const charla = loadCharla(ctx, ctx.params.id);
    const attendees = ctx.db
      .prepare(`SELECT a.worker_id, w.full_name, w.rut, a.signature_png, a.signed_at FROM charla_attendees a
                JOIN workers w ON w.id = a.worker_id WHERE a.charla_id = ? ORDER BY w.full_name`)
      .all(charla.id)
      .map((a) => ({ ...a, rut_fmt: formatRut(a.rut), docs_missing: charla.kind === 'ast' ? workerDocs(ctx.db, ctx.user.org_id, a.worker_id, ctx.today).missing : undefined }));
    const ast = charla.kind === 'ast' ? loadAstRecord(ctx.db, charla.id) : null;
    const extra = ast ? {
      ast: { ...ast, status_label: AST_STATUS[ast.status], events: astEvents(ctx.db, charla.id), locations: locationHistory(ctx.db, 'ast', charla.id),
        can_authorize: ast.status === 'pendiente_autorizacion' && canAuthorize(ctx.db, ctx.user, charla),
        can_close: ['vigente', 'autorizada'].includes(ast.status) && (charla.conducted_by === ctx.user.id || can(ctx.user, 'permits.approve') || ctx.user.role === 'supervisor'),
        can_move: ['vigente', 'autorizada', 'pendiente_autorizacion'].includes(ast.status) && can(ctx.user, 'charlas.write') },
      template_extra: astTemplate(ctx.db, ctx.user.org_id).extra,
    } : {};
    return { ...charla, attendees, ...extra, archive: listArchive(ctx.db, ctx.user.org_id, { entityId: charla.id }) };
  });

  router.add('POST', '/api/charlas', { perm: 'charlas.write' }, (ctx) => {
    const b = ctx.body;
    const id = uuid(b.id ?? randomUUID(), 'El identificador');
    if (findExisting(ctx.db, 'charlas', id, ctx.user.org_id)) return { id, duplicate: true };

    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const kind = oneOf(b.kind, KINDS, 'El tipo de registro');
    const topicIn = kind === 'ast' && b.ast?.guide && !b.topic ? 'AST' : b.topic; // en la AST guiada el nombre sale de lo marcado
    let topic = str(topicIn, kind === 'ast' ? 'El nombre del trabajo' : 'El tema', { max: 200 });
    const notes = str(b.notes, 'Las observaciones', { max: 4000, optional: true });
    const program = b.program && PROGRAMS[b.program] ? b.program : null;
    const material = program && typeof b.material === 'string' && /^talk_[a-z0-9_]+$/.test(b.material) ? b.material : null;
    const performedAt = instant(b.performed_at, ctx.now().toISOString(), ctx.now());
    const duration = b.duration_min === undefined || b.duration_min === null || b.duration_min === '' ? null : Number(b.duration_min);
    if (duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 1440)) throw new HttpError(400, 'La duración debe estar entre 1 y 1440 minutos.');
    const relatorSignature = b.relator_signature ? checkSignature(b.relator_signature) : null;
    const gps = readGps(b, ctx.now());
    // AST/ART: obligatoria completa antes de trabajar (descripción, pasos, peligros, riesgos, controles y responsables).
    const template = kind === 'ast' ? astTemplate(ctx.db, ctx.user.org_id) : null;
    // AST guiada: lo marcado se valida contra la guía de la empresa y de ahí sale la AST completa (el estado no lo decide el teléfono).
    const guided = kind === 'ast' && b.ast?.guide && guideOf(template) ? buildGuidedAst(guideOf(template), b.ast.guide, { emitter: ctx.user.full_name }) : null;
    const ast = guided ? guided.ast : kind === 'ast' ? cleanAstBody(b.ast ?? {}, template) : null;
    if (guided) topic = guided.topic;
    const attendees = list(b.attendees, 'Los asistentes', { max: MAX_ATTENDEES });
    if (attendees.length === 0) throw new HttpError(400, kind === 'ast' ? 'Agrega a las personas que harán el trabajo, con su firma.' : 'Agrega al menos un asistente con su firma.');

    const seen = new Set();
    const checked = attendees.map((a) => {
      const workerId = uuid(a?.worker_id, 'El trabajador');
      if (seen.has(workerId)) throw new HttpError(400, 'Hay un trabajador repetido en la lista.');
      seen.add(workerId);
      const worker = ctx.db.prepare('SELECT id FROM workers WHERE id = ? AND org_id = ? AND active = 1').get(workerId, ctx.user.org_id);
      if (!worker) throw new HttpError(400, 'Un asistente no existe o está inactivo.');
      if (!a.signature) throw new HttpError(400, 'Falta la firma de un asistente.');
      return { workerId, signature: checkSignature(a.signature), signedAt: instant(a.signed_at, performedAt, ctx.now()) };
    });
    const status = ast ? (ast.routine && !template.routine_requires_auth ? 'vigente' : 'pendiente_autorizacion') : null;

    tx(ctx.db, () => {
      ctx.db.prepare('INSERT INTO charlas (id, org_id, site_id, kind, topic, notes, performed_at, conducted_by, duration_min, relator_signature, program, material, lat, lon, gps_accuracy, gps_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, ctx.user.org_id, site.id, kind, topic, notes, performedAt, ctx.user.id, duration, relatorSignature, program, material, gps.lat, gps.lon, gps.accuracy, gps.at);
      for (const a of checked) {
        ctx.db.prepare('INSERT INTO charla_attendees (charla_id, worker_id, signature_png, signed_at) VALUES (?,?,?,?)').run(id, a.workerId, a.signature, a.signedAt);
      }
      if (ast) {
        ctx.db.prepare(`INSERT INTO ast_records (charla_id, org_id, site_id, work_date, area, description, routine, activities_json, steps_json, epp_json, extra_json, status, ai_used, guide_json)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ctx.user.org_id, site.id, localDay(performedAt), ast.area, ast.description, ast.routine ? 1 : 0, JSON.stringify(ast.activities),
          JSON.stringify(ast.steps), JSON.stringify(ast.epp), JSON.stringify(ast.extra), status, b.ast?.ai_used === true ? 1 : 0, guided ? JSON.stringify(guided.guide) : null);
        addAstEvent(ctx.db, id, ctx.user.id, null, status, guided?.stopped ? `AST emitida con el trabajo DETENIDO (Política «Detenerse»): ${[...guided.guide.stop.motives, guided.guide.stop.note].filter(Boolean).join(' · ')}`.slice(0, 600)
          : ast.routine ? 'AST emitida (trabajo rutinario)' : 'AST emitida: trabajo no rutinario, enviada a autorización');
      }
    });
    const c = loadCharla(ctx, id);
    let notified = 0;
    if (status === 'pendiente_autorizacion') {
      // Trabajo no rutinario: observación a prevención y a los supervisores de la obra. No se trabaja hasta que uno lo autorice.
      // A ellos les llega solo la campana de la app; el correo de respaldo va únicamente a quien registró la AST.
      notifyAuthor(ctx.db, ctx.user.org_id, ctx.user.id, {
        topic: 'ast_copy', refId: id, link: `#/charlas?c=${id}`,
        title: guided?.stopped ? `Respaldo de tu registro: trabajo DETENIDO · ${topic}` : `Respaldo de tu registro: AST por autorizar · ${topic}`,
        body: `${site.name}${ast.area ? ` · ${ast.area}` : ''} · ${ast.description.slice(0, 300)} Registraste esta AST y quedó enviada a prevención y a la supervisión de la obra. El trabajo no está autorizado hasta que uno de ellos lo autorice.`,
      });
      notified = notifyUsers(ctx.db, ctx.user.org_id, fieldRecipients(ctx.db, ctx.user.org_id, site.id, { exceptId: ctx.user.id }), {
        topic: 'ast_authorization', refId: id, link: `#/charlas?c=${id}`, critical: true, only: 'app',
        title: guided?.stopped ? `Trabajo DETENIDO: ${topic}` : `AST por autorizar: ${topic}`,
        body: guided?.stopped
          ? `${site.name} · ${ast.area} · ${ctx.user.full_name} aplicó la Política «Detenerse». ${guided.failed.length ? `Respondió NO a: ${guided.failed.join(' / ')}. ` : ''}${[...guided.guide.stop.motives, guided.guide.stop.note].filter(Boolean).join(' · ')}. El trabajo no se reanuda hasta que prevención o la supervisión lo autorice.`.slice(0, 900)
          : `${site.name}${ast.area ? ` · ${ast.area}` : ''} · ${ast.routine ? 'Trabajo' : 'Trabajo NO rutinario'} emitido por ${ctx.user.full_name}. ${ast.description.slice(0, 300)} El trabajo no está autorizado hasta que prevención o la supervisión lo autorice.`,
      });
    } else {
      archiveCharla(ctx, c, kind === 'ast' ? 'emitida' : 'registrada');
    }
    const docsWarnings = kind === 'ast' ? checked.map((a) => ({ worker_id: a.workerId, missing: workerDocs(ctx.db, ctx.user.org_id, a.workerId, ctx.today).missing })).filter((x) => x.missing.length) : [];
    return new Reply(201, { id, attendees: checked.length, ...(status ? { status, notified } : {}), ...(docsWarnings.length ? { docs_warnings: docsWarnings } : {}) });
  });

  // ───────────── AST: autorización, cierre y cambio de sector ─────────────
  router.add('POST', '/api/ast/:id/authorize', { perm: 'charlas.read' }, (ctx) => {
    const { c, ast } = loadAst(ctx, ctx.params.id);
    if (ast.status !== 'pendiente_autorizacion') throw new HttpError(409, 'Solo se autoriza una AST pendiente de autorización.');
    if (!canAuthorize(ctx.db, ctx.user, c)) throw new HttpError(403, 'La autoriza prevención o un supervisor de la obra distinto de quien la emitió.');
    const note = str(ctx.body.note, 'La observación', { max: 1000, optional: true });
    const signature = ctx.body.signature ? checkSignature(ctx.body.signature) : null;
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE ast_records SET status = 'autorizada', authorized_by = ?, authorized_at = ?, auth_signature = ?, auth_note = ? WHERE charla_id = ?").run(ctx.user.id, ctx.now().toISOString(), signature, note, c.id);
      addAstEvent(ctx.db, c.id, ctx.user.id, ast.status, 'autorizada', note ?? 'Trabajo autorizado');
    });
    notifyUsers(ctx.db, ctx.user.org_id, ctx.db.prepare('SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users WHERE id = ? AND active = 1').all(c.conducted_by).filter((u) => u.id !== ctx.user.id), {
      topic: 'ast_authorized', refId: c.id, link: `#/charlas?c=${c.id}`, title: `AST autorizada: ${c.topic}`, body: `${ctx.user.full_name} autorizó el trabajo en ${c.site_name}.${note ? ` Observación: ${note}` : ''}`,
    });
    const archived = archiveCharla(ctx, c, 'autorizada');
    return { id: c.id, status: 'autorizada', archived: Boolean(archived) };
  });

  router.add('POST', '/api/ast/:id/reject', { perm: 'charlas.read' }, (ctx) => {
    const { c, ast } = loadAst(ctx, ctx.params.id);
    if (ast.status !== 'pendiente_autorizacion') throw new HttpError(409, 'Solo se rechaza una AST pendiente de autorización.');
    if (!canAuthorize(ctx.db, ctx.user, c)) throw new HttpError(403, 'La rechaza prevención o un supervisor de la obra distinto de quien la emitió.');
    const note = str(ctx.body.note, 'Las observaciones del rechazo', { max: 1000 });
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE ast_records SET status = 'rechazada', authorized_by = ?, authorized_at = ?, auth_note = ? WHERE charla_id = ?").run(ctx.user.id, ctx.now().toISOString(), note, c.id);
      addAstEvent(ctx.db, c.id, ctx.user.id, ast.status, 'rechazada', note);
    });
    notifyUsers(ctx.db, ctx.user.org_id, ctx.db.prepare('SELECT id, email, full_name, role, phone, notify_email, notify_whatsapp FROM users WHERE id = ? AND active = 1').all(c.conducted_by).filter((u) => u.id !== ctx.user.id), {
      topic: 'ast_rejected', refId: c.id, link: `#/charlas?c=${c.id}`, critical: true, title: `AST rechazada: ${c.topic}`, body: `${ctx.user.full_name}: ${note}. Corrige la AST y emite una nueva antes de trabajar.`,
    });
    return { id: c.id, status: 'rechazada' };
  });

  router.add('POST', '/api/ast/:id/close', { perm: 'charlas.write' }, (ctx) => {
    const { c, ast } = loadAst(ctx, ctx.params.id);
    if (!['vigente', 'autorizada'].includes(ast.status)) throw new HttpError(409, 'Solo se cierra una AST vigente o autorizada.');
    if (c.conducted_by !== ctx.user.id && !can(ctx.user, 'permits.approve') && ctx.user.role !== 'supervisor') throw new HttpError(403, 'La cierra quien la emitió, la supervisión o prevención.');
    const note = str(ctx.body.note, 'La observación de cierre', { max: 1000, optional: true });
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE ast_records SET status = 'cerrada', closed_by = ?, closed_at = ? WHERE charla_id = ?").run(ctx.user.id, ctx.now().toISOString(), c.id);
      addAstEvent(ctx.db, c.id, ctx.user.id, ast.status, 'cerrada', note ?? 'Trabajo terminado');
    });
    const archived = archiveCharla(ctx, c, 'cerrada');
    return { id: c.id, status: 'cerrada', archived: Boolean(archived) };
  });

  router.add('POST', '/api/ast/:id/location', { perm: 'charlas.write' }, (ctx) => {
    const { c, ast } = loadAst(ctx, ctx.params.id);
    if (!['vigente', 'autorizada', 'pendiente_autorizacion'].includes(ast.status)) throw new HttpError(409, 'El cambio de sector se informa en una AST activa.');
    const sector = str(ctx.body.sector, 'El nuevo sector', { max: 200 });
    const note = str(ctx.body.note, 'La observación', { max: 500, optional: true });
    const gps = readGps(ctx.body, ctx.now());
    let changeId;
    tx(ctx.db, () => {
      changeId = ctx.db.prepare('INSERT INTO location_changes (org_id, entity, entity_id, sector, note, lat, lon, gps_accuracy, gps_at, by_user) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(ctx.user.org_id, 'ast', c.id, sector, note, gps.lat, gps.lon, gps.accuracy, gps.at, ctx.user.id).lastInsertRowid;
      addAstEvent(ctx.db, c.id, ctx.user.id, ast.status, 'cambio_sector', `Nuevo sector: ${sector}${note ? ` · ${note}` : ''}`);
    });
    // Aviso solo en la campana para prevención y supervisión; el correo de respaldo, únicamente a quien informó el cambio.
    notifyAuthor(ctx.db, ctx.user.org_id, ctx.user.id, {
      topic: 'ast_location_copy', refId: c.id, refKey: String(changeId), link: `#/charlas?c=${c.id}`,
      title: `Respaldo de tu registro: cambio de sector · ${c.topic}`, body: `${c.site_name} · informaste que el equipo se trasladó a: ${sector}.${gps.lat !== null ? ' Con GPS.' : ''}${note ? ` ${note}` : ''}`,
    });
    notifyUsers(ctx.db, ctx.user.org_id, fieldRecipients(ctx.db, ctx.user.org_id, c.site_id, { exceptId: ctx.user.id }), {
      topic: 'ast_location', refId: c.id, refKey: String(changeId), link: `#/charlas?c=${c.id}`, critical: true, only: 'app',
      title: `Cambio de sector: ${c.topic}`, body: `${c.site_name} · el equipo se trasladó a: ${sector}. Informó ${ctx.user.full_name}.${gps.lat !== null ? ' Con GPS.' : ''}${note ? ` ${note}` : ''}`,
    });
    return new Reply(201, { ok: true, locations: locationHistory(ctx.db, 'ast', c.id) });
  });

  // ───────────── Control diario de charlas y AST ─────────────
  router.add('GET', '/api/field-control', { perm: 'charlas.read' }, (ctx) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(ctx.query.date ?? '') ? ctx.query.date : ctx.today;
    const siteIds = ctx.query.site ? [requireSite(ctx, uuid(ctx.query.site, 'La obra')).id] : null;
    return fieldControl(ctx.db, ctx.user.org_id, { dateISO: date, siteIds, now: ctx.now() });
  });

  router.add('GET', '/api/field-control/settings', { perm: 'charlas.read' }, (ctx) => ({
    rules: dailyRules(ctx.db, ctx.user.org_id),
    sites: ctx.db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND active = 1 ORDER BY name').all(ctx.user.org_id),
    can_edit: can(ctx.user, 'config.write'),
  }));

  router.add('PUT', '/api/field-control/settings', { perm: 'config.write' }, (ctx) => {
    const data = cleanDailyRules(ctx.db, ctx.user.org_id, ctx.body);
    saveDailyRules(ctx.db, ctx.user.org_id, data, ctx.user.id, ctx.now().toISOString());
    return { ok: true, rules: dailyRules(ctx.db, ctx.user.org_id) };
  });

  // ───────────── Repositorio de documentos terminados ─────────────
  const allowedEntities = (ctx) => [
    ...(can(ctx.user, 'charlas.read') ? ['ast', 'charla'] : []),
    ...(can(ctx.user, 'permits.read') && hasModule({ modules: ctx.user.org_modules }, 'permisos') ? ['permit'] : []),
  ];
  const mandanteSites = (ctx) => (ctx.user.role === 'mandante' ? new Set(ctx.db.prepare('SELECT site_id FROM site_access WHERE user_id = ?').all(ctx.user.id).map((r) => r.site_id)) : null);

  router.add('GET', '/api/doc-archive', {}, (ctx) => {
    const allowed = allowedEntities(ctx);
    if (!allowed.length) throw new HttpError(403, 'No tienes permiso para esto.');
    const entities = ctx.query.entity ? ctx.query.entity.split(',').filter((e) => allowed.includes(e)) : allowed;
    if (!entities.length) return { items: [] };
    const month = /^\d{4}-\d{2}$/.test(ctx.query.month ?? '') ? ctx.query.month : null;
    const own = mandanteSites(ctx);
    const items = listArchive(ctx.db, ctx.user.org_id, { entities, siteId: ctx.query.site || null, month }).filter((r) => !own || own.has(r.site_id));
    return { items };
  });

  router.add('GET', '/api/doc-archive/:id/file', {}, async (ctx) => {
    const d = ctx.db.prepare('SELECT d.*, f.id AS fid, f.org_id AS forg, f.ext, f.mime, f.remote_at, f.remote_sha, f.filename FROM doc_archive d JOIN files f ON f.id = d.file_id WHERE d.id = ? AND d.org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!d || !allowedEntities(ctx).includes(d.entity)) throw new HttpError(404, 'El documento no existe.');
    const own = mandanteSites(ctx);
    if (own && !own.has(d.site_id)) throw new HttpError(404, 'El documento no existe.');
    let body;
    try { body = await loadStored(ctx.dataDir, { id: d.fid, org_id: d.forg, ext: d.ext, remote_at: d.remote_at, remote_sha: d.remote_sha }, ctx.db); } catch { throw new HttpError(404, 'El archivo no está disponible.'); }
    const inline = ctx.query.inline === '1';
    return new Reply(200, body, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(d.filename)}"; filename*=UTF-8''${encodeURIComponent(d.filename)}`,
      'Cache-Control': 'private, no-store',
      'X-Content-SHA256': d.sha256,
      // Copia de archivo: sin scripts de terceros; solo las imágenes incrustadas y el botón de imprimir.
      'Content-Security-Policy': "default-src 'none'; img-src data: 'self'; style-src 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
    });
  });
}
