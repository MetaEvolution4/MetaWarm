import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PaymentMethod, RoleCode } from '@metawarm/shared';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators';
import { AdminService } from './admin.service';
import { BillingService } from '../billing/billing.service';

@ApiTags('Admin')
@ApiBearerAuth()
@Roles(RoleCode.SUPER_ADMIN, RoleCode.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly service: AdminService,
    private readonly billingService: BillingService,
  ) {}

  @Get('dashboard')
  dashboard() {
    return this.service.getExecutiveDashboard();
  }

  @Get('tenants')
  tenants() {
    return this.service.listTenants();
  }

  @Patch('tenants/:id')
  updateTenant(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      legalName?: string;
      contractedNumbers?: number;
      dueDate?: string;
      customDiscountPct?: number;
      planCode?: string;
    },
  ) {
    return this.service.updateTenant(id, user.userId, body);
  }

  @Post('tenants/:id/suspend')
  suspendTenant(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body: { reason: string },
  ) {
    return this.service.suspendTenantManual(id, user.userId, body.reason || 'Suspensão administrativa');
  }

  @Post('tenants/:id/reactivate')
  reactivateTenant(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.service.reactivateTenantManual(id, user.userId);
  }

  @Get('invoices')
  invoices() {
    return this.service.listAllInvoices();
  }

  @Post('invoices/:id/manual-pay')
  manualPay(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body: { method?: PaymentMethod },
  ) {
    return this.service.recordManualPayment(id, user.userId, body.method || PaymentMethod.PIX);
  }

  @Post('billing/run-delinquency')
  runDelinquency() {
    return this.billingService.runDelinquencyCheck();
  }

  @Get('audit-logs')
  auditLogs() {
    return this.service.listAuditLogs();
  }

  @Get('jobs')
  jobs() {
    return this.service.listJobExecutions();
  }

  @Get('settings')
  settings() {
    return this.service.listSystemSettings();
  }

  @Patch('settings/:key')
  updateSetting(
    @Param('key') key: string,
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ) {
    return this.service.updateSystemSetting(key, body, user.userId);
  }
}
