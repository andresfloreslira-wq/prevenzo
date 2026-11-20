// Indicadores de accidentabilidad (cálculo puro, sin base de datos).
//
// Índice de frecuencia (IF)  = accidentes con tiempo perdido × 1.000.000 / horas hombre trabajadas
// Índice de gravedad (IG)    = (días perdidos + días cargo) × 1.000.000 / horas hombre trabajadas
// Tasa de accidentabilidad   = accidentes con tiempo perdido / dotación promedio × 100
// Tasa de siniestralidad     = (días perdidos + días cargo) / dotación promedio × 100
//
// Solo cuentan los accidentes del trabajo con tiempo perdido (incluye graves y fatales).
// Los de trayecto y los incidentes sin lesión se registran, pero no entran en los índices.

export const KINDS = ['trabajo', 'trayecto', 'incidente'];
export const CLASSES = ['sin_lesion', 'sin_tiempo_perdido', 'con_tiempo_perdido', 'grave', 'fatal'];
export const LOST_TIME = new Set(['con_tiempo_perdido', 'grave', 'fatal']);
export const MILLION = 1_000_000;

export const countsForIndex = (a) => a.kind === 'trabajo' && LOST_TIME.has(a.classification);
// Accidente grave o fatal: exige suspender la faena y avisar de inmediato a la autoridad.
export const needsImmediateNotice = (a) => a.kind !== 'incidente' && (a.classification === 'grave' || a.classification === 'fatal');

const round2 = (n) => Math.round(n * 100) / 100;

export function rates({ accidents, days, hours, workers }) {
  return {
    accidents, days, hours, workers: workers === null ? null : round2(workers),
    frequency: hours > 0 ? round2((accidents * MILLION) / hours) : null,
    severity: hours > 0 ? round2((days * MILLION) / hours) : null,
    accident_rate: workers > 0 ? round2((accidents / workers) * 100) : null,
    loss_rate: workers > 0 ? round2((days / workers) * 100) : null,
  };
}

// accidents: [{ occurred_local:'YYYY-MM-DD', kind, classification, lost_days, charged_days }]
// hours: [{ month, hours, workers_avg }] (una fila por obra y mes: se suman por mes).
export function monthlyIndices(accidents, hours, months) {
  const perMonth = months.map((month) => {
    const acc = accidents.filter((a) => a.occurred_local.slice(0, 7) === month && countsForIndex(a));
    const h = hours.filter((r) => r.month === month);
    return {
      month,
      ...rates({
        accidents: acc.length,
        days: acc.reduce((s, a) => s + (a.lost_days ?? 0) + (a.charged_days ?? 0), 0),
        hours: h.reduce((s, r) => s + r.hours, 0),
        workers: h.length ? h.reduce((s, r) => s + r.workers_avg, 0) : null,
      }),
      all_events: accidents.filter((a) => a.occurred_local.slice(0, 7) === month).length,
    };
  });
  // Período: horas sumadas; dotación = promedio de los meses que la informan.
  const withWorkers = perMonth.filter((m) => m.workers !== null);
  const total = rates({
    accidents: perMonth.reduce((s, m) => s + m.accidents, 0),
    days: perMonth.reduce((s, m) => s + m.days, 0),
    hours: perMonth.reduce((s, m) => s + m.hours, 0),
    workers: withWorkers.length ? withWorkers.reduce((s, m) => s + m.workers, 0) / withWorkers.length : null,
  });
  return { months: perMonth, total, missing_hours: perMonth.filter((m) => m.hours === 0).map((m) => m.month) };
}
