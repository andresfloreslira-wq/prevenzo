// Configuración de la inteligencia artificial de la plataforma (clave de Anthropic y modelo).
// La clave se puede ingresar desde Plataforma → Inteligencia artificial (se guarda cifrada) o, como antes,
// con la variable de entorno HSEQ_ANTHROPIC_API_KEY. Si están las dos, manda la del panel.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_MODEL = 'claude-sonnet-5-5';
export const AI_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 · equilibrado (recomendado)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 · el más rápido y económico' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 · el más capaz, más caro' },
];
const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;
const MODEL_RE = /^claude-[a-z0-9.-]{3,60}$/;

// Estado en memoria: lo llena initAi() al arrancar y se actualiza al guardar desde el panel.
let st = { db: null, dataDir: null, key: null, model: null, broken: false, updatedAt: null, updatedBy: null };

const get = (db, key) => db.prepare('SELECT value, updated_at FROM platform_settings WHERE key = ?').get(key) ?? null;
const set = (db, key, value) => db.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
  .run(key, String(value), new Date().toISOString());
const del = (db, key) => db.prepare('DELETE FROM platform_settings WHERE key = ?').run(key);

// Llave de cifrado: un archivo en la carpeta de datos, fuera de la base. Así el respaldo descargable
// (que es solo la base) no trae la clave de IA en claro.
function secret(dataDir, create) {
  const file = path.join(dataDir, '.ai-secret');
  try {
    const hex = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(hex)) return Buffer.from(hex, 'hex');
  } catch { /* aún no existe */ }
  if (!create) return null;
  const buf = crypto.randomBytes(32);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, buf.toString('hex'), { mode: 0o600 });
  return buf;
}

function seal(dataDir, text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secret(dataDir, true), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

function open(dataDir, sealed) {
  const [v, iv, tag, data] = String(sealed).split(':');
  const k = secret(dataDir, false);
  if (v !== 'v1' || !k) throw new Error('sin llave');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}

/** Carga la configuración guardada. Se llama al crear la app y después de cada cambio. */
export function initAi({ db, dataDir }) {
  st = { db, dataDir, key: null, model: null, broken: false, updatedAt: null, updatedBy: null };
  try {
    const row = get(db, 'ai_key');
    if (row) {
      st.updatedAt = row.updated_at;
      st.updatedBy = get(db, 'ai_key_by')?.value ?? null;
      try { st.key = open(dataDir, row.value); } catch { st.broken = true; }   // se movió el servidor sin la carpeta de datos completa
    }
    const m = get(db, 'ai_model')?.value;
    st.model = m && MODEL_RE.test(m) ? m : null;
  } catch { /* base antigua sin la tabla: se usa solo la variable de entorno */ }
}

const envKey = () => process.env.HSEQ_ANTHROPIC_API_KEY || null;
export const aiKey = () => st.key || envKey();
export const aiModel = () => st.model || process.env.HSEQ_AI_MODEL || DEFAULT_MODEL;
export const aiEnabled = () => Boolean(aiKey());

/** Estado para el panel. Nunca devuelve la clave: solo sus últimos 4 caracteres. */
export function aiStatus() {
  const key = aiKey();
  return {
    enabled: Boolean(key),
    source: st.key ? 'panel' : envKey() ? 'env' : null,
    last4: key ? key.slice(-4) : null,
    env_key: Boolean(envKey()),
    broken: st.broken,
    model: aiModel(),
    model_source: st.model ? 'panel' : process.env.HSEQ_AI_MODEL ? 'env' : 'default',
    models: AI_MODELS,
    updated_at: st.updatedAt,
    updated_by: st.updatedBy,
  };
}

export function validKey(key) {
  return typeof key === 'string' && KEY_RE.test(key.trim());
}
export const validModel = (m) => typeof m === 'string' && MODEL_RE.test(m.trim());

export function saveAiKey(key, by = null) {
  set(st.db, 'ai_key', seal(st.dataDir, key.trim()));
  if (by) set(st.db, 'ai_key_by', by); else del(st.db, 'ai_key_by');
  initAi(st);
}
export function clearAiKey() {
  del(st.db, 'ai_key'); del(st.db, 'ai_key_by');
  initAi(st);
}
export function saveAiModel(model) {
  if (model) set(st.db, 'ai_model', model.trim()); else del(st.db, 'ai_model');
  initAi(st);
}

/**
 * Llama a la API con un mensaje mínimo para comprobar clave, modelo, saldo y salida a internet.
 * Devuelve siempre un objeto (no lanza): { ok, model, ms, reply } o { ok:false, status, error, hint }.
 */
export async function testAi({ key = aiKey(), model = aiModel(), fetchImpl = fetch } = {}) {
  if (!key) return { ok: false, error: 'No hay clave de IA configurada.', hint: 'Pega la clave de Anthropic y guarda.' };
  const t0 = Date.now();
  let res;
  try {
    res = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 16, messages: [{ role: 'user', content: 'Responde solo con la palabra: OK' }] }),
      signal: AbortSignal.timeout(30000),
    });
  } catch (err) {
    const msg = String(err?.cause?.code ?? err?.name ?? err?.message ?? err);
    return { ok: false, model, ms: Date.now() - t0, error: `No se pudo conectar con Anthropic (${msg}).`,
      hint: /Timeout|ETIMEDOUT|Abort/i.test(msg) ? 'El servidor no alcanza a api.anthropic.com: pide al hosting que permita conexiones salientes por el puerto 443.'
        : 'El servidor no tiene salida a internet hacia api.anthropic.com (firewall o DNS del hosting).' };
  }
  const ms = Date.now() - t0;
  const data = await res.json().catch(() => null);
  if (res.ok) {
    const reply = data?.content?.map((c) => c.text ?? '').join('').trim() || '';
    return { ok: true, model: data?.model ?? model, ms, reply: reply.slice(0, 80), tokens: (data?.usage?.input_tokens ?? 0) + (data?.usage?.output_tokens ?? 0) };
  }
  const detail = String(data?.error?.message ?? '').slice(0, 240);
  const hint = res.status === 401 ? 'La clave no es válida o fue revocada. Crea una nueva en console.anthropic.com → API Keys.'
    : res.status === 403 ? 'La clave no tiene permiso para usar la API. Revisa la organización y el espacio de trabajo en console.anthropic.com.'
    : res.status === 404 ? `El modelo «${model}» no existe o tu cuenta no tiene acceso a él. Elige otro modelo.`
    : res.status === 400 && /credit|balance|billing/i.test(detail) ? 'La cuenta de Anthropic no tiene saldo. Carga crédito en console.anthropic.com → Billing.'
    : res.status === 429 ? 'Se alcanzó el límite de uso o de gasto de la cuenta. Revisa los límites en console.anthropic.com → Limits.'
    : res.status >= 500 ? 'El servicio de Anthropic está con problemas en este momento. Prueba de nuevo en unos minutos.'
    : 'Anthropic rechazó la solicitud. Revisa el detalle.';
  return { ok: false, model, ms, status: res.status, error: detail || `Error HTTP ${res.status}`, hint };
}
