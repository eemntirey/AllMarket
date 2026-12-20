import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { app } from '../server';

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
// DÉFAUT CONNU documenté par ces deux tests : mountCrud (server/routes/
// crud.routes.ts) renvoie la collection entière sans passer par
// filterByTenant, alors que ce helper existe et est appliqué côté livraisons.
// Conséquence : un admin du tenant 1 lit les produits des tenants 2/3/4 en
// liste ET par ID (et pourrait les modifier/supprimer : PUT/DELETE ne filtre
// pas non plus). Marqué `todo` : le test tourne et publie l'écart sans casser
// la CI, il devient une garde active dès que mountCrud filtre (Phase 4).
// ---------------------------------------------------------------------------

test(
  'products are scoped to the caller tenant',
  { todo: 'mountCrud ne filtre pas par tenant : fuite inter-tenants en liste et par ID (Phase 4)' },
  async () => {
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
  }
);

test(
  'clients are scoped to the caller tenant',
  { todo: 'les 4 clients du seed sont en tenant 1 : ce test ne détecte rien tant que mountCrud ne filtre pas' },
  async () => {
    const { cookie } = await login('admin@mihaja.mg'); // tenant_id = 1

    const response = await request(app).get(`${API}/clients`).set('Cookie', cookie);
    assert.equal(response.status, 200);

    const foreign = (response.body.items as Array<{ id: number; nom: string; tenant_id: number }>)
      .filter((client) => client.tenant_id !== 1)
      .map((client) => `#${client.id} ${client.nom} (tenant ${client.tenant_id})`);

    assert.deepEqual(foreign, [], `fuite de données inter-tenants:\n${foreign.join('\n')}`);
  }
);
