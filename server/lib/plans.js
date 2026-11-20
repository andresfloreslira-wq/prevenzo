// Planes comerciales de Prevenzo. Se crean con estos valores la primera vez; después el
// superadministrador los edita desde Plataforma → Planes (precio en UF, límites y módulos).
export const DEFAULT_PLANS = [
  { key: 'demo', name: 'Demo', description: 'Prueba gratuita de 30 días con todo incluido, para conocer Prevenzo.', price_uf: 0, setup_uf: 0, annual_months: 12, max_workers: 30, max_sites: 2, max_users: 5,
    modules: ['mapa', 'accidentes', 'avisos', 'iper', 'permisos', 'formatos', 'sgi', 'karin', 'minsal', 'ds44'], features: 'Todo incluido por 30 días\nHasta 2 obras y 5 usuarios', sort: 0 },
  { key: 'asesor', name: 'Asesor', audience: 'Para asesores en prevención', description: 'Para prevencionistas independientes o que están partiendo: gestiona a tus clientes, automatiza charlas, inspecciones, avisos e informes, y paga mes a mes.', price_uf: 0.7, setup_uf: 0, annual_months: 11, max_workers: 100, max_sites: 5, max_users: 2,
    modules: ['asesor', 'accidentes', 'avisos', 'iper', 'ds44', 'karin', 'formatos'], features: 'Panel de clientes con semáforo, bitácora de visitas firmada e informe mensual automático\nHasta 5 clientes (cada uno como obra) y 100 trabajadores\nCharlas y AST con firma, inspecciones y hallazgos con fotos\nInformes PDF por cliente y avisos automáticos de vencimientos\nIPER, accidentes e índices, DS 44 y Ley Karin\nSin permanencia: pagas mes a mes con tarjeta', sort: 1, self_signup: 1, trial_days: 14 },
  { key: 'micro', name: 'Micro', description: 'Para empresas pequeñas de hasta 15 trabajadores que quieren cumplir la ley y ordenar su prevención sin gastar de más.', price_uf: 1.2, setup_uf: 0, annual_months: 11, max_workers: 15, max_sites: 1, max_users: 3,
    modules: ['accidentes', 'avisos', 'iper', 'karin'], features: 'Hallazgos con foto y GPS, charlas y AST con firma, inspecciones e informes PDF\nBotón de emergencia para tu equipo\nAccidentes e índices, matriz IPER y Ley Karin\nAvisos automáticos de vencimientos\nHasta 15 trabajadores, 1 obra y 3 usuarios', sort: 2 },
  { key: 'pyme', name: 'Pyme', description: 'Para empresas de hasta 50 trabajadores que parten ordenando la prevención y el cumplimiento legal.', price_uf: 2.5, setup_uf: 0, annual_months: 11, max_workers: 50, max_sites: 3, max_users: 8,
    modules: ['mapa', 'accidentes', 'avisos', 'iper', 'permisos', 'ds44', 'karin'], features: 'Todo lo del plan Micro\nMapa GPS de todo lo reportado y mapa de riesgo\nPermisos de trabajo con documentos y checklist obligatorios\nDS 44 con Comité Paritario y votación online\nHasta 50 trabajadores, 3 obras y 8 usuarios', sort: 3 },
  { key: 'profesional', name: 'Profesional', description: 'Para empresas de hasta 150 trabajadores con faenas de mayor riesgo y protocolos MINSAL.', price_uf: 4.5, setup_uf: 5, annual_months: 11, max_workers: 150, max_sites: 8, max_users: 20,
    modules: ['mapa', 'accidentes', 'avisos', 'iper', 'permisos', 'formatos', 'ds44', 'karin', 'minsal'], features: 'Todo lo del plan Pyme\nPermisos de trabajo y mapa de riesgo\nProtocolos MINSAL y organismo administrador\nFormatos propios de la empresa', sort: 4 },
  { key: 'empresa', name: 'Empresa', description: 'Para empresas de hasta 300 trabajadores que implementan ISO 9001, 14001 y 45001 y reportan al mandante.', price_uf: 7, setup_uf: 10, annual_months: 11, max_workers: 300, max_sites: 20, max_users: 50,
    modules: ['mapa', 'accidentes', 'avisos', 'iper', 'permisos', 'formatos', 'sgi', 'karin', 'minsal', 'ds44'], features: 'Todo lo del plan Profesional\nSistema de gestión ISO con asistente IA\nIndicadores ejecutivos para gerencia y mandante', sort: 5 },
  { key: 'corporativo', name: 'Corporativo', description: 'Para más de 300 trabajadores o varias faenas grandes, con soporte prioritario.', price_uf: 12, setup_uf: 15, annual_months: 11, max_workers: null, max_sites: null, max_users: null,
    modules: ['mapa', 'accidentes', 'avisos', 'iper', 'permisos', 'formatos', 'sgi', 'karin', 'minsal', 'ds44'], features: 'Todo incluido, sin límites\nSoporte prioritario y capacitación en terreno', sort: 6 },
];
export const DEFAULT_UF = 41163;

export function seedPlans(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO plans (key, name, description, price_uf, setup_uf, annual_months, max_workers, max_sites, max_users, modules_json, features, sort, self_signup, trial_days, audience) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const add = (p) => ins.run(p.key, p.name, p.description, p.price_uf, p.setup_uf, p.annual_months, p.max_workers, p.max_sites, p.max_users, JSON.stringify(p.modules), p.features, p.sort, p.self_signup ?? 0, p.trial_days ?? 0, p.audience ?? null);
  if (!db.prepare('SELECT COUNT(*) AS n FROM plans').get().n) { for (const p of DEFAULT_PLANS) add(p); db.prepare("INSERT OR IGNORE INTO platform_settings (key, value) VALUES ('plan_asesor_seeded', '1')").run(); return; }
  // Planes agregados después: se crean una sola vez (si el administrador los borra, no vuelven).
  if (!db.prepare("SELECT 1 FROM platform_settings WHERE key = 'plan_asesor_seeded'").get()) {
    add(DEFAULT_PLANS.find((p) => p.key === 'asesor'));
    db.prepare("INSERT INTO platform_settings (key, value) VALUES ('plan_asesor_seeded', '1')").run();
  }
}

export const listPlans = (db) => db.prepare('SELECT * FROM plans ORDER BY sort, name').all().map((p) => ({ ...p, active: Boolean(p.active), self_signup: Boolean(p.self_signup), modules: JSON.parse(p.modules_json), modules_json: undefined }));
export const getPlan = (db, key) => listPlans(db).find((p) => p.key === key) ?? null;

// Precio mensual efectivo de una empresa: el propio (si se negoció otro) o el del plan, menos el descuento.
// Modalidades: "mensual" (sin permanencia), "anual_mensual" (compromiso de 12 meses pagado mes a mes,
// con el descuento por compromiso del plan) y "anual" (12 meses pagados por adelantado).
export const BILLING = { mensual: 'Mensual sin permanencia', anual_mensual: 'Anual con pago mensual', anual: 'Anual adelantado' };
export function monthlyUf(org, plan) {
  const base = org.price_uf ?? plan?.price_uf ?? 0;
  const commit = org.billing === 'anual_mensual' ? (plan?.commit_pct ?? 5) : 0;
  return Math.round(base * (1 - (org.discount_pct ?? 0) / 100) * (1 - commit / 100) * 100) / 100;
}
// Lo que se factura por período: mensual, o anual pagando "annual_months" meses.
export function periodUf(org, plan) {
  const m = monthlyUf(org, plan);
  return org.billing === 'anual' ? Math.round(m * (plan?.annual_months ?? 11) * 100) / 100 : m;
}

export function getSetting(db, key, fallback = null) {
  return db.prepare('SELECT value, updated_at FROM platform_settings WHERE key = ?').get(key) ?? (fallback === null ? null : { value: String(fallback), updated_at: null });
}
export function setSetting(db, key, value, at = new Date().toISOString()) {
  db.prepare('INSERT INTO platform_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, String(value), at);
}

// Valor de la UF: se consulta a mindicador.cl una vez al día; si no hay conexión, se usa el último guardado.
export async function ufValue(db, { fetchImpl = fetch, now = new Date() } = {}) {
  const saved = getSetting(db, 'uf_value', DEFAULT_UF);
  const manual = getSetting(db, 'uf_manual');
  if (manual?.value === '1') return { value: Number(saved.value), date: saved.updated_at, source: 'manual' };
  if (saved.updated_at && now - new Date(saved.updated_at) < 12 * 3600000) return { value: Number(saved.value), date: saved.updated_at, source: 'mindicador.cl' };
  try {
    const r = await fetchImpl('https://mindicador.cl/api/uf', { signal: AbortSignal.timeout(5000) });
    const j = await r.json();
    const v = Number(j?.serie?.[0]?.valor);
    if (v > 10000 && v < 200000) { setSetting(db, 'uf_value', v, now.toISOString()); return { value: v, date: now.toISOString(), source: 'mindicador.cl' }; }
  } catch { /* sin conexión: se usa el último valor */ }
  return { value: Number(saved.value), date: saved.updated_at, source: saved.updated_at ? 'último guardado' : 'referencial' };
}

export const LAUNCH_CONDITIONS = [
  'Válido para contratos firmados hasta la fecha de término de la promoción.',
  '30% de descuento en la mensualidad durante los primeros 12 meses, con contrato mínimo de 12 meses.',
  '60% de descuento en la implementación, pagada al firmar el contrato.',
  'Solo para empresas nuevas; no se acumula con otros descuentos.',
  'Valores en UF más IVA. Desde el mes 13 rige el precio normal del plan.',
].join('\n');

// Promoción de lanzamiento: un descuento general que se muestra en la página y se propone al crear empresas.
export function getPromo(db, today = new Date().toISOString().slice(0, 10)) {
  const row = getSetting(db, 'promo');
  let p = { active: true, pct: 30, setup_pct: 60, label: 'Precio de lanzamiento', until: '2027-01-15', conditions: LAUNCH_CONDITIONS };
  if (row) { try { p = { ...p, ...JSON.parse(row.value) }; } catch { /* valor dañado: se usa el de fábrica */ } }
  const live = Boolean(p.active) && p.pct > 0 && (!p.until || p.until >= today);
  return { ...p, live };
}
export const promoSetup = (uf, promo) => (promo.live && promo.setup_pct ? Math.round(uf * (1 - promo.setup_pct / 100) * 100) / 100 : uf);
export const promoPrice = (uf, promo) => (promo.live ? Math.round(uf * (1 - promo.pct / 100) * 100) / 100 : uf);
