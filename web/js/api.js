export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export class NetworkError extends Error {
  constructor() {
    super('Sin conexión. Revisa tu internet e inténtalo de nuevo.');
  }
}

// El hosting rechaza envíos de más de ~1 MB: los envíos grandes (PDF, fotos) se suben en partes
// y la petición real solo lleva el identificador del envío (el servidor lo vuelve a armar).
const CHUNK_CHARS = 600 * 1024;
const BIG_BODY = 800 * 1024;
const newUploadId = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

async function send(method, url, json) {
  try {
    return await fetch(url, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'hseq' }, body: json });
  } catch {
    throw new NetworkError();
  }
}

async function readError(res) {
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) window.dispatchEvent(new Event('hseq:unauthorized'));
  return new ApiError(res.status, data.error || (res.status === 413 ? 'El archivo es demasiado grande para subirlo.' : 'Ocurrió un error. Inténtalo de nuevo.'));
}

export async function request(method, url, body) {
  let json = body === undefined ? undefined : JSON.stringify(body);
  if (json && json.length > BIG_BODY && method !== 'GET') {
    const id = newUploadId();
    const total = Math.ceil(json.length / CHUNK_CHARS);
    for (let i = 0; i < total; i += 1) {
      const part = await send('POST', '/api/uploads/chunk', JSON.stringify({ id, index: i, total, data: json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS) }));
      if (!part.ok) throw await readError(part);
      window.dispatchEvent(new CustomEvent('hseq:upload-progress', { detail: { done: i + 1, total } }));
    }
    json = JSON.stringify({ __chunked: id });
  }
  const res = await send(method, url, json);
  if (!res.ok) {
    if (res.status === 401 && url.endsWith('/auth/login')) { const data = await res.json().catch(() => ({})); throw new ApiError(401, data.error || 'Correo o contraseña incorrectos.'); }
    throw await readError(res);
  }
  return res.json().catch(() => ({}));
}

export const api = {
  get: (url) => request('GET', url),
  post: (url, body) => request('POST', url, body),
  put: (url, body) => request('PUT', url, body),
  patch: (url, body) => request('PATCH', url, body),
  del: (url) => request('DELETE', url),
};

// Lecturas que se guardan para poder usar la app sin señal (listas de apoyo, no datos sensibles de gestión).
const CACHE_PREFIX = 'hseq.cache.';
export async function cachedGet(url) {
  try {
    const data = await request('GET', url);
    try { localStorage.setItem(CACHE_PREFIX + url, JSON.stringify(data)); } catch { /* sin espacio: se ignora */ }
    return data;
  } catch (err) {
    if (err instanceof NetworkError) {
      const saved = localStorage.getItem(CACHE_PREFIX + url);
      if (saved) return JSON.parse(saved);
    }
    throw err;
  }
}

export function clearCache() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(CACHE_PREFIX)) localStorage.removeItem(key);
}
