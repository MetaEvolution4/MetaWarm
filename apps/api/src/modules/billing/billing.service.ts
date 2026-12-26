import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import {
  plans,
  coupons,
  subscriptions,
  invoices,
  payments,
  paymentWebhooks,
  tenants,
  phoneAccounts,
  networkParticipants,
  testSessions,
  eq,
  and,
  or,
  desc,
  inArray,
} from '@metawarm/database';
import {
  ConnectionStatus,
  FinancialStatus,
  InvoiceStatus,
  NetworkStatus,
  NotificationEventType,
  PaymentMethod,
  SubscriptionStatus,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { AsaasGatewayService } from './asaas.gateway';

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly auditService: AuditService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeGateway,
    private readonly asaas: AsaasGatewayService,
  ) {}

  async listPlans() {
    return this.database.db.select().from(plans).where(eq(plans.isActive, true));
  }

  async getTenantBillingOverview(tenantId: string) {
    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    const [sub] = await this.database.db
      .select({
        subscription: subscriptions,
        plan: plans,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(subscriptions.tenantId, tenantId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);

    const tenantInvoices = await this.database.db
      .select()
      .from(invoices)
      .where(eq(invoices.tenantId, tenantId))
      .orderBy(desc(invoices.createdAt))
      .limit(24);

    return {
      tenant,
      subscription: sub?.subscription ?? null,
      plan: sub?.plan ?? null,
      invoices: tenantInvoices,
    };
  }

  calculateChargeAmount(params: {
    pricePerNumber: number;
    quantity: number;
    volumeDiscounts?: Array<{ minNumbers: number; discountPct: number }>;
    customDiscountPct?: number;
    couponDiscount?: { type: 'PERCENT' | 'FIXED'; value: number } | null;
    proRataFactor?: number;
  }) {
    const baseSubtotal = params.pricePerNumber * params.quantity * (params.proRataFactor ?? 1);
    let volumePct = 0;
    if (params.volumeDiscounts?.length) {
      for (const tier of params.volumeDiscounts) {
        if (params.quantity >= tier.minNumbers && tier.discountPct > volumePct) {
          volumePct = tier.discountPct;
        }
      }
    }
    const pctTotal = Math.min(80, volumePct + (params.customDiscountPct || 0));
    let discountAmount = baseSubtotal * (pctTotal / 100);

    if (params.couponDiscount) {
      if (params.couponDiscount.type === 'PERCENT') {
        discountAmount += baseSubtotal * (params.couponDiscount.value / 100);
      } else {
        discountAmount += params.couponDiscount.value;
      }
    }

    const total = Math.max(0, Number((baseSubtotal - discountAmount).toFixed(2)));
    return {
      subtotal: Number(baseSubtotal.toFixed(2)),
      discountAmount: Number(Math.min(baseSubtotal, discountAmount).toFixed(2)),
      total,
    };
  }

  async generateInvoiceForTenant(
    tenantId: string,
    method: PaymentMethod = PaymentMethod.PIX,
    couponCode?: string,
  ) {
    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundException('Cliente não encontrado');

    const [subRow] = await this.database.db
      .select({ sub: subscriptions, plan: plans })
      .from(subscriptions)
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(eq(subscriptions.tenantId, tenantId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);

    if (!subRow) throw new BadRequestException('Assinatura ativa não encontrada');

    let couponDiscount: { type: 'PERCENT' | 'FIXED'; value: number } | null = null;
    if (couponCode) {
      const [coupon] = await this.database.db
        .select()
        .from(coupons)
        .where(and(eq(coupons.code, couponCode.toUpperCase()), eq(coupons.isActive, true)))
        .limit(1);
      if (coupon && (!coupon.validUntil || coupon.validUntil > new Date())) {
        couponDiscount = {
          type: coupon.discountType as 'PERCENT' | 'FIXED',
          value: Number(coupon.discountValue),
        };
      }
    }

    const calc = this.calculateChargeAmount({
      pricePerNumber: Number(subRow.plan.pricePerNumber),
      quantity: subRow.sub.quantityNumbers,
      volumeDiscounts: subRow.plan.volumeDiscounts || [],
      customDiscountPct: Number(subRow.sub.customDiscountPct || 0),
      couponDiscount,
    });

    const now = new Date();
    const dueDate = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const referencePeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const charge = await this.asaas.createCharge({
      tenantId,
      customerName: tenant.legalName,
      customerEmail: tenant.email,
      customerCpfCnpj: tenant.documentNumber,
      amount: calc.total,
      dueDate,
      method,
      description: `MetaWarm Plano ${subRow.plan.name} (${subRow.sub.quantityNumbers} número(s)) - ${referencePeriod}`,
    });

    const [invoice] = await this.database.db
      .insert(invoices)
      .values({
        tenantId,
        subscriptionId: subRow.sub.id,
        referencePeriod,
        subtotalAmount: calc.subtotal.toFixed(2),
        discountAmount: calc.discountAmount.toFixed(2),
        totalAmount: calc.total.toFixed(2),
        status: InvoiceStatus.PENDING,
        dueDate,
        paymentMethod: method,
        gatewayInvoiceId: charge.gatewayInvoiceId,
        paymentUrl: charge.paymentUrl,
        pixQrCode: charge.pixQrCode ?? null,
        pixCopyPaste: charge.pixCopyPaste ?? null,
        boletoBarcode: charge.boletoBarcode ?? null,
      })
      .returning();

    await this.notifications.notify({
      tenantId,
      eventType: NotificationEventType.INVOICE_GENERATED,
      title: `Nova cobrança gerada (${referencePeriod})`,
      body: `Cobrança de R$ ${calc.total.toFixed(2)} com vencimento em ${dueDate}.`,
    });

    return invoice;
  }

  async changePlanOrQuantity(
    tenantId: string,
    params: { planCode?: string; quantityNumbers?: number; actorUserId?: string },
  ) {
    const [sub] = await this.database.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.tenantId, tenantId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);
    if (!sub) throw new NotFoundException('Assinatura não encontrada');

    let planId = sub.planId;
    if (params.planCode) {
      const [newPlan] = await this.database.db
        .select()
        .from(plans)
        .where(eq(plans.code, params.planCode))
        .limit(1);
      if (!newPlan) throw new NotFoundException('Plano não encontrado');
      planId = newPlan.id;
    }

    const quantity = params.quantityNumbers ?? sub.quantityNumbers;

    await this.database.db
      .update(subscriptions)
      .set({ planId, quantityNumbers: quantity, updatedAt: new Date() })
      .where(eq(subscriptions.id, sub.id));

    await this.database.db
      .update(tenants)
      .set({ contractedNumbers: quantity, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));

    await this.notifications.notify({
      tenantId,
      eventType: NotificationEventType.PLAN_CHANGED,
      title: 'Alteração de plano/cota concluída',
      body: `Sua assinatura foi atualizada para ${quantity} número(s) contratado(s).`,
    });

    await this.auditService.log({
      tenantId,
      actorUserId: params.actorUserId ?? null,
      action: 'PLAN_CHANGED',
      entityType: 'subscription',
      entityId: sub.id,
      afterState: { planId, quantityNumbers: quantity },
    });

    return { updated: true, planId, quantityNumbers: quantity };
  }

  /**
   * Idempotent Asaas Payment Webhook Handler
   */
  async handleAsaasWebhook(
    tokenHeader: string | undefined,
    payload: { id?: string; event?: string; payment?: { id?: string; value?: number; billingType?: string } },
  ) {
    const signatureValid = this.asaas.validateWebhookToken(tokenHeader);
    if (!signatureValid) {
      throw new UnauthorizedException('Token de webhook Asaas inválido');
    }

    const externalEventId = payload.id || `${payload.event}_${payload.payment?.id || Date.now()}`;
    const eventType = payload.event || 'UNKNOWN';

    // Strict idempotency check
    const existing = await this.database.db
      .select()
      .from(paymentWebhooks)
      .where(
        and(
          eq(paymentWebhooks.gateway, 'ASAAS'),
          eq(paymentWebhooks.externalEventId, externalEventId),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      return { idempotent: true, status: 'ALREADY_PROCESSED' };
    }

    const [webhookRow] = await this.database.db
      .insert(paymentWebhooks)
      .values({
        gateway: 'ASAAS',
        externalEventId,
        eventType,
        rawPayload: payload as Record<string, unknown>,
        signatureValid: true,
        processingStatus: 'RECEIVED',
      })
      .returning();

    try {
      const gatewayPaymentId = payload.payment?.id;
      if (
        gatewayPaymentId &&
        (eventType === 'PAYMENT_RECEIVED' || eventType === 'PAYMENT_CONFIRMED')
      ) {
        const [invoice] = await this.database.db
          .select()
          .from(invoices)
          .where(eq(invoices.gatewayInvoiceId, gatewayPaymentId))
          .limit(1);

        if (invoice) {
          await this.confirmInvoicePayment({
            invoiceId: invoice.id,
            gatewayPaymentId,
            amount: payload.payment?.value ?? Number(invoice.totalAmount),
            method: invoice.paymentMethod as PaymentMethod,
            isManual: false,
          });
        }
      }

      await this.database.db
        .update(paymentWebhooks)
        .set({ processingStatus: 'PROCESSED', processedAt: new Date() })
        .where(eq(paymentWebhooks.id, webhookRow.id));

      return { idempotent: false, status: 'PROCESSED' };
    } catch (err) {
      await this.database.db
        .update(paymentWebhooks)
        .set({
          processingStatus: 'FAILED',
          errorMessage: (err as Error).message,
          processedAt: new Date(),
        })
        .where(eq(paymentWebhooks.id, webhookRow.id));
      throw err;
    }
  }

  /**
   * Settles invoice and triggers automatic reactivation if tenant was suspended (Section 14).
   */
  async confirmInvoicePayment(params: {
    invoiceId: string;
    expectedTenantId?: string;
    gatewayPaymentId?: string;
    amount?: number;
    method?: PaymentMethod;
    isManual?: boolean;
    recordedByUserId?: string;
  }) {
    const [invoice] = await this.database.db
      .select()
      .from(invoices)
      .where(
        params.expectedTenantId
          ? and(eq(invoices.id, params.invoiceId), eq(invoices.tenantId, params.expectedTenantId))
          : eq(invoices.id, params.invoiceId),
      )
      .limit(1);
    if (!invoice) throw new NotFoundException('Fatura não encontrada');

    if (invoice.status === InvoiceStatus.PAID) {
      return { alreadyPaid: true, invoice };
    }

    const now = new Date();
    await this.database.db
      .update(invoices)
      .set({ status: InvoiceStatus.PAID, paidAt: now, updatedAt: now })
      .where(eq(invoices.id, invoice.id));

    await this.database.db
      .insert(payments)
      .values({
        tenantId: invoice.tenantId,
        invoiceId: invoice.id,
        amount: (params.amount ?? Number(invoice.totalAmount)).toFixed(2),
        method: params.method || invoice.paymentMethod,
        status: 'CONFIRMED',
        gatewayPaymentId: params.gatewayPaymentId || `manual_${invoice.id}_${Date.now()}`,
        isManual: Boolean(params.isManual),
        recordedByUserId: params.recordedByUserId ?? null,
        confirmedAt: now,
      })
      .onConflictDoNothing();

    await this.notifications.notify({
      tenantId: invoice.tenantId,
      eventType: NotificationEventType.PAYMENT_CONFIRMED,
      title: 'Pagamento confirmado',
      body: `Recebemos o pagamento da fatura ${invoice.referencePeriod} (R$ ${invoice.totalAmount}).`,
    });

    // Check if tenant was suspended and reactivate automatically
    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, invoice.tenantId))
      .limit(1);

    if (tenant && (tenant.financialStatus === FinancialStatus.SUSPENDED || tenant.financialStatus === FinancialStatus.OVERDUE)) {
      await this.reactivateTenantAfterPayment(tenant.id, params.recordedByUserId);
    }

    return { paid: true, invoiceId: invoice.id };
  }

  /**
   * Section 14: Automatic Delinquency Enforcement
   * Suspends ONLY MetaWarm services (never touches personal WhatsApp).
   */
  @Cron(CronExpression.EVERY_HOUR)
  async runDelinquencyCheck() {
    const today = new Date();
    const todayStr = today.toISOString().slice(0, 10);

    const pendingInvoices = await this.database.db
      .select({
        invoice: invoices,
        sub: subscriptions,
        plan: plans,
      })
      .from(invoices)
      .innerJoin(subscriptions, eq(invoices.subscriptionId, subscriptions.id))
      .innerJoin(plans, eq(subscriptions.planId, plans.id))
      .where(inArray(invoices.status, [InvoiceStatus.PENDING, InvoiceStatus.OVERDUE]));

    let suspendedCount = 0;

    for (const row of pendingInvoices) {
      if (row.invoice.dueDate < todayStr) {
        if (row.invoice.status === InvoiceStatus.PENDING) {
          await this.database.db
            .update(invoices)
            .set({ status: InvoiceStatus.OVERDUE, updatedAt: today })
            .where(eq(invoices.id, row.invoice.id));

          await this.database.db
            .update(tenants)
            .set({ financialStatus: FinancialStatus.OVERDUE, updatedAt: today })
            .where(eq(tenants.id, row.invoice.tenantId));

          await this.notifications.notify({
            tenantId: row.invoice.tenantId,
            eventType: NotificationEventType.PAYMENT_OVERDUE,
            title: 'Fatura em atraso',
            body: `A fatura ${row.invoice.referencePeriod} venceu em ${row.invoice.dueDate}. Regularize dentro do período de tolerância (${row.plan.gracePeriodDays} dias) para evitar suspensão.`,
          });
        }

        const dueMs = new Date(`${row.invoice.dueDate}T00:00:00Z`).getTime();
        const graceMs = row.plan.gracePeriodDays * 24 * 60 * 60 * 1000;

        if (today.getTime() > dueMs + graceMs) {
          await this.suspendTenantForDelinquency(
            row.invoice.tenantId,
            `Inadimplência na fatura ${row.invoice.referencePeriod} após ${row.plan.gracePeriodDays} dias de tolerância`,
          );
          suspendedCount++;
        }
      }
    }

    return { checked: pendingInvoices.length, suspendedCount };
  }

  async suspendTenantForDelinquency(tenantId: string, reason: string, actorUserId?: string) {
    const now = new Date();
    await this.database.db
      .update(tenants)
      .set({
        financialStatus: FinancialStatus.SUSPENDED,
        blockReason: reason,
        networkMasterEnabled: false,
        updatedAt: now,
      })
      .where(eq(tenants.id, tenantId));

    await this.database.db
      .update(subscriptions)
      .set({
        status: SubscriptionStatus.SUSPENDED,
        suspendedAt: now,
        suspensionReason: reason,
        updatedAt: now,
      })
      .where(eq(subscriptions.tenantId, tenantId));

    const tenantPhones = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId));

    for (const phone of tenantPhones) {
      await this.database.db
        .update(phoneAccounts)
        .set({
          previousNetworkStatus:
            phone.networkStatus === NetworkStatus.PARTICIPATING
              ? NetworkStatus.PARTICIPATING
              : phone.previousNetworkStatus,
          networkStatus: NetworkStatus.SUSPENDED_DELINQUENCY,
          financialStatus: FinancialStatus.SUSPENDED,
          updatedAt: now,
        })
        .where(eq(phoneAccounts.id, phone.id));

      await this.database.db
        .update(networkParticipants)
        .set({ isActiveInNetwork: false, isEligible: false, leftAt: now })
        .where(eq(networkParticipants.phoneAccountId, phone.id));

      await this.database.db
        .update(testSessions)
        .set({ status: 'TERMINATED', terminationReason: reason, endedAt: now })
        .where(
          and(
            eq(testSessions.status, 'ACTIVE'),
            or(
              eq(testSessions.initiatorPhoneId, phone.id),
              eq(testSessions.responderPhoneId, phone.id),
            ),
          ),
        );
    }

    await this.notifications.notify({
      tenantId,
      eventType: NotificationEventType.SERVICE_SUSPENDED,
      title: 'Serviços MetaWarm suspensos por inadimplência',
      body: `${reason}. Sua conta pessoal do WhatsApp permanece intacta. Regularize o pagamento no painel Financeiro para reativação automática.`,
    });

    await this.auditService.log({
      tenantId,
      actorUserId: actorUserId ?? null,
      action: 'TENANT_SUSPENDED_DELINQUENCY',
      entityType: 'tenant',
      entityId: tenantId,
      afterState: { reason },
    });

    this.realtime.emitToTenant(tenantId, 'billing:suspended', { reason });
  }

  async reactivateTenantAfterPayment(tenantId: string, actorUserId?: string) {
    const now = new Date();
    await this.database.db
      .update(tenants)
      .set({
        financialStatus: FinancialStatus.CURRENT,
        registrationStatus: 'ACTIVE',
        blockReason: null,
        updatedAt: now,
      })
      .where(eq(tenants.id, tenantId));

    await this.database.db
      .update(subscriptions)
      .set({
        status: SubscriptionStatus.ACTIVE,
        suspendedAt: null,
        suspensionReason: null,
        updatedAt: now,
      })
      .where(eq(subscriptions.tenantId, tenantId));

    const tenantPhones = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId));

    for (const phone of tenantPhones) {
      const shouldRestore =
        phone.previousNetworkStatus === NetworkStatus.PARTICIPATING &&
        phone.connectionStatus === ConnectionStatus.CONNECTED;

      const restoredStatus = shouldRestore
        ? NetworkStatus.PARTICIPATING
        : NetworkStatus.OUT_OF_NETWORK;

      await this.database.db
        .update(phoneAccounts)
        .set({
          financialStatus: FinancialStatus.CURRENT,
          networkStatus: restoredStatus,
          previousNetworkStatus: null,
          updatedAt: now,
        })
        .where(eq(phoneAccounts.id, phone.id));

      await this.database.db
        .update(networkParticipants)
        .set({
          isEligible: phone.connectionStatus === ConnectionStatus.CONNECTED,
          isActiveInNetwork: shouldRestore,
        })
        .where(eq(networkParticipants.phoneAccountId, phone.id));
    }

    await this.notifications.notify({
      tenantId,
      eventType: NotificationEventType.SERVICE_REACTIVATED,
      title: 'Serviços MetaWarm reativados',
      body: 'Seu pagamento foi confirmado, a suspensão foi removida e os números elegíveis foram restabelecidos.',
    });

    await this.auditService.log({
      tenantId,
      actorUserId: actorUserId ?? null,
      action: 'TENANT_REACTIVATED',
      entityType: 'tenant',
      entityId: tenantId,
    });

    this.realtime.emitToTenant(tenantId, 'billing:reactivated', { reactivatedAt: now.toISOString() });
  }
}
