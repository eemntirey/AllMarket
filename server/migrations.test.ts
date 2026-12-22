import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';

// ============================================================================
// Tests d'intégration du schéma (Phase 5).
//
// Ces tests tournent contre une base DÉDIÉE, jamais contre la base de dev.
// Le garde-fou `database.endsWith('_test')` fait échouer le test si la
// variable d'environnement pointe ailleurs : on préfère un échec bruyant à une
// base de développement tronquée.
//
// Si MySQL n'est pas joignable, les tests sont marqués « skipped » au lieu
// d'échouer : `npm test` reste vert hors ligne, et la CI (qui fournit un
// service MySQL) les exécute réellement.
// ============================================================================

const TEST_DATABASE = process.env.TEST_MYSQL_DATABASE || 'allmarket_test';

// Doit être positionné AVANT l'import du module database : `databaseConfig`
// est calculé au chargement du module.
process.env.MYSQL_DATABASE = TEST_DATABASE;
process.env.MYSQL_CONNECTION_LIMIT = '2';

const { databaseConfig, runMigrations, closeDatabase, getDatabasePool } =
  await import('../server/database');

after(async () => {
  await closeDatabase();
});

/** Ping serveur SANS base de données, pour distinguer « MySQL absent » d'un vrai bug de schéma. */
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

const reachable = await mysqlReachable();

async function queryOne<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  const [rows] = await getDatabasePool().query(sql, params);
  const list = rows as T[];
  assert.ok(list.length > 0, `aucune ligne pour: ${sql}`);
  return list[0];
}

/**
 * Lecture de colonne insensible à la casse.
 *
 * MySQL 8.0 et MariaDB ne renvoient pas toujours le nom de colonne
 * d'`information_schema` avec la même casse (cf. le test cascade : MySQL 8.0
 * renvoie un libellé différent de MariaDB 10.11, d'où `actual: undefined`).
 * On alias systématiquement les colonnes ET on lit la valeur sans tenir compte
 * de la casse : les deux moteurs passent alors les mêmes tests.
 */
function field(row: Record<string, unknown>, name: string): unknown {
  const key = Object.keys(row).find((column) => column.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : row[key];
}

async function columnNames(table: string): Promise<string[]> {
  const [rows] = await getDatabasePool().query(
    'SELECT column_name AS c FROM information_schema.columns WHERE table_schema = ? AND table_name = ?',
    [databaseConfig.database, table]
  );
  return (rows as Array<{ c: string }>).map((row) => row.c);
}

test('migrations create the full schema on a dedicated _test database', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  assert.ok(
    databaseConfig.database.endsWith('_test'),
    `refus de travailler sur "${databaseConfig.database}" : le nom doit se terminer par _test`
  );

  const result = await runMigrations();
  const [migrationRows] = await getDatabasePool().query(
    'SELECT filename FROM schema_migrations'
  );
  const migrationFiles = (migrationRows as Array<{ filename: string }>).map((row) => row.filename);
  assert.ok(
    migrationFiles.length >= 5,
    `au moins 5 migrations attendues, ${migrationFiles.length} enregistrées`
  );

  const [rows] = await getDatabasePool().query(
    'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ?',
    [databaseConfig.database]
  );
  const tables = new Set((rows as Array<{ t: string }>).map((row) => row.t));

  const expected = [
    'tenants', 'users', 'sessions', 'products', 'orders', 'order_items', 'order_status_history', 'audit_logs',
    'clients', 'fournisseurs', 'sales', 'sale_items', 'invoices', 'invoice_payments', 'payments',
    'entrepots', 'livreurs', 'vehicules', 'itineraires', 'livraisons', 'livraison_suivis',
  ];
  const missing = expected.filter((table) => !tables.has(table));
  assert.deepEqual(missing, [], `tables manquantes: ${missing.join(', ')}`);
});

test('running migrations twice is idempotent', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');

  await runMigrations();
  const second = await runMigrations();
  assert.equal(second.applied, 0, 'la seconde exécution ne doit rien réappliquer');
});

test('critical uniqueness constraints are enforced', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();

  const uniqueKeys = await queryOne<{ c: string; k: string }>(
    `SELECT column_name AS c, index_name AS k
       FROM information_schema.statistics
      WHERE table_schema = ? AND non_unique = 0 AND table_name = 'orders' AND column_name = 'idempotency_key'`,
    [databaseConfig.database]
  );
  assert.equal(uniqueKeys.c, 'idempotency_key');
  // La clause WHERE filtre déjà `non_unique = 0` : atteindre cette ligne prouve
  // que la contrainte UNIQUE existe (anti double-paiement).
  assert.ok(uniqueKeys.k.length > 0);

  const emailUnique = await queryOne<{ c: string }>(
    `SELECT column_name AS c FROM information_schema.statistics
      WHERE table_schema = ? AND non_unique = 0 AND table_name = 'users' AND column_name = 'email'`,
    [databaseConfig.database]
  );
  assert.equal(emailUnique.c, 'email');

  const referenceUnique = await queryOne<{ c: string }>(
    `SELECT column_name AS c FROM information_schema.statistics
      WHERE table_schema = ? AND non_unique = 0 AND table_name = 'livraisons' AND column_name = 'reference'`,
    [databaseConfig.database]
  );
  assert.equal(referenceUnique.c, 'reference');
});

test('orders include persistent payment and status history fields', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();
  const orderColumns = await columnNames('orders');
  assert.ok(orderColumns.includes('paid_at'));
  assert.ok(orderColumns.includes('idempotency_key'));
  const historyColumns = await columnNames('order_status_history');
  for (const column of ['order_id', 'statut', 'commentaire', 'created_at']) {
    assert.ok(historyColumns.includes(column), `order_status_history.${column} manquante`);
  }
});

test('product ids are generated by MySQL', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();
  // Aliased + lecture insensible à la casse : MySQL 8.0 renvoie `EXTRA` en
  // majuscules dans information_schema, MariaDB en minuscules — sans l'alias,
  // `row.extra` est `undefined` sur MySQL et le test plante en TypeError.
  const id = await queryOne<Record<string, unknown>>(
    `SELECT extra AS c FROM information_schema.columns
      WHERE table_schema = ? AND table_name = 'products' AND column_name = 'id'`,
    [databaseConfig.database]
  );
  assert.equal(String(field(id, 'c') ?? '').toUpperCase(), 'AUTO_INCREMENT');
});

test('delivery tracking rows cascade when their delivery is deleted', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();

  const fk = await queryOne<Record<string, unknown>>(
    `SELECT delete_rule AS delete_rule
       FROM information_schema.referential_constraints
      WHERE constraint_schema = ? AND table_name = 'livraison_suivis'
        AND referenced_table_name = 'livraisons'`,
    [databaseConfig.database]
  );
  assert.equal(
    String(field(fk, 'delete_rule') ?? '').toUpperCase(),
    'CASCADE',
    'un suivi doit disparaître avec sa livraison'
  );
});

test('all business tables use utf8mb4', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();

  const [rows] = await getDatabasePool().query(
    `SELECT table_name AS t, table_collation AS c FROM information_schema.tables
      WHERE table_schema = ? AND table_type = 'BASE TABLE'`,
    [databaseConfig.database]
  );
  const wrong = (rows as Array<{ t: string; c: string }>)
    .filter((row) => !row.c.includes('utf8mb4'))
    .map((row) => `${row.t}=${row.c}`);

  assert.deepEqual(wrong, [], `collations non utf8mb4: ${wrong.join(', ')}`);
});

test('column sets match the Phase 2 serialization contract', async (t) => {
  if (!reachable) return t.skip('MySQL indisponible');
  await runMigrations();

  // Colonnes canoniques : les alias (total, total_ttc, lignes[], suivis[]) sont
  // régénérés par le sérialiseur, jamais stockés — cf. docs/ARCHITECTURE.md.
  const salesColumns = await columnNames('sales');
  for (const column of ['montant_ht', 'tva', 'montant_ttc', 'statut', 'mode_paiement']) {
    assert.ok(salesColumns.includes(column), `sales.${column} manquante`);
  }
  assert.ok(!salesColumns.includes('total_ttc'), 'sales.total_ttc ne doit pas être stockée (alias)');

  const invoiceColumns = await columnNames('invoices');
  assert.ok(invoiceColumns.includes('montant_paye'), 'invoices.montant_paye manquante');
  assert.ok(!invoiceColumns.includes('paiements'), 'invoices.paiements est une table, pas une colonne');

  const livraisonColumns = await columnNames('livraisons');
  assert.ok(livraisonColumns.includes('date_prevue'), 'livraisons.date_prevue manquante');
  assert.ok(!livraisonColumns.includes('suivis'), 'livraisons.suivis est une table, pas une colonne');
});
