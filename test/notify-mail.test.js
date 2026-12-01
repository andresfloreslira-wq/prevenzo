import test from 'node:test';
import assert from 'node:assert/strict';
import { alertEmail, alertText, splitBody } from '../server/lib/notify-mail.js';

const n = { topic: 'finding_overdue', title: 'Acción vencida: H-0012', body: 'Tapa de cámara abierta · Municipalidad Las Condes · venció el 28-11-2026', link: '#/hallazgos?f=1' };
const org = { id: 'org-1', name: 'Servicios Eléctricos B&M <SpA>', hasLogo: true };

test('el correo de un aviso lleva logo, datos en tabla, acción y botón, sin inyectar HTML', () => {
  const html = alertEmail(n, { appUrl: 'https://app.prevenzo.cl/', org, now: new Date('2026-12-01T12:00:00Z') });
  assert.match(html, /\/api\/public\/org-logo\/org-1/);
  assert.match(html, /Acción vencida/);
  assert.match(html, /Acción requerida/);
  assert.match(html, /https:\/\/app\.prevenzo\.cl\/#\/hallazgos\?f=1/);
  assert.match(html, /B&amp;M &lt;SpA&gt;/);
  assert.ok(!/<SpA>/.test(html));
});

test('sin logo usa el nombre de la empresa; el texto plano trae lo mismo', () => {
  const html = alertEmail(n, { appUrl: 'https://x.cl', org: { ...org, hasLogo: false } });
  assert.ok(!/org-logo/.test(html));
  const text = alertText(n, { appUrl: 'https://x.cl', org });
  assert.match(text, /Hallazgo: Tapa de cámara abierta/);
  assert.match(text, /Acción requerida:/);
});

test('separa los datos con nombre del detalle', () => {
  assert.deepEqual(splitBody('A · B · C · D', ['X', 'Y']), { rows: [['X', 'A'], ['Y', 'B']], rest: 'C · D' });
});
