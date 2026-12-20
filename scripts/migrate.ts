import 'dotenv/config';
import { runMigrations, closeDatabase } from '../server/database';

runMigrations()
  .then(async (result) => {
    console.log(`MySQL migrations complete: ${result.applied} applied`);
    if (result.files.length) console.log(result.files.join('\n'));
  })
  .catch((error) => {
    console.error('MySQL migration failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
