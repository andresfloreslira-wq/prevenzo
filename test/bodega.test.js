import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { demoSignature } from '../server/lib/demo-signature.js';
import { guessSizeKind, sizeKey } from '../server/lib/bodega.js';

let app; let prev; let sup; let man;
before(async () => {
  app = await startServer();
  prev = await app.client('prevencion@demo.hseq.cl');
  sup = await app.client('munoz@demo.hseq.cl');
  man = await app.client('mandante@demo.hseq.cl');
});
after(() => app.close());

test('reglas: tipo de talla por nombre y talla normalizada', () => {
  assert.equal(guessSizeKind('Zapatos de seguridad'), 'calzado');
  assert.equal(guessSizeKind('Guantes de cabritilla'), 'guante');
  assert.equal(guessSizeKind('Casco'), 'unica');
  assert.equal(sizeKey(' l '), 'L'); assert.equal(sizeKey(''), 'ÚNICA');
});

test('bodega: artículos, compra por talla con monto, entrega con talla de la ficha, ajuste, necesidad e informe', async () => {
  // Ropa sugerida y un artículo propio.
  assert.ok((await prev.post('/api/bodega/items/suggested', {})).json.created >= 1);
  const it = await prev.post('/api/bodega/items', { name: 'Polera UV', category: 'ropa', size_kind: 'polera', life_days: 30, unit_cost: 9000, required_all: true, min_stock: 2 });
  assert.equal(it.status, 201, it.text);
  assert.equal((await prev.post('/api/bodega/items', { name: 'polera uv' })).status, 409, 'nombre repetido');
  const id = it.json.id;
  // Compra de 2 líneas con proveedor y factura.
  const buy = await prev.post('/api/bodega/purchases', { supplier: 'Seguridad SpA', doc_number: 'F-123', lines: [{ item_id: id, talla: 'm', quantity: 3, unit_cost: 9000 }, { item_id: id, talla: 'L', quantity: 2, unit_cost: 9500 }] });
  assert.equal(buy.status, 201, buy.text);
  assert.equal(buy.json.total, 3 * 9000 + 2 * 9500);
  let st = (await prev.get('/api/bodega')).json.items.find((i) => i.id === id);
  assert.deepEqual(st.sizes.map((s) => [s.talla, s.qty]), [['L', 2], ['M', 3]]);
  assert.equal(st.stock, 5); assert.equal(st.unit_cost, 9500);
  // Tallas en la ficha y entrega sin talla: la toma de la ficha y descuenta de esa talla.
  const ws = (await prev.get('/api/workers')).json; const w = (ws.workers ?? ws)[0];
  assert.equal((await prev.put(`/api/workers/${w.id}/sizes`, { polera: 'm', calzado: '42' })).json.sizes.polera, 'M');
  const d = await prev.post(`/api/workers/${w.id}/epp`, { item_id: id, quantity: 1, signature: demoSignature(4) });
  assert.equal(d.status, 201, d.text);
  assert.equal(app.db.prepare('SELECT talla FROM epp_deliveries WHERE id = ?').get(d.json.id).talla, 'M');
  st = (await prev.get('/api/bodega')).json.items.find((i) => i.id === id);
  assert.equal(st.sizes.find((s) => s.talla === 'M').qty, 2);
  // Ajuste negativo con motivo.
  assert.equal((await prev.post('/api/bodega/adjustments', { item_id: id, talla: 'L', quantity: -1, reason: 'Merma o daño' })).status, 201);
  assert.equal((await prev.post('/api/bodega/adjustments', { item_id: id, quantity: 0, reason: 'x' })).status, 400);
  st = (await prev.get('/api/bodega')).json.items.find((i) => i.id === id);
  assert.equal(st.stock, 3); assert.equal(st.low, false);
  // Necesidad: "para todo el personal" → los demás trabajadores sin entrega cuentan por su talla (o sin talla).
  const n = (await prev.get('/api/bodega/needs?days=30')).json.needs.find((x) => x.item_id === id);
  assert.ok(n && n.reasons.nuevo >= 1);
  assert.ok(n.missing_size.length >= 1, 'avisa quienes no tienen talla');
  // Tallas del personal.
  assert.equal((await prev.get('/api/bodega/sizes')).json.workers.find((x) => x.id === w.id).sizes.polera, 'M');
  // Informe del periodo (JSON, PDF y Excel).
  const today = app.db.prepare("SELECT date('now') AS d").get().d;
  const r = (await prev.get(`/api/bodega/report?from=${today.slice(0, 7)}-01&to=${today}`)).json;
  assert.ok(r.totals.spent >= 46000); assert.ok(r.totals.delivered_units >= 1); assert.equal(r.adjustments.length >= 1, true);
  assert.match((await prev.get(`/api/reports/bodega?from=${today.slice(0, 7)}-01&to=${today}`)).text, /Informe de bodega/);
  const xl = await fetch(`${app.base}/api/reports/bodega?format=xlsx`, { headers: { Cookie: prev.cookie ?? '' } });
  assert.ok([200, 401].includes(xl.status));
});

test('permisos de bodega: el supervisor ve y entrega pero no compra; el mandante no entra', async () => {
  assert.equal((await sup.get('/api/bodega')).status, 200);
  assert.equal((await sup.post('/api/bodega/items', { name: 'Arnés X' })).status, 403);
  const items = (await sup.get('/api/bodega/items')).json.items;
  assert.ok(items.length);
  assert.equal((await man.get('/api/bodega')).status, 403);
  assert.equal((await man.get('/api/bodega/items')).status, 403);
});

test('bodega: editar, eliminar sin historial, dar de baja con historial y reactivar', async () => {
  const a = (await prev.post('/api/bodega/items', { name: 'Lentes oscuros', category: 'epp' })).json.id;
  const b = (await prev.post('/api/bodega/items', { name: 'Chaleco reflectante X', category: 'ropa', size_kind: 'polera' })).json.id;
  assert.equal((await prev.put(`/api/bodega/items/${a}`, { name: 'Lentes oscuros UV', min_stock: 3 })).status, 200);
  assert.equal((await prev.put(`/api/bodega/items/${a}`, { name: 'chaleco reflectante x' })).status, 409, 'no choca con otro nombre');
  // Sin historial: se borra de verdad.
  assert.equal((await prev.call('DELETE', `/api/bodega/items/${a}`)).json.deleted, true);
  assert.equal(app.db.prepare('SELECT 1 FROM epp_items WHERE id = ?').get(a), undefined);
  // Con compra: queda dado de baja y no aparece para entregar.
  await prev.post('/api/bodega/purchases', { lines: [{ item_id: b, talla: 'M', quantity: 2, unit_cost: 5000 }] });
  assert.equal((await prev.call('DELETE', `/api/bodega/items/${b}`)).json.archived, true);
  const v = (await prev.get('/api/bodega')).json;
  assert.ok(!v.items.some((i) => i.id === b)); assert.ok(v.archived.some((i) => i.id === b));
  assert.ok(!(await prev.get('/api/bodega/items')).json.items.some((i) => i.id === b));
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM epp_stock_moves WHERE item_id = ?').get(b).n, 1, 'historial intacto');
  // Reactivar.
  assert.equal((await prev.post(`/api/bodega/items/${b}/restore`, {})).status, 200);
  assert.ok((await prev.get('/api/bodega')).json.items.some((i) => i.id === b));
  // El supervisor no puede eliminar.
  assert.equal((await sup.call('DELETE', `/api/bodega/items/${b}`)).status, 403);
});
