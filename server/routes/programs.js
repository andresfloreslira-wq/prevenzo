// Ley Karin y protocolos MINSAL: encuesta de aplicabilidad, avance, documentos, charlas y organismo administrador.
import { HttpError, Reply } from '../lib/http.js';
import { reportPage, esc } from '../lib/report-html.js';
import { tx } from '../db.js';
import { can, addDaysISO } from '../lib/rules.js';
import { hasModule } from '../lib/modules.js';
import { str } from '../lib/validate.js';
import { MUTUALES, PROGRAMS, PROGRAM_KEYS } from '../lib/programs.js';
import { REGISTERS, cleanData, decorate, publicDefinitions, NORMS, CHAPTERS } from '../lib/sgi-registers.js';
import { DOC_KINDS, TEMPLATES } from '../lib/sgi-templates.js';
import { availablePrograms, getSetting, programStatus, programsSummary } from '../lib/program-status.js';
import { createFromTemplate, insertRecord } from './sgi.js';
import { registerCustoms } from '../lib/form-custom.js';

const MODS = { module: ['karin', 'minsal', 'ds44'] };

function requireProgram(ctx) {
  const key = ctx.params.key;
  if (!PROGRAMS[key]) throw new HttpError(404, 'El programa no existe.');
  if (!hasModule({ modules: ctx.user.org_modules }, PROGRAMS[key].module)) throw new HttpError(403, 'Tu empresa no tiene este módulo habilitado.');
  return key;
}

const canEdit = (ctx) => can(ctx.user, 'sgi.write');
const readPerm = (ctx) => {
  if (!['programs.read', 'sgi.read'].some((p) => can(ctx.user, p))) throw new HttpError(403, 'No tienes permiso para ver esto.');
};

export default function register(router) {
  router.add('GET', '/api/programs', MODS, (ctx) => {
    readPerm(ctx);
    const programs = programsSummary(ctx.db, ctx.user.org_id, ctx.user.org_modules, ctx.today);
    const general = getSetting(ctx.db, ctx.user.org_id, '_general').answers;
    const visits = ctx.db.prepare("SELECT data_json FROM sgi_records WHERE org_id = ? AND register = 'oa_visitas'").all(ctx.user.org_id).map((r) => JSON.parse(r.data_json));
    const reports = ctx.db.prepare("SELECT COUNT(*) AS n FROM sgi_records WHERE org_id = ? AND register = 'oa_informes'").get(ctx.user.org_id).n;
    const pending = visits.filter((v) => v.estado !== 'Cumplido' && v.compromisos).length;
    return {
      programs, general, mutuales: MUTUALES, can_edit: canEdit(ctx), karin_cases: can(ctx.user, 'karin.cases'),
      organismo: { visits: visits.length, last_visit: visits.map((v) => v.fecha).filter(Boolean).sort().at(-1) ?? null, pending, reports },
      // Lo que necesitan las pantallas de registros y documentos.
      definitions: publicDefinitions(registerCustoms(ctx.db, ctx.user.org_id)), norms: NORMS, chapters: CHAPTERS, doc_kinds: DOC_KINDS,
      templates: TEMPLATES.filter((t) => t.program).map((t) => ({ key: t.key, code: t.code, title: t.title, kind: t.kind, clauses: t.clauses, norms: t.norms, why: t.why, program: t.program, talk: Boolean(t.talk) })),
    };
  });

  router.add('PUT', '/api/programs/general', MODS, (ctx) => {
    if (!canEdit(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
    const b = ctx.body;
    const answers = {
      mutual: b.mutual ? (MUTUALES.includes(b.mutual) ? b.mutual : str(b.mutual, 'El organismo administrador', { max: 120 })) : '',
      experto: str(b.experto, 'El experto', { max: 120, optional: true }) ?? '',
      contacto: str(b.contacto, 'El contacto', { max: 200, optional: true }) ?? '',
      adherente: str(b.adherente, 'El número de adherente', { max: 60, optional: true }) ?? '',
    };
    ctx.db.prepare(`INSERT INTO program_settings (org_id, program, applies, answers_json, updated_by, updated_at) VALUES (?, '_general', NULL, ?, ?, ?)
      ON CONFLICT (org_id, program) DO UPDATE SET answers_json = excluded.answers_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, JSON.stringify(answers), ctx.user.id, ctx.now().toISOString());
    return { ok: true };
  });

  // Informe de avance por programa para gerencia, mandante o fiscalización.
  router.add('GET', '/api/programs/report', MODS, (ctx) => {
    readPerm(ctx);
    const list = programsSummary(ctx.db, ctx.user.org_id, ctx.user.org_modules, ctx.today);
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const general = getSetting(ctx.db, ctx.user.org_id, '_general').answers;
    const applicable = list.filter((p) => p.applies !== false);
    const avg = applicable.length ? Math.round(applicable.reduce((s, p) => s + p.pct, 0) / applicable.length) : 0;
    const label = (p) => (p.always ? 'Obligatorio' : p.applies === true ? 'Aplica' : p.applies === false ? 'No aplica' : p.surveyed ? 'Por confirmar' : 'Sin encuesta');
    const bar = (pct, color) => `<div style="background:#e9edeb;height:8px;border-radius:4px;overflow:hidden;width:140px"><i style="display:block;height:100%;width:${pct}%;background:${color}"></i></div>`;
    const body = `<div class="meta"><div><b>Avance promedio</b>${avg}%</div><div><b>Programas que aplican</b>${applicable.length} de ${list.length}</div><div><b>Organismo administrador</b>${esc(general.mutual || '—')}</div></div>
<table><thead><tr><th>Programa</th><th>Aplicabilidad</th><th>Avance</th><th></th><th>Pendiente</th></tr></thead><tbody>${list.map((p) => `<tr><td><b>${esc(p.label)}</b><br><span style="color:#5b6b66">${esc(p.short)}</span></td><td>${label(p)}</td><td>${p.applies === false ? '—' : `${p.pct}%`}</td><td>${p.applies === false ? '' : bar(p.pct, p.color)}</td><td>${p.applies === false ? '' : esc(p.steps.filter((s) => !s.done).map((s) => s.text).join(' · ') || 'Todo al día')}</td></tr>`).join('')}</tbody></table>`;
    return new Reply(200, reportPage({ org, title: 'Avance de programas de cumplimiento', subtitle: `al ${ctx.today.split('-').reverse().join('-')}`, body }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/programs/:key', MODS, (ctx) => {
    readPerm(ctx);
    const key = requireProgram(ctx);
    const p = PROGRAMS[key];
    const status = programStatus(ctx.db, ctx.user.org_id, key, ctx.today);
    const setting = getSetting(ctx.db, ctx.user.org_id, key);
    const tpls = TEMPLATES.filter((t) => t.program === key);
    const docs = ctx.db.prepare(`SELECT id, code, title, kind, status, version, template FROM sgi_documents WHERE org_id = ? AND template IN (${tpls.map(() => '?').join(',')})`).all(ctx.user.org_id, ...tpls.map((t) => t.key));
    const docOf = (k) => docs.find((d) => d.template === k) ?? null;
    const charlas = ctx.db.prepare(`SELECT c.material, COUNT(*) AS n, MAX(c.performed_at) AS last, SUM((SELECT COUNT(*) FROM charla_attendees a WHERE a.charla_id = c.id)) AS people
      FROM charlas c WHERE c.org_id = ? AND c.program = ? GROUP BY c.material`).all(ctx.user.org_id, key);
    const talkStats = (k) => charlas.find((c) => c.material === k) ?? { n: 0, last: null, people: 0 };
    const regCounts = Object.fromEntries([...p.registers, 'oa_informes', 'oa_visitas'].map((r) => [r, ctx.db.prepare('SELECT COUNT(*) AS n FROM sgi_records WHERE org_id = ? AND register = ?').get(ctx.user.org_id, r).n]));
    const legalDone = p.legal.every((l) => ctx.db.prepare("SELECT 1 FROM sgi_records WHERE org_id = ? AND register = 'legal' AND json_extract(data_json, '$.norma') = ?").get(ctx.user.org_id, l.norma));
    return {
      ...status, norma: p.norma, que: p.que, obligaciones: p.obligaciones, iso: p.iso, questions: p.questions, answers: setting.answers, survey_at: setting.updated_at,
      registers: p.registers.filter((r) => can(ctx.user, REGISTERS[r].perm ?? 'programs.read') || can(ctx.user, 'sgi.read')),
      register_counts: regCounts, legal_loaded: legalDone, can_edit: canEdit(ctx),
      documents: tpls.filter((t) => !t.talk).map((t) => ({ template: t.key, code: t.code, title: t.title, why: t.why, doc: docOf(t.key) })),
      talks: tpls.filter((t) => t.talk).map((t) => ({ template: t.key, code: t.code, title: t.title, doc: docOf(t.key), ...talkStats(t.key) })),
      charlas_total: charlas.reduce((s, c) => s + c.n, 0),
    };
  });

  // Encuesta de aplicabilidad: sí en cualquier pregunta = aplica; "no sé" sin ningún sí = por confirmar con el organismo administrador.
  router.add('PUT', '/api/programs/:key/survey', MODS, (ctx) => {
    if (!canEdit(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
    const key = requireProgram(ctx);
    const p = PROGRAMS[key];
    const answers = {};
    for (const q of p.questions) {
      const v = ctx.body.answers?.[q.id];
      if (!['si', 'no', 'nose'].includes(v)) throw new HttpError(400, 'Responde todas las preguntas.');
      answers[q.id] = v;
    }
    answers._nota = str(ctx.body.nota, 'La nota', { max: 1000, optional: true }) ?? '';
    const vals = p.questions.map((q) => answers[q.id]);
    const applies = p.always || vals.includes('si') ? 1 : vals.includes('nose') ? null : 0;
    ctx.db.prepare(`INSERT INTO program_settings (org_id, program, applies, answers_json, updated_by, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT (org_id, program) DO UPDATE SET applies = excluded.applies, answers_json = excluded.answers_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, key, applies, JSON.stringify(answers), ctx.user.id, ctx.now().toISOString());
    return { applies: applies === null ? null : Boolean(applies) };
  });

  router.add('PUT', '/api/programs/:key/tasks/:id', MODS, (ctx) => {
    if (!canEdit(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
    const key = requireProgram(ctx);
    const step = PROGRAMS[key].steps.find((s) => s.id === ctx.params.id);
    if (!step || step.auto) throw new HttpError(400, 'Esa tarea se calcula sola.');
    ctx.db.prepare(`INSERT INTO sgi_tasks (org_id, task, done, updated_by, updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT (org_id, task) DO UPDATE SET done = excluded.done, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, `${key}:${step.id}`, ctx.body.done === true ? 1 : 0, ctx.user.id, ctx.now().toISOString());
    return { ok: true };
  });

  // Activa el programa: crea sus documentos y charlas editables y carga sus requisitos legales.
  router.add('POST', '/api/programs/:key/activate', MODS, (ctx) => {
    if (!canEdit(ctx)) throw new HttpError(403, 'No tienes permiso para esto.');
    const key = requireProgram(ctx);
    const p = PROGRAMS[key];
    return tx(ctx.db, () => {
      let docs = 0;
      for (const t of TEMPLATES.filter((x) => x.program === key)) if (!createFromTemplate(ctx, t.key).existing) docs++;
      let legal = 0;
      for (const l of p.legal) {
        if (ctx.db.prepare("SELECT 1 FROM sgi_records WHERE org_id = ? AND register = 'legal' AND json_extract(data_json, '$.norma') = ?").get(ctx.user.org_id, l.norma)) continue;
        insertRecord(ctx.db, { orgId: ctx.user.org_id, register: 'legal', data: cleanData('legal', { ...l, cumplimiento: 'No evaluado' }), source: 'programa', userId: ctx.user.id });
        legal++;
      }
      return { docs, legal };
    });
  });
}
