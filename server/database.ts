import fs from 'fs';
import path from 'path';
import mysql, {
  type Pool,
  type PoolConnection,
  type ResultSetHeader,
  type RowDataPacket,
} from 'mysql2/promise';

const toPort = (value: string | undefined, fallback: number): number => {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const databaseConfig = {
  host: process.env.MYSQL_HOST || '127.0.0.1',
  port: toPort(process.env.MYSQL_PORT, 3306),
  database: process.env.MYSQL_DATABASE || 'allmarket',
  user: process.env.MYSQL_USER || 'root',
  password: process.env.MYSQL_PASSWORD || '',
  connectionLimit: toPort(process.env.MYSQL_CONNECTION_LIMIT, 10),
  charset: 'utf8mb4',
  timezone: '+03:00',
};

let pool: Pool | null = null;

export function getDatabasePool(): Pool {
  if (!pool) pool = mysql.createPool(databaseConfig);
  return pool;
}

export async function withDatabaseConnection<T>(
  operation: (connection: PoolConnection) => Promise<T>
): Promise<T> {
  const connection = await getDatabasePool().getConnection();
  try {
    return await operation(connection);
  } finally {
    connection.release();
  }
}

export async function checkDatabaseConnection(): Promise<void> {
  const [rows] = await getDatabasePool().query<RowDataPacket[]>('SELECT 1 AS ok');
  if (!rows.length || rows[0].ok !== 1) {
    throw new Error('MySQL connection check failed');
  }
}

export async function ensureDatabaseExists(): Promise<void> {
  const serverPool = mysql.createPool({
    host: databaseConfig.host,
    port: databaseConfig.port,
    user: databaseConfig.user,
    password: databaseConfig.password,
    connectionLimit: 1,
  });
  try {
    await serverPool.query(
      `CREATE DATABASE IF NOT EXISTS \`${databaseConfig.database}\`
       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await serverPool.end();
  }
}

export async function runMigrations(): Promise<{ applied: number; files: string[] }> {
  await ensureDatabaseExists();
  await getDatabasePool().query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const migrationsDirectory = path.resolve(process.cwd(), 'migrations');
  const files = fs.existsSync(migrationsDirectory)
    ? fs.readdirSync(migrationsDirectory).filter((file) => file.endsWith('.sql')).sort()
    : [];

  let applied = 0;
  const appliedFiles: string[] = [];

  for (const file of files) {
    const [rows] = await getDatabasePool().query<RowDataPacket[]>(
      'SELECT filename FROM schema_migrations WHERE filename = ?',
      [file]
    );
    if (rows.length) continue;

    await withDatabaseConnection(async (connection) => {
      await connection.beginTransaction();
      try {
        const sql = fs.readFileSync(path.join(migrationsDirectory, file), 'utf8');
        for (const statement of sql.split(/;\s*(?:\r?\n|$)/).map((item) => item.trim()).filter(Boolean)) {
          await connection.query(statement);
        }
        await connection.query<ResultSetHeader>(
          'INSERT INTO schema_migrations (filename) VALUES (?)',
          [file]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    });

    applied += 1;
    appliedFiles.push(file);
  }

  return { applied, files: appliedFiles };
}

export async function closeDatabase(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
