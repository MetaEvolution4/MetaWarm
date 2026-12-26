import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import * as crypto from 'crypto';
import { Request } from 'express';
import { ScenarioType } from '@metawarm/shared';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { NetworkService } from './network.service';

export class StartTestDto {
  @ApiProperty()
  @IsUUID()
  initiatorPhoneId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  responderPhoneId?: string;

  @ApiProperty({ enum: ScenarioType })
  @IsEnum(ScenarioType)
  scenarioType: ScenarioType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  customMessage?: string;
}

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
  recentMessages(@CurrentUser() user: AuthUser, @Query('limit') limit?: string) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 40));
    return this.service.listRecentMessagesForTenant(user.tenantId!, safeLimit);
  }

  @ApiBearerAuth()
  @Get('scenarios')
  scenarios() {
    return this.service.listScenarios();
  }

  @ApiBearerAuth()
  @Post('tests/start')
  startTest(@CurrentUser() user: AuthUser, @Body() body: StartTestDto) {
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
    const expected = process.env.META_WHATSAPP_VERIFY_TOKEN || 'metawarm_webhook_verify';
    if (mode === 'subscribe' && token) {
      const a = Buffer.from(token, 'utf8');
      const b = Buffer.from(expected, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return challenge;
      }
    }
    throw new UnauthorizedException('Token de verificação do webhook Meta inválido');
  }

  // Meta WhatsApp Cloud API Inbound Webhook Receiver (HMAC-SHA256 verified)
  @Public()
  @Post('webhooks/whatsapp')
  async receiveWhatsAppWebhook(
    @Headers('x-hub-signature-256') signatureHeader: string | undefined,
    @Req() req: RawBodyRequest<Request>,
    @Body() payload: Record<string, any>,
  ) {
    const appSecret = process.env.META_WHATSAPP_APP_SECRET;
    if (appSecret || process.env.NODE_ENV === 'production') {
      if (!appSecret || !signatureHeader || !signatureHeader.startsWith('sha256=')) {
        throw new UnauthorizedException('Assinatura X-Hub-Signature-256 ausente ou inválida');
      }
      const rawBody = req.rawBody || Buffer.from(JSON.stringify(payload));
      const expectedSig =
        'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
      const a = Buffer.from(signatureHeader, 'utf8');
      const b = Buffer.from(expectedSig, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        throw new UnauthorizedException('Assinatura HMAC-SHA256 do webhook Meta inválida');
      }
    }

    const processed = await this.service.handleMetaCloudWebhook(payload);
    return { received: true, object: payload?.object ?? 'whatsapp_business_account', processed };
  }
}
