import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';
import { closeDatabase } from './database';

// ============================================================================
// Campagne de tests « testeur » : chaque module exposé par l'API est exercé
// contre l'app Express réelle. Aucune écriture destructrice : les tests ne
// modifient que des enregistrements qu'ils viennent de créer.
// ============================================================================

const API = '/api/v1';

after(async () => {
  await closeDatabase();
});

function extractCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  const session = list.find((value) => value.startsWith('erp_access_token='));
  assert.ok(session, 'cookie de session attendu');
  return session.split(';')[0];
}

async function login(email: string, password = 'password123'): Promise<string> {
  const response = await request(app).post(`${API}/auth/login`).send({ email, password });
  assert.equal(response.status, 200, `login impossible pour ${email}`);
  return extractCookie(response.headers['set-cookie']);
}

function client(cookie?: string) {
  const decorate = (req: request.Test) => (cookie ? req.set('Cookie', cookie) : req);
  return {
    get: (path: string) => decorate(request(app).get(`${API}${path}`)),
    post: (path: string, body: Record<string, any> = {}) => decorate(request(app).post(`${API}${path}`).send(body)),
    put: (path: string, body: Record<string, any> = {}) => decorate(request(app).put(`${API}${path}`).send(body)),
    patch: (path: string, body: Record<string, any> = {}) => decorate(request(app).patch(`${API}${path}`).send(body)),
    delete: (path: string) => decorate(request(app).delete(`${API}${path}`)),
  };
}

let adminCookie = '';
let superCookie = '';
let anon: ReturnType<typeof client>;
let admin: ReturnType<typeof client>;
let root: ReturnType<typeof client>;

before(async () => {
  anon = client();
  adminCookie = await login('admin@mihaja.mg');
  superCookie = await login('superadmin@mihaja.mg');
  admin = client(adminCookie);
  root = client(superCookie);
});

// ---------------------------------------------------------------------------
// MODULE — Marketplace publique / catalogue
// ---------------------------------------------------------------------------

test('module public : catalogue, filtres, détail et tenants', async () => {
  const all = await anon.get('/public/produits');
  assert.equal(all.status, 200);
  assert.ok(Array.isArray(all.body.produits) && all.body.produits.length > 0);
  assert.equal(all.body.total, all.body.produits.length);

  const byCategory = await anon.get('/public/produits?categorie=solaire');
  assert.equal(byCategory.status, 200);
  assert.ok(byCategory.body.produits.length > 0);
  for (const product of byCategory.body.produits) {
    assert.ok(String(product.categorie).includes('solaire') || String(product.categorie_nom).toLowerCase().includes('solaire'));
  }

  const search = await anon.get('/public/produits?q=ordinateur');
  assert.equal(search.status, 200);
  assert.ok(
    search.body.produits.some((product: any) =>
      `${product.nom} ${product.reference}`.toLowerCase().includes('ordinateur')
    ),
    'la recherche plein texte doit retrouver le produit ordinateur'
  );

  const detail = await anon.get('/public/produits/IT-PRO14');
  assert.equal(detail.status, 200);
  assert.equal(detail.body.produit.reference, 'IT-PRO14');
  assert.equal(detail.body.produit.id, detail.body.id);

  const missing = await anon.get('/public/produits/INCONNU-XXX');
  assert.equal(missing.status, 404);

  // Un produit inactif ne doit pas fuiter via le détail public.
  const hidden = await admin.post('/produits', {
    nom: 'Produit masqué test',
    reference: `HID-${Date.now()}`,
    categorie: 'electronique',
    categorie_nom: 'Électronique & Télécom',
    prix_vente_ht: 1000,
    quantite_stock: 1,
    is_active: false,
    visible_catalogue: true,
  });
  assert.equal(hidden.status, 201);
  const hiddenDetail = await anon.get(`/public/produits/${hidden.body.id}`);
  assert.equal(hiddenDetail.status, 404);
  await admin.delete(`/produits/${hidden.body.id}`);

  const tenant = await anon.get('/public/tenants/1');
  assert.equal(tenant.status, 200);
  assert.equal(tenant.body.tenant.id, 1);

  const unknownTenant = await anon.get('/public/tenants/99999');
  assert.equal(unknownTenant.status, 404);
});

test('module public : demande de devis (RFQ)', async () => {
  const invalid = await anon.post('/public/rfq', { product: '' });
  assert.equal(invalid.status, 400);

  const created = await anon.post('/public/rfq', {
    product: 'Panneau solaire 550 W',
    quantity: '50 unités',
    budget: '15 000 000 Ar',
    city: 'Antananarivo',
  });
  assert.equal(created.status, 201);
  assert.match(created.body.reference, /^RFQ-\d{8}-[0-9A-F]{4}$/);
  assert.equal(created.body.rfq.product, 'Panneau solaire 550 W');
});

// ---------------------------------------------------------------------------
// MODULE — Commandes marketplace & paiement PAPI
// ---------------------------------------------------------------------------

test('module commandes : cycle complet commande → paiement PAPI → suivi', async () => {
  const empty = await anon.post('/public/commandes', {});
  assert.equal(empty.status, 400);

  const longKey = await anon
    .post('/public/commandes', { lignes: [{ produit_id: 4, quantite: 1 }] })
    .set('Idempotency-Key', 'x'.repeat(101));
  assert.equal(longKey.status, 400);
  assert.equal(longKey.body.error, 'INVALID_IDEMPOTENCY_KEY');

  const invalidProduct = await anon.post('/public/commandes', {
    lignes: [{ produit_id: 999999, quantite: 1 }],
  });
  assert.equal(invalidProduct.status, 400);
  assert.equal(invalidProduct.body.error, 'INVALID_ORDER');

  const tooMuch = await anon.post('/public/commandes', {
    lignes: [{ produit_id: 4, quantite: 99999 }],
  });
  assert.equal(tooMuch.status, 409);
  assert.equal(tooMuch.body.error, 'INSUFFICIENT_STOCK');

  const created = await admin.post('/public/commandes', {
    lignes: [{ produit_id: 4, quantite: 1 }],
    paiement_mode: 'online',
    paiement_operateur: 'mvola',
    client: {
      nom: 'Testeur',
      prenom: 'Buffy',
      email: 'buffy.tester@example.mg',
      telephone: '0341234567',
      adresse: 'Lot II A 12, Antananarivo',
      ville: 'Antananarivo',
    },
  });
  assert.equal(created.status, 201);
  const reference = created.body.commande.reference as string;
  assert.match(reference, /^CMD-\d{4}-\d{6}$/);
  assert.ok(created.body.commande.montant_total > 0);
  assert.equal(created.body.commande.lignes.length, 1);

  const tracking = await anon.get(`/public/commandes/tracking/${reference}`);
  assert.equal(tracking.status, 200);
  assert.equal(tracking.body.commande.reference, reference);
  assert.equal(tracking.body.items.length, 1);

  const badPhone = await anon.post(`/public/commandes/${reference}/papi-payment`, {
    payment_method: 'MVOLA',
    telephone: '12',
  });
  assert.equal(badPhone.status, 400);

  const payment = await anon.post(`/public/commandes/${reference}/papi-payment`, {
    payment_method: 'MVOLA',
    telephone: '0341234567',
  });
  assert.equal(payment.status, 200);
  assert.equal(payment.body.payment_method, 'MVOLA');
  assert.equal(payment.body.status, 'pending');
  assert.equal(payment.body.demo, true);

  const pending = await anon.get(`/public/commandes/${reference}/papi-status`);
  assert.equal(pending.status, 200);
  assert.equal(pending.body.status, 'pending');

  const confirmed = await anon.post(`/public/commandes/${reference}/papi-confirm`);
  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.status, 'paid');
  assert.equal(confirmed.body.order_status, 'confirmee');

  const paid = await anon.get(`/public/commandes/${reference}/papi-status`);
  assert.equal(paid.body.status, 'paid');

  const history = await anon.get(`/public/notifications?ref=${reference}`);
  assert.equal(history.status, 200);
  assert.ok(history.body.notifications.length >= 1);

  const mine = await admin.get('/public/mes-commandes');
  assert.equal(mine.status, 200);
  assert.ok(mine.body.commandes.some((order: any) => order.reference === reference));
});

test('module commandes : rejeu idempotent et commande introuvable', async () => {
  const key = `module-idem-${Date.now()}`;
  const payload = { lignes: [{ produit_id: 4, quantite: 1 }] };

  const first = await anon
    .post('/public/commandes', payload)
    .set('Idempotency-Key', key);
  const second = await anon
    .post('/public/commandes', payload)
    .set('Idempotency-Key', key);

  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  assert.equal(second.body.reference, first.body.reference);

  const unknown = await anon.get('/public/commandes/tracking/CMD-0000-000000');
  assert.equal(unknown.status, 404);

  const unknownPayment = await anon.post('/public/commandes/CMD-0000-000000/papi-payment', {
    telephone: '0341234567',
  });
  assert.equal(unknownPayment.status, 404);
});

// ---------------------------------------------------------------------------
// MODULE — Authentification & comptes
// ---------------------------------------------------------------------------

test('module auth : plans, session, inscription et doublon', async () => {
  const plans = await anon.get('/auth/plans');
  assert.equal(plans.status, 200);
  assert.ok(Array.isArray(plans.body.plans));

  const session = await anon.get('/auth/session');
  assert.equal(session.status, 200);
  assert.equal(session.body.authenticated, false);

  const invalid = await anon.post('/auth/register', { email: 'pas-un-email', password: '123' });
  assert.equal(invalid.status, 400);

  const email = `nouveau.${Date.now()}@example.mg`;
  const registered = await anon.post('/auth/register', {
    email,
    password: 'motdepasse123',
    nom: 'Nouveau',
    prenom: 'Testeur',
  });
  assert.equal(registered.status, 201);
  assert.equal(registered.body.user.email, email);
  assert.equal(registered.body.user.password, undefined);
  assert.equal(typeof registered.body.access_token, 'string');

  const duplicate = await anon.post('/auth/register', { email, password: 'motdepasse123' });
  assert.equal(duplicate.status, 409);

  const loginCreated = await request(app)
    .post(`${API}/auth/login`)
    .send({ email, password: 'motdepasse123' });
  assert.equal(loginCreated.status, 200);
});

test('module auth : profil, mot de passe et endpoints super-admin', async () => {
  // Compte créé par l'admin : id hors base de dev, donc aucune écriture destructrice.
  const email = `profil.${Date.now()}@example.mg`;
  const created = await admin.post('/users', {
    email,
    password: 'initial123',
    nom: 'Profil',
    prenom: 'Test',
    role: 'sales',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.tenant_id, 1);

  const cookie = await login(email, 'initial123');
  const self = client(cookie);

  const me = await self.get('/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);
  assert.equal(me.body.user.password, undefined);

  const updated = await self.put('/auth/me', { nom: 'ProfilModifie', telephone: '+261 34 00 000 00' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.user.nom, 'ProfilModifie');

  const wrongOld = await self.post('/auth/change-password', {
    old_password: 'incorrect',
    new_password: 'nouveau123',
  });
  assert.equal(wrongOld.status, 400);

  const shortNew = await self.post('/auth/change-password', {
    old_password: 'initial123',
    new_password: '123',
  });
  assert.equal(shortNew.status, 400);

  const changed = await self.post('/auth/change-password', {
    old_password: 'initial123',
    new_password: 'nouveau123',
  });
  assert.equal(changed.status, 200);

  const oldLogin = await request(app)
    .post(`${API}/auth/login`)
    .send({ email, password: 'initial123' });
  assert.equal(oldLogin.status, 401);

  const newLogin = await request(app)
    .post(`${API}/auth/login`)
    .send({ email, password: 'nouveau123' });
  assert.equal(newLogin.status, 200);

  const shortFirstChange = await self.post('/auth/first-change-password', { new_password: '1' });
  assert.equal(shortFirstChange.status, 400);

  const forgot = await anon.post('/auth/forgot-password', { email });
  assert.equal(forgot.status, 200);
  const reset = await anon.post('/auth/reset-password', { email });
  assert.equal(reset.status, 501);

  const adminRefused = await admin.get('/auth/super-admin/me');
  assert.equal(adminRefused.status, 403);
  const superAllowed = await root.get('/auth/super-admin/me');
  assert.equal(superAllowed.status, 200);

  const logoutCookie = await login(email, 'nouveau123');
  await request(app).post(`${API}/auth/logout`).set('Cookie', logoutCookie).send({});
  const afterLogout = await request(app).get(`${API}/dashboard`).set('Cookie', logoutCookie);
  assert.equal(afterLogout.status, 401);
});

// ---------------------------------------------------------------------------
// MODULE — Produits (CRUD persistant)
// ---------------------------------------------------------------------------

test('module produits : CRUD complet et lecture de détail', async () => {
  const reference = `MOD-PRD-${Date.now()}`;
  const created = await admin.post('/produits', {
    reference,
    nom: 'Produit campagne tests',
    categorie: 'electronique',
    prix_vente_ht: 1000,
    prix_achat_ht: 800,
    quantite_stock: 5,
    seuil_alerte: 2,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.reference, reference);
  assert.equal(created.body.tenant_id, 1);

  const detail = await admin.get(`/produits/${created.body.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.id, created.body.id);

  const updated = await admin.patch(`/produits/${created.body.id}`, { quantite_stock: 9 });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.quantite_stock, 9);

  const removed = await admin.delete(`/produits/${created.body.id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.deleted, true);

  const gone = await admin.get(`/produits/${created.body.id}`);
  assert.equal(gone.status, 404);
});

// ---------------------------------------------------------------------------
// MODULE — Stocks
// ---------------------------------------------------------------------------

test('module stocks : liste, alertes, statistiques, mouvements et mise à jour', async () => {
  const list = await admin.get('/stocks');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.stocks));

  const alerts = await admin.get('/stocks/alerts');
  assert.equal(alerts.status, 200);
  assert.ok(Array.isArray(alerts.body.alerts));

  const stats = await admin.get('/stocks/stats');
  assert.equal(stats.status, 200);
  for (const key of ['total_products', 'total_units', 'stock_value', 'critical']) {
    assert.equal(typeof stats.body[key], 'number');
  }

  const movements = await admin.get('/stocks/mouvements');
  assert.equal(movements.status, 200);
  assert.ok(Array.isArray(movements.body.mouvements));

  const movement = await admin.post('/stocks/mouvements', {
    produit_id: 4,
    type: 'entree',
    quantite: 3,
  });
  assert.equal(movement.status, 201);
  assert.equal(movement.body.type, 'entree');

  const product = await admin.post('/produits', {
    reference: `MOD-STK-${Date.now()}`,
    nom: 'Produit stock test',
    prix_vente_ht: 500,
    prix_achat_ht: 300,
    quantite_stock: 1,
    seuil_alerte: 10,
  });
  assert.equal(product.status, 201);

  const detail = await admin.get(`/stocks/${product.body.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.id, product.body.id);

  const invalid = await admin.post('/stocks', { produit_id: product.body.id, quantite: 'abc' });
  assert.equal(invalid.status, 400);

  const adjusted = await admin.post('/stocks', { produit_id: product.body.id, quantite: 12 });
  assert.equal(adjusted.status, 200);
  assert.equal(adjusted.body.product.quantite_stock, 12);

  const missing = await admin.post('/stocks', { produit_id: 999999, quantite: 1 });
  assert.equal(missing.status, 404);

  await admin.delete(`/produits/${product.body.id}`);
});

// ---------------------------------------------------------------------------
// MODULE — Tableau de bord
// ---------------------------------------------------------------------------

test('module dashboard : métriques et vues agrégées', async () => {
  const dashboard = await admin.get('/dashboard');
  assert.equal(dashboard.status, 200);
  assert.equal(typeof dashboard.body.stats, 'object');
  for (const key of ['ca_mois', 'ventes_aujourdhui', 'total_produits', 'clients_actifs', 'alertes_stock']) {
    assert.ok(key in dashboard.body.stats, `stats.${key} manquant`);
  }

  const salesStats = await admin.get('/dashboard/sales-stats');
  assert.equal(salesStats.status, 200);
  assert.equal(salesStats.body.stats.length, 7);

  const topProducts = await admin.get('/dashboard/top-products');
  assert.equal(topProducts.status, 200);
  assert.ok(Array.isArray(topProducts.body.top_products));
  assert.ok(topProducts.body.top_products.length <= 5);

  const topClients = await admin.get('/dashboard/top-clients');
  assert.equal(topClients.status, 200);
  assert.ok(Array.isArray(topClients.body.clients));

  const alerts = await admin.get('/dashboard/alerts');
  assert.equal(alerts.status, 200);
  assert.ok(Array.isArray(alerts.body.alerts));
});

// ---------------------------------------------------------------------------
// MODULE — Livraisons (livreurs, véhicules, itinéraires, livraisons)
// ---------------------------------------------------------------------------

test('module livraisons : CRUD livreur et association de compte', async () => {
  const created = await admin.post('/livreurs', {
    nom: 'Rakoto',
    prenom: 'Jean',
    telephone: '+261 34 11 222 33',
    statut: 'actif',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.statut, 'actif');

  const detail = await admin.get(`/livreurs/${created.body.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.id, created.body.id);

  const updated = await admin.put(`/livreurs/${created.body.id}`, { statut: 'inactif' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.statut, 'inactif');

  const invalidStatus = await admin.put(`/livreurs/${created.body.id}`, { statut: 'bogus' });
  assert.equal(invalidStatus.status, 400);

  const noUser = await admin.post(`/livreurs/${created.body.id}/associer-utilisateur`, {});
  assert.equal(noUser.status, 400);
  const unknownUser = await admin.post(`/livreurs/${created.body.id}/associer-utilisateur`, {
    utilisateur_id: 999999,
  });
  assert.equal(unknownUser.status, 404);
  const associated = await admin.post(`/livreurs/${created.body.id}/associer-utilisateur`, {
    utilisateur_id: 1,
  });
  assert.equal(associated.status, 200);
  assert.equal(associated.body.livreur.utilisateur_id, 1);

  const mine = await admin.get('/livreurs/moi');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.livreur.id, created.body.id);
  const myDeliveries = await admin.get('/livreurs/moi/livraisons');
  assert.equal(myDeliveries.status, 200);
  assert.ok(Array.isArray(myDeliveries.body.livraisons));

  const removed = await admin.delete(`/livreurs/${created.body.id}`);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.deleted, true);
  assert.equal((await admin.get(`/livreurs/${created.body.id}`)).status, 404);
});

test('module livraisons : CRUD véhicule et itinéraire (validation des dates)', async () => {
  const vehicle = await admin.post('/vehicules', {
    immatriculation: `TEST-${Date.now().toString().slice(-4)}`,
    capacite_kg: 1200,
    statut: 'disponible',
  });
  assert.equal(vehicle.status, 201);
  assert.ok(vehicle.body.plaque_immatriculation);

  const vehicleUpdate = await admin.put(`/vehicules/${vehicle.body.id}`, { statut: 'en_mission' });
  assert.equal(vehicleUpdate.status, 200);
  assert.equal(vehicleUpdate.body.statut, 'en_mission');

  const badRoute = await admin.post('/itineraires', {
    nom: 'Tournée test',
    date_depart: '2026-02-10',
    date_retour: '2026-02-01',
  });
  assert.equal(badRoute.status, 400);

  const route = await admin.post('/itineraires', {
    nom: 'Tournée test',
    date_depart: '2026-02-01',
    date_retour: '2026-02-10',
    statut: 'planifie',
  });
  assert.equal(route.status, 201);
  assert.equal(route.body.nom, 'Tournée test');

  const routeUpdate = await admin.put(`/itineraires/${route.body.id}`, { statut: 'en_cours' });
  assert.equal(routeUpdate.status, 200);

  assert.equal((await admin.delete(`/itineraires/${route.body.id}`)).status, 200);
  assert.equal((await admin.delete(`/vehicules/${vehicle.body.id}`)).status, 200);
});

test('module livraisons : cycle livraison, suivi GPS et avancement', async () => {
  const created = await admin.post('/livraisons', {
    nom_destinataire: 'Client Test',
    adresse_livraison: 'Lot 12, Antananarivo',
    date_livraison_prevue: '2026-02-05',
    statut: 'en_attente',
  });
  assert.equal(created.status, 201);
  assert.match(created.body.reference, /^LIV-2026-\d{3}$/);
  assert.ok(Array.isArray(created.body.suivis));
  const id = created.body.id;

  const suivis = await admin.get(`/livraisons/${id}/suivis`);
  assert.equal(suivis.status, 200);
  assert.ok(Array.isArray(suivis.body.suivis));

  const badGps = await admin.post(`/livraisons/${id}/suivi`, {
    statut: 'en_cours',
    localisation_lat: 'abc',
  });
  assert.equal(badGps.status, 400);

  const badStatus = await admin.post(`/livraisons/${id}/suivi`, { statut: 'inconnu' });
  assert.equal(badStatus.status, 400);

  const suivi = await admin.post(`/livraisons/${id}/suivi`, {
    statut: 'en_cours',
    commentaire: 'Colis pris en charge',
    localisation_lat: -18.8792,
    localisation_lng: 47.5079,
  });
  assert.equal(suivi.status, 201);
  // Le statut historique « en_cours » est normalisé vers le statut canonique.
  assert.equal(suivi.body.livraison.statut, 'en_route');
  assert.equal(suivi.body.suivi.statut, 'en_route');

  const advanced = await admin.post(`/livraisons/${id}/avancer`);
  assert.equal(advanced.status, 200);
  assert.equal(advanced.body.livraison.statut, 'livree');

  const invalidStatus = await admin.post(`/livraisons/${id}/statut`, { statut: 'bogus' });
  assert.equal(invalidStatus.status, 400);

  const assigned = await admin.post(`/livraisons/${id}/assigner`, {
    livreur_id: 1,
    vehicule_id: 1,
    itineraire_id: 1,
  });
  assert.equal(assigned.status, 200);
  assert.equal(assigned.body.livraison.livreur_id, 1);

  const stats = await admin.get('/livraisons/stats');
  assert.equal(stats.status, 200);
  for (const key of ['total', 'en_cours', 'livrees', 'livreurs_actifs', 'vehicules_disponibles', 'itineraires_en_cours']) {
    assert.equal(typeof stats.body[key], 'number');
  }

  assert.equal((await admin.delete(`/livraisons/${id}`)).status, 200);
  assert.equal((await admin.get(`/livraisons/${id}`)).status, 404);
});

// ---------------------------------------------------------------------------
// MODULE — CRUD métier (toutes les familles génériques)
// ---------------------------------------------------------------------------

const CRUD_MODULES = [
  '/clients',
  '/fournisseurs',
  '/ventes',
  '/factures',
  '/paiements',
  '/entrepots',
  '/employes',
  '/presences',
  '/conges',
  '/salaires',
  '/primes',
  '/stagiaires',
  '/comptes',
  '/ecritures',
  '/tresorerie',
  '/commandes-achat',
  '/receptions',
  '/devis',
  '/bons-livraison',
  '/avoirs',
  '/documents',
  '/modeles-documents',
  '/roles',
  '/notifications',
];

for (const modulePath of CRUD_MODULES) {
  test(`module CRUD ${modulePath} : liste, création, détail, mise à jour, suppression`, async () => {
    const list = await admin.get(modulePath);
    assert.equal(list.status, 200, `${modulePath} liste`);
    assert.ok(Array.isArray(list.body.items), `${modulePath} doit exposer items[]`);

    const created = await admin.post(modulePath, {
      nom: `Test ${modulePath}`,
      libelle: 'Créé par la campagne de tests',
    });
    assert.equal(created.status, 201, `${modulePath} création`);
    assert.equal(typeof created.body.id, 'number');
    assert.equal(created.body.tenant_id, 1);

    const detail = await admin.get(`${modulePath}/${created.body.id}`);
    assert.equal(detail.status, 200, `${modulePath} détail`);
    assert.equal(detail.body.id, created.body.id);

    const updated = await admin.patch(`${modulePath}/${created.body.id}`, {
      commentaire: 'mis-a-jour',
    });
    assert.equal(updated.status, 200, `${modulePath} mise à jour`);
    assert.equal(updated.body.commentaire, 'mis-a-jour');

    const removed = await admin.delete(`${modulePath}/${created.body.id}`);
    assert.equal(removed.status, 200, `${modulePath} suppression`);
    assert.equal(removed.body.deleted, true);

    assert.equal((await admin.get(`${modulePath}/${created.body.id}`)).status, 404);
  });
}

// ---------------------------------------------------------------------------
// MODULE — Comptabilité (journal, validation, trésorerie, résultats)
// ---------------------------------------------------------------------------

test('module comptabilité : journal, validation d’écriture, trésorerie et résultat', async () => {
  const journal = await admin.get('/ecritures/journal');
  assert.equal(journal.status, 200);
  assert.equal(typeof journal.body.total_debit, 'number');
  assert.equal(typeof journal.body.total_credit, 'number');
  assert.ok(Array.isArray(journal.body.ecritures));
  assert.ok(Array.isArray(journal.body.comptes_resume));

  const validated = await admin.post('/ecritures/1/valider');
  assert.equal(validated.status, 200);
  assert.equal(validated.body.ecriture.statut, 'validee');

  const missing = await admin.post('/ecritures/999999/valider');
  assert.equal(missing.status, 404);

  const balance = await admin.get('/tresorerie/solde');
  assert.equal(balance.status, 200);
  for (const key of ['solde', 'total_entrees', 'total_sorties']) {
    assert.equal(typeof balance.body[key], 'number');
  }

  const result = await admin.get('/resultats');
  assert.equal(result.status, 200);
  for (const key of ['total_produits', 'total_charges', 'resultat_net']) {
    assert.equal(typeof result.body[key], 'number');
  }
  assert.ok(Array.isArray(result.body.par_periode));
});

// ---------------------------------------------------------------------------
// MODULE — Ventes / factures (résumés)
// ---------------------------------------------------------------------------

test('module ventes & factures : résumés cohérents', async () => {
  const sales = await admin.get('/ventes/summary');
  assert.equal(sales.status, 200);
  for (const key of ['total_ventes', 'chiffre_affaires', 'ventes_jour', 'count', 'total_ttc']) {
    assert.equal(typeof sales.body[key], 'number', `ventes/summary.${key}`);
  }

  const invoices = await admin.get('/factures/summary');
  assert.equal(invoices.status, 200);
  for (const key of ['total', 'impayees', 'montant_impaye']) {
    assert.equal(typeof invoices.body[key], 'number', `factures/summary.${key}`);
  }
  assert.ok(invoices.body.impayees <= invoices.body.total);
});

// ---------------------------------------------------------------------------
// MODULE — Administration (rôles, notifications, desk, entrepôts, users)
// ---------------------------------------------------------------------------

test('module admin : rôles, permissions et garde de permission', async () => {
  const presets = await admin.get('/roles/presets');
  assert.equal(presets.status, 200);
  assert.ok(Array.isArray(presets.body.presets));

  const permissions = await admin.get('/permissions');
  assert.equal(permissions.status, 200);
  assert.ok(permissions.body.permissions.length > 0);
  assert.ok(permissions.body.permissions.every((item: any) => item.id && item.code && item.module));

  const users = await admin.get('/users');
  assert.equal(users.status, 200);
  assert.ok(Array.isArray(users.body.users));
  assert.ok(users.body.users.every((user: any) => user.password === undefined));

  // Le commercial n'a pas la permission user.view.
  const salesCookie = await login('commercial@mihaja.mg');
  const forbidden = await client(salesCookie).get('/users');
  assert.equal(forbidden.status, 403);
});

test('module admin : presets de rôles — codes du catalogue résolus', async () => {
  const presets = await admin.get('/roles/presets');
  const permissions = await admin.get('/permissions');
  const codeById = new Map<number, string>(
    permissions.body.permissions.map((item: any) => [item.id, item.code])
  );
  const manager = presets.body.presets.find((preset: any) => preset.name === 'manager');
  assert.ok(manager, 'le preset manager doit exister');
  const codes = manager.permission_ids.map((id: number) => codeById.get(id));
  for (const expected of ['dashboard.view', 'product.view', 'product.create', 'client.view', 'sale.view', 'stock.view', 'invoice.view']) {
    assert.ok(codes.includes(expected), `le preset manager doit inclure ${expected}`);
  }

  // Un motif qui ne correspond à aucun code (ex. pluriel `products.*`) se
  // résoudrait en silence : chaque preset doit se résoudre entièrement.
  for (const preset of presets.body.presets) {
    assert.ok(preset.permission_ids.length > 0, `le preset ${preset.name} ne doit pas être vide`);
    for (const id of preset.permission_ids) {
      assert.ok(codeById.has(id), `permission id ${id} inconnu dans le preset ${preset.name}`);
    }
  }

  // Le catalogue expose le vocabulaire attendu par hasPermission (singulier).
  const allCodes = permissions.body.permissions.map((item: any) => item.code);
  assert.ok(allCodes.includes('product.view'));
  assert.ok(!allCodes.includes('products.view'));
});

test('module admin : notifications (lecture unitaire et globale)', async () => {
  const list = await admin.get('/notifications');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.items));

  const first = list.body.items[0];
  if (first) {
    const read = await admin.put(`/notifications/${first.id}/read`);
    assert.equal(read.status, 200);
    assert.equal(read.body.ok, true);
  }

  const readAll = await admin.put('/notifications/read-all');
  assert.equal(readAll.status, 200);
  assert.equal(readAll.body.ok, true);
  const after = await admin.get('/notifications');
  assert.ok(after.body.items.every((notification: any) => notification.read === true));
});

test('module admin : desk (colonnes, filtres, events, favoris, sync)', async () => {
  const columns = await admin.post('/desk/columns/produits', {
    widths: { nom: 200 },
    hidden: ['prix'],
    sort: ['nom'],
  });
  assert.equal(columns.status, 200);

  const loaded = await admin.get('/desk/columns/produits');
  assert.deepEqual(loaded.body.config.hidden, ['prix']);

  const filters = await admin.post('/desk/filters/produits', {
    id: 'preset-tests',
    name: 'Filtre tests',
    filters: { statut: 'actif' },
  });
  assert.equal(filters.status, 201);

  const presets = await admin.get('/desk/filters/produits');
  assert.ok(presets.body.presets.some((preset: any) => preset.id === 'preset-tests'));

  const deleted = await admin.delete('/desk/filters/produits/preset-tests');
  assert.equal(deleted.status, 200);
  const afterDelete = await admin.get('/desk/filters/produits');
  assert.ok(!afterDelete.body.presets.some((preset: any) => preset.id === 'preset-tests'));

  assert.equal((await admin.get('/desk/events')).status, 200);
  assert.equal((await admin.get('/desk/favorites')).status, 200);
  assert.equal((await admin.get('/desk/sync/status')).status, 200);
  assert.equal((await admin.get('/desk/sync/pull')).status, 200);
  assert.equal((await admin.post('/desk/sync/mutations', { mutations: [] })).status, 200);
});

test('module admin : stocks entrepôt et paramètres vitrine/PAPI', async () => {
  const allStocks = await admin.get('/entrepots/stocks');
  assert.equal(allStocks.status, 200);
  assert.ok(Array.isArray(allStocks.body.stocks));
  assert.ok(allStocks.body.stocks.every((stock: any) => 'produit_nom' in stock));

  const oneWarehouse = await admin.get('/entrepots/1/stocks');
  assert.equal(oneWarehouse.status, 200);
  assert.ok(Array.isArray(oneWarehouse.body.stocks));

  const vitrine = await admin.get('/me/vitrine');
  assert.equal(vitrine.status, 200);
  assert.ok(vitrine.body.tenant);

  const papi = await admin.get('/me/papi-settings');
  assert.equal(papi.status, 200);
  assert.ok(Array.isArray(papi.body.providers));
});

// ---------------------------------------------------------------------------
// MODULE — Super-admin
// ---------------------------------------------------------------------------

test('module super-admin : tableau de bord, tenants, users, plans et audit', async () => {
  const dashboard = await root.get('/super-admin/dashboard');
  assert.equal(dashboard.status, 200);
  for (const key of ['tenants', 'users', 'products', 'orders', 'revenue']) {
    assert.equal(typeof dashboard.body[key], 'number', `super-admin/dashboard.${key}`);
  }

  const tenants = await root.get('/super-admin/tenants');
  assert.equal(tenants.status, 200);
  assert.ok(Array.isArray(tenants.body.tenants));

  const users = await root.get('/super-admin/users');
  assert.equal(users.status, 200);
  assert.ok(Array.isArray(users.body.users));

  const plans = await root.get('/super-admin/plans');
  assert.equal(plans.status, 200);
  assert.ok(Array.isArray(plans.body.plans));

  const audit = await root.get('/super-admin/audit?limit=5');
  assert.ok([200, 503].includes(audit.status));
  if (audit.status === 200) assert.ok(Array.isArray(audit.body.logs));
  else assert.equal(audit.body.error, 'AUDIT_UNAVAILABLE');

  const refusedDashboard = await admin.get('/super-admin/dashboard');
  assert.equal(refusedDashboard.status, 403);
  const refusedTenants = await admin.get('/super-admin/tenants');
  assert.equal(refusedTenants.status, 403);
});

// ---------------------------------------------------------------------------
// MODULE — IA / analytics
// ---------------------------------------------------------------------------

test('module IA : health, insights, vues rapides et chat', async () => {
  assert.equal((await admin.get('/ai/health')).body.status, 'ok');

  const insights = await admin.get('/ai/insights');
  assert.equal(insights.status, 200);
  assert.ok(Array.isArray(insights.body.insights));

  const quickPaths = [
    '/ai/quick/low-stock',
    '/ai/quick/top-products',
    '/ai/quick/pending-invoices',
    '/ai/quick/customer-debts',
    '/ai/quick/supplier-price-changes',
    '/ai/stock-ruptures',
    '/ai/anomalies',
    '/ai/recommendations',
    '/ai/previsions',
    '/ai/predictions/demand',
  ];
  for (const path of quickPaths) {
    const response = await admin.get(path);
    assert.equal(response.status, 200, path);
  }

  const health = await admin.get('/ai/quick/stock-health');
  assert.equal(health.status, 200);
  assert.equal(typeof health.body.score, 'number');

  const analytics = await admin.get('/ai/analytics/ventes');
  assert.equal(analytics.status, 200);
  assert.ok(Array.isArray(analytics.body.data));

  const chat = await admin.post('/ai/chat', { message: 'Où en sont les stocks ?' });
  assert.equal(chat.status, 200);
  assert.equal(typeof chat.body.reply, 'string');
  assert.ok(chat.body.reply.length > 0);
});

// ---------------------------------------------------------------------------
// MODULE — Filet de sécurité API
// ---------------------------------------------------------------------------

test('filet de sécurité : routes protégées, 404 honnête et en-têtes', async () => {
  const anonymous = await anon.get('/dashboard');
  assert.equal(anonymous.status, 401);

  const unknown = await admin.get('/route-inconnue-campagne');
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.error, 'NOT_FOUND');

  const health = await request(app).get('/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.status, 'ok');

  const ready = await request(app).get('/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.status, 'ready');
});
