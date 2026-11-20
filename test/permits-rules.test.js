// Permisos de trabajo: checklists obligatorios/opcionales definidos en administración, y bloqueos de la
// aprobación (checklists, documentación de los ejecutantes y AST/ART del trabajo).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fieldReady, startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { PERMIT_TYPES, fillItems, itemIssues, mergeSections, readAnswer, sectionIssues } from '../server/lib/permits.js';
import { cleanPermitCustom } from '../server/lib/form-custom.js';
import { localDay, workerDayStatus } from '../server/lib/ast.js';

let app;
let prev;
let sup;
let sup2;
let admin;
let workers;
let orgId;
let site; // obra de Camilo Ibáñez y Pedro Álvarez (documentos al día)

const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const W = (name) => workers.find((w) => w.full_name === name);
const yes = (type) => Object.fromEntries(PERMIT_TYPES[type].checklist.map((c) => [c.id, 'si']));
const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();
const permit = (extra = {}) => ({
  id: randomUUID(), site_id: site, type: 'caliente', description: 'Soldadura de soportes de cañería', starts_at: inH(0), ends_at: inH(6),
  checklist: yes('caliente'), workers: [W('Camilo Ibáñez')].map((w, i) => ({ worker_id: w.id, signature: demoSignature(30 + i) })), ...extra,
});
const ast = (people, { routine = true, siteId = site } = {}) => sup.post('/api/charlas', {
  id: randomUUID(), site_id: siteId, kind: 'ast', topic: 'Soldadura de soportes', attendees: people.map((w, i) => ({ worker_id: w.id, signature: demoSignature(50 + i) })),
  ast: { routine, description: 'Soldadura de soportes de cañería en el patio de equipos con equipo MIG', steps: [{ text: 'Soldar', rows: [{ hazard: 'Chispas', risk: 'Incendio', control: 'Extintor y vigía', responsible: 'Supervisor' }] }] },
});
const req = (d, key) => d.requirements.find((r) => r.key === key);

// Checklists del tipo "caliente" definidos por la empresa: uno obligatorio y uno opcional.
const SECTIONS = [
  { id: 'sext', name: 'Control de extintores', required: true, items: [
    { id: 'x1', text: 'Extintor con carga vigente', options: ['PQS 10 kg', 'CO2 5 kg'] },
    { id: 'x2', text: 'Extintor a menos de 10 m', allow_na: false },
    { id: 'x3', text: 'Manta ignífuga disponible', required: false },
  ] },
  { id: 'sorden', name: 'Orden y aseo', required: false, items: [{ id: 'o1', text: 'Área despejada' }] },
];

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  sup2 = await app.client('rojas@demo.hseq.cl');
  admin = await app.client('admin@demo.hseq.cl');
  workers = (await prev.get('/api/workers')).json.workers;
  site = W('Camilo Ibáñez').site_id;
  orgId = app.db.prepare('SELECT id FROM organizations WHERE is_platform = 0 LIMIT 1').get().id;
  // Charla de 5 minutos del día en la obra, firmada por todos (requisito para solicitar un permiso).
  await fieldReady(sup, site, workers.filter((w) => w.active !== false).map((w) => w.id), { ast: false });
  const r = await admin.put('/api/form-custom/permits/caliente', { name: 'Trabajo en caliente', checklist: PERMIT_TYPES.caliente.checklist, sections: SECTIONS });
  assert.equal(r.status, 200, r.text);
});
after(() => app.close());

// ───────────── Unidades ─────────────
test('respuestas: Sí/No/N/A, opción predefinida y nota', () => {
  assert.deepEqual(readAnswer('si'), { answer: 'si', choice: null, note: null });
  assert.deepEqual(readAnswer({ answer: 'no', choice: ' CO2 ', note: '  revisar  ' }), { answer: 'no', choice: 'CO2', note: 'revisar' });
  assert.equal(readAnswer(undefined).answer, null);
  const items = [{ id: 'a', text: 'A', options: ['X', 'Y'] }, { id: 'b', text: 'B', allow_na: false }, { id: 'c', text: 'C', required: false }];
  assert.throws(() => fillItems(items, { a: 'si' }, { fail }), /Falta responder "B"/);
  assert.equal(fillItems(items, { a: 'si' }, { strict: false, fail })[1].answer, null);
  assert.throws(() => fillItems(items, { a: 'quizas', b: 'si' }, { fail }), /no es válida/);
  assert.throws(() => fillItems(items, { a: 'si', b: 'na' }, { fail }), /no admite "No aplica"/);
  assert.throws(() => fillItems(items, { a: { answer: 'si', choice: 'Z' }, b: 'si' }, { fail }), /opción elegida/);
  const filled = fillItems(items, { a: { answer: 'si', choice: 'Y', note: 'ok' }, b: 'si', c: 'no' }, { fail });
  assert.equal(filled[0].choice, 'Y');
  const issues = itemIssues(filled);
  assert.deepEqual(issues.blockers, []);
  assert.deepEqual(issues.warnings, ['No cumple (opcional): C']);
  assert.deepEqual(itemIssues([{ text: 'A', answer: 'no' }, { text: 'B', answer: null }]).blockers, ['No cumple: A', 'Sin responder: B']);
});

test('checklists del permiso: obligatorio sin llenar bloquea, opcional no; los retirados se conservan', () => {
  const merged = mergeSections(SECTIONS, [{ id: 'sorden', name: 'Orden y aseo', items: [{ id: 'o1', answer: 'no' }] }, { id: 'sviejo', name: 'Antiguo', items: [{ id: 'z', text: 'Z', answer: 'si' }] }]);
  assert.equal(merged.length, 3);
  assert.equal(merged[2].retired, true);
  const r = sectionIssues(merged);
  assert.deepEqual(r.blockers, ['Checklist obligatorio sin llenar: Control de extintores']);
  assert.deepEqual(r.warnings, ['Orden y aseo · No cumple (opcional): Área despejada']);
  const ok = mergeSections(SECTIONS, [{ id: 'sext', items: [{ id: 'x1', answer: 'si' }, { id: 'x2', answer: 'si' }] }]);
  assert.deepEqual(sectionIssues(ok).blockers, [], 'el ítem opcional sin responder no bloquea');
  const bad = mergeSections(SECTIONS, [{ id: 'sext', items: [{ id: 'x1', answer: 'si' }, { id: 'x2', answer: 'no' }] }]);
  assert.deepEqual(sectionIssues(bad).blockers, ['Control de extintores · No cumple: Extintor a menos de 10 m']);
});

test('definición en administración: validación y compatibilidad', () => {
  const c = cleanPermitCustom('altura', { checklist: [{ text: 'Arnés OK', options: 'Tipo A, Tipo B' }], sections: [{ name: 'Rescate', items: [{ text: 'Plan de rescate', required: false }] }] });
  assert.equal(c.name, 'Trabajo en altura');
  assert.deepEqual(c.checklist[0].options, ['Tipo A', 'Tipo B']);
  assert.equal(c.sections[0].required, true, 'los checklists son obligatorios por defecto');
  assert.equal(c.sections[0].items[0].required, false);
  assert.deepEqual(c.requiredDocs, ['Examen altura'], 'conserva el documento exigido de fábrica');
  assert.equal(c.requiresAst, true, 'la AST se exige por defecto');
  assert.throws(() => cleanPermitCustom('altura', { checklist: [] }), /al menos una verificación/);
  assert.throws(() => cleanPermitCustom('altura', { checklist: [{ text: 'A' }], sections: [{ name: 'Vacío', items: [] }] }), /no tiene preguntas/);
  assert.throws(() => cleanPermitCustom(null, { checklist: [{ text: 'A' }] }), /nombre/);
});

// ───────────── API ─────────────
test('administración de checklists por tipo de permiso', async () => {
  const fc = (await admin.get('/api/form-custom')).json;
  const cal = fc.permits.find((p) => p.key === 'caliente');
  assert.equal(cal.sections.length, 2);
  assert.equal(cal.sections[0].required, true);
  assert.deepEqual(cal.sections[0].items[0].options, ['PQS 10 kg', 'CO2 5 kg']);
  assert.equal(cal.sections[0].items[1].allow_na, false);
  assert.equal(cal.requiresAst, true);
  assert.equal((await sup.put('/api/form-custom/permits/caliente', { checklist: [{ text: 'x' }] })).status, 403);
  const types = (await sup.get('/api/permit-types')).json.types;
  assert.equal(types.caliente.sections[0].name, 'Control de extintores');
  assert.ok(types.caliente.checklist.every((c) => c.required === true && c.allow_na === true), 'las verificaciones de fábrica: obligatorias, admiten N/A');
  // Tipo propio sin AST exigida.
  const n = await admin.post('/api/form-custom/permits', { name: 'Trabajo con hidrolavadora', requiresAst: false, checklist: [{ text: 'Pistola con seguro' }] });
  assert.equal(n.status, 201, n.text);
  assert.match(n.json.key, /^x_/);
  const t2 = (await sup.get('/api/permit-types')).json.types[n.json.key];
  assert.equal(t2.requiresAst, false);
});

test('la aprobación se bloquea sin el checklist obligatorio, con un "No" o sin AST; mensaje explícito', async () => {
  const camilo = W('Camilo Ibáñez');
  const sinAst = await sup.post('/api/permits', permit());
  assert.equal(sinAst.status, 409, 'sin AST del día no se solicita');
  assert.match(sinAst.json.error, /AST/);
  // AST no rutinaria por autorizar: permite solicitar; la autoriza quien revisa el permiso.
  const pend = await ast([camilo], { routine: false });
  assert.equal(pend.json.status, 'pendiente_autorizacion');
  const r = await sup.post('/api/permits', permit());
  assert.equal(r.status, 201, r.text);
  let d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(d.can_approve, false);
  assert.equal(req(d, 'checklist').ok, false);
  assert.deepEqual(req(d, 'checklist').details, ['Checklist obligatorio sin llenar: Control de extintores']);
  assert.equal(req(d, 'docs').ok, true);
  assert.equal(req(d, 'ast').ok, false);
  let ap = await prev.post(`/api/permits/${r.json.id}/approve`, {});
  assert.equal(ap.status, 409);
  assert.match(ap.json.error, /No se puede aprobar el permiso PT-\d{4}/);
  assert.match(ap.json.error, /Checklist obligatorio sin llenar: Control de extintores/);
  assert.match(ap.json.error, /No hay una AST\/ART vigente o autorizada/);
  // Llenado en línea con validación del servidor.
  const url = `/api/permits/${r.json.id}/sections/sext`;
  assert.equal((await sup.put(url, { answers: { x1: 'si' } })).status, 400, 'obligatorio: todas las preguntas obligatorias respondidas');
  assert.equal((await sup.put(url, { answers: { x1: { answer: 'si', choice: 'Agua' }, x2: 'si' } })).status, 400, 'opción no predefinida');
  assert.equal((await sup.put(url, { answers: { x1: 'si', x2: 'na' } })).status, 400, 'no admite N/A');
  assert.equal((await sup2.put(url, { answers: { x1: 'si', x2: 'si' } })).status, 200, 'otro supervisor (revisa y autoriza) también puede llenar el checklist');
  assert.equal((await sup.put('/api/permits/' + r.json.id + '/sections/snada', { answers: {} })).status, 404);
  const no = await sup.put(url, { answers: { x1: { answer: 'si', choice: 'PQS 10 kg', note: 'Vence 2027' }, x2: 'no' } });
  assert.equal(no.status, 200);
  assert.deepEqual(no.json.blockers, ['No cumple: Extintor a menos de 10 m']);
  d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.deepEqual(req(d, 'checklist').details, ['Control de extintores · No cumple: Extintor a menos de 10 m']);
  assert.match((await prev.post(`/api/permits/${r.json.id}/approve`, {})).json.error, /No cumple: Extintor a menos de 10 m/);
  // Se corrige; el opcional con "No" solo advierte.
  assert.equal((await sup.put(url, { answers: { x1: { answer: 'si', choice: 'PQS 10 kg', note: 'Vence 2027' }, x2: 'si', x3: 'no' } })).status, 200);
  assert.equal((await prev.put(`/api/permits/${r.json.id}/sections/sorden`, { answers: { o1: 'no' } })).status, 200, 'prevención también puede llenar');
  d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(req(d, 'checklist').ok, true);
  assert.ok(req(d, 'checklist').warnings.some((w) => /opcional/.test(w)));
  assert.equal(d.sections[0].filled_by_name, 'J. Muñoz');
  assert.equal(d.sections[0].items[0].choice, 'PQS 10 kg');
  // Falta solo la AST.
  ap = await prev.post(`/api/permits/${r.json.id}/approve`, {});
  assert.equal(ap.status, 409);
  assert.doesNotMatch(ap.json.error, /Checklist/);
  assert.match(ap.json.error, /AST/);
  // AST no rutinaria pendiente: no basta.
  d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(req(d, 'ast').ok, false);
  // Vincularla explícitamente tampoco basta mientras esté pendiente.
  assert.equal((await sup.post(`/api/permits/${r.json.id}/ast`, { ast_id: pend.json.id })).status, 200);
  d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(d.ast.id, pend.json.id);
  assert.match(req(d, 'ast').details[0], /pendiente de autorización/);
  assert.equal((await prev.post(`/api/permits/${r.json.id}/approve`, {})).status, 409);
  // Se autoriza la AST → se puede aprobar.
  assert.equal((await prev.post(`/api/ast/${pend.json.id}/authorize`, { note: 'OK' })).status, 200);
  d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(d.can_approve, true, JSON.stringify(d.requirements));
  ap = await prev.post(`/api/permits/${r.json.id}/approve`, { note: 'Aprobado en terreno' });
  assert.equal(ap.status, 200, ap.text);
  assert.equal(ap.json.archived, true);
  assert.equal((await sup.put(url, { answers: { x1: 'si', x2: 'si' } })).status, 409, 'aprobado: los checklists ya no se cambian');
  // PDF del permiso con sus checklists, requisitos y firmas.
  const pdf = (await prev.get(`/api/reports/permiso/${r.json.id}`)).text;
  assert.match(pdf, /Control de extintores <small>\(obligatorio\)<\/small>/);
  assert.match(pdf, /Orden y aseo <small>\(opcional\)<\/small>/);
  assert.match(pdf, /Opción: PQS 10 kg/);
  assert.match(pdf, /Nota: Vence 2027/);
  assert.match(pdf, /Requisitos para aprobar/);
  assert.match(pdf, /<img class="sig" src="data:image\/png/);
  assert.match(pdf, /Aprobó \(prevención\)/);
  assert.match(pdf, /A\. Flores/);
  // Repositorio del permiso.
  const arch = (await prev.get('/api/doc-archive?entity=permit')).json.items;
  assert.ok(arch.some((x) => x.entity_id === r.json.id && x.event === 'aprobado' && /^[0-9a-f]{64}$/.test(x.sha256)));
  assert.equal((await prev.get(`/api/permits/${r.json.id}`)).json.archive.length, 1);
});

test('sin la documentación al día de un ejecutante, prevención no puede dar el permiso', async () => {
  const rodrigo = W('Rodrigo Mena'); // EPP vencido
  const jorge = W('Jorge Tapia'); // sin ODI
  const people = [W('Camilo Ibáñez'), rodrigo, jorge];
  await ast(people);
  const r = await sup.post('/api/permits', permit({
    workers: people.map((w, i) => ({ worker_id: w.id, signature: demoSignature(70 + i) })),
    sections: { sext: { x1: 'si', x2: 'si' } },
  }));
  assert.equal(r.status, 201, r.text);
  const d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(req(d, 'checklist').ok, true, 'el checklist se llenó al solicitar');
  assert.equal(req(d, 'ast').ok, true);
  assert.equal(req(d, 'docs').ok, false);
  assert.equal(req(d, 'docs').details.length, 2);
  assert.deepEqual(d.workers.find((w) => w.worker_id === rodrigo.id).blockers, ['EPP']);
  assert.deepEqual(d.workers.find((w) => w.worker_id === jorge.id).blockers, ['ODI']);
  const ap = await prev.post(`/api/permits/${r.json.id}/approve`, {});
  assert.equal(ap.status, 409);
  assert.match(ap.json.error, /Documentación de los ejecutantes al día/);
  assert.match(ap.json.error, /Rodrigo Mena: sin documentación al día \(EPP vencido o falta\)/);
  assert.match(ap.json.error, /Jorge Tapia: sin documentación al día \(ODI vencido o falta\)/);
  assert.match((await prev.get(`/api/reports/permiso/${r.json.id}`)).text, /Falta: EPP/);
  // Con todos los documentos al día "todos los obligatorios" bloquea también los del resto.
  const rules = await admin.put('/api/form-custom/permit-docs', { all: true });
  assert.equal(rules.status, 200);
  assert.ok(rules.json.rules.general_docs.includes('Licencia'));
  await admin.put('/api/form-custom/permit-docs', { reset: true });
});

test('AST exigida: de la misma obra y día; rechazada o de otra obra no sirve; tipo sin AST no la pide', async () => {
  const pedro = W('Pedro Álvarez');
  const other = app.db.prepare('SELECT id FROM sites WHERE org_id = ? AND id <> ? AND active = 1 LIMIT 1').get(orgId, site).id;
  const foreign = await ast([pedro], { siteId: other });
  const pw = { workers: [{ worker_id: pedro.id, signature: demoSignature(80) }], sections: { sext: { x1: 'si', x2: 'si' } } };
  assert.equal((await sup.post('/api/permits', permit(pw))).status, 409, 'con la AST de otra obra no se solicita');
  await ast([pedro], { routine: false }); // por autorizar: sirve para solicitar, no para aprobar
  const r = await sup.post('/api/permits', permit(pw));
  assert.equal(r.status, 201, r.text);
  assert.equal(req((await prev.get(`/api/permits/${r.json.id}`)).json, 'ast').ok, false, 'la AST de otra obra no cuenta');
  assert.equal((await sup.post(`/api/permits/${r.json.id}/ast`, { ast_id: foreign.json.id })).status, 400);
  const rej = await ast([pedro], { routine: false });
  await prev.post(`/api/ast/${rej.json.id}/reject`, { note: 'Incompleta' });
  assert.equal((await sup.post(`/api/permits/${r.json.id}/ast`, { ast_id: rej.json.id })).status, 409);
  assert.equal((await sup.post('/api/permits', permit({ ast_id: rej.json.id }))).status, 409, 'no se solicita con una AST rechazada');
  // Opciones de AST del día para vincular.
  const opts = (await sup.get(`/api/permits/ast-options?site=${site}`)).json.asts;
  assert.ok(opts.some((a) => a.id === rej.json.id && a.usable === false));
  // Tipo propio sin AST exigida: se aprueba sin AST.
  const key = Object.keys((await sup.get('/api/permit-types')).json.types).find((k) => k.startsWith('x_'));
  const h = await sup.post('/api/permits', permit({ type: key, checklist: { [(await sup.get('/api/permit-types')).json.types[key].checklist[0].id]: 'si' }, workers: [{ worker_id: pedro.id, signature: demoSignature(81) }] }));
  assert.equal(h.status, 201, h.text);
  const hd = (await prev.get(`/api/permits/${h.json.id}`)).json;
  assert.equal(hd.requires_ast, false);
  assert.equal(req(hd, 'ast').ok, true);
  assert.equal((await prev.post(`/api/permits/${h.json.id}/approve`, {})).status, 200);
  // Con una AST vigente del ejecutante en la obra, el permiso original se aprueba (se vincula sola).
  await ast([pedro]);
  const d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(req(d, 'ast').ok, true);
  assert.equal(d.ast.linked, false);
  assert.equal((await prev.post(`/api/permits/${r.json.id}/approve`, {})).status, 200);
  assert.ok((await prev.get(`/api/permits/${r.json.id}`)).json.ast.linked);
  // Estado del trabajador en el día: incluye el permiso con su id.
  const st = workerDayStatus(app.db, orgId, pedro.id, localDay(new Date().toISOString()));
  assert.ok(st.permit_active?.id);
  assert.match(st.permit_active.code, /^PT-\d{4}$/);
  assert.equal(st.permit_active.status, 'vigente');
  assert.ok(st.ast_today.ok);
});

test('cambio de sector en un permiso activo: historial, aviso, PDF; cierre archiva', async () => {
  const camilo = W('Camilo Ibáñez');
  await ast([camilo]);
  const r = await sup.post('/api/permits', permit({ sections: { sext: { x1: 'si', x2: 'si' } } }));
  assert.equal((await prev.post(`/api/permits/${r.json.id}/approve`, {})).status, 200);
  const m = await sup.post(`/api/permits/${r.json.id}/location`, { sector: 'Patio de equipos, losa 2', lat: -27.34, lon: -70.36, accuracy: 6 });
  assert.equal(m.status, 201, m.text);
  assert.equal(m.json.locations[0].sector, 'Patio de equipos, losa 2');
  const d = (await prev.get(`/api/permits/${r.json.id}`)).json;
  assert.equal(d.locations.length, 1);
  assert.ok(d.events.some((e) => e.to_status === 'cambio_sector'));
  const n = app.db.prepare("SELECT u.role FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.topic = 'permit_location' AND n.ref_id = ? AND n.channel = 'app'").all(r.json.id).map((x) => x.role);
  assert.ok(n.includes('prevencionista') && n.includes('supervisor'));
  assert.match((await prev.get(`/api/reports/permiso/${r.json.id}`)).text, /Cambios de sector[\s\S]*Patio de equipos, losa 2/);
  assert.equal((await sup.post(`/api/permits/${r.json.id}/close`, { note: 'Terminado' })).json.archived, true);
  assert.equal((await sup.post(`/api/permits/${r.json.id}/location`, { sector: 'Otro' })).status, 409);
  const events = (await prev.get(`/api/doc-archive?entity=permit`)).json.items.filter((x) => x.entity_id === r.json.id).map((x) => x.event).sort();
  assert.deepEqual(events, ['aprobado', 'cerrado']);
});

test('compatibilidad: permisos guardados antes de los checklists por tipo', async () => {
  const id = randomUUID();
  const n = app.db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM permits WHERE org_id = ?').get(orgId).n;
  const u = app.db.prepare("SELECT id FROM users WHERE email = 'munoz@demo.hseq.cl'").get().id;
  app.db.prepare(`INSERT INTO permits (id, org_id, number, site_id, type, description, starts_at, ends_at, status, checklist_json, requested_by)
    VALUES (?,?,?,?,?,?,?,?,'solicitado',?,?)`).run(id, orgId, n, site, 'altura', 'Permiso antiguo', inH(0), inH(4), JSON.stringify([{ id: 'a1', answer: 'si' }]), u);
  const d = (await prev.get(`/api/permits/${id}`)).json;
  assert.equal(d.checklist[0].text, PERMIT_TYPES.altura.checklist[0].text);
  assert.equal(d.checklist[0].required, true);
  assert.deepEqual(d.sections, []);
  assert.equal((await prev.get(`/api/reports/permiso/${id}`)).status, 200);
});
