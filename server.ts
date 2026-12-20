import express, { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  ALL_PERMISSIONS,
  initialClients,
  initialComptes,
  initialEcritures,
  initialEmployes,
  initialEntrepots,
  initialFournisseurs,
  initialInvoices,
  initialItineraires,
  initialLivraisons,
  initialLivreurs,
  initialNotifications,
  initialOrders,
  initialPayments,
  initialPlans,
  initialProducts,
  initialRoles,
  initialSales,
  initialTenants,
  initialUsers,
  initialVehicules,
  type UserRecord,
} from './server/seedData';
import {
  ALLOWED_DELIVERY_STATUSES,
  ALLOWED_DRIVER_STATUSES,
  calculateOrderTotals,
  computeDashboardMetrics,
  enrichDelivery,
  enrichDriver,
  enrichItinerary,
  enrichVehicle,
  filterByTenant,
  hashPassword,
  isActiveDeliveryStatus,
  isActiveDriverStatus,
  isSameOriginRequest,
  nextDeliveryStatus,
  normalizeDeliveryStatus,
  parseCookies,
  sanitizeCrudPayload,
  sanitizeUser,
  validateItineraryDates,
  verifyPassword,
} from './server/helpers';

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// In-memory state (resets on container restart)
const state = {
  tenants: [...initialTenants],
  users: [...initialUsers],
  products: [...initialProducts],
  clients: [...initialClients] as Array<Record<string, any>>,
  fournisseurs: [...initialFournisseurs] as Array<Record<string, any>>,
  sales: [...initialSales] as Array<Record<string, any>>,
  invoices: [...initialInvoices] as Array<Record<string, any>>,
  payments: [...initialPayments] as Array<Record<string, any>>,
  orders: [...initialOrders] as Array<Record<string, any>>,
  entrepots: [...initialEntrepots] as Array<Record<string, any>>,
  livreurs: [...initialLivreurs] as Array<Record<string, any>>,
  vehicules: [...initialVehicules] as Array<Record<string, any>>,
  livraisons: initialLivraisons.map((l) => ({ ...l, suivis: Array.isArray(l.suivis) ? l.suivis.map((s) => ({ ...s })) : [] })) as Array<Record<string, any>>,
  itineraires: [...initialItineraires] as Array<Record<string, any>>,
  employes: [...initialEmployes] as Array<Record<string, any>>,
  presences: [] as Array<Record<string, any>>,
  conges: [] as Array<Record<string, any>>,
  salaires: [] as Array<Record<string, any>>,
  primes: [] as Array<Record<string, any>>,
  stagiaires: [] as Array<Record<string, any>>,
  comptes: [...initialComptes] as Array<Record<string, any>>,
  ecritures: [...initialEcritures] as Array<Record<string, any>>,
  tresorerie: [] as Array<Record<string, any>>,
  commandesAchat: [] as Array<Record<string, any>>,
  receptions: [] as Array<Record<string, any>>,
  devis: [] as Array<Record<string, any>>,
  bonsLivraison: [] as Array<Record<string, any>>,
  avoirs: [] as Array<Record<string, any>>,
  documents: [] as Array<Record<string, any>>,
  modelesDocuments: [] as Array<Record<string, any>>,
  roles: [...initialRoles] as Array<Record<string, any>>,
  notifications: [...initialNotifications] as Array<Record<string, any>>,
  plans: [...initialPlans] as Array<Record<string, any>>,
  favorites: [] as Array<Record<string, any>>,
  rfqs: [] as Array<Record<string, any>>,
  sessions: new Map<string, { userId: number; expiresAt: number }>(),
  idempotencyOrders: new Map<string, { payload: Record<string, any>; createdAt: number }>(),
};

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 500;
const IDEMPOTENCY_TTL_MS = 60 * 60 * 1000;

function pruneCaches() {
  const now = Date.now();
  for (const [token, entry] of state.sessions) {
    if (entry.expiresAt <= now) state.sessions.delete(token);
  }
  for (const [key, entry] of state.idempotencyOrders) {
    if (now - entry.createdAt > IDEMPOTENCY_TTL_MS) state.idempotencyOrders.delete(key);
  }
  while (state.idempotencyOrders.size > IDEMPOTENCY_MAX_ENTRIES) {
    const oldestKey = state.idempotencyOrders.keys().next().value;
    if (!oldestKey) break;
    state.idempotencyOrders.delete(oldestKey);
  }
}

setInterval(pruneCaches, 15 * 60 * 1000).unref();

function isSecureRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || proto === 'https';
}

function getSessionUser(req: Request): UserRecord | null {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  const token = bearerToken || cookies.erp_access_token;
  if (!token) return null;
  const entry = state.sessions.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    state.sessions.delete(token);
    return null;
  }
  return state.users.find((u) => u.id === entry.userId && u.is_active) || null;
}

function createSession(req: Request, res: Response, userId: number): string {
  pruneCaches();
  const token = crypto.randomBytes(32).toString('hex');
  state.sessions.set(token, { userId, expiresAt: Date.now() + SESSION_TTL_MS });
  const cookieAttrs = isSecureRequest(req)
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=604800'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=604800';
  res.setHeader('Set-Cookie', [
    `erp_access_token=${encodeURIComponent(token)}; ${cookieAttrs}`,
  ]);
  return token;
}

function clearSession(req: Request, res: Response) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies.erp_access_token) {
    state.sessions.delete(cookies.erp_access_token);
  }
  const cookieAttrs = isSecureRequest(req)
    ? 'Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0'
    : 'Path=/; HttpOnly; SameSite=Lax; Max-Age=0';
  res.setHeader('Set-Cookie', [`erp_access_token=; ${cookieAttrs}`]);
}

function enforceSameOriginForMutations(req: Request, res: Response, next: NextFunction) {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const ok = isSameOriginRequest({
      origin: req.headers.origin,
      host: req.headers.host,
      forwardedHost: String(req.headers['x-forwarded-host'] || ''),
    });
    if (!ok) {
      return res.status(403).json({ message: 'Requête cross-origin refusée.' });
    }
  }
  next();
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ message: 'Authentification requise.' });
  }
  (req as Request & { authUser?: UserRecord }).authUser = user;
  next();
}

function requireSuperAdmin(req: Request, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ message: 'Authentification requise.' });
  }
  if ((user.role || '').toLowerCase() !== 'super_admin') {
    return res.status(403).json({ message: 'Accès réservé au Super Admin.' });
  }
  (req as Request & { authUser?: UserRecord }).authUser = user;
  next();
}

function nextId(list: Array<{ id?: number }>): number {
  return list.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
}

// Health endpoints
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'site-market-erp' }));
app.get('/ready', (_req, res) => res.json({ status: 'ready' }));

const api = express.Router();
api.use(enforceSameOriginForMutations);

// ======================================================
// PUBLIC CATALOGUE & MARKETPLACE
// ======================================================
api.get('/public/produits', (req, res) => {
  const q = String(req.query.q || req.query.search || '').trim().toLowerCase();
  const cat = String(req.query.categorie || '').trim().toLowerCase();
  let items = state.products.filter((p) => p.is_active && p.visible_catalogue);
  if (cat) {
    items = items.filter(
      (p) => p.categorie.toLowerCase() === cat || p.categorie_nom.toLowerCase().includes(cat)
    );
  }
  if (q) {
    items = items.filter((p) =>
      `${p.nom} ${p.reference} ${p.categorie_nom} ${p.description_courte} ${p.tenant_nom}`
        .toLowerCase()
        .includes(q)
    );
  }
  res.json({ produits: items, total: items.length });
});

api.get('/public/produits/:id', (req, res) => {
  const found = state.products.find(
    (p) => String(p.id) === req.params.id || p.reference === req.params.id
  );
  if (!found) {
    return res.status(404).json({ error: 'Produit introuvable' });
  }
  res.json({ produit: found, ...found });
});

api.get('/public/tenants/:id', (req, res) => {
  const found = state.tenants.find(
    (t) => String(t.id) === req.params.id || t.slug === req.params.id
  );
  if (!found) {
    return res.status(404).json({ error: 'Entreprise introuvable' });
  }
  res.json({ tenant: found, ...found });
});

api.post('/public/commandes', (req, res) => {
  const idemKey = String(req.headers['idempotency-key'] || '');
  if (idemKey && state.idempotencyOrders.has(idemKey)) {
    const cached = state.idempotencyOrders.get(idemKey)!;
    if (Date.now() - cached.createdAt <= IDEMPOTENCY_TTL_MS) {
      return res.status(200).json(cached.payload);
    }
    state.idempotencyOrders.delete(idemKey);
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

  const { lines, total } = calculateOrderTotals(rawItems, state.products);
  const user = getSessionUser(req);
  const reference = `CMD-${new Date().getFullYear()}-${String(1000 + state.orders.length + 1)}`;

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

  const order: Record<string, any> = {
    id: nextId(state.orders),
    reference,
    client_nom: body.client_nom || fullName || (user ? `${user.prenom} ${user.nom}` : 'Client Marketplace'),
    client_email: clientObj.email || body.client_email || body.email || user?.email || '',
    client_telephone: clientObj.telephone || body.client_telephone || body.telephone || user?.telephone || '',
    adresse_livraison: clientObj.adresse || body.adresse_livraison || body.adresse || '',
    ville: clientObj.ville || body.ville || 'Antananarivo',
    code_postal: clientObj.code_postal || body.code_postal || '',
    pays: clientObj.pays || body.pays || 'Madagascar',
    mode_paiement: normalizedMethod,
    paiement_mode: paiementMode,
    paiement_operateur: paiementMode === 'online' ? normalizedMethod.toUpperCase() : null,
    paiement_telephone: paiementMode === 'online' ? paymentPhone : null,
    paiement_statut: paiementMode === 'online' ? 'en_attente' : 'a_la_livraison',
    paiement_reference: null,
    statut: 'en_attente',
    montant_total: total,
    total_ht: total,
    total_ttc: total,
    user_id: user?.id ?? null,
    tenant_id: lines[0]?.tenant_id ?? 1,
    tenant_nom: lines[0]?.tenant_nom ?? 'MIHAJA Distribution SARL',
    lignes: lines,
    items: lines,
    historique: [
      {
        statut: 'en_attente',
        date: new Date().toISOString(),
        commentaire:
          paiementMode === 'online'
            ? `Commande enregistrée — paiement en ligne (${normalizedMethod.toUpperCase()}) en attente.`
            : 'Commande enregistrée — paiement à la livraison.',
      },
    ],
    created_at: new Date().toISOString(),
  };

  state.orders.unshift(order);
  state.notifications.unshift({
    id: nextId(state.notifications),
    title: 'Nouvelle commande marketplace',
    message: `${order.reference} — ${total.toLocaleString('fr-MG')} Ar (${order.client_nom})`,
    type: 'success',
    read: false,
    read_at: null,
    link: `/order-tracking/${order.reference}`,
    created_at: order.created_at,
    is_active: true,
  });

  const payload = { ...order, commande: order };
  if (idemKey) {
    state.idempotencyOrders.set(idemKey, { payload, createdAt: Date.now() });
    pruneCaches();
  }
  res.status(201).json(payload);
});

api.get('/public/mes-commandes', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.json({ commandes: [] });
  }
  const orders = state.orders.filter(
    (o) => o.user_id === user.id || o.client_email === user.email
  );
  res.json({ commandes: orders });
});

api.get('/public/commandes/tracking/:ref', (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  const order = state.orders.find((o) => String(o.reference).toUpperCase() === ref);
  if (!order) {
    return res.status(404).json({ error: 'Aucune commande trouvée pour cette référence.' });
  }
  const enriched = {
    ...order,
    total_ht: order.total_ht ?? order.montant_total ?? 0,
    total_ttc: order.total_ttc ?? order.montant_total ?? 0,
    items: order.items ?? order.lignes ?? [],
  };
  res.json({ commande: enriched, ...enriched });
});

api.post('/public/commandes/:ref/papi-payment', (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  const order = state.orders.find((o) => String(o.reference).toUpperCase() === ref);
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
  order.paiement_mode = 'online';
  order.mode_paiement = method.toLowerCase();
  order.paiement_operateur = method;
  order.paiement_telephone = method === 'BRED' ? null : phone;
  order.paiement_reference = paymentRef;
  if (order.paiement_statut !== 'paye') {
    order.paiement_statut = 'en_attente';
  }

  let payment = state.payments.find((p) => p.reference === paymentRef);
  if (!payment) {
    payment = {
      id: nextId(state.payments),
      reference: paymentRef,
      facture_reference: order.reference,
      client_nom: order.client_nom,
      montant: order.montant_total,
      mode_paiement: method.toLowerCase(),
      statut: order.paiement_statut === 'paye' ? 'confirme' : 'en_attente',
      date_paiement: new Date().toISOString(),
      telephone: order.paiement_telephone,
      tenant_id: order.tenant_id ?? 1,
    };
    state.payments.unshift(payment);
  }

  res.json({
    reference: order.reference,
    payment_ref: paymentRef,
    payment_method: method,
    telephone: order.paiement_telephone,
    amount: order.montant_total,
    status: order.paiement_statut === 'paye' ? 'paid' : 'pending',
    payment_url: null,
    qr_data: `MIHAJA-PAPI:${paymentRef}:${order.montant_total}:${method}`,
    demo: true,
    message: `Demande de paiement ${method.replace('_', ' ')} enregistrée (environnement démo).`,
  });
});

api.post('/public/commandes/:ref/papi-confirm', (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  const order = state.orders.find((o) => String(o.reference).toUpperCase() === ref);
  if (!order) {
    return res.status(404).json({ error: 'Commande introuvable', message: 'Commande introuvable.' });
  }
  const now = new Date().toISOString();
  order.paiement_statut = 'paye';
  order.statut = 'confirmee';
  order.paid_at = now;
  if (!Array.isArray(order.historique)) order.historique = [];
  order.historique.push({
    statut: 'confirmee',
    date: now,
    commentaire: `Paiement confirmé (${order.paiement_operateur || order.mode_paiement || 'EN LIGNE'}) — réf. ${order.paiement_reference || order.reference}.`,
  });

  if (order.paiement_reference) {
    const payment = state.payments.find((p) => p.reference === order.paiement_reference);
    if (payment) {
      payment.statut = 'confirme';
      payment.date_paiement = now;
    }
  }

  state.notifications.unshift({
    id: nextId(state.notifications),
    title: 'Paiement confirmé',
    message: `${order.reference} — ${Number(order.montant_total || 0).toLocaleString('fr-MG')} Ar réglé via ${order.paiement_operateur || order.mode_paiement}.`,
    type: 'success',
    read: false,
    read_at: null,
    link: `/order-tracking/${order.reference}`,
    created_at: now,
    is_active: true,
  });

  res.json({
    reference: order.reference,
    payment_ref: order.paiement_reference,
    payment_method: order.paiement_operateur || order.mode_paiement,
    status: 'paid',
    order_status: order.statut,
    paid_at: now,
    message: 'Paiement confirmé avec succès.',
  });
});

api.get('/public/commandes/:ref/papi-status', (req, res) => {
  const ref = req.params.ref.trim().toUpperCase();
  const order = state.orders.find((o) => String(o.reference).toUpperCase() === ref);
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
});

api.get('/public/notifications', (req, res) => {
  const ref = String(req.query.ref || '').trim().toUpperCase();
  if (ref) {
    const order = state.orders.find((o) => String(o.reference).toUpperCase() === ref);
    if (!order) {
      return res.status(404).json({ error: 'Aucune commande trouvée pour cette référence.' });
    }
    return res.json({
      notifications: (order.historique || []).map((h: any, idx: number) => ({
        id: idx + 1,
        message: `${order.reference} — ${h.commentaire}`,
        statut: h.statut,
        created_at: h.date,
        read: false,
      })),
    });
  }
  const user = getSessionUser(req);
  if (!user) {
    return res.json({ notifications: [] });
  }
  res.json({ notifications: state.notifications });
});

api.post('/public/rfq', (req, res) => {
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

// ======================================================
// AUTHENTICATION
// ======================================================
api.get('/auth/plans', (_req, res) => {
  res.json({ plans: state.plans });
});

api.post('/auth/login', (req, res) => {
  const { username, email, password } = req.body || {};
  const identifier = String(username || email || '').trim().toLowerCase();
  if (!identifier || !password) {
    return res.status(400).json({ message: 'Email et mot de passe requis.' });
  }

  const user = state.users.find(
    (u) => u.email.toLowerCase() === identifier || u.username.toLowerCase() === identifier
  );
  if (!user || !verifyPassword(String(password), user.password)) {
    return res.status(401).json({ message: 'Identifiants invalides.' });
  }

  const access_token = createSession(req, res, user.id);
  const tenant = user.tenant_id
    ? state.tenants.find((t) => t.id === user.tenant_id) || null
    : null;

  res.json({
    access_token,
    refresh_token: access_token,
    user: sanitizeUser(user),
    tenant,
    must_change_password: user.must_change_password,
  });
});

api.post('/auth/register', (req, res) => {
  const body = req.body || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!email || password.length < 6) {
    return res.status(400).json({ message: 'Email valide et mot de passe (min 6 caractères) requis.' });
  }
  if (state.users.some((u) => u.email.toLowerCase() === email)) {
    return res.status(409).json({ message: 'Un compte existe déjà avec cet email.' });
  }

  const isCompany = Boolean(body.nom_entreprise || body.company_name || body.tenant_nom);
  let tenant = null;
  let tenantId: number | null = null;

  if (isCompany) {
    const companyName = String(body.nom_entreprise || body.company_name || body.tenant_nom || 'Nouvelle Entreprise').slice(0, 120);
    tenantId = nextId(state.tenants);
    tenant = {
      id: tenantId,
      nom: companyName,
      slug: companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
      domaine: `${tenantId}.mihaja.mg`,
      ville: String(body.ville || 'Antananarivo').slice(0, 80),
      telephone: String(body.telephone || '').slice(0, 40),
      email,
      adresse: String(body.adresse || 'Antananarivo, Madagascar').slice(0, 200),
      verifie: false,
      papi_enabled: false,
      created_at: new Date().toISOString(),
    };
    state.tenants.push(tenant);
  }

  const newUser: UserRecord = {
    id: nextId(state.users),
    email,
    username: email,
    password: hashPassword(password),
    nom: String(body.nom || 'Utilisateur').slice(0, 80),
    prenom: String(body.prenom || '').slice(0, 80),
    telephone: String(body.telephone || '').slice(0, 40),
    role: isCompany ? 'admin' : 'user',
    tenant_id: tenantId,
    permissions: isCompany ? ['*'] : [],
    must_change_password: false,
    is_active: true,
    created_at: new Date().toISOString(),
  };
  state.users.push(newUser);

  const access_token = createSession(req, res, newUser.id);
  res.status(201).json({
    access_token,
    refresh_token: access_token,
    user: sanitizeUser(newUser),
    tenant,
  });
});

api.post('/auth/logout', (req, res) => {
  clearSession(req, res);
  res.json({ ok: true });
});

api.post('/auth/refresh', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ message: 'Session expirée.' });
  }
  const access_token = createSession(req, res, user.id);
  res.json({ access_token, refresh_token: access_token, user: sanitizeUser(user) });
});

api.get('/auth/session', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.json({ authenticated: false, user: null, tenant: null });
  }
  const tenant = user.tenant_id ? state.tenants.find((t) => t.id === user.tenant_id) || null : null;
  res.json({ authenticated: true, user: sanitizeUser(user), tenant });
});

api.get('/auth/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ message: 'Non authentifié.' });
  }
  const tenant = user.tenant_id ? state.tenants.find((t) => t.id === user.tenant_id) || null : null;
  res.json({ user: sanitizeUser(user), tenant, ...sanitizeUser(user) });
});

api.put('/auth/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.status(401).json({ message: 'Non authentifié.' });
  }
  const { nom, prenom, telephone } = req.body || {};
  if (typeof nom === 'string') user.nom = nom.slice(0, 80);
  if (typeof prenom === 'string') user.prenom = prenom.slice(0, 80);
  if (typeof telephone === 'string') user.telephone = telephone.slice(0, 40);
  res.json({ user: sanitizeUser(user), ...sanitizeUser(user) });
});

api.get('/auth/super-admin/me', (req, res) => {
  const user = getSessionUser(req);
  if (!user || user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Accès réservé au Super Admin.' });
  }
  res.json({ user: sanitizeUser(user) });
});

api.post('/auth/forgot-password', (_req, res) => {
  res.json({ message: 'Si ce compte existe, un lien de réinitialisation a été préparé.' });
});

api.post('/auth/reset-password', (_req, res) => {
  res.status(501).json({ message: 'La réinitialisation par email nécessite un serveur SMTP configuré.' });
});

api.post('/auth/change-password', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const { old_password, new_password } = req.body || {};
  if (!verifyPassword(String(old_password || ''), user.password)) {
    return res.status(400).json({ message: 'Ancien mot de passe incorrect.' });
  }
  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({ message: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' });
  }
  user.password = hashPassword(String(new_password));
  res.json({ ok: true, user: sanitizeUser(user) });
});

api.post('/auth/first-change-password', (req, res) => {
  const user = getSessionUser(req);
  if (!user) return res.status(401).json({ message: 'Non authentifié.' });
  const newPassword = String(req.body?.new_password || '');
  if (newPassword.length < 6) {
    return res.status(400).json({ message: 'Le nouveau mot de passe doit contenir au moins 6 caractères.' });
  }
  user.password = hashPassword(newPassword);
  user.must_change_password = false;
  res.json({ ok: true, user: sanitizeUser(user) });
});

// ======================================================
// PROTECTED ERP & ADMIN ROUTES (require valid session)
// ======================================================
api.use(requireAuth);

// ======================================================
// DASHBOARD & ANALYTICS
// ======================================================
api.get('/dashboard', (_req, res) => {
  const m = computeDashboardMetrics({
    products: state.products,
    clients: state.clients as Array<{ id: number; nom: string; total_achats?: number }>,
    sales: state.sales as Array<{ id: number; date?: string; created_at?: string; montant_ttc?: number; total?: number; statut?: string }>,
    invoices: state.invoices as Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>,
  });
  res.json({
    ...m,
    stats: {
      ca_mois: m.revenue,
      ventes_aujourdhui: m.salesToday,
      total_produits: m.products,
      clients_actifs: m.clients,
      alertes_stock: m.stockAlerts,
      creances_count: m.receivablesCount,
      creances_total: m.creances_total,
    },
  });
});

api.get('/dashboard/sales-stats', (_req, res) => {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    const key = d.toISOString().slice(0, 10);
    const daySales = state.sales.filter((s) => String(s.date || s.created_at || '').startsWith(key));
    const total = daySales.reduce((sum, s) => sum + Number(s.montant_ttc ?? s.total ?? 0), 0);
    return { date: key, total, count: daySales.length };
  });
  res.json({ stats: days, data: days });
});

api.get('/dashboard/top-products', (_req, res) => {
  const items = state.products.slice(0, 5).map((p, idx) => ({
    id: p.id,
    produit_id: p.id,
    nom: p.nom,
    quantite_vendue: 45 - idx * 7,
    total_quantite: 45 - idx * 7,
    chiffre_affaires: (45 - idx * 7) * p.prix_vente_ht,
    total_ca: (45 - idx * 7) * p.prix_vente_ht,
    total_ttc: (45 - idx * 7) * p.prix_vente_ht,
    image_url: p.image_url,
  }));
  res.json({ top_products: items, top_produits: items, produits: items, data: items });
});

api.get('/dashboard/top-clients', (_req, res) => {
  const items = [...state.clients].sort(
    (a, b) => Number(b.total_achats || 0) - Number(a.total_achats || 0)
  );
  res.json({ clients: items, data: items });
});

api.get('/dashboard/alerts', (_req, res) => {
  const lowStock = state.products.filter((p) => p.quantite_stock <= p.seuil_alerte);
  const alerts = lowStock.map((p) => ({
    id: `stock-${p.id}`,
    produit_id: p.id,
    nom: p.nom,
    quantite_stock: p.quantite_stock,
    seuil_alerte: p.seuil_alerte,
    seuil_critique: Math.floor(p.seuil_alerte / 2),
    type: p.quantite_stock <= Math.floor(p.seuil_alerte / 2) ? 'critical' : 'warning',
    title: `Stock bas : ${p.nom}`,
    message: `${p.quantite_stock} ${p.unite} restants (seuil ${p.seuil_alerte}).`,
    link: '/inventory',
  }));
  res.json({ alerts, alertes_stock: alerts, stock_alerts: alerts });
});

// ======================================================
// GENERIC CRUD FACTORY
// ======================================================
function mountCrud(
  basePath: string,
  collectionKey: keyof typeof state,
  responseKey: string,
  defaults?: () => Record<string, any>
) {
  api.get(basePath, (_req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    res.json({ [responseKey]: list, items: list, total: list.length });
  });

  api.get(`${basePath}/:id`, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const item = list.find((r) => String(r.id) === req.params.id);
    if (!item) return res.status(404).json({ error: 'Élément introuvable' });
    res.json(item);
  });

  api.post(basePath, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const authUser = (req as Request & { authUser?: UserRecord }).authUser;
    const safePayload = sanitizeCrudPayload(req.body);
    const created = {
      ...(defaults ? defaults() : {}),
      ...safePayload,
      id: nextId(list),
      ...(authUser?.tenant_id ? { tenant_id: authUser.tenant_id } : {}),
      created_at: new Date().toISOString(),
    };
    list.unshift(created);
    res.status(201).json(created);
  });

  api.put(`${basePath}/:id`, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const idx = list.findIndex((r) => String(r.id) === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Élément introuvable' });
    const safePayload = sanitizeCrudPayload(req.body);
    list[idx] = { ...list[idx], ...safePayload, updated_at: new Date().toISOString() };
    res.json(list[idx]);
  });

  api.patch(`${basePath}/:id`, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const idx = list.findIndex((r) => String(r.id) === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Élément introuvable' });
    const safePayload = sanitizeCrudPayload(req.body);
    list[idx] = { ...list[idx], ...safePayload, updated_at: new Date().toISOString() };
    res.json(list[idx]);
  });

  api.delete(`${basePath}/:id`, (req, res) => {
    const list = state[collectionKey] as Array<Record<string, any>>;
    const idx = list.findIndex((r) => String(r.id) === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Élément introuvable' });
    const [removed] = list.splice(idx, 1);
    res.json({ deleted: true, item: removed });
  });
}

// Summary routes MUST be registered before mountCrud's /:id handlers
api.get('/ventes/summary', (_req, res) => {
  const m = computeDashboardMetrics({
    products: state.products,
    clients: state.clients as Array<{ id: number; nom: string; total_achats?: number }>,
    sales: state.sales as Array<{ id: number; date?: string; created_at?: string; montant_ttc?: number; total?: number; statut?: string }>,
    invoices: state.invoices as Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>,
  });
  res.json({
    total_ventes: state.sales.length,
    chiffre_affaires: m.revenue,
    ventes_jour: m.salesToday,
    ca_jour: m.todayRevenue,
    count: state.sales.length,
    total_ttc: m.revenue,
  });
});

api.get('/factures/summary', (_req, res) => {
  const unpaid = state.invoices.filter((i) => i.statut !== 'payee');
  res.json({
    total: state.invoices.length,
    impayees: unpaid.length,
    montant_impaye: unpaid.reduce(
      (sum, i) => sum + Math.max(0, Number(i.montant_ttc || 0) - Number(i.montant_paye || 0)),
      0
    ),
  });
});

// Products custom defaults so marketplace stays consistent
mountCrud('/produits', 'products', 'produits', () => ({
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
mountCrud('/clients', 'clients', 'clients', () => ({ type: 'entreprise', tenant_id: 1, total_achats: 0 }));
mountCrud('/fournisseurs', 'fournisseurs', 'fournisseurs', () => ({ tenant_id: 1 }));
mountCrud('/ventes', 'sales', 'ventes', () => ({
  numero: `VTE-2026-${String(state.sales.length + 1).padStart(3, '0')}`,
  date: new Date().toISOString(),
  statut: 'payee',
  tenant_id: 1,
}));
mountCrud('/factures', 'invoices', 'factures', () => ({
  numero: `FAC-2026-${String(state.invoices.length + 1).padStart(3, '0')}`,
  date_emission: new Date().toISOString(),
  statut: 'en_attente',
  montant_paye: 0,
  tenant_id: 1,
}));
mountCrud('/paiements', 'payments', 'paiements', () => ({
  reference: `PAY-2026-${String(state.payments.length + 1).padStart(3, '0')}`,
  date: new Date().toISOString(),
  statut: 'confirme',
  tenant_id: 1,
}));
mountCrud('/entrepots', 'entrepots', 'entrepots', () => ({ tenant_id: 1 }));

// ======================================================
// DELIVERY MANAGEMENT (dedicated enriched & tenant-isolated routes)
// ======================================================
const getAuthUser = (req: Request) => (req as Request & { authUser?: UserRecord }).authUser;
const findScopedItem = (list: Array<Record<string, any>>, id: string, user?: UserRecord | null) =>
  filterByTenant(list, user).find((item) => String(item.id) === String(id)) || null;

// --- LIVREURS ---
api.get('/livreurs/moi', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  const driver = state.livreurs.find(
    (l) => String(l.utilisateur_id) === String(user.id) || (l.email && l.email.toLowerCase() === user.email.toLowerCase())
  );
  if (!driver) return res.status(404).json({ message: 'Aucun profil livreur associé.' });
  res.json({ livreur: enrichDriver(driver) });
});

api.get('/livreurs/moi/livraisons', (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ message: 'Authentification requise.' });
  const driver = state.livreurs.find(
    (l) => String(l.utilisateur_id) === String(user.id) || (l.email && l.email.toLowerCase() === user.email.toLowerCase())
  );
  if (!driver) return res.json({ livraisons: [], items: [], total: 0 });
  const list = state.livraisons
    .filter((l) => String(l.livreur_id) === String(driver.id))
    .map((l) => enrichDelivery(l, state.livreurs, state.vehicules, state.itineraires));
  res.json({ livraisons: list, items: list, total: list.length });
});

api.get('/livreurs', (req, res) => {
  const list = filterByTenant(state.livreurs, getAuthUser(req)).map(enrichDriver);
  res.json({ livreurs: list, items: list, total: list.length });
});

api.get('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  res.json(enrichDriver(item));
});

api.post('/livreurs', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const statut = ALLOWED_DRIVER_STATUSES.has(String(payload.statut || '').toLowerCase())
    ? String(payload.statut).toLowerCase()
    : 'actif';
  const created = enrichDriver({
    ...payload,
    id: nextId(state.livreurs),
    statut,
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  });
  state.livreurs.unshift(created);
  res.status(201).json(created);
});

api.put('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  if (payload.statut !== undefined && !ALLOWED_DRIVER_STATUSES.has(String(payload.statut).toLowerCase())) {
    return res.status(400).json({ message: 'Statut de livreur invalide.' });
  }
  const idx = state.livreurs.findIndex((l) => l.id === item.id);
  const updated = enrichDriver({
    ...item,
    ...payload,
    nom_complet: `${payload.prenom ?? item.prenom ?? ''} ${payload.nom ?? item.nom ?? ''}`.trim(),
    updated_at: new Date().toISOString(),
  });
  state.livreurs[idx] = updated;
  res.json(updated);
});

api.delete('/livreurs/:id', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const idx = state.livreurs.findIndex((l) => l.id === item.id);
  const [removed] = state.livreurs.splice(idx, 1);
  res.json({ deleted: true, item: removed });
});

api.post('/livreurs/:id/associer-utilisateur', (req, res) => {
  const item = findScopedItem(state.livreurs, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livreur introuvable.' });
  const utilisateurId = Number(req.body?.utilisateur_id);
  if (!utilisateurId || Number.isNaN(utilisateurId)) {
    return res.status(400).json({ message: 'ID utilisateur valide requis.' });
  }
  const targetUser = state.users.find((u) => u.id === utilisateurId);
  if (!targetUser) {
    return res.status(404).json({ message: `Utilisateur #${utilisateurId} introuvable.` });
  }
  item.utilisateur_id = targetUser.id;
  item.updated_at = new Date().toISOString();
  res.json({ livreur: enrichDriver(item), message: 'Compte associé.' });
});

// --- VEHICULES ---
api.get('/vehicules', (req, res) => {
  const list = filterByTenant(state.vehicules, getAuthUser(req)).map(enrichVehicle);
  res.json({ vehicules: list, items: list, total: list.length });
});

api.get('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  res.json(enrichVehicle(item));
});

api.post('/vehicules', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const created = enrichVehicle({
    ...payload,
    id: nextId(state.vehicules),
    statut: payload.statut || 'disponible',
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  });
  state.vehicules.unshift(created);
  res.status(201).json(created);
});

api.put('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  const idx = state.vehicules.findIndex((v) => v.id === item.id);
  const plate = payload.plaque_immatriculation ?? payload.immatriculation ?? item.plaque_immatriculation ?? item.immatriculation ?? '';
  const charge = payload.capacite_charge !== undefined ? payload.capacite_charge : (payload.capacite_kg !== undefined ? payload.capacite_kg : item.capacite_charge);
  const updated = enrichVehicle({
    ...item,
    ...payload,
    plaque_immatriculation: plate,
    immatriculation: plate,
    capacite_charge: charge,
    capacite_kg: charge,
    updated_at: new Date().toISOString(),
  });
  state.vehicules[idx] = updated;
  res.json(updated);
});

api.delete('/vehicules/:id', (req, res) => {
  const item = findScopedItem(state.vehicules, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Véhicule introuvable.' });
  const idx = state.vehicules.findIndex((v) => v.id === item.id);
  const [removed] = state.vehicules.splice(idx, 1);
  res.json({ deleted: true, item: removed });
});

// --- ITINERAIRES ---
api.get('/itineraires', (req, res) => {
  const list = filterByTenant(state.itineraires, getAuthUser(req)).map((it) =>
    enrichItinerary(it, state.livreurs, state.vehicules)
  );
  res.json({ itineraires: list, items: list, total: list.length });
});

api.get('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  res.json(enrichItinerary(item, state.livreurs, state.vehicules));
});

api.post('/itineraires', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const dateCheck = validateItineraryDates(payload.date_depart, payload.date_retour);
  if (!dateCheck.valid) return res.status(400).json({ message: dateCheck.message });
  const created = {
    ...payload,
    id: nextId(state.itineraires),
    statut: payload.statut || 'planifie',
    tenant_id: user?.tenant_id ?? 1,
    created_at: new Date().toISOString(),
  };
  state.itineraires.unshift(created);
  res.status(201).json(enrichItinerary(created, state.livreurs, state.vehicules));
});

api.put('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  const dateCheck = validateItineraryDates(payload.date_depart ?? item.date_depart, payload.date_retour ?? item.date_retour);
  if (!dateCheck.valid) return res.status(400).json({ message: dateCheck.message });
  const idx = state.itineraires.findIndex((it) => it.id === item.id);
  const updated = {
    ...item,
    ...payload,
    livreur_nom: undefined,
    vehicule_plaque: undefined,
    updated_at: new Date().toISOString(),
  };
  state.itineraires[idx] = updated;
  res.json(enrichItinerary(updated, state.livreurs, state.vehicules));
});

api.delete('/itineraires/:id', (req, res) => {
  const item = findScopedItem(state.itineraires, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Itinéraire introuvable.' });
  const idx = state.itineraires.findIndex((it) => it.id === item.id);
  const [removed] = state.itineraires.splice(idx, 1);
  res.json({ deleted: true, item: removed });
});

// --- LIVRAISONS (stats MUST come before /:id!) ---
api.get('/livraisons/stats', (req, res) => {
  const scopedDeliveries = filterByTenant(state.livraisons, getAuthUser(req));
  const scopedDrivers = filterByTenant(state.livreurs, getAuthUser(req));
  const scopedVehicles = filterByTenant(state.vehicules, getAuthUser(req));
  const scopedRoutes = filterByTenant(state.itineraires, getAuthUser(req));
  res.json({
    total: scopedDeliveries.length,
    en_cours: scopedDeliveries.filter((l) => isActiveDeliveryStatus(l.statut)).length,
    livrees: scopedDeliveries.filter((l) => l.statut === 'livree').length,
    livreurs_actifs: scopedDrivers.filter((d) => isActiveDriverStatus(d.statut)).length,
    vehicules_disponibles: scopedVehicles.filter((v) => v.statut === 'disponible').length,
    itineraires_en_cours: scopedRoutes.filter((it) => it.statut === 'en_cours').length,
  });
});

api.get('/livraisons', (req, res) => {
  const list = filterByTenant(state.livraisons, getAuthUser(req)).map((l) =>
    enrichDelivery(l, state.livreurs, state.vehicules, state.itineraires)
  );
  res.json({ livraisons: list, items: list, total: list.length });
});

api.get('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  res.json(enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires));
});

api.post('/livraisons', (req, res) => {
  const user = getAuthUser(req);
  const payload = sanitizeCrudPayload(req.body);
  const statut = normalizeDeliveryStatus(payload.statut || 'en_attente');
  const id = nextId(state.livraisons);
  const now = new Date().toISOString();
  const created: Record<string, any> = {
    ...payload,
    id,
    reference: payload.reference || `LIV-2026-${String(id).padStart(3, '0')}`,
    statut,
    suivis: [
      {
        id: 1,
        livraison_id: id,
        statut,
        commentaire: 'Livraison créée.',
        localisation_lat: null,
        localisation_lng: null,
        date_mise_a_jour: now,
      },
    ],
    tenant_id: user?.tenant_id ?? 1,
    created_at: now,
  };
  state.livraisons.unshift(created);
  res.status(201).json(enrichDelivery(created, state.livreurs, state.vehicules, state.itineraires));
});

api.put('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const payload = sanitizeCrudPayload(req.body);
  if (payload.statut !== undefined && !ALLOWED_DELIVERY_STATUSES.has(String(payload.statut).toLowerCase())) {
    return res.status(400).json({ message: 'Statut de livraison invalide.' });
  }
  const idx = state.livraisons.findIndex((l) => l.id === item.id);
  const updated = {
    ...item,
    ...payload,
    nom_destinataire: payload.nom_destinataire ?? payload.client_nom ?? item.nom_destinataire,
    client_nom: payload.nom_destinataire ?? payload.client_nom ?? item.client_nom,
    adresse_livraison: payload.adresse_livraison ?? payload.adresse ?? item.adresse_livraison,
    adresse: payload.adresse_livraison ?? payload.adresse ?? item.adresse,
    date_livraison_prevue: payload.date_livraison_prevue ?? payload.date_prevue ?? item.date_livraison_prevue,
    date_prevue: payload.date_livraison_prevue ?? payload.date_prevue ?? item.date_prevue,
    statut: payload.statut ? normalizeDeliveryStatus(payload.statut) : item.statut,
    updated_at: new Date().toISOString(),
  };
  state.livraisons[idx] = updated;
  res.json(enrichDelivery(updated, state.livreurs, state.vehicules, state.itineraires));
});

api.delete('/livraisons/:id', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const idx = state.livraisons.findIndex((l) => l.id === item.id);
  const [removed] = state.livraisons.splice(idx, 1);
  res.json({ deleted: true, item: removed });
});

api.get('/livraisons/:id/suivis', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const suivis = Array.isArray(item.suivis) ? item.suivis : [];
  res.json({ suivis, items: suivis });
});

api.post('/livraisons/:id/suivi', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const rawStatus = String(req.body?.statut || '').trim().toLowerCase();
  if (!ALLOWED_DELIVERY_STATUSES.has(rawStatus)) {
    return res.status(400).json({ message: 'Statut de suivi invalide.' });
  }
  const statut = normalizeDeliveryStatus(rawStatus);
  const lat = req.body?.localisation_lat !== null && req.body?.localisation_lat !== '' && req.body?.localisation_lat !== undefined
    ? Number(req.body.localisation_lat)
    : null;
  const lng = req.body?.localisation_lng !== null && req.body?.localisation_lng !== '' && req.body?.localisation_lng !== undefined
    ? Number(req.body.localisation_lng)
    : null;
  if ((lat !== null && Number.isNaN(lat)) || (lng !== null && Number.isNaN(lng))) {
    return res.status(400).json({ message: 'Coordonnées GPS invalides.' });
  }
  if (!Array.isArray(item.suivis)) item.suivis = [];
  const entry = {
    id: nextId(item.suivis),
    livraison_id: item.id,
    statut,
    commentaire: String(req.body?.commentaire || '').trim().slice(0, 500),
    localisation_lat: lat,
    localisation_lng: lng,
    date_mise_a_jour: new Date().toISOString(),
  };
  item.suivis.push(entry);
  item.statut = statut;
  item.updated_at = entry.date_mise_a_jour;
  res.status(201).json({
    suivi: entry,
    livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires),
  });
});

api.post('/livraisons/:id/avancer', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const next = nextDeliveryStatus(item.statut);
  if (!next) {
    return res.status(409).json({ message: 'Cette livraison ne peut plus avancer de statut.' });
  }
  if (!Array.isArray(item.suivis)) item.suivis = [];
  const now = new Date().toISOString();
  const entry = {
    id: nextId(item.suivis),
    livraison_id: item.id,
    statut: next,
    commentaire: `Statut avancé vers « ${next} ».`,
    localisation_lat: null,
    localisation_lng: null,
    date_mise_a_jour: now,
  };
  item.suivis.push(entry);
  item.statut = next;
  item.updated_at = now;
  res.json({
    livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires),
    suivi: entry,
  });
});

api.post('/livraisons/:id/statut', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  const rawStatus = String(req.body?.statut || '').trim().toLowerCase();
  if (!ALLOWED_DELIVERY_STATUSES.has(rawStatus)) {
    return res.status(400).json({ message: 'Statut de livraison invalide.' });
  }
  const statut = normalizeDeliveryStatus(rawStatus);
  item.statut = statut;
  item.updated_at = new Date().toISOString();
  res.json({ livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires) });
});

api.post('/livraisons/:id/assigner', (req, res) => {
  const item = findScopedItem(state.livraisons, req.params.id, getAuthUser(req));
  if (!item) return res.status(404).json({ message: 'Livraison introuvable.' });
  if (req.body?.livreur_id !== undefined) item.livreur_id = req.body.livreur_id ? Number(req.body.livreur_id) : null;
  if (req.body?.vehicule_id !== undefined) item.vehicule_id = req.body.vehicule_id ? Number(req.body.vehicule_id) : null;
  if (req.body?.itineraire_id !== undefined) item.itineraire_id = req.body.itineraire_id ? Number(req.body.itineraire_id) : null;
  item.updated_at = new Date().toISOString();
  res.json({ livraison: enrichDelivery(item, state.livreurs, state.vehicules, state.itineraires) });
});
mountCrud('/employes', 'employes', 'employes', () => ({ statut: 'actif', tenant_id: 1 }));
mountCrud('/presences', 'presences', 'presences', () => ({ tenant_id: 1 }));
mountCrud('/conges', 'conges', 'conges', () => ({ statut: 'en_attente', tenant_id: 1 }));
mountCrud('/salaires', 'salaires', 'salaires', () => ({ tenant_id: 1 }));
mountCrud('/primes', 'primes', 'primes', () => ({ tenant_id: 1 }));
mountCrud('/stagiaires', 'stagiaires', 'stagiaires', () => ({ tenant_id: 1 }));
mountCrud('/comptes', 'comptes', 'comptes', () => ({ solde: 0, tenant_id: 1 }));

api.get('/ecritures/journal', (_req, res) => {
  let running = 0;
  let totalDebit = 0;
  let totalCredit = 0;
  const comptesMap = new Map<string, { compte_id: number; numero: string; nom: string; debit: number; credit: number; solde: number }>();
  for (const c of state.comptes) {
    const num = String(c.numero || c.code || c.id);
    comptesMap.set(num, {
      compte_id: Number(c.id),
      numero: num,
      nom: c.nom || c.libelle || `Compte ${num}`,
      debit: 0,
      credit: 0,
      solde: 0,
    });
  }
  const ecritures = state.ecritures.map((ec, idx) => {
    const debit = Number(ec.montant_debit ?? ec.montant ?? 0);
    const credit = Number(ec.montant_credit ?? ec.montant ?? 0);
    totalDebit += debit;
    totalCredit += credit;
    running += debit - credit;
    const compteNum = String(ec.compte_numero || ec.compte_debit || '512');
    const entry = comptesMap.get(compteNum);
    if (entry) {
      entry.debit += debit;
      entry.credit += credit;
      entry.solde = entry.debit - entry.credit;
    }
    return {
      ...ec,
      id: ec.id ?? idx + 1,
      compte_numero: compteNum,
      compte_nom: entry?.nom || ec.compte_nom || compteNum,
      montant_debit: debit,
      montant_credit: credit,
      statut: ec.statut || 'validee',
      solde_courant: running,
    };
  });
  res.json({
    total_debit: totalDebit,
    total_credit: totalCredit,
    ecritures,
    comptes_resume: Array.from(comptesMap.values()),
  });
});

api.post('/ecritures/:id/valider', (req, res) => {
  const item = state.ecritures.find((e) => String(e.id) === req.params.id);
  if (!item) return res.status(404).json({ message: 'Écriture introuvable.' });
  item.statut = 'validee';
  res.json({ ecriture: item });
});

mountCrud('/ecritures', 'ecritures', 'ecritures', () => ({ date: new Date().toISOString(), tenant_id: 1 }));

api.get('/tresorerie/solde', (_req, res) => {
  let totalEntrees = 0;
  let totalSorties = 0;
  for (const t of state.tresorerie) {
    const m = Number(t.montant) || 0;
    if (t.type_operation === 'sortie') totalSorties += m;
    else totalEntrees += m;
  }
  const baseSolde = state.comptes
    .filter((c) => String(c.classe) === '5')
    .reduce((sum, c) => sum + (Number(c.solde) || 0), 0);
  res.json({
    solde: baseSolde + totalEntrees - totalSorties,
    total_entrees: totalEntrees,
    total_sorties: totalSorties,
  });
});

mountCrud('/tresorerie', 'tresorerie', 'tresorerie', () => ({ tenant_id: 1 }));

api.get('/resultats', (_req, res) => {
  const details = state.comptes
    .filter((c) => c.type === 'produit' || c.type === 'charge' || c.type_compte === 'produit' || c.type_compte === 'charge')
    .map((c) => ({
      compte_id: Number(c.id),
      numero: String(c.numero || c.code || c.id),
      nom: c.nom || c.libelle || '',
      type_compte: c.type_compte || c.type,
      montant: Number(c.solde) || 0,
    }));
  const totalProduits = details.filter((d) => d.type_compte === 'produit').reduce((s, d) => s + d.montant, 0);
  const totalCharges = details.filter((d) => d.type_compte === 'charge').reduce((s, d) => s + d.montant, 0);
  const periode = new Date().toISOString().slice(0, 7);
  res.json({
    total_produits: totalProduits,
    total_charges: totalCharges,
    resultat_net: totalProduits - totalCharges,
    par_periode: [{ periode, produits: totalProduits, charges: totalCharges, resultat: totalProduits - totalCharges }],
    details,
  });
});

mountCrud('/commandes-achat', 'commandesAchat', 'commandes', () => ({ statut: 'brouillon', tenant_id: 1 }));
mountCrud('/receptions', 'receptions', 'receptions', () => ({ tenant_id: 1 }));
mountCrud('/devis', 'devis', 'devis', () => ({ statut: 'brouillon', tenant_id: 1 }));
mountCrud('/bons-livraison', 'bonsLivraison', 'bons_livraison', () => ({ tenant_id: 1 }));
mountCrud('/avoirs', 'avoirs', 'avoirs', () => ({ tenant_id: 1 }));
mountCrud('/documents', 'documents', 'documents', () => ({ tenant_id: 1 }));
mountCrud('/modeles-documents', 'modelesDocuments', 'modeles', () => ({ tenant_id: 1 }));

api.get('/roles/presets', (_req, res) => {
  const permIdByCode = new Map(ALL_PERMISSIONS.map((code, i) => [code, i + 1]));
  const resolveIds = (patterns: string[]) => {
    if (patterns.includes('*')) return ALL_PERMISSIONS.map((_, i) => i + 1);
    const ids = new Set<number>();
    for (const pattern of patterns) {
      if (pattern.endsWith('.*')) {
        const prefix = pattern.slice(0, -1);
        for (const [code, id] of permIdByCode.entries()) {
          if (code.startsWith(prefix)) ids.add(id);
        }
      } else {
        const id = permIdByCode.get(pattern);
        if (id) ids.add(id);
      }
    }
    return Array.from(ids);
  };
  res.json({
    presets: state.roles.map((r) => ({
      name: r.name,
      label: r.label || r.name,
      description: r.description || '',
      permission_ids: resolveIds(Array.isArray(r.permissions) ? r.permissions : []),
    })),
  });
});

mountCrud('/roles', 'roles', 'roles', () => ({ permissions: [], tenant_id: 1 }));
const handleReadAllNotifications = (_req: Request, res: Response) => {
  for (const n of state.notifications) {
    n.read = true;
    n.read_at = new Date().toISOString();
  }
  res.json({ ok: true });
};

const handleReadNotification = (req: Request, res: Response) => {
  const notif = state.notifications.find((n) => String(n.id) === req.params.id);
  if (notif) {
    notif.read = true;
    notif.read_at = new Date().toISOString();
  }
  res.json({ ok: true });
};

api.put('/notifications/read-all', handleReadAllNotifications);
api.patch('/notifications/read-all', handleReadAllNotifications);
api.get('/notifications/:id/read', handleReadNotification);
api.put('/notifications/:id/read', handleReadNotification);
api.patch('/notifications/:id/read', handleReadNotification);

mountCrud('/notifications', 'notifications', 'notifications', () => ({ read: false, is_active: true }));

api.get('/entrepots/stocks', (_req, res) => {
  const stocks = state.products.map((p) => ({
    id: p.id,
    produit_id: p.id,
    produit_nom: p.nom,
    reference: p.reference,
    entrepot_id: 1,
    entrepot_nom: 'Entrepôt Central Tanjombato',
    quantite: p.quantite_stock,
    seuil_alerte: p.seuil_alerte,
    unite: p.unite,
  }));
  res.json({ stocks, items: stocks });
});

api.get('/entrepots/:id/stocks', (req, res) => {
  const stocks = state.products.map((p) => ({
    id: p.id,
    produit_id: p.id,
    produit_nom: p.nom,
    reference: p.reference,
    entrepot_id: Number(req.params.id),
    quantite: p.quantite_stock,
    seuil_alerte: p.seuil_alerte,
  }));
  res.json({ stocks });
});

api.get('/permissions', (_req, res) => {
  res.json({
    permissions: ALL_PERMISSIONS.map((code, i) => ({
      id: i + 1,
      code,
      name: code,
      module: code.split('.')[0],
    })),
  });
});

api.get('/users', (_req, res) => {
  res.json({ users: state.users.map(sanitizeUser) });
});

api.post('/users', (req, res) => {
  const body = req.body || {};
  const email = String(body.email || `user${Date.now()}@mihaja.mg`).trim().toLowerCase();
  const tempPassword = String(body.password || crypto.randomBytes(6).toString('hex'));
  const authUser = (req as Request & { authUser?: UserRecord }).authUser;
  const user: UserRecord = {
    id: nextId(state.users),
    email,
    username: email,
    password: hashPassword(tempPassword),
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
  res.status(201).json({
    ...sanitizeUser(user),
    ...(body.password ? {} : { temporary_password: tempPassword }),
  });
});

api.get('/me/vitrine', (_req, res) => {
  res.json({ tenant: state.tenants[0], vitrine_active: true });
});

api.get('/me/papi-settings', (_req, res) => {
  res.json({ enabled: false, mode: 'test', providers: ['mvola', 'orange_money', 'airtel_money'] });
});



// ======================================================
// SUPER ADMIN (strictly gated)
// ======================================================
api.get('/super-admin/dashboard', requireSuperAdmin, (_req, res) => {
  res.json({
    tenants: state.tenants.length,
    users: state.users.length,
    products: state.products.length,
    orders: state.orders.length,
    revenue: state.sales.reduce((sum, s) => sum + Number(s.montant_ttc || 0), 0),
  });
});

api.get('/super-admin/tenants', requireSuperAdmin, (_req, res) => res.json({ tenants: state.tenants }));
api.get('/super-admin/users', requireSuperAdmin, (_req, res) => res.json({ users: state.users.map(sanitizeUser) }));
api.get('/super-admin/plans', requireSuperAdmin, (_req, res) => res.json({ plans: state.plans }));
api.get('/super-admin/audit', requireSuperAdmin, (_req, res) => res.json({ logs: [] }));

// ======================================================
// DESK / PREFERENCES / SYNC STUBS
// ======================================================
api.get('/desk/events', (_req, res) => res.json({ events: [] }));
api.get('/desk/favorites', (_req, res) => res.json({ favorites: state.favorites }));
api.get('/desk/sync/status', (_req, res) => res.json({ online: true, last_synced_at: new Date().toISOString() }));
api.get('/desk/sync/pull', (_req, res) => res.json({ changes: [], cursor: Date.now() }));
api.post('/desk/sync/mutations', (_req, res) => res.json({ applied: true, conflicts: [] }));

// ======================================================
// ANALYTICS / AI ENDPOINTS (data-driven from in-memory store)
// ======================================================
api.get('/ai/health', (_req, res) => res.json({ status: 'ok', trained: true }));
api.get('/ai/insights', (_req, res) => {
  const low = state.products.filter((p) => p.quantite_stock <= p.seuil_alerte);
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
api.get('/ai/quick/low-stock', (_req, res) => {
  res.json({ items: state.products.filter((p) => p.quantite_stock <= p.seuil_alerte) });
});
api.get('/ai/quick/top-products', (_req, res) => {
  res.json({ items: state.products.slice(0, 5) });
});
api.get('/ai/quick/pending-invoices', (_req, res) => {
  res.json({ items: state.invoices.filter((i) => i.statut !== 'payee') });
});
api.get('/ai/quick/stock-health', (_req, res) => {
  const total = state.products.length;
  const healthy = state.products.filter((p) => p.quantite_stock > p.seuil_alerte).length;
  res.json({ score: total ? Math.round((healthy / total) * 100) : 100, healthy, total });
});
api.get('/ai/quick/customer-debts', (_req, res) => {
  res.json({ items: state.invoices.filter((i) => i.statut !== 'payee') });
});
api.get('/ai/quick/supplier-price-changes', (_req, res) => res.json({ items: [] }));
api.get('/ai/stock-ruptures', (_req, res) => {
  res.json({ ruptures: state.products.filter((p) => p.quantite_stock <= p.seuil_alerte) });
});
api.get('/ai/anomalies', (_req, res) => res.json({ anomalies: [] }));
api.get('/ai/recommendations', (_req, res) => res.json({ recommendations: [] }));
api.get('/ai/previsions', (_req, res) => res.json({ previsions: [] }));
api.get('/ai/predictions/demand', (_req, res) => res.json({ predictions: [] }));
api.get('/ai/analytics/:section', (_req, res) => res.json({ data: [], summary: {} }));
api.post('/ai/chat', (req, res) => {
  const question = String(req.body?.message || req.body?.prompt || '').trim();
  const metrics = computeDashboardMetrics({
    products: state.products,
    clients: state.clients as Array<{ id: number; nom: string; total_achats?: number }>,
    sales: state.sales as Array<{ id: number; date?: string; created_at?: string; montant_ttc?: number; total?: number; statut?: string }>,
    invoices: state.invoices as Array<{ id: number; statut?: string; montant_ttc?: number; montant_paye?: number }>,
  });
  res.json({
    reply: `Résumé actuel (${question || 'aperçu'}) : ${metrics.revenue.toLocaleString('fr-MG')} Ar de chiffre d’affaires, ${metrics.products} produits suivis, ${metrics.clients} clients et ${metrics.stockAlerts} alerte(s) de stock.`,
    response: `Résumé actuel : ${metrics.revenue.toLocaleString('fr-MG')} Ar de chiffre d’affaires et ${metrics.stockAlerts} alerte(s) de stock.`,
  });
});

// Fallback for unmapped API endpoints
api.use((_req, res) => {
  res.json({ items: [], data: [] });
});

app.use('/api/v1', api);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SITE Market / ERP Pro running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
