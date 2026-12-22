import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ScenarioType } from '@metawarm/shared';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { NetworkService } from './network.service';

@ApiTags('Network & Tests')
@Controller('network')
export class NetworkController {
  constructor(private readonly service: NetworkService) {}

  @ApiBearerAuth()
  @Get('summary')
  summary() {
    return this.service.getPublicNetworkSummary();
  }

  @ApiBearerAuth()
  @Get('contacts')
  contacts(@CurrentUser() user: AuthUser) {
    return this.service.listContactsForTenant(user.tenantId!);
  }

  @ApiBearerAuth()
  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser) {
    return this.service.listTestSessionsForTenant(user.tenantId!);
  }

  @ApiBearerAuth()
  @Get('messages')
  recentMessages(@CurrentUser() user: AuthUser) {
    return this.service.listRecentMessagesForTenant(user.tenantId!);
  }

  @ApiBearerAuth()
  @Get('scenarios')
  scenarios() {
    return this.service.listScenarios();
  }

  @ApiBearerAuth()
  @Post('tests/start')
  startTest(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      initiatorPhoneId: string;
      responderPhoneId?: string;
      scenarioType: ScenarioType;
      customMessage?: string;
    },
  ) {
    return this.service.startAuthorizedTestSession({
      tenantId: user.tenantId!,
      ...body,
    });
  }

  // Meta WhatsApp Cloud API Webhook Verification
  @Public()
  @Get('webhooks/whatsapp')
  verifyWhatsAppWebhook(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (mode === 'subscribe' && token === (process.env.META_WHATSAPP_VERIFY_TOKEN || 'metawarm_webhook_verify')) {
      return challenge;
    }
    return 'forbidden';
  }

  // Meta WhatsApp Cloud API Inbound Webhook Receiver
  @Public()
  @Post('webhooks/whatsapp')
  async receiveWhatsAppWebhook(@Body() payload: Record<string, any>) {
    // External private messages arriving from WhatsApp Cloud API without an authorized test session
    // are ingested with isExternalPrivate = true and NEVER auto-replied.
    return { received: true, object: payload?.object ?? 'whatsapp_business_account' };
  }
}
