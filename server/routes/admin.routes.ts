import crypto from 'crypto';
import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import { ALL_PERMISSIONS } from '../seedData';
import { PERMISSION_GROUPS } from '../../shared/permissions';
import { filterByTenant, hashPassword, sanitizeUser } from '../helpers';
import { deleteUserById, updateUserAdmin } from '../repositories/auth.repository';
import { requireSuperAdmin } from '../middleware/auth';
import { mountCrud } from './crud.routes';
import { state } from '../state';
import { requireAnyPermission } from '../middleware/permissions';
import { listAuditEvents, writeAuditEvent } from '../repositories/audit.repository';
import { listProducts, listProductsForUser } from '../repositories/product.repository';
import { listSalesForUser } from '../repositories/commerce.repository';
import { countOrders } from '../repositories/order.repository';
import { respondWithProductError } from './product-errors';
import { respondWithOrderError } from './order-errors';

// Libellé de regroupement affiché dans la matrice des rôles : on garde le nom
// de groupe du catalogue (pluriel) alors que les codes sont au singulier.
const permissionModuleByCode = new Map<string, string>(
  (Object.entries(PERMISSION_GROUPS) as Array<[string, string[]]>).flatMap(
    ([group, codes]) => codes.map((code): [string, string] => [code, group])
  )
);

export const adminRoutes = Router();

// ---------------------------------------------------------------------------
// Phase 4 — garde des endpoints de configuration des rôles.
//
// mountCrud est générique et n'applique aucune permission : sans cette
// couche, tout utilisateur authentifié pouvait lire et modifier les rôles
// (donc s'octroyer des droits). Chaque verbe exige la permission correspondante
// de shared/permissions (source unique) ; super_admin les satisfait toutes.
// Les mutations réussies sont aussi tracées dans audit_logs — uniquement
// après une réponse < 400, fire-and-forget comme user.create.
// ---------------------------------------------------------------------------
const ROLE_PERMISSION_BY_METHOD: Record<string, string> = {
  GET: 'role.view',
  POST: 'role.create',
  PUT: 'role.update',
  PATCH: 'role.update',
  DELETE: 'role.delete',
};

adminRoutes.use('/roles', (req, res, next) => {
  const required = ROLE_PERMISSION_BY_METHOD[req.method];
  if (!required) return next();
  if (req.method !== 'GET') {
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode < 400) {
        const authUser = (req as Request & { authUser?: UserRecord }).authUser;
        const record = body as { id?: number } | null | undefined;
        void writeAuditEvent({
          tenantId: authUser?.tenant_id ?? null,
          userId: authUser?.id ?? null,
          action: `role.${req.method === 'POST' ? 'create' : req.method === 'DELETE' ? 'delete' : 'update'}`,
          entityType: 'role',
          entityId: record?.id ?? null,
          ipAddress: String(req.ip || ''),
          userAgent: String(req.headers['user-agent'] || ''),
          metadata: { method: req.method, path: req.originalUrl },
        }).catch(() => undefined);
      }
      return originalJson(body);
    }) as typeof res.json;
  }
  return requireAnyPermission(required, 'super_admin.access')(req, res, next);
});

// Utilisateurs visibles par l'appelant : même sémantique que filterByTenant
// (super_admin = tout, tenant nul = global) — cast nécessaire car UserRecord
// est une interface sans index signature implicite.
function usersInScope(user?: UserRecord | null): UserRecord[] {
  return filterByTenant(
    state.users as unknown as Array<Record<string, any>>,
    user ?? undefined
  ) as unknown as UserRecord[];
}

function findScopedUser(req: Request, id: string): UserRecord | undefined {
  const authUser = (req as Request & { authUser?: UserRecord }).authUser;
  return usersInScope(authUser).find((item) => String(item.id) === id);
}

adminRoutes.get('/roles/presets', (_req, res) => {
  const permissionIds = new Map(ALL_PERMISSIONS.map((code, index) => [code, index + 1]));
  const resolveIds = (patterns: string[]) => {
    if (patterns.includes('*')) return ALL_PERMISSIONS.map((_, index) => index + 1);
    const ids = new Set<number>();
    for (const pattern of patterns) {
      if (pattern.endsWith('.*')) {
        const prefix = pattern.slice(0, -1);
        for (const [code, id] of permissionIds.entries()) {
          if (code.startsWith(prefix)) ids.add(id);
        }
      } else {
        const id = permissionIds.get(pattern);
        if (id) ids.add(id);
      }
    }
    return Array.from(ids);
  };
  res.json({
    presets: state.roles.map((role) => ({
      name: role.name,
      label: role.label || role.name,
      description: role.description || '',
      permission_ids: resolveIds(Array.isArray(role.permissions) ? role.permissions : []),
    })),
  });
});

mountCrud(adminRoutes, '/roles', 'roles', 'roles', () => ({
  permissions: [],
  tenant_id: 1,
}));

adminRoutes.put('/notifications/read-all', readAllNotifications);
adminRoutes.patch('/notifications/read-all', readAllNotifications);
adminRoutes.get('/notifications/:id/read', readNotification);
adminRoutes.put('/notifications/:id/read', readNotification);
adminRoutes.patch('/notifications/:id/read', readNotification);
mountCrud(adminRoutes, '/notifications', 'notifications', 'notifications', () => ({
  read: false,
  is_active: true,
}));

function readAllNotifications(_req: Request, res: any): void {
  for (const notification of state.notifications) {
    notification.read = true;
    notification.read_at = new Date().toISOString();
  }
  res.json({ ok: true });
}

function readNotification(req: Request, res: any): void {
  const notification = state.notifications.find(
    (item) => String(item.id) === req.params.id
  );
  if (notification) {
    notification.read = true;
    notification.read_at = new Date().toISOString();
  }
  res.json({ ok: true });
}

function deskPreferenceKey(req: Request, kind: string, module: string, extra = ''): string {
  const authUser = (req as Request & { authUser?: UserRecord }).authUser;
  const tenantId = authUser?.tenant_id ?? 'public';
  const userId = authUser?.id ?? 'anonymous';
  return `${tenantId}:${userId}:${kind}:${decodeURIComponent(module)}:${extra}`;
}

adminRoutes.get('/desk/columns/:module', (req, res) => {
  const key = deskPreferenceKey(req, 'columns', req.params.module);
  const config = state.deskColumns.get(key) || { widths: {}, hidden: [], sort: [] };
  res.json({ module: req.params.module, config });
});

adminRoutes.post('/desk/columns/:module', (req, res) => {
  const key = deskPreferenceKey(req, 'columns', req.params.module);
  const payload = {
    version: Number(req.body?.version || 1),
    updatedAt: req.body?.updatedAt || new Date().toISOString(),
    widths: req.body?.widths && typeof req.body.widths === 'object' ? req.body.widths : {},
    hidden: Array.isArray(req.body?.hidden) ? req.body.hidden : [],
    sort: Array.isArray(req.body?.sort) ? req.body.sort : [],
  };
  state.deskColumns.set(key, payload);
  res.json({ module: req.params.module, config: payload, persisted: true });
});

adminRoutes.delete('/desk/columns/:module', (req, res) => {
  const key = deskPreferenceKey(req, 'columns', req.params.module);
  state.deskColumns.delete(key);
  res.json({
    module: req.params.module,
    config: { widths: {}, hidden: [], sort: [] },
  });
});

adminRoutes.get('/desk/filters/:module', (req, res) => {
  const key = deskPreferenceKey(req, 'filters', req.params.module);
  const config = state.deskFilters.get(key);
  res.json({ module: req.params.module, presets: config?.presets || [] });
});

adminRoutes.post('/desk/filters/:module', (req, res) => {
  const key = deskPreferenceKey(req, 'filters', req.params.module);
  const preset = {
    id: String(req.body?.id || `preset-${Date.now()}`),
    name: String(req.body?.name || 'Filtre'),
    filters: req.body?.filters && typeof req.body.filters === 'object' ? req.body.filters : {},
  };
  const existing = state.deskFilters.get(key)?.presets || [];
  const index = existing.findIndex((item: Record<string, any>) => item.id === preset.id);
  if (index >= 0) existing[index] = preset;
  else existing.unshift(preset);
  state.deskFilters.set(key, { presets: existing });
  res.status(201).json({ module: req.params.module, preset });
});

adminRoutes.delete('/desk/filters/:module/:id', (req, res) => {
  const key = deskPreferenceKey(req, 'filters', req.params.module);
  const existing = state.deskFilters.get(key)?.presets || [];
  state.deskFilters.set(
    key,
    { presets: existing.filter((item: Record<string, any>) => item.id !== req.params.id) }
  );
  res.json({ deleted: true, id: req.params.id });
});

adminRoutes.get('/entrepots/stocks', async (req, res) => {
  try {
    const user = (req as Request & { authUser?: UserRecord }).authUser;
    const stocks = (await listProductsForUser(user)).map((product) => ({
      id: product.id,
      produit_id: product.id,
      produit_nom: product.nom,
      reference: product.reference,
      entrepot_id: 1,
      entrepot_nom: 'Entrepôt Central Tanjombato',
      quantite: product.quantite_stock,
      seuil_alerte: product.seuil_alerte,
      unite: product.unite,
    }));
    res.json({ stocks, items: stocks });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

adminRoutes.get('/entrepots/:id/stocks', async (req, res) => {
  try {
    const user = (req as Request & { authUser?: UserRecord }).authUser;
    const stocks = (await listProductsForUser(user)).map((product) => ({
      id: product.id,
      produit_id: product.id,
      produit_nom: product.nom,
      reference: product.reference,
      entrepot_id: Number(req.params.id),
      quantite: product.quantite_stock,
      seuil_alerte: product.seuil_alerte,
    }));
    res.json({ stocks });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

adminRoutes.get(
  '/permissions',
  requireAnyPermission('permission.view', 'super_admin.access'),
  (_req, res) => {
    res.json({
      permissions: ALL_PERMISSIONS.map((code, index) => ({
        id: index + 1,
        code,
        name: code,
        module: permissionModuleByCode.get(code) || code.split('.')[0],
      })),
    });
  }
);

adminRoutes.get('/users', requireAnyPermission('user.view', 'super_admin.access'), (_req, res) => {
  res.json({ users: state.users.map(sanitizeUser) });
});

adminRoutes.post('/users', requireAnyPermission('user.create', 'super_admin.access'), async (req, res) => {
  const body = req.body || {};
  const email = String(body.email || `user${Date.now()}@mihaja.mg`).trim().toLowerCase();
  const temporaryPassword = String(body.password || crypto.randomBytes(6).toString('hex'));
  const authUser = (req as Request & { authUser?: UserRecord }).authUser;
  const user: UserRecord = {
    id: state.users.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1,
    email,
    username: email,
    password: hashPassword(temporaryPassword),
    nom: String(body.nom || '').slice(0, 80),
    prenom: String(body.prenom || '').slice(0, 80),
    telephone: String(body.telephone || '').slice(0, 40),
    role: body.role === 'super_admin' ? 'sales' : String(body.role || 'sales'),
    tenant_id: authUser?.tenant_id ?? 1,
    permissions: Array.isArray(body.permissions) ? body.permissions : ['dashboard.view'],
    must_change_password: !body.password,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  state.users.push(user);
  await writeAuditEvent({
    tenantId: user.tenant_id,
    userId: authUser?.id ?? null,
    action: 'user.create',
    entityType: 'user',
    entityId: user.id,
    ipAddress: String(req.ip || ''),
    userAgent: String(req.headers['user-agent'] || ''),
    metadata: { email: user.email, role: user.role },
  }).catch(() => undefined);
  res.status(201).json({
    ...sanitizeUser(user),
    ...(body.password ? {} : { temporary_password: temporaryPassword }),
  });
});

// Lecture unitaire : même périmètre que la liste (user.view + tenant).
adminRoutes.get('/users/:id', requireAnyPermission('user.view', 'super_admin.access'), (req, res) => {
  const target = findScopedUser(req, String(req.params.id));
  if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });
  res.json(sanitizeUser(target));
});

// Mise à jour d'un compte. Les écritures MySQL (source d'authentification)
// sont tentées d'abord : un conflit d'email est rejeté avant toute mutation
// d'état, et une base injoignable retombe sur l'état mémoire comme ailleurs.
adminRoutes.put(
  '/users/:id',
  requireAnyPermission('user.update', 'super_admin.access'),
  async (req, res) => {
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const target = findScopedUser(req, String(req.params.id));
    if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });

    const body = req.body || {};
    const isSuperCaller = (authUser?.role || '').toLowerCase() === 'super_admin';
    const updates: {
      email?: string;
      nom?: string;
      prenom?: string;
      telephone?: string;
      role?: string;
      permissions?: string[];
      is_active?: boolean;
    } = {};
    if (body.email !== undefined) updates.email = String(body.email).trim().toLowerCase().slice(0, 190);
    if (body.nom !== undefined) updates.nom = String(body.nom).slice(0, 80);
    if (body.prenom !== undefined) updates.prenom = String(body.prenom).slice(0, 80);
    if (body.telephone !== undefined) updates.telephone = String(body.telephone).slice(0, 40);
    if (body.role !== undefined) {
      // Même règle que la création : un appelant non super_admin ne peut pas
      // s'octroyer (ni s'attribuer à d'autres) le rôle super_admin.
      updates.role = body.role === 'super_admin' && !isSuperCaller
        ? 'sales'
        : String(body.role).slice(0, 50);
    }
    if (Array.isArray(body.permissions)) {
      updates.permissions = body.permissions.map(String).slice(0, 200);
    }
    if (typeof body.is_active === 'boolean') updates.is_active = body.is_active;
    const passwordHash =
      typeof body.password === 'string' && body.password ? hashPassword(body.password) : undefined;

    try {
      await updateUserAdmin(Number(req.params.id), {
        ...updates,
        passwordHash,
        mustChangePassword: passwordHash ? false : undefined,
      });
    } catch (error) {
      const databaseError = error as { code?: string };
      if (databaseError.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
          error: 'EMAIL_ALREADY_USED',
          message: 'Un compte existe déjà avec cet email.',
        });
      }
      // MySQL indisponible : on conserve la mise à jour en mémoire, comme
      // le font les autres routes avec leurs fallback state.
    }

    Object.assign(target, updates);
    if (passwordHash) {
      target.password = passwordHash;
      target.must_change_password = false;
    }
    await writeAuditEvent({
      tenantId: target.tenant_id ?? null,
      userId: authUser?.id ?? null,
      action: 'user.update',
      entityType: 'user',
      entityId: target.id,
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || ''),
      metadata: { email: target.email, role: target.role, fields: Object.keys(updates) },
    }).catch(() => undefined);
    res.json(sanitizeUser(target));
  }
);

// Suppression d'un compte : interdite sur soi-même (on perdrait la capacité
// de corriger), périmètre tenant inclus, DB puis état, audit compris.
adminRoutes.delete(
  '/users/:id',
  requireAnyPermission('user.delete', 'super_admin.access'),
  async (req, res) => {
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const id = Number(req.params.id);
    if (authUser && Number(authUser.id) === id) {
      return res.status(400).json({
        error: 'CANNOT_DELETE_SELF',
        message: 'Impossible de supprimer votre propre compte.',
      });
    }
    const target = findScopedUser(req, String(req.params.id));
    if (!target) return res.status(404).json({ error: 'Utilisateur introuvable' });

    try {
      await deleteUserById(id);
    } catch {
      // MySQL indisponible : retrait mémoire seul (sessions exclues).
    }
    const index = state.users.findIndex((item) => String(item.id) === String(req.params.id));
    if (index >= 0) state.users.splice(index, 1);
    for (const [token, entry] of state.sessions) {
      if (entry.userId === id) state.sessions.delete(token);
    }
    await writeAuditEvent({
      tenantId: target.tenant_id ?? null,
      userId: authUser?.id ?? null,
      action: 'user.delete',
      entityType: 'user',
      entityId: id,
      ipAddress: String(req.ip || ''),
      userAgent: String(req.headers['user-agent'] || ''),
      metadata: { email: target.email, role: target.role },
    }).catch(() => undefined);
    res.json({ deleted: true, id });
  }
);

adminRoutes.get('/me/vitrine', (req, res) => {
  const user = (req as Request & { authUser?: UserRecord }).authUser;
  const tenant =
    state.tenants.find((item) => String(item.id) === String(user?.tenant_id)) || state.tenants[0];
  res.json({ tenant, vitrine_active: true });
});

adminRoutes.get('/me/papi-settings', (_req, res) => {
  res.json({ enabled: false, mode: 'test', providers: ['mvola', 'orange_money', 'airtel_money'] });
});

adminRoutes.get('/super-admin/dashboard', requireSuperAdmin, async (req, res) => {
  try {
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    res.json({
      tenants: state.tenants.length,
      users: state.users.length,
      products: (await listProducts()).length,
      orders: await countOrders(),
      // Phase 2b-3 : le chiffre d'affaires est lu sur la source persistée
      // (MySQL en production) au lieu de l'état mémoire figé sur les seeds.
      revenue: (await listSalesForUser(authUser)).reduce(
        (sum, sale) => sum + Number(sale.montant_ttc || 0),
        0
      ),
    });
  } catch (error) {
    respondWithOrderError(res, error);
  }
});

adminRoutes.get('/super-admin/tenants', requireSuperAdmin, (_req, res) => {
  res.json({ tenants: state.tenants });
});
adminRoutes.get('/super-admin/users', requireSuperAdmin, (_req, res) => {
  res.json({ users: state.users.map(sanitizeUser) });
});
adminRoutes.get('/super-admin/plans', requireSuperAdmin, (_req, res) => {
  res.json({ plans: state.plans });
});
adminRoutes.get('/super-admin/audit', requireSuperAdmin, async (req, res) => {
  const limit = Number(req.query.limit || 100);
  try {
    const logs = await listAuditEvents(limit);
    res.json({ logs });
  } catch (error) {
    res.status(503).json({
      error: 'AUDIT_UNAVAILABLE',
      message: 'Journal d’audit temporairement indisponible.',
    });
  }
});

adminRoutes.get('/desk/events', (_req, res) => res.json({ events: [] }));
adminRoutes.get('/desk/favorites', (_req, res) => res.json({ favorites: state.favorites }));
adminRoutes.get('/desk/sync/status', (_req, res) => {
  res.json({ online: true, last_synced_at: new Date().toISOString() });
});
adminRoutes.get('/desk/sync/pull', (_req, res) => {
  res.json({ changes: [], cursor: Date.now() });
});
// ---------------------------------------------------------------------------
// Phase 4 — synchronisation hors-ligne du desk.
//
// Le desktop pousse sa file d'attente (colonnes, filtres, favoris encolés
// hors-ligne par desktopApi.js) via ce point. Le handler doit réellement
// appliquer les mutations sur l'état : sans cela, la file était jetée et
// les lectures suivantes (GET /desk/...) ne reflétaient jamais les
// modifications synchronisées. Les clés suivent le même schéma
// tenant:user:kind que les routes directes.
// ---------------------------------------------------------------------------
function normalizeDeskModule(value: unknown): string {
  return String(value || 'default').trim().toLowerCase();
}

function applyDeskMutation(req: Request, mutation: unknown): boolean {
  const record = (mutation ?? {}) as { entity?: unknown; op?: unknown; payload?: unknown };
  const entity = String(record.entity || '');
  const op = String(record.op || '');
  const payload = (record.payload ?? {}) as Record<string, any>;

  if (entity === 'column') {
    const key = deskPreferenceKey(req, 'columns', normalizeDeskModule(payload.module));
    if (op === 'delete') {
      state.deskColumns.delete(key);
      return true;
    }
    if (op === 'upsert') {
      const config = payload.config ?? {};
      state.deskColumns.set(key, {
        version: Number(config.version || 1),
        updatedAt: config.updatedAt || new Date().toISOString(),
        widths: config.widths && typeof config.widths === 'object' ? config.widths : {},
        hidden: Array.isArray(config.hidden) ? config.hidden : [],
        sort: Array.isArray(config.sort) ? config.sort : [],
      });
      return true;
    }
    return false;
  }

  if (entity === 'filter') {
    const key = deskPreferenceKey(req, 'filters', normalizeDeskModule(payload.module));
    const existing = state.deskFilters.get(key)?.presets || [];
    if (op === 'delete') {
      state.deskFilters.set(key, {
        presets: existing.filter((item: Record<string, any>) => String(item.id) !== String(payload.id)),
      });
      return true;
    }
    if (op === 'upsert') {
      const source = (payload.preset ?? {}) as Record<string, any>;
      const preset = {
        id: String(source.id || `preset-${Date.now()}`),
        name: String(source.name || 'Filtre'),
        filters: source.filters && typeof source.filters === 'object' ? source.filters : {},
      };
      const index = existing.findIndex((item: Record<string, any>) => item.id === preset.id);
      if (index >= 0) existing[index] = preset;
      else existing.unshift(preset);
      state.deskFilters.set(key, { presets: existing });
      return true;
    }
    return false;
  }

  if (entity === 'favorite') {
    if (op === 'delete') {
      const key = String(payload.key ?? '');
      const index = state.favorites.findIndex(
        (item: Record<string, any>) => String(item.id) === key || String(item.path) === key
      );
      if (index >= 0) state.favorites.splice(index, 1);
      return true;
    }
    if (op === 'upsert') {
      const path = String(payload.path || '');
      if (!path) return false;
      if (!state.favorites.some((item: Record<string, any>) => String(item.path) === path)) {
        state.favorites.push({ ...payload, id: payload.id || path });
      }
      return true;
    }
    return false;
  }

  return false;
}

adminRoutes.post('/desk/sync/mutations', (req, res) => {
  const mutations = Array.isArray(req.body?.mutations) ? req.body.mutations : [];
  let applied = 0;
  const conflicts: Array<{ entity: string; reason: string }> = [];
  for (const mutation of mutations) {
    const entity = String((mutation as { entity?: unknown } | null)?.entity || 'unknown');
    if (applyDeskMutation(req, mutation)) applied += 1;
    else conflicts.push({ entity, reason: 'unsupported_entity_or_operation' });
  }
  res.json({ applied, conflicts });
});
