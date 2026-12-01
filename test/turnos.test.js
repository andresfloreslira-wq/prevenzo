import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { patternDays, shiftTimes } from '../server/lib/turnos.js';
import { fieldControl } from '../server/lib/ast.js';

let app; let prev; let worker; let site;
before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  worker = app.db.prepare('SELECT id, rut, org_id FROM workers WHERE active = 1 LIMIT 1').get();
  site = app.db.prepare('SELECT id, name FROM sites WHERE org_id = ? AND active = 1 LIMIT 1').get(worker.org_id);
});
after(() => app.close());

test('patrón 4x4 y turno de noche que termina al día siguiente', () => {
  assert.deepEqual(patternDays('2026-12-01', '2026-12-10', 4, 4), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-09', '2026-12-10']);
  const t = shiftTimes('2026-12-01', '20:00', '08:00');
  assert.equal(t.hours, 12);
  assert.ok(t.ends_at > t.starts_at);
});

test('agregar, patrón, planilla y cruces', async () => {
  let r = await prev.post('/api/turnos', { worker_ids: [worker.id], site_id: site.id, day: '2026-12-01', start: '20:00', end: '08:00' });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.created, 1);
  r = await prev.post('/api/turnos/patron', { worker_ids: [worker.id], site_id: site.id, from: '2026-12-01', until: '2026-12-16', on: 4, off: 4, start: '20:00', end: '08:00' });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.json.created, 7); // 8 días de trabajo, el 1 ya estaba
  assert.equal(r.json.skipped_total, 1);
  const csv = `RUT;Fecha;Inicio;Término;Obra\n${worker.rut};20-12-2026;20:00;08:00;${site.name}\n11.111.111-1;20-12-2026;20:00;08:00;\n${worker.rut};xx;20:00;08:00;\n`;
  r = await prev.post('/api/turnos/importar', { csv });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.created, 1);
  assert.equal(r.json.skipped_total, 2);
  r = await prev.get('/api/turnos?week=2026-12-02');
  assert.equal(r.json.week, '2026-11-30');
  assert.ok(r.json.shifts.length >= 4);
});

test('el control diario avisa si alguien en turno no tiene charla ni AST', () => {
  const panel = fieldControl(app.db, worker.org_id, { dateISO: '2026-12-02', now: new Date('2026-12-05T12:00:00Z') });
  const s = panel.sites.find((x) => x.site_id === site.id);
  assert.ok(s.workers.some((w) => w.worker_id === worker.id && w.on_shift));
  assert.ok(s.alerts.some((a) => a.kind === 'turno'));
});
