import { initAi } from './lib/ai-config.js';
import { assembleChunks } from './lib/chunked.js';
import { emergencyOpen } from './lib/emergency-policy.js';
import http from 'node:http';
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { HttpError, MAX_ANON_JSON_BYTES, MAX_JSON_BYTES, Reply, parseCookies, readJson, readRaw, send } from './lib/http.js';
import { createRouter } from './lib/router.js';
import { can, todayISO } from './lib/rules.js';
import { BASE_ROLES, cargoPermsOf } from './lib/cargos.js';
import { sha256 } from './lib/security.js';
import { MODULES, hasModule } from './lib/modules.js';
import registerAuth from './routes/auth.js';
import registerDashboard from './routes/dashboard.js';
import registerFindings from './routes/findings.js';
import registerPeople from './routes/people.js';
import registerCharlas from './routes/charlas.js';
import registerInspections from './routes/inspections.js';
import registerReports from './routes/reports.js';
import registerAdmin from './routes/admin.js';
import registerFiles from './routes/files.js';
import registerRiskmap from './routes/riskmap.js';
import registerAccidents from './routes/accidents.js';
import registerNotifications from './routes/notifications.js';
import registerPlatform from './routes/platform.js';
import registerIper from './routes/iper.js';
import registerPermits from './routes/permits.js';
import registerForms from './routes/forms.js';
import registerSgi from './routes/sgi.js';
import registerPrograms from './routes/programs.js';
import registerCommittee from './routes/committee.js';
import registerKpi from './routes/kpi.js';
import registerFormCustom from './routes/form-custom.js';
import registerTiles from './routes/tiles.js';
import registerSite from './routes/site.js';
import registerCapacity from './routes/capacity.js';
import registerContracts from './routes/contracts.js';
import registerBilling from './routes/billing.js';
import registerAdvisor from './routes/advisor.js';
import registerSignup from './routes/signup.js';
import registerCompliance from './routes/compliance.js';
import registerCoupons from './routes/coupons.js';
import registerTrash from './routes/trash.js';
import registerTrial from './routes/trial.js';
import registerEmergency from './routes/emergency.js';
import registerRiskplan from './routes/riskplan.js';
import registerPush from './routes/push.js';
import registerAlerts from './routes/alerts.js';
import registerBodega from './routes/bodega.js';
import registerLoginBanners from './routes/login-banners.js';
import registerCargos from './routes/cargos.js';
import registerIntegrations from './routes/integrations.js';
import registerTurnos from './routes/turnos.js';
import { requestEnded, requestStarted } from './lib/capacity.js';

const SITE_ORIGINS = (process.env.HSEQ_SITE_ORIGINS ?? 'https://prevenzo.cl,https://www.prevenzo.cl').split(',').map((o) => o.trim()).filter(Boolean);
const SECURITY_HEADERS = {
  // Teselas del mapa de riesgo y búsqueda de direcciones: OpenStreetMap (únicos orígenes externos).
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' https://nominatim.openstreetmap.org; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
// Página de prueba gratis: además permite el píxel de Meta (medir qué anuncios traen inscripciones).
const SIGNUP_CSP = "default-src 'self'; img-src 'self' data: https://www.facebook.com; style-src 'self' 'unsafe-inline'; script-src 'self' https://connect.facebook.net; connect-src 'self' https://www.facebook.com https://connect.facebook.net; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApp({ db, dataDir, webDir, now = () => new Date() }) {
  initAi({ db, dataDir });   // clave y modelo de IA guardados desde Plataforma
  const router = createRouter();
  for (const register of [registerAuth, registerDashboard, registerFindings, registerPeople, registerCharlas, registerInspections, registerReports, registerAdmin, registerFiles, registerRiskmap, registerAccidents, registerNotifications, registerPlatform, registerIper, registerPermits, registerForms, registerSgi, registerPrograms, registerCommittee, registerKpi, registerFormCustom, registerTiles, registerSite, registerCapacity, registerContracts, registerBilling, registerAdvisor, registerSignup, registerCompliance, registerCoupons, registerTrash, registerTrial, registerEmergency, registerRiskplan, registerPush, registerAlerts, registerLoginBanners, registerCargos, registerBodega, registerIntegrations, registerTurnos]) {
    register(router);
  }
  const webRoot = path.resolve(webDir);

  function authenticate(req) {
    const sid = parseCookies(req.headers.cookie).sid;
    if (!sid) return null;
    const tokenHash = sha256(sid);
    const user = db
      .prepare(`SELECT u.id, u.org_id, u.email, u.full_name, u.role, u.must_change_password, o.modules AS org_modules, o.billing_status, o.trial_status,
                       u.cargo_id, jp.name AS cargo_name, CASE WHEN jp.std_perms = 1 THEN NULL ELSE jp.perms_json END AS cargo_perms,
                       EXISTS (SELECT 1 FROM platform_admins p WHERE p.user_id = u.id) AS platform,
                       va.id AS va_id, va.name AS va_name, va.base_role AS va_role, CASE WHEN va.std_perms = 1 THEN NULL ELSE va.perms_json END AS va_perms
                FROM sessions s JOIN users u ON u.id = s.user_id JOIN organizations o ON o.id = u.org_id
                LEFT JOIN job_profiles jp ON jp.id = u.cargo_id AND jp.org_id = u.org_id
                LEFT JOIN job_profiles va ON va.id = s.view_as_cargo_id AND va.org_id = u.org_id
                WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1 AND o.active = 1`)
      .get(tokenHash, now().toISOString());
    if (!user) return null;
    // Permisos efectivos: los del cargo asignado (perfil de acceso de la empresa) o los del rol base.
    const { cargo_perms: cargoPerms, va_id: vaId, va_name: vaName, va_role: vaRole, va_perms: vaPerms, ...rest } = user;
    const perms = cargoPermsOf(cargoPerms, user.role);
    const out = { ...rest, platform: Boolean(user.platform), tokenHash, perms };
    // «Ver perfil como»: el administrador navega con los permisos y el tipo de cuenta de otro cargo.
    // Sigue siendo él mismo (sus datos, su firma) y la sesión queda en solo consulta (ver handleApi).
    if (vaId && perms.includes('users.admin')) {
      const role = BASE_ROLES[vaRole] ? vaRole : 'supervisor';
      out.viewAs = { cargo_id: vaId, name: vaName, base_role: role };
      out.real = { role: user.role, perms };
      out.role = role;
      out.perms = cargoPermsOf(vaPerms, role);
    }
    return out;
  }

  async function handleApi(req, res, url) {
    const match = router.match(req.method, url.pathname);
    if (!match) throw new HttpError(404, 'No encontrado.');
    const { route, params } = match;

    const ctx = {
      req, res, db, dataDir, now, params, user: null, body: {},
      query: Object.fromEntries(url.searchParams),
      today: todayISO(now()),
      ip: req.socket.remoteAddress ?? 'desconocida',
    };
    if (route.auth) {
      ctx.user = authenticate(req);
      if (!ctx.user) throw new HttpError(401, 'Inicia sesión para continuar.');
      req.uid = ctx.user.id;
    }
    if (route.raw) {
      // Llamadas de Flow (formulario con un token, sin sesión): se valida consultando a Flow, no por cabecera.
      if (WRITE_METHODS.has(req.method)) ctx.body = Object.fromEntries(new URLSearchParams((await readRaw(req, 8192)).toString('utf8')));
      const result = await route.handler(ctx);
      if (result instanceof Reply) return send(res, result.status, result.body, result.headers);
      return send(res, 200, result ?? { ok: true });
    }
    if (WRITE_METHODS.has(req.method)) {
      // Defensa CSRF adicional a SameSite: un formulario de otro sitio no puede añadir esta cabecera.
      if (req.headers['x-requested-with'] !== 'hseq') throw new HttpError(403, 'Solicitud no permitida.');
    }
    // «Ver perfil como»: solo consulta. Se puede volver al perfil propio, cerrar sesión y usar el botón de emergencia.
    if (ctx.user?.viewAs && WRITE_METHODS.has(req.method)) {
      const p = url.pathname;
      const free = p === '/api/me/view-as' || p === '/api/auth/logout' || /^\/api\/(alerts|push)(\/|$)/.test(p);
      if (!free) throw new HttpError(403, `Estás viendo Prevenzo como «${ctx.user.viewAs.name}»: es solo de consulta. Vuelve a tu perfil para registrar o modificar.`);
    }
    // Emergencias: el botón de pánico y su seguimiento funcionan siempre, aunque la cuenta esté en solo lectura o suspendida.
    const emergencyPath = /^\/api\/(alerts|push)(\/|$)/.test(url.pathname) && ctx.user?.org_id && emergencyOpen(ctx.db, ctx.user.org_id);
    // Cobro: con pagos atrasados la empresa queda en solo lectura y luego suspendida (se puede pagar igual).
    const ts = ctx.user && !ctx.user.platform ? ctx.user.trial_status : null;
    // Prueba gratis terminada: solo lectura y luego suspendida, hasta contratar.
    if (ts === 'vencida' || ts === 'suspendida') {
      const p = url.pathname;
      const free = emergencyPath || p.startsWith('/api/auth/') || p === '/api/me' || p.startsWith('/api/billing') || (ts === 'vencida' && (req.method === 'GET' || req.method === 'HEAD'));
      if (!free) throw new HttpError(402, ts === 'suspendida' ? 'Tu prueba gratis terminó y la cuenta quedó suspendida. El administrador puede contratar en Configuración → Plan y pagos y todo vuelve tal como estaba.' : 'Tu prueba gratis terminó: puedes ver y descargar todo, pero no registrar. El administrador puede contratar en Configuración → Plan y pagos.');
    }
    const bs = ctx.user && !ctx.user.platform ? ctx.user.billing_status : null;
    if (bs === 'solo_lectura' || bs === 'suspendido') {
      const p = url.pathname;
      const free = emergencyPath || p.startsWith('/api/auth/') || p === '/api/me' || p.startsWith('/api/billing') || (bs === 'solo_lectura' && (req.method === 'GET' || req.method === 'HEAD'));
      if (!free) throw new HttpError(402, bs === 'suspendido' ? 'La cuenta de tu empresa está suspendida por pagos pendientes. El administrador puede pagar en Configuración → Plan y pagos y el acceso vuelve de inmediato.' : 'Tu empresa tiene pagos pendientes: puedes ver y descargar todo, pero no registrar. El administrador puede pagar en Configuración → Plan y pagos.');
    }
    if (route.platform && !ctx.user?.platform) throw new HttpError(403, 'Solo la administración de la plataforma puede hacer esto.');
    if (route.perm && !can(ctx.user, route.perm)) throw new HttpError(403, 'No tienes permiso para esto.');
    if (route.module && ![].concat(route.module).some((m) => hasModule({ modules: ctx.user.org_modules }, m))) {
      throw new HttpError(403, `Tu empresa no tiene habilitado el módulo "${MODULES[[].concat(route.module)[0]]}".`);
    }
    if (WRITE_METHODS.has(req.method)) ctx.body = await readJson(req, route.auth || route.ext ? MAX_JSON_BYTES : MAX_ANON_JSON_BYTES);
    // Cuerpo enviado en partes (hostings con límite de ~1 MB por envío): se arma aquí.
    if (ctx.user && ctx.body && typeof ctx.body.__chunked === 'string') ctx.body = assembleChunks(dataDir, ctx.user.id, ctx.body.__chunked);

    const result = await route.handler(ctx);
    if (result instanceof Reply) send(res, result.status, result.body, result.headers);
    else send(res, 200, result ?? { ok: true });
  }

  const gzCache = new Map();
  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const full = path.resolve(webRoot, `.${rel}`);
    if (!full.startsWith(webRoot + path.sep)) throw new HttpError(404, 'No encontrado.');
    let body; let stat;
    try {
      stat = fs.statSync(full);
      if (!stat.isFile()) throw new Error('no es archivo');
    } catch {
      throw new HttpError(404, 'No encontrado.');
    }
    // Validación por ETag (el navegador reutiliza su copia si no cambió) y compresión gzip de textos.
    const etag = `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
    const type = MIME[path.extname(full).toLowerCase()] ?? 'application/octet-stream';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-cache' }); res.end(); return; }
    const gz = /gzip/.test(req.headers['accept-encoding'] ?? '') && /^(text\/|application\/(javascript|json|manifest\+json)|image\/svg)/.test(type) && stat.size > 1024;
    const cached = gzCache.get(full);
    if (gz && cached && cached.etag === etag) body = cached.body;
    else {
      try { body = fs.readFileSync(full); } catch { throw new HttpError(404, 'No encontrado.'); }
      if (gz) { body = zlib.gzipSync(body, { level: 9 }); gzCache.set(full, { etag, body }); }
    }
    res.writeHead(200, {
      'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding',
      ...(gz ? { 'Content-Encoding': 'gzip' } : {}),
      ...(rel === '/suscribir.html' ? { 'Content-Security-Policy': SIGNUP_CSP } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async function dispatch(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      // La página prevenzo.cl lee los planes y envía solicitudes de demo desde otro dominio.
      if (url.pathname.startsWith('/api/public/site/')) {
        const origin = req.headers.origin ?? '';
        res.setHeader('Vary', 'Origin'); // la respuesta cambia según el sitio que la pide (evita reusar una copia sin CORS)
        if (SITE_ORIGINS.includes(origin)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        }
        if (req.method === 'OPTIONS') {
          return send(res, 204, null, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With', 'Access-Control-Max-Age': '86400' });
        }
      }
      if (url.pathname.startsWith('/api/')) {
        // Relojes de velocidad: se mide cada petición a la API (menos los propios relojes).
        if (url.pathname !== '/api/platform/capacity/live') {
          const start = requestStarted();
          res.once('close', () => requestEnded(start, { status: res.statusCode, user: req.uid ?? null }));
        }
        await handleApi(req, res, url);
      }
      else serveStatic(req, res, url);
    } catch (err) {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) return send(res, err.status, { error: err.message }, err.status === 413 ? { Connection: 'close' } : {});
      if (err instanceof URIError || err instanceof TypeError) {
        // Un TypeError dentro de una ruta suele ser un error de programación: se registra para no ocultarlo.
        if (err instanceof TypeError) console.error('Error de datos en', req.method, String(req.url ?? '').split('?')[0], '-', err.message);
        return send(res, 400, { error: 'La dirección no es válida.' });
      }
      console.error('Error interno:', err);
      return send(res, 500, { error: 'Ocurrió un error interno. Inténtalo de nuevo.' });
    }
    return undefined;
  }

  return http.createServer((req, res) => { dispatch(req, res); });
}
