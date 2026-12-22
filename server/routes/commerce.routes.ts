import { Router, type Request, type Response } from 'express';
import type { UserRecord } from '../seedData';
import { computeDashboardMetrics, sanitizeCrudPayload } from '../helpers';
import { listProductsForUser } from '../repositories/product.repository';
import {
  createClient,
  createFournisseur,
  createInvoice,
  createPayment,
  createSale,
  deleteClient,
  deleteFournisseur,
  deleteInvoice,
  deletePayment,
  deleteSale,
  listClientsForUser,
  listFournisseursForUser,
  listInvoicesForUser,
  listPaymentsForUser,
  listSalesForUser,
  updateClient,
  updateFournisseur,
  updateInvoice,
  updatePayment,
  updateSale,
  type CommerceRecord,
} from '../repositories/commerce.repository';
import { respondWithCommerceError } from './commerce-errors';

// ---------------------------------------------------------------------------
// Phase 2b-3/2b-4 — routes ventes, factures, paiements, clients et
// fournisseurs.
//
// Remplacent les mountCrud génériques de crud.routes : mêmes formes de
// réponse ({ [clé]: items, items, total }, 201 + id, { deleted, item }),
// mais les écritures passent par commerce.repository — MySQL en production,
// mémoire en dev/test. Les résumés lisent la même source que la liste.
// ---------------------------------------------------------------------------

export function mountCommerceRoutes(router: Router): void {
  function getAuthUser(req: Request): UserRecord | undefined {
    return (req as Request & { authUser?: UserRecord }).authUser;
  }

  type CommerceSpec = {
    basePath: string;
    responseKey: string;
    list: (user?: UserRecord) => Promise<CommerceRecord[]>;
    create: (user: UserRecord | undefined, body: Record<string, any>) => Promise<CommerceRecord>;
    update: (
      user: UserRecord | undefined,
      id: string,
      changes: Record<string, any>
    ) => Promise<CommerceRecord | undefined>;
    remove: (user: UserRecord | undefined, id: string) => Promise<CommerceRecord | undefined>;
  };

  function mountCrud(spec: CommerceSpec): void {
    const { basePath, responseKey } = spec;

    router.get(basePath, async (req, res) => {
      try {
        const items = await spec.list(getAuthUser(req));
        res.json({ [responseKey]: items, items, total: items.length });
      } catch (error) {
        respondWithCommerceError(res, error);
      }
    });

    router.get(`${basePath}/:id`, async (req, res) => {
      try {
        const items = await spec.list(getAuthUser(req));
        const item = items.find((row) => String(row.id) === req.params.id);
        if (!item) return res.status(404).json({ error: 'Élément introuvable' });
        res.json(item);
      } catch (error) {
        respondWithCommerceError(res, error);
      }
    });

    router.post(basePath, async (req, res) => {
      try {
        const created = await spec.create(getAuthUser(req), sanitizeCrudPayload(req.body));
        res.status(201).json(created);
      } catch (error) {
        respondWithCommerceError(res, error);
      }
    });

    const updateHandler = async (req: Request, res: Response) => {
      try {
        const updated = await spec.update(
          getAuthUser(req),
          String(req.params.id),
          sanitizeCrudPayload(req.body)
        );
        if (!updated) return res.status(404).json({ error: 'Élément introuvable' });
        res.json(updated);
      } catch (error) {
        respondWithCommerceError(res, error);
      }
    };
    router.put(`${basePath}/:id`, updateHandler);
    router.patch(`${basePath}/:id`, updateHandler);

    router.delete(`${basePath}/:id`, async (req, res) => {
      try {
        const removed = await spec.remove(getAuthUser(req), String(req.params.id));
        if (!removed) return res.status(404).json({ error: 'Élément introuvable' });
        res.json({ deleted: true, item: removed });
      } catch (error) {
        respondWithCommerceError(res, error);
      }
    });
  }

  // Les résumés sont enregistrés avant /:id — sinon « summary » serait
  // capturé comme un identifiant.
  router.get('/ventes/summary', async (req, res) => {
    try {
      const user = getAuthUser(req);
      const sales = await listSalesForUser(user);
      const invoices = await listInvoicesForUser(user);
      const metrics = computeDashboardMetrics({
        products: await listProductsForUser(user),
        clients: await listClientsForUser(user),
        sales,
        invoices,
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
      respondWithCommerceError(res, error);
    }
  });

  router.get('/factures/summary', async (req, res) => {
    try {
      const invoices = await listInvoicesForUser(getAuthUser(req));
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
    } catch (error) {
      respondWithCommerceError(res, error);
    }
  });

  mountCrud({
    basePath: '/ventes',
    responseKey: 'ventes',
    list: listSalesForUser,
    create: createSale,
    update: updateSale,
    remove: deleteSale,
  });

  mountCrud({
    basePath: '/factures',
    responseKey: 'factures',
    list: listInvoicesForUser,
    create: createInvoice,
    update: updateInvoice,
    remove: deleteInvoice,
  });

  mountCrud({
    basePath: '/paiements',
    responseKey: 'paiements',
    list: listPaymentsForUser,
    create: createPayment,
    update: updatePayment,
    remove: deletePayment,
  });

  mountCrud({
    basePath: '/clients',
    responseKey: 'clients',
    list: listClientsForUser,
    create: createClient,
    update: updateClient,
    remove: deleteClient,
  });

  mountCrud({
    basePath: '/fournisseurs',
    responseKey: 'fournisseurs',
    list: listFournisseursForUser,
    create: createFournisseur,
    update: updateFournisseur,
    remove: deleteFournisseur,
  });
}
