import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { seedDemo } from '../server/seed.js';

export const PASSWORD = 'Clave-de-prueba-123';

// Levanta la app completa con la base de demostración en memoria.
export async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hseq-test-'));
  const db = openDb(':memory:');
  seedDemo(db, { password: PASSWORD, dataDir });
  const server = createApp({ db, dataDir, webDir: path.join(dataDir, 'web') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  async function client(email, password = PASSWORD) {
    let cookie = '';
    const call = async (method, url, body, headers = {}) => {
      const res = await fetch(base + url, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq', ...(cookie ? { Cookie: cookie } : {}), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* respuesta no JSON */ }
      return { status: res.status, json, text, headers: res.headers };
    };
    if (email) {
      const res = await call('POST', '/api/auth/login', { email, password });
      if (res.status === 200) cookie = res.headers.get('set-cookie').split(';')[0];
    }
    return { call, get: (url) => call('GET', url), post: (url, body) => call('POST', url, body), put: (url, body) => call('PUT', url, body), patch: (url, body) => call('PATCH', url, body) };
  }

  const close = () => new Promise((resolve) => {
    server.close(() => { fs.rmSync(dataDir, { recursive: true, force: true }); resolve(); });
    server.closeAllConnections();
  });
  return { base, db, dataDir, client, close };
}

// Antes de solicitar un permiso deben estar la AST del trabajo y la charla de 5 minutos del día firmadas
// por los ejecutantes: deja ambas listas en la obra para esos trabajadores.
export async function fieldReady(client, siteId, workerIds, { ast = true, charla = true } = {}) {
  const { randomUUID } = await import('node:crypto');
  const { demoSignature } = await import('../server/lib/demo-signature.js');
  const attendees = workerIds.map((worker_id, i) => ({ worker_id, signature: demoSignature(90 + i) }));
  const out = {};
  if (charla) {
    out.charla = await client.post('/api/charlas', { id: randomUUID(), site_id: siteId, kind: 'charla5', topic: 'Charla de inicio de turno', performed_at: new Date().toISOString(), attendees });
    if (out.charla.status !== 201) throw new Error(`charla: ${out.charla.text}`);
  }
  if (ast) {
    out.ast = await client.post('/api/charlas', { id: randomUUID(), site_id: siteId, kind: 'ast', topic: 'Trabajo del día', performed_at: new Date().toISOString(), attendees,
      ast: { routine: true, description: 'Trabajo programado del día en la obra con las medidas de control revisadas', steps: [{ text: 'Ejecutar', rows: [{ hazard: 'Golpes', risk: 'Lesión', control: 'EPP y orden', responsible: 'Supervisor' }] }] } });
    if (out.ast.status !== 201) throw new Error(`ast: ${out.ast.text}`);
  }
  return out;
}
