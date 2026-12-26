import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsInt, IsNumber, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import { PaymentMethod, RoleCode } from '@metawarm/shared';
import { AuthUser, CurrentUser, Roles } from '../../common/decorators';
import { AdminService } from './admin.service';
import { BillingService } from '../billing/billing.service';

export class AdminUpdateTenantDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  legalName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50000)
  contractedNumbers?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(80)
  customDiscountPct?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  planCode?: string;
}

export class SuspendTenantDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  reason: string;
}

export class ManualPayDto {
  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;
}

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
    @Body() body: AdminUpdateTenantDto,
  ) {
    return this.service.updateTenant(id, user.userId, body);
  }

  @Post('tenants/:id/suspend')
  suspendTenant(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body: SuspendTenantDto,
  ) {
    return this.service.suspendTenantManual(id, user.userId, body.reason);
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
    @Body() body: ManualPayDto,
  ) {
    return this.service.recordManualPayment(id, user.userId, body.method || PaymentMethod.PIX);
  }

  @Post('billing/run-delinquency')
  runDelinquency() {
    return this.billingService.runDelinquencyCheck();
  }

  @Get('audit-logs')
  auditLogs(@Query('limit') limit?: string) {
    return this.service.listAuditLogs(Math.min(500, Math.max(1, Number(limit) || 100)));
  }

  @Get('jobs')
  jobs(@Query('limit') limit?: string) {
    return this.service.listJobExecutions(Math.min(500, Math.max(1, Number(limit) || 100)));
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
