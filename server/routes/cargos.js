// Cargos y permisos: el administrador de la empresa define perfiles de acceso y los asigna a usuarios.
import { Reply } from '../lib/http.js';
import { CARGO_TEMPLATES, PERMISSIONS, permissionList } from '../lib/rules.js';
import { BASE_ROLES, assignCargo, createCargo, deleteCargo, listCargos, setAccess, updateCargo } from '../lib/cargos.js';

const A = { perm: 'users.admin' };

export default function register(router) {
  router.add('GET', '/api/cargos', A, (ctx) => ({
    cargos: listCargos(ctx.db, ctx.user.org_id),
    permissions: permissionList(),
    templates: CARGO_TEMPLATES,
    base_roles: BASE_ROLES,
    mandante_perms: PERMISSIONS.mandante,
  }));
  router.add('POST', '/api/cargos', A, (ctx) => new Reply(201, createCargo(ctx.db, ctx.user.org_id, ctx.body)));
  router.add('PUT', '/api/cargos/:id', A, (ctx) => updateCargo(ctx.db, ctx.user.org_id, ctx.params.id, ctx.body, ctx.user));
  router.add('DELETE', '/api/cargos/:id', A, (ctx) => deleteCargo(ctx.db, ctx.user.org_id, ctx.params.id, { force: ctx.query.force === '1', moveTo: ctx.query.move_to || null, actor: ctx.user }));
  router.add('PUT', '/api/users/:id/access', A, (ctx) => setAccess(ctx.db, ctx.user.org_id, ctx.params.id, ctx.body?.access, ctx.user));
  router.add('PUT', '/api/users/:id/cargo', A, (ctx) => assignCargo(ctx.db, ctx.user.org_id, ctx.params.id, ctx.body?.cargo_id ?? null, ctx.user));
}
