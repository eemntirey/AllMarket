import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';
import request from 'supertest';

// Même motif que products.repository.test.ts : ce fichier force la
// persistance MySQL pour tout SON process, y compris les routes de l'app.
const TEST_DATABASE = process.env.TEST_MYSQL_DATABASE || 'allmarket_test';
process.env.MYSQL_DATABASE = TEST_DATABASE;
process.env.MYSQL_CONNECTION_LIMIT = '2';
process.env.PRODUCTS_STORAGE = 'mysql';

const { databaseConfig, runMigrations, closeDatabase, getDatabasePool } =
  await import('./database');
const { seedAuthenticationData } = await import('./repositories/seed.repository');
const { seedProductsIfEmpty } = await import('./repositories/product.repository');
const { seedOrdersIfEmpty } = await import('./repositories/order.repository');
const { seedCommerceIfEmpty } = await import('./repositories/commerce.repository');
const { app } = await import('../server');
const { initialOrders } = await import('./seedData');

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

// runMigrations est partagé avec les autres fichiers de test qui tournent en
// parallèle : si deux process appliquent la même migration au même instant,
// le second échoue sur schema_migrations (clé primaire). On réessaie — la
// prochante tentative voit la migration enregistrée et la saute.
async function runMigrationsWithRetry(): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      await runMigrations();
      return;
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

async function login(email: string, password = 'password123'): Promise<string> {
  const response = await request(app).post('/api/v1/auth/login').send({ email, password });
  assert.equal(response.status, 200, `login impossible pour ${email}`);
  const setCookie = response.headers['set-cookie'];
  const list = Array.isArray(setCookie) ? setCookie : [String(setCookie ?? '')];
  const session = list.find((value) => value.startsWith('erp_access_token='));
  assert.ok(session, 'cookie de session attendu');
  return session.split(';')[0];
}

async function prepareCommerce(): Promise<void> {
  await runMigrationsWithRetry();
  await seedAuthenticationData();
  // FK : sale_items.product_id → products, sales.client_id → clients.
  await seedProductsIfEmpty();
  await seedOrdersIfEmpty();
  await seedCommerceIfEmpty();
}

test('MySQL commerce repository persists sales, invoices and payments', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  assert.ok(
    databaseConfig.database.endsWith('_test'),
    `refus de travailler sur "${databaseConfig.database}" : le nom doit se terminer par "_test"`
  );
  await prepareCommerce();

  // Le seed est idempotent : une seconde passe n'insère rien.
  const again = await seedCommerceIfEmpty();
  assert.deepEqual(again, {
    clients: 0,
    fournisseurs: 0,
    sales: 0,
    invoices: 0,
    payments: 0,
  });

  const cookie = await login('admin@mihaja.mg');

  // --- Lecture des seeds depuis MySQL -----------------------------------
  const list = await request(app).get('/api/v1/ventes').set('Cookie', cookie);
  assert.equal(list.status, 200);
  assert.ok(list.body.total >= 5, `5 ventes seed attendues, reçu ${list.body.total}`);
  const seededSale = (list.body.items as Array<{ numero: string; lignes: unknown[] }>).find(
    (sale) => sale.numero === 'VTE-2026-001'
  );
  assert.ok(seededSale, 'la vente seed doit être lisible depuis MySQL');
  assert.ok(
    Array.isArray(seededSale.lignes) && seededSale.lignes.length >= 1,
    'les lignes de vente sont hydratées depuis sale_items'
  );

  // --- Cycle CRUD complet avec conservation des champs arbitraires ------
  const created = await request(app)
    .post('/api/v1/ventes')
    .set('Cookie', cookie)
    .send({
      nom: 'Vente phase 2b-3',
      client_nom: 'Client Persistance',
      montant_ttc: 150000,
      lignes: [{ produit_nom: 'Article test', quantite: 2, prix_unitaire: 75000 }],
    });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(typeof created.body.id, 'number');
  assert.equal(created.body.tenant_id, 1);
  const saleId = created.body.id as number;

  const detail = await request(app).get(`/api/v1/ventes/${saleId}`).set('Cookie', cookie);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.nom, 'Vente phase 2b-3', 'champ arbitraire relu depuis extra');
  assert.equal(detail.body.lignes.length, 1);
  assert.equal(detail.body.lignes[0].quantite, 2);

  const patched = await request(app)
    .patch(`/api/v1/ventes/${saleId}`)
    .set('Cookie', cookie)
    .send({ commentaire: 'persiste-en-extra' });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.commentaire, 'persiste-en-extra');

  const refetched = await request(app).get(`/api/v1/ventes/${saleId}`).set('Cookie', cookie);
  assert.equal(
    refetched.body.commentaire,
    'persiste-en-extra',
    'le champ arbitraire survit à une relecture MySQL (table extra)'
  );

  // --- Facture et paiement ----------------------------------------------
  const invoice = await request(app)
    .post('/api/v1/factures')
    .set('Cookie', cookie)
    .send({ nom: 'Facture 2b-3', montant_ttc: 100000 });
  assert.equal(invoice.status, 201, JSON.stringify(invoice.body));
  const invoiceDetail = await request(app)
    .get(`/api/v1/factures/${invoice.body.id}`)
    .set('Cookie', cookie);
  assert.equal(invoiceDetail.status, 200);
  assert.equal(invoiceDetail.body.nom, 'Facture 2b-3');
  assert.ok(Array.isArray(invoiceDetail.body.paiements));

  const payment = await request(app)
    .post('/api/v1/paiements')
    .set('Cookie', cookie)
    .send({ montant: 50000, client_nom: 'Client Persistance' });
  assert.equal(payment.status, 201, JSON.stringify(payment.body));
  const paymentDetail = await request(app)
    .get(`/api/v1/paiements/${payment.body.id}`)
    .set('Cookie', cookie);
  assert.equal(paymentDetail.status, 200);
  assert.equal(paymentDetail.body.montant, 50000, 'DECIMAL relu en nombre');

  // --- Les résumés lisent la même source que les listes -----------------
  const ventesSummary = await request(app).get('/api/v1/ventes/summary').set('Cookie', cookie);
  assert.equal(ventesSummary.status, 200);
  assert.ok(ventesSummary.body.total_ventes >= 6);
  assert.equal(typeof ventesSummary.body.chiffre_affaires, 'number');
  const facturesSummary = await request(app).get('/api/v1/factures/summary').set('Cookie', cookie);
  assert.equal(facturesSummary.status, 200);
  assert.ok(facturesSummary.body.total >= 5);

  // --- Suppression -------------------------------------------------------
  const removed = await request(app).delete(`/api/v1/ventes/${saleId}`).set('Cookie', cookie);
  assert.equal(removed.status, 200);
  assert.equal(removed.body.deleted, true);
  assert.equal(
    (await request(app).get(`/api/v1/ventes/${saleId}`).set('Cookie', cookie)).status,
    404
  );

  // Nettoyage des autres créations de ce test.
  await request(app).delete(`/api/v1/factures/${invoice.body.id}`).set('Cookie', cookie);
  await request(app).delete(`/api/v1/paiements/${payment.body.id}`).set('Cookie', cookie);
});

test('a foreign-tenant sale stays invisible to the tenant admin', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  await prepareCommerce();
  const cookie = await login('admin@mihaja.mg'); // tenant 1

  const before = await request(app).get('/api/v1/ventes').set('Cookie', cookie);
  assert.equal(before.status, 200);

  const numero = `VTE-TENANT2-${Date.now()}`;
  let foreignId: number | undefined;
  try {
    const [result] = await getDatabasePool().query(
      `INSERT INTO sales
        (tenant_id, numero, reference, client_nom, date_sale, montant_ht, tva, montant_ttc, statut)
       VALUES (2, ?, ?, 'Etranger', CURDATE(), 0, 0, 999999, 'payee')`,
      [numero, numero]
    );
    foreignId = Number((result as { insertId: number }).insertId);

    const after = await request(app).get('/api/v1/ventes').set('Cookie', cookie);
    assert.deepEqual(after.body, before.body, 'une vente tenant 2 ne doit pas apparaître');

    const detail = await request(app)
      .get(`/api/v1/ventes/${foreignId}`)
      .set('Cookie', cookie);
    assert.equal(detail.status, 404, 'détail cross-tenant en 404');
    const patched = await request(app)
      .patch(`/api/v1/ventes/${foreignId}`)
      .set('Cookie', cookie)
      .send({ nom: 'X' });
    assert.equal(patched.status, 404, 'mise à jour cross-tenant refusée');
    const removed = await request(app)
      .delete(`/api/v1/ventes/${foreignId}`)
      .set('Cookie', cookie);
    assert.equal(removed.status, 404, 'suppression cross-tenant refusée');

    // Le super admin, lui, voit la ligne (périmètre large).
    const superadmin = await login('superadmin@mihaja.mg');
    const superList = await request(app).get('/api/v1/ventes').set('Cookie', superadmin);
    assert.ok(
      (superList.body.items as Array<{ id: number }>).some((sale) => sale.id === foreignId),
      'le super admin voit toutes les lignes'
    );
  } finally {
    if (foreignId) {
      await getDatabasePool().query('DELETE FROM sales WHERE id = ?', [foreignId]);
    }
  }
});

test('PAPI payments are persisted and confirmed in the payments table', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  await prepareCommerce();
  // La seule commande seedée appartient au tenant 4 : la lecture se fait en
  // super_admin (voit tous les tenants) — le scope tenant est déjà couvert
  // par le test d'isolation ci-dessus.
  const superadmin = await login('superadmin@mihaja.mg');
  const orderRef = initialOrders[0].reference;

  const pay = await request(app)
    .post(`/api/v1/public/commandes/${orderRef}/papi-payment`)
    .send({ payment_method: 'MVOLA', telephone: '0341234567' });
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  const paymentRef = pay.body.payment_ref as string;
  assert.ok(paymentRef, 'une référence de paiement est renvoyée');

  const list = await request(app).get('/api/v1/paiements').set('Cookie', superadmin);
  assert.equal(list.status, 200);
  const created = (list.body.items as Array<{ reference: string; facture_reference?: string; statut: string }>).find(
    (payment) => payment.reference === paymentRef
  );
  assert.ok(created, 'le paiement PAPI doit être persisté (plus seulement en mémoire)');
  assert.equal(created.facture_reference, orderRef);

  const confirm = await request(app).post(`/api/v1/public/commandes/${orderRef}/papi-confirm`);
  assert.equal(confirm.status, 200, JSON.stringify(confirm.body));
  assert.equal(confirm.body.status, 'paid');

  const after = await request(app).get('/api/v1/paiements').set('Cookie', superadmin);
  const confirmed = (after.body.items as Array<{ reference: string; statut: string }>).find(
    (payment) => payment.reference === paymentRef
  );
  assert.ok(confirmed, 'le paiement reste lisible après confirmation');
  assert.equal(confirmed.statut, 'confirme', 'la confirmation est propagée en base');
});

test('clients and fournisseurs are persisted with their extra fields', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  await prepareCommerce();
  const cookie = await login('admin@mihaja.mg');

  // Seeds lisibles depuis MySQL.
  const clients = await request(app).get('/api/v1/clients').set('Cookie', cookie);
  assert.equal(clients.status, 200);
  assert.ok(clients.body.total >= 4, `4 clients seed attendus, reçu ${clients.body.total}`);
  assert.ok(
    (clients.body.items as Array<{ nom: string }>).some(
      (client) => client.nom === 'Teknisyo SARL'
    ),
    'le client seed doit être lisible depuis MySQL'
  );
  const seeded = (clients.body.items as Array<{ nom: string; total_achats: unknown }>).find(
    (client) => client.nom === 'Teknisyo SARL'
  );
  assert.equal(typeof seeded?.total_achats, 'number', 'DECIMAL relu en nombre');

  const suppliers = await request(app).get('/api/v1/fournisseurs').set('Cookie', cookie);
  assert.equal(suppliers.status, 200);
  assert.ok(
    suppliers.body.total >= 3,
    `3 fournisseurs seed attendus, reçu ${suppliers.body.total}`
  );
  assert.ok(
    (suppliers.body.items as Array<{ nom: string }>).some(
      (supplier) => supplier.nom === 'SunElec Madagascar'
    ),
    'le fournisseur seed doit être lisible depuis MySQL'
  );

  // Cycle CRUD client — défauts de création + champs arbitraires (extra).
  const created = await request(app)
    .post('/api/v1/clients')
    .set('Cookie', cookie)
    .send({ nom: 'Client 2b-4', libelle: 'porteur-de-champs-libres' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.equal(typeof created.body.id, 'number');
  assert.equal(created.body.tenant_id, 1);
  assert.equal(created.body.type, 'entreprise', 'défaut appliqué');
  assert.equal(typeof created.body.total_achats, 'number');
  const clientId = created.body.id as number;

  const detail = await request(app).get(`/api/v1/clients/${clientId}`).set('Cookie', cookie);
  assert.equal(detail.status, 200);
  assert.equal(
    detail.body.libelle,
    'porteur-de-champs-libres',
    'champ arbitraire relu depuis la colonne extra'
  );

  const patched = await request(app)
    .patch(`/api/v1/clients/${clientId}`)
    .set('Cookie', cookie)
    .send({ commentaire: 'persiste-en-extra', is_active: false });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.equal(patched.body.commentaire, 'persiste-en-extra');

  const refetched = await request(app).get(`/api/v1/clients/${clientId}`).set('Cookie', cookie);
  assert.equal(refetched.body.commentaire, 'persiste-en-extra');
  assert.equal(refetched.body.is_active, false, 'booléen persisté en base');

  // Cycle CRUD fournisseur.
  const supplier = await request(app)
    .post('/api/v1/fournisseurs')
    .set('Cookie', cookie)
    .send({ nom: 'Fournisseur 2b-4', categorie: 'Test' });
  assert.equal(supplier.status, 201, JSON.stringify(supplier.body));
  assert.equal(supplier.body.tenant_id, 1);
  const supplierId = supplier.body.id as number;
  const supplierPatched = await request(app)
    .patch(`/api/v1/fournisseurs/${supplierId}`)
    .set('Cookie', cookie)
    .send({ commentaire: 'fournisseur-extra' });
  assert.equal(supplierPatched.status, 200, JSON.stringify(supplierPatched.body));
  const supplierDetail = await request(app)
    .get(`/api/v1/fournisseurs/${supplierId}`)
    .set('Cookie', cookie);
  assert.equal(supplierDetail.body.commentaire, 'fournisseur-extra');
  assert.equal(supplierDetail.body.categorie, 'Test');

  // Le classement du dashboard lit la même source que la liste.
  const topClients = await request(app)
    .get('/api/v1/dashboard/top-clients')
    .set('Cookie', cookie);
  assert.equal(topClients.status, 200);
  const ranked = topClients.body.clients as Array<{ total_achats: number }>;
  assert.ok(Array.isArray(ranked) && ranked.length >= 4);
  for (let index = 1; index < ranked.length; index++) {
    assert.ok(
      ranked[index - 1].total_achats >= ranked[index].total_achats,
      'classement par total_achats décroissant'
    );
  }

  // Nettoyage.
  await request(app).delete(`/api/v1/clients/${clientId}`).set('Cookie', cookie);
  await request(app).delete(`/api/v1/fournisseurs/${supplierId}`).set('Cookie', cookie);
});

test('a foreign-tenant client stays invisible to the tenant admin', async (t) => {
  if (!(await mysqlReachable())) return t.skip('MySQL indisponible');
  await prepareCommerce();
  const cookie = await login('admin@mihaja.mg'); // tenant 1

  const before = await request(app).get('/api/v1/clients').set('Cookie', cookie);
  assert.equal(before.status, 200);

  let foreignId: number | undefined;
  try {
    const [result] = await getDatabasePool().query(
      `INSERT INTO clients (tenant_id, nom, total_achats) VALUES (2, 'Etranger', 0)`
    );
    foreignId = Number((result as { insertId: number }).insertId);

    // On asserte la propriété exacte (absence de la ligne étrangère) plutôt
    // que l'égalité octet-à-octet : modules.test crée/supprime des clients
    // en parallèle dans le même process runner.
    const after = await request(app).get('/api/v1/clients').set('Cookie', cookie);
    assert.ok(
      !(after.body.items as Array<{ id: number }>).some((client) => client.id === foreignId),
      'un client tenant 2 ne doit pas apparaître'
    );

    const detail = await request(app).get(`/api/v1/clients/${foreignId}`).set('Cookie', cookie);
    assert.equal(detail.status, 404, 'détail cross-tenant en 404');
    const patched = await request(app)
      .patch(`/api/v1/clients/${foreignId}`)
      .set('Cookie', cookie)
      .send({ nom: 'X' });
    assert.equal(patched.status, 404, 'mise à jour cross-tenant refusée');
    const removed = await request(app)
      .delete(`/api/v1/clients/${foreignId}`)
      .set('Cookie', cookie);
    assert.equal(removed.status, 404, 'suppression cross-tenant refusée');

    // Le super admin, lui, voit la ligne (périmètre large).
    const superadmin = await login('superadmin@mihaja.mg');
    const superList = await request(app).get('/api/v1/clients').set('Cookie', superadmin);
    assert.ok(
      (superList.body.items as Array<{ id: number }>).some((client) => client.id === foreignId),
      'le super admin voit toutes les lignes'
    );
  } finally {
    if (foreignId) {
      await getDatabasePool().query('DELETE FROM clients WHERE id = ?', [foreignId]);
    }
  }
});
