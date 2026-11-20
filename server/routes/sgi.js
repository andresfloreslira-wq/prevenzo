import { randomBytes, randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { can } from '../lib/rules.js';
import { int, list, oneOf, str, uuid } from '../lib/validate.js';
import { createRateLimiter } from '../lib/security.js';
import { requireOrgUser, requireSite } from '../lib/queries.js';
import { insertFinding } from '../lib/findings.js';
import { notifyRoles } from '../lib/notify.js';
import { DOCX_MIME, decodeDataUrl, readStored, storeUpload } from '../lib/uploads.js';
import { unzip, zip as zipOf } from '../lib/zip.js';
import { toXlsx, XLSX_MIME } from '../lib/xlsx.js';
import { reportPage, esc } from '../lib/report-html.js';
import { textToDocx, docxText, docxToMarkdown } from '../lib/docx-write.js';
import { readXlsx, serialToIso } from '../lib/xlsx-read.js';
import { CHAPTERS, NORMS, NORM_KEYS, REGISTERS, REGISTER_KEYS, chapterOf, cleanData, customizeDef, decorate, missingRequired, publicDefinitions } from '../lib/sgi-registers.js';
import { registerCustom, registerCustoms } from '../lib/form-custom.js';
import { DOC_KINDS, TEMPLATES, classifyDocument, fillTemplate } from '../lib/sgi-templates.js';
import { MANUAL_TASKS, gatherFacts, getSgiSettings, parseRecord, proposeGoals, reviewInputs, roadmapStatus } from '../lib/sgi.js';
import { aiClassify, aiEnabled, converse } from '../lib/sgi-ai.js';

const M = { module: 'sgi' };
// Registros y documentos también los usan Ley Karin y Protocolos MINSAL.
const MA = { module: ['sgi', 'karin', 'minsal', 'ds44'] };

// Permisos por registro: los confidenciales (denuncias Ley Karin) exigen su propio permiso.
export function canReadRegister(role, register) {
  const def = REGISTERS[register];
  if (def.perm) return can(role, def.perm);
  if (register === 'participacion') return can(role, 'sgi.read') || can(role, 'sgi.participate');
  if (def.program) return can(role, 'sgi.read') || can(role, 'programs.read');
  return can(role, 'sgi.read');
}
export function canWriteRegister(role, register) {
  const def = REGISTERS[register];
  if (def.perm) return can(role, def.perm);
  return can(role, 'sgi.write');
}
const needRead = (ctx, register) => { if (!canReadRegister(ctx.user, register)) throw new HttpError(403, 'No tienes permiso para ver este registro.'); };
const needWrite = (ctx, register) => { if (!canWriteRegister(ctx.user, register)) throw new HttpError(403, 'No tienes permiso para modificar este registro.'); };
const PDF_MIME = 'application/pdf';
const DOC_UPLOAD_TYPES = [PDF_MIME, DOCX_MIME, XLSX_MIME];

const requireAny = (ctx, perms) => {
  if (!perms.some((p) => can(ctx.user, p))) throw new HttpError(403, 'No tienes permiso para esto.');
};
const safeName = (s) => String(s).replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 110);
const attachment = (name) => `attachment; filename="${encodeURIComponent(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`;
const userNames = (db, orgId) => Object.fromEntries(db.prepare('SELECT id, full_name FROM users WHERE org_id = ?').all(orgId).map((u) => [u.id, u.full_name]));

// ───────────── Registros ─────────────
function loadRecord(ctx, id) {
  const r = ctx.db.prepare('SELECT * FROM sgi_records WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!r) throw new HttpError(404, 'El registro no existe.');
  return parseRecord(r);
}

function checkUsers(ctx, register, data) {
  for (const f of REGISTERS[register].fields.filter((x) => x.type === 'user')) {
    if (data[f.k]) requireOrgUser(ctx.db, ctx.user.org_id, uuid(data[f.k], f.label), f.label);
  }
  for (const f of REGISTERS[register].fields.filter((x) => x.type === 'file')) {
    if (data[f.k] && !ctx.db.prepare('SELECT 1 FROM files WHERE id = ? AND org_id = ?').get(data[f.k], ctx.user.org_id)) throw new HttpError(400, `${f.label}: el archivo no existe.`);
  }
}

export function insertRecord(db, { orgId, register, data, source = 'manual', userId = null }) {
  const id = randomUUID();
  const number = db.prepare('SELECT COALESCE(MAX(number),0)+1 AS n FROM sgi_records WHERE org_id = ? AND register = ?').get(orgId, register).n;
  db.prepare('INSERT INTO sgi_records (id, org_id, register, number, data_json, source, created_by, updated_by) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, orgId, register, number, JSON.stringify(data), source, userId, userId);
  return { id, number };
}

function createRecord(ctx, register, input, source = 'manual') {
  if (!REGISTER_KEYS.includes(register)) throw new HttpError(400, 'El registro no es válido.');
  const custom = registerCustom(ctx.db, ctx.user.org_id, register);
  let data = cleanData(register, input, custom);
  if (register === 'participacion' && !can(ctx.user, 'sgi.write')) {
    // La operación solo envía su aporte; el estado y la respuesta los gestiona prevención.
    data = { tipo: data.tipo, descripcion: data.descripcion, obra: data.obra, autor: data.autor || ctx.user.full_name, estado: 'Recibida' };
  }
  const missing = missingRequired(register, data, custom);
  if (missing.length) throw new HttpError(400, `Falta: ${missing.join(', ')}.`);
  checkUsers(ctx, register, data);
  const created = insertRecord(ctx.db, { orgId: ctx.user.org_id, register, data, source, userId: ctx.user.id });
  if (register === 'participacion') notifyParticipation(ctx.db, ctx.user.org_id, created.id, data);
  return created;
}

function notifyParticipation(db, orgId, id, data) {
  notifyRoles(db, orgId, ['admin_org', 'prevencionista'], {
    topic: 'sgi_participacion', refId: id, link: '#/sgi?t=participacion',
    title: `Nueva participación: ${data.tipo}`,
    body: `${data.obra ? `${data.obra} · ` : ''}${String(data.descripcion).slice(0, 280)}`,
  });
}

function loadExamples(ctx, register) {
  const def = REGISTERS[register];
  if (!def?.examples.length) throw new HttpError(400, 'Este registro no tiene ejemplos.');
  const today = ctx.today;
  const year = today.slice(0, 4);
  return tx(ctx.db, () => def.examples.map((ex) => {
    const data = cleanData(register, { ...ex, ...(def.fields.some((f) => f.k === 'fecha') && !ex.fecha ? { fecha: today } : {}), ...(def.fields.some((f) => f.k === 'plazo') && !ex.plazo ? { plazo: `${year}-12-31` } : {}) });
    if (def.fields.some((f) => f.k === 'responsable')) data.responsable = ctx.user.id;
    return insertRecord(ctx.db, { orgId: ctx.user.org_id, register, data, source: 'ejemplo', userId: ctx.user.id });
  }).length);
}

// Una no conformidad, un riesgo, un requisito legal o una participación pueden generar una acción en Hallazgos.
function createAction(ctx, record, b) {
  const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
  const description = str(b.description, 'La descripción', { max: 2000 });
  const severity = oneOf(b.severity, ['leve', 'grave', 'critico'], 'La criticidad');
  const assigneeId = b.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(b.assignee_id, 'El responsable'), 'El responsable').id : null;
  const id = randomUUID();
  const created = tx(ctx.db, () => {
    const f = insertFinding(ctx, { id, siteId: site.id, description, severity, assigneeId, origin: 'sgi' }, []);
    ctx.db.prepare('UPDATE findings SET sgi_ref = ? WHERE id = ?').run(record.id, id);
    return f;
  });
  return { id, code: created.code };
}


// ───────────── Carga desde Excel: la misma planilla que se descarga, editada ─────────────
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function cellValue(f, raw, users) {
  if (raw && typeof raw === 'object' && raw.serial !== undefined) return f.type === 'date' ? serialToIso(raw.serial) : String(raw.serial);
  const v = String(raw ?? '').trim();
  if (!v) return '';
  if (f.type === 'date') {
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
    if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(v);
    if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (/^\d{4,6}(\.\d+)?$/.test(v)) return serialToIso(Number(v));
    return '';
  }
  if (f.type === 'user') return users.get(norm(v)) ?? '';
  if (f.type === 'norms') return [...v.matchAll(/(9001|14001|45001)/g)].map((m) => m[1]);
  if (f.type === 'select') return f.options.find((o) => norm(o) === norm(v)) ?? v;
  if (f.type === 'file') return '';
  return v;
}

export function importRegisterRows(ctx, register, buf) {
  const custom = registerCustom(ctx.db, ctx.user.org_id, register);
  const def = customizeDef(register, custom);
  let rows;
  try { rows = readXlsx(buf); } catch { throw new HttpError(400, 'No pudimos leer la planilla. Súbela en formato Excel (.xlsx).'); }
  const labels = def.fields.map((f) => norm(f.label));
  const hIdx = rows.findIndex((r) => r.filter((c) => labels.includes(norm(c))).length >= Math.min(2, labels.length));
  if (hIdx < 0) throw new HttpError(400, 'La planilla no tiene los títulos de columna de este registro. Descarga la planilla desde Prevenzo y complétala.');
  const header = rows[hIdx].map(norm);
  const col = Object.fromEntries(def.fields.map((f) => [f.k, header.indexOf(norm(f.label))]));
  const numCol = header.findIndex((h) => h === 'n' || h === 'no' || h === 'n°' || h === 'numero');
  const users = new Map(ctx.db.prepare('SELECT id, full_name, email FROM users WHERE org_id = ?').all(ctx.user.org_id).flatMap((u) => [[norm(u.full_name), u.id], [norm(u.email), u.id]]));
  let added = 0, updated = 0;
  const skipped = [];
  tx(ctx.db, () => {
    rows.slice(hIdx + 1).forEach((r, i) => {
      const line = hIdx + i + 2;
      if (!r.some((c) => String(c?.serial ?? c ?? '').trim())) return;
      const input = {};
      for (const f of def.fields) if (col[f.k] >= 0) input[f.k] = cellValue(f, r[col[f.k]], users);
      const num = numCol >= 0 ? Number(r[numCol]?.serial ?? r[numCol]) : NaN;
      const existing = Number.isInteger(num) && num > 0 ? ctx.db.prepare('SELECT * FROM sgi_records WHERE org_id = ? AND register = ? AND number = ?').get(ctx.user.org_id, register, num) : null;
      const prev = existing ? JSON.parse(existing.data_json) : {};
      // Lo que no viene en la planilla (archivos adjuntos) se conserva.
      for (const f of def.fields) if (f.type === 'file' || col[f.k] < 0) delete input[f.k];
      const data = cleanData(register, { ...prev, ...input }, custom);
      const missing = missingRequired(register, data, custom);
      if (missing.length) { skipped.push(`Fila ${line}: falta ${missing.join(', ')}`); return; }
      if (existing) {
        ctx.db.prepare('UPDATE sgi_records SET data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), ctx.user.id, ctx.now().toISOString(), existing.id);
        updated++;
      } else {
        insertRecord(ctx.db, { orgId: ctx.user.org_id, register, data, source: 'excel', userId: ctx.user.id });
        added++;
      }
    });
  });
  return { added, updated, skipped: skipped.slice(0, 30), skipped_total: skipped.length };
}

// ───────────── Documentos ─────────────
function nextCode(db, orgId, kind) {
  const prefix = DOC_KINDS[kind]?.prefix ?? 'DOC';
  const rows = db.prepare('SELECT code FROM sgi_documents WHERE org_id = ? AND code LIKE ?').all(orgId, `${prefix}-%`);
  const max = rows.reduce((m, r) => Math.max(m, Number(/-(\d+)$/.exec(r.code)?.[1] ?? 0)), 0);
  return `${prefix}-${String(max + 1).padStart(2, '0')}`;
}

const codeTaken = (db, orgId, code, exceptId = '') => Boolean(db.prepare('SELECT 1 FROM sgi_documents WHERE org_id = ? AND code = ? AND id <> ?').get(orgId, code, exceptId));

function clausesOf(v) {
  return [...new Set(list(v, 'Las cláusulas', { max: 8 }).map(String).filter((c) => /^\d{1,2}(\.\d{1,2}){0,2}$/.test(c) && Number(c.split('.')[0]) >= 4 && Number(c.split('.')[0]) <= 10))];
}

const docRow = (d, users = {}) => {
  const clauses = JSON.parse(d.clauses_json || '[]');
  return {
    id: d.id, code: d.code, title: d.title, kind: d.kind, kind_label: DOC_KINDS[d.kind]?.label ?? d.kind, clauses, folder: chapterOf(clauses[0]),
    status: d.status, version: d.version, template: d.template, has_file: Boolean(d.file_id), has_content: Boolean(d.content), external_url: d.external_url,
    owner_id: d.owner_id, owner_name: users[d.owner_id] ?? null, approved_at: d.approved_at, approved_by_name: users[d.approved_by] ?? null,
    review_months: d.review_months, review_due: d.approved_at ? addMonths(d.approved_at.slice(0, 10), d.review_months) : null, updated_at: d.updated_at,
  };
};
function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

function loadDoc(ctx, id) {
  const d = ctx.db.prepare('SELECT * FROM sgi_documents WHERE id = ? AND org_id = ?').get(id, ctx.user.org_id);
  if (!d) throw new HttpError(404, 'El documento no existe.');
  // Quien solo participa ve únicamente documentos vigentes.
  if (!can(ctx.user, 'sgi.read') && d.version === 0) throw new HttpError(404, 'El documento no existe.');
  return d;
}

export function createFromTemplate(ctx, key) {
  const tpl = TEMPLATES.find((x) => x.key === key);
  if (!tpl) throw new HttpError(400, 'La plantilla no existe.');
  const existing = ctx.db.prepare('SELECT id FROM sgi_documents WHERE org_id = ? AND template = ?').get(ctx.user.org_id, key);
  if (existing) return { id: existing.id, existing: true };
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  const settings = getSgiSettings(ctx.db, ctx.user.org_id);
  const content = fillTemplate(tpl.content, { empresa: org.name, alcance: settings.scope || '[definir el alcance en Ajustes del SGI]', fecha: ctx.today });
  const code = codeTaken(ctx.db, ctx.user.org_id, tpl.code) ? nextCode(ctx.db, ctx.user.org_id, tpl.kind) : tpl.code;
  const id = randomUUID();
  ctx.db.prepare('INSERT INTO sgi_documents (id, org_id, code, title, kind, clauses_json, content, template, owner_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, ctx.user.org_id, code, tpl.title, tpl.kind, JSON.stringify(tpl.clauses), content, tpl.key, ctx.user.id, ctx.user.id);
  return { id, code };
}

async function uploadDocument(ctx, b) {
  const prepared = decodeDataUrl(b.file, DOC_UPLOAD_TYPES, 'El archivo');
  const filename = str(b.filename, 'El nombre del archivo', { max: 200 });
  let snippet = '';
  if (prepared.mime === DOCX_MIME) {
    try { snippet = docxText(unzip(prepared.buf)).slice(0, 4000); } catch { throw new HttpError(400, 'El archivo Word está dañado.'); }
  }
  const baseTitle = filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim();
  const guess = classifyDocument(`${filename}\n${snippet}`);
  const ai = b.kind ? null : await aiClassify(filename, snippet);
  const kind = b.kind ? oneOf(b.kind, Object.keys(DOC_KINDS), 'El tipo') : (ai?.kind ?? guess.kind);
  const clauses = b.clauses ? clausesOf(b.clauses) : (ai?.clauses?.length ? ai.clauses : guess.clauses);
  // Si el nombre trae un código (PRO-05, POL 01) se respeta, salvo que ya exista.
  const m = /\b([A-Z]{2,4})[-_ ]?(\d{1,3})\b/.exec(filename.toUpperCase());
  const fromName = m ? `${m[1]}-${m[2].padStart(2, '0')}` : null;
  const code = b.code ? str(b.code, 'El código', { max: 20 }).toUpperCase() : (fromName && !codeTaken(ctx.db, ctx.user.org_id, fromName) ? fromName : nextCode(ctx.db, ctx.user.org_id, kind));
  if (codeTaken(ctx.db, ctx.user.org_id, code)) throw new HttpError(409, `Ya existe un documento con el código ${code}.`);
  const title = b.title ? str(b.title, 'El título', { max: 160 }) : (ai?.title || baseTitle.replace(/^[A-Z]{2,4}[-_ ]?\d{1,3}\s*[-–]?\s*/i, '') || baseTitle).slice(0, 160);
  const id = randomUUID();
  tx(ctx.db, () => {
    const fileId = storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, prepared, filename);
    ctx.db.prepare('INSERT INTO sgi_documents (id, org_id, code, title, kind, clauses_json, file_id, external_url, owner_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, code, title, kind, JSON.stringify(clauses.length ? clauses : ['7.5']), fileId, b.external_url ? urlField(b.external_url) : null, ctx.user.id, ctx.user.id);
  });
  return { id, code, title, kind, clauses, folder: chapterOf(clauses[0]), classified_by: b.kind ? 'usuario' : ai ? 'ia' : 'reglas' };
}

function urlField(v) {
  const s = str(v, 'El enlace', { max: 1000 });
  let u;
  try { u = new URL(s); } catch { throw new HttpError(400, 'El enlace no es válido.'); }
  if (u.protocol !== 'https:') throw new HttpError(400, 'El enlace debe comenzar con https://');
  return u.toString();
}

// Texto simple → HTML seguro (títulos, viñetas, negritas).
export function textToHtml(text) {
  const out = [];
  let inList = false;
  const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-•*] (.*)$/.exec(line);
    if (bullet) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inline(bullet[1])}</li>`); continue; }
    if (inList) { out.push('</ul>'); inList = false; }
    if (!line.trim()) continue;
    if (line.startsWith('## ')) out.push(`<h3>${inline(line.slice(3))}</h3>`);
    else if (line.startsWith('# ')) out.push(`<h2>${inline(line.slice(2))}</h2>`);
    else out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}

function docVersionData(ctx, d, versionParam) {
  if (versionParam) {
    const v = ctx.db.prepare('SELECT * FROM sgi_doc_versions WHERE doc_id = ? AND version = ?').get(d.id, Number(versionParam));
    if (!v) throw new HttpError(404, 'Esa versión no existe.');
    return { title: v.title, content: v.content, file_id: v.file_id, version: v.version, approved_at: v.approved_at, status: 'aprobado' };
  }
  // Quien solo participa descarga la última versión aprobada; prevención, el borrador vigente.
  if (!can(ctx.user, 'sgi.read') || d.status === 'obsoleto') {
    const v = ctx.db.prepare('SELECT * FROM sgi_doc_versions WHERE doc_id = ? ORDER BY version DESC LIMIT 1').get(d.id);
    if (v) return { title: v.title, content: v.content, file_id: v.file_id, version: v.version, approved_at: v.approved_at, status: d.status };
  }
  return { title: d.title, content: d.content, file_id: d.file_id, version: d.status === 'aprobado' ? d.version : 0, approved_at: d.approved_at, status: d.status };
}

function docFileReply(ctx, d, data, inline = false) {
  const file = ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(data.file_id, ctx.user.org_id);
  if (!file) throw new HttpError(404, 'El archivo no está disponible.');
  const name = `${safeName(`${d.code} ${data.title}`)}${data.version ? ` v${data.version}` : ''}.${file.ext}`;
  return new Reply(200, readStored(ctx.dataDir, file), { 'Content-Type': file.mime, 'Content-Disposition': inline ? `inline; filename*=UTF-8''${encodeURIComponent(name)}` : attachment(name), 'Cache-Control': 'no-store', 'Content-Security-Policy': "frame-ancestors 'none'" });
}

function docDocx(ctx, d, data) {
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(ctx.user.org_id);
  return textToDocx({ company: org.name, code: d.code, title: data.title, version: data.version, date: data.approved_at?.slice(0, 10) ?? '', status: data.status.replace('_', ' '), content: data.content });
}

// ───────────── Exportación ordenada (para Google Drive o SharePoint) ─────────────
function registerSheet(db, orgId, register, today, users) {
  const def = customizeDef(register, registerCustom(db, orgId, register));
  const rows = db.prepare('SELECT * FROM sgi_records WHERE org_id = ? AND register = ? ORDER BY number').all(orgId, register).map((r) => decorate(register, parseRecord(r), today));
  const header = ['N°', ...def.fields.map((f) => f.label), ...(def.computed ? [def.computed.label] : []), 'Observaciones'];
  const value = (f, v) => (f.type === 'user' ? users[v] ?? '' : f.type === 'norms' ? (v ?? []).map((x) => `ISO ${x}`).join(', ') : v ?? '');
  return {
    name: def.label.slice(0, 31), title: `${def.label} · cláusula ${def.clause}`, header,
    rows: rows.map((r) => [r.number, ...def.fields.map((f) => value(f, r.data[f.k])), ...(def.computed ? [r.computed ? `${r.computed.value}${r.computed.unit ?? ''} ${r.computed.unit ? '' : r.computed.label}`.trim() : ''] : []), r.warnings.join(' ')]),
  };
}

function masterSheet(db, orgId, users) {
  const docs = db.prepare('SELECT * FROM sgi_documents WHERE org_id = ? ORDER BY code').all(orgId).map((d) => docRow(d, users));
  const STATUS = { borrador: 'Borrador', en_revision: 'En revisión', aprobado: 'Aprobado', obsoleto: 'Obsoleto' };
  return {
    name: 'Listado maestro', title: 'Listado maestro de documentos del SGI',
    header: ['Código', 'Título', 'Tipo', 'Cláusulas', 'Carpeta', 'Estado', 'Versión vigente', 'Aprobado el', 'Aprobó', 'Responsable', 'Próxima revisión', 'Enlace en la nube'],
    rows: docs.map((d) => [d.code, d.title, d.kind_label, d.clauses.join(', '), d.folder, STATUS[d.status], d.version || '', d.approved_at?.slice(0, 10) ?? '', d.approved_by_name ?? '', d.owner_name ?? '', d.review_due ?? '', d.external_url ?? '']),
  };
}

function exportZip(ctx) {
  const orgId = ctx.user.org_id;
  const org = ctx.db.prepare('SELECT name FROM organizations WHERE id = ?').get(orgId);
  const users = userNames(ctx.db, orgId);
  const root = safeName(`SGI ${org.name}`);
  const entries = [];
  entries.push({ name: `${root}/00 Listado maestro de documentos.xlsx`, data: toXlsx([masterSheet(ctx.db, orgId, users)]) });
  for (const d of ctx.db.prepare("SELECT * FROM sgi_documents WHERE org_id = ? AND status <> 'obsoleto' ORDER BY code").all(orgId)) {
    const row = docRow(d, users);
    const data = docVersionData(ctx, d, null);
    const draft = d.status !== 'aprobado' ? ' (borrador)' : '';
    const sub = DOC_KINDS[d.kind]?.label ?? 'Documentos';
    const base = `${root}/${row.folder}/${sub}/${safeName(`${d.code} ${d.title}`)}${data.version ? ` v${data.version}` : ''}${draft}`;
    if (data.content) entries.push({ name: `${base}.docx`, data: docDocx(ctx, d, data) });
    if (data.file_id) {
      const file = ctx.db.prepare('SELECT * FROM files WHERE id = ?').get(data.file_id);
      try { entries.push({ name: `${base}.${file.ext}`, data: readStored(ctx.dataDir, file) }); } catch { /* archivo ausente: se omite */ }
    }
  }
  for (const key of REGISTER_KEYS.filter((k) => !REGISTERS[k].perm)) {
    const count = ctx.db.prepare('SELECT COUNT(*) AS n FROM sgi_records WHERE org_id = ? AND register = ?').get(orgId, key).n;
    if (!count) continue;
    entries.push({ name: `${root}/${chapterOf(REGISTERS[key].clause)}/Registros/${safeName(REGISTERS[key].label)}.xlsx`, data: toXlsx([registerSheet(ctx.db, orgId, key, ctx.today, users)]) });
  }
  entries.push({ name: `${root}/LEEME.txt`, data: [
    `Sistema de gestión integrado de ${org.name}`, `Exportado desde Prevenzo el ${ctx.today}.`, '',
    'Cómo subirlo a la nube:',
    '- Google Drive: descomprime este archivo y arrastra la carpeta completa a tu unidad (o unidad compartida).',
    '- SharePoint u OneDrive: descomprime y arrastra la carpeta a la biblioteca de documentos del sitio.',
    'Luego copia el enlace de cada documento y pégalo en su ficha en Prevenzo (Documentos → Enlace en la nube).', '',
    'Estructura: una carpeta por capítulo de la norma (4 a 10), con documentos por tipo y registros en Excel.',
    'El listado maestro indica la versión vigente de cada documento. Los borradores están marcados como tales.',
  ].join('\r\n') });
  return { name: `${root}.zip`, data: zipOf(entries) };
}

// ───────────── Rutas ─────────────
export default function register(router) {
  const publicLimiter = createRateLimiter({ max: 20, windowMs: 60 * 60 * 1000 });

  router.add('GET', '/api/sgi', M, (ctx) => {
    requireAny(ctx, ['sgi.read', 'sgi.participate']);
    const settings = getSgiSettings(ctx.db, ctx.user.org_id);
    const full = can(ctx.user, 'sgi.read');
    const base = { full, ai: aiEnabled(), norms: NORMS, chapters: CHAPTERS, settings: { ...settings, public_token: can(ctx.user, 'sgi.write') ? settings.public_token : undefined }, definitions: publicDefinitions(registerCustoms(ctx.db, ctx.user.org_id)), doc_kinds: DOC_KINDS };
    if (!full) return base;
    const facts = gatherFacts(ctx.db, ctx.user.org_id, ctx.today);
    const status = roadmapStatus(ctx.db, ctx.user.org_id, facts);
    const counts = Object.fromEntries(REGISTER_KEYS.map((k) => [k, { total: facts.records[k].length, warnings: facts.records[k].filter((r) => r.warnings.length).length }]));
    return { ...base, status, counts, ops: facts.ops, templates: TEMPLATES.map((x) => ({ key: x.key, code: x.code, title: x.title, kind: x.kind, clauses: x.clauses, norms: x.norms, why: x.why, created: facts.docs.some((d) => d.template === x.key) })) };
  });

  router.add('PUT', '/api/sgi/settings', { ...M, perm: 'sgi.write' }, (ctx) => {
    const b = ctx.body;
    const cur = getSgiSettings(ctx.db, ctx.user.org_id);
    const norms = b.norms !== undefined ? [...new Set(list(b.norms, 'Las normas', { max: 3 }).map(String).filter((x) => NORM_KEYS.includes(x)))] : cur.norms;
    if (!norms.length) throw new HttpError(400, 'Elige al menos una norma.');
    const scope = b.scope !== undefined ? str(b.scope, 'El alcance', { max: 2000, optional: true }) : cur.scope;
    const provider = b.repo_provider !== undefined ? oneOf(b.repo_provider, ['google_drive', 'sharepoint', 'onedrive', 'otro'], 'El repositorio', { optional: true }) : cur.repo_provider;
    const url = b.repo_url !== undefined ? (b.repo_url ? urlField(b.repo_url) : null) : cur.repo_url;
    ctx.db.prepare('UPDATE sgi_settings SET scope = ?, norms_json = ?, repo_provider = ?, repo_url = ?, updated_at = ? WHERE org_id = ?')
      .run(scope, JSON.stringify(norms), provider || null, url || null, ctx.now().toISOString(), ctx.user.org_id);
    return { ok: true };
  });

  router.add('POST', '/api/sgi/settings/token', { ...M, perm: 'sgi.write' }, (ctx) => {
    getSgiSettings(ctx.db, ctx.user.org_id);
    const token = randomBytes(12).toString('base64url');
    ctx.db.prepare('UPDATE sgi_settings SET public_token = ? WHERE org_id = ?').run(token, ctx.user.org_id);
    return { public_token: token };
  });

  router.add('PUT', '/api/sgi/tasks/:id', { ...M, perm: 'sgi.write' }, (ctx) => {
    if (!MANUAL_TASKS.has(ctx.params.id)) throw new HttpError(400, 'Esa tarea se calcula sola con los datos del sistema.');
    const done = ctx.body.done === true ? 1 : 0;
    const note = str(ctx.body.note, 'La nota', { max: 500, optional: true });
    ctx.db.prepare(`INSERT INTO sgi_tasks (org_id, task, done, note, updated_by, updated_at) VALUES (?,?,?,?,?,?)
                    ON CONFLICT (org_id, task) DO UPDATE SET done = excluded.done, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(ctx.user.org_id, ctx.params.id, done, note, ctx.user.id, ctx.now().toISOString());
    return { ok: true };
  });

  // ── Registros
  router.add('GET', '/api/sgi/records', MA, (ctx) => {
    const register = oneOf(ctx.query.register, REGISTER_KEYS, 'El registro');
    needRead(ctx, register);
    const users = userNames(ctx.db, ctx.user.org_id);
    const rows = ctx.db.prepare('SELECT * FROM sgi_records WHERE org_id = ? AND register = ? ORDER BY number DESC').all(ctx.user.org_id, register)
      .map((r) => {
        const rec = decorate(register, parseRecord(r), ctx.today);
        const actions = ctx.db.prepare("SELECT id, number, status FROM findings WHERE org_id = ? AND sgi_ref = ?").all(ctx.user.org_id, r.id);
        return { ...rec, created_by_name: users[r.created_by] ?? null, updated_by_name: users[r.updated_by] ?? null, user_names: Object.fromEntries(REGISTERS[register].fields.filter((f) => f.type === 'user' && rec.data[f.k]).map((f) => [f.k, users[rec.data[f.k]] ?? ''])), actions };
      });
    return { register, records: rows };
  });

  router.add('POST', '/api/sgi/records', MA, (ctx) => {
    const register = oneOf(ctx.body.register, REGISTER_KEYS, 'El registro');
    if (register === 'participacion') requireAny(ctx, ['sgi.write', 'sgi.participate']);
    else needWrite(ctx, register);
    return new Reply(201, createRecord(ctx, register, ctx.body.data ?? {}));
  });

  router.add('POST', '/api/sgi/records/examples', MA, (ctx) => {
    const register = oneOf(ctx.body.register, REGISTER_KEYS, 'El registro');
    needWrite(ctx, register);
    return { added: loadExamples(ctx, register) };
  });

  router.add('PUT', '/api/sgi/records/:id', MA, (ctx) => {
    const rec = loadRecord(ctx, ctx.params.id);
    needWrite(ctx, rec.register);
    const custom = registerCustom(ctx.db, ctx.user.org_id, rec.register);
    const data = cleanData(rec.register, { ...rec.data, ...(ctx.body.data ?? {}) }, custom);
    const missing = missingRequired(rec.register, data, custom);
    if (missing.length) throw new HttpError(400, `Falta: ${missing.join(', ')}.`);
    checkUsers(ctx, rec.register, data);
    ctx.db.prepare('UPDATE sgi_records SET data_json = ?, updated_by = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), ctx.user.id, ctx.now().toISOString(), rec.id);
    return decorate(rec.register, { ...rec, data }, ctx.today);
  });

  router.add('DELETE', '/api/sgi/records/:id', MA, (ctx) => {
    const rec = loadRecord(ctx, ctx.params.id);
    needWrite(ctx, rec.register);
    ctx.db.prepare('UPDATE findings SET sgi_ref = NULL WHERE sgi_ref = ?').run(rec.id);
    ctx.db.prepare('DELETE FROM sgi_records WHERE id = ?').run(rec.id);
    return { ok: true };
  });

  router.add('POST', '/api/sgi/records/:id/action', MA, (ctx) => {
    const rec = loadRecord(ctx, ctx.params.id);
    needWrite(ctx, rec.register);
    if (!can(ctx.user, 'findings.create')) throw new HttpError(403, 'No tienes permiso para crear acciones.');
    return new Reply(201, createAction(ctx, rec, ctx.body));
  });

  router.add('POST', '/api/sgi/review-inputs', { ...M, perm: 'sgi.write' }, (ctx) => {
    const facts = gatherFacts(ctx.db, ctx.user.org_id, ctx.today);
    return { text: reviewInputs(facts, roadmapStatus(ctx.db, ctx.user.org_id, facts)) };
  });

  router.add('GET', '/api/sgi/goals', { ...M, perm: 'sgi.read' }, (ctx) => ({ goals: proposeGoals(gatherFacts(ctx.db, ctx.user.org_id, ctx.today)) }));

  router.add('GET', '/api/sgi/records/export', MA, (ctx) => {
    const register = oneOf(ctx.query.register, REGISTER_KEYS, 'El registro');
    needRead(ctx, register);
    const buf = toXlsx([registerSheet(ctx.db, ctx.user.org_id, register, ctx.today, userNames(ctx.db, ctx.user.org_id))]);
    return new Reply(200, buf, { 'Content-Type': XLSX_MIME, 'Content-Disposition': attachment(`${safeName(REGISTERS[register].label)}.xlsx`), 'Cache-Control': 'no-store' });
  });


  // Carga masiva: la planilla descargada, completada o corregida en Excel.
  router.add('POST', '/api/sgi/records/import', MA, (ctx) => {
    const register = oneOf(ctx.body.register, REGISTER_KEYS, 'El registro');
    needWrite(ctx, register);
    const prepared = decodeDataUrl(ctx.body.file, [XLSX_MIME], 'La planilla');
    return importRegisterRows(ctx, register, prepared.buf);
  });

  // Planilla vacía con los títulos correctos para completar fuera de línea.
  router.add('GET', '/api/sgi/records/template', MA, (ctx) => {
    const register = oneOf(ctx.query.register, REGISTER_KEYS, 'El registro');
    needRead(ctx, register);
    const def = customizeDef(register, registerCustom(ctx.db, ctx.user.org_id, register));
    const help = def.fields.map((f) => (f.type === 'select' ? `${f.label}: ${f.options.join(' / ')}` : f.type === 'date' ? `${f.label}: dd-mm-aaaa` : f.type === 'user' ? `${f.label}: nombre como aparece en Prevenzo` : null)).filter(Boolean);
    const sheet = { name: def.label.slice(0, 31), title: `${def.label} · planilla para completar (deja N° vacío en filas nuevas)`, header: ['N°', ...def.fields.filter((f) => f.type !== 'file').map((f) => f.label)], rows: [] };
    const guide = { name: 'Cómo completar', title: 'Valores aceptados', header: ['Columna'], rows: help.map((h) => [h]) };
    return new Reply(200, toXlsx([sheet, guide]), { 'Content-Type': XLSX_MIME, 'Content-Disposition': attachment(`Planilla ${safeName(def.label)}.xlsx`), 'Cache-Control': 'no-store' });
  });

  // ── Archivos adjuntos de los registros (actas, informes, evidencias)
  router.add('POST', '/api/sgi/files', MA, (ctx) => {
    requireAny(ctx, ['sgi.write', 'karin.cases']);
    const prepared = decodeDataUrl(ctx.body.file, [...DOC_UPLOAD_TYPES, 'image/jpeg', 'image/png', 'image/webp'], 'El archivo');
    const id = storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, prepared, str(ctx.body.filename, 'El nombre del archivo', { max: 200, optional: true }) ?? 'archivo');
    return new Reply(201, { id, name: ctx.body.filename ?? 'archivo' });
  });

  // ── Documentos
  router.add('GET', '/api/sgi/documents', MA, (ctx) => {
    requireAny(ctx, ['sgi.read', 'sgi.participate', 'programs.read']);
    const users = userNames(ctx.db, ctx.user.org_id);
    const full = can(ctx.user, 'sgi.read');
    const total = ctx.db.prepare('SELECT COUNT(*) AS n FROM users WHERE org_id = ? AND active = 1').get(ctx.user.org_id).n;
    const docs = ctx.db.prepare(`SELECT * FROM sgi_documents WHERE org_id = ?${full ? '' : " AND version > 0 AND status <> 'obsoleto'"} ORDER BY code`).all(ctx.user.org_id).map((d) => {
      const reads = d.version ? ctx.db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM sgi_doc_reads WHERE doc_id = ? AND version = ?').get(d.id, d.version).n : 0;
      const mine = d.version ? Boolean(ctx.db.prepare('SELECT 1 FROM sgi_doc_reads WHERE doc_id = ? AND user_id = ? AND version = ?').get(d.id, ctx.user.id, d.version)) : false;
      return { ...docRow(d, users), reads, users_total: total, read_by_me: mine };
    });
    return { documents: docs };
  });

  router.add('POST', '/api/sgi/documents', { ...MA, perm: 'sgi.write' }, async (ctx) => {
    const b = ctx.body;
    if (b.template) return new Reply(201, createFromTemplate(ctx, String(b.template)));
    if (b.file) return new Reply(201, await uploadDocument(ctx, b));
    const kind = oneOf(b.kind, Object.keys(DOC_KINDS), 'El tipo');
    const title = str(b.title, 'El título', { max: 160 });
    const clauses = clausesOf(b.clauses ?? []);
    const code = b.code ? str(b.code, 'El código', { max: 20 }).toUpperCase() : nextCode(ctx.db, ctx.user.org_id, kind);
    if (codeTaken(ctx.db, ctx.user.org_id, code)) throw new HttpError(409, `Ya existe un documento con el código ${code}.`);
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO sgi_documents (id, org_id, code, title, kind, clauses_json, content, owner_id, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, ctx.user.org_id, code, title, kind, JSON.stringify(clauses.length ? clauses : ['7.5']), str(b.content, 'El contenido', { max: 60000, optional: true }) ?? `# ${title}\n\n## Objetivo\n\n## Alcance\n\n## Desarrollo\n- `, ctx.user.id, ctx.user.id);
    return new Reply(201, { id, code });
  });

  router.add('GET', '/api/sgi/documents/:id', MA, (ctx) => {
    requireAny(ctx, ['sgi.read', 'sgi.participate', 'programs.read']);
    const d = loadDoc(ctx, ctx.params.id);
    const users = userNames(ctx.db, ctx.user.org_id);
    const full = can(ctx.user, 'sgi.read');
    const versions = ctx.db.prepare('SELECT version, title, change_note, approved_by, approved_at, file_id IS NOT NULL AS has_file FROM sgi_doc_versions WHERE doc_id = ? ORDER BY version DESC').all(d.id)
      .map((v) => ({ ...v, has_file: Boolean(v.has_file), approved_by_name: users[v.approved_by] ?? null }));
    const reads = full && d.version ? ctx.db.prepare('SELECT r.user_id, r.read_at, u.full_name FROM sgi_doc_reads r JOIN users u ON u.id = r.user_id WHERE r.doc_id = ? AND r.version = ? ORDER BY r.read_at').all(d.id, d.version) : [];
    const current = docVersionData(ctx, d, null);
    return { ...docRow(d, users), content: current.content, versions, reads, read_by_me: Boolean(d.version && ctx.db.prepare('SELECT 1 FROM sgi_doc_reads WHERE doc_id = ? AND user_id = ? AND version = ?').get(d.id, ctx.user.id, d.version)) };
  });

  router.add('PUT', '/api/sgi/documents/:id', { ...MA, perm: 'sgi.write' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    if (d.status === 'obsoleto') throw new HttpError(409, 'El documento está obsoleto.');
    const b = ctx.body;
    const title = b.title !== undefined ? str(b.title, 'El título', { max: 160 }) : d.title;
    const kind = b.kind !== undefined ? oneOf(b.kind, Object.keys(DOC_KINDS), 'El tipo') : d.kind;
    const clauses = b.clauses !== undefined ? clausesOf(b.clauses) : JSON.parse(d.clauses_json);
    const content = b.content !== undefined ? str(b.content, 'El contenido', { max: 60000, optional: true }) : d.content;
    const external = b.external_url !== undefined ? (b.external_url ? urlField(b.external_url) : null) : d.external_url;
    const owner = b.owner_id !== undefined ? (b.owner_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(b.owner_id, 'El responsable'), 'El responsable').id : null) : d.owner_id;
    const review = b.review_months !== undefined ? int(b.review_months, 'La frecuencia de revisión', { min: 1, max: 60 }) : d.review_months;
    let code = d.code;
    if (b.code !== undefined && b.code !== d.code) {
      code = str(b.code, 'El código', { max: 20 }).toUpperCase();
      if (codeTaken(ctx.db, ctx.user.org_id, code, d.id)) throw new HttpError(409, `Ya existe un documento con el código ${code}.`);
    }
    let fileId = d.file_id;
    tx(ctx.db, () => {
      if (b.file) {
        const prepared = decodeDataUrl(b.file, DOC_UPLOAD_TYPES, 'El archivo');
        fileId = storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, prepared, str(b.filename, 'El nombre del archivo', { max: 200, optional: true }) ?? 'documento');
      }
      // Cambiar el contenido o el archivo de un documento aprobado abre el borrador de la siguiente versión.
      const changed = content !== d.content || fileId !== d.file_id || title !== d.title;
      const status = changed && d.status === 'aprobado' ? 'borrador' : d.status;
      ctx.db.prepare('UPDATE sgi_documents SET code = ?, title = ?, kind = ?, clauses_json = ?, content = ?, file_id = ?, external_url = ?, owner_id = ?, review_months = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(code, title, kind, JSON.stringify(clauses.length ? clauses : ['7.5']), content, fileId, external, owner, review, status, ctx.now().toISOString(), d.id);
    });
    return { ok: true };
  });


  // Cargar el Word editado: su texto pasa a ser el nuevo borrador del documento.
  router.add('POST', '/api/sgi/documents/:id/import', { ...MA, perm: 'sgi.write' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    if (d.status === 'obsoleto') throw new HttpError(409, 'El documento está obsoleto.');
    const prepared = decodeDataUrl(ctx.body.file, [DOCX_MIME], 'El archivo Word');
    let content;
    try { content = docxToMarkdown(unzip(prepared.buf)); } catch { throw new HttpError(400, 'El archivo Word está dañado.'); }
    if (!content.trim()) throw new HttpError(400, 'El Word no tiene texto.');
    content = content.slice(0, 60000);
    ctx.db.prepare("UPDATE sgi_documents SET content = ?, status = CASE WHEN status = 'aprobado' THEN 'borrador' ELSE status END, updated_at = ? WHERE id = ?").run(content, ctx.now().toISOString(), d.id);
    return { ok: true, chars: content.length };
  });

  router.add('POST', '/api/sgi/documents/:id/submit', { ...MA, perm: 'sgi.write' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    if (d.status !== 'borrador') throw new HttpError(409, 'Solo un borrador se puede enviar a revisión.');
    if (!d.content && !d.file_id) throw new HttpError(400, 'El documento está vacío.');
    ctx.db.prepare("UPDATE sgi_documents SET status = 'en_revision', updated_at = ? WHERE id = ?").run(ctx.now().toISOString(), d.id);
    notifyRoles(ctx.db, ctx.user.org_id, ['admin_org', 'gerencia'], { topic: 'sgi_doc_review', refId: d.id, refKey: String(d.version + 1), link: '#/sgi?t=documentos', title: `Documento para aprobar: ${d.code}`, body: `${d.title} · enviado por ${ctx.user.full_name}` });
    return { ok: true };
  });

  router.add('POST', '/api/sgi/documents/:id/approve', { ...MA, perm: 'sgi.approve' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    if (!['borrador', 'en_revision'].includes(d.status)) throw new HttpError(409, 'Este documento no tiene cambios por aprobar.');
    if (!d.content && !d.file_id) throw new HttpError(400, 'El documento está vacío.');
    const note = str(ctx.body.change_note, 'El motivo del cambio', { max: 500, optional: true }) ?? (d.version ? 'Actualización' : 'Emisión inicial');
    const at = ctx.now().toISOString();
    const version = d.version + 1;
    tx(ctx.db, () => {
      ctx.db.prepare('INSERT INTO sgi_doc_versions (id, doc_id, version, title, content, file_id, change_note, approved_by, approved_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(randomUUID(), d.id, version, d.title, d.content, d.file_id, note, ctx.user.id, at);
      ctx.db.prepare("UPDATE sgi_documents SET status = 'aprobado', version = ?, approved_at = ?, approved_by = ?, updated_at = ? WHERE id = ?").run(version, at, ctx.user.id, at, d.id);
      // Quien aprueba deja registrada su lectura.
      ctx.db.prepare('INSERT OR IGNORE INTO sgi_doc_reads (doc_id, user_id, version, read_at) VALUES (?,?,?,?)').run(d.id, ctx.user.id, version, at);
    });
    return { version };
  });

  router.add('POST', '/api/sgi/documents/:id/obsolete', { ...MA, perm: 'sgi.approve' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    ctx.db.prepare("UPDATE sgi_documents SET status = ?, updated_at = ? WHERE id = ?").run(d.status === 'obsoleto' ? (d.version ? 'aprobado' : 'borrador') : 'obsoleto', ctx.now().toISOString(), d.id);
    return { ok: true };
  });

  router.add('DELETE', '/api/sgi/documents/:id', { ...MA, perm: 'sgi.write' }, (ctx) => {
    const d = loadDoc(ctx, ctx.params.id);
    if (d.version > 0) throw new HttpError(409, 'Un documento ya aprobado no se borra: márcalo como obsoleto para conservar su historial.');
    ctx.db.prepare('DELETE FROM sgi_documents WHERE id = ?').run(d.id);
    return { ok: true };
  });

  router.add('POST', '/api/sgi/documents/:id/read', MA, (ctx) => {
    requireAny(ctx, ['sgi.read', 'sgi.participate', 'programs.read']);
    const d = loadDoc(ctx, ctx.params.id);
    if (!d.version) throw new HttpError(409, 'El documento aún no está aprobado.');
    ctx.db.prepare('INSERT OR IGNORE INTO sgi_doc_reads (doc_id, user_id, version, read_at) VALUES (?,?,?,?)').run(d.id, ctx.user.id, d.version, ctx.now().toISOString());
    return { ok: true };
  });

  router.add('GET', '/api/sgi/documents/:id/download', MA, (ctx) => {
    requireAny(ctx, ['sgi.read', 'sgi.participate', 'programs.read']);
    const d = loadDoc(ctx, ctx.params.id);
    if (ctx.query.version && !can(ctx.user, 'sgi.read')) throw new HttpError(403, 'No tienes permiso para ver versiones anteriores.');
    const data = docVersionData(ctx, d, ctx.query.version);
    const format = ctx.query.format ?? (data.content ? 'html' : 'file');
    if (format === 'file' || !data.content) {
      if (!data.file_id) throw new HttpError(404, 'Este documento no tiene archivo.');
      return docFileReply(ctx, d, data, format === 'file' && ctx.query.inline === '1');
    }
    if (format === 'docx') {
      const name = `${safeName(`${d.code} ${data.title}`)}${data.version ? ` v${data.version}` : ' borrador'}.docx`;
      return new Reply(200, docDocx(ctx, d, data), { 'Content-Type': DOCX_MIME, 'Content-Disposition': attachment(name), 'Cache-Control': 'no-store' });
    }
    const org = ctx.db.prepare('SELECT * FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const users = userNames(ctx.db, ctx.user.org_id);
    const row = docRow(d, users);
    const body = `<div class="meta"><div><b>Código</b>${esc(d.code)}</div><div><b>Versión</b>${data.version || 'Borrador'}</div><div><b>${data.version ? 'Aprobado' : 'Estado'}</b>${esc(data.version ? data.approved_at?.slice(0, 10) : data.status.replace('_', ' '))}</div><div><b>Cláusulas</b>${esc(row.clauses.join(', '))}</div></div>
<style>.doc h2{font-size:16px;color:#1c5a4c;margin:18px 0 6px}.doc h3{font-size:13px;margin:14px 0 4px}.doc p{margin:0 0 8px}.doc ul{margin:0 0 8px 18px;padding:0}.doc{font-size:13px;line-height:1.55}${data.version ? '' : '.doc{position:relative}.doc:before{content:"BORRADOR";position:fixed;top:40%;left:15%;font-size:90px;color:rgba(28,90,76,.08);transform:rotate(-25deg);font-weight:800}'}</style>
<div class="doc">${textToHtml(data.content)}</div>`;
    return new Reply(200, reportPage({ org, title: data.title, subtitle: `${d.code}${data.version ? ` · versión ${data.version}` : ' · borrador'}`, body }), { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/sgi/export', { ...M, perm: 'sgi.read' }, (ctx) => {
    const out = exportZip(ctx);
    return new Reply(200, out.data, { 'Content-Type': 'application/zip', 'Content-Disposition': attachment(out.name), 'Cache-Control': 'no-store' });
  });

  router.add('GET', '/api/sgi/master', { ...M, perm: 'sgi.read' }, (ctx) => {
    const users = userNames(ctx.db, ctx.user.org_id);
    const sheets = [masterSheet(ctx.db, ctx.user.org_id, users), ...REGISTER_KEYS.filter((k) => !REGISTERS[k].perm).map((k) => registerSheet(ctx.db, ctx.user.org_id, k, ctx.today, users)).filter((s) => s.rows.length)];
    return new Reply(200, toXlsx(sheets), { 'Content-Type': XLSX_MIME, 'Content-Disposition': attachment('Listado maestro y registros del SGI.xlsx'), 'Cache-Control': 'no-store' });
  });

  // ── Asistente
  router.add('GET', '/api/sgi/chat', { ...M, perm: 'sgi.read' }, (ctx) => {
    const rows = ctx.db.prepare('SELECT id, role, content, proposals_json, engine, created_at FROM sgi_chat WHERE user_id = ? AND org_id = ? ORDER BY id DESC LIMIT 60').all(ctx.user.id, ctx.user.org_id).reverse();
    return { ai: aiEnabled(), messages: rows.map((r) => ({ id: r.id, role: r.role, content: r.content, proposals: JSON.parse(r.proposals_json || '[]'), engine: r.engine, created_at: r.created_at })) };
  });

  router.add('POST', '/api/sgi/chat', { ...M, perm: 'sgi.read' }, async (ctx) => {
    const message = str(ctx.body.message, 'El mensaje', { max: 4000 });
    const history = ctx.db.prepare('SELECT role, content FROM sgi_chat WHERE user_id = ? AND org_id = ? ORDER BY id DESC LIMIT 16').all(ctx.user.id, ctx.user.org_id).reverse();
    const facts = gatherFacts(ctx.db, ctx.user.org_id, ctx.today);
    const status = roadmapStatus(ctx.db, ctx.user.org_id, facts);
    const reply = await converse({ facts, status, user: ctx.user, history, message });
    const insert = ctx.db.prepare('INSERT INTO sgi_chat (org_id, user_id, role, content, proposals_json, engine) VALUES (?,?,?,?,?,?)');
    insert.run(ctx.user.org_id, ctx.user.id, 'user', message, null, null);
    const id = Number(insert.run(ctx.user.org_id, ctx.user.id, 'assistant', reply.text, JSON.stringify(reply.proposals), reply.engine).lastInsertRowid);
    return { id, role: 'assistant', content: reply.text, proposals: reply.proposals, engine: reply.engine };
  });

  router.add('DELETE', '/api/sgi/chat', { ...M, perm: 'sgi.read' }, (ctx) => {
    ctx.db.prepare('DELETE FROM sgi_chat WHERE user_id = ? AND org_id = ?').run(ctx.user.id, ctx.user.org_id);
    return { ok: true };
  });

  // Aplica una propuesta guardada (no se acepta contenido libre desde el navegador).
  router.add('POST', '/api/sgi/chat/:id/apply', { ...M, perm: 'sgi.write' }, (ctx) => {
    const row = ctx.db.prepare("SELECT * FROM sgi_chat WHERE id = ? AND user_id = ? AND org_id = ? AND role = 'assistant'").get(Number(ctx.params.id), ctx.user.id, ctx.user.org_id);
    if (!row) throw new HttpError(404, 'El mensaje no existe.');
    const proposals = JSON.parse(row.proposals_json || '[]');
    const index = int(ctx.body.index, 'La propuesta', { min: 0, max: proposals.length - 1 });
    const p = proposals[index];
    if (p.applied) throw new HttpError(409, 'Esa propuesta ya se agregó.');
    let result;
    if (p.type === 'registro') {
      const data = { ...p.data };
      for (const f of REGISTERS[p.register].fields.filter((x) => x.type === 'user')) if (data[f.k]) delete data[f.k];
      if (REGISTERS[p.register].fields.some((f) => f.k === 'responsable')) data.responsable = ctx.user.id;
      result = { ...insertRecord(ctx.db, { orgId: ctx.user.org_id, register: p.register, data, source: 'asistente', userId: ctx.user.id }), link: `reg:${p.register}` };
    } else if (p.type === 'ejemplos') {
      result = { added: loadExamples(ctx, p.register), link: `reg:${p.register}` };
    } else if (p.type === 'documento' && p.template) {
      result = { ...createFromTemplate(ctx, p.template), link: 'tab:documentos' };
    } else if (p.type === 'documento') {
      const id = randomUUID();
      const code = nextCode(ctx.db, ctx.user.org_id, p.kind);
      ctx.db.prepare('INSERT INTO sgi_documents (id, org_id, code, title, kind, clauses_json, content, owner_id, created_by) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(id, ctx.user.org_id, code, p.title, p.kind, JSON.stringify(p.clauses), p.content, ctx.user.id, ctx.user.id);
      result = { id, code, link: 'tab:documentos' };
    } else throw new HttpError(400, 'La propuesta no es válida.');
    proposals[index] = { ...p, applied: true };
    ctx.db.prepare('UPDATE sgi_chat SET proposals_json = ? WHERE id = ?').run(JSON.stringify(proposals), row.id);
    return result;
  });

  // ── Canal público de participación (sin cuenta: enlace o QR para la operación)
  const orgByToken = (ctx) => {
    const token = String(ctx.params.token ?? '');
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) throw new HttpError(404, 'El enlace no es válido.');
    const row = ctx.db.prepare(`SELECT o.id, o.name, o.modules, o.active FROM sgi_settings s JOIN organizations o ON o.id = s.org_id WHERE s.public_token = ?`).get(token);
    if (!row || !row.active) throw new HttpError(404, 'El enlace no es válido o fue cambiado.');
    let mods = null;
    try { mods = row.modules ? JSON.parse(row.modules) : null; } catch { mods = null; }
    if (Array.isArray(mods) && !mods.includes('sgi')) throw new HttpError(404, 'El enlace no está activo.');
    return row;
  };

  router.add('GET', '/api/public/participa/:token', { auth: false }, (ctx) => {
    const org = orgByToken(ctx);
    const sites = ctx.db.prepare('SELECT name FROM sites WHERE org_id = ? AND active = 1 ORDER BY name').all(org.id).map((s) => s.name);
    return { org: org.name, sites, types: REGISTERS.participacion.fields.find((f) => f.k === 'tipo').options };
  });

  router.add('POST', '/api/public/participa/:token', { auth: false }, (ctx) => {
    if (!publicLimiter.check(ctx.ip)) throw new HttpError(429, 'Recibimos muchos envíos desde esta conexión. Inténtalo más tarde.');
    const org = orgByToken(ctx);
    const b = ctx.body;
    const data = cleanData('participacion', {
      tipo: b.tipo, descripcion: str(b.descripcion, 'La descripción', { min: 5, max: 2000 }),
      obra: str(b.obra, 'La obra', { max: 120, optional: true }) ?? '', autor: str(b.autor, 'El nombre', { max: 120, optional: true }) ?? 'Anónimo', estado: 'Recibida',
    });
    if (!data.tipo) throw new HttpError(400, 'Elige el tipo de aporte.');
    publicLimiter.fail(ctx.ip);
    const created = insertRecord(ctx.db, { orgId: org.id, register: 'participacion', data, source: 'publico' });
    notifyParticipation(ctx.db, org.id, created.id, data);
    return new Reply(201, { ok: true, number: created.number });
  });
}

