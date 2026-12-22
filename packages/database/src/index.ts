import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export function createDb(connectionString?: string) {
  const pool = new Pool({
    connectionString:
      connectionString ||
      process.env.DATABASE_URL ||
      'postgresql://metawarm:metawarm_dev_secret@localhost:5432/metawarm',
    max: 20,
  });

  return {
    db: drizzle(pool, { schema }),
    pool,
  };
}

export type MetaWarmDb = ReturnType<typeof createDb>['db'];
export * from './schema';
export { eq, and, or, ne, desc, asc, sql, gte, lte, gt, lt, inArray, isNull, isNotNull } from 'drizzle-orm';
