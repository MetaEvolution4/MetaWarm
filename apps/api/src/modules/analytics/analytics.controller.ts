import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { AnalyticsService, PeriodPreset } from './analytics.service';

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller('analytics')
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @Get('dashboard')
  dashboard(@CurrentUser() user: AuthUser) {
    return this.service.getDashboardKpis(user.tenantId!);
  }

  @Get('report')
  report(
    @CurrentUser() user: AuthUser,
    @Query('preset') preset: PeriodPreset = '7d',
    @Query('phoneAccountId') phoneAccountId?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
  ) {
    return this.service.getPeriodReport(user.tenantId!, preset, phoneAccountId, start, end);
  }

  @Get('export/csv')
  async exportCsv(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('preset') preset: PeriodPreset = '30d',
    @Query('phoneAccountId') phoneAccountId?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
  ) {
    const csv = await this.service.exportCsv(user.tenantId!, preset, phoneAccountId, start, end);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="metawarm-relatorio.csv"');
    res.send(csv);
  }

  @Get('export/excel')
  async exportExcel(
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
    @Query('preset') preset: PeriodPreset = '30d',
    @Query('phoneAccountId') phoneAccountId?: string,
    @Query('start') start?: string,
    @Query('end') end?: string,
  ) {
    const buffer = await this.service.exportExcel(user.tenantId!, preset, phoneAccountId, start, end);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="metawarm-relatorio.xlsx"');
    res.send(buffer);
  }
}
