import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './helpers.js';
import { ensureSuperadmin } from '../server/lib/platform.js';
import { aiEnabled, aiKey, aiModel, initAi } from '../server/lib/ai-config.js';

let app;
let root;
let prev;
const PASS = 'Clave-superadmin-123';
const KEY = 'sk-ant-api03-PRUEBA_de_formato-0123456789abcdefWXYZ';   // clave ficticia con el formato real

// Simula la API de Anthropic: responde según la clave que llega.
let calls = [];
const realFetch = globalThis.fetch;
function fakeAnthropic(handler) {
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://api.anthropic.com')) return realFetch(url, opts);
    const body = JSON.parse(opts.body);
    calls.push({ key: opts.headers['x-api-key'], model: body.model, body });
    return handler({ key: opts.headers['x-api-key'], body });
  };
}
const ok = (model = 'claude-sonnet-5-5') => new Response(JSON.stringify({ model, content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 12, output_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
const fail = (status, message) => new Response(JSON.stringify({ type: 'error', error: { type: 'x', message } }), { status, headers: { 'content-type': 'application/json' } });

before(async () => {
  delete process.env.HSEQ_ANTHROPIC_API_KEY; delete process.env.HSEQ_AI_MODEL;
  app = await startServer();
  ensureSuperadmin(app.db, { email: 'aflores@aflsolutions.cl', name: 'Andrés Flores', password: PASS });
  root = await app.client('aflores@aflsolutions.cl', PASS);
  prev = await app.client('prevencion@demo.hseq.cl');
});
after(() => { globalThis.fetch = realFetch; return app.close(); });

test('sin clave: la IA está apagada y solo la plataforma ve la configuración', async () => {
  const s = (await root.get('/api/platform/ai')).json;
  assert.equal(s.enabled, false);
  assert.equal(s.source, null);
  assert.equal(s.model, 'claude-sonnet-5-5');
  assert.ok(s.models.length >= 3);
  assert.equal((await prev.get('/api/platform/ai')).status, 403);
  assert.equal((await prev.put('/api/platform/ai', { key: KEY })).status, 403);
  assert.equal((await prev.post('/api/platform/ai/test', {})).status, 403);
  const t = (await root.post('/api/platform/ai/test', {})).json;
  assert.equal(t.ok, false);
  assert.match(t.error, /No hay clave/);
});

test('probar una clave sin guardarla y con errores claros', async () => {
  calls = [];
  fakeAnthropic(({ key }) => (key === KEY ? ok() : fail(401, 'invalid x-api-key')));
  const bad = (await root.post('/api/platform/ai/test', { key: 'sk-ant-api03-otra_clave_que_no_sirve-000000000000' })).json;
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);
  assert.match(bad.hint, /no es válida|revocada/);
  const good = (await root.post('/api/platform/ai/test', { key: KEY })).json;
  assert.equal(good.ok, true);
  assert.equal(good.reply, 'OK');
  assert.equal(calls.at(-1).key, KEY);
  assert.equal(calls.at(-1).body.max_tokens, 16);                      // prueba mínima: casi no gasta
  assert.equal((await root.get('/api/platform/ai')).json.enabled, false);   // probar no guarda
  // formato equivocado: ni siquiera se llama a Anthropic
  const n = calls.length;
  const wrong = (await root.post('/api/platform/ai/test', { key: 'clave-cualquiera' })).json;
  assert.equal(wrong.ok, false);
  assert.equal(calls.length, n);
  assert.equal((await root.put('/api/platform/ai', { key: 'clave-cualquiera' })).status, 400);
});

test('mensajes para sin saldo, modelo inexistente, límite y sin conexión', async () => {
  const hint = async (handler) => { fakeAnthropic(handler); return (await root.post('/api/platform/ai/test', { key: KEY })).json; };
  assert.match((await hint(() => fail(400, 'Your credit balance is too low to access the Anthropic API.'))).hint, /saldo/);
  assert.match((await hint(() => fail(404, 'model: claude-x'))).hint, /modelo/);
  assert.match((await hint(() => fail(429, 'rate limit'))).hint, /límite/);
  assert.match((await hint(() => fail(529, 'overloaded'))).hint, /problemas/);
  const net = await hint(() => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
  assert.equal(net.ok, false);
  assert.match(net.error, /No se pudo conectar/);
  assert.match(net.hint, /internet/);
});

test('guardar: queda cifrada, nunca se devuelve completa y activa la IA para las empresas', async () => {
  fakeAnthropic(() => ok());
  const r = await root.put('/api/platform/ai', { key: `  ${KEY}  `, model: 'claude-haiku-5-5' });
  assert.equal(r.status, 200);
  assert.equal(r.json.enabled, true);
  assert.equal(r.json.source, 'panel');
  assert.equal(r.json.last4, KEY.slice(-4));
  assert.equal(r.json.model, 'claude-haiku-5-5');
  assert.equal(r.json.updated_by, 'aflores@aflsolutions.cl');
  assert.ok(!JSON.stringify(r.json).includes(KEY));                    // la respuesta no trae la clave
  assert.ok(!(await root.get('/api/platform/ai')).text.includes(KEY));
  // en la base queda cifrada (el respaldo descargable no la expone)
  const stored = app.db.prepare("SELECT value FROM platform_settings WHERE key = 'ai_key'").get().value;
  assert.match(stored, /^v1:/);
  assert.ok(!stored.includes(KEY) && !stored.includes('sk-ant'));
  const dump = app.db.prepare('SELECT group_concat(value) AS v FROM platform_settings').get().v;
  assert.ok(!dump.includes(KEY));
  assert.equal(fs.statSync(path.join(app.dataDir, '.ai-secret')).size, 64);
  // el resto del sistema ya la usa
  assert.equal(aiEnabled(), true);
  assert.equal(aiKey(), KEY);
  assert.equal(aiModel(), 'claude-haiku-5-5');
  calls = [];
  const t = (await root.post('/api/platform/ai/test', {})).json;      // sin clave en el cuerpo: prueba la guardada
  assert.equal(t.ok, true);
  assert.equal(calls[0].key, KEY);
  assert.equal(calls[0].model, 'claude-haiku-5-5');
  assert.equal((await prev.get('/api/sgi')).json.ai, true);            // una empresa cliente ve la IA activa
});

test('sobrevive a un reinicio, y si se pierde el archivo de seguridad avisa en vez de fallar', async () => {
  initAi({ db: app.db, dataDir: app.dataDir });                        // como al reiniciar la app
  assert.equal(aiKey(), KEY);
  const secret = path.join(app.dataDir, '.ai-secret');
  const saved = fs.readFileSync(secret);
  fs.rmSync(secret);
  initAi({ db: app.db, dataDir: app.dataDir });
  assert.equal(aiEnabled(), false);
  const s = (await root.get('/api/platform/ai')).json;
  assert.equal(s.broken, true);
  assert.equal(s.enabled, false);
  fs.writeFileSync(secret, saved);
  initAi({ db: app.db, dataDir: app.dataDir });
  assert.equal(aiKey(), KEY);
});

test('la clave del panel manda sobre la variable del servidor; al quitarla vuelve la variable', async () => {
  process.env.HSEQ_ANTHROPIC_API_KEY = 'sk-ant-api03-clave_de_la_variable_de_entorno-000000';
  process.env.HSEQ_AI_MODEL = 'claude-opus-5-5';
  try {
    let s = (await root.get('/api/platform/ai')).json;
    assert.equal(s.source, 'panel');
    assert.equal(s.env_key, true);
    assert.equal(s.model, 'claude-haiku-5-5');
    s = (await root.put('/api/platform/ai', { clear_key: true, model: null })).json;
    assert.equal(s.source, 'env');
    assert.equal(s.enabled, true);
    assert.equal(s.model, 'claude-opus-5-5');
    assert.equal(s.model_source, 'env');
    assert.equal(s.last4, '0000');
    assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM platform_settings WHERE key LIKE 'ai_%'").get().n, 0);
  } finally {
    delete process.env.HSEQ_ANTHROPIC_API_KEY; delete process.env.HSEQ_AI_MODEL;
  }
  assert.equal((await root.get('/api/platform/ai')).json.enabled, false);
  assert.equal((await root.put('/api/platform/ai', { model: 'no es un modelo' })).status, 400);
});
