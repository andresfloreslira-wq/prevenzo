import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { bool, isoDate, list, oneOf, str, uuid } from '../lib/validate.js';
import { SEVERITIES } from '../lib/rules.js';
import { requireOrgUser, requireSite, scopeClause } from '../lib/queries.js';
import { insertFinding } from '../lib/findings.js';
import { CONTROL_TYPES, LEVELS, SCALE, riskLevel } from '../lib/iper.js';
import { decodeDataUrl } from '../lib/uploads.js';
import { XLSX_MIME } from '../lib/xlsx.js';
import { libraryEntry, parseIperWorkbook } from '../lib/iper-import.js';
import { astTemplate, cleanAstTemplate, saveAstTemplate } from '../lib/ast.js';
import { can } from '../lib/rules.js';

const M = { module: 'iper' };

function scale(v, field, optional = false) {
  if ((v === undefined || v === null || v === '') && optional) return null;
  const n = Number(v);
  if (!SCALE.includes(n)) throw new HttpError(400, `${field} debe ser 1, 2 o 4.`);
  return n;
}

function controls(v) {
  return list(v ?? [], 'Las medidas de control', { max: 30 }).map((c) => ({
    type: oneOf(c?.type, Object.keys(CONTROL_TYPES), 'El tipo de control'),
    text: str(c?.text, 'La medida de control', { max: 500 }),
  }));
}

export function decorateRow(r) {
  const residual = riskLevel(r.residual_probability, r.residual_consequence);
  return {
    ...r,
    routine: Boolean(r.routine),
    controls: JSON.parse(r.controls_json || '[]'),
    controls_json: undefined,
    value: r.probability * r.consequence,
    level: riskLevel(r.probability, r.consequence),
    residual_value: residual ? r.residual_probability * r.residual_consequence : null,
    residual_level: residual,
  };
}

export function listIper(ctx, siteId = null) {
  const scope = scopeClause(ctx, 'r.site_id');
  return ctx.db
    .prepare(`SELECT r.*, s.name AS site_name, u.full_name AS responsible_name, e.full_name AS updated_by_name,
                     (SELECT COUNT(*) FROM findings f WHERE f.iper_id = r.id AND f.status <> 'cerrado') AS open_actions
              FROM iper_rows r JOIN sites s ON s.id = r.site_id LEFT JOIN users u ON u.id = r.responsible_id LEFT JOIN users e ON e.id = r.updated_by
              WHERE r.org_id = ?${siteId ? ' AND r.site_id = ?' : ''}${scope.sql}
              ORDER BY s.name, r.process, r.activity, r.created_at`)
    .all(ctx.user.org_id, ...(siteId ? [siteId] : []), ...scope.params)
    .map(decorateRow);
}

function readBody(ctx, b, current = {}) {
  const pick = (k, fn) => (b[k] !== undefined ? fn(b[k]) : current[k]);
  const out = {
    site_id: b.site_id !== undefined ? requireSite(ctx, uuid(b.site_id, 'La obra')).id : current.site_id,
    process: pick('process', (v) => str(v, 'El proceso', { max: 200 })),
    activity: pick('activity', (v) => str(v, 'La actividad o tarea', { max: 300 })),
    routine: b.routine !== undefined ? (bool(b.routine, 'Rutinaria') ? 1 : 0) : (current.routine ?? 1),
    hazard: pick('hazard', (v) => str(v, 'El peligro', { max: 300 })),
    risk: pick('risk', (v) => str(v, 'El riesgo', { max: 300 })),
    probability: pick('probability', (v) => scale(v, 'La probabilidad')),
    consequence: pick('consequence', (v) => scale(v, 'La consecuencia')),
    controls_json: b.controls !== undefined ? JSON.stringify(controls(b.controls)) : (current.controls_json ?? '[]'),
    responsible_id: b.responsible_id !== undefined
      ? (b.responsible_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(b.responsible_id, 'El responsable'), 'El responsable').id : null)
      : (current.responsible_id ?? null),
    due_on: pick('due_on', (v) => isoDate(v, 'El plazo', { optional: true })) ?? null,
    residual_probability: pick('residual_probability', (v) => scale(v, 'La probabilidad residual', true)) ?? null,
    residual_consequence: pick('residual_consequence', (v) => scale(v, 'La consecuencia residual', true)) ?? null,
  };
  for (const k of ['site_id', 'process', 'activity', 'hazard', 'risk', 'probability', 'consequence']) {
    if (out[k] === undefined || out[k] === null) throw new HttpError(400, 'Faltan datos obligatorios de la fila.');
  }
  if ((out.residual_probability === null) !== (out.residual_consequence === null)) throw new HttpError(400, 'Indica probabilidad y consecuencia residual, o ninguna.');
  return out;
}

function loadRow(ctx, id) {
  const scope = scopeClause(ctx, 'site_id');
  const row = ctx.db.prepare(`SELECT * FROM iper_rows WHERE id = ? AND org_id = ?${scope.sql}`).get(id, ctx.user.org_id, ...scope.params);
  if (!row) throw new HttpError(404, 'La fila de la matriz no existe.');
  return row;
}

export default function register(router) {
  router.add('GET', '/api/iper', { ...M, perm: 'iper.read' }, (ctx) => {
    const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
    const rows = listIper(ctx, siteId);
    const counts = Object.fromEntries(LEVELS.map((l) => [l, rows.filter((r) => r.level === l).length]));
    const matrix = SCALE.map((p) => SCALE.map((c) => rows.filter((r) => r.probability === p && r.consequence === c).length));
    return {
      rows,
      counts,
      matrix,
      without_controls: rows.filter((r) => r.controls.length === 0 && r.level !== 'tolerable').length,
      critical_without_residual: rows.filter((r) => (r.level === 'importante' || r.level === 'intolerable') && !r.residual_level).length,
    };
  });

  router.add('POST', '/api/iper', { ...M, perm: 'iper.write' }, (ctx) => {
    const d = readBody(ctx, ctx.body);
    const id = randomUUID();
    ctx.db.prepare(`INSERT INTO iper_rows (id, org_id, site_id, process, activity, routine, hazard, risk, probability, consequence, controls_json,
                    responsible_id, due_on, residual_probability, residual_consequence, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, ctx.user.org_id, d.site_id, d.process, d.activity, d.routine, d.hazard, d.risk, d.probability, d.consequence, d.controls_json,
        d.responsible_id, d.due_on, d.residual_probability, d.residual_consequence, ctx.user.id);
    return new Reply(201, { id, level: riskLevel(d.probability, d.consequence) });
  });

  router.add('PATCH', '/api/iper/:id', { ...M, perm: 'iper.write' }, (ctx) => {
    const row = loadRow(ctx, ctx.params.id);
    const d = readBody(ctx, ctx.body, row);
    ctx.db.prepare(`UPDATE iper_rows SET site_id = ?, process = ?, activity = ?, routine = ?, hazard = ?, risk = ?, probability = ?, consequence = ?,
                    controls_json = ?, responsible_id = ?, due_on = ?, residual_probability = ?, residual_consequence = ?, updated_by = ?, updated_at = ? WHERE id = ?`)
      .run(d.site_id, d.process, d.activity, d.routine, d.hazard, d.risk, d.probability, d.consequence, d.controls_json, d.responsible_id, d.due_on,
        d.residual_probability, d.residual_consequence, ctx.user.id, ctx.now().toISOString(), row.id);
    return { id: row.id, level: riskLevel(d.probability, d.consequence) };
  });

  router.add('DELETE', '/api/iper/:id', { ...M, perm: 'iper.write' }, (ctx) => {
    const row = loadRow(ctx, ctx.params.id);
    ctx.db.prepare('DELETE FROM iper_rows WHERE id = ?').run(row.id);
    return { ok: true };
  });

  // Copia la matriz de una obra a otra (punto de partida para una faena nueva).
  router.add('POST', '/api/iper/copy', { ...M, perm: 'iper.write' }, (ctx) => {
    const from = requireSite(ctx, uuid(ctx.body.from_site_id, 'La obra de origen'));
    const to = requireSite(ctx, uuid(ctx.body.to_site_id, 'La obra de destino'));
    if (from.id === to.id) throw new HttpError(400, 'Elige obras distintas.');
    const rows = ctx.db.prepare('SELECT * FROM iper_rows WHERE org_id = ? AND site_id = ?').all(ctx.user.org_id, from.id);
    tx(ctx.db, () => {
      for (const r of rows) {
        ctx.db.prepare(`INSERT INTO iper_rows (id, org_id, site_id, process, activity, routine, hazard, risk, probability, consequence, controls_json,
                        residual_probability, residual_consequence, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(randomUUID(), ctx.user.org_id, to.id, r.process, r.activity, r.routine, r.hazard, r.risk, r.probability, r.consequence, r.controls_json,
            r.residual_probability, r.residual_consequence, ctx.user.id);
      }
    });
    return { copied: rows.length };
  });

  // Importar la matriz desde Excel (formato DS 44 de la empresa o la planilla de Prevenzo).
  // dry_run: solo muestra lo que se cargaría. Las filas ya existentes (mismo proceso, tarea, peligro y riesgo) se actualizan.
  router.add('POST', '/api/iper/import', { ...M, perm: 'iper.write' }, (ctx) => {
    const b = ctx.body;
    const prepared = decodeDataUrl(b.file, [XLSX_MIME], 'La planilla');
    const parsed = parseIperWorkbook(prepared.buf);
    if (parsed.error) throw new HttpError(400, parsed.error);
    if (!parsed.rows.length) throw new HttpError(400, 'La planilla no tiene filas con peligro y evaluación P × C.');
    const site = requireSite(ctx, uuid(b.site_id, 'La obra'));
    const pickCentros = Array.isArray(b.centros) && b.centros.length ? new Set(b.centros.map(String)) : null;
    const rows = parsed.rows.filter((r) => !pickCentros || pickCentros.has(r.centro));
    if (rows.length > 1000) throw new HttpError(400, 'La planilla tiene más de 1.000 filas: divídela por centro de trabajo.');
    const wantLibrary = b.library !== false && can(ctx.user, 'config.write');
    const key = (r) => [r.process, r.activity, r.hazard, r.risk].map((x) => String(x).trim().toLowerCase()).join('|');
    const existing = new Map(ctx.db.prepare('SELECT * FROM iper_rows WHERE org_id = ? AND site_id = ?').all(ctx.user.org_id, site.id).map((r) => [key(r), r]));
    const lib = wantLibrary ? rows.map(libraryEntry).filter(Boolean) : [];
    const tpl = astTemplate(ctx.db, ctx.user.org_id);
    const libKey = (h) => `${h.activity ?? ''}|${h.risk}|${h.hazard}`.toLowerCase();
    const have = new Set((tpl.hazards ?? []).map(libKey));
    const newLib = [];
    for (const h of lib) { if (!have.has(libKey(h))) { have.add(libKey(h)); newLib.push(h); } }
    const room = Math.max(0, 200 - (tpl.hazards ?? []).length);
    const summary = {
      sheet: parsed.sheet, header_row: parsed.header_row, total: parsed.rows.length, selected: rows.length,
      centros: parsed.centros, skipped: parsed.skipped,
      will_add: rows.filter((r) => !existing.has(key(r))).length, will_update: rows.filter((r) => existing.has(key(r))).length,
      library: wantLibrary ? { new: Math.min(newLib.length, room), repeated: lib.length - newLib.length, over_limit: Math.max(0, newLib.length - room) } : null,
      library_denied: b.library !== false && !wantLibrary,
      levels: Object.fromEntries(LEVELS.map((l) => [l, rows.filter((r) => riskLevel(r.probability, r.consequence) === l).length])),
      preview: rows.slice(0, 6).map((r) => ({ process: r.process, activity: r.activity, hazard: r.hazard, risk: r.risk, probability: r.probability, consequence: r.consequence, level: riskLevel(r.probability, r.consequence), controls: r.controls.length })),
    };
    if (b.dry_run === true) return summary;
    let added = 0, updated = 0;
    tx(ctx.db, () => {
      const now = ctx.now().toISOString();
      for (const r of rows) {
        const cur = existing.get(key(r));
        if (cur && !cur.id) continue; // repetida dentro de la misma planilla
        const controlsJson = JSON.stringify(r.controls);
        if (cur) {
          ctx.db.prepare(`UPDATE iper_rows SET routine = ?, probability = ?, consequence = ?, controls_json = ?, residual_probability = ?, residual_consequence = ?,
                          updated_by = ?, updated_at = ? WHERE id = ?`)
            .run(r.routine ? 1 : 0, r.probability, r.consequence, controlsJson, r.residual_probability, r.residual_consequence, ctx.user.id, now, cur.id);
          updated += 1;
        } else {
          ctx.db.prepare(`INSERT INTO iper_rows (id, org_id, site_id, process, activity, routine, hazard, risk, probability, consequence, controls_json,
                          residual_probability, residual_consequence, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(randomUUID(), ctx.user.org_id, site.id, r.process, r.activity, r.routine ? 1 : 0, r.hazard, r.risk, r.probability, r.consequence, controlsJson,
              r.residual_probability, r.residual_consequence, ctx.user.id);
          existing.set(key(r), { id: null });
          added += 1;
        }
      }
      if (newLib.length && room) {
        const data = cleanAstTemplate({ ...tpl, hazards: [...(tpl.hazards ?? []), ...newLib.slice(0, room)] });
        saveAstTemplate(ctx.db, ctx.user.org_id, data, ctx.user.id, now);
      }
    });
    return { ...summary, added, updated, library_added: wantLibrary ? Math.min(newLib.length, room) : 0 };
  });

  // Acción para implementar un control: se sigue como hallazgo hasta su cierre verificado.
  router.add('POST', '/api/iper/:id/action', { ...M, perm: 'iper.write' }, (ctx) => {
    const row = decorateRow(loadRow(ctx, ctx.params.id));
    const text = str(ctx.body.description, 'La acción', { max: 1500 });
    const severity = oneOf(ctx.body.severity ?? (row.level === 'intolerable' || row.level === 'importante' ? 'critico' : 'grave'), SEVERITIES, 'La criticidad');
    const assigneeId = ctx.body.assignee_id ? requireOrgUser(ctx.db, ctx.user.org_id, uuid(ctx.body.assignee_id, 'El responsable'), 'El responsable').id : row.responsible_id;
    const created = tx(ctx.db, () => insertFinding(ctx, {
      id: randomUUID(), siteId: row.site_id, iperId: row.id, origin: 'iper', area: row.process,
      description: `IPER · ${row.hazard}: ${text}`, severity, assigneeId,
    }));
    return new Reply(201, created);
  });
}
