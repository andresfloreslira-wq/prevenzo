// Formatos propios de cada empresa: se sube el Word, el sistema detecta qué rellenar y
// cada charla, AST o inspección se descarga sobre ese formato (Word idéntico o vista para PDF).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const FORMATS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../formats');
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { bool, oneOf, str, uuid } from '../lib/validate.js';
import { DOCX_MIME, decodeDataUrl, readStored, storeUpload } from '../lib/uploads.js';
import { FIELD_DEFS, analyzeDocx, fillDocx } from '../lib/docx.js';
import { docxToHtml } from '../lib/docx-html.js';
import { formatRut } from '../lib/rut.js';
import { scopeClause } from '../lib/queries.js';
import { can } from '../lib/rules.js';
import { astTemplate, loadAstRecord } from '../lib/ast.js';
import { GUIDES, guideDocData, guideFromFullAst, guideOf, guideSample, translateGuide } from '../lib/ast-guide.js';
import { permitTypesFor } from '../lib/form-custom.js';
import { aiEnabled, askClaude } from '../lib/sgi-ai.js';
import { aiKey, aiModel } from '../lib/ai-config.js';
import { extraDocData } from '../lib/form-fields.js';

const KINDS = ['asistencia', 'ast', 'inspeccion', 'epp', 'permiso'];
export const KIND_LABEL = { asistencia: 'Registro de asistencia (charlas)', ast: 'AST', inspeccion: 'Checklist en terreno', epp: 'Entrega de EPP (por trabajador)', permiso: 'Permiso de trabajo' };
const M = { module: 'formatos' };
const MAX_DOCX = 8 * 1024 * 1024;

const fmtDate = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}-${m}-${y}`; };
const localDay = (iso) => { const d = new Date(iso); return fmtDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); };

// ───────────── Acceso a los formatos de una empresa (la propia o, para la plataforma, cualquiera) ─────────────
function loadForm(db, orgId, id) {
  const f = db.prepare('SELECT * FROM form_templates WHERE id = ? AND org_id = ?').get(id, orgId);
  if (!f) throw new HttpError(404, 'El formato no existe.');
  return { ...f, mapping: JSON.parse(f.mapping_json), active: Boolean(f.active) };
}

const fileOf = (ctx, form) => readStored(ctx.dataDir, ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(form.file_id));

// Valida un mapeo editado: solo coordenadas dentro del documento y claves conocidas.
function cleanMapping(mapping, outline) {
  const okRef = (at) => at && Number.isInteger(at.t) && Number.isInteger(at.r) && Number.isInteger(at.c) && outline[at.t]?.[at.r]?.[at.c];
  const fields = (mapping.fields ?? []).filter((f) => typeof f.key === 'string' && /^[a-z_0-9]{2,40}$/.test(f.key) && okRef(f.at))
    .map((f) => ({ key: f.key, label: String(f.label ?? '').slice(0, 80), at: { t: f.at.t, r: f.at.r, c: f.at.c }, image: f.key.startsWith('firma'), ...(f.in_cell ? { in_cell: true } : {}) }));
  const marks = (mapping.marks ?? []).filter((m) => typeof m.key === 'string' && m.key.length <= 60 && okRef(m.at))
    .map((m) => ({ key: m.key, label: String(m.label ?? m.key).slice(0, 60), at: { t: m.at.t, r: m.at.r, c: m.at.c } }));
  return { ...mapping, fields, marks, rules: mapping.rules ?? {} };
}

function summary(form) {
  return {
    id: form.id, kind: form.kind, kind_label: KIND_LABEL[form.kind], name: form.name, code: form.code, active: Boolean(form.active),
    inspection_template_id: form.inspection_template_id, permit_type: form.permit_type ?? null, created_at: form.created_at, updated_at: form.updated_at,
    fields: (form.mapping?.fields ?? JSON.parse(form.mapping_json).fields).length,
    has_attendees: Boolean((form.mapping ?? JSON.parse(form.mapping_json)).attendees),
    has_epp_rows: Boolean((form.mapping ?? JSON.parse(form.mapping_json)).epp_rows),
    checklist_items: (form.mapping ?? JSON.parse(form.mapping_json)).checklist?.items?.length ?? 0,
  };
}

export function listForms(db, orgId) {
  return db.prepare('SELECT * FROM form_templates WHERE org_id = ? ORDER BY active DESC, kind, name').all(orgId).map(summary);
}

export function uploadForm(ctx, orgId, body) {
  const prepared = decodeDataUrl(body.data_url, [DOCX_MIME], 'El formato', MAX_DOCX);
  let analysis;
  try { analysis = analyzeDocx(prepared.buf); } catch (err) { throw new HttpError(400, err.message); }
  const kind = body.kind ? oneOf(body.kind, KINDS, 'El tipo') : (analysis.kind === 'otro' ? 'asistencia' : analysis.kind);
  const name = str(body.name, 'El nombre', { max: 160, optional: true }) ?? ([analysis.code, analysis.title].filter(Boolean).join(' · ') || 'Formato');
  // Regla por defecto para marcar el motivo en registros de asistencia (CHARLA para charlas de 5 minutos).
  const rules = {};
  const charla = analysis.marks.find((m) => m.key.includes('charla'));
  if (charla) rules.charla5 = [charla.key];
  const otra = analysis.marks.find((m) => m.key === 'otra' || m.key === 'otro');
  if (otra) rules.ast = [otra.key];
  const mapping = { fields: analysis.fields, marks: analysis.marks, attendees: analysis.attendees, checklist: analysis.checklist, epp_rows: analysis.epp_rows ?? null, rules };

  return tx(ctx.db, () => {
    const fileId = storeUpload(ctx.db, ctx.dataDir, { orgId, userId: ctx.user.id }, prepared, String(body.filename ?? 'formato.docx').slice(0, 120));
    const id = randomUUID();
    let templateId = null;
    // Cargado desde un checklist existente: queda ligado a ese checklist.
    if (kind === 'inspeccion' && body.inspection_template_id) {
      templateId = uuid(body.inspection_template_id, 'El checklist');
      if (!ctx.db.prepare('SELECT 1 FROM templates WHERE id = ? AND org_id = ?').get(templateId, orgId)) throw new HttpError(400, 'El checklist no existe.');
    }
    const permitType = kind === 'permiso' ? str(body.permit_type, 'El tipo de permiso', { max: 60 }) : null;
    if (permitType && !permitTypesFor(ctx.db, orgId)[permitType]) throw new HttpError(400, 'El tipo de permiso no existe.');
    // Inspección: crea también la plantilla de checklist de Prevenzo con las mismas preguntas, en el mismo orden.
    if (kind === 'inspeccion' && !templateId && analysis.checklist?.items.length && body.create_template !== false) {
      templateId = randomUUID();
      const items = analysis.checklist.items.map((it, i) => ({ id: `q${i + 1}`, text: it.text.slice(0, 300), severity: 'grave', num: it.num }));
      let tname = (analysis.title || name).slice(0, 150);
      if (ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ?').get(orgId, tname)) tname = `${tname} (${analysis.code ?? 'formato'})`.slice(0, 160);
      if (ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ?').get(orgId, tname)) tname = `${tname} ${id.slice(0, 4)}`;
      ctx.db.prepare('INSERT INTO templates (id, org_id, name, items_json) VALUES (?,?,?,?)').run(templateId, orgId, tname, JSON.stringify(items));
    }
    // Un formato nuevo reemplaza al anterior como el activo: por tipo; los checklist por checklist y los permisos por tipo de permiso.
    if (kind === 'inspeccion') { if (templateId) ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'inspeccion' AND inspection_template_id = ?").run(orgId, templateId); }
    else if (kind === 'permiso') ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'permiso' AND permit_type = ?").run(orgId, permitType);
    else ctx.db.prepare('UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = ?').run(orgId, kind);
    ctx.db.prepare(`INSERT INTO form_templates (id, org_id, kind, name, code, file_id, mapping_json, inspection_template_id, permit_type, created_by)
                    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(id, orgId, kind, name, analysis.code, fileId, JSON.stringify(mapping), templateId, permitType, ctx.user.id);
    return { id, kind, name, code: analysis.code, detected: { fields: analysis.fields.length, marks: analysis.marks.length, attendees: Boolean(analysis.attendees), epp_rows: Boolean(analysis.epp_rows), checklist: analysis.checklist?.items.length ?? 0 }, inspection_template_id: templateId };
  });
}

// Datos de ejemplo para la vista previa: muestra dónde cae cada campo.
function previewData(mapping) {
  const fields = Object.fromEntries((mapping.fields ?? []).filter((f) => !f.image).map((f) => [f.key, `«${FIELD_DEFS[f.key.replace(/_\d+$/, '')]?.label ?? f.key}»`]));
  return {
    fields,
    marks: [],
    attendees: mapping.attendees ? [{ name: '«Nombre»', rut: '«RUT»', cargo: '«Cargo»', empresa: '«Empresa»' }] : [],
    epp_rows: mapping.epp_rows ? [{ fecha: '«Fecha»', item: '«Elemento»', qty: '«Cant.»', talla: '«Talla»', motivo: '«Motivo»', entregado: '«Entregado por»' }] : [],
    answers: [],
  };
}

// Formato de AST de una empresa con la AST guiada activa: lo llena la guía (casillas, medidas, pasos y firmas), no el mapeo de campos.
const guideFor = (ctx, orgId, form) => (form.kind === 'ast' ? guideOf(astTemplate(ctx.db, orgId)) : null);
// Datos de ejemplo para mostrar el formato lleno: con guía, una AST de ejemplo marcada tal como saldrá desde terreno.
function sampleData(form, guide) {
  if (!guide) return previewData(form.mapping);
  return { fields: {}, marks: [], attendees: form.mapping.attendees ? [{ name: '«Nombre»', rut: '«RUT»', cargo: '«Cargo»', empresa: '«Empresa»' }] : [],
    guide: guideDocData(guide, guideSample(guide), { emitter: '«Supervisor»', signature: null, date: '«Fecha»', start: '08:30', end: null, authorizer: null }) };
}

export function formDetail(ctx, orgId, id) {
  const form = loadForm(ctx.db, orgId, id);
  const buf = fileOf(ctx, form);
  const outline = analyzeDocx(buf).outline;
  const guide = guideFor(ctx, orgId, form);
  const labels = {};
  if (!guide) {
    for (const f of form.mapping.fields) labels[`${f.at.t}.${f.at.r}.${f.at.c}`] = FIELD_DEFS[f.key.replace(/_\d+$/, '').replace(/^firma.*/, 'firma')]?.label ?? f.key;
    for (const m of form.mapping.marks) labels[`${m.at.t}.${m.at.r}.${m.at.c}`] = 'X';
  }
  const filled = fillDocx(buf, form.mapping, sampleData(form, guide));
  return {
    ...summary(form),
    guide: guide ? { key: guide.key, name: guide.name } : null,
    mapping: form.mapping,
    outline,
    field_defs: Object.fromEntries(Object.entries(FIELD_DEFS).map(([k, d]) => [k, d.label])),
    preview_html: docxToHtml(filled, { fragment: true, refs: true, labels }),
  };
}

export function patchForm(ctx, orgId, id, b) {
  const form = loadForm(ctx.db, orgId, id);
  const outline = analyzeDocx(fileOf(ctx, form)).outline;
  const mapping = b.mapping ? cleanMapping({ ...form.mapping, ...b.mapping }, outline) : form.mapping;
  const kind = b.kind !== undefined ? oneOf(b.kind, KINDS, 'El tipo') : form.kind;
  let templateId = form.inspection_template_id;
  if (b.inspection_template_id !== undefined) {
    templateId = b.inspection_template_id ? uuid(b.inspection_template_id, 'La plantilla') : null;
    if (templateId && !ctx.db.prepare('SELECT 1 FROM templates WHERE id = ? AND org_id = ?').get(templateId, orgId)) throw new HttpError(400, 'La plantilla de inspección no existe.');
  }
  const active = b.active !== undefined ? (bool(b.active, 'El estado') ? 1 : 0) : (form.active ? 1 : 0);
  tx(ctx.db, () => {
    if (active && kind === 'permiso') ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'permiso' AND permit_type = ? AND id <> ?").run(orgId, form.permit_type, id);
    else if (active && kind === 'inspeccion' && templateId) ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'inspeccion' AND inspection_template_id = ? AND id <> ?").run(orgId, templateId, id);
    else if (active && kind !== 'inspeccion') ctx.db.prepare('UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = ? AND id <> ?').run(orgId, kind, id);
    ctx.db.prepare('UPDATE form_templates SET name = ?, kind = ?, mapping_json = ?, inspection_template_id = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(b.name !== undefined ? str(b.name, 'El nombre', { max: 160 }) : form.name, kind, JSON.stringify(mapping), templateId, active, ctx.now().toISOString(), id);
  });
  return { id, ok: true };
}

// ───────────── IA opcional: propone el mapeo de formatos poco comunes ─────────────
export async function aiMapping(ctx, orgId, id) {
  const key = aiKey();
  if (!key) throw new HttpError(503, 'La detección con IA no está activada: falta la clave de IA (Plataforma → Inteligencia artificial).');
  const form = loadForm(ctx.db, orgId, id);
  const analysis = analyzeDocx(fileOf(ctx, form));
  const outline = analysis.outline.map((rows, t) => rows.map((cells, r) => cells.map((c, ci) => `[${t}.${r}.${ci}]${c.text ? ` ${c.text.slice(0, 60)}` : ' (vacía)'}`).join(' | ')).join('\n')).join('\n---\n');
  const keys = Object.entries(FIELD_DEFS).map(([k, d]) => `${k}: ${d.label}`).join('; ');
  const prompt = `Este es el contenido de las tablas de un formato Word de prevención de riesgos (${KIND_LABEL[form.kind]}). Cada celda aparece como [tabla.fila.celda] texto.\n\n${outline}\n\n`
    + `Indica en qué celda VACÍA va cada dato. Claves disponibles: ${keys}; para firmas usa firma_relator, firma_evaluador o firma_responsable. `
    + 'También indica casillas para marcar con X (motivo, área, etc.). Responde solo JSON: {"fields":[{"key":"relator","t":0,"r":0,"c":1}],"marks":[{"key":"charla","label":"CHARLA","t":0,"r":2,"c":5}]}';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: aiModel(), max_tokens: 2000, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(60000),
  }).catch(() => null);
  if (!res?.ok) throw new HttpError(502, 'El servicio de IA no respondió. Inténtalo de nuevo o ajusta los campos a mano.');
  const data = await res.json();
  const text = data.content?.map((c) => c.text ?? '').join('') ?? '';
  let proposal;
  try { proposal = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)); } catch { throw new HttpError(502, 'La IA no devolvió una propuesta válida.'); }
  const fields = (proposal.fields ?? []).map((f) => ({ key: f.key, label: FIELD_DEFS[String(f.key).replace(/_\d+$/, '').replace(/^firma.*/, 'firma')]?.label ?? f.key, at: { t: f.t, r: f.r, c: f.c } }));
  const marks = (proposal.marks ?? []).map((m) => ({ key: String(m.key ?? m.label ?? '').toLowerCase(), label: m.label ?? m.key, at: { t: m.t, r: m.r, c: m.c } }));
  // Lo de la IA reemplaza a lo detectado para las mismas claves.
  const merged = {
    ...form.mapping,
    fields: [...form.mapping.fields.filter((f) => !fields.some((x) => x.key === f.key)), ...fields],
    marks: marks.length ? marks : form.mapping.marks,
  };
  const clean = cleanMapping(merged, analysis.outline);
  ctx.db.prepare('UPDATE form_templates SET mapping_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(clean), ctx.now().toISOString(), id);
  return { fields: clean.fields.length, marks: clean.marks.length };
}

// ───────────── Relleno con datos reales ─────────────
function charlaData(ctx, charlaId, form) {
  const scope = scopeClause(ctx, 'c.site_id');
  const c = ctx.db.prepare(`SELECT c.*, s.name AS site_name, s.client_name, s.address AS site_address, u.full_name AS conducted_by_name, u.role AS conducted_by_role, (SELECT job_title FROM workers WHERE id = u.worker_id) AS conducted_by_cargo FROM charlas c JOIN sites s ON s.id = c.site_id
    JOIN users u ON u.id = c.conducted_by WHERE c.id = ? AND c.org_id = ?${scope.sql}`).get(charlaId, ctx.user.org_id, ...scope.params);
  if (!c) throw new HttpError(404, 'El registro no existe.');
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  const people = ctx.db.prepare(`SELECT w.full_name, w.rut, w.job_title, a.signature_png FROM charla_attendees a JOIN workers w ON w.id = a.worker_id
    WHERE a.charla_id = ? ORDER BY w.full_name`).all(c.id);
  // Charla de 5 minutos sin duración registrada: se cuentan sus 5 minutos.
  if (!c.duration_min && c.kind === 'charla5') c.duration_min = 5;
  const hours = c.duration_min ? c.duration_min / 60 : null;
  const num = (n) => n.toLocaleString('es-CL', { maximumFractionDigits: 1 });
  const fields = {
    relator: c.conducted_by_name, fecha: localDay(c.performed_at), lugar: c.client_name && c.client_name !== c.site_name ? `${c.site_name} · ${c.client_name}` : c.site_name,
    temas: [c.topic, c.notes].filter(Boolean).join('\n'), empresa: org.name, total_participantes: String(people.length),
    duracion: hours ? (c.duration_min < 60 ? `${c.duration_min} min` : `${num(hours)} h`) : '', total_hhc: hours ? num(hours * people.length) : '',
    evaluador: c.conducted_by_name, firma_relator: c.relator_signature, firma_evaluador: c.relator_signature,
  };
  // AST con análisis por pasos: la descripción va en "temas" y la secuencia con peligros y controles en "comentarios".
  const ast = c.kind === 'ast' ? loadAstRecord(ctx.db, c.id) : null;
  if (ast) {
    fields.temas = [c.topic, ast.description].filter(Boolean).join('\n');
    fields.comentarios = ast.steps.map((s, i) => `${i + 1}. ${s.text}: ${s.rows.map((r) => `${r.hazard} → ${r.risk} → ${r.control}${r.responsible ? ` (${r.responsible})` : ''}`).join(' | ')}`).join('\n');
    if (ast.authorized_by_name) fields.responsable = ast.authorized_by_name;
  }
  // AST guiada: lo marcado en terreno se marca igual en el Word (casillas, medidas, verificación, pasos y firmas).
  // Una AST hecha con el «formato completo» en una empresa cuyo Word es el de la guía se traduce a la guía: si no, los
  // pasos caían en «Qué se corrigió», la dirección quedaba con el nombre de la obra y no se marcaba ninguna casilla.
  const hour = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }) : null);
  const orgGuide = ast && !ast.guide ? guideFor(ctx, ctx.user.org_id, form) : null;
  const astForDoc = orgGuide ? {
    ...ast,
    guide: guideFromFullAst(orgGuide, ast, { topic: c.topic, hour: Number(hour(c.performed_at)?.slice(0, 2) ?? 12) }),
    // guideDocData salta el primer paso (en la guía es el resumen de riesgos); aquí todos los pasos son de la tarea.
    steps: [{ text: '', rows: [] }, ...ast.steps],
  } : (ast ? { ...ast } : ast);
  // Una AST hecha con la guía anterior se descarga igual en el formato vigente de la empresa (p. ej. F020 → REG-SSTMA-012).
  const current = astForDoc?.guide ? guideFor(ctx, ctx.user.org_id, form) : null;
  let guideDef = astForDoc?.guide ? GUIDES[astForDoc.guide.key] : null;
  if (current && guideDef && current.key !== guideDef.key) {
    astForDoc.guide = translateGuide(astForDoc.guide, current);
    guideDef = current;
  }
  const guide = guideDef ? guideDocData(guideDef, astForDoc, {
    emitter: c.conducted_by_name, signature: c.relator_signature, date: fields.fecha, start: hour(c.performed_at), end: hour(ast.closed_at), site: fields.lugar,
    authorizer: ast.authorized_by_name ? {
      name: ast.authorized_by_name, signature: ast.auth_signature, time: hour(ast.authorized_at), note: ast.auth_note,
      prevention: ['prevencionista', 'admin_org'].includes(ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(ast.authorized_by)?.role),
    } : null,
  }) : null;
  // Charla (no AST): lo que el formato de la empresa pide por su etiqueta (p. ej. B&M-SGI-HSEQ-F019) se llena solo:
  // hora de término, área, tipo de actividad, horas de cada asistente, total HH y el bloque de firma del relator.
  const ROLE_CARGO = { prevencionista: 'Prevencionista de riesgos', supervisor: 'Supervisor', admin_org: 'Administrador', gerencia: 'Gerencia' };
  // Cargo del relator: el de su ficha de trabajador (vinculada o con su mismo nombre) o, si no, el de su rol.
  const words = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/\s+/).filter(Boolean);
  const mine = words(c.conducted_by_name);
  const twin = c.conducted_by_cargo ? null : ctx.db.prepare('SELECT full_name, job_title FROM workers WHERE org_id = ? AND job_title IS NOT NULL').all(ctx.user.org_id)
    .find((w) => mine.length >= 2 && mine.every((x) => words(w.full_name).includes(x)));
  fields.cargo = c.conducted_by_cargo || twin?.job_title || ROLE_CARGO[c.conducted_by_role] || '';
  const each = hours ? num(hours) : '';
  const extra = !guide && c.kind === 'charla5' ? {
    cells: [
      { labels: ['Hora término', 'Hora de término'], value: c.duration_min ? hour(new Date(new Date(c.performed_at).getTime() + c.duration_min * 60000).toISOString()) : '' },
      { labels: ['Área / faena', 'Área', 'Faena'], value: c.client_name && c.client_name !== c.site_name ? c.client_name : (c.site_address ?? '') },
      { labels: ['Total horas hombre (HH)', 'Total horas hombre', 'Total HH'], value: fields.total_hhc, side: true },
    ],
    sections: [{ all: ['Charla de 5 minutos', 'Charla operacional / integral', 'Inducción', 'Capacitación', 'ODI / Derecho a saber (DAS)', 'Otro'], on: [c.program ? 'Capacitación' : 'Charla de 5 minutos'] }],
    inline: [{ label: 'N° de asistentes', value: String(people.length) }, { label: 'Total HH', value: fields.total_hhc }],
    signs: [{ labels: ['Firma del relator'], name: c.conducted_by_name, cargo: fields.cargo, date: fields.fecha, signature: c.relator_signature }],
  } : null;
  fields.hora = fields.hora || hour(c.performed_at);
  // Con guía, cada dato va en el recuadro de su etiqueta: los campos sueltos del mapeo (lugar, comentarios…) no se escriben encima.
  return {
    name: `${form.code ?? 'Registro'} ${c.topic}`.slice(0, 80),
    data: {
      fields: guide ? {} : fields, marks: guide ? [] : (form.mapping.rules?.[c.kind] ?? []), ...(guide ? { guide } : extra ? { guide: extra } : {}),
      attendees: people.map((p) => ({ name: p.full_name, rut: formatRut(p.rut), cargo: p.job_title ?? '', empresa: org.name, firma: p.signature_png, horas: each })),
    },
  };
}

// Entregas de EPP de un trabajador (opcionalmente entre fechas): cada fila con su firma.
export function eppData(ctx, workerId, form, { from = null, to = null } = {}) {
  const scope = scopeClause(ctx, 'w.site_id');
  const w = ctx.db.prepare(`SELECT w.*, s.name AS site_name, s.client_name FROM workers w LEFT JOIN sites s ON s.id = w.site_id
    WHERE w.id = ? AND w.org_id = ?${scope.sql}`).get(workerId, ctx.user.org_id, ...scope.params);
  if (!w) throw new HttpError(404, 'El trabajador no existe.');
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  const rows = ctx.db.prepare(`SELECT e.delivered_on, e.quantity, e.talla, e.motivo, e.signature_png, i.name AS item_name, u.full_name AS by_name
    FROM epp_deliveries e JOIN epp_items i ON i.id = e.item_id LEFT JOIN users u ON u.id = e.delivered_by
    WHERE e.worker_id = ? AND e.org_id = ?${from ? ' AND e.delivered_on >= ?' : ''}${to ? ' AND e.delivered_on <= ?' : ''}
    ORDER BY e.delivered_on, e.created_at`).all(w.id, ctx.user.org_id, ...[from, to].filter(Boolean));
  const last = rows.at(-1);
  const fields = {
    fecha: fmtDate(ctx.today), trabajador: w.full_name, rut: formatRut(w.rut), cargo: w.job_title ?? '', empresa: org.name,
    lugar: w.site_name ? (w.client_name ? `${w.site_name} · ${w.client_name}` : w.site_name) : '',
    entregado_por: last?.by_name ?? '', responsable: last?.by_name ?? '',
    firma_trabajador: last?.signature_png ?? null, firma_relator: last?.signature_png ?? null,
  };
  return {
    name: `${form.code ?? 'Entrega EPP'} ${w.full_name}`.slice(0, 80),
    data: {
      fields, marks: [],
      epp_rows: rows.map((r) => ({ fecha: fmtDate(r.delivered_on), item: r.item_name, qty: String(r.quantity), talla: r.talla ?? '', motivo: r.motivo ?? '', entregado: r.by_name ?? '', firma: r.signature_png })),
    },
  };
}

function inspectionData(ctx, inspectionId, form) {
  const scope = scopeClause(ctx, 'i.site_id');
  const i = ctx.db.prepare(`SELECT i.*, s.name AS site_name, s.client_name, t.items_json, t.fields_json, u.full_name AS inspector_name FROM inspections i
    JOIN sites s ON s.id = i.site_id JOIN templates t ON t.id = i.template_id JOIN users u ON u.id = i.inspector_id
    WHERE i.id = ? AND i.org_id = ?${scope.sql}`).get(inspectionId, ctx.user.org_id, ...scope.params);
  if (!i) throw new HttpError(404, 'La inspección no existe.');
  if (i.status !== 'realizada') throw new HttpError(409, 'La inspección aún no se realiza.');
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  const items = JSON.parse(i.items_json);
  const answers = JSON.parse(i.answers_json ?? '[]');
  const findings = ctx.db.prepare(`SELECT f.number, f.description, u.full_name AS assignee FROM findings f LEFT JOIN users u ON u.id = f.assignee_id
    WHERE f.inspection_id = ? ORDER BY f.number`).all(i.id);
  const comments = findings.map((f) => `H-${String(f.number).padStart(4, '0')}: ${f.description}${f.assignee ? ` (responsable: ${f.assignee})` : ''}`);
  // Datos que la persona llenó (patente, kilometraje, resultado, firma…): cada uno va al recuadro del Word que lleva su etiqueta.
  const extraFields = JSON.parse(i.fields_json || '[]');
  const hour = new Date(i.performed_at).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false });
  const extra = JSON.parse(i.extra_json || '{}');
  let guide = extraFields.length ? extraDocData(extraFields, extra, { name: i.inspector_name, time: hour, notes: form.mapping.fields.some((f) => f.key.startsWith('comentarios')) ? [] : comments }) : null;
  // Totales que algunos formatos piden (p. ej. Fresh Eyes: conductas seguras, en riesgo y % de conducta segura).
  guide = guide ?? { cells: [], sections: [], signs: [], blocks: [] };
  // Sin lista SÍ/NO en el Word (registro por filas, como el F034): cada pregunta respondida es una fila.
  if (!form.mapping.checklist) {
    const colorF = extraFields.find((f) => /bimestre|color/i.test(f.label));
    const color = colorF ? String(extra[colorF.k] ?? '').split(/\s+/).pop() : '';
    guide.tool_rows = answers.filter((a) => a.result !== 'na').map((a) => { const it = items.find((x) => x.id === a.item_id); return { text: it?.text ?? '', ok: a.result === 'cumple', color, note: a.note ?? '' }; })
      .filter((t) => !/^(se |las |los |el |la )/i.test(t.text))
      .map((t) => ({ ...t, name: t.text.split(/[:·]| en buen estado| sin | con /)[0].trim() }));
  }
  // Quien inspecciona también es «el trabajador» del formato (conductor, técnico): su RUT y cargo salen de su ficha, si la tiene.
  const person = ctx.db.prepare('SELECT rut, job_title FROM workers WHERE org_id = ? AND lower(trim(full_name)) = lower(trim(?)) AND active = 1 LIMIT 1').get(ctx.user.org_id, i.inspector_name ?? '');
  const filledRut = extraFields.find((f) => /^rut(_|$)/.test(f.k) && extra[f.k])?.k;
  const counted = guide.tool_rows ?? answers.filter((a) => a.result !== 'na').map((a) => ({ ok: a.result === 'cumple' }));
  const nOk = counted.filter((x) => x.ok).length, nNo = counted.length - nOk;
  guide.cells.push(
    { labels: ['N° conductas seguras (S)', 'N° conductas seguras', 'Total cumple', 'Total sí', 'Aptas y marcadas'], value: String(nOk) },
    { labels: ['N° conductas en riesgo (R)', 'N° conductas en riesgo', 'Total no cumple', 'Total no', 'Retiradas (no aptas)'], value: String(nNo) },
    { labels: ['Total inspeccionadas'], value: String(nOk + nNo) },
    { labels: ['% conducta segura = S ÷ (S + R) × 100', '% conducta segura', '% cumplimiento = sí ÷ (sí + no) × 100', '% cumplimiento', '% de cumplimiento'], value: nOk + nNo ? `${Math.round((nOk * 100) / (nOk + nNo))} %` : '' },
  );
  return {
    name: `${form.code ?? 'Inspección'} ${fmtDate(i.performed_at)}`,
    data: {
      ...(guide ? { guide } : {}),
      fields: {
        evaluador: i.inspector_name, fecha: localDay(i.performed_at), hora: new Date(i.performed_at).toLocaleTimeString('es-CL', { timeZone: 'America/Santiago', hour: '2-digit', minute: '2-digit', hour12: false }), empresa: org.name, lugar: i.client_name ? `${i.site_name} · ${i.client_name}` : i.site_name,
        responsable: findings.find((f) => f.assignee)?.assignee ?? '', comentarios: comments.join('\n'),
        trabajador: i.inspector_name, rut: filledRut ? extra[filledRut] : person?.rut ?? '', cargo: person?.job_title ?? '',
      },
      // Cada pregunta de la plantilla se cruza con la del formato por su número (o por su orden).
      answers: answers.map((a) => {
        const idx = items.findIndex((it) => it.id === a.item_id);
        const num = items[idx]?.num ?? idx + 1;
        return { num, answer: a.result === 'cumple' ? 'si' : a.result === 'no_cumple' ? 'no' : 'na' };
      }),
    },
  };
}

// Permiso de trabajo: datos del permiso, verificaciones respondidas (por su orden) y ejecutantes con su firma.
function permitData(ctx, permitId, form) {
  const scope = scopeClause(ctx, 'p.site_id');
  const p = ctx.db.prepare(`SELECT p.*, s.name AS site_name, s.client_name, r.full_name AS requested_by_name, a.full_name AS approved_by_name FROM permits p
    JOIN sites s ON s.id = p.site_id JOIN users r ON r.id = p.requested_by LEFT JOIN users a ON a.id = p.approved_by
    WHERE p.id = ? AND p.org_id = ?${scope.sql}`).get(permitId, ctx.user.org_id, ...scope.params);
  if (!p) throw new HttpError(404, 'El permiso no existe.');
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  const type = permitTypesFor(ctx.db, ctx.user.org_id)[p.type] ?? { name: p.type, checklist: [], measurements: [] };
  const checklist = JSON.parse(p.checklist_json ?? '[]');
  const meas = p.measurements_json ? JSON.parse(p.measurements_json) : {};
  const people = ctx.db.prepare(`SELECT w.full_name, w.rut, w.job_title, pw.signature_png FROM permit_workers pw JOIN workers w ON w.id = pw.worker_id
    WHERE pw.permit_id = ? ORDER BY w.full_name`).all(p.id);
  const ANS = { si: 'Sí', no: 'No', na: 'N/A' };
  const textOf = (c) => c.text ?? type.checklist.find((d) => d.id === c.id)?.text ?? c.id;
  const measText = (type.measurements ?? []).filter((m) => meas[m.id] !== undefined && meas[m.id] !== null && meas[m.id] !== '').map((m) => `${m.label}: ${meas[m.id]} ${m.unit ?? ''}`.trim());
  return {
    name: `${form.code ?? 'Permiso'} PT-${String(p.number).padStart(4, '0')}`,
    data: {
      fields: {
        fecha: localDay(p.starts_at), lugar: [p.site_name, p.client_name, p.area].filter(Boolean).join(' · '), empresa: org.name,
        temas: `${type.name}: ${p.description}`, evaluador: p.requested_by_name, responsable: p.approved_by_name ?? '',
        total_participantes: String(people.length), duracion: `${localDay(p.starts_at)} ${new Date(p.starts_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' })} a ${new Date(p.ends_at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Santiago' })}`,
        comentarios: [...checklist.map((c, i) => `${i + 1}. ${textOf(c)}: ${ANS[c.answer] ?? '—'}${c.note ? ` (${c.note})` : ''}`), ...(measText.length ? [`Mediciones: ${measText.join('; ')}`] : [])].join('\n'),
      },
      marks: form.mapping.rules?.permiso ?? [],
      attendees: people.map((w) => ({ name: w.full_name, rut: formatRut(w.rut), cargo: w.job_title ?? '', empresa: org.name, firma: w.signature_png })),
      answers: checklist.map((c, i) => ({ num: i + 1, answer: c.answer === 'si' || c.answer === 'no' || c.answer === 'na' ? c.answer : null })).filter((a) => a.answer),
    },
  };
}

// El último registro real de este formato (para la vista previa con datos reales).
function latestRecord(ctx, form) {
  const org = ctx.user.org_id;
  if (form.kind === 'asistencia' || form.kind === 'ast') return { charla: ctx.db.prepare(`SELECT id FROM charlas WHERE org_id = ? ${form.kind === 'ast' ? "AND kind = 'ast'" : "AND kind = 'charla5'"} ORDER BY performed_at DESC LIMIT 1`).get(org)?.id };
  if (form.kind === 'inspeccion') return { inspection: ctx.db.prepare(`SELECT id FROM inspections WHERE org_id = ? AND status = 'realizada'${form.inspection_template_id ? ' AND template_id = ?' : ''} ORDER BY performed_at DESC LIMIT 1`).get(org, ...(form.inspection_template_id ? [form.inspection_template_id] : []))?.id };
  if (form.kind === 'permiso') return { permit: ctx.db.prepare(`SELECT id FROM permits WHERE org_id = ?${form.permit_type ? ' AND type = ?' : ''} ORDER BY created_at DESC LIMIT 1`).get(org, ...(form.permit_type ? [form.permit_type] : []))?.id };
  if (form.kind === 'epp') return { worker: ctx.db.prepare('SELECT worker_id AS id FROM epp_deliveries WHERE org_id = ? ORDER BY created_at DESC LIMIT 1').get(org)?.id };
  return {};
}
const sourceOf = (ctx, form, { charla, inspection, worker, permit, from, to }) => (worker ? eppData(ctx, worker, form, { from, to })
  : charla ? charlaData(ctx, charla, form) : permit ? permitData(ctx, permit, form) : inspectionData(ctx, inspection, form));

// ───────────── Vista previa con datos reales y revisión con IA ─────────────
// Llena el formato con el último registro real y la IA revisa si cada dato quedó en la celda que corresponde
// (según la etiqueta vecina) y propone moverlo; no cambia nada hasta que se aplica.
export async function reviewForm(ctx, orgId, id) {
  const form = loadForm(ctx.db, orgId, id);
  const rec = latestRecord(ctx, form);
  const hasRec = Object.values(rec).some(Boolean);
  const source = hasRec ? sourceOf(ctx, form, rec) : { name: 'Ejemplo', data: previewData(form.mapping) };
  const original = fileOf(ctx, form);
  const filled = fillDocx(original, form.mapping, source.data);
  const labels = {};
  for (const f of form.mapping.fields) labels[`${f.at.t}.${f.at.r}.${f.at.c}`] = FIELD_DEFS[f.key.replace(/_\d+$/, '').replace(/^firma.*/, 'firma')]?.label ?? f.key;
  const preview = docxToHtml(filled, { fragment: true, refs: true, labels });
  const out = { preview_html: preview, record: hasRec ? source.name : null, ai: null };
  if (!aiEnabled()) { out.ai_error = 'La revisión con IA no está activada en el servidor. La vista previa muestra los datos reales: si algo quedó fuera de lugar, toca la celda y cámbialo.'; return out; }
  const outline = analyzeDocx(original).outline;
  const at = new Map(form.mapping.fields.map((f) => [`${f.at.t}.${f.at.r}.${f.at.c}`, f.key]));
  const values = Object.fromEntries(Object.entries(source.data.fields ?? {}).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('data:') ? '(firma)' : String(v ?? '').slice(0, 80)]));
  const grid = outline.map((rows, t) => rows.map((cells, r) => cells.map((c, ci) => { const k = at.get(`${t}.${r}.${ci}`); return `[${t}.${r}.${ci}]${c.text ? ` "${c.text.slice(0, 50)}"` : ' (vacía)'}${k ? ` ← ${k} = "${values[k] ?? ''}"` : ''}`; }).join(' | ')).join('\n')).join('\n---\n');
  const keys = Object.entries(FIELD_DEFS).map(([k, d]) => `${k} (${d.label})`).join(', ');
  const text = await askClaude(
    'Eres experto en formatos de prevención de riesgos en Chile. Revisas cómo quedó llenado un formato Word de una empresa. Respondes solo JSON válido, en español.',
    [{ role: 'user', content: `Formato: ${KIND_LABEL[form.kind]} "${form.name}". Cada celda aparece como [tabla.fila.celda] "texto del formato"; las celdas que Prevenzo llena muestran ← clave = "valor".\n\n${grid}\n\nClaves posibles: ${keys}; firmas: firma_relator, firma_evaluador, firma_responsable.\n`
      + 'Revisa: (1) si cada valor quedó en la celda correcta según la etiqueta que tiene al lado o arriba; (2) si hay celdas vacías con etiqueta conocida que no se están llenando; (3) si un valor no corresponde a su etiqueta. '
      + 'Responde: {"ok":true|false,"notes":["observación breve para el prevencionista"],"moves":[{"key":"fecha","t":0,"r":1,"c":3,"reason":"la etiqueta Fecha está en la celda de la izquierda"}],"clear":[{"key":"cargo","reason":"no hay etiqueta Cargo"}]}. Máximo 12 cambios; si todo está bien, moves y clear vacíos.' }],
    1500,
  );
  if (!text) { out.ai_error = 'La IA no respondió. Revisa la vista previa y ajusta a mano si hace falta.'; return out; }
  try {
    const j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    const okRef = (m) => Number.isInteger(m.t) && Number.isInteger(m.r) && Number.isInteger(m.c) && outline[m.t]?.[m.r]?.[m.c];
    const validKey = (k) => typeof k === 'string' && (FIELD_DEFS[k.replace(/_\d+$/, '')] || /^firma_(relator|evaluador|responsable)$/.test(k));
    out.ai = {
      ok: j.ok !== false,
      notes: (Array.isArray(j.notes) ? j.notes : []).map((n) => String(n).slice(0, 300)).slice(0, 8),
      moves: (Array.isArray(j.moves) ? j.moves : []).filter((m) => validKey(m.key) && okRef(m)).slice(0, 12).map((m) => ({ key: m.key, label: FIELD_DEFS[m.key.replace(/_\d+$/, '').replace(/^firma.*/, 'firma')]?.label ?? m.key, t: m.t, r: m.r, c: m.c, cell: outline[m.t][m.r][m.c].text ?? '', reason: String(m.reason ?? '').slice(0, 200) })),
      clear: (Array.isArray(j.clear) ? j.clear : []).filter((m) => form.mapping.fields.some((f) => f.key === m.key)).slice(0, 12).map((m) => ({ key: m.key, label: FIELD_DEFS[m.key.replace(/_\d+$/, '').replace(/^firma.*/, 'firma')]?.label ?? m.key, reason: String(m.reason ?? '').slice(0, 200) })),
    };
  } catch { out.ai_error = 'La IA no devolvió una revisión válida. Revisa la vista previa y ajusta a mano.'; }
  return out;
}

export function renderFilled(ctx, form, { charla, inspection, worker, permit, from, to, format }) {
  const source = sourceOf(ctx, form, { charla, inspection, worker, permit, from, to });
  const docx = fillDocx(fileOf(ctx, form), form.mapping, source.data);
  const safe = source.name.replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, '').trim().replace(/\s+/g, '_') || 'formato';
  if (format === 'docx') {
    return new Reply(200, docx, { 'Content-Type': DOCX_MIME, 'Content-Disposition': `attachment; filename="${encodeURIComponent(safe)}.docx"; filename*=UTF-8''${encodeURIComponent(safe)}.docx`, 'Cache-Control': 'no-store' });
  }
  return new Reply(200, docxToHtml(docx, { title: source.name }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
}

export default function register(router) {
  router.add('GET', '/api/forms', { ...M, perm: 'dashboard.read' }, (ctx) => ({ forms: listForms(ctx.db, ctx.user.org_id), kinds: KIND_LABEL }));
  router.add('POST', '/api/forms', { ...M, perm: 'config.write' }, (ctx) => new Reply(201, uploadForm(ctx, ctx.user.org_id, ctx.body)));
  // Formato Word que trae Prevenzo (server/formats) asignado a un checklist o tipo, sin tener que subir el archivo.
  router.add('POST', '/api/forms/bundled', { ...M, perm: 'config.write' }, (ctx) => {
    const file = String(ctx.body.file ?? '');
    if (!/^[\w&.\- ]+\.docx$/.test(file) || !fs.existsSync(path.join(FORMATS_DIR, file))) throw new HttpError(404, 'Ese formato no viene con Prevenzo.');
    const buf = fs.readFileSync(path.join(FORMATS_DIR, file));
    return new Reply(201, uploadForm(ctx, ctx.user.org_id, { ...ctx.body, filename: file, data_url: `data:${DOCX_MIME};base64,${buf.toString('base64')}` }));
  });
  router.add('GET', '/api/forms/:id', { ...M, perm: 'config.write' }, (ctx) => formDetail(ctx, ctx.user.org_id, ctx.params.id));
  router.add('PATCH', '/api/forms/:id', { ...M, perm: 'config.write' }, (ctx) => patchForm(ctx, ctx.user.org_id, ctx.params.id, ctx.body));
  router.add('POST', '/api/forms/:id/ai', { ...M, perm: 'config.write' }, (ctx) => aiMapping(ctx, ctx.user.org_id, ctx.params.id));
  router.add('POST', '/api/forms/:id/review', { ...M, perm: 'config.write' }, (ctx) => reviewForm(ctx, ctx.user.org_id, ctx.params.id));
  router.add('GET', '/api/forms/:id/original', { ...M, perm: 'config.write' }, (ctx) => {
    const form = loadForm(ctx.db, ctx.user.org_id, ctx.params.id);
    return new Reply(200, fileOf(ctx, form), { 'Content-Type': DOCX_MIME, 'Content-Disposition': `attachment; filename="formato-${form.code ?? form.id.slice(0, 8)}.docx"` });
  });
  // Vista previa del formato lleno con datos de ejemplo (para imprimir o guardar como PDF): muestra dónde cae cada dato
  // y marca la X de cada pregunta del checklist en la columna "SI / Cumple".
  router.add('GET', '/api/forms/:id/sample', { ...M, perm: 'config.write' }, (ctx) => {
    const form = loadForm(ctx.db, ctx.user.org_id, ctx.params.id);
    const guide = guideFor(ctx, ctx.user.org_id, form);
    const data = sampleData(form, guide);
    if (!guide) data.answers = (form.mapping.checklist?.items ?? []).map((it) => ({ num: it.num, answer: 'si' }));
    const filled = fillDocx(fileOf(ctx, form), form.mapping, data);
    return new Reply(200, docxToHtml(filled, { title: `Vista previa · ${form.name}` }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });
  // Descarga de un registro en el formato de la empresa: ?charla=ID o ?inspection=ID, &format=docx o vista para PDF.
  router.add('GET', '/api/forms/:id/fill', { ...M, perm: 'dashboard.read' }, (ctx) => {
    const form = loadForm(ctx.db, ctx.user.org_id, ctx.params.id);
    if (ctx.query.charla) {
      if (!can(ctx.user, 'charlas.read')) throw new HttpError(403, 'No tienes permiso para esto.');
      if (!['asistencia', 'ast'].includes(form.kind)) throw new HttpError(400, 'Este formato no es para charlas.');
    } else if (ctx.query.inspection) {
      if (!can(ctx.user, 'inspections.read')) throw new HttpError(403, 'No tienes permiso para esto.');
      if (form.kind !== 'inspeccion') throw new HttpError(400, 'Este formato no es de inspección.');
    } else if (ctx.query.permit) {
      if (!can(ctx.user, 'permits.read')) throw new HttpError(403, 'No tienes permiso para esto.');
      if (form.kind !== 'permiso') throw new HttpError(400, 'Este formato no es de permiso de trabajo.');
    } else if (ctx.query.worker) {
      if (!can(ctx.user, 'people.read')) throw new HttpError(403, 'No tienes permiso para esto.');
      if (form.kind !== 'epp') throw new HttpError(400, 'Este formato no es de entrega de EPP.');
    }
    else throw new HttpError(400, 'Indica el registro a descargar.');
    const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? v : null);
    return renderFilled(ctx, form, { charla: ctx.query.charla, inspection: ctx.query.inspection, worker: ctx.query.worker, permit: ctx.query.permit, from: day(ctx.query.from), to: day(ctx.query.to), format: ctx.query.format });
  });
}
