// Guarda la aplicación para abrirla sin señal. Los datos (/api) nunca se guardan aquí.
const CACHE = 'prevenzo-shell-v72';
const CORE = [
  '/', '/styles.css', '/fonts/inter.woff2', '/fonts/jakarta.woff2', '/icon.svg', '/logo.svg', '/logo-horizontal.svg', '/manifest.webmanifest', '/report.js',
  '/js/app.js', '/js/api.js', '/js/forms-editor.js', '/js/img.js', '/js/map.js', '/js/offline.js', '/js/refs.js', '/js/sigpad.js', '/js/state.js', '/js/ui.js', '/js/util.js',
  '/js/views/charlas.js', '/js/views/field-ui.js', '/js/views/config.js', '/js/views/hallazgos.js', '/js/views/informes.js', '/js/views/inicio.js',
  '/js/views/inspecciones.js', '/js/views/login.js', '/js/views/mapa.js', '/js/views/personas.js', '/js/doc-ui.js', '/js/form-fx.js', '/js/approvals.js', '/js/views/shared.js', '/js/views/turnos.js',
  '/js/views/accidentes.js', '/js/views/plataforma.js', '/js/views/iper.js', '/js/views/permisos.js', '/js/views/sgi.js', '/js/qr.js', '/js/restablecer.js', '/restablecer.html',
  '/js/views/programas.js', '/js/views/ds44.js', '/js/views/indicadores.js', '/js/ballot.js', '/js/views/form-builder.js', '/js/users-import.js', '/js/ast-guide.js', '/js/dictation.js', '/js/views/capacidad.js', '/js/views/contratos.js', '/js/views/cobros.js', '/js/views/pagos.js', '/js/views/asesor.js', '/js/views/cumplimiento.js', '/js/views/cupones.js', '/js/delete.js', '/js/onboarding.js', '/js/launcher.js', '/js/push.js', '/js/panic.js', '/js/alert-guide.js', '/js/alert-ui.js', '/js/views/alertas.js', '/alerta.html', '/js/alerta.js', '/icon-192.png', '/badge-72.png', '/js/views/emergencia.js', '/js/views/plano.js', '/js/plano-editor.js', '/js/plano-signs.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/'))),
  );
});

// ---------- Notificaciones push (llegan con el celular bloqueado y la app cerrada) ----------
const PUSH_ICON = '/icon-192.png';
const PUSH_BADGE = '/badge-72.png';
const VIBRATE_DEFAULT = [200, 100, 200];
const VIBRATE_EMERGENCY = [500, 200, 500, 200, 500, 200, 800];

self.addEventListener('push', (event) => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = { body: event.data ? event.data.text() : '' }; }
  const title = p.title || 'Prevenzo';
  const emergency = p.kind === 'emergencia';
  const options = {
    body: p.body || '',
    tag: p.tag || undefined,
    renotify: Boolean(p.tag),
    requireInteraction: Boolean(p.requireInteraction || emergency),
    vibrate: Array.isArray(p.vibrate) ? p.vibrate : emergency ? VIBRATE_EMERGENCY : VIBRATE_DEFAULT,
    icon: PUSH_ICON,
    badge: PUSH_BADGE,
    timestamp: p.ts || Date.now(),
    data: { url: p.url || '/', kind: p.kind || 'aviso' },
    actions: Array.isArray(p.actions) ? p.actions.slice(0, 2) : [],
  };
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, options),
    // Si la app está abierta, se le avisa para que pueda sonar una sirena dentro de ella.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => list.forEach((c) => c.postMessage({ type: 'push', payload: p }))),
  ]));
});

function withAction(url, action) {
  if (!action) return url;
  const add = (s) => `${s}${s.includes('?') ? '&' : '?'}accion=${encodeURIComponent(action)}`;
  const i = url.indexOf('#');
  return i >= 0 ? url.slice(0, i) + '#' + add(url.slice(i + 1)) : add(url);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(withAction(data.url || '/', event.action), self.location.origin).href;
  event.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (client) {
      await client.focus().catch(() => {});
      client.postMessage({ type: 'push-click', url: target, action: event.action || null, kind: data.kind || null });
      if ('navigate' in client) { try { await client.navigate(target); return; } catch { /* sin control del SW: se avisó por mensaje */ } }
      return;
    }
    await self.clients.openWindow(target);
  })());
});
