import { Router, type Request } from 'express';
import type { UserRecord } from '../seedData';
import { sanitizeCrudPayload } from '../helpers';
import { listProductsForUser, updateProduct } from '../repositories/product.repository';
import { respondWithProductError } from './product-errors';

export const stocksRoutes = Router();

function getAuthUser(req: Request): UserRecord | undefined {
  return (req as Request & { authUser?: UserRecord }).authUser;
}

function getScopedProducts(req: Request) {
  return listProductsForUser(getAuthUser(req));
}

stocksRoutes.get('/', async (req, res) => {
  try {
    const products = await getScopedProducts(req);
    res.json({ stocks: products, items: products, total: products.length });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

stocksRoutes.get('/alerts', async (req, res) => {
  try {
    const products = await getScopedProducts(req);
    const alerts = products
      .filter((product) => Number(product.quantite_stock) <= Number(product.seuil_alerte))
      .map((product) => ({
        id: `stock-${product.id}`,
        produit_id: product.id,
        nom: product.nom,
        reference: product.reference,
        quantite_stock: Number(product.quantite_stock),
        seuil_alerte: Number(product.seuil_alerte),
        unite: product.unite,
        type: Number(product.quantite_stock) <= Math.floor(Number(product.seuil_alerte) / 2)
          ? 'critical'
          : 'warning',
        title: `Stock bas : ${product.nom}`,
        message: `${product.quantite_stock} ${product.unite} restants (seuil ${product.seuil_alerte}).`,
        link: '/inventory',
      }));
    res.json({ alerts, items: alerts, total: alerts.length });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

stocksRoutes.get('/stats', async (req, res) => {
  try {
    const products = await getScopedProducts(req);
    const stockValue = products.reduce(
      (sum, product) => sum + Number(product.quantite_stock || 0) * Number(product.prix_achat_ht || 0),
      0
    );
    const critical = products.filter((product) =>
      Number(product.quantite_stock) <= Number(product.seuil_alerte)
    ).length;
    res.json({
      total_products: products.length,
      total_units: products.reduce((sum, product) => sum + Number(product.quantite_stock || 0), 0),
      stock_value: stockValue,
      critical,
    });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

stocksRoutes.get('/mouvements', (req, res) => {
  res.json({ mouvements: [], items: [], total: 0 });
});

stocksRoutes.post('/mouvements', (req, res) => {
  const payload = sanitizeCrudPayload(req.body);
  res.status(201).json({
    ...payload,
    id: Date.now(),
    created_at: new Date().toISOString(),
  });
});

stocksRoutes.get('/:id', async (req, res) => {
  try {
    const product = (await getScopedProducts(req)).find((item) =>
      String(item.id) === req.params.id || item.reference === req.params.id
    );
    if (!product) return res.status(404).json({ error: 'Stock introuvable' });
    res.json(product);
  } catch (error) {
    respondWithProductError(res, error);
  }
});

stocksRoutes.post('/', async (req, res) => {
  const payload = sanitizeCrudPayload(req.body);
  const productId = Number(payload.produit_id);
  const quantity = Number(payload.quantite);
  if (!Number.isFinite(quantity)) {
    return res.status(400).json({ error: 'Quantité invalide' });
  }
  try {
    const user = getAuthUser(req);
    const tenantId = user?.role.toLowerCase() === 'super_admin' ? undefined : user?.tenant_id ?? undefined;
    const product = await updateProduct(productId, tenantId, { quantite_stock: quantity });
    if (!product) return res.status(404).json({ error: 'Produit introuvable' });
    res.json({ stock: product, product });
  } catch (error) {
    respondWithProductError(res, error);
  }
});
