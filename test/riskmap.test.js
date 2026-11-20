import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { openDb } from '../server/db.js';
import { buildZones, lastMonths } from '../server/routes/riskmap.js';
import { toXlsx } from '../server/lib/xlsx.js';

let app;
let prev;
let sup;
let mandante;
let sites;

before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  mandante = await app.client('mandante@demo.hseq.cl');
  sites = (await prev.get('/api/sites')).json.sites;
});
after(() => app.close());

const png = () => demoSignature(4); // data URL de un PNG válido
const planta = () => sites.find((s) => s.name.startsWith('Planta'));

// Lee los archivos de un ZIP (solo entradas deflate, como las que genera toXlsx).
function unzip(buf) {
  const out = {};
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString('utf8');
    const data = buf.subarray(i + 30 + nameLen + extra, i + 30 + nameLen + extra + size);
    out[name] = zlib.inflateRawSync(data).toString('utf8');
    i += 30 + nameLen + extra + size;
  }
  return out;
}

test('meses del período y agrupación por zona con tendencia', () => {
  assert.deepEqual(lastMonths('2026-01-15', 3), ['2025-11', '2025-12', '2026-01']);
  const months = ['2026-09', '2026-10'];
  const zones = buildZones([
    { area: 'Molienda', severity: 'critico', status: 'abierto', lat: -23, lon: -70, created_local: '2026-09-02' },
    { area: 'Molienda', severity: 'leve', status: 'cerrado', lat: -23.002, lon: -70.002, created_local: '2026-09-20' },
    { area: 'Taller', severity: 'grave', status: 'abierto', lat: null, lon: null, created_local: '2026-10-01' },
    { area: ' ', severity: 'leve', status: 'abierto', lat: null, lon: null, created_local: '2026-10-01' },
  ], months);
  const mol = zones.find((z) => z.area === 'Molienda');
  assert.equal(zones[0].area, 'Molienda'); // mayor puntaje: 3 + 1
  assert.equal(mol.score, 4);
  assert.equal(mol.open, 1);
  assert.equal(mol.critical, 1);
  assert.equal(mol.lat, -23.001);
  assert.equal(mol.trend, -2);
  assert.equal(zones.find((z) => z.area === 'Taller').lat, null);
  assert.ok(zones.some((z) => z.area === 'Sin zona'));
});

test('mapa de riesgo: zonas, pines con foto y GPS, comparación mensual', async () => {
  const res = await prev.get(`/api/riskmap?site=${planta().id}&months=6`);
  assert.equal(res.status, 200);
  const d = res.json;
  assert.equal(d.months.length, 6);
  assert.equal(d.center.lat, planta().lat);
  assert.equal(d.zones[0].area, 'Molienda'); // el historial concentra el riesgo en Molienda
  assert.ok(d.zones.every((z) => Object.keys(z.by_month).length === 6));
  const withPhoto = d.findings.filter((f) => f.photo);
  assert.ok(withPhoto.length > 10);
  const p = withPhoto[0].photo;
  assert.ok(p.url.startsWith('/api/files/'));
  assert.ok(p.taken_at && p.taken_by_name);
  assert.equal(typeof p.lat, 'number');
  assert.ok(d.findings.every((f) => f.site_id === planta().id));
  assert.equal(d.unlocated, 0);
  // La foto se puede abrir.
  assert.equal((await prev.get(p.url)).status, 200);
});

test('mapa de riesgo: filtros y validaciones', async () => {
  const open = (await prev.get('/api/riskmap?status=abiertos')).json;
  assert.ok(open.findings.length > 0);
  assert.ok(open.findings.every((f) => f.status !== 'cerrado'));
  const crit = (await prev.get('/api/riskmap?severity=critico&months=12')).json;
  assert.ok(crit.findings.every((f) => f.severity === 'critico'));
  assert.equal((await prev.get('/api/riskmap?months=7')).status, 400);
  assert.equal((await prev.get('/api/riskmap?severity=extrema')).status, 400);
  const one = (await prev.get('/api/riskmap?months=1')).json;
  assert.equal(one.months.length, 1);
  assert.ok(one.findings.length < (await prev.get('/api/riskmap?months=12')).json.findings.length);
});

test('mapa de riesgo: el mandante solo ve sus obras', async () => {
  const d = (await mandante.get('/api/riskmap?months=12')).json;
  const allowed = (await mandante.get('/api/sites')).json.sites.map((s) => s.id);
  assert.equal(allowed.length, 1);
  assert.ok(d.findings.length > 0);
  assert.ok(d.findings.every((f) => allowed.includes(f.site_id)));
  assert.equal(d.sites.length, 1);
  const other = sites.find((s) => !allowed.includes(s.id));
  assert.equal((await mandante.get(`/api/riskmap?site=${other.id}`)).status, 404);
});

test('cada foto guarda fecha, hora, autor y GPS', async () => {
  const takenAt = new Date(Date.now() - 3600000).toISOString();
  const body = {
    id: randomUUID(), site_id: planta().id, description: 'Foto con metadatos', area: 'Taller', severity: 'grave', lat: -23.7, lon: -70.3,
    photos: [{ data: png(), lat: -23.75, lon: -70.31, taken_at: takenAt }, png()],
  };
  assert.equal((await sup.post('/api/findings', body)).status, 201);
  const f = (await sup.get(`/api/findings/${body.id}`)).json;
  assert.equal(f.media.length, 2);
  const [a, b] = f.media;
  assert.equal(a.lat, -23.75);
  assert.equal(a.taken_at, takenAt);
  assert.equal(a.taken_by_name, 'J. Muñoz');
  // Sin GPS propio, la foto hereda la ubicación del hallazgo y la hora de recepción.
  assert.equal(b.lat, -23.7);
  assert.ok(b.taken_at);
  // Una hora futura o muy antigua no se acepta: se usa la de recepción.
  const later = { ...body, id: randomUUID(), photos: [{ data: png(), taken_at: '2001-01-01T00:00:00Z' }] };
  await sup.post('/api/findings', later);
  const g = (await sup.get(`/api/findings/${later.id}`)).json;
  assert.notEqual(g.media[0].taken_at.slice(0, 4), '2001');
  // Coordenadas inválidas se rechazan.
  const bad = { ...body, id: randomUUID(), photos: [{ data: png(), lat: 200, lon: 0 }] };
  assert.equal((await sup.post('/api/findings', bad)).status, 400);
});

test('los hallazgos de una inspección guardan GPS y zona', async () => {
  const { templates } = (await sup.get('/api/templates')).json;
  const t = templates[0];
  const answers = t.items.map((it, i) => (i === 0
    ? { item_id: it.id, result: 'no_cumple', note: 'Detalle', area: 'Molienda', photos: [{ data: png(), lat: -23.7561, lon: -70.3088 }] }
    : { item_id: it.id, result: 'cumple' }));
  const res = await sup.post('/api/inspections', { id: randomUUID(), site_id: planta().id, template_id: t.id, answers, lat: -23.7562, lon: -70.3089 });
  assert.equal(res.status, 201);
  const row = app.db.prepare("SELECT * FROM findings WHERE inspection_id = ? ").get(res.json.id);
  assert.equal(row.area, 'Molienda');
  assert.equal(row.lat, -23.7562);
  const media = app.db.prepare('SELECT * FROM finding_media WHERE finding_id = ?').get(row.id);
  assert.equal(media.lat, -23.7561);
  const badPos = await sup.post('/api/inspections', { id: randomUUID(), site_id: planta().id, template_id: t.id, answers, lat: 'x', lon: 5 });
  assert.equal(badPos.status, 400);
});

test('ubicación de la obra: se guarda, se valida y se puede quitar', async () => {
  const site = sites[2];
  assert.equal((await prev.patch(`/api/sites/${site.id}`, { lat: -28.5, lon: -70.7 })).status, 200);
  let s = (await prev.get('/api/sites')).json.sites.find((x) => x.id === site.id);
  assert.equal(s.lat, -28.5);
  assert.equal((await prev.patch(`/api/sites/${site.id}`, { lat: 95, lon: 0 })).status, 400);
  assert.equal((await prev.patch(`/api/sites/${site.id}`, { name: site.name })).status, 200);
  s = (await prev.get('/api/sites')).json.sites.find((x) => x.id === site.id);
  assert.equal(s.lat, -28.5); // cambiar otro dato no borra la ubicación
  assert.equal((await prev.patch(`/api/sites/${site.id}`, { lat: null, lon: null })).status, 200);
  s = (await prev.get('/api/sites')).json.sites.find((x) => x.id === site.id);
  assert.equal(s.lat, null);
  assert.equal((await sup.patch(`/api/sites/${site.id}`, { lat: 1, lon: 1 })).status, 403);
});

test('zonas sugeridas para los formularios', async () => {
  const { areas } = (await prev.get('/api/areas')).json;
  assert.equal(areas[0], 'Molienda');
});

test('Excel nativo: hallazgos, nómina, mensual y riesgo', async () => {
  for (const [url, needle] of [
    ['/api/reports/findings?format=xlsx', 'Andamio sin barandas'],
    ['/api/reports/nomina?format=xlsx', 'Luis Contreras'],
    ['/api/reports/mensual?format=xlsx', 'Hallazgos abiertos'],
    ['/api/reports/riesgo', 'Molienda'],
  ]) {
    const res = await fetch(app.base + url, { headers: { Cookie: (await loginCookie()) } });
    assert.equal(res.status, 200, url);
    assert.match(res.headers.get('content-type'), /spreadsheetml/);
    assert.match(res.headers.get('content-disposition'), /\.xlsx"/);
    const files = unzip(Buffer.from(await res.arrayBuffer()));
    assert.ok(files['[Content_Types].xml'] && files['xl/workbook.xml'] && files['xl/styles.xml']);
    assert.ok(files['xl/worksheets/sheet1.xml'].includes(needle), url);
  }
  // El CSV sigue disponible.
  const csv = await prev.get('/api/reports/findings?format=csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
});

test('Excel: escapa texto y no interpreta fórmulas', () => {
  const files = unzip(toXlsx([{ name: 'A/B', header: ['x'], rows: [['=1+1'], ['<b>&"'], [42]] }]));
  const sheet = files['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('<t xml:space="preserve">=1+1</t>'));
  assert.ok(!sheet.includes('<f>'));
  assert.ok(sheet.includes('&lt;b&gt;&amp;&quot;'));
  assert.ok(sheet.includes('<v>42</v>'));
  assert.ok(files['xl/workbook.xml'].includes('name="A B"'));
});

test('una base existente se actualiza sin perder datos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseq-mig-'));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE sites (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, name TEXT NOT NULL, client_name TEXT, address TEXT, active INTEGER NOT NULL DEFAULT 1, UNIQUE (org_id, name));
            CREATE TABLE finding_media (id TEXT PRIMARY KEY, finding_id TEXT NOT NULL, file_id TEXT NOT NULL, kind TEXT NOT NULL, created_at TEXT);
            INSERT INTO sites (id, org_id, name) VALUES ('s1', 'o1', 'Obra vieja');`);
  old.close();
  const db = openDb(file);
  const cols = db.prepare('PRAGMA table_info(sites)').all().map((c) => c.name);
  assert.ok(cols.includes('lat') && cols.includes('lon'));
  assert.ok(db.prepare('PRAGMA table_info(finding_media)').all().some((c) => c.name === 'taken_at'));
  assert.equal(db.prepare("SELECT name FROM sites WHERE id = 's1'").get().name, 'Obra vieja');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

let cookie = null;
async function loginCookie() {
  if (cookie) return cookie;
  const res = await fetch(`${app.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' },
    body: JSON.stringify({ email: 'prevencion@demo.hseq.cl', password: 'Clave-de-prueba-123' }),
  });
  cookie = res.headers.get('set-cookie').split(';')[0];
  return cookie;
}
