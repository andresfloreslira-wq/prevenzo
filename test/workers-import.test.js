import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { toXlsx, XLSX_MIME } from '../server/lib/xlsx.js';

const dv = (n) => { let s = 0, m = 2; for (const d of String(n).split('').reverse()) { s += Number(d) * m; m = m === 7 ? 2 : m + 1; } const r = 11 - (s % 11); return r === 11 ? '0' : r === 10 ? 'K' : String(r); };
const rut = (n) => `${n}-${dv(n)}`;
const sheet = (header, rows) => `data:${XLSX_MIME};base64,${toXlsx([{ name: 'Personas', header, rows }]).toString('base64')}`;

let app, admin;
before(async () => { app = await startServer(); admin = await app.client('admin@demo.hseq.cl'); });
after(() => app.close());

test('Personas se carga desde Excel: el RUT es obligatorio y Nombres + Apellido forman el nombre', async () => {
  const before = app.db.prepare('SELECT COUNT(*) AS n FROM workers').get().n;
  const res = await admin.post('/api/workers/import', { data_url: sheet(['N°', 'RUT', 'Nombres', 'Apellido', 'Cargo'], [
    [1, rut(18765432), 'Juan Andrés', 'Pérez Rojas', 'MAESTRO ELECTRICO'],
    [2, '', 'Luis', 'Tapia', 'AYUDANTE ELECTRICO'],
    [3, '12.345.678-0', 'Marco', 'Díaz', 'CONDUCTOR AYUDANTE'],
    [4, rut(17654321), 'Ana', 'Soto Vera', ''],
  ]) });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.created, 2);
  assert.deepEqual(res.json.errors.map((e) => e.row), [3, 4]);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM workers').get().n, before + 2);
  const w = app.db.prepare("SELECT full_name, job_title FROM workers WHERE full_name = 'Juan Andrés Pérez Rojas'").get();
  assert.equal(w.job_title, 'MAESTRO ELECTRICO');
  const again = await admin.post('/api/workers/import', { data_url: sheet(['RUT', 'Nombre'], [[rut(18765432), 'Juan Andrés Pérez Rojas']]) });
  assert.equal(again.json.skipped, 1);
  const bad = await admin.post('/api/workers/import', { data_url: sheet(['Nombre', 'Cargo'], [['Sin Rut', 'x']]) });
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /columna «RUT»/);
});

test('la planilla para cargar a los usuarios se descarga como Excel', async () => {
  const res = await admin.get('/api/workers/import/template');
  assert.equal(res.status, 200, res.text);
  assert.match(res.headers.get('content-type'), /spreadsheetml/);
  assert.ok(res.text.startsWith('PK'));
});
