// Estado compartido de la sesión actual.
export const state = {
  me: null,
  org: null,
  perms: [],
  modules: [],
  platform: false,
  viewAs: null,
  canViewAs: false,
  sites: [],
  users: [],
  areas: [],
  config: { policies: {}, settings: {}, doc_types: [], epp_items: [] },
  siteFilter: '',
};

export const can = (permission) => state.perms.includes(permission);
export const canAny = (list) => list.some(can);
export const hasModule = (m) => state.modules.includes(m);

export function resetState() {
  state.me = null;
  state.org = null;
  state.perms = [];
  state.modules = [];
  state.platform = false;
  state.viewAs = null;
  state.canViewAs = false;
  state.sites = [];
  state.users = [];
  state.areas = [];
  state.config = { policies: {}, settings: {}, doc_types: [], epp_items: [] };
  state.siteFilter = '';
}
