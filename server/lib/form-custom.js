// Formularios editables por empresa: registros del SGI y programas, tipos de permiso de trabajo.
// Las definiciones de fábrica no cambian: cada empresa guarda solo sus diferencias.
import { HttpError } from './http.js';
import { CUSTOM_TYPES, REGISTERS } from './sgi-registers.js';
import { PERMIT_TYPES } from './permits.js';

const load = (db, orgId, kind) => Object.fromEntries(db.prepare('SELECT key, data_json FROM form_custom WHERE org_id = ? AND kind = ?').all(orgId, kind).map((r) => [r.key, JSON.parse(r.data_json)]));

export const registerCustoms = (db, orgId) => load(db, orgId, 'register');
export const registerCustom = (db, orgId, register) => registerCustoms(db, orgId)[register] ?? null;

export function saveCustom(db, orgId, kind, key, data, userId, now) {
  if (data === null) { db.prepare('DELETE FROM form_custom WHERE org_id = ? AND kind = ? AND key = ?').run(orgId, kind, key); return; }
  db.prepare(`INSERT INTO form_custom (org_id, kind, key, data_json, updated_by, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT (org_id, kind, key) DO UPDATE SET data_json = excluded.data_json, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(orgId, kind, key, JSON.stringify(data), userId, now);
}

const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const optionList = (v) => [...new Set((Array.isArray(v) ? v : []).map((o) => text(o, 120)).filter(Boolean))].slice(0, 60);
const slug = (s) => text(s, 40).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'campo';

// Valida la personalización de un registro.
export function cleanRegisterCustom(register, b) {
  const def = REGISTERS[register];
  const byK = Object.fromEntries(def.fields.map((f) => [f.k, f]));
  const out = { labels: {}, options: {}, hidden: [], help: {}, extra: [] };
  for (const [k, v] of Object.entries(b.labels ?? {})) if (byK[k] && text(v, 120) && text(v, 120) !== byK[k].label) out.labels[k] = text(v, 120);
  for (const [k, v] of Object.entries(b.help ?? {})) if (byK[k] && text(v, 300)) out.help[k] = text(v, 300);
  for (const [k, v] of Object.entries(b.options ?? {})) {
    if (byK[k]?.type !== 'select') continue;
    const list = optionList(v);
    if (!list.length) throw new HttpError(400, `${byK[k].label}: deja al menos una opción.`);
    if (list.join('|') !== byK[k].options.join('|')) out.options[k] = list;
  }
  out.hidden = [...new Set((b.hidden ?? []).filter((k) => byK[k] && !byK[k].required))];
  const used = new Set(def.fields.map((f) => f.k));
  for (const x of (Array.isArray(b.extra) ? b.extra : []).slice(0, 20)) {
    const label = text(x.label, 120);
    if (!label) continue;
    const type = CUSTOM_TYPES.includes(x.type) ? x.type : 'text';
    let k = typeof x.k === 'string' && /^c_[a-z0-9_]{1,44}$/.test(x.k) ? x.k : `c_${slug(label)}`;
    while (used.has(k)) k = `${k}_2`;
    used.add(k);
    const options = type === 'select' ? optionList(x.options) : undefined;
    if (type === 'select' && !options.length) throw new HttpError(400, `${label}: agrega las opciones de la lista.`);
    out.extra.push({ k, label, type, ...(options ? { options } : {}), required: x.required === true });
  }
  const empty = !Object.keys(out.labels).length && !Object.keys(out.options).length && !out.hidden.length && !Object.keys(out.help).length && !out.extra.length;
  return empty ? null : out;
}

// ───────────── Permisos de trabajo ─────────────
// custom por tipo: { name, checklist: [item], sections: [{ id, name, required, items: [item] }], requiredDoc, requiredDocs, requiresAst, disabled }
// item: { id, text, required (obligatorio, por defecto sí), allow_na (por defecto sí), options: [opciones predefinidas] }
// Tipos nuevos con clave "x_...". Los permisos de fábrica no cambian: cada empresa guarda solo sus diferencias.
const normItem = (it) => ({ id: it.id, text: it.text, required: it.required !== false, allow_na: it.allow_na !== false, ...(it.options?.length ? { options: it.options } : {}) });
const docsOf = (t) => [...new Set([...(Array.isArray(t.requiredDocs) ? t.requiredDocs : []), ...(t.requiredDoc ? [t.requiredDoc] : [])].filter(Boolean))];
function shapeType(t, extra) {
  const out = { ...t, ...extra };
  out.checklist = (out.checklist ?? []).map(normItem);
  out.sections = (out.sections ?? []).map((s) => ({ id: s.id, name: s.name, required: s.required !== false, items: (s.items ?? []).map(normItem) }));
  out.measurements = out.measurements ?? [];
  out.requiredDocs = docsOf(out);
  out.requiredDoc = out.requiredDocs[0] ?? undefined;
  out.requiresAst = out.requiresAst !== false;
  out.requiresCharla = out.requiresCharla !== false;
  out.checklists = out.checklists ?? [];
  return out;
}

export function permitTypesFor(db, orgId) {
  const custom = load(db, orgId, 'permit');
  const out = {};
  for (const [k, t] of Object.entries(PERMIT_TYPES)) {
    const c = custom[k];
    out[k] = c
      ? shapeType(t, { name: c.name || t.name, checklist: c.checklist?.length ? c.checklist : t.checklist, sections: c.sections ?? [], requiredDoc: c.requiredDoc ?? t.requiredDoc, requiredDocs: c.requiredDocs ?? (c.requiredDoc !== undefined ? [] : t.requiredDocs), requiresAst: c.requiresAst, requiresCharla: c.requiresCharla, checklists: c.checklists ?? [], disabled: Boolean(c.disabled), removed: Boolean(c.removed), customized: !c.untouched, builtin: true })
      : shapeType(t, { builtin: true });
  }
  for (const [k, c] of Object.entries(custom)) if (!PERMIT_TYPES[k]) out[k] = shapeType({ name: c.name, checklist: c.checklist, sections: c.sections ?? [], measurements: [], requiredDoc: c.requiredDoc || undefined, requiredDocs: c.requiredDocs ?? [] }, { requiresAst: c.requiresAst, requiresCharla: c.requiresCharla, checklists: c.checklists ?? [], disabled: Boolean(c.disabled), removed: Boolean(c.removed), customized: true, builtin: false });
  return out;
}
export const activePermitTypes = (db, orgId) => Object.fromEntries(Object.entries(permitTypesFor(db, orgId)).filter(([, t]) => !t.disabled));

function cleanItemList(raw, label, seen) {
  return (Array.isArray(raw) ? raw : []).slice(0, 40).map((it, i) => {
    const t = text(it?.text, 300);
    if (!t) return null;
    let id = typeof it.id === 'string' && /^[a-z0-9_]{1,24}$/.test(it.id) ? it.id : `u${Date.now().toString(36)}${seen.size}${i}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    const options = optionList(Array.isArray(it.options) ? it.options : String(it.options ?? '').split(/[,\n]/)).slice(0, 20);
    return { id, text: t, required: it.required !== false, allow_na: it.allow_na !== false, ...(options.length ? { options } : {}) };
  }).filter(Boolean);
}

export function cleanPermitCustom(key, b) {
  const base = PERMIT_TYPES[key];
  const name = text(b.name, 80) || base?.name;
  if (!name) throw new HttpError(400, 'Falta el nombre del permiso.');
  const seen = new Set();
  const checklist = cleanItemList(b.checklist, 'La verificación', seen);
  if (!checklist.length) throw new HttpError(400, 'Deja al menos una verificación en el permiso.');
  const secIds = new Set();
  const sections = (Array.isArray(b.sections) ? b.sections : []).slice(0, 10).map((s, i) => {
    const sname = text(s?.name, 120);
    if (!sname) return null;
    const items = cleanItemList(s.items, 'La pregunta', seen);
    if (!items.length) throw new HttpError(400, `El checklist "${sname}" no tiene preguntas.`);
    let id = typeof s.id === 'string' && /^s[a-z0-9_]{1,24}$/.test(s.id) ? s.id : `s${Date.now().toString(36)}${i}`;
    while (secIds.has(id)) id = `${id}x`;
    secIds.add(id);
    return { id, name: sname, required: s.required !== false, items };
  }).filter(Boolean);
  const requiredDocs = [...new Set([...(Array.isArray(b.requiredDocs) ? b.requiredDocs : []), ...(b.requiredDoc ? [b.requiredDoc] : [])].map((d) => text(d, 80)).filter(Boolean))].slice(0, 10);
  const docs = b.requiredDocs === undefined && b.requiredDoc === undefined && base?.requiredDoc ? [base.requiredDoc] : requiredDocs;
  // Checklists de terreno que el tipo de permiso exige, cada cuántos días (1 = el mismo día, 7 = una vez a la semana).
  const pchecks = (Array.isArray(b.checklists) ? b.checklists : []).slice(0, 10)
    .map((x) => ({ template_id: text(x?.template_id, 60), days: Math.min(31, Math.max(1, Math.round(Number(x?.days) || 1))) }))
    .filter((x) => x.template_id);
  return { name, checklist, sections, requiredDoc: docs[0] ?? '', requiredDocs: docs, requiresAst: b.requiresAst !== false, requiresCharla: b.requiresCharla !== false, disabled: b.disabled === true, checklists: pchecks };
}

// Documentos que todo ejecutante debe tener al día para cualquier permiso (además de los del tipo).
export const DEFAULT_GENERAL_DOCS = ['Contrato', 'ODI', 'Inducción', 'EPP'];
export function permitDocRules(db, orgId) {
  const c = load(db, orgId, 'permit_rules').docs ?? null;
  const required = db.prepare('SELECT name FROM document_types WHERE org_id = ? AND required = 1 AND COALESCE(archived, 0) = 0').all(orgId).map((r) => r.name);
  if (c?.all === true) return { general_docs: required, all: true, customized: true };
  if (Array.isArray(c?.general_docs)) return { general_docs: c.general_docs.filter((d) => required.includes(d)), all: false, customized: true };
  // Por defecto: sin todos los documentos obligatorios al día no se da permiso de trabajo.
  return { general_docs: required, all: true, customized: false };
}
export function cleanPermitDocRules(db, orgId, b) {
  if (b.reset === true) return null;
  const names = new Set(db.prepare('SELECT name FROM document_types WHERE org_id = ?').all(orgId).map((r) => r.name));
  if (b.all === true) return { all: true };
  return { general_docs: [...new Set((Array.isArray(b.general_docs) ? b.general_docs : []).filter((d) => names.has(d)))] };
}
// Checklists que la cuadrilla debe tener hechos el mismo día y en la misma obra antes de solicitar un permiso
// (p. ej. herramientas, EPP y camión). Por defecto ninguno.
export function permitChecklistRules(db, orgId) {
  const ids = load(db, orgId, 'permit_rules').checklists?.template_ids ?? [];
  const names = new Map(db.prepare('SELECT id, name FROM templates WHERE org_id = ?').all(orgId).map((t) => [t.id, t.name]));
  return { templates: ids.filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) })) };
}
// Checklists exigidos para un tipo de permiso: los de todo permiso (del día) más los del tipo, con su frecuencia.
export function permitChecklistsFor(db, orgId, type) {
  const base = permitChecklistRules(db, orgId).templates.map((t) => ({ ...t, days: 1 }));
  const names = new Map(db.prepare('SELECT id, name FROM templates WHERE org_id = ? AND COALESCE(archived, 0) = 0').all(orgId).map((t) => [t.id, t.name]));
  const own = (type?.checklists ?? []).filter((x) => names.has(x.template_id) && !base.some((b) => b.id === x.template_id))
    .map((x) => ({ id: x.template_id, name: names.get(x.template_id), days: x.days }));
  return [...base, ...own];
}
export function cleanPermitChecklistRules(db, orgId, b) {
  const valid = new Set(db.prepare('SELECT id FROM templates WHERE org_id = ?').all(orgId).map((t) => t.id));
  const ids = [...new Set((Array.isArray(b.template_ids) ? b.template_ids : []).map(String).filter((id) => valid.has(id)))].slice(0, 20);
  return ids.length ? { template_ids: ids } : null;
}
export const newPermitKey = (name) => `x_${slug(name).slice(0, 30)}`;
