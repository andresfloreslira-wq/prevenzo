import { NetworkError, request } from './api.js';
import { state } from './state.js';
import { newId } from './util.js';

// Cola de envíos sin conexión. Cada registro lleva un id generado en el teléfono,
// así que reenviarlo nunca crea duplicados en el servidor.
const queueKey = () => `hseq.queue.${state.me?.id ?? 'anon'}`;
const failedKey = () => `hseq.failed.${state.me?.id ?? 'anon'}`;

// Solo estos errores son definitivos: el servidor entendió el envío y lo rechazó.
// Con cualquier otro (500, 502, 429...) el registro se conserva y se reintenta después.
const PERMANENT = new Set([400, 403, 404, 409, 413, 422]);

const readList = (key) => {
  try { return JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { return []; }
};
const read = () => readList(queueKey());
function write(queue) {
  localStorage.setItem(queueKey(), JSON.stringify(queue));
  window.dispatchEvent(new Event('hseq:queue'));
}

export const pendingCount = () => read().length;
export const rejectedCount = () => readList(failedKey()).length;

export function enqueue(item) {
  const queue = read();
  queue.push({ ...item, uid: newId(), at: Date.now() });
  try {
    write(queue);
  } catch {
    throw new Error('No hay espacio en el teléfono para guardar sin conexión. Conéctate para enviar.');
  }
}

// Envía ahora; si no hay señal, lo deja en la cola y avisa.
export async function submit(path, body, label) {
  try {
    return { queued: false, data: await request('POST', path, body) };
  } catch (err) {
    if (err instanceof NetworkError) {
      enqueue({ path, body, label });
      return { queued: true };
    }
    throw err;
  }
}

function keepRejected(item, message) {
  try {
    const list = readList(failedKey());
    list.push({ label: item.label, path: item.path, body: item.body, message, at: Date.now() });
    localStorage.setItem(failedKey(), JSON.stringify(list.slice(-20)));
  } catch { /* sin espacio: queda solo el aviso en pantalla */ }
}

let flushing = false;
export async function flush() {
  const result = { sent: 0, failed: [] };
  if (flushing) return result;
  flushing = true;
  try {
    for (;;) {
      const item = read()[0]; // se vuelve a leer cada vez: pueden haber llegado registros nuevos
      if (!item) break;
      try {
        await request('POST', item.path, item.body);
        result.sent += 1;
      } catch (err) {
        // Completar una inspección ya completada: el primer envío sí llegó, solo se perdió la respuesta.
        if (err.status === 409 && item.path.endsWith('/complete')) result.sent += 1;
        else if (err instanceof NetworkError || err.status === 401 || !PERMANENT.has(err.status)) break;
        else {
          result.failed.push({ label: item.label, message: err.message });
          keepRejected(item, err.message);
        }
      }
      write(read().filter((q) => q.uid !== item.uid));
    }
  } finally {
    flushing = false;
  }
  return result;
}

export function clearQueue() {
  localStorage.removeItem(queueKey());
}
