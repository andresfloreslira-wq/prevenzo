// Mapa de riesgos (plano) por obra: lectura, guardado con versiones, fondo, sugerencias de señalética e impresión.
import { HttpError, Reply } from '../lib/http.js';
import { tx } from '../db.js';
import { requireSite, scopeClause } from '../lib/queries.js';
import { IMAGE_TYPES, decodeDataUrl, storeUpload } from '../lib/uploads.js';
import { loadStored } from '../lib/archive.js';
import { aiEnabled, askClaude } from '../lib/sgi-ai.js';
import { int, oneOf, str } from '../lib/validate.js';
import {
  aiExtraSigns, emergencyResources, ensureRiskplanSchema, getVersion, listVersions, loadMap, printPage, riskMapStatus, saveMap,
  siteIperRows, suggestSigns, validateDoc,
} from '../lib/riskplan.js';

const MAX_BG_BYTES = 3 * 1024 * 1024;
const READ = { perm: 'iper.read' };
const WRITE = { perm: 'iper.write' };

function site(ctx) {
  ensureRiskplanSchema(ctx.db);
  return requireSite(ctx, ctx.params.siteId);
}

const mapPayload = (m) => (m ? { doc: m.doc, version: m.version, updated_at: m.updated_at, updated_by_name: m.updated_by_name, iper_at: m.iper_at } : null);

function checkBackground(ctx, s, doc) {
  if (!doc.bg) return;
  const ok = ctx.db.prepare('SELECT 1 FROM riskplan_bgs WHERE file_id = ? AND org_id = ? AND site_id = ?').get(doc.bg.file, ctx.user.org_id, s.id);
  if (!ok) throw new HttpError(400, 'La imagen de fondo no corresponde a este lugar. Súbela de nuevo.');
}

async function bgDataUrl(ctx, fileId) {
  if (!fileId) return null;
  const file = ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(fileId, ctx.user.org_id);
  if (!file) return null;
  try {
    const buf = await loadStored(ctx.dataDir, file, ctx.db);
    return `data:${file.mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export default function register(router) {
  // Estado de los mapas de todas las obras visibles.
  router.add('GET', '/api/riskplan', READ, (ctx) => {
    ensureRiskplanSchema(ctx.db);
    const scope = scopeClause(ctx, 's.id');
    const sites = ctx.db.prepare(`SELECT s.id, s.name FROM sites s WHERE s.org_id = ? AND s.active = 1${scope.sql} ORDER BY s.name`).all(ctx.user.org_id, ...scope.params);
    return { sites: sites.map((s) => ({ ...s, status: riskMapStatus(ctx.db, ctx.user.org_id, s.id) })) };
  });

  router.add('GET', '/api/riskplan/:siteId', READ, (ctx) => {
    const s = site(ctx);
    const org = ctx.db.prepare('SELECT name, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    return {
      site: { id: s.id, name: s.name, address: s.address, client_name: s.client_name },
      map: mapPayload(loadMap(ctx.db, ctx.user.org_id, s.id)),
      status: riskMapStatus(ctx.db, ctx.user.org_id, s.id),
      rows: siteIperRows(ctx.db, ctx.user.org_id, s.id),
      resources: emergencyResources(ctx.db, ctx.user.org_id, s.id),
      ai: aiEnabled(),
      org: { name: org?.name ?? '', logo: org?.logo_data ?? null },
    };
  });

  router.add('PUT', '/api/riskplan/:siteId', WRITE, (ctx) => {
    const s = site(ctx);
    const doc = validateDoc(ctx.body.doc);
    checkBackground(ctx, s, doc);
    const note = str(ctx.body.note, 'La nota', { max: 200, optional: true });
    const base = ctx.body.base_version === undefined || ctx.body.base_version === null ? 0 : int(ctx.body.base_version, 'La versión', { max: 1_000_000 });
    const version = tx(ctx.db, () => {
      const cur = ctx.db.prepare('SELECT version FROM riskplan_maps WHERE org_id = ? AND site_id = ?').get(ctx.user.org_id, s.id);
      if ((cur?.version ?? 0) !== base) throw new HttpError(409, 'Otra persona guardó este plano mientras lo editabas. Recarga para ver su versión (tus cambios quedan como borrador).');
      return saveMap(ctx.db, { orgId: ctx.user.org_id, siteId: s.id, userId: ctx.user.id, doc, note, now: ctx.now() });
    });
    return { version, status: riskMapStatus(ctx.db, ctx.user.org_id, s.id), map: mapPayload(loadMap(ctx.db, ctx.user.org_id, s.id)) };
  });

  // Imagen del plano real (foto o escaneo), reducida en el navegador antes de enviarla.
  router.add('POST', '/api/riskplan/:siteId/background', WRITE, (ctx) => {
    const s = site(ctx);
    const prepared = decodeDataUrl(ctx.body.data_url, IMAGE_TYPES, 'La imagen del plano', MAX_BG_BYTES);
    const id = storeUpload(ctx.db, ctx.dataDir, { orgId: ctx.user.org_id, userId: ctx.user.id }, prepared, `plano-${s.name}`.slice(0, 120));
    ctx.db.prepare('INSERT INTO riskplan_bgs (file_id, org_id, site_id) VALUES (?,?,?)').run(id, ctx.user.org_id, s.id);
    return new Reply(201, { file_id: id });
  });

  router.add('GET', '/api/riskplan/:siteId/background/:fileId', READ, async (ctx) => {
    const s = site(ctx);
    const ok = ctx.db.prepare('SELECT 1 FROM riskplan_bgs WHERE file_id = ? AND org_id = ? AND site_id = ?').get(ctx.params.fileId, ctx.user.org_id, s.id);
    const file = ok ? ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(ctx.params.fileId, ctx.user.org_id) : null;
    if (!file) throw new HttpError(404, 'La imagen no existe.');
    let body;
    try {
      body = await loadStored(ctx.dataDir, file, ctx.db);
    } catch {
      throw new HttpError(404, 'La imagen no está disponible.');
    }
    return new Reply(200, body, { 'Content-Type': file.mime, 'Cache-Control': 'private, max-age=86400' });
  });

  router.add('GET', '/api/riskplan/:siteId/versions', READ, (ctx) => {
    const s = site(ctx);
    return { versions: listVersions(ctx.db, ctx.user.org_id, s.id) };
  });

  router.add('GET', '/api/riskplan/:siteId/versions/:version', READ, (ctx) => {
    const s = site(ctx);
    return getVersion(ctx.db, ctx.user.org_id, s.id, int(ctx.params.version, 'La versión', { min: 1 }));
  });

  router.add('POST', '/api/riskplan/:siteId/versions/:version/restore', WRITE, (ctx) => {
    const s = site(ctx);
    const old = getVersion(ctx.db, ctx.user.org_id, s.id, int(ctx.params.version, 'La versión', { min: 1 }));
    const doc = validateDoc(old.doc);
    const version = tx(ctx.db, () => saveMap(ctx.db, { orgId: ctx.user.org_id, siteId: s.id, userId: ctx.user.id, doc, note: `Restaurada desde la versión ${old.version}`, now: ctx.now() }));
    return { version, status: riskMapStatus(ctx.db, ctx.user.org_id, s.id), map: mapPayload(loadMap(ctx.db, ctx.user.org_id, s.id)) };
  });

  // Propuesta de señalética para el plano que se está editando (reglas siempre; IA opcional como complemento).
  router.add('POST', '/api/riskplan/:siteId/suggest', WRITE, async (ctx) => {
    const s = site(ctx);
    const doc = validateDoc(ctx.body.doc);
    const rows = siteIperRows(ctx.db, ctx.user.org_id, s.id);
    let extra = {};
    let engine = 'reglas';
    if (ctx.body.ai !== false && aiEnabled()) {
      const got = await aiExtraSigns(doc, rows, askClaude).catch(() => null);
      if (got) { extra = got; engine = 'reglas+ia'; }
    }
    const resources = emergencyResources(ctx.db, ctx.user.org_id, s.id);
    const placed = new Set(doc.items.filter((it) => it.t === 'sign' && it.res).map((it) => it.res));
    return {
      suggestions: suggestSigns(doc, rows, { extra }),
      resources: resources.map((r) => ({ ...r, placed: placed.has(r.key) })),
      engine,
    };
  });

  router.add('GET', '/api/riskplan/:siteId/print', READ, async (ctx) => {
    const s = site(ctx);
    const size = oneOf(ctx.query.size || 'A3', ['A3', 'A4'], 'El tamaño');
    const map = loadMap(ctx.db, ctx.user.org_id, s.id);
    if (!map) throw new HttpError(404, 'Este lugar aún no tiene mapa de riesgos guardado.');
    const org = ctx.db.prepare('SELECT id, name, rut, logo_data FROM organizations WHERE id = ?').get(ctx.user.org_id);
    const client = s.logo_data ? { name: s.client_name || s.name, logo_data: s.logo_data } : null;
    const html = printPage({
      org, site: s, map, size, client,
      rows: siteIperRows(ctx.db, ctx.user.org_id, s.id),
      status: riskMapStatus(ctx.db, ctx.user.org_id, s.id),
      bgDataUrl: await bgDataUrl(ctx, map.doc.bg?.file),
      responsibleFallback: map.updated_by_name ?? '',
    });
    return new Reply(200, html, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  });
}
