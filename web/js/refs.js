import { cachedGet } from './api.js';
import { state } from './state.js';

// Datos de apoyo que usan casi todas las pantallas (obras, usuarios, configuración).
export async function loadRefs() {
  const [sites, users, config, areas] = await Promise.all([
    cachedGet('/api/sites'), cachedGet('/api/users'), cachedGet('/api/config'),
    state.perms.includes('findings.read') ? cachedGet('/api/areas') : { areas: [] },
  ]);
  state.sites = sites.sites;
  state.areas = areas.areas;
  state.users = users.users;
  state.config = config;
}
