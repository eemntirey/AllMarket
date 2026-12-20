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
