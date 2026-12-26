import { Body, Controller, ForbiddenException, Get, Headers, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { PaymentMethod } from '@metawarm/shared';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { BillingService } from './billing.service';

export class GenerateInvoiceDto {
  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.PIX })
  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  couponCode?: string;
}

export class ChangeSubscriptionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50000)
  quantityNumbers?: number;
}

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
  generateInvoice(@CurrentUser() user: AuthUser, @Body() body: GenerateInvoiceDto) {
    return this.service.generateInvoiceForTenant(
      user.tenantId!,
      body.method || PaymentMethod.PIX,
      body.couponCode,
    );
  }

  @ApiBearerAuth()
  @Post('subscription/change')
  changeSubscription(@CurrentUser() user: AuthUser, @Body() body: ChangeSubscriptionDto) {
    return this.service.changePlanOrQuantity(user.tenantId!, {
      ...body,
      actorUserId: user.userId,
    });
  }

  @ApiBearerAuth()
  @Post('invoices/:id/sandbox-pay')
  sandboxPay(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    if (process.env.NODE_ENV === 'production') {
      throw new ForbiddenException(
        'Pagamento sandbox desabilitado em ambiente de produção. Utilize o gateway oficial.',
      );
    }
    return this.service.confirmInvoicePayment({
      invoiceId: id,
      expectedTenantId: user.tenantId!,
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
