import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fieldReady, startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { PERMIT_TYPES } from '../server/lib/permits.js';

let app; let prev; let sup; let sites; let workers; let tpl;
before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
  workers = (await prev.get('/api/workers')).json.workers;
  await fieldReady(sup, sites[0].id, workers.map((w) => w.id));
  tpl = (await sup.get('/api/templates')).json.templates.find((t) => t.items.length && !(t.fields ?? []).length) ?? (await sup.get('/api/templates')).json.templates[0];
});
after(() => app.close());

const inH = (h) => new Date(Date.now() + h * 3600000).toISOString();
const okWorker = () => workers.find((w) => w.docs.every((d) => d.light === 'verde'));
const permit = () => ({ id: randomUUID(), site_id: sites[0].id, type: 'caliente', description: 'Soldadura de soportes', starts_at: inH(0), ends_at: inH(8),
  checklist: Object.fromEntries(PERMIT_TYPES.caliente.checklist.map((c) => [c.id, 'si'])), workers: [{ worker_id: okWorker().id, signature: demoSignature(1) }] });

test('sin los checklists del día exigidos no se solicita el permiso; hechos, sí', async () => {
  const r = await prev.put('/api/form-custom/permit-checklists', { template_ids: [tpl.id, 'no-existe'] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.rules.templates.map((t) => t.id), [tpl.id]);
  let res = await sup.post('/api/permits', permit());
  assert.equal(res.status, 409);
  assert.match(res.json.error, /Falta el checklist de hoy/);
  const answers = tpl.items.map((it) => ({ item_id: it.id, result: 'cumple' }));
  const ins = await sup.post('/api/inspections', { id: randomUUID(), site_id: sites[0].id, template_id: tpl.id, answers });
  assert.equal(ins.status, 201, ins.text);
  const opts = await sup.get(`/api/permits/ast-options?site=${sites[0].id}`);
  assert.equal(opts.json.checklists.ok, true);
  res = await sup.post('/api/permits', permit());
  assert.equal(res.status, 201, res.text);
});

test('un tipo de permiso exige su checklist 1 vez a la semana (el de hace 3 días sirve, en cualquier obra)', async () => {
  await prev.put('/api/form-custom/permit-checklists', { template_ids: [] });
  const tpl2 = (await sup.get('/api/templates')).json.templates.find((t) => t.id !== tpl.id && t.items.length && !(t.fields ?? []).length);
  const base = PERMIT_TYPES.caliente;
  const r = await prev.put('/api/form-custom/permits/caliente', { name: base.name, checklist: base.checklist, checklists: [{ template_id: tpl2.id, days: 7 }] });
  assert.equal(r.status, 200, r.text);
  const fc = await prev.get('/api/form-custom');
  assert.deepEqual(fc.json.permits.find((p) => p.key === 'caliente').checklists, [{ template_id: tpl2.id, days: 7 }]);
  let res = await sup.post('/api/permits', permit());
  assert.equal(res.status, 409);
  assert.match(res.json.error, /Falta el checklist de la semana/);
  const answers = tpl2.items.map((it) => ({ item_id: it.id, result: 'cumple' }));
  const other = sites[1] ?? sites[0];
  const ins = await sup.post('/api/inspections', { id: randomUUID(), site_id: other.id, template_id: tpl2.id, answers, performed_at: new Date(Date.now() - 3 * 86400000).toISOString() });
  assert.equal(ins.status, 201, ins.text);
  res = await sup.post('/api/permits', permit());
  assert.equal(res.status, 201, res.text);
  await prev.put('/api/form-custom/permits/caliente', { reset: true });
});

test('un técnico de terreno sin acceso a Personas ve la lista de trabajadores para elegir su cuadrilla, sin RUT ni documentos', async () => {
  const { db } = app;
  const org = db.prepare('SELECT org_id FROM users WHERE email = ?').get('munoz@demo.hseq.cl').org_id;
  const id = randomUUID();
  db.prepare("INSERT INTO job_profiles (id, org_id, name, description, perms_json, base_role, std_perms) VALUES (?,?,?,?,?,?,0)")
    .run(id, org, 'MAESTRO ELECTRICO TEST', '', JSON.stringify(['dashboard.read', 'charlas.read', 'charlas.write']), 'supervisor');
  db.prepare('UPDATE users SET cargo_id = ? WHERE email = ?').run(id, 'rojas@demo.hseq.cl');
  const tec = await app.client('rojas@demo.hseq.cl');
  const r = await tec.get('/api/workers');
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.workers.length > 0);
  assert.equal(r.json.workers[0].rut, undefined);
  assert.equal(r.json.workers[0].docs, undefined);
  assert.ok(r.json.workers[0].worst);
  assert.equal((await tec.get(`/api/workers/${r.json.workers[0].id}`)).status, 403);
});
