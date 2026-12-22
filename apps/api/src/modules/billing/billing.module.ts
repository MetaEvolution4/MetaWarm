import { Module } from '@nestjs/common';
import { AsaasGatewayService } from './asaas.gateway';
import { BillingService } from './billing.service';
import { BillingController } from './billing.controller';

@Module({
  controllers: [BillingController],
  providers: [AsaasGatewayService, BillingService],
  exports: [BillingService, AsaasGatewayService],
})
export class BillingModule {}
