import crypto from 'crypto';
import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import { ALL_PERMISSIONS } from '../seedData';
import { PERMISSION_GROUPS } from '../../shared/permissions';
import { hashPassword, sanitizeUser } from '../helpers';
import { requireSuperAdmin } from '../middleware/auth';
import { mountCrud } from './crud.routes';
import { state } from '../state';
import { requireAnyPermission } from '../middleware/permissions';
import { listAuditEvents, writeAuditEvent } from '../repositories/audit.repository';
import { listProducts, listProductsForUser } from '../repositories/product.repository';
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

adminRoutes.get('/permissions', (_req, res) => {
  res.json({
    permissions: ALL_PERMISSIONS.map((code, index) => ({
      id: index + 1,
      code,
      name: code,
      module: permissionModuleByCode.get(code) || code.split('.')[0],
    })),
  });
});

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

adminRoutes.get('/me/vitrine', (req, res) => {
  const user = (req as Request & { authUser?: UserRecord }).authUser;
  const tenant =
    state.tenants.find((item) => String(item.id) === String(user?.tenant_id)) || state.tenants[0];
  res.json({ tenant, vitrine_active: true });
});

adminRoutes.get('/me/papi-settings', (_req, res) => {
  res.json({ enabled: false, mode: 'test', providers: ['mvola', 'orange_money', 'airtel_money'] });
});

adminRoutes.get('/super-admin/dashboard', requireSuperAdmin, async (_req, res) => {
  try {
    res.json({
      tenants: state.tenants.length,
      users: state.users.length,
      products: (await listProducts()).length,
      orders: await countOrders(),
      revenue: state.sales.reduce((sum, sale) => sum + Number(sale.montant_ttc || 0), 0),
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
adminRoutes.post('/desk/sync/mutations', (_req, res) => {
  res.json({ applied: true, conflicts: [] });
});
