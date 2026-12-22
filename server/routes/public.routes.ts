import crypto from 'crypto';
import { Router } from 'express';
import {
  getSessionUserFromDatabase,
  pruneCaches,
} from '../middleware/auth';
import {
  confirmOrderPayment,
  createOrder,
  getOrderByReference,
  listOrdersForUser,
  updateOrderPaymentDetails,
} from '../repositories/order.repository';
import { listProducts } from '../repositories/product.repository';
import { state } from '../state';
import { respondWithOrderError } from './order-errors';
import { respondWithProductError } from './product-errors';

export const publicRoutes = Router();

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

publicRoutes.get('/produits', async (req, res) => {
  try {
    const q = String(req.query.q || req.query.search || '').trim().toLowerCase();
    const cat = String(req.query.categorie || '').trim().toLowerCase();
    let items = (await listProducts()).filter((product) => product.is_active && product.visible_catalogue);
    if (cat) {
      items = items.filter((product) =>
        product.categorie.toLowerCase() === cat ||
        product.categorie_nom.toLowerCase().includes(cat)
      );
    }
    if (q) {
      items = items.filter((product) =>
        `${product.nom} ${product.reference} ${product.categorie_nom} ${product.description_courte} ${product.tenant_nom}`
          .toLowerCase()
          .includes(q)
      );
    }
    res.json({ produits: items, items, total: items.length });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

publicRoutes.get('/produits/:id', async (req, res) => {
  try {
    const products = await listProducts();
    // Même visibilité que le catalogue public : un produit inactif ou masqué
    // ne doit pas être accessible en direct via son identifiant.
    const found = products.find(
      (product) =>
        (String(product.id) === req.params.id || product.reference === req.params.id) &&
        product.is_active &&
        product.visible_catalogue
    );
    if (!found) return res.status(404).json({ error: 'Produit introuvable' });
    res.json({ produit: found, ...found });
  } catch (error) {
    respondWithProductError(res, error);
  }
});

publicRoutes.get('/tenants/:id', (req, res) => {
  const found = state.tenants.find((tenant) =>
    String(tenant.id) === req.params.id || tenant.slug === req.params.id
  );
  if (!found) return res.status(404).json({ error: 'Entreprise introuvable' });
  res.json({ tenant: found, ...found });
});

publicRoutes.post('/commandes', async (req, res) => {
  const idemKey = String(req.headers['idempotency-key'] || '');
  if (idemKey.length > 100) {
    return res.status(400).json({
      error: 'INVALID_IDEMPOTENCY_KEY',
      message: 'La clé d’idempotence ne peut pas dépasser 100 caractères.',
    });
  }

  const body = req.body || {};
  const clientObj = body.client && typeof body.client === 'object' ? body.client : {};
  const rawItems = Array.isArray(body.lignes)
    ? body.lignes
    : Array.isArray(body.items)
      ? body.items
      : [];
  if (rawItems.length === 0) {
    return res.status(400).json({ error: 'Le panier est vide', message: 'Le panier est vide.' });
  }

  const user = await getSessionUserFromDatabase(req);
  const fullName = [clientObj.prenom || body.prenom, clientObj.nom || body.nom]
    .filter(Boolean)
    .join(' ')
    .trim();
  const paiementMode = body.paiement_mode === 'online' ? 'online' : 'delivery';
  const rawMethod = String(body.paiement_operateur || body.payment_method || body.mode_paiement || '')
    .trim()
    .toLowerCase();
  const validOnlineMethods = new Set(['mvola', 'orange_money', 'airtel_money', 'bred', 'carte_bancaire']);
  const normalizedMethod =
    paiementMode === 'delivery'
      ? 'livraison'
      : validOnlineMethods.has(rawMethod)
        ? rawMethod
        : 'mvola';
  const paymentPhone = String(
    body.paiement_telephone || clientObj.telephone || body.client_telephone || body.telephone || user?.telephone || ''
  ).trim();

  let result;
  try {
      result = await createOrder({
        idempotencyKey: idemKey || null,
        user,
        rawItems,
        client_nom: String(body.client_nom || fullName || (user ? `${user.prenom} ${user.nom}` : 'Client Marketplace')),
        client_email: String(clientObj.email || body.client_email || body.email || user?.email || ''),
        client_telephone: String(clientObj.telephone || body.client_telephone || body.telephone || user?.telephone || ''),
        adresse_livraison: String(clientObj.adresse || body.adresse_livraison || body.adresse || ''),
        ville: String(clientObj.ville || body.ville || 'Antananarivo'),
        code_postal: String(clientObj.code_postal || body.code_postal || ''),
        pays: String(clientObj.pays || body.pays || 'Madagascar'),
        mode_paiement: normalizedMethod,
        paiement_mode: paiementMode,
        paiement_operateur: paiementMode === 'online' ? normalizedMethod.toUpperCase() : null,
        paiement_telephone: paiementMode === 'online' ? paymentPhone : null,
      });
  } catch (error) {
      respondWithOrderError(res, error);
      return;
  }

  if (result.replayed) return res.status(200).json(result.payload);
  const order = result.payload.commande;
  state.notifications.unshift({
    id: nextId(state.notifications),
    title: 'Nouvelle commande marketplace',
      message: `${order.reference} — ${Number(order.montant_total).toLocaleString('fr-MG')} Ar (${order.client_nom})`,
    type: 'success',
    read: false,
    read_at: null,
    link: `/order-tracking/${order.reference}`,
    created_at: order.created_at,
    is_active: true,
  });
  pruneCaches();
  res.status(201).json(result.payload);
});

publicRoutes.get('/mes-commandes', async (req, res) => {
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.json({ commandes: [] });
  try {
      res.json({ commandes: await listOrdersForUser(user) });
  } catch (error) {
      respondWithOrderError(res, error);
  }
});

publicRoutes.get('/commandes/tracking/:ref', async (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  try {
      const order = await getOrderByReference(ref);
      if (!order) return res.status(404).json({ error: 'Aucune commande trouvée pour cette référence.' });
      const enriched = {
        ...order,
        total_ht: order.total_ht ?? order.montant_total ?? 0,
        total_ttc: order.total_ttc ?? order.montant_total ?? 0,
        items: order.items ?? order.lignes ?? [],
      };
      res.json({ commande: enriched, ...enriched });
  } catch (error) {
      respondWithOrderError(res, error);
  }
});

publicRoutes.post('/commandes/:ref/papi-payment', async (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  try {
    const order = await getOrderByReference(ref);
    if (!order) {
      return res.status(404).json({ error: 'Commande introuvable', message: 'Commande introuvable.' });
    }
    const body = req.body || {};
    const allowedMethods = new Set(['MVOLA', 'ORANGE_MONEY', 'AIRTEL_MONEY', 'BRED']);
    const requestedMethod = String(body.payment_method || order.paiement_operateur || 'MVOLA')
      .trim()
      .toUpperCase();
    const method = allowedMethods.has(requestedMethod) ? requestedMethod : 'MVOLA';
    const phone = String(
      body.telephone || body.client?.telephone || order.paiement_telephone || order.client_telephone || ''
    ).trim();
    if (method !== 'BRED' && phone.replace(/\D/g, '').length < 8) {
      return res.status(400).json({
        error: 'Numéro de téléphone invalide',
        message: 'Veuillez indiquer un numéro mobile money valide (au moins 8 chiffres).',
      });
    }

    const paymentRef = order.paiement_reference || `PAPI-${order.reference}-${String(Date.now()).slice(-4)}`;
    const updated = await updateOrderPaymentDetails(ref, {
      paiement_mode: 'online',
      mode_paiement: method.toLowerCase(),
      paiement_operateur: method,
      paiement_telephone: method === 'BRED' ? null : phone,
      paiement_reference: paymentRef,
    });
    if (!updated) {
      return res.status(404).json({ error: 'Commande introuvable', message: 'Commande introuvable.' });
    }

    let payment = state.payments.find((candidate) => candidate.reference === paymentRef);
    if (!payment) {
      payment = {
        id: nextId(state.payments),
        reference: paymentRef,
        facture_reference: updated.reference,
        client_nom: updated.client_nom,
        montant: updated.montant_total,
        mode_paiement: method.toLowerCase(),
        statut: updated.paiement_statut === 'paye' ? 'confirme' : 'en_attente',
        date_paiement: new Date().toISOString(),
        telephone: updated.paiement_telephone,
        tenant_id: updated.tenant_id ?? 1,
      };
      state.payments.unshift(payment);
    }

    res.json({
      reference: updated.reference,
      payment_ref: paymentRef,
      payment_method: method,
      telephone: updated.paiement_telephone,
      amount: updated.montant_total,
      status: updated.paiement_statut === 'paye' ? 'paid' : 'pending',
      payment_url: null,
      qr_data: `MIHAJA-PAPI:${paymentRef}:${updated.montant_total}:${method}`,
      demo: true,
      message: `Demande de paiement ${method.replace('_', ' ')} enregistrée (environnement démo).`,
    });
  } catch (error) {
    respondWithOrderError(res, error);
  }
});

publicRoutes.post('/commandes/:ref/papi-confirm', async (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  try {
    const result = await confirmOrderPayment(ref);
    if (!result) {
      return res.status(404).json({ error: 'Commande introuvable', message: 'Commande introuvable.' });
    }
    const { order, newlyConfirmed } = result;
    const paidAt = order.paid_at || new Date().toISOString();
    if (order.paiement_reference) {
      const payment = state.payments.find((candidate) => candidate.reference === order.paiement_reference);
      if (payment) {
        payment.statut = 'confirme';
        payment.date_paiement = paidAt;
      }
    }
    if (newlyConfirmed) {
      state.notifications.unshift({
        id: nextId(state.notifications),
        title: 'Paiement confirmé',
        message: `${order.reference} — ${Number(order.montant_total || 0).toLocaleString('fr-MG')} Ar réglé via ${order.paiement_operateur || order.mode_paiement}.`,
        type: 'success',
        read: false,
        read_at: null,
        link: `/order-tracking/${order.reference}`,
        created_at: paidAt,
        is_active: true,
      });
    }
    res.json({
      reference: order.reference,
      payment_ref: order.paiement_reference,
      payment_method: order.paiement_operateur || order.mode_paiement,
      status: 'paid',
      order_status: order.statut,
      paid_at: paidAt,
      message: 'Paiement confirmé avec succès.',
    });
  } catch (error) {
    respondWithOrderError(res, error);
  }
});

publicRoutes.get('/commandes/:ref/papi-status', async (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  try {
    const order = await getOrderByReference(ref);
    if (!order) {
      return res.status(404).json({ error: 'Commande introuvable', message: 'Commande introuvable.' });
    }
    const isPaid = order.paiement_statut === 'paye' || order.statut === 'payee' || order.statut === 'confirmee';
    res.json({
      reference: order.reference,
      payment_ref: order.paiement_reference || null,
      payment_method: order.paiement_operateur || order.mode_paiement || null,
      status: isPaid ? 'paid' : order.paiement_mode === 'delivery' ? 'on_delivery' : 'pending',
      order_status: order.statut,
    });
  } catch (error) {
    respondWithOrderError(res, error);
  }
});

publicRoutes.get('/notifications', async (req, res) => {
  const ref = String(req.query.ref || '').trim().toUpperCase();
  if (ref) {
    try {
      const order = await getOrderByReference(ref);
      if (!order) return res.status(404).json({ error: 'Aucune commande trouvée pour cette référence.' });
      return res.json({
        notifications: (order.historique || []).map((history: any, idx: number) => ({
          id: idx + 1,
          message: `${order.reference} — ${history.commentaire}`,
          statut: history.statut,
          created_at: history.date,
          read: false,
        })),
      });
    } catch (error) {
      return respondWithOrderError(res, error);
    }
  }
  const user = await getSessionUserFromDatabase(req);
  if (!user) return res.json({ notifications: [] });
  res.json({ notifications: state.notifications });
});

publicRoutes.post('/rfq', (req, res) => {
  const body = req.body || {};
  const product = String(body.product || body.produit || '').trim();
  const quantity = String(body.quantity || body.quantite || '').trim();
  if (!product || !quantity) {
    return res.status(400).json({ error: 'Le produit et la quantité sont requis.' });
  }
  const date = new Date();
  const reference = `RFQ-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const entry = {
    id: nextId(state.rfqs),
    reference,
    product: product.slice(0, 200),
    quantity: quantity.slice(0, 80),
    budget: String(body.budget || '').trim().slice(0, 80),
    city: String(body.city || body.ville || '').trim().slice(0, 80),
    created_at: date.toISOString(),
  };
  state.rfqs.unshift(entry);
  state.notifications.unshift({
    id: nextId(state.notifications),
    title: 'Nouvelle demande de devis',
    message: `${entry.reference} — ${entry.product} (${entry.quantity})${entry.city ? ` · ${entry.city}` : ''}`,
    type: 'info',
    read: false,
    read_at: null,
    link: '/products',
    created_at: entry.created_at,
    is_active: true,
  });
  res.status(201).json({ rfq: entry, reference });
});
