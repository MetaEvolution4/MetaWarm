import { Body, Controller, Delete, Get, Param, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { PhonesService } from './phones.service';
import { CreatePhoneDto, ToggleNetworkDto, UpdatePhoneSettingsDto } from './phones.dto';

@ApiTags('Phones')
@ApiBearerAuth()
@Controller('phones')
export class PhonesController {
  constructor(private readonly service: PhonesService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.listByTenant(user.tenantId!);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreatePhoneDto, @Req() req: Request) {
    return this.service.create(user, dto, req.ip);
  }

  @Get(':id/qr')
  qr(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getQrCode(user.tenantId!, id);
  }

  @Post(':id/connect')
  connect(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.service.connect(user, id, req.ip);
  }

  @Post(':id/disconnect')
  disconnect(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.service.disconnect(user, id, 'Desconexão manual pelo cliente', req.ip);
  }

  @Post(':id/reconnect')
  reconnect(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.service.reconnect(user, id, req.ip);
  }

  @Post(':id/network')
  toggleNetwork(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ToggleNetworkDto,
    @Req() req: Request,
  ) {
    return this.service.toggleNetworkParticipation(user, id, dto, req.ip);
  }

  @Post('network/master')
  toggleMaster(
    @CurrentUser() user: AuthUser,
    @Body() body: { enabled: boolean },
    @Req() req: Request,
  ) {
    return this.service.toggleTenantMasterNetwork(user, body.enabled, req.ip);
  }

  @Patch(':id/settings')
  updateSettings(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdatePhoneSettingsDto,
  ) {
    return this.service.updateSettings(user, id, dto);
  }

  @Get(':id/activity')
  activity(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.getActivity(user.tenantId!, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.service.remove(user, id, req.ip);
  }
}
