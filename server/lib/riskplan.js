// Mapa de riesgos (plano) por lugar de trabajo — DS 44 art. 62 y guía MINTRAB Res. Ex. 129/2025:
// croquis con los principales riesgos de la MIPER, visible en el lugar y actualizado cuando cambia la matriz.
// Este módulo guarda el plano (JSON) con versiones, valida lo que llega, propone señalética y arma la impresión.
import { HttpError } from './http.js';
import { CONTROL_TYPES, riskLevel } from './iper.js';
import { esc, fmtDate, fmtDateTime, reportPage } from './report-html.js';
import {
  AREA_KIND_KEYS, AREA_KINDS, EXIT_SIGNS, LEVEL_LABEL, LEVEL_STYLE, MEETING_SIGNS, RESOURCE_SIGN, SIGN_CATS, SIGN_IDS, SIGNS,
  areaAt, freeSpots, inferKind, isArea, itemBox, legendData, mapSummary, norm, occupied, renderMapSvg, signById, signSvg,
} from '../../web/js/plano-signs.js';

export const MAX_ITEMS = 500;
export const MAX_POINTS = 200;
export const MAX_VERSIONS = 60;

// ───────────── Tablas (se crean al primer uso) ─────────────
const ready = new WeakSet();
export function ensureRiskplanSchema(db) {
  if (ready.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS riskplan_maps (
      org_id TEXT NOT NULL,
      site_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      doc_json TEXT NOT NULL,
      bg_file_id TEXT REFERENCES files(id),
      iper_stamp TEXT NOT NULL,
      iper_at TEXT,
      updated_by TEXT,
      updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (org_id, site_id)
    );
    CREATE TABLE IF NOT EXISTS riskplan_versions (
      org_id TEXT NOT NULL,
      site_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      doc_json TEXT NOT NULL,
      bg_file_id TEXT REFERENCES files(id),
      iper_stamp TEXT NOT NULL,
      iper_at TEXT,
      saved_by TEXT,
      saved_at TEXT NOT NULL,
      note TEXT,
      PRIMARY KEY (org_id, site_id, version)
    );
    CREATE TABLE IF NOT EXISTS riskplan_bgs (
      file_id TEXT PRIMARY KEY REFERENCES files(id),
      org_id TEXT NOT NULL,
      site_id TEXT NOT NULL
    );`);
  ready.add(db);
}

// ───────────── Validación del plano ─────────────
const bad = (msg) => new HttpError(400, msg);
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, label, min = -20000, max = 20000) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw bad(`El plano tiene un valor no válido (${label}).`);
  return Math.round(v * 10) / 10;
};
const text = (v, label, max, optional = true) => {
  if (v === undefined || v === null || v === '') { if (optional) return ''; throw bad(`Falta ${label}.`); }
  if (typeof v !== 'string') throw bad(`${label} no es válido.`);
  const s = v.replace(/[\u0000-\u001f]/g, ' ').trim();
  if (s.length > max) throw bad(`${label} es demasiado largo (máximo ${max} caracteres).`);
  return s;
};
const points = (v, label, min) => {
  if (!Array.isArray(v) || v.length < min || v.length > MAX_POINTS) throw bad(`${label}: necesita entre ${min} y ${MAX_POINTS} puntos.`);
  return v.map((p) => {
    if (!Array.isArray(p) || p.length !== 2) throw bad(`${label}: hay un punto no válido.`);
    return [num(p[0], label), num(p[1], label)];
  });
};
const iperList = (v) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 100) throw bad('Los riesgos vinculados a un área no son válidos.');
  return [...new Set(v.filter((x) => typeof x === 'string' && UUID_RE.test(x)).map((x) => x.toLowerCase()))];
};

export function validateDoc(input) {
  if (!isObj(input)) throw bad('El plano no tiene un formato válido.');
  const doc = {
    v: 1,
    w: num(input.w ?? 1200, 'ancho', 200, 6000),
    h: num(input.h ?? 800, 'alto', 200, 6000),
    grid: num(input.grid ?? 20, 'cuadrícula', 2, 200),
    title: text(input.title, 'El título', 160),
    responsible: text(input.responsible, 'El responsable', 120),
    participation: text(input.participation, 'La participación del comité', 300),
    bg: null,
    items: [],
  };
  if (input.bg !== undefined && input.bg !== null) {
    const b = input.bg;
    if (!isObj(b) || typeof b.file !== 'string' || !UUID_RE.test(b.file)) throw bad('La imagen de fondo no es válida.');
    doc.bg = { file: b.file.toLowerCase(), x: num(b.x ?? 0, 'fondo'), y: num(b.y ?? 0, 'fondo'), w: num(b.w, 'fondo', 1, 20000), h: num(b.h, 'fondo', 1, 20000), opacity: num(b.opacity ?? 0.6, 'opacidad', 0.05, 1) };
  }
  if (!Array.isArray(input.items)) throw bad('El plano no tiene elementos válidos.');
  if (input.items.length > MAX_ITEMS) throw bad(`El plano tiene demasiados elementos (máximo ${MAX_ITEMS}).`);
  const ids = new Set();
  let totalPts = 0;
  for (const it of input.items) {
    if (!isObj(it) || typeof it.id !== 'string' || !ID_RE.test(it.id)) throw bad('Hay un elemento del plano sin identificador válido.');
    if (ids.has(it.id)) throw bad('Hay elementos del plano repetidos.');
    ids.add(it.id);
    const base = { id: it.id, t: it.t };
    let out;
    switch (it.t) {
      case 'area':
        out = { ...base, name: text(it.name, 'El nombre del área', 80), kind: AREA_KIND_KEYS.includes(it.kind) ? it.kind : inferKind(it.name), x: num(it.x, 'área'), y: num(it.y, 'área'), w: num(it.w, 'ancho del área', 1, 20000), h: num(it.h, 'alto del área', 1, 20000), rot: num(it.rot ?? 0, 'giro', -360, 360), iper: iperList(it.iper) };
        break;
      case 'zone':
        out = { ...base, name: text(it.name, 'El nombre del área', 80), kind: AREA_KIND_KEYS.includes(it.kind) ? it.kind : inferKind(it.name), pts: points(it.pts, 'Área', 3), iper: iperList(it.iper) };
        break;
      case 'wall':
        out = { ...base, pts: points(it.pts, 'Muro', 2), th: num(it.th ?? 8, 'grosor del muro', 1, 60) };
        break;
      case 'route':
        out = { ...base, pts: points(it.pts, 'Vía de evacuación', 2) };
        break;
      case 'door':
        out = { ...base, x: num(it.x, 'puerta'), y: num(it.y, 'puerta'), w: num(it.w ?? 40, 'ancho de la puerta', 8, 600), rot: num(it.rot ?? 0, 'giro', -360, 360) };
        break;
      case 'sign':
        if (!SIGN_IDS.has(it.sign)) throw bad('El plano tiene una señal desconocida.');
        out = { ...base, sign: it.sign, x: num(it.x, 'señal'), y: num(it.y, 'señal'), s: num(it.s ?? 34, 'tamaño de la señal', 6, 400), rot: num(it.rot ?? 0, 'giro', -360, 360) };
        if (it.res) out.res = text(it.res, 'El recurso', 80);
        if (it.note) out.note = text(it.note, 'La nota de la señal', 200);
        break;
      case 'risk':
        if (typeof it.iper !== 'string' || !UUID_RE.test(it.iper)) throw bad('Hay un marcador de riesgo no válido.');
        out = { ...base, iper: it.iper.toLowerCase(), area: typeof it.area === 'string' && ID_RE.test(it.area) ? it.area : '', x: num(it.x, 'marcador'), y: num(it.y, 'marcador') };
        break;
      case 'text':
        out = { ...base, text: text(it.text, 'El texto', 120, false), x: num(it.x, 'texto'), y: num(it.y, 'texto'), fs: num(it.fs ?? 16, 'tamaño del texto', 4, 200), rot: num(it.rot ?? 0, 'giro', -360, 360) };
        break;
      default:
        throw bad('El plano tiene un tipo de elemento desconocido.');
    }
    totalPts += out.pts?.length ?? 1;
    doc.items.push(out);
  }
  if (totalPts > 6000) throw bad('El plano es demasiado detallado.');
  // Los marcadores deben apuntar a un área existente que tenga ese riesgo vinculado.
  const areas = new Map(doc.items.filter(isArea).map((a) => [a.id, a]));
  doc.items = doc.items.filter((it) => it.t !== 'risk' || areas.get(it.area)?.iper.includes(it.iper));
  return doc;
}

// ───────────── Matriz IPER de la obra ─────────────
export function siteIperRows(db, orgId, siteId) {
  return db.prepare('SELECT id, process, activity, hazard, risk, probability, consequence, controls_json, residual_probability, residual_consequence, updated_at, created_at FROM iper_rows WHERE org_id = ? AND site_id = ? ORDER BY process, activity, created_at')
    .all(orgId, siteId)
    .map((r) => {
      let controls = [];
      try { controls = JSON.parse(r.controls_json || '[]'); } catch { controls = []; }
      return {
        id: r.id, process: r.process, activity: r.activity, hazard: r.hazard, risk: r.risk,
        value: r.probability * r.consequence, level: riskLevel(r.probability, r.consequence),
        residual_level: riskLevel(r.residual_probability, r.residual_consequence),
        controls: controls.map((c) => ({ type: c.type, label: CONTROL_TYPES[c.type] ?? c.type, text: c.text })),
      };
    });
}

// Huella de la matriz: cantidad de filas + última modificación (así una fila borrada también cuenta como cambio).
export function iperStamp(db, orgId, siteId) {
  const r = db.prepare('SELECT COUNT(*) AS n, MAX(MAX(updated_at, created_at)) AS at FROM iper_rows WHERE org_id = ? AND site_id = ?').get(orgId, siteId);
  return { stamp: `${r.n}|${r.at ?? ''}`, at: r.at ?? null, count: r.n };
}

export function loadMap(db, orgId, siteId) {
  ensureRiskplanSchema(db);
  const row = db.prepare(`SELECT m.*, u.full_name AS updated_by_name FROM riskplan_maps m LEFT JOIN users u ON u.id = m.updated_by
                          WHERE m.org_id = ? AND m.site_id = ?`).get(orgId, siteId);
  if (!row) return null;
  return { ...row, doc: JSON.parse(row.doc_json), doc_json: undefined };
}

// Estado del mapa para el checklist del DS 44.
export function riskMapStatus(db, orgId, siteId) {
  ensureRiskplanSchema(db);
  const row = db.prepare('SELECT doc_json, updated_at, iper_stamp, iper_at, version FROM riskplan_maps WHERE org_id = ? AND site_id = ?').get(orgId, siteId);
  const current = iperStamp(db, orgId, siteId);
  if (!row) return { exists: false, updated_at: null, outdated: false, signs: 0, has_exit: false, has_meeting_point: false, version: 0, iper_rows: current.count, iper_at: current.at, based_on: null };
  let summary = { signs: 0, has_exit: false, has_meeting_point: false, areas: 0, routes: 0 };
  try { summary = mapSummary(JSON.parse(row.doc_json)); } catch { /* plano dañado: se informa vacío */ }
  return {
    exists: true, updated_at: row.updated_at, outdated: row.iper_stamp !== current.stamp, version: row.version,
    signs: summary.signs, has_exit: summary.has_exit, has_meeting_point: summary.has_meeting_point, areas: summary.areas, routes: summary.routes,
    iper_rows: current.count, iper_at: current.at, based_on: row.iper_at,
  };
}

export function saveMap(db, { orgId, siteId, userId, doc, note = null, now = new Date() }) {
  ensureRiskplanSchema(db);
  const at = now.toISOString();
  const st = iperStamp(db, orgId, siteId);
  const prev = db.prepare('SELECT version, created_at FROM riskplan_maps WHERE org_id = ? AND site_id = ?').get(orgId, siteId);
  const version = (db.prepare('SELECT MAX(version) AS v FROM riskplan_versions WHERE org_id = ? AND site_id = ?').get(orgId, siteId).v ?? prev?.version ?? 0) + 1;
  const json = JSON.stringify(doc);
  const bg = doc.bg?.file ?? null;
  db.prepare(`INSERT INTO riskplan_maps (org_id, site_id, version, doc_json, bg_file_id, iper_stamp, iper_at, updated_by, updated_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)
              ON CONFLICT (org_id, site_id) DO UPDATE SET version = excluded.version, doc_json = excluded.doc_json, bg_file_id = excluded.bg_file_id,
              iper_stamp = excluded.iper_stamp, iper_at = excluded.iper_at, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(orgId, siteId, version, json, bg, st.stamp, st.at, userId, at, prev?.created_at ?? at);
  db.prepare('INSERT INTO riskplan_versions (org_id, site_id, version, doc_json, bg_file_id, iper_stamp, iper_at, saved_by, saved_at, note) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(orgId, siteId, version, json, bg, st.stamp, st.at, userId, at, note);
  // Se conservan las últimas versiones.
  db.prepare('DELETE FROM riskplan_versions WHERE org_id = ? AND site_id = ? AND version <= ?').run(orgId, siteId, version - MAX_VERSIONS);
  return version;
}

export function listVersions(db, orgId, siteId) {
  ensureRiskplanSchema(db);
  return db.prepare(`SELECT v.version, v.saved_at, v.note, v.iper_at, v.doc_json, u.full_name AS saved_by_name FROM riskplan_versions v LEFT JOIN users u ON u.id = v.saved_by
                     WHERE v.org_id = ? AND v.site_id = ? ORDER BY v.version DESC`).all(orgId, siteId)
    .map(({ doc_json: json, ...r }) => {
      let s = { signs: 0, areas: 0 };
      try { s = mapSummary(JSON.parse(json)); } catch { /* sin resumen */ }
      return { ...r, signs: s.signs, areas: s.areas, has_exit: s.has_exit, has_meeting_point: s.has_meeting_point };
    });
}

export function getVersion(db, orgId, siteId, version) {
  ensureRiskplanSchema(db);
  const r = db.prepare('SELECT * FROM riskplan_versions WHERE org_id = ? AND site_id = ? AND version = ?').get(orgId, siteId, version);
  if (!r) throw new HttpError(404, 'Esa versión del plano no existe.');
  return { version: r.version, saved_at: r.saved_at, note: r.note, doc: JSON.parse(r.doc_json) };
}

// ───────────── Recursos del plan de emergencia (tabla de otro módulo; puede no existir aún) ─────────────
export function emergencyResources(db, orgId, siteId) {
  try {
    return db.prepare('SELECT kind, code, location FROM emergency_resources WHERE org_id = ? AND site_id = ? AND active = 1 ORDER BY kind, code').all(orgId, siteId)
      .map((r, i) => ({ kind: r.kind, code: r.code ?? '', location: r.location ?? '', key: (r.code || `${r.kind}-${i + 1}`).slice(0, 80), sign: RESOURCE_SIGN[r.kind] ?? 'a_general' }));
  } catch {
    return [];
  }
}

// ───────────── Sugerencia de señalética (reglas; la IA solo complementa) ─────────────
// Palabras clave del peligro/riesgo (texto normalizado, sin tildes) → señales.
export const HAZARD_RULES = [
  [/electri|tablero|energia el|tension|alta tension|subestacion/, ['a_electrico', 'o_bloqueo']],
  [/ruido|db\(a\)|\bdb\b|hipoacusia|sonor/, ['a_ruido', 'o_auditivo']],
  [/trabajos? en altura|sobre 1,8|1,8 ?m|distinto nivel|caida de altura|andamio|escalera|techumbre|plataforma elevad|borde de losa|vano/, ['a_caida_nivel', 'o_arnes']],
  [/caida al mismo nivel|resbal|piso mojado|derrame|tropiez/, ['a_resbaladizo']],
  [/corros|acido|soda caustica|quemadura quimica/, ['a_corrosivo', 'o_guantes', 'o_facial', 'e_lavaojos', 'e_ducha']],
  [/toxic|veneno|intoxica|plaguicid/, ['a_toxico', 'o_mascarilla']],
  [/quimic|reactiv|sustanc|solvente|hoja de seguridad/, ['o_guantes', 'o_lentes', 'e_lavaojos']],
  [/inflamab|combustible|bencina|petroleo|diesel|parafina|solvente|incendio|fuego/, ['a_inflamable', 'p_fumar', 'p_fuego', 'f_extintor']],
  [/gas comprimido|cilindro|oxigeno|acetileno|glp|gas licuado/, ['a_gas', 'p_fuego']],
  [/montacarga|grua horquilla|horquilla|yale|apilador|transpaleta/, ['a_montacargas', 'p_peatones', 'o_chaleco']],
  [/carga suspendida|izaje|grua|puente grua|eslinga|rigger/, ['a_carga', 'o_casco']],
  [/vehicul|atropell|transito|camion|camioneta|maquinaria movil/, ['a_vehiculos', 'o_chaleco']],
  [/soldad|oxicorte|arco electrico/, ['o_soldador', 'a_caliente', 'f_extintor']],
  [/polvo|silice|material particulado|fibra|asbesto/, ['o_mascarilla']],
  [/proyeccion|particula|esmeril|astilla|viruta/, ['o_lentes']],
  [/corte|cortante|filo|cuchillo|sierra|vidrio/, ['a_corte', 'o_guantes']],
  [/atrapamiento|atrapado|energia mecanica|rodillo|correa|engranaje|partes moviles|prensa/, ['a_atrapamiento', 'o_bloqueo', 'p_tocar']],
  [/calor|caliente|quemadura|horno|vapor/, ['a_caliente']],
  [/frio|baja temperatura|camara de frio|congel/, ['a_frio']],
  [/radiacion|rayos x|radiactiv|ionizante/, ['a_radiacion']],
  [/biologic|fluido|sangre|residuo hospital|bacteria|virus/, ['a_biologico', 'o_manos']],
  [/explos|tronadura|detonante/, ['a_explosivo', 'p_fuego', 'p_celular']],
  [/caida de objeto|golpeado por|objeto|apilad|material en altura/, ['a_caida_objetos', 'o_casco']],
  [/golpe en la cabeza|altura libre|estructura baja|viga/, ['a_golpe', 'o_casco']],
  [/manipulacion manual|sobreesfuerzo|levantamiento de carga/, ['o_guantes']],
  [/espacio confinado|oxigeno deficiente/, ['p_pasar', 'o_mascarilla']],
];

// Señales por tipo de área (para que el plano tenga lo básico aunque la matriz esté incompleta).
export const KIND_DEFAULTS = {
  oficina: ['f_extintor'],
  bodega: ['f_extintor', 'a_montacargas', 'o_casco', 'o_calzado'],
  carga: ['a_montacargas', 'a_vehiculos', 'o_chaleco', 'o_casco'],
  produccion: ['o_auditivo', 'o_guantes', 'o_lentes', 'o_calzado', 'f_extintor'],
  taller: ['o_lentes', 'o_guantes', 'o_auditivo', 'f_extintor'],
  soldadura: ['o_soldador', 'a_caliente', 'p_fumar', 'f_extintor'],
  electrico: ['a_electrico', 'p_pasar', 'p_agua', 'f_extintor'],
  quimicos: ['a_toxico', 'o_guantes', 'o_lentes', 'e_lavaojos', 'p_fumar', 'f_extintor'],
  banos: ['o_manos'],
  comedor: ['o_manos', 'p_fumar', 'f_extintor'],
  estacionamiento: ['a_vehiculos'],
  patio: ['a_vehiculos', 'o_chaleco'],
  obra: ['o_casco', 'o_calzado', 'o_chaleco', 'a_caida_objetos'],
  pasillo: [],
  otro: [],
};
const CAT_ORDER = ['advertencia', 'obligacion', 'prohibicion', 'incendio', 'emergencia'];
const MAX_PER_AREA = 8;

const signsInArea = (doc, area) => new Set(doc.items.filter((it) => it.t === 'sign' && areaAt(doc, [it.x, it.y])?.id === area.id).map((it) => it.sign));

export function rulesForArea(area, rows) {
  const out = new Map();
  const add = (sign, reason) => { if (SIGN_IDS.has(sign) && !out.has(sign)) out.set(sign, reason); };
  for (const r of rows) {
    const textN = norm(`${r.hazard} ${r.risk} ${r.activity}`);
    for (const [re, signs] of HAZARD_RULES) if (re.test(textN)) for (const s of signs) add(s, `MIPER: ${r.hazard} → ${r.risk}`);
  }
  // Riesgos de la propia área por nombre (p. ej. "Sala eléctrica" sin filas en la matriz).
  const nameN = norm(area.name);
  for (const [re, signs] of HAZARD_RULES) if (re.test(nameN)) for (const s of signs.slice(0, 2)) add(s, `Por el nombre del área: ${area.name}`);
  const kind = area.kind && area.kind !== 'otro' ? area.kind : inferKind(area.name);
  for (const s of KIND_DEFAULTS[kind] ?? []) add(s, `Recomendado para ${AREA_KINDS[kind][0].toLowerCase()}`);
  return out;
}

const sortSigns = (list) => list.sort((a, b) => CAT_ORDER.indexOf(signById(a).cat) - CAT_ORDER.indexOf(signById(b).cat));
const signSizeFor = (area) => {
  const b = itemBox(area);
  return Math.round(Math.max(22, Math.min(38, Math.min(b.w, b.h) / 5.5)));
};

// doc: plano actual (puede no estar guardado); rows: filas IPER de la obra; extra: { [areaId]: [signIds] } (de la IA).
export function suggestSigns(doc, rows, { extra = {}, extraReason = 'Sugerido por la IA' } = {}) {
  const rowsById = Object.fromEntries(rows.map((r) => [r.id, r]));
  const taken = occupied(doc);
  const suggestions = [];
  let seq = 0;
  for (const area of doc.items.filter(isArea)) {
    const linked = (area.iper ?? []).map((id) => rowsById[id]).filter(Boolean);
    const rules = rulesForArea(area, linked);
    for (const s of extra[area.id] ?? []) if (SIGN_IDS.has(s) && !rules.has(s)) rules.set(s, extraReason);
    const present = signsInArea(doc, area);
    const wanted = sortSigns([...rules.keys()].filter((s) => !present.has(s) && !EXIT_SIGNS.includes(s) && !MEETING_SIGNS.includes(s))).slice(0, MAX_PER_AREA);
    if (!wanted.length) continue;
    const spots = freeSpots(doc, area, wanted.length, signSizeFor(area), { taken });
    wanted.forEach((sign, i) => {
      suggestions.push({ key: `s${++seq}`, area_id: area.id, area: area.name || 'Área sin nombre', sign, name: signById(sign).name, x: spots[i].x, y: spots[i].y, s: spots[i].s, reason: rules.get(sign), source: rules.get(sign) === extraReason ? 'ia' : 'reglas' });
    });
  }
  // Evacuación: salida junto a cada puerta (si el plano no tiene ninguna) y punto de encuentro.
  const summary = mapSummary(doc);
  if (!summary.has_exit) {
    for (const d of doc.items.filter((it) => it.t === 'door').slice(0, 3)) {
      const a = (d.rot || 0) * Math.PI / 180;
      const mid = [d.x + Math.cos(a) * d.w / 2, d.y + Math.sin(a) * d.w / 2];
      const off = 30;
      const sides = [[mid[0] - Math.sin(a) * -off, mid[1] + Math.cos(a) * -off], [mid[0] - Math.sin(a) * off, mid[1] + Math.cos(a) * off]];
      const inside = sides.find((p) => { const ar = areaAt(doc, p); return ar && !['estacionamiento', 'patio'].includes(ar.kind); }) ?? sides[0];
      const right = Math.cos(a) >= 0;
      suggestions.push({ key: `s${++seq}`, area_id: areaAt(doc, inside)?.id ?? null, area: areaAt(doc, inside)?.name ?? 'Puerta', sign: right ? 'e_salida_der' : 'e_salida_izq', name: 'Salida de emergencia', x: Math.round(inside[0]), y: Math.round(inside[1]), s: 32, reason: 'El plano no tiene salida de emergencia señalizada', source: 'reglas' });
    }
  }
  if (!summary.has_meeting_point) {
    const areas = doc.items.filter(isArea);
    const target = areas.find((a) => /encuentro|zona de seguridad/.test(norm(a.name))) ?? areas.find((a) => a.kind === 'estacionamiento') ?? areas.find((a) => a.kind === 'patio');
    let spot;
    if (target) spot = freeSpots(doc, target, 1, 44, { taken, prefer: 'center' })[0];
    else spot = { x: doc.w - 50, y: doc.h - 50, s: 44 };
    suggestions.push({ key: `s${++seq}`, area_id: target?.id ?? null, area: target?.name ?? 'Exterior', sign: 'e_punto', name: 'Punto de encuentro', x: spot.x, y: spot.y, s: spot.s, reason: 'El plano no tiene punto de encuentro', source: 'reglas' });
  }
  return suggestions;
}

// Pide a Claude señales adicionales por área (solo ids del catálogo). Devuelve { [areaId]: [ids] } o null.
export async function aiExtraSigns(doc, rows, askClaude) {
  const rowsById = Object.fromEntries(rows.map((r) => [r.id, r]));
  const areas = doc.items.filter(isArea).map((a) => ({ id: a.id, nombre: a.name, tipo: a.kind, peligros: (a.iper ?? []).map((id) => rowsById[id]).filter(Boolean).map((r) => `${r.hazard} → ${r.risk} (${r.level})`) }));
  if (!areas.length) return null;
  const catalog = SIGNS.map((s) => `${s.id}: ${s.name}`).join('\n');
  const system = 'Eres prevencionista de riesgos en Chile y diseñas la señalética de seguridad de un mapa de riesgos (DS 44 art. 62, NCh 1411, ISO 7010). Responde solo JSON, sin texto adicional.';
  const prompt = `Catálogo de señales (usa SOLO estos ids):\n${catalog}\n\nÁreas del plano con sus peligros de la MIPER:\n${JSON.stringify(areas)}\n\nPropón la señalética necesaria en cada área (máximo 6 por área, sin repetir lo obvio). No incluyas salidas ni punto de encuentro. Responde: [{"area":"<id del área>","signs":["id",...]}]`;
  const run = askClaude(system, [{ role: 'user', content: prompt }], 900);
  const answer = await Promise.race([run, new Promise((r) => setTimeout(() => r(null), 25000))]);
  if (!answer) return null;
  try {
    const list = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1));
    const ids = new Set(areas.map((a) => a.id));
    const byName = Object.fromEntries(areas.map((a) => [norm(a.nombre), a.id]));
    const out = {};
    for (const e of Array.isArray(list) ? list.slice(0, 200) : []) {
      const id = ids.has(e?.area) ? e.area : byName[norm(e?.area)];
      if (!id || !Array.isArray(e.signs)) continue;
      out[id] = [...new Set(e.signs.filter((s) => SIGN_IDS.has(s) && !EXIT_SIGNS.includes(s) && !MEETING_SIGNS.includes(s)))].slice(0, 6);
    }
    return out;
  } catch {
    return null;
  }
}

// ───────────── Impresión ─────────────
const PAGE = { A4: { w: 297, h: 210, map: 128 }, A3: { w: 420, h: 297, map: 205 } };

export function printPage({ org, site, map, rows, status, size = 'A3', bgDataUrl = null, client = null, responsibleFallback = '' }) {
  const doc = map.doc;
  const rowsById = Object.fromEntries(rows.map((r) => [r.id, r]));
  const L = legendData(doc, rowsById);
  const P = PAGE[size] ?? PAGE.A3;
  const svg = renderMapSvg(doc, { rows: rowsById, bgHref: bgDataUrl, crop: true, attrs: ' class="rp-svg" role="img" aria-label="Plano con riesgos y señalética"' });
  const title = `Mapa de riesgos – ${site.name}`;
  const lvlRows = [['intolerable', 'Intolerable'], ['importante', 'Importante'], ['moderado', 'Moderado'], ['tolerable', 'Tolerable'], ['none', 'Sin riesgos vinculados']]
    .map(([k, label]) => `<li><i style="background:${LEVEL_STYLE[k].fill};opacity:${Math.min(1, LEVEL_STYLE[k].op * 2.4)};border-color:${LEVEL_STYLE[k].stroke}"></i>${label}</li>`).join('');
  const byCat = {};
  for (const id of L.signs) (byCat[signById(id).cat] ??= []).push(id);
  const signsHtml = Object.keys(SIGN_CATS).filter((c) => byCat[c]).map((c) => `<h4>${esc(SIGN_CATS[c].label)}</h4><ul class="rp-signs">${byCat[c].map((id) => `<li>${signSvg(id, 26, false)}<span>${esc(signById(id).name)}</span></li>`).join('')}</ul>`).join('');
  const riskTable = L.risks.length
    ? `<table class="rp-risks"><thead><tr><th>N°</th><th>Área</th><th>Peligro / riesgo</th><th>Nivel</th><th>Medidas de control</th></tr></thead><tbody>${L.risks.map((r) => `<tr><td><b class="rp-n" style="background:${LEVEL_STYLE[r.row.level].mark};color:${LEVEL_STYLE[r.row.level].text}">${r.n}</b></td><td>${esc(r.area)}</td><td><b>${esc(r.row.hazard)}</b><br>${esc(r.row.risk)}<div class="rp-act">${esc(r.row.process)} · ${esc(r.row.activity)}</div></td><td><span class="rp-lv" style="border-color:${LEVEL_STYLE[r.row.level].stroke};color:${LEVEL_STYLE[r.row.level].stroke}">${esc(LEVEL_LABEL[r.row.level])}</span></td><td>${r.row.controls.length ? `<ul class="rp-ctrl">${r.row.controls.map((c) => `<li><b>${esc(c.label)}:</b> ${esc(c.text)}</li>`).join('')}</ul>` : '<span class="rp-muted">Sin medidas registradas</span>'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="rp-muted">El plano aún no tiene riesgos de la MIPER vinculados a sus áreas.</p>';
  const warn = [];
  if (!L.summary.has_exit) warn.push('El plano no tiene salida de emergencia señalizada.');
  if (!L.summary.has_meeting_point) warn.push('El plano no tiene punto de encuentro o zona de seguridad.');
  if (status.outdated) warn.push('La matriz de riesgos cambió después de la última actualización de este mapa.');
  const css = `<style>
@page{size:${size} landscape;margin:9mm}
.rp-meta{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-bottom:10px}.rp-meta div{border:1px solid #d5dbd8;padding:5px 8px;font-size:11px}.rp-meta b{display:block;font-size:9px;text-transform:uppercase;letter-spacing:.06em;color:#5b6b66}
.rp-sheet{display:grid;grid-template-columns:minmax(0,1fr) 62mm;gap:12px;align-items:start}
.rp-map{border:1px solid #c9d1ce;background:#fff;display:flex;justify-content:center}
.rp-svg{width:100%;height:auto;max-height:${P.map}mm;display:block}
.rp-side h3{font:700 11px/1.2 Bahnschrift,"Arial Narrow",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#1c5a4c;margin:0 0 6px;border-bottom:1.5px solid #1c5a4c;padding-bottom:3px}
.rp-side h4{font-size:9.5px;text-transform:uppercase;letter-spacing:.05em;color:#5b6b66;margin:8px 0 3px}
.rp-side section{margin-bottom:10px}
.rp-side ul{list-style:none;margin:0;padding:0}
.rp-lvls li{display:flex;align-items:center;gap:6px;font-size:10.5px;margin:3px 0}.rp-lvls i{display:inline-block;width:20px;height:12px;border:1.5px solid}
.rp-signs li{display:flex;align-items:center;gap:6px;font-size:10px;line-height:1.15;margin:2px 0;break-inside:avoid}.rp-signs svg{flex:0 0 auto}
.rp-evac li{display:flex;align-items:center;gap:6px;font-size:10.5px;margin:4px 0}
.rp-n{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:50%;font-size:10.5px}
.rp-risks td{font-size:10.5px;padding:4px 6px}.rp-risks th{font-size:9px;padding:4px 6px}.rp-act{color:#5b6b66;font-size:9.5px;margin-top:2px}
.rp-lv{display:inline-block;border:1.5px solid;border-radius:3px;padding:0 5px;font-weight:600;font-size:10px;white-space:nowrap}
.rp-ctrl{margin:0;padding-left:14px}.rp-muted{color:#5b6b66}
.rp-note{margin-top:10px;padding:7px 10px;border-left:4px solid #1c5a4c;background:#eef5f2;font-size:11px}
.rp-warn{margin:0 0 10px;padding:7px 10px;border-left:4px solid #9a5b00;background:#fbe9c8;color:#7a4700;font-size:11px}
.rp-sign-off{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-top:22px;font-size:10.5px}.rp-sign-off div{border-top:1px solid #17211e;padding-top:4px;text-align:center}
h2.rp-h{font:700 13px Bahnschrift,"Arial Narrow",sans-serif;letter-spacing:.06em;text-transform:uppercase;margin:14px 0 4px;color:#1c5a4c}
@media print{.rp-break{break-before:page}.rp-sheet{break-inside:avoid}}
</style>`;
  const responsible = doc.responsible || responsibleFallback || '—';
  const body = `${css}
${warn.length ? `<div class="rp-warn">${warn.map(esc).join('<br>')}</div>` : ''}
<div class="rp-meta"><div><b>Lugar de trabajo</b>${esc(site.name)}${site.address ? `<br><span class="rp-muted">${esc(site.address)}</span>` : ''}</div>
<div><b>Responsable</b>${esc(responsible)}</div>
<div><b>Última actualización</b>${esc(fmtDate(map.updated_at))} · v${map.version}</div>
<div><b>Basado en la MIPER del</b>${map.iper_at ? esc(fmtDate(map.iper_at)) : 'Sin matriz registrada'}</div>
<div><b>Participación CPHS / Delegado</b>${esc(doc.participation || 'Pendiente de registrar')}</div></div>
<div class="rp-sheet"><div class="rp-map">${svg}</div>
<aside class="rp-side">
<section><h3>Nivel de riesgo del área</h3><ul class="rp-lvls">${lvlRows}</ul></section>
<section><h3>Evacuación</h3><ul class="rp-evac">
<li><svg width="38" height="12" viewBox="0 0 38 12"><defs><marker id="lg-a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0 10 5 0 10z" fill="#00843d"/></marker></defs><path d="M2 6h28" stroke="#00843d" stroke-width="3" stroke-dasharray="7 4" marker-end="url(#lg-a)"/></svg>Vía de evacuación</li>
<li>${signSvg('e_salida_der', 22, false)}Salida de emergencia${L.summary.has_exit ? '' : ' <b style="color:#b3261e">(falta)</b>'}</li>
<li>${signSvg('e_punto', 22, false)}Punto de encuentro${L.summary.has_meeting_point ? '' : ' <b style="color:#b3261e">(falta)</b>'}</li>
<li><svg width="22" height="22" viewBox="-12 -12 24 24"><circle r="10.5" fill="${LEVEL_STYLE.importante.mark}" stroke="#fff" stroke-width="2"/><text y="4" font-size="11" font-weight="700" fill="#fff" text-anchor="middle" font-family="Arial">1</text></svg>Riesgo numerado (ver tabla)</li></ul></section>
<section><h3>Señalética</h3>${signsHtml || '<p class="rp-muted">Sin señales en el plano.</p>'}</section>
</aside></div>
<h2 class="rp-h ${size === 'A4' ? 'rp-break' : ''}">Principales riesgos (MIPER)</h2>
${riskTable}
<div class="rp-note">Este mapa debe estar visible en el lugar de trabajo y actualizarse cuando cambie la matriz de riesgos (DS 44, art. 62), con participación del Comité Paritario o del Delegado de Seguridad. Guía MINTRAB Res. Ex. 129/2025.</div>
<div class="rp-sign-off"><div>Responsable de la elaboración</div><div>Comité Paritario / Delegado de Seguridad</div></div>`;
  return reportPage({ org, title, subtitle: `Plano ${size} · versión ${map.version} · actualizado ${fmtDateTime(map.updated_at)}`, body, client });
}
