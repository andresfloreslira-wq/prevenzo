// Motor del SGI: datos de la empresa, ruta de implementación, avance por norma, metas sugeridas
// y entradas automáticas para la revisión por la dirección.
import { randomBytes } from 'node:crypto';
import { NORMS, NORM_KEYS, REGISTERS, decorate } from './sgi-registers.js';
import { TEMPLATES } from './sgi-templates.js';
import { addDaysISO } from './rules.js';
import { countsForIndex, MILLION } from './accidents.js';
import { orgModules } from './modules.js';
import { programsSummary, getSetting } from './program-status.js';
import { evaluateDs44 } from './ds44.js';

// ───────────── Configuración ─────────────
export function getSgiSettings(db, orgId) {
  let row = db.prepare('SELECT * FROM sgi_settings WHERE org_id = ?').get(orgId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO sgi_settings (org_id, public_token) VALUES (?, ?)').run(orgId, randomBytes(12).toString('base64url'));
    row = db.prepare('SELECT * FROM sgi_settings WHERE org_id = ?').get(orgId);
  }
  let norms;
  try { norms = JSON.parse(row.norms_json).filter((x) => NORM_KEYS.includes(x)); } catch { norms = [...NORM_KEYS]; }
  return { scope: row.scope ?? '', norms: norms.length ? norms : [...NORM_KEYS], repo_provider: row.repo_provider ?? '', repo_url: row.repo_url ?? '', public_token: row.public_token };
}

export const parseRecord = (r) => ({ id: r.id, register: r.register, number: r.number, data: JSON.parse(r.data_json || '{}'), source: r.source, created_at: r.created_at, updated_at: r.updated_at, created_by: r.created_by, updated_by: r.updated_by });

// ───────────── Hechos de la empresa (base de la ruta, del corrector y del asistente) ─────────────
export function gatherFacts(db, orgId, today) {
  const settings = getSgiSettings(db, orgId);
  const org = db.prepare('SELECT name, rut, modules FROM organizations WHERE id = ?').get(orgId);
  const modules = orgModules(org);
  const records = {};
  for (const key of Object.keys(REGISTERS)) records[key] = [];
  for (const r of db.prepare('SELECT * FROM sgi_records WHERE org_id = ? ORDER BY number').all(orgId)) {
    if (records[r.register]) records[r.register].push(decorate(r.register, parseRecord(r), today));
  }
  const docs = db.prepare('SELECT id, code, title, kind, template, status, version, clauses_json FROM sgi_documents WHERE org_id = ?').all(orgId);
  const activeUsers = db.prepare('SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND active = 1').get(orgId).n;
  const policy = docs.find((d) => d.template === 'politica' && d.version > 0) ?? docs.find((d) => d.kind === 'politica' && d.version > 0);
  const policyReads = policy ? db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM sgi_doc_reads WHERE doc_id = ? AND version = ?').get(policy.id, policy.version).n : 0;

  const since90 = addDaysISO(today, -90);
  const since365 = addDaysISO(today, -365);
  const count = (sql, ...p) => db.prepare(sql).get(orgId, ...p).n;
  const charlas90 = count('SELECT COUNT(*) AS n FROM charlas WHERE org_id = ? AND performed_at >= ?', since90);
  const charlas30 = count('SELECT COUNT(*) AS n FROM charlas WHERE org_id = ? AND performed_at >= ?', addDaysISO(today, -30));
  const inspections90 = count("SELECT COUNT(*) AS n FROM inspections WHERE org_id = ? AND status = 'realizada' AND performed_at >= ?", since90);
  const inspections30 = count("SELECT COUNT(*) AS n FROM inspections WHERE org_id = ? AND status = 'realizada' AND performed_at >= ?", addDaysISO(today, -30));
  const iperRows = count('SELECT COUNT(*) AS n FROM iper_rows WHERE org_id = ?');
  const permits90 = count('SELECT COUNT(*) AS n FROM permits WHERE org_id = ? AND created_at >= ?', since90);
  const workers = count('SELECT COUNT(*) AS n FROM workers WHERE org_id = ? AND active = 1');
  const sites = count('SELECT COUNT(*) AS n FROM sites WHERE org_id = ? AND active = 1');

  const acc = db.prepare('SELECT kind, classification, lost_days, status, substr(occurred_at,1,10) AS day FROM accidents WHERE org_id = ? AND occurred_at >= ?').all(orgId, since365);
  const lostTime = acc.filter(countsForIndex);
  const hours = db.prepare('SELECT COALESCE(SUM(hours),0) AS h FROM worked_hours WHERE org_id = ? AND month >= ?').get(orgId, since365.slice(0, 7)).h;
  const frequency = hours > 0 ? Math.round((lostTime.length * MILLION * 100) / hours) / 100 : null;
  const severity = hours > 0 ? Math.round((lostTime.reduce((s, a) => s + a.lost_days, 0) * MILLION * 100) / hours) / 100 : null;

  const fRows = db.prepare('SELECT status, due_on, closed_at, severity FROM findings WHERE org_id = ? AND created_at >= ?').all(orgId, since365);
  const closed = fRows.filter((f) => f.status === 'cerrado' && f.closed_at);
  const onTime = closed.filter((f) => f.closed_at.slice(0, 10) <= f.due_on).length;
  const open = fRows.filter((f) => f.status !== 'cerrado');
  const settingsRows = Object.fromEntries(db.prepare('SELECT key, value FROM settings WHERE org_id = ?').all(orgId).map((r) => [r.key, Number(r.value)]));

  return {
    today, org: { name: org.name, rut: org.rut }, modules, programs: programsSummary(db, orgId, org.modules, today), ds44: modules.includes('ds44') ? ds44Brief(db, orgId, today) : null, settings, records, docs, activeUsers, policy: policy ? { code: policy.code, version: policy.version } : null, policyReads,
    ops: {
      sites, workers, charlas30, charlas90, inspections30, inspections90, iperRows, permits90,
      target_inspections: settingsRows.target_inspections ?? 20, target_charlas: settingsRows.target_charlas ?? 40,
      accidents12: acc.filter((a) => a.kind !== 'incidente').length, lostTime12: lostTime.length, incidents12: acc.filter((a) => a.kind === 'incidente').length,
      graves12: acc.filter((a) => a.classification === 'grave' || a.classification === 'fatal').length,
      uninvestigated: acc.filter((a) => a.kind !== 'incidente' && a.status === 'abierto').length,
      hours12: Math.round(hours), frequency, severity,
      findingsOpen: open.length, findingsOverdue: open.filter((f) => f.due_on < today).length,
      onTimePct: closed.length ? Math.round((100 * onTime) / closed.length) : null, closed12: closed.length,
    },
  };
}

// ───────────── Ruta de implementación ─────────────
const recs = (f, reg) => f.records[reg];
const nRecs = (f, reg, min, label) => {
  const k = recs(f, reg).length;
  return { done: k >= min, evidence: k >= min ? `${k} ${label}` : `${k} de ${min} ${label} mínimos` };
};
const docApproved = (f, template) => {
  const d = f.docs.find((x) => x.template === template);
  if (!d) return { done: false, evidence: 'Sin crear' };
  return { done: d.version > 0 && d.status !== 'obsoleto', evidence: d.version > 0 ? `${d.code} versión ${d.version} aprobada` : `${d.code} en ${d.status.replace('_', ' ')}` };
};
const docsApproved = (f, templates) => {
  const ok = templates.filter((tpl) => docApproved(f, tpl).done).length;
  return { done: ok === templates.length, evidence: `${ok} de ${templates.length} aprobados` };
};
const noWarnings = (f, reg) => {
  const list = recs(f, reg);
  const bad = list.filter((r) => r.warnings.length).length;
  return { done: list.length > 0 && bad === 0, evidence: list.length ? (bad ? `${bad} con observaciones` : 'Sin observaciones') : 'Sin registros' };
};
const within = (f, reg, field, days, extra = () => true) => {
  const since = addDaysISO(f.today, -days);
  const k = recs(f, reg).filter((r) => (r.data[field] ?? '') >= since && (r.data[field] ?? '') <= f.today && extra(r)).length;
  return { done: k > 0, evidence: k ? `${k} en los últimos ${Math.round(days / 30)} meses` : 'Ninguno en el período' };
};

// Cada tarea: id, texto, normas (por defecto las del paso), y auto (cálculo) o manual (casilla).
// link: a dónde lleva el botón "Ir" (registro, documento o pantalla de Prevenzo).
export const ROADMAP = [
  {
    id: 'liderazgo', title: 'Compromiso de la dirección y alcance', clauses: ['4.3', '4.4', '5.1', '5.3'], norms: NORM_KEYS,
    que: 'La alta dirección debe liderar el sistema: asumir la responsabilidad, asignar recursos, definir roles y decidir el alcance (qué sedes, procesos y servicios cubre).',
    como: 'Escribe el alcance en la pestaña Ajustes, crea el documento de alcance y mapa de procesos, y registra la reunión de lanzamiento. Prevenzo ya asigna roles por usuario.',
    auditor: 'Entrevista a la gerencia: ¿conoce la política, los objetivos y los riesgos principales? ¿Qué recursos asignó? El alcance debe estar documentado y disponible.',
    tasks: [
      { id: 'alcance', text: 'Definir el alcance del sistema', auto: (f) => ({ done: f.settings.scope.length >= 20, evidence: f.settings.scope ? 'Definido' : 'Sin definir' }), link: 'ajustes' },
      { id: 'doc_alcance', text: 'Documentar el alcance y el mapa de procesos (MAN-01)', auto: (f) => docApproved(f, 'alcance'), link: 'doc:alcance' },
      { id: 'lanzamiento', text: 'Reunión de lanzamiento con la gerencia (acta firmada)' },
      { id: 'encargado', text: 'Designar al encargado del SGI y a los responsables de cada proceso' },
      { id: 'presupuesto', text: 'Aprobar recursos y presupuesto para la implementación' },
    ],
  },
  {
    id: 'contexto', title: 'Contexto y partes interesadas', clauses: ['4.1', '4.2'], norms: NORM_KEYS,
    que: 'Entender qué cuestiones internas y externas afectan a la empresa y qué esperan sus partes interesadas (trabajadores, mandantes, autoridad, comunidad).',
    como: 'Completa el FODA y el registro de partes interesadas. Usa "Cargar ejemplos" y adáptalos a tu realidad.',
    auditor: '¿Cómo determinaron su contexto? ¿Qué partes interesadas son pertinentes y qué requisitos de ellas asumieron? ¿Cuándo lo revisaron por última vez?',
    tasks: [
      { id: 'foda', text: 'Analizar el contexto (al menos 4 cuestiones del FODA)', auto: (f) => nRecs(f, 'contexto', 4, 'cuestiones'), link: 'reg:contexto' },
      { id: 'foda_tipos', text: 'Cubrir fortalezas, oportunidades, debilidades y amenazas', auto: (f) => { const tipos = new Set(recs(f, 'contexto').map((r) => r.data.tipo)); return { done: tipos.size === 4, evidence: `${tipos.size} de 4 tipos` }; }, link: 'reg:contexto' },
      { id: 'partes', text: 'Identificar las partes interesadas (al menos 4)', auto: (f) => nRecs(f, 'partes', 4, 'partes'), link: 'reg:partes' },
      { id: 'partes_ok', text: 'Definir cómo se responde a cada parte interesada', auto: (f) => noWarnings(f, 'partes'), link: 'reg:partes' },
      { id: 'doc_contexto', text: 'Documentar la metodología (PRO-02)', auto: (f) => docApproved(f, 'riesgos_oportunidades'), link: 'doc:riesgos_oportunidades' },
    ],
  },
  {
    id: 'politica', title: 'Política integrada', clauses: ['5.2'], norms: NORM_KEYS,
    que: 'Una política aprobada por la gerencia con los compromisos de calidad, ambiente y seguridad: cumplir requisitos legales, prevenir lesiones y contaminación, consultar a los trabajadores y mejorar continuamente.',
    como: 'Crea la política desde la plantilla, ajústala, apruébala y pide a todos que la lean en Prevenzo: queda registrada la toma de conocimiento.',
    auditor: 'Preguntará a trabajadores al azar si conocen la política y qué significa para su trabajo. Revisará que esté firmada, fechada y disponible.',
    tasks: [
      { id: 'pol_aprobada', text: 'Política integrada aprobada (POL-01)', auto: (f) => docApproved(f, 'politica'), link: 'doc:politica' },
      { id: 'pol_leida', text: 'Al menos la mitad del equipo con toma de conocimiento registrada', auto: (f) => ({ done: Boolean(f.policy) && f.policyReads >= Math.ceil(f.activeUsers / 2), evidence: f.policy ? `${f.policyReads} de ${f.activeUsers} usuarios` : 'Política sin aprobar' }), link: 'doc:politica' },
      { id: 'pol_difusion', text: 'Difundir la política en charlas y diario mural' },
    ],
  },
  {
    id: 'participacion', title: 'Participación y consulta de la operación', clauses: ['5.4'], norms: ['45001'],
    que: 'Los trabajadores no directivos deben participar en el sistema: identificar peligros, definir controles, investigar incidentes y proponer objetivos. Hay que eliminar barreras para que lo hagan.',
    como: 'Comparte el enlace de participación: los trabajadores envían sugerencias, reportes de peligro e ideas de metas desde su celular, sin cuenta. Responde cada una en menos de 15 días.',
    auditor: 'Entrevistará trabajadores en terreno: ¿saben cómo reportar un peligro? ¿recibieron respuesta? Revisará actas del comité paritario y evidencia de consulta.',
    tasks: [
      { id: 'part_canal', text: 'Recibir participaciones de la operación (al menos 3)', auto: (f) => nRecs(f, 'participacion', 3, 'participaciones'), link: 'tab:participacion' },
      { id: 'part_respuesta', text: 'Responder todas las participaciones a tiempo', auto: (f) => noWarnings(f, 'participacion'), link: 'tab:participacion' },
      { id: 'part_doc', text: 'Procedimiento de consulta y participación aprobado (PRO-06)', auto: (f) => docApproved(f, 'participacion'), link: 'doc:participacion' },
      { id: 'comite', text: 'Comité paritario constituido (más de 25 trabajadores) con actas al día' },
      { id: 'consulta_iper', text: 'Consultar a los trabajadores al actualizar la matriz IPER' },
    ],
  },
  {
    id: 'planificacion', title: 'Riesgos, peligros, aspectos y requisitos legales', clauses: ['6.1'], norms: NORM_KEYS,
    que: 'Identificar riesgos y oportunidades del sistema, peligros de seguridad (IPER), aspectos ambientales y requisitos legales, y planificar acciones para abordarlos.',
    como: 'Completa el registro de riesgos y oportunidades, la matriz IPER (ya en Prevenzo), los aspectos ambientales y la matriz legal. Evalúa el cumplimiento legal.',
    auditor: 'Elegirá un riesgo alto y seguirá su rastro: ¿hay acción? ¿se cumplió? ¿fue eficaz? Pedirá la matriz legal con la evaluación de cumplimiento.',
    tasks: [
      { id: 'riesgos', text: 'Riesgos y oportunidades del sistema (al menos 5)', auto: (f) => nRecs(f, 'riesgos', 5, 'registros'), link: 'reg:riesgos' },
      { id: 'riesgos_ok', text: 'Riesgos medios y altos con acción, responsable y plazo', auto: (f) => noWarnings(f, 'riesgos'), link: 'reg:riesgos' },
      { id: 'iper', text: 'Matriz IPER por obra (al menos 5 filas)', norms: ['45001'], auto: (f) => ({ done: f.ops.iperRows >= 5, evidence: `${f.ops.iperRows} filas` }), link: 'route:iper' },
      { id: 'aspectos', text: 'Aspectos ambientales evaluados (al menos 3)', norms: ['14001'], auto: (f) => nRecs(f, 'aspectos', 3, 'aspectos'), link: 'reg:aspectos' },
      { id: 'legal', text: 'Matriz de requisitos legales (al menos 5)', auto: (f) => nRecs(f, 'legal', 5, 'requisitos'), link: 'reg:legal' },
      { id: 'protocolos', requires: 'minsal', text: 'Protocolos MINSAL: aplicabilidad evaluada y los que aplican sobre 60%', norms: ['45001'], auto: (f) => { const ps = f.programs.filter((p) => p.module === 'minsal'); const pend = ps.filter((p) => !p.surveyed); const app = ps.filter((p) => p.applies); const low = app.filter((p) => p.pct < 60); return { done: ps.length > 0 && !pend.length && !low.length, evidence: pend.length ? `${pend.length} sin encuesta` : low.length ? `${low.length} bajo 60%` : `${app.length} protocolo(s) en ejecución` }; }, link: 'route:protocolos' },
      { id: 'metodologias', text: 'Procedimientos de IPER, aspectos y requisitos legales aprobados', auto: (f) => docsApproved(f, ['iper', 'legal', ...(f.settings.norms.includes('14001') ? ['aspectos'] : [])]), link: 'tab:documentos' },
    ],
  },
  {
    id: 'objetivos', title: 'Objetivos y metas', clauses: ['6.2'], norms: NORM_KEYS,
    que: 'Objetivos medibles, coherentes con la política, con indicador, meta, responsable, plazo, recursos y plan de acción.',
    como: 'Pide al asistente que proponga metas con tus datos reales (accidentabilidad, hallazgos, charlas) y agrégalas con un clic. Registra el valor actual cada mes.',
    auditor: '¿Cómo van los objetivos? ¿Qué hacen cuando no se cumplen? ¿Los trabajadores conocen los objetivos de su área?',
    tasks: [
      { id: 'obj_3', text: 'Al menos un objetivo por cada norma del sistema', auto: (f) => { const cubiertas = f.settings.norms.filter((nn) => recs(f, 'objetivos').some((r) => (r.data.normas ?? []).includes(nn))); return { done: cubiertas.length === f.settings.norms.length, evidence: `${cubiertas.length} de ${f.settings.norms.length} normas` }; }, link: 'reg:objetivos' },
      { id: 'obj_smart', text: 'Objetivos SMART (indicador, meta, línea base, responsable, plazo)', auto: (f) => noWarnings(f, 'objetivos'), link: 'reg:objetivos' },
      { id: 'obj_medicion', text: 'Medición actualizada de todos los objetivos', auto: (f) => { const l = recs(f, 'objetivos'); const k = l.filter((r) => r.computed).length; return { done: l.length > 0 && k === l.length, evidence: `${k} de ${l.length} con valor actual` }; }, link: 'reg:objetivos' },
      { id: 'obj_comunicar', text: 'Comunicar los objetivos a los equipos' },
    ],
  },
  {
    id: 'apoyo', title: 'Apoyo: competencias, comunicación y documentos', clauses: ['7.1', '7.2', '7.3', '7.4', '7.5'], norms: NORM_KEYS,
    que: 'Recursos, personal competente y consciente, comunicaciones definidas e información documentada controlada (aprobada, vigente y disponible).',
    como: 'Usa la matriz de competencias, registra charlas e inducciones (ya en Prevenzo), define las comunicaciones y controla los documentos en la pestaña Documentos.',
    auditor: 'Pedirá la evidencia de competencia de un cargo crítico, verificará que los documentos en terreno sean la versión vigente y revisará el listado maestro.',
    tasks: [
      { id: 'competencias', text: 'Matriz de competencias de cargos críticos (al menos 3)', auto: (f) => nRecs(f, 'competencias', 3, 'cargos'), link: 'reg:competencias' },
      { id: 'conciencia', text: 'Charlas de toma de conciencia (al menos 10 en 3 meses)', auto: (f) => ({ done: f.ops.charlas90 >= 10, evidence: `${f.ops.charlas90} charlas en 90 días` }), link: 'route:charlas' },
      { id: 'comunicaciones', text: 'Plan de comunicaciones (al menos 3)', auto: (f) => nRecs(f, 'comunicaciones', 3, 'comunicaciones'), link: 'reg:comunicaciones' },
      { id: 'doc_control', text: 'Procedimiento de control de documentos aprobado (PRO-01)', auto: (f) => docApproved(f, 'control_documentos'), link: 'doc:control_documentos' },
      { id: 'repositorio', text: 'Repositorio en la nube configurado (Google Drive o SharePoint)', auto: (f) => ({ done: Boolean(f.settings.repo_url), evidence: f.settings.repo_url ? 'Configurado' : 'Sin configurar' }), link: 'ajustes' },
      { id: 'calibracion', text: 'Equipos de medición calibrados o verificados', norms: ['9001', '45001'] },
    ],
  },
  {
    id: 'operacion', title: 'Operación: control operacional, proveedores y emergencias', clauses: ['8.1', '8.2', '8.4'], norms: NORM_KEYS,
    que: 'Controlar los procesos operacionales y los trabajos críticos, gestionar los cambios, los proveedores y contratistas, y estar preparados ante emergencias.',
    como: 'Los permisos de trabajo, inspecciones y AST de Prevenzo son tu control operacional. Evalúa proveedores, registra cambios y simulacros.',
    auditor: 'Irá a terreno a ver un trabajo crítico: ¿tiene permiso? ¿AST? ¿el trabajador conoce los riesgos? Revisará el último simulacro y la evaluación de un contratista.',
    tasks: [
      { id: 'pro_operacional', text: 'Procedimiento de control operacional aprobado (PRO-08)', auto: (f) => docApproved(f, 'operacional'), link: 'doc:operacional' },
      { id: 'permisos', text: 'Trabajos críticos con permiso de trabajo (últimos 3 meses)', norms: ['45001'], auto: (f) => ({ done: f.ops.permits90 > 0, evidence: `${f.ops.permits90} permisos` }), link: 'route:permisos' },
      { id: 'proveedores', text: 'Proveedores y contratistas evaluados (al menos 3)', auto: (f) => nRecs(f, 'proveedores', 3, 'evaluaciones'), link: 'reg:proveedores' },
      { id: 'cambios', text: 'Gestión del cambio en uso (al menos 1 registro)', auto: (f) => nRecs(f, 'cambios', 1, 'cambios'), link: 'reg:cambios' },
      { id: 'emergencias', text: 'Simulacro en los últimos 12 meses', norms: ['14001', '45001'], auto: (f) => within(f, 'emergencias', 'fecha', 365), link: 'reg:emergencias' },
      { id: 'plan_emergencia', text: 'Plan de emergencias aprobado (PLA-01)', norms: ['14001', '45001'], auto: (f) => docApproved(f, 'emergencias'), link: 'doc:emergencias' },
      { id: 'karin', text: 'Protocolo Ley Karin aprobado y difundido (PRO-13)', norms: ['45001'], auto: (f) => docApproved(f, 'karin'), link: 'doc:karin' },
      { id: 'karin_prog', requires: 'karin', text: 'Programa Ley Karin implementado (80% o más)', norms: ['45001'], auto: (f) => { const k = f.programs.find((p) => p.key === 'karin'); return { done: Boolean(k && k.pct >= 80), evidence: k ? `${k.pct}% del programa` : 'Sin datos' }; }, link: 'route:karin' },
    ],
  },
  {
    id: 'evaluacion', title: 'Evaluación: seguimiento, auditoría y revisión', clauses: ['9.1', '9.2', '9.3'], norms: NORM_KEYS,
    que: 'Medir el desempeño, evaluar el cumplimiento legal, auditar internamente todo el sistema y que la dirección lo revise.',
    como: 'Los indicadores, inspecciones y accidentabilidad ya están en Prevenzo. Programa auditorías, evalúa la matriz legal y usa "Generar entradas" para la revisión por la dirección.',
    auditor: 'Antes de certificar exigirá al menos un ciclo completo de auditoría interna y una revisión por la dirección con decisiones.',
    tasks: [
      { id: 'inspecciones', text: 'Inspecciones planeadas realizadas (últimos 3 meses)', auto: (f) => ({ done: f.ops.inspections90 >= 6, evidence: `${f.ops.inspections90} en 90 días` }), link: 'route:inspecciones' },
      { id: 'legal_eval', text: 'Cumplimiento legal evaluado en todos los requisitos', auto: (f) => { const l = recs(f, 'legal'); const k = l.filter((r) => r.data.cumplimiento && r.data.cumplimiento !== 'No evaluado').length; return { done: l.length > 0 && k === l.length, evidence: `${k} de ${l.length} evaluados` }; }, link: 'reg:legal' },
      { id: 'satisfaccion', text: 'Seguimiento de la satisfacción del cliente', norms: ['9001'], auto: (f) => nRecs(f, 'clientes', 1, 'registros'), link: 'reg:clientes' },
      { id: 'auditoria', text: 'Auditoría interna realizada en los últimos 12 meses', auto: (f) => within(f, 'auditorias', 'fecha', 365, (r) => r.data.estado !== 'Planificada'), link: 'reg:auditorias' },
      { id: 'revision', text: 'Revisión por la dirección con decisiones (últimos 12 meses)', auto: (f) => within(f, 'revision', 'fecha', 365, (r) => Boolean(r.data.decisiones)), link: 'reg:revision' },
    ],
  },
  {
    id: 'mejora', title: 'Mejora: no conformidades y acciones correctivas', clauses: ['10.1', '10.2', '10.3'], norms: NORM_KEYS,
    que: 'Reaccionar ante no conformidades e incidentes, analizar la causa raíz, tomar acciones correctivas y verificar que funcionaron.',
    como: 'Registra las no conformidades con 5 porqués; con un clic se convierten en acciones en Hallazgos, con responsable, plazo y foto de cierre.',
    auditor: 'Revisará que las acciones ataquen la causa raíz y que se verifique su eficacia. Mirará si los accidentes están investigados.',
    tasks: [
      { id: 'nc', text: 'No conformidades analizadas con causa raíz', auto: (f) => { const l = recs(f, 'nc'); const k = l.filter((r) => r.data.causa).length; return { done: l.length > 0 && k === l.length, evidence: `${k} de ${l.length} con causa raíz` }; }, link: 'reg:nc' },
      { id: 'investigacion', text: 'Accidentes del último año investigados', norms: ['45001'], auto: (f) => ({ done: f.ops.uninvestigated === 0, evidence: f.ops.uninvestigated ? `${f.ops.uninvestigated} sin investigar` : 'Todos investigados' }), link: 'route:accidentes' },
      { id: 'cierre', text: 'Hallazgos cerrados a tiempo (80% o más)', auto: (f) => ({ done: (f.ops.onTimePct ?? 0) >= 80, evidence: f.ops.onTimePct === null ? 'Sin cierres' : `${f.ops.onTimePct}% a tiempo` }), link: 'route:hallazgos' },
      { id: 'pro_nc', text: 'Procedimiento de no conformidades aprobado (PRO-12)', auto: (f) => docApproved(f, 'nc'), link: 'doc:nc' },
    ],
  },
  {
    id: 'certificacion', title: 'Camino a la certificación', clauses: [], norms: NORM_KEYS,
    que: 'Una empresa certificadora acreditada revisa el sistema en dos etapas. Si lo aprueba, entrega un certificado válido por 3 años con auditorías de seguimiento anuales.',
    como: 'Cuando la ruta esté sobre 85% y el sistema lleve al menos 3 meses funcionando con registros, cotiza con certificadoras. Prevenzo te entrega el listado maestro y todos los registros ordenados.',
    auditor: 'Etapa 1: revisión documental y preparación. Etapa 2: implementación en terreno, entrevistas y registros. Las no conformidades mayores deben cerrarse antes de certificar.',
    tasks: [
      { id: 'cert_3meses', text: 'Operar el sistema al menos 3 meses con registros' },
      { id: 'cert_cotizar', text: 'Cotizar con certificadoras acreditadas (verificar acreditación en el INN o en el IAF)' },
      { id: 'cert_etapa1', text: 'Auditoría etapa 1 (documental)' },
      { id: 'cert_obs', text: 'Cerrar las observaciones de la etapa 1' },
      { id: 'cert_etapa2', text: 'Auditoría etapa 2 (en terreno)' },
      { id: 'cert_nc', text: 'Cerrar las no conformidades en el plazo de la certificadora' },
      { id: 'cert_ok', text: 'Certificado emitido' },
    ],
  },
];

export const TASK_IDS = new Set(ROADMAP.flatMap((s) => s.tasks.map((x) => x.id)));
export const MANUAL_TASKS = new Set(ROADMAP.flatMap((s) => s.tasks.filter((x) => !x.auto).map((x) => x.id)));

export function roadmapStatus(db, orgId, facts) {
  const manual = Object.fromEntries(db.prepare('SELECT task, done, note, updated_at FROM sgi_tasks WHERE org_id = ?').all(orgId).map((r) => [r.task, r]));
  const active = facts.settings.norms;
  const steps = ROADMAP.map((s) => {
    const tasks = s.tasks.map((task) => {
      const norms = task.norms ?? s.norms;
      const base = { id: task.id, text: task.text, norms, link: task.link ?? null, auto: Boolean(task.auto), applies: norms.some((x) => active.includes(x)) && (!task.requires || facts.modules.includes(task.requires)) };
      if (task.auto) return { ...base, ...task.auto(facts) };
      const m = manual[task.id];
      return { ...base, done: Boolean(m?.done), note: m?.note ?? '', evidence: m?.done ? 'Marcado como hecho' : '' };
    }).filter((x) => x.applies);
    const done = tasks.filter((x) => x.done).length;
    return { id: s.id, title: s.title, clauses: s.clauses, norms: s.norms.filter((x) => active.includes(x)), que: s.que, como: s.como, auditor: s.auditor, tasks, done, total: tasks.length, pct: tasks.length ? Math.round((100 * done) / tasks.length) : 0 };
  }).filter((s) => s.tasks.length);

  // Avance por norma (sin contar el paso de certificación, que es posterior).
  const byNorm = {};
  for (const norm of active) {
    const list = steps.filter((s) => s.id !== 'certificacion').flatMap((s) => s.tasks.filter((x) => x.norms.includes(norm)));
    byNorm[norm] = { label: NORMS[norm], done: list.filter((x) => x.done).length, total: list.length, pct: list.length ? Math.round((100 * list.filter((x) => x.done).length) / list.length) : 0 };
  }
  const all = steps.filter((s) => s.id !== 'certificacion').flatMap((s) => s.tasks);
  const overall = all.length ? Math.round((100 * all.filter((x) => x.done).length) / all.length) : 0;
  const next = steps.find((s) => s.id !== 'certificacion' && s.done < s.total) ?? steps.at(-1);
  const nextTask = next?.tasks.find((x) => !x.done) ?? null;
  return { steps, byNorm, overall, next: next ? { step: next.id, title: next.title, task: nextTask } : null };
}

// ───────────── Metas sugeridas a partir de los datos reales ─────────────
const r1 = (x) => Math.round(x * 10) / 10;
export function proposeGoals(facts) {
  const o = facts.ops;
  const norms = facts.settings.norms;
  const year = facts.today.slice(0, 4);
  const end = `${year}-12-31` > facts.today ? `${year}-12-31` : `${Number(year) + 1}-12-31`;
  const goals = [];
  if (norms.includes('45001')) {
    if (o.frequency !== null && o.lostTime12 > 0) {
      goals.push({ objetivo: 'Reducir los accidentes con tiempo perdido en 20%.', normas: ['45001'], indicador: 'Índice de frecuencia (12 meses móviles)', formula: 'Accidentes con tiempo perdido × 1.000.000 / horas hombre', sentido: 'Disminuir', linea_base: String(o.frequency), meta: String(r1(o.frequency * 0.8)), unidad: 'IF', valor_actual: String(o.frequency), frecuencia: 'Mensual', plazo: end, recursos: 'Supervisión en terreno, capacitación', acciones: 'Inspecciones planeadas semanales por obra, AST en todas las tareas críticas y cierre de hallazgos críticos en 24 horas.', _why: `Tu índice de frecuencia de los últimos 12 meses es ${o.frequency} (${o.lostTime12} accidente(s) con tiempo perdido).` });
    } else {
      goals.push({ objetivo: 'Mantener cero accidentes con tiempo perdido.', normas: ['45001'], indicador: 'Accidentes con tiempo perdido', formula: 'Conteo mensual', sentido: 'Mantener', linea_base: '0', meta: '0', unidad: 'accidentes', valor_actual: '0', frecuencia: 'Mensual', plazo: end, acciones: 'Mantener charlas diarias, inspecciones y permisos de trabajo.', _why: 'No registras accidentes con tiempo perdido en los últimos 12 meses.' });
    }
    const pct = o.onTimePct;
    goals.push({ objetivo: 'Cerrar a tiempo los hallazgos de seguridad.', normas: ['45001', ...(norms.includes('9001') ? ['9001'] : [])], indicador: '% de hallazgos cerrados dentro del plazo', formula: 'Cerrados en plazo / cerrados × 100', sentido: 'Aumentar', linea_base: pct === null ? '' : String(pct), meta: String(Math.max(90, Math.min(100, (pct ?? 0) + 10))), unidad: '%', valor_actual: pct === null ? '' : String(pct), frecuencia: 'Mensual', plazo: end, acciones: 'Avisos de vencimiento y revisión semanal de hallazgos vencidos.', _why: pct === null ? 'Aún no hay cierres de hallazgos para medir.' : `Hoy cierras a tiempo el ${pct}% de los hallazgos (${o.findingsOverdue} vencidos).` });
    const monthlyInsp = Math.round(o.inspections90 / 3);
    goals.push({ objetivo: 'Cumplir el programa de inspecciones planeadas.', normas: ['45001'], indicador: 'Inspecciones realizadas por mes', formula: 'Inspecciones realizadas en el mes', sentido: 'Aumentar', linea_base: String(monthlyInsp), meta: String(o.target_inspections), unidad: 'inspecciones', valor_actual: String(o.inspections30), frecuencia: 'Mensual', plazo: end, acciones: 'Programar inspecciones por obra y responsable en Prevenzo.', _why: `Promedias ${monthlyInsp} inspecciones al mes y tu meta configurada es ${o.target_inspections}.` });
    goals.push({ objetivo: 'Responder a tiempo la participación de los trabajadores.', normas: ['45001'], indicador: '% de participaciones respondidas en 15 días', formula: 'Respondidas en plazo / recibidas × 100', sentido: 'Aumentar', linea_base: '', meta: '100', unidad: '%', valor_actual: '', frecuencia: 'Mensual', plazo: end, acciones: 'Difundir el enlace de participación en las charlas y revisar las respuestas en la reunión semanal.', _why: `Tienes ${facts.records.participacion.length} participación(es) registradas: involucrar a la operación es requisito de ISO 45001 (5.4).` });
  }
  if (norms.includes('14001')) {
    goals.push({ objetivo: 'Valorizar los residuos no peligrosos de las obras.', normas: ['14001'], indicador: '% de residuos valorizados', formula: 'kg valorizados / kg generados × 100', sentido: 'Aumentar', linea_base: '', meta: '30', unidad: '%', valor_actual: '', frecuencia: 'Trimestral', plazo: end, acciones: 'Punto limpio por obra, gestor autorizado y charla mensual de segregación.', _why: 'Los residuos son el aspecto ambiental más común en obras y la Ley REP facilita su valorización.' });
    goals.push({ objetivo: 'Reducir el consumo de combustible por hora de equipo.', normas: ['14001'], indicador: 'Litros de combustible por hora de operación', formula: 'Litros consumidos / horas de equipo', sentido: 'Disminuir', linea_base: '', meta: '', unidad: 'L/h', valor_actual: '', frecuencia: 'Mensual', plazo: end, acciones: 'Mantención preventiva y control del ralentí.', _why: 'Completa la línea base con las facturas de combustible de los últimos 3 meses.' });
  }
  if (norms.includes('9001')) {
    goals.push({ objetivo: 'Aumentar la satisfacción de los clientes.', normas: ['9001'], indicador: 'Nota promedio de encuesta de satisfacción', formula: 'Promedio de encuestas del período', sentido: 'Aumentar', linea_base: '', meta: '85', unidad: 'puntos', valor_actual: '', frecuencia: 'Semestral', plazo: end, acciones: 'Encuesta al cierre de cada servicio y análisis de reclamos.', _why: 'ISO 9001 exige hacer seguimiento a la satisfacción del cliente.' });
  }
  goals.push({ objetivo: 'Cumplir el programa de charlas de seguridad.', normas: norms.filter((x) => x !== '9001').length ? norms.filter((x) => x !== '9001') : norms, indicador: 'Charlas realizadas por mes', formula: 'Charlas y AST registradas en el mes', sentido: 'Aumentar', linea_base: String(Math.round(o.charlas90 / 3)), meta: String(o.target_charlas), unidad: 'charlas', valor_actual: String(o.charlas30), frecuencia: 'Mensual', plazo: end, acciones: 'Charla de 5 minutos diaria por cuadrilla con firma digital.', _why: `En los últimos 30 días registras ${o.charlas30} charlas; tu meta configurada es ${o.target_charlas}.` });
  // No repetir objetivos que ya existen.
  const existing = facts.records.objetivos.map((r) => String(r.data.indicador ?? '').toLowerCase());
  return goals.filter((g) => !existing.includes(g.indicador.toLowerCase()));
}

// ───────────── Entradas automáticas de la revisión por la dirección ─────────────
export function reviewInputs(facts, status) {
  const o = facts.ops;
  const R = facts.records;
  const line = (s) => `- ${s}`;
  const objs = R.objetivos.map((r) => `${r.data.objetivo} → ${r.computed ? r.computed.label : 'sin medición'}`);
  const highRisks = R.riesgos.filter((r) => r.computed && r.computed.value >= 15).map((r) => r.data.descripcion);
  const ncOpen = R.nc.filter((r) => !String(r.data.estado ?? '').startsWith('Cerrada')).length;
  const audits = R.auditorias.filter((r) => r.data.estado !== 'Planificada');
  const legalNo = R.legal.filter((r) => ['No cumple', 'Cumple parcialmente'].includes(r.data.cumplimiento)).length;
  const part = R.participacion;
  return [
    `Revisión preparada por Prevenzo con los datos al ${facts.today}.`,
    '',
    'a) Estado de las acciones de revisiones anteriores',
    line(R.revision.length ? `Última revisión: ${R.revision.at(-1).data.fecha ?? 's/f'}. Revisar el cumplimiento de sus decisiones.` : 'Primera revisión del sistema.'),
    '',
    'b) Cambios en el contexto, partes interesadas, requisitos legales y riesgos',
    line(`${R.contexto.length} cuestiones de contexto y ${R.partes.length} partes interesadas registradas.`),
    line(`${R.legal.length} requisitos legales; ${legalNo} con cumplimiento parcial o sin cumplir.`),
    line(`${R.riesgos.length} riesgos y oportunidades; ${highRisks.length} de nivel alto${highRisks.length ? `: ${highRisks.slice(0, 3).join('; ')}` : ''}.`),
    line(`${R.cambios.length} cambios gestionados.`),
    '',
    'c) Desempeño del sistema',
    ...(objs.length ? objs.map(line) : [line('No hay objetivos registrados.')]),
    line(`Accidentabilidad 12 meses: ${o.lostTime12} accidente(s) con tiempo perdido, IF ${o.frequency ?? 's/d'}, IG ${o.severity ?? 's/d'}, ${o.graves12} grave(s) o fatal(es), ${o.incidents12} incidente(s).`),
    line(`Hallazgos: ${o.findingsOpen} abiertos, ${o.findingsOverdue} vencidos; ${o.onTimePct ?? 's/d'}% cerrados a tiempo.`),
    line(`Charlas en 90 días: ${o.charlas90}. Inspecciones en 90 días: ${o.inspections90}. Permisos de trabajo: ${o.permits90}.`),
    line(`Satisfacción del cliente: ${R.clientes.filter((r) => r.data.tipo === 'Encuesta de satisfacción').map((r) => r.data.puntaje).filter(Boolean).join(', ') || 'sin encuestas'}; ${R.clientes.filter((r) => r.data.tipo === 'Reclamo').length} reclamo(s).`),
    line(`Proveedores evaluados: ${R.proveedores.length}.`),
    '',
    'd) Auditorías, no conformidades y acciones correctivas',
    line(`${audits.length} auditoría(s) interna(s) realizada(s); ${ncOpen} no conformidad(es) abierta(s) de ${R.nc.length}.`),
    '',
    'e) Consulta y participación de los trabajadores',
    line(`${part.length} participación(es) recibidas; ${part.filter((r) => ['Respondida', 'Implementada'].includes(r.data.estado)).length} respondidas o implementadas.`),
    '',
    'f) Avance de la implementación',
    ...Object.values(status.byNorm).map((b) => line(`${b.label}: ${b.pct}%`)),
    '',
    'g) Adecuación de los recursos y oportunidades de mejora',
    line('Completar en la reunión.'),
  ].join('\n');
}

// Resumen del DS 44 para el asistente: qué aplica, qué falta y el estado de los comités.
function ds44Brief(db, orgId, today) {
  const s = getSetting(db, orgId, 'ds44_profile');
  const manual = Object.fromEntries(db.prepare('SELECT * FROM ds44_status WHERE org_id = ?').all(orgId).map((r) => [r.item, r]));
  const ev = evaluateDs44(db, orgId, s.answers.profile ?? {}, s.answers.sites ?? {}, manual, today);
  return {
    filtro_respondido: s.surveyed, cumplimiento: ev.pct, obras: ev.sites.map((x) => `${x.name}: ${x.count} personas → ${x.label}`),
    pendientes: ev.items.filter((i) => i.applies && i.status !== 'cumple').map((i) => ({ art: i.art, obligacion: i.title, evidencia: i.auto?.evidence ?? '' })),
  };
}
