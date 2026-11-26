import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { GUIDES, buildGuidedAst, parseGuideAi, suggestFor } from '../server/lib/ast-guide.js';

const guide = GUIDES.alumbrado;
const allYes = Object.fromEntries(guide.checks.map((c) => [c.id, 'si']));
const answers = (over = {}) => {
  const sug = suggestFor(guide, { types: ['mantencion'], conditions: ['nocturno', 'mt'] });
  return {
    address: 'Av. Carrascal 4567, Quinta Normal', types: ['mantencion'], conditions: ['nocturno', 'mt'], fields: { ot: 'OT-1234', poste: 'P-4521', patente: 'ABCD12', otro: 'x' }, shift: 'noche', weather: ['Despejado', 'Granizo'],
    risks: sug.risks.map((id) => ({ id, measures: guide.risks.find((r) => r.id === id).measures })), epp: sug.epp, checks: allYes,
    steps: sug.steps.map((s) => ({ text: s.text, risk_id: s.risk, risk: guide.risks.find((r) => r.id === s.risk).label, control: s.control })), ...over,
  };
};

test('la guía propone riesgos, pasos y EPP según el trabajo y las condiciones', () => {
  const s = suggestFor(guide, { types: ['mantencion'], conditions: ['nocturno', 'tormenta'] });
  assert.ok(['electrico', 'altura', 'volcamiento', 'atropello', 'caida_objetos', 'fatiga'].every((id) => s.risks.includes(id)));
  assert.equal(s.steps.length, 4);
  assert.ok(s.epp.includes('Arnés de cuerpo completo + estrobo') && s.epp.includes('Guantes dieléctricos (1000 V)'));
  assert.equal(s.stop, true);
  // Cada riesgo y paso de la guía apunta a algo que existe.
  const ids = new Set(guide.risks.map((r) => r.id));
  for (const t of guide.types) { assert.ok(t.risks.every((id) => ids.has(id)), t.id); assert.ok(t.steps.every((x) => ids.has(x.risk)), t.id); }
  for (const c of guide.conditions) assert.ok(c.risks.every((id) => ids.has(id)), c.id);
  for (const r of guide.risks) assert.ok(r.epp.every((e) => guide.epp.includes(e)), r.id);
});

test('arma la AST completa desde lo marcado y la detiene con un «No»', () => {
  const ok = buildGuidedAst(guide, answers(), { emitter: 'J. Muñoz' });
  assert.equal(ok.ast.routine, true);
  assert.equal(ok.topic, 'Mantención / recambio de luminaria');
  assert.match(ok.ast.description, /Av\. Carrascal 4567.*Poste \/ luminaria P-4521.*OT OT-1234.*Turno noche, clima despejado.*red de media tensión/);
  assert.equal(ok.ast.steps[0].rows.length, 6);
  assert.match(ok.ast.steps[0].rows[0].hazard, /\(MR-001 [A-Z]\d\)/);
  assert.ok(ok.ast.steps.every((s) => s.rows.every((r) => r.hazard && r.risk && r.control && r.responsible === 'J. Muñoz')));
  assert.deepEqual(ok.guide.weather, ['Despejado']);
  assert.equal(ok.guide.fields.length, 3);

  const stop = buildGuidedAst(guide, answers({ checks: { ...allYes, c5: 'no' }, stop: { motives: ['Sin bloqueo / sin verificar tensión'], note: 'Detector sin batería' } }), { emitter: 'J. Muñoz' });
  assert.equal(stop.ast.routine, false);
  assert.equal(stop.stopped, true);
  assert.equal(stop.failed.length, 1);
  assert.throws(() => buildGuidedAst(guide, answers({ checks: { ...allYes, c5: 'no' } }), { emitter: 'x' }), /motivo de la detención/);
  assert.throws(() => buildGuidedAst(guide, answers({ checks: { c1: 'si' } }), { emitter: 'x' }), /Responde todas/);
  assert.throws(() => buildGuidedAst(guide, answers({ risks: [{ id: 'electrico', measures: ['inventada'] }] }), { emitter: 'x' }), /al menos una medida/);
  assert.throws(() => buildGuidedAst(guide, answers({ types: ['otro'] }), { emitter: 'x' }), /Describe el otro trabajo/);
  assert.equal(buildGuidedAst(guide, answers({ types: ['otro'], other: 'Retiro de pasacalle navideño' }), { emitter: 'x' }).ast.routine, false);
});

test('la respuesta de la IA se filtra contra el catálogo', () => {
  const p = parseGuideAi(guide, 'ok {"risks":["uv","inventado"],"extra_measures":{"atropello":["Cerrar la pista con el camión","Paletero","a","b"],"zzz":["x"]},"steps":[{"text":"Subir","risk_id":"altura","risk":"Caer","control":"Arnés"},{"text":"x"}],"alerts":["DETENERSE: viento","b","c","d"]}');
  assert.deepEqual(p.risks, ['uv']);
  assert.deepEqual(p.extra_measures, { atropello: ['Cerrar la pista con el camión'] });
  assert.equal(p.steps.length, 1);
  assert.equal(p.alerts.length, 3);
  assert.equal(parseGuideAi(guide, 'no es json'), null);
});

let app; let admin; let sup;
before(async () => { app = await startServer(); admin = await app.client('admin@demo.hseq.cl'); sup = await app.client('munoz@demo.hseq.cl'); });
after(() => app.close());

test('con la guía activa, la AST guiada se emite, queda vigente y guarda lo marcado', async () => {
  const none = await sup.post('/api/ast/guide/assist', { types: ['mantencion'] });
  assert.equal(none.status, 404);
  const cur = (await admin.get('/api/ast/template')).json.template;
  const put = await admin.put('/api/form-custom/ast', { ...cur, guide: 'alumbrado' });
  assert.equal(put.status, 200, put.text);
  const meta = (await sup.get('/api/ast/template')).json;
  assert.equal(meta.guide.key, 'alumbrado');
  const help = await sup.post('/api/ast/guide/assist', { types: ['mantencion'], conditions: ['calor'], risks: ['electrico'] });
  assert.equal(help.status, 200, help.text);
  assert.equal(help.json.source, 'reglas');
  assert.ok(help.json.risks.includes('uv') && !help.json.risks.includes('electrico'));

  const site = app.db.prepare('SELECT id FROM sites LIMIT 1').get().id;
  const worker = app.db.prepare('SELECT id FROM workers WHERE active = 1 LIMIT 1').get().id;
  const post = (g) => sup.post('/api/charlas', { id: randomUUID(), site_id: site, kind: 'ast', performed_at: new Date().toISOString(), attendees: [{ worker_id: worker, signature: demoSignature('X') }], ast: { guide: g } });
  const r = await post(answers());
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.status, 'vigente');
  const det = (await sup.get(`/api/charlas/${r.json.id}`)).json;
  assert.equal(det.topic, 'Mantención / recambio de luminaria');
  assert.equal(det.ast.guide.checks.length, 9);
  assert.equal(det.ast.guide.risks.length, 6);
  const pdf = await sup.get(`/api/reports/ast/${r.json.id}`);
  assert.equal(pdf.status, 200);
  assert.match(pdf.text, /Verificación antes de iniciar/);

  const stop = await post(answers({ checks: { ...allYes, c7: 'no' }, stop: { motives: ['Clima adverso'], note: '' } }));
  assert.equal(stop.status, 201, stop.text);
  assert.equal(stop.json.status, 'pendiente_autorizacion');
  const bad = await post(answers({ address: '' }));
  assert.equal(bad.status, 400);
});
