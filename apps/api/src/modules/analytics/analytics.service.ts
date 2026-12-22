import { Injectable } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import {
  phoneAccounts,
  networkParticipants,
  testSessions,
  messages,
  tenants,
  eq,
  and,
  gte,
  lte,
  sql,
} from '@metawarm/database';
import {
  ConnectionStatus,
  MessageDirection,
  NetworkStatus,
  ReplyStatus,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';

export type PeriodPreset = 'today' | 'yesterday' | '7d' | '15d' | '30d' | 'custom';

@Injectable()
export class AnalyticsService {
  constructor(private readonly database: DatabaseService) {}

  resolveDateRange(preset: PeriodPreset, start?: string, end?: string) {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let from = startOfToday;
    let to = now;

    switch (preset) {
      case 'yesterday':
        from = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
        to = new Date(startOfToday.getTime() - 1);
        break;
      case '7d':
        from = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '15d':
        from = new Date(now.getTime() - 15 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        from = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case 'custom':
        if (start) from = new Date(start);
        if (end) to = new Date(end);
        break;
      case 'today':
      default:
        from = startOfToday;
        break;
    }
    return { from, to };
  }

  /**
   * Real-time Dashboard KPIs (Section 10 + Section 23 mandatory auto-reply stats).
   * Zero fictional/hardcoded numbers.
   */
  async getDashboardKpis(tenantId: string) {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    const [onlineGlobal] = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(networkParticipants)
      .where(
        and(
          eq(networkParticipants.isActiveInNetwork, true),
          eq(networkParticipants.isEligible, true),
        ),
      );

    const myPhones = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId));

    const registeredCount = myPhones.length;
    const connectedCount = myPhones.filter((p) => p.connectionStatus === ConnectionStatus.CONNECTED).length;
    const activeInNetworkCount = myPhones.filter((p) => p.networkStatus === NetworkStatus.PARTICIPATING).length;
    const disconnectedCount = myPhones.filter(
      (p) =>
        p.connectionStatus === ConnectionStatus.DISCONNECTED ||
        p.connectionStatus === ConnectionStatus.AWAITING_CONNECTION ||
        p.connectionStatus === ConnectionStatus.CONNECTION_ERROR,
    ).length;
    const restrictedCount = myPhones.filter(
      (p) =>
        p.connectionStatus === ConnectionStatus.PROVIDER_RESTRICTED ||
        p.networkStatus === NetworkStatus.SUSPENDED_DELINQUENCY,
    ).length;

    const [activeSessions] = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(testSessions)
      .where(and(eq(testSessions.initiatorTenantId, tenantId), eq(testSessions.status, 'ACTIVE')));

    const [todayMsgs] = await this.database.db
      .select({
        sentToday: sql<number>`count(*) filter (where ${messages.direction} = 'OUTBOUND')::int`,
        receivedToday: sql<number>`count(*) filter (where ${messages.direction} = 'INBOUND')::int`,
      })
      .from(messages)
      .where(and(eq(messages.tenantId, tenantId), gte(messages.createdAt, startOfToday)));

    // Section 23 mandatory auto-reply metrics (eligible test messages)
    const [autoReplyStats] = await this.database.db
      .select({
        receivedEligible: sql<number>`count(*) filter (where ${messages.direction} = 'INBOUND' and ${messages.isExternalPrivate} = false and ${messages.testSessionId} is not null)::int`,
        replied: sql<number>`count(*) filter (where ${messages.replyStatus} = 'REPLIED')::int`,
        pending: sql<number>`count(*) filter (where ${messages.replyStatus} = 'PENDING')::int`,
        failed: sql<number>`count(*) filter (where ${messages.replyStatus} = 'FAILED')::int`,
      })
      .from(messages)
      .where(eq(messages.tenantId, tenantId));

    const receivedEligible = autoReplyStats?.receivedEligible ?? 0;
    const replied = autoReplyStats?.replied ?? 0;
    const replyRatePct = receivedEligible > 0 ? Number(((replied / receivedEligible) * 100).toFixed(2)) : 100;

    return {
      networkMasterEnabled: tenant?.networkMasterEnabled ?? false,
      financialStatus: tenant?.financialStatus ?? 'CURRENT',
      contractedNumbers: tenant?.contractedNumbers ?? 0,
      onlineInNetwork: onlineGlobal?.count ?? 0,
      myRegisteredNumbers: registeredCount,
      myConnectedNumbers: connectedCount,
      myActiveInNetwork: activeInNetworkCount,
      activeSessions: activeSessions?.count ?? 0,
      messagesSentToday: todayMsgs?.sentToday ?? 0,
      messagesReceivedToday: todayMsgs?.receivedToday ?? 0,
      disconnectedNumbers: disconnectedCount,
      restrictedNumbers: restrictedCount,
      autoReply: {
        received: receivedEligible,
        replied,
        pending: autoReplyStats?.pending ?? 0,
        failed: autoReplyStats?.failed ?? 0,
        replyRatePct,
      },
    };
  }

  async getPeriodReport(
    tenantId: string,
    preset: PeriodPreset,
    phoneAccountId?: string,
    start?: string,
    end?: string,
  ) {
    const { from, to } = this.resolveDateRange(preset, start, end);

    const conditions = [
      eq(messages.tenantId, tenantId),
      gte(messages.createdAt, from),
      lte(messages.createdAt, to),
    ];
    if (phoneAccountId) {
      conditions.push(eq(messages.phoneAccountId, phoneAccountId));
    }

    const [summary] = await this.database.db
      .select({
        sent: sql<number>`count(*) filter (where ${messages.direction} = 'OUTBOUND')::int`,
        received: sql<number>`count(*) filter (where ${messages.direction} = 'INBOUND')::int`,
        delivered: sql<number>`count(*) filter (where ${messages.deliveryStatus} in ('DELIVERED', 'READ', 'SENT'))::int`,
        failed: sql<number>`count(*) filter (where ${messages.deliveryStatus} = 'FAILED')::int`,
      })
      .from(messages)
      .where(and(...conditions));

    const total = (summary?.sent ?? 0) + (summary?.received ?? 0);
    const deliveryRatePct = total > 0 ? Number((((summary?.delivered ?? 0) / total) * 100).toFixed(2)) : 100;
    const failureRatePct = total > 0 ? Number((((summary?.failed ?? 0) / total) * 100).toFixed(2)) : 0;

    const dailySeries = await this.database.db
      .select({
        day: sql<string>`to_char(${messages.createdAt}, 'YYYY-MM-DD')`,
        sent: sql<number>`count(*) filter (where ${messages.direction} = 'OUTBOUND')::int`,
        received: sql<number>`count(*) filter (where ${messages.direction} = 'INBOUND')::int`,
        failed: sql<number>`count(*) filter (where ${messages.deliveryStatus} = 'FAILED')::int`,
      })
      .from(messages)
      .where(and(...conditions))
      .groupBy(sql`to_char(${messages.createdAt}, 'YYYY-MM-DD')`)
      .orderBy(sql`to_char(${messages.createdAt}, 'YYYY-MM-DD')`);

    return {
      period: { preset, from: from.toISOString(), to: to.toISOString() },
      summary: {
        sent: summary?.sent ?? 0,
        received: summary?.received ?? 0,
        delivered: summary?.delivered ?? 0,
        failed: summary?.failed ?? 0,
        deliveryRatePct,
        failureRatePct,
      },
      dailySeries,
    };
  }

  async exportCsv(tenantId: string, preset: PeriodPreset, phoneAccountId?: string, start?: string, end?: string) {
    const report = await this.getPeriodReport(tenantId, preset, phoneAccountId, start, end);
    const lines = ['Data,Enviadas,Recebidas,Falhas'];
    for (const row of report.dailySeries) {
      lines.push(`${row.day},${row.sent},${row.received},${row.failed}`);
    }
    return lines.join('\n');
  }

  async exportExcel(tenantId: string, preset: PeriodPreset, phoneAccountId?: string, start?: string, end?: string): Promise<Buffer> {
    const report = await this.getPeriodReport(tenantId, preset, phoneAccountId, start, end);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Relatorio MetaWarm');
    ws.columns = [
      { header: 'Data', key: 'day', width: 16 },
      { header: 'Mensagens Enviadas', key: 'sent', width: 22 },
      { header: 'Mensagens Recebidas', key: 'received', width: 22 },
      { header: 'Falhas', key: 'failed', width: 14 },
    ];
    for (const row of report.dailySeries) {
      ws.addRow(row);
    }
    const buf = await wb.xlsx.writeBuffer();
    return Buffer.from(buf);
  }
}
