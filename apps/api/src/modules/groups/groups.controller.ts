import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsOptional, IsString, IsUUID, MinLength } from 'class-validator';
import { Request } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators';
import { GroupsService } from './groups.service';

export class CreateGroupDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  externalGroupId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  admins?: string[];
}

export class JoinGroupDto {
  @ApiProperty()
  @IsUUID()
  phoneAccountId: string;

  @ApiProperty()
  @IsBoolean()
  consentAccepted: boolean;
}

export class LeaveGroupDto {
  @ApiProperty()
  @IsUUID()
  phoneAccountId: string;
}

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
  create(@CurrentUser() user: AuthUser, @Body() body: CreateGroupDto, @Req() req: Request) {
    return this.service.createGroup(user, body, req.ip);
  }

  @Post(':groupId/join')
  join(
    @CurrentUser() user: AuthUser,
    @Param('groupId') groupId: string,
    @Body() body: JoinGroupDto,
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
    @Body() body: LeaveGroupDto,
  ) {
    return this.service.leaveGroup(user, groupId, body.phoneAccountId);
  }
}
