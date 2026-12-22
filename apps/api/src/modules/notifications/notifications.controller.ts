import { Body, Controller, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { NotificationEventType } from '@metawarm/shared';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { NotificationsService } from './notifications.service';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly service: NotificationsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.listForTenant(user.tenantId!);
  }

  @Post(':id/read')
  markRead(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.service.markAsRead(user.tenantId!, id);
  }

  @Post('read-all')
  markAllRead(@CurrentUser() user: AuthUser) {
    return this.service.markAllAsRead(user.tenantId!);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: AuthUser) {
    return this.service.getPreferences(user.tenantId!);
  }

  @Patch('preferences')
  updatePreference(
    @CurrentUser() user: AuthUser,
    @Body()
    body: {
      eventType: NotificationEventType;
      inAppEnabled: boolean;
      emailEnabled: boolean;
    },
  ) {
    return this.service.updatePreference(
      user.tenantId!,
      body.eventType,
      body.inAppEnabled,
      body.emailEnabled,
    );
  }
}
