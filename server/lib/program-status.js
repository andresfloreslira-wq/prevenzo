// Avance de los programas (Ley Karin y protocolos MINSAL), calculado con los datos de la empresa.
import { addDaysISO } from './rules.js';
import { hasModule } from './modules.js';
import { PROGRAMS, PROGRAM_KEYS } from './programs.js';
import { decorate } from './sgi-registers.js';
import { ds44Facts, evaluateDs44 } from './ds44.js';

const parseRecord = (r) => ({ id: r.id, register: r.register, number: r.number, data: JSON.parse(r.data_json || '{}'), source: r.source, created_at: r.created_at, updated_at: r.updated_at });

export const availablePrograms = (orgModules) => PROGRAM_KEYS.filter((k) => hasModule({ modules: orgModules }, PROGRAMS[k].module));

export function getSetting(db, orgId, program) {
  const row = db.prepare('SELECT * FROM program_settings WHERE org_id = ? AND program = ?').get(orgId, program);
  let answers = {};
  try { answers = JSON.parse(row?.answers_json || '{}'); } catch { answers = {}; }
  return { applies: row ? (row.applies === null ? null : Boolean(row.applies)) : null, answers, updated_at: row?.updated_at ?? null, surveyed: Boolean(row) };
}

// Hechos de un programa para calcular sus pasos automáticos.
function programFacts(db, orgId, key, today) {
  const p = PROGRAMS[key];
  const recs = {};
  const recsOf = (reg) => {
    if (!recs[reg]) recs[reg] = db.prepare('SELECT * FROM sgi_records WHERE org_id = ? AND register = ?').all(orgId, reg).map((r) => decorate(reg, parseRecord(r), today));
    return recs[reg];
  };
  const docs = db.prepare('SELECT template, status, version FROM sgi_documents WHERE org_id = ? AND template IS NOT NULL').all(orgId);
  const done = (ok, evidence) => ({ done: Boolean(ok), evidence });
  return {
    doc: (tpl) => {
      const d = docs.find((x) => x.template === tpl);
      return done(d && d.version > 0 && d.status !== 'obsoleto', !d ? 'Sin crear' : d.version > 0 ? `Versión ${d.version} aprobada` : `En ${d.status.replace('_', ' ')}`);
    },
    records: (reg, min, filter = () => true) => {
      const n = recsOf(reg).filter(filter).length;
      return done(n >= min, `${n} registro(s)`);
    },
    recentRecord: (reg, field, days) => {
      const since = addDaysISO(today, -days);
      const last = recsOf(reg).map((r) => r.data[field]).filter(Boolean).sort().at(-1);
      return done(last && last >= since, last ? `Última: ${last}` : 'Sin registros');
    },
    noWarnings: (reg, allowEmpty = false) => {
      const list = recsOf(reg);
      const bad = list.filter((r) => r.warnings.length).length;
      if (!list.length) return done(allowEmpty, allowEmpty ? 'Sin casos' : 'Sin registros');
      return done(bad === 0, bad ? `${bad} con observaciones` : 'Sin observaciones');
    },
    talksDone: (days) => {
      const n = db.prepare('SELECT COUNT(*) AS n FROM charlas WHERE org_id = ? AND program = ? AND performed_at >= ?').get(orgId, key, addDaysISO(today, -days)).n;
      return done(n > 0, `${n} charla(s)`);
    },
    ds44: (name) => ds44Facts(db, orgId, today)[name](),
    ds44Profile: () => {
      const s = getSetting(db, orgId, 'ds44_profile');
      return done(s.surveyed, s.surveyed ? `Respondido el ${s.updated_at.slice(0, 10)}` : 'Pendiente');
    },
    ds44Participation: () => {
      const s = getSetting(db, orgId, 'ds44_profile');
      const ev = evaluateDs44(db, orgId, s.answers.profile ?? {}, s.answers.sites ?? {}, {}, today);
      const parts = ev.items.filter((i) => ['cphs_constituir', 'delegado'].includes(i.id) && i.applies);
      if (!parts.length) return done(true, 'Ninguna obra lo exige por dotación');
      return done(parts.every((i) => i.auto?.done), parts.map((i) => i.auto?.evidence).join(' · '));
    },
    reports: () => {
      const n = recsOf('oa_informes').filter((r) => r.data.programa === p.label).length;
      return done(n > 0, `${n} informe(s)`);
    },
  };
}

export function programStatus(db, orgId, key, today) {
  const p = PROGRAMS[key];
  const facts = programFacts(db, orgId, key, today);
  const manual = Object.fromEntries(db.prepare("SELECT task, done FROM sgi_tasks WHERE org_id = ? AND task LIKE ?").all(orgId, `${key}:%`).map((r) => [r.task.split(':')[1], Boolean(r.done)]));
  const steps = p.steps.map((st) => (st.auto ? { id: st.id, text: st.text, auto: true, ...st.auto(facts) } : { id: st.id, text: st.text, auto: false, done: Boolean(manual[st.id]), evidence: manual[st.id] ? 'Marcado como hecho' : '' }));
  const setting = getSetting(db, orgId, key);
  const applies = p.always ? true : setting.applies;
  const doneN = steps.filter((x) => x.done).length;
  return { key, label: p.label, short: p.short, icon: p.icon, color: p.color, module: p.module, always: Boolean(p.always), applies, surveyed: setting.surveyed || Boolean(p.always), steps, done: doneN, total: steps.length, pct: Math.round((100 * doneN) / steps.length) };
}

export function programsSummary(db, orgId, orgModules, today) {
  return availablePrograms(orgModules).map((k) => programStatus(db, orgId, k, today));
}

