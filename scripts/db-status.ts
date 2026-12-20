import 'dotenv/config';
import type { RowDataPacket } from 'mysql2';
import {
  checkDatabaseConnection,
  closeDatabase,
  databaseConfig,
  getDatabasePool,
} from '../server/database';

async function listTables(): Promise<string[]> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>(
    'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? ORDER BY table_name',
    [databaseConfig.database]
  );
  return rows.map((row) => String(row.t));
}

async function main() {
  await checkDatabaseConnection();
  console.log(`MySQL OK: ${databaseConfig.host}:${databaseConfig.port}/${databaseConfig.database}`);

  const [tables, migrations] = await Promise.all([
    listTables(),
    getDatabasePool().query<RowDataPacket[]>(
      'SELECT filename FROM schema_migrations ORDER BY filename'
    ),
  ]);

  console.log(`\nMigrations appliquées (${migrations[0].length}) :`);
  for (const row of migrations[0]) console.log(`  - ${row.filename}`);

  console.log(`\nTables (${tables.length}) :`);
  for (const table of tables) console.log(`  - ${table}`);
}

main()
  .catch((error) => {
    console.error('MySQL unavailable:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
