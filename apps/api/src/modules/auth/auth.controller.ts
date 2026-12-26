import { Body, Controller, Delete, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import { AuthUser, CurrentUser, Public } from '../../common/decorators';
import { AuthService } from './auth.service';
import {
  ConfirmPasswordResetDto,
  LoginDto,
  RefreshTokenDto,
  RegisterTenantDto,
  RequestPasswordResetDto,
  VerifyTotpDto,
} from './auth.dto';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('register')
  register(@Body() dto: RegisterTenantDto, @Req() req: Request) {
    return this.authService.registerTenant(dto, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @Post('refresh')
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refresh(dto.refreshToken, req.ip, req.headers['user-agent']);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('password-reset/request')
  requestReset(@Body() dto: RequestPasswordResetDto) {
    return this.authService.requestPasswordReset(dto.email);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post('password-reset/confirm')
  confirmReset(@Body() dto: ConfirmPasswordResetDto) {
    return this.authService.confirmPasswordReset(dto);
  }

  @ApiBearerAuth()
  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user);
  }

  @ApiBearerAuth()
  @Get('sessions')
  sessions(@CurrentUser() user: AuthUser) {
    return this.authService.listSessions(user.userId);
  }

  @ApiBearerAuth()
  @Delete('sessions/:sessionId')
  revokeSession(@CurrentUser() user: AuthUser, @Param('sessionId') sessionId: string) {
    return this.authService.revokeSession(user.userId, sessionId);
  }

  @ApiBearerAuth()
  @Post('logout-all')
  revokeAll(@CurrentUser() user: AuthUser) {
    return this.authService.revokeAllSessions(user.userId);
  }

  @ApiBearerAuth()
  @Post('2fa/setup')
  setup2fa(@CurrentUser() user: AuthUser) {
    return this.authService.setupTwoFactor(user);
  }

  @ApiBearerAuth()
  @Post('2fa/enable')
  enable2fa(@CurrentUser() user: AuthUser, @Body() dto: VerifyTotpDto) {
    return this.authService.enableTwoFactor(user, dto.code);
  }

  @ApiBearerAuth()
  @Post('2fa/disable')
  disable2fa(@CurrentUser() user: AuthUser, @Body() dto: VerifyTotpDto) {
    return this.authService.disableTwoFactor(user, dto.code);
  }

  @ApiBearerAuth()
  @Post('lgpd/erase')
  eraseLgpd(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.authService.requestLgpdErasure(user, req.ip);
  }
}
