import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let app;
let admin;
let sup;
before(async () => {
  app = await startServer();
  admin = await app.client('admin@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
});
after(() => app.close());

test('checklist de inspección: editar, duplicar y proteger el historial', async () => {
  const d = (await admin.get('/api/form-custom')).json;
  const t = d.templates[0];
  const items = [...t.items.slice(0, 2), { text: 'Nueva pregunta propia', severity: 'critico' }];
  let r = await admin.put(`/api/templates/${t.id}`, { name: `${t.name} v2`, items });
  assert.equal(r.status, 200, r.text);
  const after1 = (await admin.get('/api/templates')).json.templates.find((x) => x.id === t.id);
  assert.equal(after1.items.length, 3);
  assert.equal(after1.items[0].id, t.items[0].id, 'conserva los id existentes');
  r = await admin.post(`/api/templates/${t.id}/duplicate`, {});
  assert.equal(r.status, 201);
  assert.equal((await admin.call('DELETE', `/api/templates/${r.json.id}`)).status, 200);
  if (t.used) {
    // Ya usada: se da de baja (no aparece para inspecciones nuevas) y se puede restaurar.
    assert.equal((await admin.call('DELETE', `/api/templates/${t.id}`)).json.archived, true);
    assert.ok(!(await admin.get('/api/templates')).json.templates.some((x) => x.id === t.id));
    assert.equal((await admin.post(`/api/templates/${t.id}/restore`, {})).status, 200);
  }
  assert.equal((await sup.put(`/api/templates/${t.id}`, { name: 'x', items })).status, 403);
});

test('permisos: personalizar verificaciones y crear un tipo propio', async () => {
  let r = await admin.put('/api/form-custom/permits/altura', { name: 'Trabajo en altura física', checklist: [{ id: 'a1', text: 'Arnés revisado' }, { text: 'Charla de rescate dictada' }] });
  assert.equal(r.status, 200, r.text);
  let types = (await admin.get('/api/permit-types')).json.types;
  assert.equal(types.altura.checklist.length, 2);
  assert.equal(types.altura.name, 'Trabajo en altura física');
  r = await admin.post('/api/form-custom/permits', { name: 'Trabajo con químicos', checklist: [{ text: 'Hoja de seguridad disponible' }] });
  assert.equal(r.status, 201);
  types = (await admin.get('/api/permit-types')).json.types;
  assert.ok(types[r.json.key]);
  await admin.put(`/api/form-custom/permits/${r.json.key}`, { name: 'Trabajo con químicos', checklist: [{ text: 'Hoja' }], disabled: true });
  assert.ok(!(await admin.get('/api/permit-types')).json.types[r.json.key]);
  await admin.put('/api/form-custom/permits/altura', { reset: true });
  assert.equal((await admin.get('/api/permit-types')).json.types.altura.checklist.length, 7);
});

test('registros: opciones nuevas, nombres, campos ocultos y propios', async () => {
  const def0 = (await admin.get('/api/sgi')).json.definitions.nc;
  const sel = def0.fields.find((f) => f.type === 'select');
  const opt = def0.fields.find((f) => !f.required && f.type !== 'select');
  let r = await admin.put('/api/form-custom/registers/nc', {
    labels: { [sel.k]: 'Clasificación' }, options: { [sel.k]: [...sel.options, 'Opción propia'] }, hidden: [opt.k],
    extra: [{ label: 'Turno', type: 'select', options: ['Día', 'Noche'], required: true }, { label: 'N° de OT', type: 'text' }],
  });
  assert.equal(r.status, 200, r.text);
  const def = (await admin.get('/api/sgi')).json.definitions.nc;
  assert.equal(def.fields.find((f) => f.k === sel.k).label, 'Clasificación');
  assert.ok(def.fields.find((f) => f.k === sel.k).options.includes('Opción propia'));
  assert.ok(!def.fields.some((f) => f.k === opt.k));
  const turno = def.fields.find((f) => f.label === 'Turno');
  assert.ok(turno && turno.k.startsWith('c_'));
  const base = Object.fromEntries(def0.fields.filter((f) => f.required).map((f) => [f.k, f.type === 'select' ? f.options[0] : f.type === 'date' ? '2026-10-01' : f.type === 'norms' ? ['45001'] : 'x']));
  r = await admin.post('/api/sgi/records', { register: 'nc', data: { ...base, [sel.k]: 'Opción propia' } });
  assert.equal(r.status, 400, 'el campo propio obligatorio se exige');
  r = await admin.post('/api/sgi/records', { register: 'nc', data: { ...base, [sel.k]: 'Opción propia', [turno.k]: 'Noche' } });
  assert.equal(r.status, 201, r.text);
  const rec = (await admin.get('/api/sgi/records?register=nc')).json.records.find((x) => x.id === r.json.id);
  assert.equal(rec.data[turno.k], 'Noche');
  assert.equal(rec.data[sel.k], 'Opción propia');
  const x = await admin.get('/api/sgi/records/export?register=nc');
  assert.equal(x.status, 200);
  assert.equal((await admin.put('/api/form-custom/registers/nc', { reset: true })).status, 200);
  assert.equal((await admin.get('/api/sgi')).json.definitions.nc.customized, false);
});

test('teselas del mapa: validación y caché local', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  assert.equal((await admin.get('/api/tiles/5/99/1')).status, 400);
  assert.equal((await (await app.client(null)).get('/api/tiles/5/9/18')).status, 401);
  const dataDir = app.dataDir;
  const file = path.join(dataDir, 'tiles', '5', '9', '18.png');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200)]);
  fs.writeFileSync(file, png);
  const r = await admin.call('GET', '/api/tiles/5/9/18');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
});

test('tipos de permiso: eliminar (de fábrica u ocupado queda oculto) y restaurar', async () => {
  assert.equal((await admin.call('DELETE', '/api/form-custom/permits/excavacion')).json.archived, true);
  assert.ok(!(await admin.get('/api/permit-types')).json.types.excavacion, 'ya no se puede solicitar');
  assert.ok((await admin.get('/api/form-custom')).json.permits.find((p) => p.key === 'excavacion').removed);
  assert.equal((await admin.post('/api/form-custom/permits/excavacion/restore', {})).status, 200);
  const back = (await admin.get('/api/form-custom')).json.permits.find((p) => p.key === 'excavacion');
  assert.equal(back.removed, false); assert.equal(back.customized, false, 'vuelve tal cual era');
  const n = await admin.post('/api/form-custom/permits', { name: 'Permiso temporal', checklist: [{ text: 'Área señalizada' }] });
  assert.equal((await admin.call('DELETE', `/api/form-custom/permits/${n.json.key}`)).json.deleted, true);
});
