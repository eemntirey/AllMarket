import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';
import { closeDatabase } from './database';
import { state } from './state';

// La session est désormais persistée en MySQL : le pool ouvre des sockets
// qui, sans fermeture, empêchent le process de se terminer — tous les tests
// passent puis le process reste figé (aucun résumé, run à l'infini).
// migrations.test.ts ferme déjà le pool via ce même hook.
after(async () => {
  await closeDatabase();
});

// ============================================================================
// Tests métier : comportement observable de l'API (pas d'intégrité interne).
// Ils tournent contre l'app Express réelle, avec l'état en mémoire.
// ============================================================================

const API = '/api/v1';

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  const session = list.find((value) => value.startsWith('erp_access_token='));
  assert.ok(session, 'cookie de session attendu');
  return session.split(';')[0];
}

async function login(email: string, password = 'password123'): Promise<{ cookie: string; body: any }> {
  const response = await request(app).post(`${API}/auth/login`).send({ email, password });
  assert.equal(response.status, 200, `login impossible pour ${email}`);
  return { cookie: extractSessionCookie(response.headers['set-cookie']), body: response.body };
}

// ---------------------------------------------------------------------------
// Marketplace publique
// ---------------------------------------------------------------------------

test('public catalogue is reachable without a session', async () => {
  const response = await request(app).get(`${API}/public/produits`);

  assert.equal(response.status, 200);
  // Contrat réel de la route publique : { produits, total } — pas de clé "items".
  assert.ok(Array.isArray(response.body.produits));
  assert.ok(response.body.produits.length > 0, 'le catalogue public doit être peuplé');
});

test('an empty cart is rejected instead of creating a phantom order', async () => {
  const response = await request(app).post(`${API}/public/commandes`).send({});

  assert.equal(response.status, 400);
  assert.equal(response.body.error, 'Le panier est vide');
});

test('order tracking returns an honest 404 for an unknown reference', async () => {
  const response = await request(app).get(`${API}/public/commandes/tracking/NOPE-99999`);

  assert.equal(response.status, 404);
});

// ---------------------------------------------------------------------------
// Idempotence des commandes (anti double-commande)
// ---------------------------------------------------------------------------

test('replaying an order with the same Idempotency-Key does not duplicate it', async () => {
  const key = `test-idem-${Date.now()}`;
  const payload = { lignes: [{ produit_id: 1, quantite: 2 }] };

  const first = await request(app)
    .post(`${API}/public/commandes`)
    .set('Idempotency-Key', key)
    .send(payload);
  assert.equal(first.status, 201);

  const second = await request(app)
    .post(`${API}/public/commandes`)
    .set('Idempotency-Key', key)
    .send(payload);

  assert.equal(second.status, 200, 'la seconde requête doit servir le cache');
  assert.equal(second.body.reference, first.body.reference, 'une seule référence doit exister');
  assert.equal(second.body.id, first.body.id, 'la commande ne doit pas être recréée');
  assert.equal(second.body.montant_total, first.body.montant_total);
});

test('two different Idempotency-Keys create two distinct orders', async () => {
  const payload = { lignes: [{ produit_id: 1, quantite: 1 }] };

  const first = await request(app)
    .post(`${API}/public/commandes`)
    .set('Idempotency-Key', `test-a-${Date.now()}`)
    .send(payload);
  const second = await request(app)
    .post(`${API}/public/commandes`)
    .set('Idempotency-Key', `test-b-${Date.now()}`)
    .send(payload);

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.notEqual(first.body.reference, second.body.reference);
});

// ---------------------------------------------------------------------------
// Cycle de vie de session
// ---------------------------------------------------------------------------

test('logout invalidates the session cookie', async () => {
  const { cookie } = await login('admin@mihaja.mg');

  const before = await request(app).get(`${API}/auth/session`).set('Cookie', cookie);
  assert.equal(before.body.authenticated, true);

  await request(app).post(`${API}/auth/logout`).set('Cookie', cookie).send({});

  const after = await request(app).get(`${API}/auth/session`).set('Cookie', cookie);
  assert.equal(after.body.authenticated, false, 'la session doit être détruite');

  const protectedRoute = await request(app).get(`${API}/dashboard`).set('Cookie', cookie);
  assert.equal(protectedRoute.status, 401, 'un cookie déconnecté ne doit plus ouvrir l’ERP');
});

test('login and profile responses never expose the password hash', async () => {
  const { body } = await login('admin@mihaja.mg');

  assert.equal(body.user.password, undefined, 'le hash ne doit jamais quitter le serveur');
  assert.equal(body.user.password_hash, undefined);

  const me = await request(app)
    .get(`${API}/auth/me`)
    .set('Authorization', `Bearer ${body.access_token}`);
  assert.equal(me.status, 200);
  assert.equal(me.body.user?.password, undefined);
});

// ---------------------------------------------------------------------------
// Contrôle d'accès
// ---------------------------------------------------------------------------

test('a regular admin is refused on super-admin endpoints', async () => {
  const { cookie } = await login('admin@mihaja.mg');

  const response = await request(app).get(`${API}/super-admin/users`).set('Cookie', cookie);

  assert.equal(response.status, 403, 'un admin de tenant ne doit pas voir les autres tenants');
});

test('the super admin can reach the platform endpoints', async () => {
  const { cookie } = await login('superadmin@mihaja.mg');

  const response = await request(app).get(`${API}/super-admin/users`).set('Cookie', cookie);

  assert.equal(response.status, 200);
  assert.ok(Array.isArray(response.body.users));
});

test('protected routes are closed to anonymous callers', async () => {
  for (const path of ['/dashboard', '/produits', '/clients', '/super-admin/tenants']) {
    const response = await request(app).get(`${API}${path}`);
    assert.equal(response.status, 401, `${path} doit exiger une session`);
  }
});

// ---------------------------------------------------------------------------
// Isolation multi-tenant
//
// mountCrud (server/routes/crud.routes.ts) filtre désormais via
// filterByTenant. Les vues dashboard et IA utilisent également filterByTenant.
// Ces tests sont des gardes actives de l'isolation inter-tenants.
// ---------------------------------------------------------------------------

test('products are scoped to the caller tenant', async () => {
    const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

    const response = await request(app).get(`${API}/produits`).set('Cookie', cookie);
    assert.equal(response.status, 200);

    const foreign = (response.body.items as Array<{ id: number; nom: string; tenant_id: number }>)
      .filter((product) => product.tenant_id !== 1)
      .map((product) => `#${product.id} ${product.nom} (tenant ${product.tenant_id})`);

    assert.deepEqual(
      foreign,
      [],
      `un admin du tenant 1 ne doit pas voir les produits des autres tenants:\n${foreign.join('\n')}`
    );

    // Même fuite sur la lecture unitaire : le produit #1 du seed est en tenant 2.
    const detail = await request(app).get(`${API}/produits/1`).set('Cookie', cookie);
    assert.equal(
      detail.status,
      404,
      `le détail d'un produit étranger doit être refusé (reçu ${detail.status})`
    );
  });

  test('product CRUD writes remain scoped to the authenticated tenant', async () => {
    const { cookie } = await login('admin@mihaja.mg');
    const created = await request(app)
      .post(`${API}/produits`)
      .set('Cookie', cookie)
      .send({ reference: `TEST-${Date.now()}`, nom: 'Produit CRUD test', tenant_id: 2 });
    assert.equal(created.status, 201);
    assert.equal(created.body.tenant_id, 1, 'tenant_id fourni par le client doit être ignoré');

    const updated = await request(app)
      .patch(`${API}/produits/${created.body.id}`)
      .set('Cookie', cookie)
      .send({ quantite_stock: 7 });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.quantite_stock, 7);

    const deleted = await request(app)
      .delete(`${API}/produits/${created.body.id}`)
      .set('Cookie', cookie);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.deleted, true);
  });

test('clients are scoped to the caller tenant', async () => {
    const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

    const response = await request(app).get(`${API}/clients`).set('Cookie', cookie);
    assert.equal(response.status, 200);

    const foreign = (response.body.items as Array<{ id: number; nom: string; tenant_id: number }>)
      .filter((client) => client.tenant_id !== 1)
      .map((client) => `#${client.id} ${client.nom} (tenant ${client.tenant_id})`);

    assert.deepEqual(foreign, [], `fuite de données inter-tenants:\n${foreign.join('\n')}`);
  });

test('dashboard views are scoped to the caller tenant', async () => {
    const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

    const scoped = await request(app).get(`${API}/produits`).set('Cookie', cookie);
    const scopedIds = new Set(
      (scoped.body.items as Array<{ id: number }>).map((product) => product.id)
    );
    assert.ok(scopedIds.size > 0, 'le tenant 1 doit avoir des produits');

    // Les métriques racine ne doivent compter que les produits du tenant.
    const dashboard = await request(app).get(`${API}/dashboard`).set('Cookie', cookie);
    assert.equal(dashboard.status, 200);
    assert.equal(
      dashboard.body.stats.total_produits,
      scopedIds.size,
      `total_produits doit être limité au tenant (reçu ${dashboard.body.stats.total_produits}, attendu ${scopedIds.size})`
    );

    // Le top-5 ne doit contenir que des produits du tenant : le seed place
    // des produits tenant 2/3/4 en tête de liste non filtrée.
    const top = await request(app).get(`${API}/dashboard/top-products`).set('Cookie', cookie);
    const foreign = (top.body.top_products as Array<{ id: number; nom: string }>)
      .filter((item) => !scopedIds.has(item.id))
      .map((item) => `#${item.id} ${item.nom}`);
    assert.deepEqual(
      foreign,
      [],
      `top-products contient des produits étrangers:\n${foreign.join('\n')}`
    );
  });

test('ai quick views are scoped to the caller tenant', async () => {
    const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

    const top = await request(app).get(`${API}/ai/quick/top-products`).set('Cookie', cookie);
    assert.equal(top.status, 200);
    const foreignTop = (top.body.items as Array<{ id: number; nom: string; tenant_id?: number }>)
      .filter((item) => item.tenant_id !== 1)
      .map((item) => `#${item.id} ${item.nom} (tenant ${item.tenant_id})`);
    assert.deepEqual(
      foreignTop,
      [],
      `quick/top-products contient des produits étrangers:\n${foreignTop.join('\n')}`
    );

    const low = await request(app).get(`${API}/ai/quick/low-stock`).set('Cookie', cookie);
    const foreignLow = (low.body.items as Array<{ id: number; tenant_id?: number }>)
      .filter((item) => item.tenant_id !== 1)
      .map((item) => `#${item.id} (tenant ${item.tenant_id})`);
    assert.deepEqual(
      foreignLow,
      [],
      `quick/low-stock contient des produits étrangers:\n${foreignLow.join('\n')}`
    );
  });

// ---------------------------------------------------------------------------
// Isolation multi-tenant — endpoints comptables (business.routes)
//
// Le seed comptable (comptes, écritures, trésorerie) est intégralement en
// tenant 1 : sans injection, la fuite serait invisible pour un admin tenant 1.
// On plante des données d'un autre tenant dans l'état, on vérifie qu'aucune
// réponse n'en porte la trace (comparaison avant/après), puis on nettoie.
// ---------------------------------------------------------------------------

test('accounting endpoints are scoped to the caller tenant', async () => {
  const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

  // Référence avant injection : les réponses d'un tenant 1 ne doivent pas
  // bouger quand un autre tenant apparaît dans l'état.
  const journalBefore = await request(app).get(`${API}/ecritures/journal`).set('Cookie', cookie);
  const soldeBefore = await request(app).get(`${API}/tresorerie/solde`).set('Cookie', cookie);
  const resultatsBefore = await request(app).get(`${API}/resultats`).set('Cookie', cookie);
  assert.equal(journalBefore.status, 200);

  const foreignEcriture = {
    id: 990001,
    date: '2026-12-22',
    libelle: 'Écriture tenant étranger',
    compte_debit: '512',
    compte_credit: '701',
    montant: 424242,
    tenant_id: 2,
  };
  // Compte trésorerie (classe 5) et compte produit : les deux agrégats
  // custom de business.routes (solde, résultats) lisent state.comptes.
  const foreignCompteTreso = {
    id: 990002,
    code: '998',
    libelle: 'Compte trésorerie étranger',
    classe: '5',
    type: 'actif',
    solde: 999999,
    tenant_id: 2,
  };
  const foreignCompteProduit = {
    id: 990003,
    code: '997',
    libelle: 'Compte produit étranger',
    classe: '7',
    type: 'produit',
    solde: 555555,
    tenant_id: 2,
  };
  const foreignTreso = {
    id: 990004,
    type_operation: 'entree',
    montant: 777777,
    tenant_id: 2,
  };
  state.ecritures.push(foreignEcriture);
  state.comptes.push(foreignCompteTreso, foreignCompteProduit);
  state.tresorerie.push(foreignTreso);

  try {
    const journal = await request(app).get(`${API}/ecritures/journal`).set('Cookie', cookie);
    assert.equal(journal.status, 200);
    assert.equal(
      journal.body.total_debit,
      journalBefore.body.total_debit,
      'total_debit inclut les écritures étrangères'
    );
    assert.equal(
      journal.body.total_credit,
      journalBefore.body.total_credit,
      'total_credit inclut les écritures étrangères'
    );
    const journalIds = (journal.body.ecritures as Array<{ id: number }>).map((entry) => entry.id);
    assert.ok(!journalIds.includes(990001), 'le journal contient une écriture étrangère');
    const compteIds = (journal.body.comptes_resume as Array<{ compte_id: number }>)
      .map((compte) => compte.compte_id);
    assert.ok(!compteIds.includes(990002), 'le plan comptable du journal contient un compte étranger');
    assert.ok(!compteIds.includes(990003), 'le plan comptable du journal contient un compte étranger');

    const solde = await request(app).get(`${API}/tresorerie/solde`).set('Cookie', cookie);
    assert.equal(solde.status, 200);
    assert.deepEqual(
      solde.body,
      soldeBefore.body,
      'le solde trésorerie varie avec les mouvements/comptes étrangers'
    );

    const resultats = await request(app).get(`${API}/resultats`).set('Cookie', cookie);
    assert.equal(resultats.status, 200);
    assert.deepEqual(
      resultats.body,
      resultatsBefore.body,
      'les résultats varient avec les comptes étrangers'
    );

    // Écriture : 404 depuis l'autre tenant (pas de 403 qui confirmerait
    // l'existence). Le super admin, lui, réussit : preuve que le 404 vient
    // du scoping et pas d'une route cassée.
    const denied = await request(app)
      .post(`${API}/ecritures/990001/valider`)
      .set('Cookie', cookie);
    assert.equal(denied.status, 404, 'une écriture étrangère doit répondre 404');

    const superadmin = await login('superadmin@mihaja.mg');
    const allowed = await request(app)
      .post(`${API}/ecritures/990001/valider`)
      .set('Cookie', superadmin.cookie);
    assert.equal(allowed.status, 200, 'le super admin doit pouvoir valider (contrôle de la route)');
  } finally {
    // Nettoyage : ne pas fausser les autres tests partageant l'état.
    const drop = (list: Array<Record<string, any>>, id: number) => {
      const index = list.findIndex((item) => item.id === id);
      if (index >= 0) list.splice(index, 1);
    };
    drop(state.ecritures, 990001);
    drop(state.comptes, 990002);
    drop(state.comptes, 990003);
    drop(state.tresorerie, 990004);
  }
});
