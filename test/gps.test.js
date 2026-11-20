import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startServer, fieldReady } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { gpsBlock, gpsOverview, project, readGps, tileOf, toDms } from '../server/lib/gps-block.js';
import { todayISO } from '../server/lib/rules.js';
import { PERMIT_TYPES } from '../server/lib/permits.js';

let app;
let prev;
let sup;
let sites;
let workers;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
  workers = (await prev.get('/api/workers')).json.workers;
});
after(() => app.close());

const site = () => sites.find((s) => s.active);
const GPS = { lat: -33.437777, lon: -70.650481, accuracy: 12, gps_at: new Date().toISOString() };
const SIG = demoSignature(3);

test('gpsBlock: teselas a zoom 16, pin centrado, coordenadas en decimal y DMS, enlace y atribución', () => {
  // Plaza de Armas de Santiago → tesela x=19906, y=39233 a zoom 16 (fórmula "slippy map" de OSM).
  const t = tileOf(-33.437777, -70.650481, 16);
  assert.deepEqual(t, { x: 19906, y: 39233 });
  assert.deepEqual(tileOf(0, 0, 16), { x: 32768, y: 32768 });
  assert.deepEqual(tileOf(51.5074, -0.1278, 16), { x: 32744, y: 21792 });
  const p = project(0, 0, 1);
  assert.deepEqual(p, { x: 256, y: 256 });
  assert.equal(toDms(-33.437777, -70.650481), '33°26\'16.0"S 70°39\'01.7"O');

  const html = gpsBlock({ lat: -33.437777, lon: -70.650481, accuracy: 12, at: '2026-10-16T13:00:00.000Z', label: 'Ubicación' });
  const tiles = [...html.matchAll(/src="\/api\/tiles\/16\/(\d+)\/(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(tiles.length >= 2 && tiles.length <= 6, `teselas: ${tiles.length}`);
  assert.ok(tiles.some(([x, y]) => x === 19906 && y === 39233), 'incluye la tesela del punto');
  // La tesela del punto queda desplazada de modo que el punto cae al centro de la caja de 360×200.
  const px = project(-33.437777, -70.650481, 16);
  const left = Math.round(19906 * 256 - (px.x - 180));
  const top = Math.round(39233 * 256 - (px.y - 100));
  assert.ok(html.includes(`src="/api/tiles/16/19906/39233" alt="" width="256" height="256" loading="eager" style="left:${left}px;top:${top}px"`));
  assert.match(html, /class="gps-pin" style="left:168px;top:66px"/);
  assert.match(html, /class="gps-acc"/);
  assert.match(html, /-33\.437777, -70\.650481/);
  assert.match(html, /33°26&#39;16\.0&quot;S 70°39&#39;01\.7&quot;O/);
  assert.match(html, /href="https:\/\/www\.google\.com\/maps\?q=-33\.437777,-70\.650481"/);
  assert.match(html, /© OpenStreetMap/);
  assert.match(html, /±12 m/);

  assert.match(gpsBlock({ lat: null, lon: null }), /Sin ubicación GPS registrada/);
  const text = gpsBlock({ lat: -33.4, lon: -70.6, tiles: false });
  assert.doesNotMatch(text, /\/api\/tiles/);
  assert.match(text, /Abrir en Google Maps/);
  const ov = gpsOverview([{ lat: -33.43, lon: -70.65, n: 1 }, { lat: -33.44, lon: -70.66, n: 2 }, { lat: null, lon: null, n: 3 }]);
  assert.equal((ov.match(/class="gps-num"/g) ?? []).length, 2);
  assert.equal(gpsOverview([{ lat: null, lon: null, n: 1 }]), '');
});

test('readGps: valida rangos y descarta precisión u hora dudosas sin rechazar', () => {
  const now = new Date('2026-10-16T12:00:00Z');
  assert.deepEqual(readGps({}, now), { lat: null, lon: null, accuracy: null, at: null });
  assert.deepEqual(readGps({ lat: '-33,5', lon: -70.1234567, accuracy: 8.26, gps_at: '2026-10-16T11:59:00Z' }, now), { lat: -33.5, lon: -70.123457, accuracy: 8.3, at: '2026-10-16T11:59:00.000Z' });
  assert.equal(readGps({ lat: 1, lon: 2, accuracy: -5, gps_at: '2027-01-01T00:00:00Z' }, now).accuracy, null);
  assert.equal(readGps({ lat: 1, lon: 2, gps_at: '2027-01-01T00:00:00Z' }, now).at, null);
  for (const bad of [{ lat: 91, lon: 0 }, { lat: 0, lon: -181 }, { lat: 'x', lon: 0 }, { lat: 10 }, { lon: 10 }, { lat: true, lon: 0 }]) {
    assert.throws(() => readGps(bad, now), (err) => err.status === 400, JSON.stringify(bad));
  }
});

test('charla con GPS: se guarda, se devuelve y sale en el registro imprimible', async () => {
  const body = {
    id: randomUUID(), site_id: site().id, kind: 'charla5', topic: 'Charla con GPS', performed_at: new Date().toISOString(),
    attendees: [{ worker_id: workers[0].id, signature: SIG }], ...GPS,
  };
  const res = await sup.post('/api/charlas', body);
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const c = (await sup.get(`/api/charlas/${body.id}`)).json;
  assert.equal(c.lat, GPS.lat);
  assert.equal(c.lon, GPS.lon);
  assert.equal(c.gps_accuracy, 12);
  assert.equal(c.gps_at, GPS.gps_at);
  assert.ok((await sup.get('/api/charlas')).json.charlas.some((x) => x.id === body.id && x.lat === GPS.lat));
  const report = await sup.get(`/api/reports/charla/${body.id}`);
  assert.equal(report.status, 200);
  assert.match(report.text, /src="\/api\/tiles\/16\/19906\/39233"/);
  assert.match(report.text, /google\.com\/maps\?q=-33\.437777,-70\.650481/);

  // Sin GPS se guarda igual y el registro lo dice.
  const plain = { ...body, id: randomUUID(), lat: undefined, lon: undefined, accuracy: undefined, gps_at: undefined };
  assert.equal((await sup.post('/api/charlas', plain)).status, 201);
  assert.match((await sup.get(`/api/reports/charla/${plain.id}`)).text, /Sin ubicación GPS registrada/);

  // Coordenadas inválidas: 400 y no se guarda nada.
  const bad = { ...body, id: randomUUID(), lat: 120 };
  assert.equal((await sup.post('/api/charlas', bad)).status, 400);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM charlas WHERE id = ?').get(bad.id).n, 0);
  assert.equal((await sup.post('/api/charlas', { ...body, id: randomUUID(), lat: -33, lon: undefined })).status, 400);
});

test('inspección con GPS: queda en la inspección y en sus hallazgos; registro imprimible con mapa', async () => {
  const { templates } = (await sup.get('/api/templates')).json;
  const t = templates[0];
  const answers = t.items.map((it, i) => (i === 0 ? { item_id: it.id, result: 'no_cumple', note: 'Baranda suelta' } : { item_id: it.id, result: 'cumple' }));
  const id = randomUUID();
  const res = await sup.post('/api/inspections', { id, site_id: site().id, template_id: t.id, answers, ...GPS });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const insp = (await sup.get(`/api/inspections/${id}`)).json;
  assert.equal(insp.lat, GPS.lat);
  assert.equal(insp.gps_accuracy, 12);
  const f = app.db.prepare('SELECT lat, lon, gps_accuracy, gps_at FROM findings WHERE inspection_id = ?').get(id);
  assert.deepEqual({ ...f }, { lat: GPS.lat, lon: GPS.lon, gps_accuracy: 12, gps_at: GPS.gps_at });
  const report = await sup.get(`/api/reports/inspeccion/${id}`);
  assert.equal(report.status, 200);
  assert.match(report.text, /Registro de inspección/);
  assert.match(report.text, /Baranda suelta/);
  assert.match(report.text, /\/api\/tiles\/16\//);

  // Programada y completada después: el GPS llega con el envío de respuestas.
  const plan = await prev.post('/api/inspections', { id: randomUUID(), site_id: site().id, template_id: t.id, scheduled_for: todayISO() });
  assert.equal(plan.status, 201);
  assert.equal((await prev.post(`/api/inspections/${plan.json.id}/complete`, { answers, lat: 95, lon: 0 })).status, 400);
  assert.equal((await prev.post(`/api/inspections/${plan.json.id}/complete`, { answers, lat: -23.6, lon: -70.4 })).status, 200);
  assert.equal(app.db.prepare('SELECT lat FROM inspections WHERE id = ?').get(plan.json.id).lat, -23.6);
  assert.equal((await prev.get(`/api/reports/inspeccion/${plan.json.id}`)).status, 200);
  const pending = await prev.post('/api/inspections', { id: randomUUID(), site_id: site().id, template_id: t.id, scheduled_for: todayISO() });
  assert.equal((await prev.get(`/api/reports/inspeccion/${pending.json.id}`)).status, 409);
});

test('entrega de EPP con GPS: se guarda, se devuelve y el registro muestra mapa y coordenadas', async () => {
  const w = workers[1];
  const item = app.db.prepare('SELECT id FROM epp_items LIMIT 1').get();
  const res = await prev.post(`/api/workers/${w.id}/epp`, { item_id: item.id, quantity: 1, signature: SIG, ...GPS });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const detail = (await prev.get(`/api/workers/${w.id}`)).json;
  const e = detail.epp.find((x) => x.id === res.json.id);
  assert.equal(e.lat, GPS.lat);
  assert.equal(e.gps_accuracy, 12);
  assert.equal((await prev.post(`/api/workers/${w.id}/epp`, { item_id: item.id, signature: SIG, lat: 0, lon: 200 })).status, 400);
  const report = await prev.get(`/api/reports/epp/${w.id}`);
  assert.match(report.text, /class="gps-num"/);
  assert.match(report.text, /Ver en Google Maps/);
});

test('hallazgo, accidente y permiso guardan precisión y hora; sus informes muestran la ubicación', async () => {
  const fid = randomUUID();
  assert.equal((await sup.post('/api/findings', { id: fid, site_id: site().id, description: 'Cable expuesto', severity: 'grave', ...GPS })).status, 201);
  const f = (await sup.get(`/api/findings/${fid}`)).json;
  assert.equal(f.gps_accuracy, 12);
  assert.equal(f.gps_at, GPS.gps_at);
  assert.equal((await sup.post('/api/findings', { id: randomUUID(), site_id: site().id, description: 'X', severity: 'leve', lat: -91, lon: 0 })).status, 400);
  const list = await prev.get(`/api/reports/findings?site=${site().id}`);
  assert.match(list.text, /Ubicación de los hallazgos/);
  assert.match(list.text, /-33\.437777, -70\.650481/);

  const aid = randomUUID();
  const acc = await prev.post('/api/accidents', { id: aid, site_id: site().id, kind: 'incidente', occurred_at: new Date(Date.now() - 60000).toISOString(), description: 'Caída de material sin lesionados', ...GPS });
  assert.equal(acc.status, 201, JSON.stringify(acc.json));
  const ar = await prev.get(`/api/reports/accidente/${aid}`);
  assert.match(ar.text, /GPS al registrar el evento/);
  assert.match(ar.text, /\/api\/tiles\/16\/19906\/39233/);

  const okWorker = workers.find((w) => w.docs.every((d) => d.light === 'verde'));
  const permit = {
    id: randomUUID(), site_id: sites[0].id, type: 'caliente', description: 'Soldadura con GPS', starts_at: new Date().toISOString(), ends_at: new Date(Date.now() + 4 * 3600000).toISOString(),
    checklist: Object.fromEntries(PERMIT_TYPES.caliente.checklist.map((c) => [c.id, 'si'])), workers: [{ worker_id: okWorker.id, signature: SIG }],
  };
  assert.equal((await sup.post('/api/permits', { ...permit, lat: 0, lon: 999 })).status, 400);
  await fieldReady(sup, sites[0].id, [okWorker.id]);
  const pt = await sup.post('/api/permits', { ...permit, ...GPS });
  assert.equal(pt.status, 201, JSON.stringify(pt.json));
  const pd = (await sup.get(`/api/permits/${permit.id}`)).json;
  assert.equal(pd.lat, GPS.lat);
  assert.equal(pd.gps_accuracy, 12);
  const pr = await prev.get(`/api/reports/permiso/${permit.id}`);
  assert.match(pr.text, /GPS al solicitar el permiso/);
  assert.match(pr.text, /\/api\/tiles\/16\//);
});

test('visita del asesor: acta con mapa; informe mensual con mapa general y versión de correo sin teselas', async () => {
  const siteId = site().id;
  const today = app.db.prepare("SELECT date('now') AS d").get().d;
  const v = await prev.post('/api/advisor/visits', { site_id: siteId, visit_date: today, activities: 'Inspección con GPS', ...GPS });
  assert.equal(v.status, 201, JSON.stringify(v.json));
  assert.equal((await prev.post('/api/advisor/visits', { site_id: siteId, activities: 'X', lat: 'abc', lon: 1 })).status, 400);
  const visits = (await prev.get(`/api/advisor/visits?site=${siteId}`)).json.visits;
  assert.equal(visits.find((x) => x.id === v.json.id).lat, GPS.lat);
  const acta = await prev.get(`/api/advisor/visits/${v.json.id}/acta`);
  assert.match(acta.text, /GPS al registrar la visita/);
  assert.match(acta.text, /\/api\/tiles\/16\/19906\/39233/);
  const monthly = await prev.get(`/api/advisor/report?site=${siteId}&month=${today.slice(0, 7)}`);
  assert.match(monthly.text, /Ubicación de las visitas del mes/);
  assert.match(monthly.text, /class="gps-num"/);
  const { monthlyReportHtml } = await import('../server/lib/advisor.js');
  const orgId = app.db.prepare('SELECT org_id FROM sites WHERE id = ?').get(siteId).org_id;
  const mail = monthlyReportHtml(app.db, orgId, siteId, today.slice(0, 7), today, { forEmail: true });
  assert.doesNotMatch(mail.body, /\/api\/tiles/);
  assert.match(mail.body, /google\.com\/maps\?q=-33\.437777,-70\.650481/);
});

test('simulacro registrado en terreno: guarda GPS, editarlo sin ubicación la conserva, y sale en el registro', async () => {
  const s = site();
  const today = todayISO();
  const r = await sup.post(`/api/emergency/sites/${s.id}/drills`, { status: 'realizado', kind: 'terreno', held_on: today, ...GPS });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal((await sup.put(`/api/emergency/drills/${r.json.id}`, { participants: 20 })).status, 200);
  const row = app.db.prepare('SELECT lat, lon, gps_accuracy FROM emergency_drills WHERE id = ?').get(r.json.id);
  assert.deepEqual({ ...row }, { lat: GPS.lat, lon: GPS.lon, gps_accuracy: 12 });
  assert.equal((await sup.post(`/api/emergency/sites/${s.id}/drills`, { status: 'realizado', held_on: today, lat: 100, lon: 0 })).status, 400);
  const print = await sup.get(`/api/emergency/drills/${r.json.id}/print`);
  assert.match(print.text, /GPS al registrar el simulacro/);
  assert.match(print.text, /\/api\/tiles\/16\/19906\/39233/);
});

test('las teselas del mapa piden sesión iniciada', async () => {
  const anon = await app.client();
  assert.equal((await anon.get('/api/tiles/16/19906/39233')).status, 401);
});
