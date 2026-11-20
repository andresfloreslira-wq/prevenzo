export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Plantillas seguras: todo valor interpolado se escapa, salvo el contenido creado con html``/raw().
export class Safe {
  constructor(source) { this.s = source; }
}
export const raw = (source) => new Safe(String(source));
const part = (v) => (v === null || v === undefined || v === false ? '' : Array.isArray(v) ? v.map(part).join('') : v instanceof Safe ? v.s : esc(v));
export const html = (strings, ...values) => new Safe(strings.reduce((out, s, i) => out + s + (i < values.length ? part(values[i]) : ''), ''));
export const mount = (el, tpl) => { el.innerHTML = tpl instanceof Safe ? tpl.s : esc(tpl); };

export const SEVERITY = { critico: 'Crítico', grave: 'Grave', leve: 'Leve' };
export const STATUS = { abierto: 'Abierto', en_ejecucion: 'En ejecución', por_verificar: 'Por verificar', cerrado: 'Cerrado' };
export const ROLE = { admin_org: 'Administrador', prevencionista: 'Prevencionista', supervisor: 'Supervisor', gerencia: 'Gerencia', mandante: 'Mandante' };
export const KIND = { charla5: 'Charla de 5 minutos', ast: 'AST' };
export const LIGHT = { rojo: 'Vencido o falta', amarillo: 'Por vencer', verde: 'Vigente', na: 'No se pide a su cargo' };
export const LIGHT_CLASS = { rojo: 'crit', amarillo: 'warn', verde: 'ok', na: 'mute' };

export const sevClass = (s) => (s === 'critico' ? 'crit' : s === 'grave' ? 'warn' : 'info');
export const statusClass = (f) => (f.status === 'cerrado' ? 'ok' : f.overdue ? 'crit' : f.status === 'por_verificar' ? 'info' : 'mute');
export const statusLabel = (f) => (f.overdue && f.status !== 'cerrado' ? 'Vencido' : STATUS[f.status]);

// Los días sueltos (AAAA-MM-DD) se muestran tal cual; los instantes se pasan a la hora local del usuario.
const toDate = (iso) => (String(iso).length > 10 ? new Date(iso) : new Date(`${iso}T12:00:00`));
export const fmtDate = (iso) => (iso ? toDate(iso).toLocaleDateString('es-CL', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/\./g, '') : '—');
export const fmtShort = (iso) => (iso ? toDate(iso).toLocaleDateString('es-CL', { day: '2-digit', month: 'short' }).replace(/\./g, '') : '—');
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export const dueText = (f) => {
  if (f.status === 'cerrado') return '';
  if (f.days_left < 0) return `vencido hace ${-f.days_left} d`;
  return f.days_left === 0 ? 'vence hoy' : `en ${f.days_left} d`;
};

export function todayISO() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// RUT chileno (misma regla que el servidor).
export function normalizeRut(input) {
  const clean = String(input ?? '').replace(/[.\s]/g, '').toUpperCase();
  const m = /^(\d{1,8})-?([0-9K])$/.exec(clean);
  return m ? `${m[1]}-${m[2]}` : null;
}
export function isValidRut(input) {
  const rut = normalizeRut(input);
  if (!rut) return false;
  const [body, dv] = rut.split('-');
  let sum = 0;
  let factor = 2;
  for (let i = body.length - 1; i >= 0; i--) { sum += Number(body[i]) * factor; factor = factor === 7 ? 2 : factor + 1; }
  const r = 11 - (sum % 11);
  return (r === 11 ? '0' : r === 10 ? 'K' : String(r)) === dv;
}

export function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });
}

export function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}
