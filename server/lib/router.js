// Enrutador mínimo: '/api/findings/:id/transition' → parámetros por nombre.

export function createRouter() {
  const routes = [];
  return {
    add(method, pattern, opts, handler) {
      const keys = [];
      const source = pattern.replace(/:([a-zA-Z]+)/g, (_, key) => {
        keys.push(key);
        return '([^/]+)';
      });
      routes.push({ method, re: new RegExp(`^${source}$`), keys, auth: opts.auth !== false, perm: opts.perm ?? null, module: opts.module ?? null, platform: opts.platform === true, raw: opts.raw === true, ext: opts.ext === true, handler });
    },
    match(method, pathname) {
      for (const route of routes) {
        if (route.method !== method) continue;
        const m = route.re.exec(pathname);
        if (!m) continue;
        const params = {};
        route.keys.forEach((key, i) => { params[key] = decodeURIComponent(m[i + 1]); });
        return { route, params };
      }
      return null;
    },
  };
}
