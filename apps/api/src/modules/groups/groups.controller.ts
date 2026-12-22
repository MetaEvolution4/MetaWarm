import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { GroupsService } from './groups.service';

@ApiTags('Groups')
@ApiBearerAuth()
@Controller('groups')
export class GroupsController {
  constructor(private readonly service: GroupsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.service.listGroups(user.tenantId!);
  }

  @Post()
  create(
    @CurrentUser() user: AuthUser,
    @Body() body: { name: string; description?: string; externalGroupId?: string; admins?: string[] },
    @Req() req: Request,
  ) {
    return this.service.createGroup(user, body, req.ip);
  }

  @Post(':groupId/join')
  join(
    @CurrentUser() user: AuthUser,
    @Param('groupId') groupId: string,
    @Body() body: { phoneAccountId: string; consentAccepted: boolean },
    @Req() req: Request,
  ) {
    return this.service.joinGroup(
      user,
      groupId,
      body.phoneAccountId,
      body.consentAccepted,
      req.ip,
    );
  }

  @Post(':groupId/leave')
  leave(
    @CurrentUser() user: AuthUser,
    @Param('groupId') groupId: string,
    @Body() body: { phoneAccountId: string },
  ) {
    return this.service.leaveGroup(user, groupId, body.phoneAccountId);
  }
}
