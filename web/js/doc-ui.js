// Presentación de la documentación de trabajadores: categorías, nombres cortos, estados y avance.
import { html, fmtDate } from './util.js';

export const CATS = [
  { key: 'per', label: 'Documentos personales', icon: '🪪' },
  { key: 'cur', label: 'Cursos', icon: '🎓' },
  { key: 'exa', label: 'Exámenes', icon: '🩺' },
  { key: 'fir', label: 'Firmas y entregas', icon: '✍️' },
];

export function catOf(name = '') {
  if (/^curso|capacitaci/i.test(name)) return 'cur';
  if (/^examen/i.test(name)) return 'exa';
  if (/riohs|reglamento|\birl\b|\bodi\b|\bepp\b|inducci/i.test(name)) return 'fir';
  return 'per';
}

const SHORT = [
  [/^Curso ACHS:\s*/i, ''], [/^Certificado de\s+/i, ''], [/^Certificado\s+/i, ''], [/^Examen\s+/i, ''],
  [/Entrega del Reglamento Interno \(RIOHS\)/i, 'RIOHS'], [/Registro de entrega de EPP/i, 'EPP'], [/IRL \/ ODI \(DS 44\) firmada/i, 'IRL / ODI'],
  [/Cédula de identidad/i, 'Cédula'], [/Currículum vitae/i, 'CV'], [/Hoja de vida del conductor/i, 'Hoja de vida'],
  [/Licencia de conducir/i, 'Licencia'], [/salud \(Fonasa \/ Isapre\)/i, 'Salud'], [/Manejo manual de cargas \(MMC\)/i, 'MMC'],
  [/psicosensotécnico \/ conducción/i, 'Psicosensotécnico'], [/Orientación en Prevención de Riesgos/i, 'Orientación PR'],
];
export function shortName(name = '') {
  let s = name;
  for (const [re, to] of SHORT) s = s.replace(re, to);
  s = s.trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const STATUS = {
  verde: { cls: 'ok', icon: '✓', label: 'Vigente' },
  amarillo: { cls: 'warn', icon: '!', label: 'Por vencer' },
  rojo: { cls: 'crit', icon: '✕', label: 'Falta o vencido' },
  na: { cls: 'mute', icon: '–', label: 'No aplica' },
};

export function daysLeft(iso) {
  if (!iso) return null;
  const today = new Date(); today.setHours(12, 0, 0, 0);
  return Math.round((new Date(`${iso}T12:00:00`) - today) / 86400000);
}

export function dueText(d) {
  if (!d.expires_on) return d.file_id ? 'Sin vencimiento' : 'No cargado';
  const n = daysLeft(d.expires_on);
  if (n < 0) return `Venció hace ${-n} día${n === -1 ? '' : 's'} · ${fmtDate(d.expires_on)}`;
  if (n === 0) return `Vence hoy · ${fmtDate(d.expires_on)}`;
  if (n <= 60) return `Vence en ${n} día${n === 1 ? '' : 's'} · ${fmtDate(d.expires_on)}`;
  return `Vence ${fmtDate(d.expires_on)}`;
}

// Avance: documentos exigidos vigentes / exigidos.
export function progress(docs) {
  const req = docs.filter((d) => d.light !== 'na');
  const ok = req.filter((d) => d.light === 'verde').length;
  const warn = req.filter((d) => d.light === 'amarillo').length;
  const crit = req.length - ok - warn;
  return { total: req.length, ok, warn, crit, pct: req.length ? Math.round(((ok + warn) / req.length) * 100) : 100 };
}

export function ring(pct, size = 64) {
  const r = (size - 8) / 2; const c = 2 * Math.PI * r;
  const tone = pct >= 100 ? 'ok' : pct >= 70 ? 'warn' : 'crit';
  return html`<svg class="ring ${tone}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${pct}% al día">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-bg"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct / 100)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="50%" dominant-baseline="central" text-anchor="middle">${pct}%</text></svg>`;
}

export function initials(name = '') {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 2 ? p[p.length - 2][0] : p[1]?.[0] ?? '')).toUpperCase();
}

// Ordena tipos por categoría y conserva el orden original dentro de cada una.
export function sortByCat(list, nameOf = (x) => x.name) {
  const order = Object.fromEntries(CATS.map((c, i) => [c.key, i]));
  return list.map((x, i) => [x, i]).sort((a, b) => order[catOf(nameOf(a[0]))] - order[catOf(nameOf(b[0]))] || a[1] - b[1]).map(([x]) => x);
}
