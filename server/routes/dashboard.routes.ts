import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import { computeDashboardMetrics, filterByTenant } from '../helpers';
import { listProductsForUser } from '../repositories/product.repository';
import { state } from '../state';
import { respondWithProductError } from './product-errors';

export const dashboardRoutes = Router();

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

// Toutes les vues du tableau de bord sont scopées au tenant appelant
// (filterByTenant, comme côté livraisons/crud) : sans cela un admin de
// tenant voyait produits, clients, ventes et factures des autres tenants.
dashboardRoutes.get('/', async (req, res) => {
  const user = getAuthUser(req);
  try {
    const metrics = computeDashboardMetrics({
      products: await listProductsForUser(user),
      clients: filterByTenant(
        state.clients as Array<{ id: number; nom: string; total_achats?: number }>,
        user
      ),
      sales: filterByTenant(
        state.sales as Array<{
          id: number;
          date?: string;
          created_at?: string;
          montant_ttc?: number;
          total?: number;
          statut?: string;
        }>,
        user
      ),
      invoices: filterByTenant(
        state.invoices as Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>,
        user
      ),
    });
    res.json({
      ...metrics,
      stats: {
        ca_mois: metrics.revenue,
        ventes_aujourdhui: metrics.salesToday,
        total_produits: metrics.products,
        clients_actifs: metrics.clients,
        alertes_stock: metrics.stockAlerts,
        creances_count: metrics.receivablesCount,
        creances_total: metrics.creances_total,
      },
    });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

dashboardRoutes.get('/sales-stats', (req, res) => {
  const sales = filterByTenant(state.sales, getAuthUser(req));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(Date.now() - (6 - index) * 86400000);
    const key = date.toISOString().slice(0, 10);
    const daySales = sales.filter((sale) =>
      String(sale.date || sale.created_at || '').startsWith(key)
    );
    const total = daySales.reduce(
      (sum, sale) => sum + Number(sale.montant_ttc ?? sale.total ?? 0),
      0
    );
    return { date: key, total, count: daySales.length };
  });
  res.json({ stats: days, data: days });
});

dashboardRoutes.get('/top-products', async (req, res) => {
  try {
    const items = (await listProductsForUser(getAuthUser(req)))
      .slice(0, 5)
      .map((product, index) => {
        const quantity = 45 - index * 7;
        const revenue = quantity * product.prix_vente_ht;
        return {
          id: product.id,
          produit_id: product.id,
          nom: product.nom,
          quantite_vendue: quantity,
          total_quantite: quantity,
          chiffre_affaires: revenue,
          total_ca: revenue,
          total_ttc: revenue,
          image_url: product.image_url,
        };
      });
    res.json({ top_products: items, top_produits: items, produits: items, data: items });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

dashboardRoutes.get('/top-clients', (req, res) => {
  const items = filterByTenant(state.clients, getAuthUser(req)).sort(
    (left, right) => Number(right.total_achats || 0) - Number(left.total_achats || 0)
  );
  res.json({ clients: items, data: items });
});

dashboardRoutes.get('/alerts', async (req, res) => {
  try {
    const alerts = (await listProductsForUser(getAuthUser(req)))
      .filter((product) => product.quantite_stock <= product.seuil_alerte)
      .map((product) => ({
        id: `stock-${product.id}`,
        produit_id: product.id,
        nom: product.nom,
        quantite_stock: product.quantite_stock,
        seuil_alerte: product.seuil_alerte,
        seuil_critique: Math.floor(product.seuil_alerte / 2),
        type: product.quantite_stock <= Math.floor(product.seuil_alerte / 2) ? 'critical' : 'warning',
        title: `Stock bas : ${product.nom}`,
        message: `${product.quantite_stock} ${product.unite} restants (seuil ${product.seuil_alerte}).`,
        link: '/inventory',
      }));
    res.json({ alerts, alertes_stock: alerts, stock_alerts: alerts });
  } catch (error) {
    respondWithProductError(res, error);
  }
});
