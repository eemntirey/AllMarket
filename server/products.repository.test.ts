import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import request from 'supertest';

const TEST_DATABASE = process.env.TEST_MYSQL_DATABASE || 'allmarket_test';
process.env.MYSQL_DATABASE = TEST_DATABASE;
process.env.MYSQL_CONNECTION_LIMIT = '2';
process.env.PRODUCTS_STORAGE = 'mysql';

const {
  databaseConfig,
  runMigrations,
  closeDatabase,
} = await import('./database');
const { seedAuthenticationData } = await import('./repositories/seed.repository');
const { seedProductsIfEmpty } = await import('./repositories/product.repository');
const products = await import('./repositories/product.repository');
const orders = await import('./repositories/order.repository');
const { app } = await import('../server');

after(async () => {
  await closeDatabase();
});

async function mysqlReachable(): Promise<boolean> {
  try {
    const probe = await mysql.createConnection({
      host: databaseConfig.host,
      port: databaseConfig.port,
      user: databaseConfig.user,
      password: databaseConfig.password,
      connectTimeout: 3000,
    });
    await probe.end();
    return true;
  } catch {
    return false;
  }
}

test('MySQL product repository persists tenant-scoped product changes', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  assert.ok(
    databaseConfig.database.endsWith('_test'),
    `refus de travailler sur "${databaseConfig.database}" : le nom doit se terminer par "_test"`
  );

  await runMigrations();
  await seedAuthenticationData();
  await seedProductsIfEmpty();

  const reference = `TEST-${Date.now()}`;
  let createdId: number | undefined;
  try {
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@mihaja.mg', password: 'password123' });
    assert.equal(login.status, 200);
    const cookies = login.headers['set-cookie'];
    const cookieList = Array.isArray(cookies) ? cookies : [String(cookies ?? '')];
    const sessionCookie = cookieList.find((cookie) => cookie.startsWith('erp_access_token='));
    assert.ok(sessionCookie, 'session MySQL attendue');
    const cookie = sessionCookie.split(';')[0];

    const created = await request(app)
      .post('/api/v1/produits')
      .set('Cookie', cookie)
      .send({ reference, nom: 'Produit de test repository', paliers: [{ min: 1, max: null, prix: 125 }] });
    assert.equal(created.status, 201);
    createdId = Number(created.body.id);
    assert.ok(createdId > 0);
    assert.equal(created.body.tenant_id, 1);
    assert.deepEqual(created.body.paliers, [{ min: 1, max: null, prix: 125 }]);
    assert.equal(await products.findProduct(createdId, 2), undefined);

    const updated = await request(app)
      .patch(`/api/v1/produits/${createdId}`)
      .set('Cookie', cookie)
      .send({ quantite_stock: 3 });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.quantite_stock, 3);
    assert.equal((await products.findProduct(createdId, 1))?.quantite_stock, 3);

    const removed = await request(app)
      .delete(`/api/v1/produits/${createdId}`)
      .set('Cookie', cookie);
    assert.equal(removed.status, 200);
    assert.equal(await products.findProduct(createdId), undefined);
  } finally {
    if (createdId !== undefined) await products.deleteProduct(createdId, 1);
  }
});

test('MySQL orders persist idempotency, status history, and atomic stock reservations', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  assert.ok(databaseConfig.database.endsWith('_test'));
  await runMigrations();
  await seedAuthenticationData();
  await seedProductsIfEmpty();
  await orders.seedOrdersIfEmpty();

  const product = await products.createProduct({
    tenant_id: 1,
    reference: `ORDER-TEST-${Date.now()}`,
    nom: 'Produit commande transactionnelle',
    categorie: 'test',
    categorie_nom: 'Test',
    prix_vente_ht: 125,
    prix_achat_ht: 80,
    prix_gros: 110,
    quantite_stock: 3,
    seuil_alerte: 0,
    moq: 1,
    fournisseur: { nom: 'Test', verified: false, ville: '' },
    paliers: [{ min: 1, max: null, prix: 125 }],
    visible_catalogue: true,
    is_active: true,
  });
  let concurrentProductId: number | undefined;
  let concurrentReplayProductId: number | undefined;

  try {
    const key = `order-retry-${Date.now()}`;
    const payload = {
      lignes: [{ produit_id: product.id, quantite: 2, prix_unitaire: 1 }],
      paiement_mode: 'online',
    };
    const first = await request(app)
      .post('/api/v1/public/commandes')
      .set('Idempotency-Key', key)
      .send(payload);
    assert.equal(first.status, 201);
    assert.equal(first.body.montant_total, 250, 'le prix doit venir du catalogue SQL, pas du client');
    assert.equal(
      first.body.reference,
      `CMD-${new Date().getFullYear()}-${String(first.body.id).padStart(6, '0')}`
    );
    assert.equal((await products.findProduct(product.id))?.quantite_stock, 1);

    await closeDatabase();
    const replay = await request(app)
      .post('/api/v1/public/commandes')
      .set('Idempotency-Key', key)
      .send(payload);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.reference, first.body.reference);
    assert.equal((await products.findProduct(product.id))?.quantite_stock, 1);

    const payment = await request(app)
      .post(`/api/v1/public/commandes/${first.body.reference}/papi-payment`)
      .send({ payment_method: 'MVOLA', telephone: '+261331234567' });
    assert.equal(payment.status, 200);
    const confirmation = await request(app)
      .post(`/api/v1/public/commandes/${first.body.reference}/papi-confirm`)
      .send({});
    assert.equal(confirmation.status, 200);
    assert.equal(confirmation.body.order_status, 'confirmee');

    const status = await request(app)
      .get(`/api/v1/public/commandes/${first.body.reference}/papi-status`);
    assert.equal(status.body.status, 'paid');
    const tracked = await request(app)
      .get(`/api/v1/public/commandes/tracking/${first.body.reference}`);
    assert.equal(tracked.body.commande.historique.length, 2);

    const replayProduct = await products.createProduct({
      tenant_id: 1,
      reference: `ORDER-REPLAY-${Date.now()}`,
      nom: 'Produit rejeu concurrent',
      categorie: 'test',
      prix_vente_ht: 40,
      quantite_stock: 3,
      seuil_alerte: 0,
      paliers: [{ min: 1, max: null, prix: 40 }],
      visible_catalogue: true,
      is_active: true,
    });
    concurrentReplayProductId = replayProduct.id;
    const replayKey = `order-concurrent-replay-${Date.now()}`;
    const replayAtOnce = () => request(app)
      .post('/api/v1/public/commandes')
      .set('Idempotency-Key', replayKey)
      .send({ lignes: [{ produit_id: replayProduct.id, quantite: 2 }] });
    const replayResults = await Promise.all([replayAtOnce(), replayAtOnce()]);
    assert.deepEqual(
      replayResults.map((result) => result.status).sort(),
      [200, 201],
      JSON.stringify(replayResults.map((result) => ({ status: result.status, body: result.body })))
    );
    assert.equal(replayResults[0].body.reference, replayResults[1].body.reference);
    assert.equal((await products.findProduct(replayProduct.id))?.quantite_stock, 1);

    const concurrentProduct = await products.createProduct({
      tenant_id: 1,
      reference: `ORDER-RACE-${Date.now()}`,
      nom: 'Produit stock concurrent',
      categorie: 'test',
      prix_vente_ht: 50,
      quantite_stock: 3,
      seuil_alerte: 0,
      paliers: [{ min: 1, max: null, prix: 50 }],
      visible_catalogue: true,
      is_active: true,
    });
    concurrentProductId = concurrentProduct.id;
    const createAtOnce = () => request(app)
      .post('/api/v1/public/commandes')
      .send({ lignes: [{ produit_id: concurrentProduct.id, quantite: 2 }] });
    const results = await Promise.all([createAtOnce(), createAtOnce()]);
    assert.deepEqual(results.map((result) => result.status).sort(), [201, 409]);
    assert.equal((await products.findProduct(concurrentProduct.id))?.quantite_stock, 1);
  } finally {
    if (concurrentProductId !== undefined) await products.deleteProduct(concurrentProductId, 1);
    if (concurrentReplayProductId !== undefined) {
      await products.deleteProduct(concurrentReplayProductId, 1);
    }
    await products.deleteProduct(product.id, 1);
  }
});
