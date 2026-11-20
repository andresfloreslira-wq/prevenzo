// Eliminar con papelera (30 días para recuperar) y, en Plataforma, eliminar empresas completas,
// solicitudes web, sugerencias y códigos sin uso.
import { HttpError } from '../lib/http.js';
import { can } from '../lib/rules.js';
import { str } from '../lib/validate.js';
import { ENTITIES, KEEP_DAYS, moveToTrash, preview, purgeOrg, purgeTrash, restore } from '../lib/trash.js';
import { normCode } from '../lib/coupons.js';

const P = { platform: true };
const ADMIN = { perm: 'config.write' };

const allowed = (ctx, entity) => {
  const e = ENTITIES[entity];
  if (!e) throw new HttpError(404, 'No se puede eliminar este tipo de registro.');
  if (!can(ctx.user, e.perm)) throw new HttpError(403, `Tu perfil no permite eliminar ${e.name === 'inspección' ? 'inspecciones' : `${e.name}s`}. Pídeselo a un administrador.`);
  return e;
};

export default function register(router) {
  router.add('GET', '/api/trash/preview/:entity/:id', {}, (ctx) => {
    allowed(ctx, ctx.params.entity);
    return preview(ctx.db, ctx.params.entity, ctx.params.id, ctx.user.org_id);
  });
  router.add('POST', '/api/trash/:id/restore', ADMIN, (ctx) => restore(ctx.db, ctx.params.id, ctx.user.org_id));
  router.add('POST', '/api/trash/:entity/:id', {}, (ctx) => {
    allowed(ctx, ctx.params.entity);
    const reason = str(ctx.body.reason, 'El motivo', { max: 300, optional: true }) ?? null;
    return moveToTrash(ctx.db, { entity: ctx.params.entity, id: ctx.params.id, orgId: ctx.user.org_id, user: ctx.user, reason });
  });
  router.add('GET', '/api/trash', ADMIN, (ctx) => ({
    keep_days: KEEP_DAYS,
    items: ctx.db.prepare(`SELECT id, entity, label, reason, deleted_by_name, deleted_at, restored_at, purged_at FROM trash
      WHERE org_id = ? AND deleted_at >= datetime('now', '-120 day') ORDER BY deleted_at DESC LIMIT 300`).all(ctx.user.org_id)
      .map((t) => ({ ...t, name: ENTITIES[t.entity]?.name ?? t.entity, until: t.restored_at || t.purged_at ? null : new Date(Date.parse(t.deleted_at) + KEEP_DAYS * 86400000).toISOString().slice(0, 10) })),
  }));
  router.add('DELETE', '/api/trash/:id', ADMIN, (ctx) => {
    const r = purgeTrash(ctx.db, { dataDir: ctx.dataDir, trashId: ctx.params.id, orgId: ctx.user.org_id, now: ctx.now() });
    if (!r.purged) throw new HttpError(404, 'No está en la papelera.');
    return r;
  });

  // ───────── Plataforma ─────────
  const orgOf = (ctx) => {
    const o = ctx.db.prepare('SELECT * FROM organizations WHERE id = ? AND is_platform = 0').get(ctx.params.id);
    if (!o) throw new HttpError(404, 'La empresa no existe.');
    return o;
  };
  router.add('POST', '/api/platform/orgs/:id/delete', P, (ctx) => {
    const o = orgOf(ctx);
    const reason = str(ctx.body.reason, 'El motivo', { max: 300, optional: true }) ?? null;
    ctx.db.prepare('UPDATE organizations SET deleted_at = ?, deleted_reason = ?, active = 0 WHERE id = ?').run(ctx.now().toISOString(), reason, o.id);
    ctx.db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id = ?)').run(o.id);
    return { ok: true, keep_days: KEEP_DAYS };
  });
  router.add('POST', '/api/platform/orgs/:id/restore', P, (ctx) => {
    const o = orgOf(ctx);
    ctx.db.prepare('UPDATE organizations SET deleted_at = NULL, deleted_reason = NULL, active = 1 WHERE id = ?').run(o.id);
    return { ok: true };
  });
  router.add('POST', '/api/platform/orgs/:id/purge', P, (ctx) => {
    const o = orgOf(ctx);
    if (!o.deleted_at) throw new HttpError(409, 'Primero elimina la empresa (queda 30 días en la papelera).');
    if (String(ctx.body.confirm_name ?? '').trim().toLowerCase() !== o.name.trim().toLowerCase()) throw new HttpError(400, 'Escribe el nombre exacto de la empresa para confirmar.');
    if (ctx.db.prepare("SELECT 1 FROM contracts WHERE org_id = ? AND status = 'firmado'").get(o.id) && !ctx.body.include_contracts) throw new HttpError(409, 'La empresa tiene contratos firmados. Descarga una copia y confirma de nuevo marcando que también se borren.');
    return { ok: true, ...purgeOrg(ctx.db, o.id, ctx.dataDir) };
  });
  router.add('DELETE', '/api/platform/leads/:id', P, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM leads WHERE id = ?').run(ctx.params.id);
    if (!r.changes) throw new HttpError(404, 'La solicitud no existe.');
    return { ok: true };
  });
  router.add('DELETE', '/api/platform/feedback/:id', P, (ctx) => {
    const r = ctx.db.prepare('DELETE FROM feedback WHERE id = ?').run(ctx.params.id);
    if (!r.changes) throw new HttpError(404, 'La sugerencia no existe.');
    return { ok: true };
  });
  router.add('DELETE', '/api/platform/coupons/:code', P, (ctx) => {
    const c = ctx.db.prepare('SELECT * FROM coupons WHERE code = ?').get(normCode(ctx.params.code));
    if (!c) throw new HttpError(404, 'El código no existe.');
    if (c.uses > 0 || ctx.db.prepare('SELECT 1 FROM coupon_redemptions WHERE code = ?').get(c.code)) throw new HttpError(409, 'Este código ya se usó: no se puede borrar, pero puedes pausarlo.');
    ctx.db.prepare('DELETE FROM coupons WHERE code = ?').run(c.code);
    return { ok: true };
  });
}
