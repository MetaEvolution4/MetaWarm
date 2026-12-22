import { Injectable } from '@nestjs/common';
import { auditLogs } from '@metawarm/database';
import { DatabaseService } from './database.service';

export interface AuditEntry {
  tenantId?: string | null;
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly database: DatabaseService) {}

  async log(entry: AuditEntry): Promise<void> {
    await this.database.db.insert(auditLogs).values({
      tenantId: entry.tenantId ?? null,
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      beforeState: entry.beforeState ?? null,
      afterState: entry.afterState ?? null,
      ipAddress: entry.ipAddress ?? null,
    });
  }
}
