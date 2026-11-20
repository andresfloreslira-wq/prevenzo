// Banners de la pantalla de ingreso: lectura pública (sin sesión) y edición solo para la plataforma.
import { randomUUID } from 'node:crypto';
import { HttpError, Reply } from '../lib/http.js';
import { bannerOut, bannerState, cleanBanner, getBanner, listBanners, publicBanners, STYLES } from '../lib/login-banners.js';

const P = { platform: true };
const PUB = { auth: false };

export default function register(router) {
  // ───────── Público ─────────
  router.add('GET', '/api/public/login-banners', PUB, (ctx) => ({ banners: publicBanners(ctx.db, ctx.today) }));
  router.add('GET', '/api/public/login-banners/:id/image', PUB, (ctx) => {
    const row = getBanner(ctx.db, ctx.params.id);
    const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(row?.image ?? '');
    if (!m) throw new HttpError(404, 'Sin imagen.');
    return new Reply(200, Buffer.from(m[2], 'base64'), { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=86400' });
  });

  // ───────── Plataforma ─────────
  router.add('GET', '/api/platform/login-banners', P, (ctx) => ({
    banners: listBanners(ctx.db).map((r) => ({ ...bannerOut(r), state: bannerState(r, ctx.today) })),
    styles: STYLES,
  }));
  router.add('POST', '/api/platform/login-banners', P, (ctx) => {
    listBanners(ctx.db);
    const { out, image } = cleanBanner(ctx.body);
    const id = randomUUID();
    const sort = out.sort ?? (ctx.db.prepare('SELECT MAX(sort) AS m FROM login_banners').get().m ?? 0) + 1;
    const now = ctx.now().toISOString();
    ctx.db.prepare('INSERT INTO login_banners (id, title, text, cta_label, cta_url, image, style, active, starts_on, ends_on, sort, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, out.title, out.text, out.cta_label, out.cta_url, image ?? null, out.style, out.active, out.starts_on, out.ends_on, sort, now, now);
    return new Reply(201, bannerOut(getBanner(ctx.db, id)));
  });
  router.add('PUT', '/api/platform/login-banners/:id', P, (ctx) => {
    const cur = getBanner(ctx.db, ctx.params.id);
    if (!cur) throw new HttpError(404, 'El banner no existe.');
    const { out, image } = cleanBanner(ctx.body, cur);
    ctx.db.prepare('UPDATE login_banners SET title = ?, text = ?, cta_label = ?, cta_url = ?, style = ?, active = ?, starts_on = ?, ends_on = ?, sort = ?, updated_at = ? WHERE id = ?')
      .run(out.title, out.text, out.cta_label, out.cta_url, out.style, out.active, out.starts_on, out.ends_on, out.sort ?? cur.sort, ctx.now().toISOString(), cur.id);
    if (image !== undefined) ctx.db.prepare('UPDATE login_banners SET image = ? WHERE id = ?').run(image, cur.id);
    return bannerOut(getBanner(ctx.db, cur.id));
  });
  router.add('DELETE', '/api/platform/login-banners/:id', P, (ctx) => {
    const cur = getBanner(ctx.db, ctx.params.id);
    if (!cur) throw new HttpError(404, 'El banner no existe.');
    ctx.db.prepare('DELETE FROM login_banners WHERE id = ?').run(cur.id);
    return { ok: true };
  });
}
