// Indicadores ejecutivos de seguridad y cumplimiento: para la gerencia y el mandante.
// Junta accidentabilidad, gestión preventiva, personas y cumplimiento legal y normativo en un solo índice.
import { diffDays, localDate } from './rules.js';
import { hasModule } from './modules.js';
import { decorateFinding, getSettings, scopeClause } from './queries.js';
import { listWorkers } from './people.js';
import { indicesData } from '../routes/accidents.js';
import { lastMonths } from '../routes/riskmap.js';
import { gatherFacts, roadmapStatus } from './sgi.js';
import { programsSummary, getSetting } from './program-status.js';
import { evaluateDs44 } from './ds44.js';

const pct = (a, b) => (b > 0 ? Math.round((100 * a) / b) : null);
// Semáforo: ok ≥ meta, warn ≥ 70% de la meta, crit debajo.
const light = (v, goal, lowerIsBetter = false) => {
  if (v === null || v === undefined) return 'mute';
  if (lowerIsBetter) return v <= goal ? 'ok' : v <= goal * 1.3 ? 'warn' : 'crit';
  return v >= goal ? 'ok' : v >= goal * 0.7 ? 'warn' : 'crit';
};

export function executiveKpis(ctx, { siteId = null, months = 12 } = {}) {
  const { db, today } = ctx;
  const orgId = ctx.user.org_id;
  const mods = ctx.user.org_modules;
  const monthList = lastMonths(today, months);
  const from = `${monthList[0]}-01`;
  const site = (col) => {
    const s = scopeClause(ctx, col);
    return { sql: `${s.sql}${siteId ? ` AND ${col} = ?` : ''}`, params: [...s.params, ...(siteId ? [siteId] : [])] };
  };
  const settings = getSettings(db, orgId);

  // ── Accidentabilidad
  const acc = hasModule({ modules: mods }, 'accidentes') ? indicesData(ctx, { siteId, months }) : null;
  const sa = site('site_id');
  const events = db.prepare(`SELECT kind, classification FROM accidents WHERE org_id = ? AND date(occurred_at, 'localtime') >= ?${sa.sql}`).all(orgId, from, ...sa.params);

  // ── Gestión preventiva
  const sc = site('c.site_id');
  const charlas = db.prepare(`SELECT c.id, substr(date(c.performed_at, 'localtime'), 1, 7) AS m, COALESCE(c.duration_min, 0) AS dur, (SELECT COUNT(*) FROM charla_attendees a WHERE a.charla_id = c.id) AS n
    FROM charlas c WHERE c.org_id = ? AND date(c.performed_at, 'localtime') >= ?${sc.sql}`).all(orgId, from, ...sc.params);
  const trained = db.prepare(`SELECT COUNT(DISTINCT a.worker_id) AS n FROM charla_attendees a JOIN charlas c ON c.id = a.charla_id WHERE c.org_id = ? AND date(c.performed_at, 'localtime') >= ?${sc.sql}`).get(orgId, from, ...sc.params).n;
  const si = site('site_id');
  const insp = db.prepare(`SELECT status, substr(COALESCE(date(performed_at, 'localtime'), scheduled_for), 1, 7) AS m FROM inspections WHERE org_id = ? AND COALESCE(date(performed_at, 'localtime'), scheduled_for) >= ?${si.sql}`).all(orgId, from, ...si.params);
  const sf = site('f.site_id');
  const findings = db.prepare(`SELECT f.id, f.number, f.severity, f.status, f.due_on, f.created_at, f.closed_at FROM findings f WHERE f.org_id = ?${sf.sql}`).all(orgId, ...sf.params).map((r) => decorateFinding(r, today));
  const inPeriod = findings.filter((f) => localDate(f.created_at) >= from);
  const closed = findings.filter((f) => f.status === 'cerrado' && f.closed_at && localDate(f.closed_at) >= from);
  const onTime = closed.filter((f) => localDate(f.closed_at) <= f.due_on).length;
  const open = findings.filter((f) => f.status !== 'cerrado');
  const avgClose = closed.length ? Math.round((10 * closed.reduce((s, f) => s + diffDays(localDate(f.closed_at), localDate(f.created_at)), 0)) / closed.length) / 10 : null;

  // ── Personas y documentos
  const workers = listWorkers(db, orgId, { today, scope: scopeClause(ctx, 'w.site_id'), siteId });
  const docs = workers.flatMap((w) => w.docs);
  const docsOk = docs.filter((d) => d.light === 'verde').length;

  // ── Permisos e IPER
  const sp = site('site_id');
  const permits = hasModule({ modules: mods }, 'permisos') ? db.prepare(`SELECT status FROM permits WHERE org_id = ? AND date(starts_at) >= ?${sp.sql}`).all(orgId, from, ...sp.params) : [];
  const iper = hasModule({ modules: mods }, 'iper') ? db.prepare(`SELECT probability * consequence AS r, COALESCE(residual_probability * residual_consequence, probability * consequence) AS rr, controls_json FROM iper_rows WHERE org_id = ?${sp.sql}`).all(orgId, ...sp.params) : [];

  // ── Cumplimiento legal y normativo (de toda la empresa)
  const compliance = [];
  if (hasModule({ modules: mods }, 'sgi')) {
    const st = roadmapStatus(db, orgId, gatherFacts(db, orgId, today));
    compliance.push({ key: 'sgi', label: 'Sistema de gestión ISO', pct: st.overall, detail: Object.values(st.byNorm).map((b) => `${b.label} ${b.pct}%`).join(' · ') });
  }
  if (hasModule({ modules: mods }, 'ds44')) {
    const s = getSetting(db, orgId, 'ds44_profile');
    const manual = Object.fromEntries(db.prepare('SELECT * FROM ds44_status WHERE org_id = ?').all(orgId).map((r) => [r.item, r]));
    const ev = evaluateDs44(db, orgId, s.answers.profile ?? {}, s.answers.sites ?? {}, manual, today);
    compliance.push({ key: 'ds44', label: 'DS 44 · Gestión preventiva', pct: ev.pct, detail: `${ev.cumple} de ${ev.applicable} obligaciones` });
  }
  const programs = programsSummary(db, orgId, mods, today).filter((p) => p.applies !== false && p.key !== 'ds44');
  for (const p of programs.filter((x) => x.key === 'karin')) compliance.push({ key: 'karin', label: 'Ley Karin', pct: p.pct, detail: `${p.done} de ${p.total} pasos` });
  const protocols = programs.filter((p) => p.module === 'minsal');
  if (protocols.length) compliance.push({ key: 'minsal', label: 'Protocolos MINSAL', pct: Math.round(protocols.reduce((s, p) => s + p.pct, 0) / protocols.length), detail: protocols.map((p) => `${p.label} ${p.pct}%`).join(' · ') });

  // ── Indicadores con meta y semáforo
  const charlasTarget = settings.target_charlas * months;
  const inspDone = insp.filter((i) => i.status === 'realizada').length;
  const inspTarget = settings.target_inspections * months;
  const lostTime = events.filter((e) => e.kind === 'trabajo' && ['con_tiempo_perdido', 'grave', 'fatal'].includes(e.classification)).length;
  const kpis = [
    { key: 'onTime', group: 'Gestión preventiva', label: 'Hallazgos cerrados a tiempo', value: pct(onTime, closed.length), unit: '%', goal: 90, help: `${onTime} de ${closed.length} cerrados en plazo` },
    { key: 'inspections', group: 'Gestión preventiva', label: 'Cumplimiento del programa de inspecciones', value: pct(inspDone, inspTarget), unit: '%', goal: 100, help: `${inspDone} realizadas de ${inspTarget} (meta ${settings.target_inspections} al mes)` },
    { key: 'charlas', group: 'Gestión preventiva', label: 'Cumplimiento de charlas', value: pct(charlas.length, charlasTarget), unit: '%', goal: 100, help: `${charlas.length} de ${charlasTarget} (meta ${settings.target_charlas} al mes)` },
    { key: 'trained', group: 'Personas', label: 'Trabajadores capacitados en el período', value: pct(trained, workers.length), unit: '%', goal: 90, help: `${trained} de ${workers.length}` },
    { key: 'docs', group: 'Personas', label: 'Documentos del personal vigentes', value: pct(docsOk, docs.length), unit: '%', goal: 95, help: `${docsOk} de ${docs.length}` },
    { key: 'overdue', group: 'Gestión preventiva', label: 'Hallazgos vencidos', value: open.filter((f) => f.overdue).length, unit: '', goal: 0, lower: true, help: `${open.length} abiertos · ${open.filter((f) => f.overdue && f.severity === 'critico').length} críticos vencidos` },
  ];
  if (iper.length) kpis.push({ key: 'iper', group: 'Riesgos', label: 'Peligros IPER con controles', value: pct(iper.filter((r) => r.controls_json !== '[]').length, iper.length), unit: '%', goal: 100, help: `${iper.length} peligros · ${iper.filter((r) => r.rr >= 8).length} con riesgo residual alto` });
  if (acc) {
    kpis.unshift(
      { key: 'days', group: 'Accidentabilidad', label: 'Días sin accidentes con tiempo perdido', value: acc.days_without, unit: '', goal: 30, help: acc.last_lost_time ? `Último: ${acc.last_lost_time}` : 'Sin accidentes registrados' },
      { key: 'rate', group: 'Accidentabilidad', label: 'Tasa de accidentabilidad', value: acc.total.accident_rate, unit: '%', goal: 2, lower: true, help: `${acc.total.accidents} accidente(s) con tiempo perdido` },
      { key: 'freq', group: 'Accidentabilidad', label: 'Índice de frecuencia', value: acc.total.frequency, unit: '', goal: 10, lower: true, help: `por millón de horas · ${Math.round(acc.total.hours).toLocaleString('es-CL')} HH` },
      { key: 'sev', group: 'Accidentabilidad', label: 'Índice de gravedad', value: acc.total.severity, unit: '', goal: 100, lower: true, help: `${acc.total.days} día(s) perdidos` },
    );
  }
  for (const k of kpis) k.light = k.key === 'days' && k.value === null ? 'ok' : light(k.value, k.goal, k.lower);

  // Índice de cumplimiento: promedio de los porcentajes de gestión y cumplimiento disponibles.
  const parts = [...kpis.filter((k) => k.unit === '%' && k.value !== null && !k.lower).map((k) => Math.min(100, k.value)), ...compliance.map((c) => c.pct)];
  const index = parts.length ? Math.round(parts.reduce((s, x) => s + x, 0) / parts.length) : null;

  const series = monthList.map((m) => {
    const a = acc?.months.find((x) => x.month === m);
    return {
      month: m, frequency: a?.frequency ?? null, accidents: a?.accidents ?? 0,
      charlas: charlas.filter((c) => c.m === m).length, inspections: insp.filter((i) => i.m === m && i.status === 'realizada').length,
      findings_opened: inPeriod.filter((f) => localDate(f.created_at).slice(0, 7) === m).length,
      findings_closed: closed.filter((f) => localDate(f.closed_at).slice(0, 7) === m).length,
    };
  });

  return {
    period: { from, to: today, months, site_id: siteId },
    index, kpis, compliance,
    accidents: acc ? { ...acc.total, days_without: acc.days_without, last: acc.last_lost_time, missing_hours: acc.missing_hours, events: events.length, incidents: events.filter((e) => e.kind === 'incidente').length, commuting: events.filter((e) => e.kind === 'trayecto').length, serious: events.filter((e) => ['grave', 'fatal'].includes(e.classification)).length, lost_time: lostTime } : null,
    activity: {
      charlas: charlas.length, training_hours: Math.round(charlas.reduce((s, c) => s + c.dur * c.n, 0) / 6) / 10, trained, workers: workers.length,
      inspections: inspDone, findings_created: inPeriod.length, findings_closed: closed.length, findings_open: open.length, avg_close_days: avgClose,
      open_by_severity: { critico: open.filter((f) => f.severity === 'critico').length, grave: open.filter((f) => f.severity === 'grave').length, leve: open.filter((f) => f.severity === 'leve').length },
      permits: permits.length, permits_closed: permits.filter((p) => p.status === 'cerrado').length, permits_rejected: permits.filter((p) => p.status === 'rechazado').length,
    },
    series,
  };
}
