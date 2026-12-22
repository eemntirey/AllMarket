import { Router, type Request, type Response } from 'express';
import type { UserRecord } from '../seedData';
import { computeDashboardMetrics, filterByTenant } from '../helpers';
import { listInvoicesForUser, listSalesForUser } from '../repositories/commerce.repository';
import { listProductsForUser } from '../repositories/product.repository';
import { state } from '../state';
import { respondWithCommerceError } from './commerce-errors';
import { respondWithProductError } from './product-errors';

export const aiRoutes = Router();

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

async function withScopedProducts(
  req: Request,
  res: Response,
  action: (products: Awaited<ReturnType<typeof listProductsForUser>>) => void | Promise<void>
): Promise<void> {
  try {
    await action(await listProductsForUser(getAuthUser(req)));
  } catch (error) {
    respondWithProductError(res, error);
  }
}

async function scopedInvoices(req: Request) {
  return listInvoicesForUser(getAuthUser(req));
}

aiRoutes.get('/health', (_req, res) => res.json({ status: 'ok', trained: true }));

aiRoutes.get('/insights', (req, res) => {
  void withScopedProducts(req, res, (products) => {
    const low = products.filter((product) => product.quantite_stock <= product.seuil_alerte);
    res.json({
      insights: [
        {
          title: 'Réapprovisionnement recommandé',
          message: `${low.length} article(s) sont sous le seuil d’alerte.`,
          type: low.length > 0 ? 'warning' : 'success',
        },
        {
          title: 'Catégorie performante',
          message: 'L’agroalimentaire et l’énergie solaire concentrent la majorité de la demande B2B.',
          type: 'info',
        },
      ],
    });
  });
});

aiRoutes.get('/quick/low-stock', (req, res) => {
  void withScopedProducts(req, res, (products) => {
    res.json({ items: products.filter((product) => product.quantite_stock <= product.seuil_alerte) });
  });
});
aiRoutes.get('/quick/top-products', (req, res) => {
  void withScopedProducts(req, res, (products) => {
    res.json({ items: products.slice(0, 5) });
  });
});
aiRoutes.get('/quick/pending-invoices', async (req, res) => {
  try {
    res.json({ items: (await scopedInvoices(req)).filter((invoice) => invoice.statut !== 'payee') });
  } catch (error) {
    respondWithCommerceError(res, error);
  }
});
aiRoutes.get('/quick/stock-health', (req, res) => {
  void withScopedProducts(req, res, (products) => {
    const total = products.length;
    const healthy = products.filter((product) => product.quantite_stock > product.seuil_alerte).length;
    res.json({ score: total ? Math.round((healthy / total) * 100) : 100, healthy, total });
  });
});
aiRoutes.get('/quick/customer-debts', async (req, res) => {
  try {
    res.json({ items: (await scopedInvoices(req)).filter((invoice) => invoice.statut !== 'payee') });
  } catch (error) {
    respondWithCommerceError(res, error);
  }
});
aiRoutes.get('/quick/supplier-price-changes', (_req, res) => {
  res.json({ items: [] });
});
aiRoutes.get('/stock-ruptures', (req, res) => {
  void withScopedProducts(req, res, (products) => {
    res.json({ ruptures: products.filter((product) => product.quantite_stock <= product.seuil_alerte) });
  });
});
aiRoutes.get('/anomalies', (_req, res) => res.json({ anomalies: [] }));
aiRoutes.get('/recommendations', (_req, res) => res.json({ recommendations: [] }));
aiRoutes.get('/previsions', (_req, res) => res.json({ previsions: [] }));
aiRoutes.get('/predictions/demand', (_req, res) => res.json({ predictions: [] }));
aiRoutes.get('/analytics/:section', (_req, res) => res.json({ data: [], summary: {} }));

function buildAssistantAnswer(req: Request, res: Response): void {
  const question = String(req.body?.message || req.body?.prompt || '').trim();
  const user = getAuthUser(req);
  void withScopedProducts(req, res, async (products) => {
    const metrics = computeDashboardMetrics({
      products,
      clients: filterByTenant(
        state.clients as Array<{ id: number; nom: string; total_achats?: number }>,
        user
      ),
      sales: await listSalesForUser(user),
      invoices: await listInvoicesForUser(user),
    });
    const summary = `Résumé actuel : ${metrics.revenue.toLocaleString('fr-MG')} Ar de chiffre d’affaires, ${metrics.products} produits suivis, ${metrics.clients} clients et ${metrics.stockAlerts} alerte(s) de stock.`;
    res.json({
      reply: question ? `${question} — ${summary}` : summary,
      response: summary,
    });
  });
}

aiRoutes.post('/chat', buildAssistantAnswer);
aiRoutes.post('/assistant', buildAssistantAnswer);
aiRoutes.post('/assistant/enhanced', buildAssistantAnswer);
