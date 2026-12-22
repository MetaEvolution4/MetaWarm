import { Body, Controller, Get, Headers, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaymentMethod } from '@metawarm/shared';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { BillingService } from './billing.service';

@ApiTags('Billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly service: BillingService) {}

  @Public()
  @Get('plans')
  plans() {
    return this.service.listPlans();
  }

  @ApiBearerAuth()
  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.service.getTenantBillingOverview(user.tenantId!);
  }

  @ApiBearerAuth()
  @Post('invoices/generate')
  generateInvoice(
    @CurrentUser() user: AuthUser,
    @Body() body: { method?: PaymentMethod; couponCode?: string },
  ) {
    return this.service.generateInvoiceForTenant(
      user.tenantId!,
      body.method || PaymentMethod.PIX,
      body.couponCode,
    );
  }

  @ApiBearerAuth()
  @Post('subscription/change')
  changeSubscription(
    @CurrentUser() user: AuthUser,
    @Body() body: { planCode?: string; quantityNumbers?: number },
  ) {
    return this.service.changePlanOrQuantity(user.tenantId!, {
      ...body,
      actorUserId: user.userId,
    });
  }

  @ApiBearerAuth()
  @Post('invoices/:id/sandbox-pay')
  sandboxPay(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.confirmInvoicePayment({
      invoiceId: id,
      isManual: false,
      recordedByUserId: user.userId,
    });
  }

  @Public()
  @Post('webhooks/asaas')
  asaasWebhook(
    @Headers('asaas-access-token') token: string | undefined,
    @Body() payload: Record<string, any>,
  ) {
    return this.service.handleAsaasWebhook(token, payload);
  }
}
