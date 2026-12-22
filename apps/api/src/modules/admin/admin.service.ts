import { Injectable, NotFoundException } from '@nestjs/common';
import {
  tenants,
  phoneAccounts,
  subscriptions,
  plans,
  invoices,
  payments,
  auditLogs,
  systemSettings,
  jobExecutions,
  eq,
  desc,
  sql,
} from '@metawarm/database';
import {
  ConnectionStatus,
  FinancialStatus,
  InvoiceStatus,
  NetworkStatus,
  PaymentMethod,
  RegistrationStatus,
  SubscriptionStatus,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../billing/billing.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditService: AuditService,
    private readonly billingService: BillingService,
  ) {}

  async getExecutiveDashboard() {
    const allTenants = await this.database.db.select().from(tenants);
    const allPhones = await this.database.db.select().from(phoneAccounts);
    const allInvoices = await this.database.db.select().from(invoices);
    const activeSubs = await this.database.db
      .select({ sub: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id));

    const [opSettings] = await this.database.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'operational_limits'))
      .limit(1);
    const operationalCostPerNumber =
      Number((opSettings?.value as Record<string, number>)?.operationalCostPerNumberBrl) || 8.5;

    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const mrr = activeSubs
      .filter((r) => r.sub.status === SubscriptionStatus.ACTIVE)
      .reduce((acc, r) => acc + Number(r.plan.pricePerNumber) * r.sub.quantityNumbers, 0);

    const receivedRevenue = allInvoices
      .filter((i) => i.status === InvoiceStatus.PAID)
      .reduce((acc, i) => acc + Number(i.totalAmount), 0);

    const overdueRevenue = allInvoices
      .filter((i) => i.status === InvoiceStatus.OVERDUE)
      .reduce((acc, i) => acc + Number(i.totalAmount), 0);

    const canceledCount = activeSubs.filter((r) => r.sub.status === SubscriptionStatus.CANCELED).length;
    const churnRatePct =
      activeSubs.length > 0 ? Number(((canceledCount / activeSubs.length) * 100).toFixed(2)) : 0;

    return {
      clients: {
        total: allTenants.length,
        active: allTenants.filter((t) => t.registrationStatus === RegistrationStatus.ACTIVE).length,
        overdue: allTenants.filter((t) => t.financialStatus === FinancialStatus.OVERDUE || t.financialStatus === FinancialStatus.SUSPENDED).length,
        blocked: allTenants.filter((t) => t.registrationStatus === RegistrationStatus.BLOCKED).length,
        trial: allTenants.filter((t) => t.financialStatus === FinancialStatus.TRIAL).length,
        newLast30Days: allTenants.filter((t) => t.createdAt >= thirtyDaysAgo).length,
      },
      phones: {
        total: allPhones.length,
        connected: allPhones.filter((p) => p.connectionStatus === ConnectionStatus.CONNECTED).length,
        activeInNetwork: allPhones.filter((p) => p.networkStatus === NetworkStatus.PARTICIPATING).length,
        suspended: allPhones.filter((p) => p.networkStatus === NetworkStatus.SUSPENDED_DELINQUENCY).length,
      },
      revenue: {
        mrr: Number(mrr.toFixed(2)),
        received: Number(receivedRevenue.toFixed(2)),
        overdue: Number(overdueRevenue.toFixed(2)),
        churnRatePct,
        operationalCostPerNumber,
        estimatedMonthlyCost: Number((allPhones.length * operationalCostPerNumber).toFixed(2)),
      },
    };
  }

  async listTenants() {
    const list = await this.database.db.select().from(tenants).orderBy(desc(tenants.createdAt));
    const counts = await this.database.db
      .select({
        tenantId: phoneAccounts.tenantId,
        totalPhones: sql<number>`count(*)::int`,
        connectedPhones: sql<number>`count(*) filter (where ${phoneAccounts.connectionStatus} = 'CONNECTED')::int`,
      })
      .from(phoneAccounts)
      .groupBy(phoneAccounts.tenantId);

    const countMap = new Map(counts.map((c) => [c.tenantId, c]));
    return list.map((t) => ({
      ...t,
      totalPhones: countMap.get(t.id)?.totalPhones ?? 0,
      connectedPhones: countMap.get(t.id)?.connectedPhones ?? 0,
    }));
  }

  async updateTenant(
    tenantId: string,
    actorUserId: string,
    dto: {
      legalName?: string;
      contractedNumbers?: number;
      dueDate?: string;
      customDiscountPct?: number;
      planCode?: string;
    },
  ) {
    const [existing] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!existing) throw new NotFoundException('Cliente não encontrado');

    await this.database.db
      .update(tenants)
      .set({
        ...(dto.legalName ? { legalName: dto.legalName } : {}),
        ...(dto.contractedNumbers !== undefined ? { contractedNumbers: dto.contractedNumbers } : {}),
        ...(dto.dueDate ? { dueDate: dto.dueDate } : {}),
        updatedAt: new Date(),
      })
      .where(eq(tenants.id, tenantId));

    if (dto.planCode || dto.contractedNumbers !== undefined) {
      await this.billingService.changePlanOrQuantity(tenantId, {
        planCode: dto.planCode,
        quantityNumbers: dto.contractedNumbers,
        actorUserId,
      });
    }

    if (dto.customDiscountPct !== undefined) {
      await this.database.db
        .update(subscriptions)
        .set({ customDiscountPct: dto.customDiscountPct.toFixed(2), updatedAt: new Date() })
        .where(eq(subscriptions.tenantId, tenantId));
    }

    await this.auditService.log({
      tenantId,
      actorUserId,
      action: 'ADMIN_TENANT_UPDATED',
      entityType: 'tenant',
      entityId: tenantId,
      afterState: dto,
    });

    return { updated: true };
  }

  async suspendTenantManual(tenantId: string, actorUserId: string, reason: string) {
    await this.database.db
      .update(tenants)
      .set({ registrationStatus: RegistrationStatus.BLOCKED, blockReason: reason, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));

    await this.billingService.suspendTenantForDelinquency(tenantId, `Bloqueio administrativo: ${reason}`, actorUserId);
    return { suspended: true };
  }

  async reactivateTenantManual(tenantId: string, actorUserId: string) {
    await this.billingService.reactivateTenantAfterPayment(tenantId, actorUserId);
    return { reactivated: true };
  }

  async listAllInvoices() {
    return this.database.db
      .select({
        invoice: invoices,
        tenantName: tenants.legalName,
      })
      .from(invoices)
      .innerJoin(tenants, eq(invoices.tenantId, tenants.id))
      .orderBy(desc(invoices.createdAt))
      .limit(100);
  }

  async recordManualPayment(invoiceId: string, actorUserId: string, method: PaymentMethod) {
    return this.billingService.confirmInvoicePayment({
      invoiceId,
      method,
      isManual: true,
      recordedByUserId: actorUserId,
    });
  }

  async listAuditLogs(limit = 100) {
    return this.database.db
      .select()
      .from(auditLogs)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit);
  }

  async listJobExecutions(limit = 100) {
    return this.database.db
      .select()
      .from(jobExecutions)
      .orderBy(desc(jobExecutions.startedAt))
      .limit(limit);
  }

  async listSystemSettings() {
    return this.database.db.select().from(systemSettings);
  }

  async updateSystemSetting(key: string, value: Record<string, unknown>, actorUserId: string) {
    const existing = await this.database.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, key))
      .limit(1);

    if (existing.length > 0) {
      await this.database.db
        .update(systemSettings)
        .set({ value, updatedAt: new Date() })
        .where(eq(systemSettings.key, key));
    } else {
      await this.database.db.insert(systemSettings).values({ key, value });
    }

    await this.auditService.log({
      actorUserId,
      action: 'SYSTEM_SETTING_UPDATED',
      entityType: 'system_setting',
      entityId: key,
      afterState: value,
    });

    return { key, value };
  }
}
