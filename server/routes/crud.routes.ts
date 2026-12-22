import { Router, type Request, type Response } from 'express';
import type { UserRecord } from '../seedData';
import { computeDashboardMetrics, filterByTenant, sanitizeCrudPayload } from '../helpers';
import { writeAuditEvent } from '../repositories/audit.repository';
import {
  createProduct,
  deleteProduct,
  listProductsForUser,
  updateProduct,
} from '../repositories/product.repository';
import { state } from '../state';
import { respondWithProductError } from './product-errors';

export const crudRoutes = Router();

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

function productTenantScope(user?: UserRecord): number | undefined {
  return user?.role.toLowerCase() === 'super_admin' ? undefined : user?.tenant_id ?? undefined;
}

// Phase 4 — trace d'audit des mutations produit (fire-and-forget : une
// indisponibilité d'audit_logs ne doit jamais faire échouer la mutation).
function auditProduct(
  req: Request,
  action: 'product.create' | 'product.update' | 'product.delete',
  product: { id?: number; tenant_id?: number | null; reference?: string; nom?: string }
): Promise<void> {
  const user = getAuthUser(req);
  return writeAuditEvent({
    tenantId: product.tenant_id ?? user?.tenant_id ?? null,
    userId: user?.id ?? null,
    action,
    entityType: 'product',
    entityId: product.id ?? null,
    ipAddress: String(req.ip || ''),
    userAgent: String(req.headers['user-agent'] || ''),
    metadata: { reference: product.reference ?? '', nom: product.nom ?? '' },
  }).catch(() => undefined);
}

function mountProductCrud(
  router: Router,
  basePath: string,
  responseKey: string,
  defaults: () => Record<string, any>
): void {
  router.get(basePath, async (req, res) => {
    try {
      const products = await listProductsForUser(getAuthUser(req));
      res.json({ [responseKey]: products, items: products, total: products.length });
    } catch (error) {
      respondWithProductError(res, error);
    }
  });

  router.get(`${basePath}/:id`, async (req, res) => {
    try {
      const products = await listProductsForUser(getAuthUser(req));
      const product = products.find((item) => String(item.id) === req.params.id);
      if (!product) return res.status(404).json({ error: 'Élément introuvable' });
      res.json(product);
    } catch (error) {
      respondWithProductError(res, error);
    }
  });

  router.post(basePath, async (req, res) => {
    try {
      const user = getAuthUser(req);
      const created = await createProduct({
        ...defaults(),
        ...sanitizeCrudPayload(req.body),
        tenant_id: user?.tenant_id ?? 1,
        created_at: new Date().toISOString(),
      });
      await auditProduct(req, 'product.create', created);
      res.status(201).json(created);
    } catch (error) {
      respondWithProductError(res, error);
    }
  });

  const update = async (req: Request, res: Response) => {
    try {
      const product = await updateProduct(
        req.params.id,
        productTenantScope(getAuthUser(req)),
        sanitizeCrudPayload(req.body)
      );
      if (!product) return res.status(404).json({ error: 'Élément introuvable' });
      await auditProduct(req, 'product.update', product);
      res.json(product);
    } catch (error) {
      respondWithProductError(res, error);
    }
  };
  router.put(`${basePath}/:id`, update);
  router.patch(`${basePath}/:id`, update);

  router.delete(`${basePath}/:id`, async (req, res) => {
    try {
      const product = await deleteProduct(
        req.params.id,
        productTenantScope(getAuthUser(req))
      );
      if (!product) return res.status(404).json({ error: 'Élément introuvable' });
      await auditProduct(req, 'product.delete', product);
      res.json({ deleted: true, item: product });
    } catch (error) {
      respondWithProductError(res, error);
    }
  });
}

export function mountCrud(
  router: Router,
  basePath: string,
  collectionKey: keyof typeof state,
  responseKey: string,
  defaults?: () => Record<string, any>
): void {
  router.get(basePath, (req, res) => {
    const fullList = state[collectionKey] as Array<Record<string, any>>;
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const list = filterByTenant(fullList, authUser);
    res.json({ [responseKey]: list, items: list, total: list.length });
  });

  router.get(`${basePath}/:id`, (req, res) => {
    const fullList = state[collectionKey] as Array<Record<string, any>>;
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const list = filterByTenant(fullList, authUser);
    const item = list.find((row) => String(row.id) === req.params.id);
    if (!item) return res.status(404).json({ error: 'Élément introuvable' });
    res.json(item);
  });

  router.post(basePath, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const created = {
      ...(defaults ? defaults() : {}),
      ...sanitizeCrudPayload(req.body),
      id: nextId(list),
      ...(authUser?.tenant_id ? { tenant_id: authUser.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    list.unshift(created);
    res.status(201).json(created);
  });

  router.put(`${basePath}/:id`, (req, res) => {
    updateCrudItem(router, req, res, basePath, collectionKey);
  });

  router.patch(`${basePath}/:id`, (req, res) => {
    updateCrudItem(router, req, res, basePath, collectionKey);
  });

  router.delete(`${basePath}/:id`, (req, res) => {
    const fullList = state[collectionKey] as Array<Record<string, any>>;
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const scoped = filterByTenant(fullList, authUser);
    const item = scoped.find((row) => String(row.id) === req.params.id);
    if (!item) return res.status(404).json({ error: 'Élément introuvable' });
    const index = fullList.findIndex((row) => row === item);
    if (index === -1) return res.status(404).json({ error: 'Élément introuvable' });
    const [removed] = fullList.splice(index, 1);
    res.json({ deleted: true, item: removed });
  });
}

function updateCrudItem(
  _router: Router,
  req: Request,
  res: Response,
  basePath: string,
  collectionKey: keyof typeof state
): void | Response {
  const fullList = state[collectionKey] as Array<Record<string, any>>;
  const authUser = (req as Request & { authUser?: UserRecord }).authUser;
  const scoped = filterByTenant(fullList, authUser);
  const item = scoped.find((row) => String(row.id) === req.params.id);
  if (!item) return res.status(404).json({ error: 'Élément introuvable' });
  const index = fullList.findIndex((row) => row === item);
  if (index === -1) return res.status(404).json({ error: 'Élément introuvable' });
  fullList[index] = {
    ...fullList[index],
    ...sanitizeCrudPayload(req.body),
    updated_at: new Date().toISOString(),
  };
  res.json(fullList[index]);
}

crudRoutes.get('/ventes/summary', async (req, res) => {
  try {
    const user = getAuthUser(req);
    const sales = filterByTenant(
      state.sales as Array<{
        id: number;
        date?: string;
        created_at?: string;
        montant_ttc?: number;
        total?: number;
        statut?: string;
      }>,
      user
    );
    const metrics = computeDashboardMetrics({
      products: await listProductsForUser(user),
      clients: filterByTenant(state.clients as Array<{ id: number; nom: string; total_achats?: number }>, user),
      sales,
      invoices: filterByTenant(state.invoices as Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>, user),
    });
    res.json({
      total_ventes: sales.length,
      chiffre_affaires: metrics.revenue,
      ventes_jour: metrics.salesToday,
      ca_jour: metrics.todayRevenue,
      count: sales.length,
      total_ttc: metrics.revenue,
    });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

crudRoutes.get('/factures/summary', (req, res) => {
  const invoices = filterByTenant(state.invoices, getAuthUser(req));
  const unpaid = invoices.filter((invoice) => invoice.statut !== 'payee');
  res.json({
    total: invoices.length,
    impayees: unpaid.length,
    montant_impaye: unpaid.reduce(
      (sum, invoice) =>
        sum + Math.max(0, Number(invoice.montant_ttc || 0) - Number(invoice.montant_paye || 0)),
      0
    ),
  });
});

mountProductCrud(crudRoutes, '/produits', 'produits', () => ({
  reference: `PRD-${Date.now().toString().slice(-4)}`,
  categorie: 'electronique',
  categorie_nom: 'Électronique & Télécom',
  prix_vente_ht: 0,
  quantite_stock: 0,
  seuil_alerte: 10,
  moq: 1,
  unite: 'unités',
  image_url: '/marketplace/ordinateur-portable.jpg',
  badge: 'ready',
  tenant_id: 1,
  tenant_nom: 'MIHAJA Distribution SARL',
  fournisseur: { nom: 'MIHAJA Distribution SARL', verified: true, ville: 'Antananarivo' },
  paliers: [{ min: 1, max: null, prix: 0 }],
  visible_catalogue: true,
  is_active: true,
}));
mountCrud(crudRoutes, '/clients', 'clients', 'clients', () => ({
  type: 'entreprise',
  tenant_id: 1,
  total_achats: 0,
}));
mountCrud(crudRoutes, '/fournisseurs', 'fournisseurs', 'fournisseurs', () => ({ tenant_id: 1 }));
mountCrud(crudRoutes, '/ventes', 'sales', 'ventes', () => ({
  numero: `VTE-2026-${String(state.sales.length + 1).padStart(3, '0')}`,
  date: new Date().toISOString(),
  statut: 'payee',
  tenant_id: 1,
}));
mountCrud(crudRoutes, '/factures', 'invoices', 'factures', () => ({
  numero: `FAC-2026-${String(state.invoices.length + 1).padStart(3, '0')}`,
  date_emission: new Date().toISOString(),
  statut: 'en_attente',
  montant_paye: 0,
  tenant_id: 1,
}));
mountCrud(crudRoutes, '/paiements', 'payments', 'paiements', () => ({
  reference: `PAY-2026-${String(state.payments.length + 1).padStart(3, '0')}`,
  date: new Date().toISOString(),
  statut: 'confirme',
  tenant_id: 1,
}));
mountCrud(crudRoutes, '/entrepots', 'entrepots', 'entrepots', () => ({ tenant_id: 1 }));
