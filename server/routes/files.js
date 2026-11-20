import { HttpError, MAX_JSON_BYTES, Reply } from '../lib/http.js';
import { saveChunk } from '../lib/chunked.js';
import { loadStored } from '../lib/archive.js';
import { scopeClause } from '../lib/queries.js';
import { can } from '../lib/rules.js';

export default function register(router) {
  // Parte de un envío grande (ver lib/chunked.js).
  router.add('POST', '/api/uploads/chunk', {}, (ctx) => saveChunk(ctx.dataDir, ctx.user.id, ctx.body, MAX_JSON_BYTES));

  router.add('GET', '/api/files/:id', {}, async (ctx) => {
    const file = ctx.db.prepare('SELECT * FROM files WHERE id = ? AND org_id = ?').get(ctx.params.id, ctx.user.org_id);
    if (!file) throw new HttpError(404, 'El archivo no existe.');

    // Los adjuntos de denuncias Ley Karin solo los ve quien gestiona esos casos.
    if (!can(ctx.user, 'karin.cases') && ctx.db.prepare("SELECT 1 FROM sgi_records WHERE org_id = ? AND register = 'karin_denuncias' AND data_json LIKE ?").get(ctx.user.org_id, `%${file.id}%`)) {
      throw new HttpError(404, 'El archivo no existe.');
    }
    if (ctx.user.role === 'mandante') {
      const findings = scopeClause(ctx, 'f.site_id');
      const workers = scopeClause(ctx, 'w.site_id');
      const visible = ctx.db
        .prepare(`SELECT 1 FROM finding_media m JOIN findings f ON f.id = m.finding_id WHERE m.file_id = ?${findings.sql}
                  UNION SELECT 1 FROM worker_documents d JOIN workers w ON w.id = d.worker_id WHERE d.file_id = ?${workers.sql}`)
        .get(file.id, ...findings.params, file.id, ...workers.params);
      if (!visible) throw new HttpError(404, 'El archivo no existe.');
    }

    let body;
    try {
      body = await loadStored(ctx.dataDir, file, ctx.db);
    } catch (err) {
      if (err instanceof Error && 'code' in err && err.code === 'ENOENT') throw new HttpError(404, 'El archivo no está disponible.');
      throw err;
    }
    return new Reply(200, body, {
      'Content-Type': file.mime,
      'Content-Disposition': `inline; filename="${file.id}.${file.ext}"`,
      'Cache-Control': 'private, max-age=3600',
      // El visor de PDF del navegador no funciona con la política estricta global.
      'Content-Security-Policy': "frame-ancestors 'none'",
    });
  });
}
