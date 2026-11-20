// DS 44: filtro de obligaciones, Comités Paritarios, Delegados de SST, sesiones y elecciones con votación online.
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { can, addDaysISO } from '../lib/rules.js';
import { int, isoDate, oneOf, str, uuid } from '../lib/validate.js';
import { createRateLimiter, sha256 } from '../lib/security.js';
import { formatRut, isValidRut, normalizeRut } from '../lib/rut.js';
import { reportPage, esc, fmtDate, fmtDateTime } from '../lib/report-html.js';
import { OBLIGATIONS, OBLIGATION_IDS, PROFILE, STATUS_LABELS, committeeMilestones, evaluateDs44 } from '../lib/ds44.js';
import { getSetting } from '../lib/program-status.js';
import { notifyRoles } from '../lib/notify.js';
import { appUrl } from '../lib/accounts.js';

const M = { module: 'ds44' };
const KINDS = { cphs: 'Comité Paritario de Higiene y Seguridad', faena: 'Comité Paritario de Faena', delegado: 'Delegado de Seguridad y Salud en el Trabajo' };
const SIDES = ['empresa', 'trabajadores'];
const ROLES = ['titular', 'suplente'];
const GENDERS = ['F', 'M', 'X'];
const AGREEMENT_STATES = ['Pendiente', 'En curso', 'Cumplido'];
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const readable = (ctx) => { if (!['committee.manage', 'programs.read', 'sgi.read'].some((p) => can(ctx.user, p))) throw new HttpError(403, 'No tienes permiso para ver esto.'); };
const manage = (ctx) => { if (!can(ctx.user, 'committee.manage')) throw new HttpError(403, 'Solo prevención o la administración gestionan el comité y las elecciones.'); };
const nowIso = (ctx) => ctx.now().toISOString();
const code = (len = 8) => Array.from({ length: len }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
const hashOf = (electionId, secret) => sha256(`${electionId}:${String(secret).toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
const orgOf = (ctx) => ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
const htmlReply = (s) => new Reply(200, s, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
const rutField = (v, field = 'El RUT') => {
  const r = normalizeRut(v);
  if (!r || !isValidRut(r)) throw new HttpError(400, `${field} no es válido.`);
  return r;
};

function siteName(db, id) { return id ? db.prepare('SELECT name FROM sites WHERE id = ?').get(id)?.name ?? '' : 'Toda la empresa'; }

function loadCommittee(ctx, id) {
  const c = ctx.db.prepare('SELECT * FROM committees WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!c) throw new HttpError(404, 'El comité no existe.');
  return c;
}
function loadElection(ctx, id) {
  const e = ctx.db.prepare('SELECT * FROM elections WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!e) throw new HttpError(404, 'La elección no existe.');
  return e;
}
const log = (db, electionId, userId, event, at) => db.prepare('INSERT INTO election_log (election_id, at, user_id, event) VALUES (?,?,?,?)').run(electionId, at, userId, event);

function committeeView(db, c, today) {
  const members = db.prepare('SELECT * FROM committee_members WHERE committee_id = ? ORDER BY active DESC, side, role, full_name').all(c.id).map((m) => ({ ...m, rut_fmt: m.rut ? formatRut(m.rut) : '' }));
  const sessions = db.prepare('SELECT * FROM committee_sessions WHERE committee_id = ? ORDER BY held_on DESC').all(c.id).map((s) => ({ ...s, attendees: JSON.parse(s.attendees_json), agreements: JSON.parse(s.agreements_json) }));
  const lastElection = db.prepare("SELECT * FROM elections WHERE committee_id = ? AND status = 'cerrada' ORDER BY closed_at DESC LIMIT 1").get(c.id) ?? null;
  const agreements = sessions.flatMap((s) => s.agreements.map((a, i) => ({ ...a, session_id: s.id, session_number: s.number, index: i, late: a.estado !== 'Cumplido' && a.plazo && a.plazo < today })));
  const active = members.filter((m) => m.active);
  const warnings = [];
  if (c.kind !== 'delegado') {
    for (const side of SIDES) {
      const t = active.filter((m) => m.side === side && m.role === 'titular').length;
      if (t < 3) warnings.push(`Faltan ${3 - t} titular(es) de ${side === 'empresa' ? 'la empresa' : 'los trabajadores'}.`);
    }
    if (!c.president_id || !c.secretary_id) warnings.push('Elige presidente y secretario en la primera sesión (art. 41).');
    if (!c.aforado_id) warnings.push('Los titulares de los trabajadores deben designar al aforado (art. 33).');
    if (!c.dt_registered_at) warnings.push('Registra el acta de constitución en el sitio de la Dirección del Trabajo (art. 36).');
    const lastSession = sessions[0]?.held_on;
    if ((!c.start_date || c.start_date < addDaysISO(today, -35)) && (!lastSession || lastSession < addDaysISO(today, -35))) warnings.push('No hay sesión en el último mes: la sesión ordinaria es mensual (art. 39).');
    if (active.some((m) => !m.course_orientation)) warnings.push('Hay miembros sin curso de orientación: deben hacerlo en el primer semestre (art. 32).');
    for (const side of SIDES) if (!active.some((m) => m.side === side && m.course_20h)) warnings.push(`Ningún representante de ${side === 'empresa' ? 'la empresa' : 'los trabajadores'} tiene el curso de 20 horas.`);
    const titulares = active.filter((m) => m.role === 'titular' && m.side === 'trabajadores');
    if (titulares.length >= 2 && new Set(titulares.map((m) => m.gender).filter((g) => g === 'F' || g === 'M')).size === 1) warnings.push('Revisa la equidad de género entre los titulares (art. 29).');
    // Falta a 2 sesiones consecutivas sin causa: cesa en el cargo (art. 44).
    const last2 = sessions.slice(0, 2);
    if (last2.length === 2) for (const m of active.filter((x) => x.role === 'titular')) if (last2.every((s) => !s.attendees.includes(m.id))) warnings.push(`${m.full_name} faltó a las 2 últimas sesiones: si fue sin causa justificada, cesa y asume su suplente (art. 44).`);
  } else if (!active.some((m) => m.role === 'titular')) warnings.push('Registra al delegado elegido.');
  if (c.end_date && c.end_date < today) warnings.push('El periodo terminó: el comité debe renovarse.');
  else if (c.end_date && c.end_date <= addDaysISO(today, 60)) warnings.push(`El periodo termina el ${fmtDate(c.end_date)}: convoca la elección con al menos 15 días de anticipación.`);
  if (agreements.some((a) => a.late)) warnings.push(`${agreements.filter((a) => a.late).length} acuerdo(s) vencido(s).`);
  return {
    ...c, kind_label: KINDS[c.kind], site_name: siteName(db, c.site_id), members, sessions: sessions.map(({ attendees_json, agreements_json, ...s }) => s),
    agreements, warnings, vigente: !c.end_date || c.end_date >= today, milestones: committeeMilestones(c, today, lastElection), last_election: lastElection ? { id: lastElection.id, closed_at: lastElection.closed_at } : null,
  };
}

// ───────────── Escrutinio (art. 29): 3 más altas mayorías titulares, 3 siguientes suplentes, equidad de género y sorteo ─────────────
export function computeResults(election, candidates, ballots) {
  const votes = Object.fromEntries(candidates.map((c) => [c.id, c.paper_votes || 0]));
  let blank = election.paper_blank || 0;
  for (const b of ballots) {
    const list = JSON.parse(b.choices_json);
    if (!list.length) blank++;
    for (const id of list) if (votes[id] !== undefined) votes[id]++;
  }
  const order = election.tie_break_json ? JSON.parse(election.tie_break_json).order : [];
  const rank = (id) => { const i = order.indexOf(id); return i < 0 ? 999 : i; };
  const sorted = [...candidates].sort((a, b) => votes[b.id] - votes[a.id] || rank(a.id) - rank(b.id));
  const T = election.seats_titular;
  const S = election.seats_suplente;
  // Empates en los cortes (titular/suplente/fuera) sin sorteo registrado.
  const ties = [];
  for (const cut of [T, T + S]) {
    if (cut <= 0 || cut >= sorted.length) continue;
    const a = sorted[cut - 1]; const b = sorted[cut];
    if (votes[a.id] === votes[b.id] && votes[a.id] > 0 && !order.length) ties.push({ cut, votes: votes[a.id], names: sorted.filter((c) => votes[c.id] === votes[a.id]).map((c) => c.full_name) });
  }
  const eligible = sorted.filter((c) => votes[c.id] > 0);
  let titulares = eligible.slice(0, T);
  let gender_note = null;
  if (T > 1 && titulares.length === T) {
    const gs = new Set(titulares.map((c) => c.gender));
    if (gs.size === 1 && ['F', 'M'].includes([...gs][0])) {
      const missing = [...gs][0] === 'F' ? 'M' : 'F';
      const pick = eligible.slice(T).find((c) => c.gender === missing);
      if (pick) {
        const out = titulares[T - 1];
        titulares = [...titulares.slice(0, T - 1), pick];
        gender_note = `Equidad de género (art. 29): ${pick.full_name} asume como titular en lugar de ${out.full_name}, que pasa a suplente.`;
      }
    }
  }
  const rest = eligible.filter((c) => !titulares.includes(c));
  const suplentes = rest.slice(0, S);
  const total = ballots.length + (election.paper_voters || 0);
  return {
    total_votes: total, online: ballots.length, paper: election.paper_voters || 0, blank,
    table: sorted.map((c, i) => ({ id: c.id, full_name: c.full_name, gender: c.gender, job_title: c.job_title, votes: votes[c.id], position: i + 1, result: titulares.includes(c) ? 'Titular' : suplentes.includes(c) ? 'Suplente' : votes[c.id] > 0 ? 'No electo' : 'Sin votos' })),
    titulares: titulares.map((c) => c.id), suplentes: suplentes.map((c) => c.id), ties, gender_note, tie_break: order.length ? JSON.parse(election.tie_break_json) : null,
  };
}

function electionView(ctx, e, { full = true } = {}) {
  const db = ctx.db;
  const candidates = db.prepare('SELECT * FROM election_candidates WHERE election_id = ? ORDER BY full_name').all(e.id).map((c) => ({ ...c, checks: JSON.parse(c.checks_json), rut_fmt: c.rut ? formatRut(c.rut) : '' }));
  const voters = db.prepare('SELECT rut, full_name, worker_id, voted_at, channel, code_hash IS NOT NULL AS has_code FROM election_voters WHERE election_id = ? ORDER BY full_name').all(e.id)
    .map((v) => ({ ...v, has_code: Boolean(v.has_code), rut_fmt: formatRut(v.rut) }));
  const voted = voters.filter((v) => v.voted_at).length;
  const warnings = [];
  if (e.kind !== 'delegado' && e.convened_on && e.opens_at) {
    const days = Math.round((Date.parse(e.opens_at.slice(0, 10)) - Date.parse(e.convened_on)) / 86400000);
    if (days < 15) warnings.push(`La votación es ${days} día(s) después de la convocatoria: el DS 44 exige al menos 15 días (art. 27).`);
    if (!e.committee_id && days > 20) warnings.push('En una primera elección la votación no puede ser después de 20 días desde la convocatoria (art. 28).');
  }
  const committee = e.committee_id ? db.prepare('SELECT end_date FROM committees WHERE id = ?').get(e.committee_id) : null;
  if (committee?.end_date && e.opens_at && e.opens_at.slice(0, 10) > addDaysISO(committee.end_date, -5)) warnings.push('La elección debe hacerse al menos 5 días antes de que termine el comité vigente (art. 28).');
  if (candidates.length < e.seats_titular + e.seats_suplente) warnings.push(`Hay ${candidates.length} candidato(s) para ${e.seats_titular + e.seats_suplente} cargos.`);
  for (const c of candidates.filter((x) => Object.values(x.checks).some((v) => v === false))) warnings.push(`${c.full_name}: revisa los requisitos de candidatura (art. 32).`);
  let results = null;
  if (e.status === 'cerrada' || (full && ctx.query?.preview === '1' && e.status === 'cerrada')) {
    results = computeResults(e, candidates, db.prepare('SELECT choices_json FROM election_ballots WHERE election_id = ?').all(e.id));
  }
  const logRows = full ? db.prepare('SELECT l.at, l.event, u.full_name FROM election_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.election_id = ? ORDER BY l.id DESC LIMIT 60').all(e.id) : [];
  return {
    ...e, kind_label: KINDS[e.kind], site_name: siteName(db, e.site_id), candidates, voters, voters_total: voters.length, voted,
    participation: voters.length ? Math.round((100 * voted) / voters.length) : 0, warnings, results, log: logRows,
    public_url: `/votar.html#${e.token}`,
  };
}

export default function register(router) {
  const voteLimiter = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000 });

  // ───────────── Filtro de obligaciones del DS 44 ─────────────
  router.add('GET', '/api/ds44', M, (ctx) => {
    readable(ctx);
    const setting = getSetting(ctx.db, ctx.user.org_id, 'ds44_profile');
    const profile = setting.answers.profile ?? {};
    const overrides = setting.answers.sites ?? {};
    const manual = Object.fromEntries(ctx.db.prepare('SELECT * FROM ds44_status WHERE org_id = ?').all(ctx.user.org_id).map((r) => [r.item, r]));
    const ev = evaluateDs44(ctx.db, ctx.user.org_id, profile, overrides, manual, ctx.today);
    const committees = ctx.db.prepare('SELECT * FROM committees WHERE org_id = ? AND active = 1 ORDER BY kind, name').all(ctx.user.org_id).map((c) => committeeView(ctx.db, c, ctx.today));
    const elections = ctx.db.prepare('SELECT id, title, kind, status, opens_at, closes_at, site_id, committee_id FROM elections WHERE org_id = ? ORDER BY created_at DESC').all(ctx.user.org_id)
      .map((e) => ({ ...e, kind_label: KINDS[e.kind], site_name: siteName(ctx.db, e.site_id), voters: ctx.db.prepare('SELECT COUNT(*) AS n, SUM(voted_at IS NOT NULL) AS v FROM election_voters WHERE election_id = ?').get(e.id) }));
    return {
      profile_questions: PROFILE.map(({ when, ...q }) => ({ ...q, depends: when ? 'mandante' : null })), profile, surveyed: setting.surveyed, surveyed_at: setting.updated_at,
      ...ev, status_labels: STATUS_LABELS, committees, elections, kinds: KINDS, can_manage: can(ctx.user, 'committee.manage'),
    };
  });

  router.add('PUT', '/api/ds44/profile', M, (ctx) => {
    manage(ctx);
    const b = ctx.body.profile ?? {};
    const profile = {};
    for (const q of PROFILE) {
      const v = b[q.id];
      if (v === undefined || v === null || v === '') continue;
      if (q.type === 'number') profile[q.id] = int(v, q.text.slice(0, 40), { min: 0, max: 1_000_000 });
      else profile[q.id] = oneOf(v, ['si', 'no'], 'La respuesta');
    }
    const sites = {};
    for (const [id, v] of Object.entries(ctx.body.sites ?? {})) {
      if (!ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id)) continue;
      if (v !== '' && v !== null && v !== undefined) sites[id] = int(v, 'La dotación de la obra', { min: 0, max: 100000 });
    }
    ctx.db.prepare(`INSERT INTO program_settings (org_id, program, applies, answers_json, updated_by, updated_at) VALUES (?, 'ds44_profile', 1, ?, ?, ?)
      ON CONFLICT (org_id, program) DO UPDATE SET answers_json = excluded.answers_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, JSON.stringify({ profile, sites }), ctx.user.id, nowIso(ctx));
    return { ok: true };
  });

  router.add('PUT', '/api/ds44/items/:id', M, (ctx) => {
    manage(ctx);
    const item = oneOf(ctx.params.id, OBLIGATION_IDS, 'La obligación');
    if (ctx.body.status === null || ctx.body.status === 'auto') {
      ctx.db.prepare('DELETE FROM ds44_status WHERE org_id = ? AND item = ?').run(ctx.user.org_id, item);
      return { ok: true };
    }
    const status = oneOf(ctx.body.status, Object.keys(STATUS_LABELS), 'El estado');
    const note = str(ctx.body.note, 'La nota', { max: 1000, optional: true }) ?? '';
    ctx.db.prepare(`INSERT INTO ds44_status (org_id, item, status, note, updated_by, updated_at) VALUES (?,?,?,?,?,?)
      ON CONFLICT (org_id, item) DO UPDATE SET status = excluded.status, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, item, status, note, ctx.user.id, nowIso(ctx));
    return { ok: true };
  });

  // Informe del filtro para la Inspección del Trabajo, la gerencia o el mandante.
  router.add('GET', '/api/ds44/report', M, (ctx) => {
    readable(ctx);
    const setting = getSetting(ctx.db, ctx.user.org_id, 'ds44_profile');
    const manual = Object.fromEntries(ctx.db.prepare('SELECT * FROM ds44_status WHERE org_id = ?').all(ctx.user.org_id).map((r) => [r.item, r]));
    const ev = evaluateDs44(ctx.db, ctx.user.org_id, setting.answers.profile ?? {}, setting.answers.sites ?? {}, manual, ctx.today);
    const groups = [...new Set(OBLIGATIONS.map((o) => o.group))];
    const cls = { cumple: 'verde', en_proceso: 'amarillo', no_cumple: 'rojo', no_aplica: '' };
    const body = `<div class="meta"><div><b>Cumplimiento DS 44</b>${ev.pct}%</div><div><b>Obligaciones que aplican</b>${ev.applicable}</div><div><b>Cumplidas</b>${ev.cumple}</div><div><b>Dotación considerada</b>${ev.total}</div></div>
<h3>Órgano de participación por obra</h3><table><thead><tr><th>Obra</th><th>Personas</th><th>Corresponde</th><th>Por qué</th></tr></thead><tbody>${ev.sites.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.count}</td><td>${esc(s.label)}</td><td>${esc(s.why)}</td></tr>`).join('')}</tbody></table>
${groups.map((g) => `<h3>${esc(g)}</h3><table><thead><tr><th>Artículo</th><th>Obligación</th><th>Estado</th><th>Evidencia</th></tr></thead><tbody>${ev.items.filter((i) => i.group === g).map((i) => `<tr><td>${esc(i.art)}</td><td>${esc(i.title)}</td><td><span class="pill ${cls[i.status]}">${esc(STATUS_LABELS[i.status])}</span></td><td>${esc([i.auto?.evidence, i.note].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table>`).join('')}
<p style="color:#5b6b66">Guía de cumplimiento elaborada con el DS 44 de 2024. Verifica la versión vigente en bcn.cl.</p>`;
    return htmlReply(reportPage({ org: orgOf(ctx), title: 'Cumplimiento DS 44', subtitle: `al ${fmtDate(ctx.today)}`, body }));
  });

  // ───────────── Comités y delegados ─────────────
  router.add('GET', '/api/committees/:id', M, (ctx) => {
    readable(ctx);
    return committeeView(ctx.db, loadCommittee(ctx, ctx.params.id), ctx.today);
  });

  const committeeFields = (ctx, b, current = {}) => {
    const out = {};
    if (b.kind !== undefined) out.kind = oneOf(b.kind, Object.keys(KINDS), 'El tipo');
    if (b.site_id !== undefined) {
      out.site_id = b.site_id ? uuid(b.site_id, 'La obra') : null;
      if (out.site_id && !ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(out.site_id, ctx.user.org_id)) throw new HttpError(400, 'La obra no existe.');
    }
    if (b.name !== undefined) out.name = str(b.name, 'El nombre', { max: 160 });
    if (b.start_date !== undefined) out.start_date = isoDate(b.start_date, 'La fecha de inicio', { optional: true }) ?? null;
    if (b.end_date !== undefined) out.end_date = isoDate(b.end_date, 'La fecha de término', { optional: true }) ?? null;
    if (out.start_date && b.end_date === undefined && !current.end_date) out.end_date = addDaysISO(out.start_date, 730);
    for (const k of ['president_id', 'secretary_id', 'aforado_id']) {
      if (b[k] === undefined) continue;
      out[k] = b[k] ? uuid(b[k], 'El miembro') : null;
      if (out[k] && !ctx.db.prepare('SELECT 1 FROM committee_members WHERE id = ? AND committee_id = ?').get(out[k], current.id)) throw new HttpError(400, 'Ese miembro no pertenece al comité.');
    }
    if (b.dt_registered_at !== undefined) out.dt_registered_at = isoDate(b.dt_registered_at, 'La fecha de registro', { optional: true }) ?? null;
    if (b.dt_folio !== undefined) out.dt_folio = str(b.dt_folio, 'El folio', { max: 60, optional: true }) ?? null;
    if (b.notes !== undefined) out.notes = str(b.notes, 'Las notas', { max: 2000, optional: true }) ?? null;
    if (b.acta_file_id !== undefined) {
      out.acta_file_id = b.acta_file_id ? uuid(b.acta_file_id, 'El archivo') : null;
      if (out.acta_file_id && !ctx.db.prepare('SELECT 1 FROM files WHERE id = ? AND org_id = ?').get(out.acta_file_id, ctx.user.org_id)) throw new HttpError(400, 'El archivo no existe.');
    }
    return out;
  };

  router.add('POST', '/api/committees', M, (ctx) => {
    manage(ctx);
    const f = committeeFields(ctx, { kind: 'cphs', ...ctx.body });
    if (!f.name) f.name = `${KINDS[f.kind]}${f.site_id ? ` · ${siteName(ctx.db, f.site_id)}` : ''}`;
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO committees (id, org_id, site_id, kind, name, start_date, end_date, created_by) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, f.site_id ?? null, f.kind, f.name, f.start_date ?? null, f.end_date ?? null, ctx.user.id);
    return new Reply(201, { id });
  });

  router.add('PUT', '/api/committees/:id', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    const f = committeeFields(ctx, ctx.body, c);
    const keys = Object.keys(f);
    if (keys.length) ctx.db.prepare(`UPDATE committees SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => f[k]), c.id);
    return { ok: true };
  });

  router.add('DELETE', '/api/committees/:id', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    // Se archiva: el historial (actas, sesiones) se conserva para la fiscalización.
    ctx.db.prepare('UPDATE committees SET active = 0 WHERE id = ?').run(c.id);
    return { ok: true };
  });

  const memberFields = (ctx, b) => {
    const out = {};
    if (b.side !== undefined) out.side = oneOf(b.side, SIDES, 'La parte');
    if (b.role !== undefined) out.role = oneOf(b.role, ROLES, 'El cargo');
    if (b.full_name !== undefined) out.full_name = str(b.full_name, 'El nombre', { max: 120 });
    if (b.rut !== undefined) out.rut = b.rut ? rutField(b.rut) : null;
    if (b.gender !== undefined) out.gender = b.gender ? oneOf(b.gender, GENDERS, 'El sexo') : null;
    if (b.job_title !== undefined) out.job_title = str(b.job_title, 'El cargo en la empresa', { max: 120, optional: true }) ?? null;
    if (b.course_orientation !== undefined) out.course_orientation = isoDate(b.course_orientation, 'La fecha del curso de orientación', { optional: true }) ?? null;
    if (b.course_20h !== undefined) out.course_20h = isoDate(b.course_20h, 'La fecha del curso de 20 horas', { optional: true }) ?? null;
    if (b.worker_id !== undefined) {
      out.worker_id = b.worker_id ? uuid(b.worker_id, 'El trabajador') : null;
      if (out.worker_id) {
        const w = ctx.db.prepare('SELECT * FROM workers WHERE id = ? AND org_id = ?').get(out.worker_id, ctx.user.org_id);
        if (!w) throw new HttpError(400, 'El trabajador no existe.');
        out.full_name ??= w.full_name; out.rut ??= w.rut; out.job_title ??= w.job_title;
      }
    }
    if (b.active !== undefined) out.active = b.active ? 1 : 0;
    if (b.end_reason !== undefined) out.end_reason = str(b.end_reason, 'El motivo', { max: 200, optional: true }) ?? null;
    return out;
  };

  router.add('POST', '/api/committees/:id/members', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    const f = memberFields(ctx, { side: 'trabajadores', role: 'titular', ...ctx.body });
    if (!f.full_name) throw new HttpError(400, 'Falta el nombre.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO committee_members (id, committee_id, side, role, worker_id, full_name, rut, gender, job_title, course_orientation, course_20h) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, c.id, f.side, f.role, f.worker_id ?? null, f.full_name, f.rut ?? null, f.gender ?? null, f.job_title ?? null, f.course_orientation ?? null, f.course_20h ?? null);
    return new Reply(201, { id });
  });

  router.add('PUT', '/api/committees/:id/members/:mid', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    if (!ctx.db.prepare('SELECT 1 FROM committee_members WHERE id = ? AND committee_id = ?').get(ctx.params.mid, c.id)) throw new HttpError(404, 'El miembro no existe.');
    const f = memberFields(ctx, ctx.body);
    const keys = Object.keys(f);
    if (keys.length) ctx.db.prepare(`UPDATE committee_members SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => f[k]), ctx.params.mid);
    return { ok: true };
  });

  router.add('DELETE', '/api/committees/:id/members/:mid', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    ctx.db.prepare('DELETE FROM committee_members WHERE id = ? AND committee_id = ?').run(ctx.params.mid, c.id);
    for (const k of ['president_id', 'secretary_id', 'aforado_id']) ctx.db.prepare(`UPDATE committees SET ${k} = NULL WHERE id = ? AND ${k} = ?`).run(c.id, ctx.params.mid);
    return { ok: true };
  });

  // ── Sesiones con acta y acuerdos
  const sessionFields = (ctx, c, b) => {
    const memberIds = new Set(ctx.db.prepare('SELECT id FROM committee_members WHERE committee_id = ?').all(c.id).map((m) => m.id));
    const agreements = (Array.isArray(b.agreements) ? b.agreements : []).slice(0, 60).map((a) => ({
      texto: str(a.texto, 'El acuerdo', { max: 600 }),
      responsable: str(a.responsable, 'El responsable', { max: 120, optional: true }) ?? '',
      plazo: isoDate(a.plazo, 'El plazo', { optional: true }) ?? '',
      estado: AGREEMENT_STATES.includes(a.estado) ? a.estado : 'Pendiente',
    })).filter((a) => a.texto);
    return {
      held_on: isoDate(b.held_on, 'La fecha'),
      kind: oneOf(b.kind ?? 'ordinaria', ['ordinaria', 'extraordinaria'], 'El tipo'),
      modality: oneOf(b.modality ?? 'presencial', ['presencial', 'remota', 'mixta'], 'La modalidad'),
      attendees: (Array.isArray(b.attendees) ? b.attendees : []).filter((id) => memberIds.has(id)),
      topics: str(b.topics, 'Los temas tratados', { max: 8000, optional: true }) ?? '',
      agreements,
      acta_file_id: b.acta_file_id && ctx.db.prepare('SELECT 1 FROM files WHERE id = ? AND org_id = ?').get(b.acta_file_id, ctx.user.org_id) ? b.acta_file_id : null,
    };
  };

  router.add('POST', '/api/committees/:id/sessions', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    const f = sessionFields(ctx, c, ctx.body);
    const id = randomUUID();
    const number = ctx.db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM committee_sessions WHERE committee_id = ?').get(c.id).n;
    ctx.db.prepare('INSERT INTO committee_sessions (id, committee_id, number, held_on, kind, modality, attendees_json, topics, agreements_json, acta_file_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, c.id, number, f.held_on, f.kind, f.modality, JSON.stringify(f.attendees), f.topics, JSON.stringify(f.agreements), f.acta_file_id, ctx.user.id);
    return new Reply(201, { id, number });
  });

  router.add('PUT', '/api/committees/:id/sessions/:sid', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    const s = ctx.db.prepare('SELECT * FROM committee_sessions WHERE id = ? AND committee_id = ?').get(ctx.params.sid, c.id);
    if (!s) throw new HttpError(404, 'La sesión no existe.');
    const f = sessionFields(ctx, c, { acta_file_id: s.acta_file_id, ...ctx.body });
    ctx.db.prepare('UPDATE committee_sessions SET held_on = ?, kind = ?, modality = ?, attendees_json = ?, topics = ?, agreements_json = ?, acta_file_id = ? WHERE id = ?')
      .run(f.held_on, f.kind, f.modality, JSON.stringify(f.attendees), f.topics, JSON.stringify(f.agreements), f.acta_file_id, s.id);
    return { ok: true };
  });

  router.add('DELETE', '/api/committees/:id/sessions/:sid', M, (ctx) => {
    manage(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    ctx.db.prepare('DELETE FROM committee_sessions WHERE id = ? AND committee_id = ?').run(ctx.params.sid, c.id);
    return { ok: true };
  });

  router.add('GET', '/api/committees/:id/sessions/:sid', M, (ctx) => {
    readable(ctx);
    const c = loadCommittee(ctx, ctx.params.id);
    const s = ctx.db.prepare('SELECT * FROM committee_sessions WHERE id = ? AND committee_id = ?').get(ctx.params.sid, c.id);
    if (!s) throw new HttpError(404, 'La sesión no existe.');
    return { ...s, attendees: JSON.parse(s.attendees_json), agreements: JSON.parse(s.agreements_json) };
  });

  // Acta de la sesión, lista para imprimir y firmar.
  router.add('GET', '/api/committees/:id/sessions/:sid/acta', M, (ctx) => {
    readable(ctx);
    const c = committeeView(ctx.db, loadCommittee(ctx, ctx.params.id), ctx.today);
    const s = ctx.db.prepare('SELECT * FROM committee_sessions WHERE id = ? AND committee_id = ?').get(ctx.params.sid, c.id);
    if (!s) throw new HttpError(404, 'La sesión no existe.');
    const att = new Set(JSON.parse(s.attendees_json));
    const ag = JSON.parse(s.agreements_json);
    const members = c.members.filter((m) => m.active);
    const body = `<div class="meta"><div><b>Sesión</b>N° ${s.number} · ${esc(s.kind)}</div><div><b>Fecha</b>${fmtDate(s.held_on)}</div><div><b>Modalidad</b>${esc(s.modality ?? '')}</div><div><b>Comité</b>${esc(c.name)}</div></div>
<h3>Asistencia</h3><table><thead><tr><th>Nombre</th><th>Representa</th><th>Cargo</th><th>Asistió</th><th>Firma</th></tr></thead><tbody>${members.map((m) => `<tr><td>${esc(m.full_name)}</td><td>${m.side === 'empresa' ? 'Empresa' : 'Trabajadores'}</td><td>${esc(m.role)}${m.id === c.president_id ? ' · presidente' : ''}${m.id === c.secretary_id ? ' · secretario' : ''}</td><td>${att.has(m.id) ? 'Sí' : 'No'}</td><td style="width:140px"></td></tr>`).join('')}</tbody></table>
<p>Quórum: ${members.some((m) => att.has(m.id) && m.side === 'empresa') && members.some((m) => att.has(m.id) && m.side === 'trabajadores') ? 'cumple (al menos un representante de cada parte, art. 40)' : '<b>no cumple</b>: se requiere al menos un representante de cada parte (art. 40)'}.</p>
<h3>Temas tratados</h3><div>${esc(s.topics || '—').replace(/\n/g, '<br>')}</div>
<h3>Acuerdos</h3><table><thead><tr><th>N°</th><th>Acuerdo</th><th>Responsable</th><th>Plazo</th><th>Estado</th></tr></thead><tbody>${ag.map((a, i) => `<tr><td>${i + 1}</td><td>${esc(a.texto)}</td><td>${esc(a.responsable)}</td><td>${fmtDate(a.plazo)}</td><td>${esc(a.estado)}</td></tr>`).join('') || '<tr><td colspan="5">Sin acuerdos</td></tr>'}</tbody></table>
<p style="margin-top:40px">______________________ &nbsp;&nbsp;&nbsp;&nbsp; ______________________<br>Presidente &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; Secretario</p>`;
    return htmlReply(reportPage({ org: orgOf(ctx), title: `Acta de sesión N° ${s.number}`, subtitle: c.name, body }));
  });

  // Acta de constitución y datos para registrar en la Dirección del Trabajo.
  router.add('GET', '/api/committees/:id/acta', M, (ctx) => {
    readable(ctx);
    const c = committeeView(ctx.db, loadCommittee(ctx, ctx.params.id), ctx.today);
    const org = orgOf(ctx);
    const members = c.members.filter((m) => m.active);
    const nameOf = (id) => members.find((m) => m.id === id)?.full_name ?? '________________';
    const row = (m) => `<tr><td>${esc(m.full_name)}</td><td>${esc(m.rut_fmt)}</td><td>${esc(m.job_title ?? '')}</td><td>${m.side === 'empresa' ? 'Empresa' : 'Trabajadores'}</td><td>${esc(m.role)}</td><td>${m.votes ?? ''}</td><td>${fmtDate(m.course_orientation)}</td><td style="width:110px"></td></tr>`;
    const isDelegado = c.kind === 'delegado';
    const body = `<p>En ${esc(c.site_name)}, con fecha ${fmtDate(c.start_date)}, se deja constancia de la constitución del <b>${esc(c.kind_label)}</b> de ${esc(org.name)}, RUT ${esc(org.rut)}, conforme al DS 44 de 2024${isDelegado ? ' (art. 66)' : ' (arts. 25, 35 y 36)'}.</p>
<div class="meta"><div><b>Periodo</b>${fmtDate(c.start_date)} al ${fmtDate(c.end_date)}</div>${isDelegado ? '' : `<div><b>Presidente</b>${esc(nameOf(c.president_id))}</div><div><b>Secretario</b>${esc(nameOf(c.secretary_id))}</div><div><b>Aforado</b>${esc(nameOf(c.aforado_id))}</div>`}</div>
<table><thead><tr><th>Nombre</th><th>RUT</th><th>Cargo</th><th>Representa</th><th>Calidad</th><th>Votos</th><th>Curso orientación</th><th>Firma</th></tr></thead><tbody>${members.map(row).join('')}</tbody></table>
<p>${isDelegado ? 'El delegado fue elegido por los trabajadores en votación cuya acta se adjunta.' : 'Los representantes de los trabajadores fueron elegidos en votación secreta y directa; los de la empresa fueron designados por ésta. Se adjunta el acta de elección.'}</p>
<p style="color:#5b6b66">Registrar esta acta en el sitio web de la Dirección del Trabajo (dt.gob.cl) dentro de 15 días hábiles desde la elección. ${c.dt_registered_at ? `Registrada el ${fmtDate(c.dt_registered_at)}${c.dt_folio ? `, folio ${esc(c.dt_folio)}` : ''}.` : ''}</p>
<p style="margin-top:40px">______________________<br>Representante legal de la empresa</p>`;
    return htmlReply(reportPage({ org, title: isDelegado ? 'Acta de elección del Delegado de SST' : 'Acta de constitución del Comité Paritario', subtitle: c.site_name, body }));
  });

  // ───────────── Elecciones ─────────────
  router.add('GET', '/api/elections/:id', M, (ctx) => {
    readable(ctx);
    return electionView(ctx, loadElection(ctx, ctx.params.id));
  });

  const electionFields = (ctx, b) => {
    const out = {};
    if (b.kind !== undefined) out.kind = oneOf(b.kind, Object.keys(KINDS), 'El tipo');
    if (b.title !== undefined) out.title = str(b.title, 'El título', { max: 160 });
    if (b.site_id !== undefined) {
      out.site_id = b.site_id ? uuid(b.site_id, 'La obra') : null;
      if (out.site_id && !ctx.db.prepare('SELECT 1 FROM sites WHERE id = ? AND org_id = ?').get(out.site_id, ctx.user.org_id)) throw new HttpError(400, 'La obra no existe.');
    }
    if (b.committee_id !== undefined) {
      out.committee_id = b.committee_id ? uuid(b.committee_id, 'El comité') : null;
      if (out.committee_id) loadCommittee(ctx, out.committee_id);
    }
    if (b.convened_on !== undefined) out.convened_on = isoDate(b.convened_on, 'La fecha de convocatoria', { optional: true }) ?? null;
    if (b.convened_by !== undefined) out.convened_by = str(b.convened_by, 'Quién convoca', { max: 160, optional: true }) ?? null;
    for (const k of ['opens_at', 'closes_at']) {
      if (b[k] === undefined) continue;
      if (!b[k]) { out[k] = null; continue; }
      const d = new Date(b[k]);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, 'La fecha y hora de votación no es válida.');
      out[k] = d.toISOString();
    }
    if (b.votes_per_voter !== undefined) out.votes_per_voter = int(b.votes_per_voter, 'Los votos por persona', { min: 1, max: 6 });
    if (b.seats_titular !== undefined) out.seats_titular = int(b.seats_titular, 'Los titulares', { min: 1, max: 6 });
    if (b.seats_suplente !== undefined) out.seats_suplente = int(b.seats_suplente, 'Los suplentes', { min: 0, max: 6 });
    if (out.opens_at && out.closes_at && out.closes_at <= out.opens_at) throw new HttpError(400, 'El cierre debe ser después de la apertura.');
    return out;
  };

  router.add('POST', '/api/elections', M, (ctx) => {
    manage(ctx);
    const f = electionFields(ctx, { kind: 'cphs', ...ctx.body });
    const delegado = f.kind === 'delegado';
    const id = randomUUID();
    ctx.db.prepare(`INSERT INTO elections (id, org_id, committee_id, site_id, kind, title, convened_on, convened_by, opens_at, closes_at, votes_per_voter, seats_titular, seats_suplente, token, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, ctx.user.org_id, f.committee_id ?? null, f.site_id ?? null, f.kind,
      f.title ?? `Elección ${delegado ? 'del Delegado de SST' : 'del Comité Paritario'}${f.site_id ? ` · ${siteName(ctx.db, f.site_id)}` : ''}`,
      f.convened_on ?? ctx.today, f.convened_by ?? null, f.opens_at ?? null, f.closes_at ?? null, f.votes_per_voter ?? 1,
      f.seats_titular ?? (delegado ? 1 : 3), f.seats_suplente ?? (delegado ? 1 : 3), randomBytes(18).toString('base64url'), ctx.user.id);
    log(ctx.db, id, ctx.user.id, 'Elección creada', nowIso(ctx));
    return new Reply(201, { id });
  });

  router.add('PUT', '/api/elections/:id', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status === 'cerrada') throw new HttpError(409, 'La elección ya está cerrada.');
    const f = electionFields(ctx, ctx.body);
    if (e.status === 'abierta') for (const k of ['kind', 'votes_per_voter', 'seats_titular', 'seats_suplente']) if (f[k] !== undefined && f[k] !== e[k]) throw new HttpError(409, 'Con la votación abierta solo puedes cambiar fechas y textos.');
    const keys = Object.keys(f);
    if (keys.length) ctx.db.prepare(`UPDATE elections SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => f[k]), e.id);
    log(ctx.db, e.id, ctx.user.id, 'Datos de la elección modificados', nowIso(ctx));
    return { ok: true };
  });

  router.add('DELETE', '/api/elections/:id', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'preparacion') throw new HttpError(409, 'Solo se elimina una elección que no ha abierto la votación.');
    ctx.db.prepare('DELETE FROM elections WHERE id = ?').run(e.id);
    return { ok: true };
  });

  // Candidatos con su verificación de requisitos (art. 32).
  const candidateFields = (ctx, b) => {
    const out = {};
    if (b.worker_id !== undefined && b.worker_id) {
      const w = ctx.db.prepare('SELECT * FROM workers WHERE id = ? AND org_id = ?').get(uuid(b.worker_id, 'El trabajador'), ctx.user.org_id);
      if (!w) throw new HttpError(400, 'El trabajador no existe.');
      Object.assign(out, { worker_id: w.id, full_name: w.full_name, rut: w.rut, job_title: w.job_title });
    }
    if (b.full_name !== undefined && b.full_name) out.full_name = str(b.full_name, 'El nombre', { max: 120 });
    if (b.rut !== undefined && b.rut) out.rut = rutField(b.rut);
    if (b.job_title !== undefined) out.job_title = str(b.job_title, 'El cargo', { max: 120, optional: true }) ?? null;
    if (b.gender !== undefined) out.gender = b.gender ? oneOf(b.gender, GENDERS, 'El sexo') : null;
    if (b.checks !== undefined) {
      const c = b.checks ?? {};
      out.checks_json = JSON.stringify(Object.fromEntries(['edad', 'lectura', 'antiguedad', 'curso'].map((k) => [k, c[k] === true ? true : c[k] === false ? false : null])));
    }
    return out;
  };

  router.add('POST', '/api/elections/:id/candidates', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'preparacion') throw new HttpError(409, 'Los candidatos se inscriben antes de abrir la votación.');
    const f = candidateFields(ctx, ctx.body);
    if (!f.full_name) throw new HttpError(400, 'Falta el nombre del candidato.');
    if (f.rut && ctx.db.prepare('SELECT 1 FROM election_candidates WHERE election_id = ? AND rut = ?').get(e.id, f.rut)) throw new HttpError(409, 'Esa persona ya está inscrita.');
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO election_candidates (id, election_id, worker_id, full_name, rut, gender, job_title, checks_json) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, e.id, f.worker_id ?? null, f.full_name, f.rut ?? null, f.gender ?? null, f.job_title ?? null, f.checks_json ?? '{}');
    log(ctx.db, e.id, ctx.user.id, `Candidatura inscrita: ${f.full_name}`, nowIso(ctx));
    return new Reply(201, { id });
  });

  router.add('PUT', '/api/elections/:id/candidates/:cid', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status === 'cerrada') throw new HttpError(409, 'La elección ya está cerrada.');
    const f = candidateFields(ctx, ctx.body);
    if (e.status === 'abierta') for (const k of ['full_name', 'worker_id', 'rut']) delete f[k];
    const keys = Object.keys(f);
    if (keys.length) ctx.db.prepare(`UPDATE election_candidates SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND election_id = ?`).run(...keys.map((k) => f[k]), ctx.params.cid, e.id);
    return { ok: true };
  });

  router.add('DELETE', '/api/elections/:id/candidates/:cid', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'preparacion') throw new HttpError(409, 'Con la votación abierta no se retiran candidaturas.');
    const c = ctx.db.prepare('SELECT full_name FROM election_candidates WHERE id = ? AND election_id = ?').get(ctx.params.cid, e.id);
    ctx.db.prepare('DELETE FROM election_candidates WHERE id = ? AND election_id = ?').run(ctx.params.cid, e.id);
    if (c) log(ctx.db, e.id, ctx.user.id, `Candidatura retirada: ${c.full_name}`, nowIso(ctx));
    return { ok: true };
  });

  // Padrón: desde Personas (de la obra o de toda la empresa) o agregando personas a mano.
  router.add('POST', '/api/elections/:id/voters', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status === 'cerrada') throw new HttpError(409, 'La elección ya está cerrada.');
    let added = 0;
    const ins = ctx.db.prepare('INSERT OR IGNORE INTO election_voters (election_id, rut, full_name, worker_id) VALUES (?,?,?,?)');
    tx(ctx.db, () => {
      if (ctx.body.from === 'workers') {
        const rows = ctx.db.prepare(`SELECT id, rut, full_name FROM workers WHERE org_id = ? AND active = 1${e.site_id && ctx.body.all_sites !== true ? ' AND site_id = ?' : ''}`).all(...[ctx.user.org_id, ...(e.site_id && ctx.body.all_sites !== true ? [e.site_id] : [])]);
        for (const w of rows) { const r = normalizeRut(w.rut); if (r) added += ins.run(e.id, r, w.full_name, w.id).changes; }
      } else {
        const list = Array.isArray(ctx.body.voters) ? ctx.body.voters.slice(0, 2000) : [];
        for (const v of list) added += ins.run(e.id, rutField(v.rut, `El RUT de ${v.full_name ?? 'la persona'}`), str(v.full_name, 'El nombre', { max: 120 }), null).changes;
      }
    });
    log(ctx.db, e.id, ctx.user.id, `Padrón: ${added} persona(s) agregadas`, nowIso(ctx));
    return { added };
  });

  router.add('DELETE', '/api/elections/:id/voters/:rut', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    const v = ctx.db.prepare('SELECT * FROM election_voters WHERE election_id = ? AND rut = ?').get(e.id, ctx.params.rut);
    if (!v) throw new HttpError(404, 'La persona no está en el padrón.');
    if (v.voted_at) throw new HttpError(409, 'Esa persona ya votó: no se puede quitar del padrón.');
    ctx.db.prepare('DELETE FROM election_voters WHERE election_id = ? AND rut = ?').run(e.id, v.rut);
    log(ctx.db, e.id, ctx.user.id, `Padrón: se quitó a ${v.full_name}`, nowIso(ctx));
    return { ok: true };
  });

  // Credenciales personales: un código por persona. Se muestran una sola vez (se guarda solo su huella).
  router.add('POST', '/api/elections/:id/credentials', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status === 'cerrada') throw new HttpError(409, 'La elección ya está cerrada.');
    const only = Array.isArray(ctx.body.ruts) ? new Set(ctx.body.ruts.map(normalizeRut).filter(Boolean)) : null;
    const missingOnly = ctx.body.missing_only === true;
    const rows = ctx.db.prepare('SELECT * FROM election_voters WHERE election_id = ? AND voted_at IS NULL ORDER BY full_name').all(e.id)
      .filter((v) => (!only || only.has(v.rut)) && (!missingOnly || !v.code_hash));
    const out = [];
    tx(ctx.db, () => {
      for (const v of rows) {
        const c = code();
        ctx.db.prepare('UPDATE election_voters SET code_hash = ? WHERE election_id = ? AND rut = ?').run(hashOf(e.id, c), e.id, v.rut);
        out.push({ rut: v.rut, rut_fmt: formatRut(v.rut), full_name: v.full_name, code: `${c.slice(0, 4)}-${c.slice(4)}` });
      }
    });
    log(ctx.db, e.id, ctx.user.id, `Credenciales emitidas: ${out.length}${only ? ' (reemisión)' : ''}`, nowIso(ctx));
    return { credentials: out, url: `/votar.html#${e.token}` };
  });

  router.add('POST', '/api/elections/:id/open', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'preparacion') throw new HttpError(409, 'La votación ya fue abierta.');
    const nc = ctx.db.prepare('SELECT COUNT(*) AS n FROM election_candidates WHERE election_id = ?').get(e.id).n;
    const nv = ctx.db.prepare('SELECT COUNT(*) AS n FROM election_voters WHERE election_id = ?').get(e.id).n;
    if (nc < 1) throw new HttpError(400, 'Inscribe al menos un candidato.');
    if (nv < 1) throw new HttpError(400, 'Carga el padrón de votantes.');
    ctx.db.prepare("UPDATE elections SET status = 'abierta', opens_at = COALESCE(opens_at, ?) WHERE id = ?").run(nowIso(ctx), e.id);
    log(ctx.db, e.id, ctx.user.id, 'Votación abierta', nowIso(ctx));
    return { ok: true };
  });

  router.add('POST', '/api/elections/:id/close', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'abierta') throw new HttpError(409, 'La votación no está abierta.');
    const at = nowIso(ctx);
    tx(ctx.db, () => {
      ctx.db.prepare("UPDATE elections SET status = 'cerrada', closed_at = ? WHERE id = ?").run(at, e.id);
      ctx.db.prepare('UPDATE election_voters SET code_hash = NULL, ticket_hash = NULL WHERE election_id = ?').run(e.id);
      log(ctx.db, e.id, ctx.user.id, 'Votación cerrada y escrutinio realizado', at);
    });
    const view = electionView(ctx, loadElection(ctx, e.id));
    ctx.db.prepare('UPDATE elections SET result_json = ? WHERE id = ?').run(JSON.stringify(view.results), e.id);
    notifyRoles(ctx.db, ctx.user.org_id, ['admin_org', 'prevencionista', 'gerencia'], { topic: 'eleccion', refId: e.id, link: '#/ds44?t=elecciones', title: `Elección cerrada: ${e.title}`, body: `Votaron ${view.voted} de ${view.voters_total} (${view.participation}%). Revisa el acta y conforma el comité.` });
    return view;
  });

  // Mesa de votación presencial: quien atiende verifica la identidad y habilita el voto en la tablet.
  router.add('POST', '/api/elections/:id/mesa', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'abierta') throw new HttpError(409, 'La votación no está abierta.');
    const rut = rutField(ctx.body.rut);
    const v = ctx.db.prepare('SELECT * FROM election_voters WHERE election_id = ? AND rut = ?').get(e.id, rut);
    if (!v) throw new HttpError(404, 'Esa persona no está en el padrón.');
    if (v.voted_at) throw new HttpError(409, `${v.full_name} ya votó (${v.channel}).`);
    const ticket = code(10);
    ctx.db.prepare('UPDATE election_voters SET ticket_hash = ?, ticket_expires = ? WHERE election_id = ? AND rut = ?').run(hashOf(e.id, ticket), new Date(ctx.now().getTime() + 10 * 60000).toISOString(), e.id, rut);
    log(ctx.db, e.id, ctx.user.id, `Mesa: voto habilitado para ${v.full_name}`, nowIso(ctx));
    return { ticket, rut, full_name: v.full_name, token: e.token };
  });

  // Votación en papel (mesa tradicional): se suman los conteos al escrutinio.
  router.add('POST', '/api/elections/:id/paper', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'abierta') throw new HttpError(409, 'Registra los votos en papel con la votación abierta, antes de cerrarla.');
    const ruts = (Array.isArray(ctx.body.ruts) ? ctx.body.ruts : []).map(normalizeRut).filter(Boolean);
    const counts = ctx.body.counts ?? {};
    const at = nowIso(ctx);
    tx(ctx.db, () => {
      let marked = 0;
      for (const r of ruts) marked += ctx.db.prepare("UPDATE election_voters SET voted_at = ?, channel = 'papel', code_hash = NULL WHERE election_id = ? AND rut = ? AND voted_at IS NULL").run(at, e.id, r).changes;
      for (const [cid, n] of Object.entries(counts)) ctx.db.prepare('UPDATE election_candidates SET paper_votes = ? WHERE id = ? AND election_id = ?').run(int(n, 'Los votos', { max: 100000 }), cid, e.id);
      ctx.db.prepare('UPDATE elections SET paper_voters = ?, paper_blank = ? WHERE id = ?').run(int(ctx.body.voters ?? 0, 'Los votantes en papel', { max: 100000 }), int(ctx.body.blank ?? 0, 'Los votos en blanco', { max: 100000 }), e.id);
      log(ctx.db, e.id, ctx.user.id, `Votos en papel registrados (${marked} persona(s) marcadas en el padrón)`, at);
    });
    return { ok: true };
  });

  // Sorteo de empates (art. 29): orden aleatorio auditable.
  router.add('POST', '/api/elections/:id/sorteo', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'cerrada') throw new HttpError(409, 'El sorteo se hace con la votación cerrada.');
    if (e.tie_break_json) throw new HttpError(409, 'El sorteo ya se realizó.');
    const ids = ctx.db.prepare('SELECT id FROM election_candidates WHERE election_id = ?').all(e.id).map((c) => c.id);
    for (let i = ids.length - 1; i > 0; i--) { const j = randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    const at = nowIso(ctx);
    ctx.db.prepare('UPDATE elections SET tie_break_json = ? WHERE id = ?').run(JSON.stringify({ order: ids, at, by: ctx.user.full_name }), e.id);
    log(ctx.db, e.id, ctx.user.id, 'Sorteo de empates realizado', at);
    const view = electionView(ctx, loadElection(ctx, e.id));
    ctx.db.prepare('UPDATE elections SET result_json = ? WHERE id = ?').run(JSON.stringify(view.results), e.id);
    return view;
  });

  // Conformar el comité (o el delegado) con los electos.
  router.add('POST', '/api/elections/:id/apply', M, (ctx) => {
    manage(ctx);
    const e = loadElection(ctx, ctx.params.id);
    if (e.status !== 'cerrada') throw new HttpError(409, 'Cierra la votación primero.');
    const view = electionView(ctx, e);
    if (view.results.ties.length) throw new HttpError(409, 'Hay empates sin resolver: realiza el sorteo.');
    const cands = Object.fromEntries(view.candidates.map((c) => [c.id, c]));
    const votes = Object.fromEntries(view.results.table.map((r) => [r.id, r.votes]));
    const start = ctx.body.start_date ? isoDate(ctx.body.start_date, 'La fecha de inicio') : addDaysISO(e.closed_at.slice(0, 10), e.committee_id ? 0 : 5);
    return tx(ctx.db, () => {
      let cid = e.committee_id;
      const kind = e.kind;
      // Renovación: el comité anterior se archiva y se crea el del nuevo periodo.
      if (cid) {
        const old = loadCommittee(ctx, cid);
        if (old.start_date && old.start_date < start) ctx.db.prepare('UPDATE committees SET active = 0, end_date = COALESCE(end_date, ?) WHERE id = ?').run(addDaysISO(start, -1), cid);
        cid = null;
      }
      cid = randomUUID();
      ctx.db.prepare('INSERT INTO committees (id, org_id, site_id, kind, name, start_date, end_date, created_by) VALUES (?,?,?,?,?,?,?,?)')
        .run(cid, ctx.user.org_id, e.site_id, kind, `${KINDS[kind]}${e.site_id ? ` · ${siteName(ctx.db, e.site_id)}` : ''}`, start, addDaysISO(start, 730), ctx.user.id);
      const add = (id, role) => {
        const c = cands[id];
        ctx.db.prepare('INSERT INTO committee_members (id, committee_id, side, role, worker_id, full_name, rut, gender, job_title, votes) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(randomUUID(), cid, 'trabajadores', role, c.worker_id, c.full_name, c.rut, c.gender, c.job_title, votes[id]);
      };
      view.results.titulares.forEach((id) => add(id, 'titular'));
      view.results.suplentes.forEach((id) => add(id, 'suplente'));
      ctx.db.prepare('UPDATE elections SET committee_id = ? WHERE id = ?').run(cid, e.id);
      log(ctx.db, e.id, ctx.user.id, 'Comité conformado con los resultados', nowIso(ctx));
      return { committee_id: cid };
    });
  });

  // Documentos imprimibles: convocatoria, credenciales, acta de elección.
  router.add('GET', '/api/elections/:id/convocatoria', M, (ctx) => {
    readable(ctx);
    const e = electionView(ctx, loadElection(ctx, ctx.params.id), { full: false });
    const org = orgOf(ctx);
    const url = `${appUrl()}${e.public_url}`;
    const body = `<p style="font-size:15px">Se convoca a todas las personas trabajadoras de <b>${esc(org.name)}</b>${e.site_id ? ` en <b>${esc(e.site_name)}</b>` : ''} a la elección de sus representantes ${e.kind === 'delegado' ? 'como <b>Delegado de Seguridad y Salud en el Trabajo</b> (DS 44, art. 66)' : 'ante el <b>Comité Paritario de Higiene y Seguridad</b> (DS 44, arts. 27 a 29)'}.</p>
<div class="meta"><div><b>Convocatoria</b>${fmtDate(e.convened_on)}</div><div><b>Votación desde</b>${fmtDateTime(e.opens_at)}</div><div><b>Hasta</b>${fmtDateTime(e.closes_at)}</div><div><b>Cargos</b>${e.seats_titular} titular(es) y ${e.seats_suplente} suplente(s)</div></div>
<h3>Cómo votar</h3><ul><li><b>En línea:</b> con la credencial personal (código y QR) que te entregará prevención. Ingresa tu RUT y tu código.</li><li><b>Presencial:</b> en la mesa de votación, con tu cédula de identidad.</li><li>El voto es <b>secreto</b>: el sistema registra que votaste, pero no por quién.</li></ul>
<h3>Requisitos para ser candidato (art. 32)</h3><ul><li>Tener más de 18 años y saber leer y escribir.</li><li>Trabajar en la empresa con al menos 1 año de antigüedad (salvo que más de la mitad tenga menos de un año).</li><li>Tener el curso de orientación del organismo administrador o comprometerse a hacerlo en el primer semestre.</li></ul>
${e.candidates.length ? `<h3>Candidaturas inscritas</h3><ul>${e.candidates.map((c) => `<li>${esc(c.full_name)}${c.job_title ? ` · ${esc(c.job_title)}` : ''}</li>`).join('')}</ul>` : '<p>Las candidaturas se inscriben con prevención de riesgos hasta antes del inicio de la votación.</p>'}
<p>Resultado: las ${e.seats_titular} más altas mayorías serán titulares y las ${e.seats_suplente} siguientes, suplentes, con equidad de género conforme al art. 29.</p>
<p style="margin-top:30px">${esc(e.convened_by || 'Presidente del Comité Paritario')}</p><p style="color:#5b6b66">${esc(url)}</p>`;
    return htmlReply(reportPage({ org, title: 'Convocatoria a elección', subtitle: e.title, body }));
  });

  router.add('GET', '/api/elections/:id/acta', M, (ctx) => {
    readable(ctx);
    const e = electionView(ctx, loadElection(ctx, ctx.params.id));
    if (e.status !== 'cerrada') throw new HttpError(409, 'El acta se genera al cerrar la votación.');
    const r = e.results;
    const org = orgOf(ctx);
    const body = `<div class="meta"><div><b>Forma de votación</b>Secreta y directa · ${r.online ? 'electrónica con credencial o mesa' : ''}${r.online && r.paper ? ' y ' : ''}${r.paper ? 'papel' : ''}</div><div><b>Padrón</b>${e.voters_total} persona(s)</div><div><b>Votaron</b>${e.voted} (${e.participation}%)</div><div><b>Votos en blanco</b>${r.blank}</div><div><b>Apertura</b>${fmtDateTime(e.opens_at)}</div><div><b>Cierre</b>${fmtDateTime(e.closed_at)}</div></div>
<table><thead><tr><th>Lugar</th><th>Candidato</th><th>Cargo en la empresa</th><th>Votos</th><th>Resultado</th></tr></thead><tbody>${r.table.map((t) => `<tr><td>${t.position}</td><td>${esc(t.full_name)}</td><td>${esc(t.job_title ?? '')}</td><td>${t.votes}</td><td><b>${esc(t.result)}</b></td></tr>`).join('')}</tbody></table>
${r.gender_note ? `<p>${esc(r.gender_note)}</p>` : ''}${r.tie_break ? `<p>Empates resueltos por sorteo electrónico el ${fmtDateTime(r.tie_break.at)}, realizado por ${esc(r.tie_break.by)}.</p>` : ''}${r.ties.length ? `<p><b>Hay empates pendientes de sorteo.</b></p>` : ''}
<p>Se entrega copia de esta acta a la empresa (art. 33). Los titulares designan al representante aforado y lo comunican a la empresa a más tardar el día hábil siguiente.</p>
<h3>Registro de auditoría</h3><table><thead><tr><th>Fecha</th><th>Evento</th><th>Usuario</th></tr></thead><tbody>${e.log.slice().reverse().map((l) => `<tr><td>${fmtDateTime(l.at)}</td><td>${esc(l.event)}</td><td>${esc(l.full_name ?? '')}</td></tr>`).join('')}</tbody></table>
<p style="margin-top:40px">______________________ &nbsp;&nbsp;&nbsp;&nbsp; ______________________<br>Ministro de fe / Presidente saliente &nbsp;&nbsp;&nbsp;&nbsp; Representante de los trabajadores</p>`;
    return htmlReply(reportPage({ org, title: 'Acta de elección', subtitle: e.title, body }));
  });

  // ───────────── Votación pública (sin cuenta): credencial personal o ticket de mesa ─────────────
  const publicElection = (ctx) => {
    const e = ctx.db.prepare('SELECT e.*, o.name AS org_name, o.active AS org_active FROM elections e JOIN organizations o ON o.id = e.org_id WHERE e.token = ?').get(String(ctx.params.token ?? ''));
    if (!e || !e.org_active) throw new HttpError(404, 'La elección no existe o el enlace no es válido.');
    return e;
  };
  const isOpen = (ctx, e) => e.status === 'abierta' && (!e.closes_at || ctx.now().toISOString() <= e.closes_at) && (!e.opens_at || ctx.now().toISOString() >= e.opens_at);

  router.add('GET', '/api/public/vote/:token', { auth: false }, (ctx) => {
    const e = publicElection(ctx);
    const candidates = ctx.db.prepare('SELECT id, full_name, job_title FROM election_candidates WHERE election_id = ? ORDER BY full_name').all(e.id);
    return { org: e.org_name, title: e.title, kind: KINDS[e.kind], status: e.status, open: isOpen(ctx, e), opens_at: e.opens_at, closes_at: e.closes_at, votes_per_voter: e.votes_per_voter, candidates };
  });

  router.add('POST', '/api/public/vote/:token', { auth: false }, (ctx) => {
    if (!voteLimiter.check(ctx.ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
    const e = publicElection(ctx);
    if (!isOpen(ctx, e)) throw new HttpError(409, e.status === 'cerrada' ? 'La votación ya cerró.' : 'La votación no está abierta en este momento.');
    const rut = normalizeRut(ctx.body.rut);
    const secret = String(ctx.body.code ?? ctx.body.ticket ?? '');
    const v = rut ? ctx.db.prepare('SELECT * FROM election_voters WHERE election_id = ? AND rut = ?').get(e.id, rut) : null;
    const viaTicket = Boolean(ctx.body.ticket);
    const ok = v && secret && (viaTicket
      ? v.ticket_hash === hashOf(e.id, secret) && v.ticket_expires >= ctx.now().toISOString()
      : v.code_hash === hashOf(e.id, secret));
    if (!ok) { voteLimiter.fail(ctx.ip); throw new HttpError(400, 'El RUT o el código no coinciden con el padrón.'); }
    if (v.voted_at) throw new HttpError(409, 'Ya registramos tu voto. Gracias por participar.');
    const valid = new Set(ctx.db.prepare('SELECT id FROM election_candidates WHERE election_id = ?').all(e.id).map((c) => c.id));
    const choices = [...new Set(Array.isArray(ctx.body.choices) ? ctx.body.choices.map(String) : [])];
    if (choices.some((c) => !valid.has(c))) throw new HttpError(400, 'La opción elegida no es válida.');
    if (choices.length > e.votes_per_voter) throw new HttpError(400, `Puedes marcar hasta ${e.votes_per_voter} preferencia(s).`);
    const receipt = code(10);
    tx(ctx.db, () => {
      // Se marca a la persona como votante y el voto se guarda aparte, sin ningún vínculo con ella.
      const upd = ctx.db.prepare('UPDATE election_voters SET voted_at = ?, channel = ?, code_hash = NULL, ticket_hash = NULL WHERE election_id = ? AND rut = ? AND voted_at IS NULL')
        .run(ctx.now().toISOString(), viaTicket ? 'mesa' : 'en línea', e.id, rut);
      if (!upd.changes) throw new HttpError(409, 'Ya registramos tu voto. Gracias por participar.');
      ctx.db.prepare('INSERT INTO election_ballots (id, election_id, choices_json, receipt_hash) VALUES (?,?,?,?)').run(randomUUID(), e.id, JSON.stringify(choices), hashOf(e.id, receipt));
    });
    voteLimiter.reset(ctx.ip);
    return { ok: true, receipt: `${receipt.slice(0, 5)}-${receipt.slice(5)}` };
  });

  // Comprobante: cada votante puede verificar que su voto fue contado, sin revelar por quién votó.
  router.add('GET', '/api/public/vote/:token/receipt/:receipt', { auth: false }, (ctx) => {
    const e = publicElection(ctx);
    const found = ctx.db.prepare('SELECT 1 FROM election_ballots WHERE election_id = ? AND receipt_hash = ?').get(e.id, hashOf(e.id, ctx.params.receipt));
    return { counted: Boolean(found) };
  });
}
