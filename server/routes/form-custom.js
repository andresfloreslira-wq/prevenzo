// Editor de formularios: checklists de inspección, permisos de trabajo y registros (SGI, Ley Karin, MINSAL).
import { listCargos } from '../lib/cargos.js';
import { templateCargos } from '../lib/queries.js';
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { list, oneOf, str } from '../lib/validate.js';
import { SEVERITIES } from '../lib/rules.js';
import { hasModule } from '../lib/modules.js';
import { REGISTERS, REGISTER_KEYS, CUSTOM_TYPES } from '../lib/sgi-registers.js';
import { PROGRAMS } from '../lib/programs.js';
import { PERMIT_TYPES } from '../lib/permits.js';
import { cleanPermitChecklistRules, cleanPermitCustom, cleanPermitDocRules, permitChecklistRules, cleanRegisterCustom, newPermitKey, permitDocRules, permitTypesFor, registerCustoms, saveCustom } from '../lib/form-custom.js';
import { astTemplate, charlaTopics, cleanAstTemplate, cleanCharlaTopics, saveAstTemplate } from '../lib/ast.js';
import { ACTIVITIES } from '../lib/ast-library.js';
import { GUIDES, GUIDE_LIST } from '../lib/ast-guide.js';
import { uploadForm } from './forms.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FORMATS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../formats');
import { cleanTemplateFields, fieldsFromDocx } from '../lib/form-fields.js';
import { checklistFromDocx } from '../lib/checklist-import.js';
import { DOCX_MIME, decodeDataUrl, readStored } from '../lib/uploads.js';

const P = { perm: 'config.write' };

// Ítems de un checklist: se conservan los id existentes (el historial de inspecciones los usa).
function cleanItems(raw) {
  const items = list(raw, 'Las preguntas', { max: 100, optional: false });
  if (!items.length) throw new HttpError(400, 'Agrega al menos una pregunta.');
  const seen = new Set();
  let n = 0;
  return items.map((it) => {
    let id = typeof it?.id === 'string' && /^[a-z0-9_]{1,24}$/.test(it.id) && !seen.has(it.id) ? it.id : null;
    while (!id || seen.has(id)) id = `q${Date.now().toString(36)}${n++}`;
    seen.add(id);
    return { id, text: str(it?.text, 'La pregunta', { max: 300 }), severity: oneOf(it?.severity ?? 'grave', SEVERITIES, 'La criticidad') };
  });
}

// Cargos que hacen un checklist: solo cargos de la empresa; vacío (null) = todos.
function cargosField(ctx, v) {
  if (!Array.isArray(v)) throw new HttpError(400, 'Los cargos no son válidos.');
  const valid = new Set(ctx.db.prepare('SELECT id FROM job_profiles WHERE org_id = ?').all(ctx.user.org_id).map((r) => r.id));
  const ids = [...new Set(v.filter((c) => valid.has(c)))];
  return ids.length ? JSON.stringify(ids) : null;
}

export default function register(router) {
  router.add('GET', '/api/form-custom', P, (ctx) => {
    const customs = registerCustoms(ctx.db, ctx.user.org_id);
    const mods = ctx.user.org_modules;
    const progMod = (prog) => (prog === 'organismo' ? 'minsal' : PROGRAMS[prog]?.module ?? 'minsal');
    const registers = REGISTER_KEYS
      .filter((k) => (REGISTERS[k].program ? hasModule({ modules: mods }, progMod(REGISTERS[k].program)) : hasModule({ modules: mods }, 'sgi')))
      .map((k) => ({ key: k, label: REGISTERS[k].label, group: REGISTERS[k].program ? (PROGRAMS[REGISTERS[k].program]?.label ?? 'Organismo administrador') : 'Sistema de gestión ISO', fields: REGISTERS[k].fields.filter((f) => !['norms', 'user', 'file'].includes(f.type)).map(({ k: fk, label, type, options, required }) => ({ k: fk, label, type, options, required: Boolean(required) })), custom: customs[k] ?? null }));
    const templates = ctx.db.prepare('SELECT t.id, t.name, t.items_json, t.fields_json, t.cargos, COALESCE(t.archived, 0) AS archived, (SELECT COUNT(*) FROM inspections i WHERE i.template_id = t.id) AS used FROM templates t WHERE t.org_id = ? ORDER BY t.name').all(ctx.user.org_id)
      .map((t) => ({ id: t.id, name: t.name, items: JSON.parse(t.items_json), fields: JSON.parse(t.fields_json || '[]'), cargos: templateCargos(t.cargos), used: t.used, archived: Boolean(t.archived) }));
    const cargos = listCargos(ctx.db, ctx.user.org_id).map((c) => ({ id: c.id, name: c.name }));
    const permits = hasModule({ modules: mods }, 'permisos') ? Object.entries(permitTypesFor(ctx.db, ctx.user.org_id)).map(([key, t]) => ({ key, name: t.name, checklist: t.checklist, sections: t.sections ?? [], requiredDoc: t.requiredDoc ?? '', requiredDocs: t.requiredDocs ?? [], requiresAst: t.requiresAst !== false, requiresCharla: t.requiresCharla !== false, checklists: t.checklists ?? [], measurements: t.measurements ?? [], builtin: t.builtin, customized: Boolean(t.customized), disabled: Boolean(t.disabled), removed: Boolean(t.removed), default_name: PERMIT_TYPES[key]?.name ?? null })) : null;
    const docTypes = ctx.db.prepare('SELECT name FROM document_types WHERE org_id = ? AND COALESCE(archived, 0) = 0 ORDER BY name').all(ctx.user.org_id).map((d) => d.name);
    return {
      templates, cargos, permits, registers, field_types: CUSTOM_TYPES, doc_types: docTypes,
      permit_doc_rules: permits ? permitDocRules(ctx.db, ctx.user.org_id) : null,
      permit_checklist_rules: permits ? permitChecklistRules(ctx.db, ctx.user.org_id) : null,
      ast_template: astTemplate(ctx.db, ctx.user.org_id), ast_guides: GUIDE_LIST,
      ast_activities: Object.entries(ACTIVITIES).map(([key, a]) => ({ key, name: a.name })),
      charla_topics: charlaTopics(ctx.db, ctx.user.org_id),
    };
  });

  // ── Checklists de inspección
  router.add('PUT', '/api/templates/:id', P, (ctx) => {
    const t = ctx.db.prepare('SELECT * FROM templates WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!t) throw new HttpError(404, 'La plantilla no existe.');
    const name = str(ctx.body.name, 'El nombre', { max: 120 });
    if (ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ? AND id <> ?').get(ctx.user.org_id, name, t.id)) throw new HttpError(409, 'Ya existe una plantilla con ese nombre.');
    const fields = ctx.body.fields !== undefined ? cleanTemplateFields(ctx.body.fields) : JSON.parse(t.fields_json || '[]');
    ctx.db.prepare('UPDATE templates SET name = ?, items_json = ?, cargos = ?, fields_json = ? WHERE id = ?').run(name, JSON.stringify(cleanItems(ctx.body.items)), ctx.body.cargos !== undefined ? cargosField(ctx, ctx.body.cargos) : t.cargos, fields.length ? JSON.stringify(fields) : null, t.id);
    return { ok: true };
  });

  // Word → checklist: lee las preguntas del documento y devuelve la propuesta (no guarda; el usuario revisa y guarda).
  router.add('POST', '/api/templates/from-docx', P, async (ctx) => {
    const { buf } = decodeDataUrl(ctx.body.data_url, [DOCX_MIME], 'El Word', 8 * 1024 * 1024);
    let r;
    try { r = await checklistFromDocx(buf, String(ctx.body.filename ?? '').slice(0, 160)); } catch (err) { throw new HttpError(400, err.message || 'No se pudo leer el Word.'); }
    if (!r.items.length) throw new HttpError(422, 'No encontré preguntas en el Word. El checklist debe estar en una tabla con columnas de respuesta (SI / NO / N/A, Cumple / No cumple…) o como lista numerada.');
    let name = r.name || 'Checklist';
    for (let i = 2; ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ?').get(ctx.user.org_id, name); i++) name = `${r.name} (${i})`.slice(0, 120);
    // Además de las preguntas: los datos que el formato pide llenar (patente, kilometraje, resultado, firma…).
    const extra = await fieldsFromDocx(buf);
    return { ...r, name, fields: extra.fields, fields_source: extra.source };
  });

  // Checklist que ya tiene su Word como formato: lee de ahí los datos que pide llenar (no guarda; se revisa en el editor).
  router.add('POST', '/api/templates/:id/read-fields', P, async (ctx) => {
    const t = ctx.db.prepare('SELECT id FROM templates WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!t) throw new HttpError(404, 'La plantilla no existe.');
    const file = ctx.db.prepare(`SELECT f.* FROM form_templates ft JOIN files f ON f.id = ft.file_id
      WHERE ft.org_id = ? AND ft.kind = 'inspeccion' AND ft.inspection_template_id = ? AND ft.active = 1 ORDER BY ft.created_at DESC LIMIT 1`).get(ctx.user.org_id, t.id);
    if (!file) throw new HttpError(404, 'Este checklist no tiene un Word como formato. Cárgalo con 📎 Formato.');
    const r = await fieldsFromDocx(readStored(ctx.dataDir, file));
    return { fields: r.fields, source: r.source };
  });

  router.add('POST', '/api/templates/:id/duplicate', P, (ctx) => {
    const t = ctx.db.prepare('SELECT * FROM templates WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!t) throw new HttpError(404, 'La plantilla no existe.');
    let name = `${t.name} (copia)`;
    for (let i = 2; ctx.db.prepare('SELECT 1 FROM templates WHERE org_id = ? AND name = ?').get(ctx.user.org_id, name); i++) name = `${t.name} (copia ${i})`;
    const id = randomUUID();
    ctx.db.prepare('INSERT INTO templates (id, org_id, name, items_json, fields_json) VALUES (?,?,?,?,?)').run(id, ctx.user.org_id, name.slice(0, 120), t.items_json, t.fields_json);
    return new Reply(201, { id, name });
  });

  router.add('DELETE', '/api/templates/:id', P, (ctx) => {
    const t = ctx.db.prepare('SELECT * FROM templates WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!t) throw new HttpError(404, 'La plantilla no existe.');
    // Ya usada en inspecciones: se da de baja (no aparece en inspecciones nuevas) y se conserva el historial.
    if (ctx.db.prepare('SELECT 1 FROM inspections WHERE template_id = ?').get(t.id)) {
      ctx.db.prepare('UPDATE templates SET archived = 1 WHERE id = ?').run(t.id);
      return { ok: true, archived: true };
    }
    // Su formato Word queda sin checklist: se desactiva y se suelta, para poder borrar la plantilla.
    ctx.db.prepare('UPDATE form_templates SET inspection_template_id = NULL, active = 0 WHERE inspection_template_id = ? AND org_id = ?').run(t.id, ctx.user.org_id);
    ctx.db.prepare('DELETE FROM templates WHERE id = ?').run(t.id);
    return { ok: true, deleted: true };
  });
  router.add('POST', '/api/templates/:id/restore', P, (ctx) => {
    const r = ctx.db.prepare('UPDATE templates SET archived = 0 WHERE id = ? AND org_id = ?').run(ctx.params.id, ctx.user.org_id);
    if (!r.changes) throw new HttpError(404, 'La plantilla no existe.');
    return { ok: true };
  });

  // ── Permisos de trabajo
  router.add('PUT', '/api/form-custom/permits/:key', { ...P, module: 'permisos' }, (ctx) => {
    const key = ctx.params.key;
    const exists = PERMIT_TYPES[key] || ctx.db.prepare("SELECT 1 FROM form_custom WHERE org_id = ? AND kind = 'permit' AND key = ?").get(ctx.user.org_id, key);
    if (!exists) throw new HttpError(404, 'El tipo de permiso no existe.');
    if (ctx.body.reset === true) {
      if (!PERMIT_TYPES[key]) throw new HttpError(400, 'Un permiso propio no se restablece: desactívalo.');
      saveCustom(ctx.db, ctx.user.org_id, 'permit', key, null);
      return { ok: true };
    }
    saveCustom(ctx.db, ctx.user.org_id, 'permit', key, cleanPermitCustom(key, ctx.body), ctx.user.id, ctx.now().toISOString());
    return { ok: true };
  });

  // Eliminar un tipo de permiso: uno propio sin permisos emitidos se borra; si ya se usó (o es de fábrica)
  // queda eliminado de la lista y no se puede solicitar, pero los permisos emitidos lo conservan. Se puede restaurar.
  router.add('DELETE', '/api/form-custom/permits/:key', { ...P, module: 'permisos' }, (ctx) => {
    const key = ctx.params.key;
    const types = permitTypesFor(ctx.db, ctx.user.org_id);
    const t = types[key];
    if (!t) throw new HttpError(404, 'El tipo de permiso no existe.');
    const used = ctx.db.prepare('SELECT COUNT(*) AS n FROM permits WHERE org_id = ? AND type = ?').get(ctx.user.org_id, key).n;
    if (!PERMIT_TYPES[key] && !used) { saveCustom(ctx.db, ctx.user.org_id, 'permit', key, null); return { deleted: true }; }
    const cur = ctx.db.prepare("SELECT data_json FROM form_custom WHERE org_id = ? AND kind = 'permit' AND key = ?").get(ctx.user.org_id, key);
    const data = cur ? JSON.parse(cur.data_json) : { name: t.name, checklist: t.checklist, sections: [], requiredDocs: t.requiredDocs, requiresAst: t.requiresAst, untouched: true };
    saveCustom(ctx.db, ctx.user.org_id, 'permit', key, { ...data, disabled: true, removed: true }, ctx.user.id, ctx.now().toISOString());
    return { archived: true, used };
  });
  router.add('POST', '/api/form-custom/permits/:key/restore', { ...P, module: 'permisos' }, (ctx) => {
    const key = ctx.params.key;
    const cur = ctx.db.prepare("SELECT data_json FROM form_custom WHERE org_id = ? AND kind = 'permit' AND key = ?").get(ctx.user.org_id, key);
    if (!cur) throw new HttpError(404, 'El tipo de permiso no existe.');
    const { removed, disabled, untouched, ...data } = JSON.parse(cur.data_json);
    if (untouched && PERMIT_TYPES[key]) saveCustom(ctx.db, ctx.user.org_id, 'permit', key, null);
    else saveCustom(ctx.db, ctx.user.org_id, 'permit', key, data, ctx.user.id, ctx.now().toISOString());
    return { ok: true };
  });

  router.add('POST', '/api/form-custom/permits', { ...P, module: 'permisos' }, (ctx) => {
    const data = cleanPermitCustom(null, ctx.body);
    let key = newPermitKey(data.name);
    const taken = (k) => PERMIT_TYPES[k] || ctx.db.prepare("SELECT 1 FROM form_custom WHERE org_id = ? AND kind = 'permit' AND key = ?").get(ctx.user.org_id, k);
    for (let i = 2; taken(key); i++) key = `${newPermitKey(data.name)}_${i}`;
    saveCustom(ctx.db, ctx.user.org_id, 'permit', key, data, ctx.user.id, ctx.now().toISOString());
    return new Reply(201, { key });
  });

  // Documentos que todo ejecutante debe tener al día para cualquier permiso.
  router.add('PUT', '/api/form-custom/permit-docs', { ...P, module: 'permisos' }, (ctx) => {
    saveCustom(ctx.db, ctx.user.org_id, 'permit_rules', 'docs', cleanPermitDocRules(ctx.db, ctx.user.org_id, ctx.body), ctx.user.id, ctx.now().toISOString());
    return { ok: true, rules: permitDocRules(ctx.db, ctx.user.org_id) };
  });

  // Checklists del día que deben estar hechos antes de solicitar cualquier permiso.
  router.add('PUT', '/api/form-custom/permit-checklists', { ...P, module: 'permisos' }, (ctx) => {
    saveCustom(ctx.db, ctx.user.org_id, 'permit_rules', 'checklists', cleanPermitChecklistRules(ctx.db, ctx.user.org_id, ctx.body), ctx.user.id, ctx.now().toISOString());
    return { ok: true, rules: permitChecklistRules(ctx.db, ctx.user.org_id) };
  });

  // ── Plantilla de la AST/ART (campos exigidos, pasos por defecto, EPP y biblioteca propia de peligros)
  router.add('PUT', '/api/form-custom/ast', P, (ctx) => {
    if (ctx.body.reset === true) saveAstTemplate(ctx.db, ctx.user.org_id, null);
    else saveAstTemplate(ctx.db, ctx.user.org_id, cleanAstTemplate(ctx.body), ctx.user.id, ctx.now().toISOString());
    // Al elegir una AST guiada que trae su propio Word (p. ej. REG-SSTMA-012), ese Word queda como formato activo de la AST.
    const guide = GUIDES[astTemplate(ctx.db, ctx.user.org_id).guide];
    let format = null;
    if (guide?.word_file) {
      const name = `${guide.format_code} · AST ${guide.name.toLowerCase()}`;
      // El Word que trae Prevenzo se renueva en cada activación (así llegan sus mejoras); uno subido por la empresa se respeta.
      ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'ast' AND active = 1 AND name = ?").run(ctx.user.org_id, name);
      const active = ctx.db.prepare("SELECT name FROM form_templates WHERE org_id = ? AND kind = 'ast' AND active = 1").all(ctx.user.org_id);
      if (!active.some((f) => f.name.startsWith(guide.format_code))) {
        const buf = fs.readFileSync(path.join(FORMATS_DIR, guide.word_file));
        format = uploadForm(ctx, ctx.user.org_id, { data_url: `data:${DOCX_MIME};base64,${buf.toString('base64')}`, filename: guide.word_file, kind: 'ast', name }).name;
      }
    }
    if (guide?.charla_file) {
      const { file, name } = guide.charla_file;
      ctx.db.prepare("UPDATE form_templates SET active = 0 WHERE org_id = ? AND kind = 'asistencia' AND active = 1").run(ctx.user.org_id);
      const buf = fs.readFileSync(path.join(FORMATS_DIR, file));
      uploadForm(ctx, ctx.user.org_id, { data_url: `data:${DOCX_MIME};base64,${buf.toString('base64')}`, filename: file, kind: 'asistencia', name });
    }
    return { ok: true, template: astTemplate(ctx.db, ctx.user.org_id), format };
  });

  // ── Biblioteca de temas de charlas de 5 minutos
  router.add('PUT', '/api/form-custom/charla-topics', P, (ctx) => {
    if (ctx.body.reset === true) saveCustom(ctx.db, ctx.user.org_id, 'charla', 'topics', null);
    else saveCustom(ctx.db, ctx.user.org_id, 'charla', 'topics', cleanCharlaTopics(ctx.body), ctx.user.id, ctx.now().toISOString());
    return { ok: true, topics: charlaTopics(ctx.db, ctx.user.org_id) };
  });

  // ── Registros
  router.add('PUT', '/api/form-custom/registers/:key', P, (ctx) => {
    const key = oneOf(ctx.params.key, REGISTER_KEYS, 'El registro');
    const data = ctx.body.reset === true ? null : cleanRegisterCustom(key, ctx.body);
    saveCustom(ctx.db, ctx.user.org_id, 'register', key, data, ctx.user.id, ctx.now().toISOString());
    return { ok: true, custom: data };
  });
}
