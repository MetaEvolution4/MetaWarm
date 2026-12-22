import 'dotenv/config';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDb } from './index';
import * as path from 'path';

async function runMigrations() {
  const { db, pool } = createDb();
  console.log('[MetaWarm Migrate] Applying SQL migrations...');
  await migrate(db, { migrationsFolder: path.resolve(__dirname, '../drizzle') });
  console.log('[MetaWarm Migrate] Migrations applied successfully.');
  await pool.end();
}

runMigrations().catch((err) => {
  console.error('[MetaWarm Migrate] Error:', err);
  process.exit(1);
});
