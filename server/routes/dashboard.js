import { computeKpis } from '../lib/kpis.js';
import { requireSite } from '../lib/queries.js';

export default function register(router) {
  // Para monitoreo y para que una tarea programada (cron) mantenga despierto el servidor.
  router.add('GET', '/api/health', { auth: false }, () => ({ ok: true, at: new Date().toISOString() }));

  router.add('GET', '/api/dashboard', { perm: 'dashboard.read' }, (ctx) => {
    const siteId = ctx.query.site ? requireSite(ctx, ctx.query.site).id : null;
    return computeKpis(ctx, siteId);
  });
}
