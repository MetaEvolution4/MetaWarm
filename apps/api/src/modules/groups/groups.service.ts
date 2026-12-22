import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  groups,
  groupMembers,
  phoneAccounts,
  participantConsents,
  eq,
  and,
  desc,
  sql,
} from '@metawarm/database';
import { ConsentType, MAX_GROUPS_PER_PHONE } from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/decorators';
import { WhatsAppProviderRegistry } from '../providers/whatsapp-providers.service';

@Injectable()
export class GroupsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auditService: AuditService,
    private readonly providerRegistry: WhatsAppProviderRegistry,
  ) {}

  async listGroups(tenantId: string) {
    const list = await this.database.db
      .select()
      .from(groups)
      .where(eq(groups.tenantId, tenantId))
      .orderBy(desc(groups.createdAt));

    const memberships = await this.database.db
      .select({
        groupId: groupMembers.groupId,
        phoneAccountId: groupMembers.phoneAccountId,
        status: groupMembers.status,
        joinedAt: groupMembers.joinedAt,
        accountName: phoneAccounts.accountName,
        phoneE164: phoneAccounts.phoneE164,
      })
      .from(groupMembers)
      .innerJoin(phoneAccounts, eq(groupMembers.phoneAccountId, phoneAccounts.id))
      .where(and(eq(groupMembers.tenantId, tenantId), eq(groupMembers.status, 'JOINED')));

    return list.map((g) => ({
      ...g,
      members: memberships.filter((m) => m.groupId === g.id),
    }));
  }

  async createGroup(
    user: AuthUser,
    dto: { name: string; description?: string; externalGroupId?: string; admins?: string[] },
    ipAddress?: string,
  ) {
    const tenantId = user.tenantId!;
    const externalGroupId = dto.externalGroupId || `grp_${crypto.randomBytes(6).toString('hex')}`;

    const [created] = await this.database.db
      .insert(groups)
      .values({
        tenantId,
        externalGroupId,
        name: dto.name,
        description: dto.description ?? null,
        participantCount: 0,
        status: 'ACTIVE',
        admins: dto.admins ?? [user.email],
        activityHistory: [
          { at: new Date().toISOString(), event: 'Grupo autorizado cadastrado', actor: user.email },
        ],
      })
      .returning();

    await this.auditService.log({
      tenantId,
      actorUserId: user.userId,
      action: 'GROUP_CREATED',
      entityType: 'group',
      entityId: created.id,
      afterState: { name: created.name, externalGroupId },
      ipAddress,
    });

    return created;
  }

  async joinGroup(
    user: AuthUser,
    groupId: string,
    phoneAccountId: string,
    consentAccepted: boolean,
    ipAddress?: string,
  ) {
    const tenantId = user.tenantId!;
    if (!consentAccepted) {
      throw new BadRequestException(
        'A entrada em grupos depende de autorização expressa (consentimento obrigatório).',
      );
    }

    const [group] = await this.database.db
      .select()
      .from(groups)
      .where(and(eq(groups.id, groupId), eq(groups.tenantId, tenantId)))
      .limit(1);
    if (!group) throw new NotFoundException('Grupo não encontrado');

    const [phone] = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(and(eq(phoneAccounts.id, phoneAccountId), eq(phoneAccounts.tenantId, tenantId)))
      .limit(1);
    if (!phone) throw new NotFoundException('Número não encontrado nesta conta');

    const provider = this.providerRegistry.get(phone.providerType);
    if (!provider.capabilities.supportsGroups) {
      throw new ForbiddenException(
        `O provedor ${phone.providerType} não oferece suporte à API de grupos.`,
      );
    }

    // Check if already joined
    const already = await this.database.db
      .select()
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.phoneAccountId, phoneAccountId),
          eq(groupMembers.status, 'JOINED'),
        ),
      )
      .limit(1);
    if (already.length > 0) {
      return { joined: true, alreadyMember: true };
    }

    // Enforce max 3 authorized groups per phone
    const activeCountRows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(groupMembers)
      .where(and(eq(groupMembers.phoneAccountId, phoneAccountId), eq(groupMembers.status, 'JOINED')));
    const activeCount = activeCountRows[0]?.count ?? 0;

    if (activeCount >= MAX_GROUPS_PER_PHONE) {
      throw new BadRequestException(
        `Cada número pode participar de no máximo ${MAX_GROUPS_PER_PHONE} grupos autorizados.`,
      );
    }

    const [consent] = await this.database.db
      .insert(participantConsents)
      .values({
        tenantId,
        phoneAccountId,
        consentType: ConsentType.GROUP_JOIN,
        scopeRef: group.id,
        granted: true,
        grantedByUserId: user.userId,
        ipAddress: ipAddress ?? null,
      })
      .returning();

    await this.database.db.insert(groupMembers).values({
      tenantId,
      groupId: group.id,
      phoneAccountId,
      consentId: consent.id,
      status: 'JOINED',
    });

    const nextHistory = [
      ...(group.activityHistory || []),
      { at: new Date().toISOString(), event: `${phone.accountName} entrou no grupo (com consentimento)`, actor: user.email },
    ];

    await this.database.db
      .update(groups)
      .set({
        participantCount: group.participantCount + 1,
        activityHistory: nextHistory,
        updatedAt: new Date(),
      })
      .where(eq(groups.id, group.id));

    return { joined: true, consentId: consent.id };
  }

  async leaveGroup(user: AuthUser, groupId: string, phoneAccountId: string) {
    const tenantId = user.tenantId!;
    const [membership] = await this.database.db
      .select()
      .from(groupMembers)
      .where(
        and(
          eq(groupMembers.tenantId, tenantId),
          eq(groupMembers.groupId, groupId),
          eq(groupMembers.phoneAccountId, phoneAccountId),
          eq(groupMembers.status, 'JOINED'),
        ),
      )
      .limit(1);

    if (!membership) {
      throw new NotFoundException('Associação ativa ao grupo não encontrada');
    }

    await this.database.db
      .update(groupMembers)
      .set({ status: 'LEFT', leftAt: new Date() })
      .where(eq(groupMembers.id, membership.id));

    const [group] = await this.database.db
      .select()
      .from(groups)
      .where(eq(groups.id, groupId))
      .limit(1);

    if (group) {
      await this.database.db
        .update(groups)
        .set({
          participantCount: Math.max(0, group.participantCount - 1),
          activityHistory: [
            ...(group.activityHistory || []),
            { at: new Date().toISOString(), event: `Número removido do grupo`, actor: user.email },
          ],
          updatedAt: new Date(),
        })
        .where(eq(groups.id, groupId));
    }

    return { left: true };
  }
}
