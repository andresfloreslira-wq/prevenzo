import { HttpError } from '../lib/http.js';
import { str } from '../lib/validate.js';
import { countSubscriptions, fromB64u, pushToUser, removeSubscription, saveSubscription, vapidPublicKey } from '../lib/webpush.js';

// Cualquier servicio de push con https se acepta (FCM, Mozilla, Apple, Windows...).
function endpointOf(value) {
  const endpoint = str(value, 'La dirección de la suscripción', { max: 2048 });
  let u;
  try { u = new URL(endpoint); } catch { throw new HttpError(400, 'La dirección de la suscripción no es válida.'); }
  if (u.protocol !== 'https:') throw new HttpError(400, 'La suscripción debe usar https.');
  return u.href;
}

function keyOf(value, label, bytes) {
  const s = str(value, label, { max: 200 });
  if (!/^[A-Za-z0-9_\-+/]+=*$/.test(s)) throw new HttpError(400, `${label} no es válida.`);
  const buf = fromB64u(s);
  if (buf.length !== bytes || (bytes === 65 && buf[0] !== 4)) throw new HttpError(400, `${label} no es válida.`);
  return buf.toString('base64url');
}

export default function register(router) {
  router.add('GET', '/api/push/key', {}, (ctx) => ({ publicKey: vapidPublicKey(ctx.db), devices: countSubscriptions(ctx.db, ctx.user.id) }));

  router.add('POST', '/api/push/subscribe', {}, (ctx) => {
    const b = ctx.body ?? {};
    const endpoint = endpointOf(b.endpoint);
    const p256dh = keyOf(b.keys?.p256dh, 'La clave p256dh', 65);
    const auth = keyOf(b.keys?.auth, 'La clave auth', 16);
    const userAgent = String(ctx.req.headers['user-agent'] ?? '').slice(0, 300) || null;
    saveSubscription(ctx.db, { userId: ctx.user.id, orgId: ctx.user.org_id, endpoint, p256dh, auth, userAgent, at: ctx.now().toISOString() });
    return { ok: true, devices: countSubscriptions(ctx.db, ctx.user.id) };
  });

  router.add('POST', '/api/push/unsubscribe', {}, (ctx) => {
    const endpoint = endpointOf(ctx.body?.endpoint);
    const removed = removeSubscription(ctx.db, endpoint, ctx.user.id);
    return { ok: true, removed, devices: countSubscriptions(ctx.db, ctx.user.id) };
  });

  router.add('POST', '/api/push/test', {}, async (ctx) => {
    if (!countSubscriptions(ctx.db, ctx.user.id)) throw new HttpError(400, 'Este usuario no tiene notificaciones activadas en ningún dispositivo.');
    const r = await pushToUser(ctx.db, ctx.user.id, {
      title: 'Prevenzo · Prueba de notificación',
      body: `${ctx.user.full_name ? `Hola ${ctx.user.full_name.split(' ')[0]}: s` : 'S'}i ves este mensaje, las alertas llegarán a este dispositivo aunque esté bloqueado.`,
      url: '/#/config',
      tag: 'prevenzo-prueba',
      kind: 'prueba',
    }, { urgency: 'high', ttl: 600 });
    return { ...r, devices: countSubscriptions(ctx.db, ctx.user.id) };
  });
}
