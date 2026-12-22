import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { createDb, MetaWarmDb } from '@metawarm/database';
import { Pool } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  public readonly db: MetaWarmDb;
  public readonly pool: Pool;

  constructor() {
    const instance = createDb(process.env.DATABASE_URL);
    this.db = instance.db;
    this.pool = instance.pool;
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
