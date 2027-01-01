import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  tenants,
  phoneAccounts,
  connectionSessions,
  networkParticipants,
  participantConsents,
  accountHealth,
  messages,
  testSessions,
  groupMembers,
  eq,
  and,
  or,
  desc,
  sql,
} from '@metawarm/database';
import {
  ConnectionStatus,
  ConsentType,
  FinancialStatus,
  NetworkStatus,
  NotificationEventType,
  ProviderType,
  calculateOperationalHealth,
  canJoinNetwork,
  canTransitionConnection,
  deriveNetworkStatusOnConnectionChange,
  generateContactAlias,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { CryptoService } from '../../common/crypto.service';
import { RedisService } from '../../common/redis.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/decorators';
import { WhatsAppProviderRegistry } from '../providers/whatsapp-providers.service';
import { BaileysWhatsAppProvider } from '../providers/baileys-provider.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { NotificationsService } from '../notifications/notifications.service';
import { CreatePhoneDto, ToggleNetworkDto, UpdatePhoneSettingsDto } from './phones.dto';

@Injectable()
export class PhonesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly cryptoService: CryptoService,
    private readonly redis: RedisService,
    private readonly auditService: AuditService,
    private readonly providerRegistry: WhatsAppProviderRegistry,
    private readonly baileysProvider: BaileysWhatsAppProvider,
    private readonly realtime: RealtimeGateway,
    private readonly notifications: NotificationsService,
  ) {}

  private normalizePhone(phone: string): string {
    let digits = phone.replace(/\D/g, '');
    // Auto-prepend Brazil DDI 55 when user omits country code (10 or 11 digits)
    if (digits.length === 10 || digits.length === 11) {
      digits = `55${digits}`;
    }
    return `+${digits}`;
  }

  async listByTenant(tenantId: string) {
    const phones = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId))
      .orderBy(desc(phoneAccounts.createdAt));

    const results = [];
    for (const phone of phones) {
      const [participant] = await this.database.db
        .select()
        .from(networkParticipants)
        .where(eq(networkParticipants.phoneAccountId, phone.id))
        .limit(1);

      const [latestHealth] = await this.database.db
        .select()
        .from(accountHealth)
        .where(eq(accountHealth.phoneAccountId, phone.id))
        .orderBy(desc(accountHealth.calculatedAt))
        .limit(1);

      const activeGroupsCountRows = await this.database.db
        .select({ count: sql<number>`count(*)::int` })
        .from(groupMembers)
        .where(and(eq(groupMembers.phoneAccountId, phone.id), eq(groupMembers.status, 'JOINED')));

      const provider = this.providerRegistry.get(phone.providerType);

      results.push({
        ...phone,
        providerCredentialsEnc: undefined, // Never expose credentials
        contactAlias: participant?.contactAlias ?? null,
        health: latestHealth ?? null,
        activeGroupsCount: activeGroupsCountRows[0]?.count ?? 0,
        providerCapabilities: provider.capabilities,
      });
    }

    return results;
  }

  async create(user: AuthUser, dto: CreatePhoneDto, ipAddress?: string) {
    const tenantId = user.tenantId;
    if (!tenantId) throw new ForbiddenException('Operação exclusiva para contas de cliente');

    const lockKey = `phone:create:${tenantId}`;
    const locked = await this.redis.acquireLock(lockKey, 10);
    if (!locked) {
      throw new ConflictException('Outra operação de cadastro está em andamento. Tente novamente.');
    }

    try {
      return await this.createPhoneInternal(user, tenantId, dto, ipAddress);
    } finally {
      await this.redis.releaseLock(lockKey);
    }
  }

  private async createPhoneInternal(
    user: AuthUser,
    tenantId: string,
    dto: CreatePhoneDto,
    ipAddress?: string,
  ) {

    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundException('Cliente não encontrado');

    if (tenant.registrationStatus === 'BLOCKED') {
      throw new ForbiddenException('Conta bloqueada. Contate o suporte.');
    }

    const currentCountRows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId));
    const currentCount = currentCountRows[0]?.count ?? 0;

    if (currentCount >= tenant.contractedNumbers) {
      throw new BadRequestException(
        `Limite de ${tenant.contractedNumbers} número(s) contratado(s) atingido. Atualize seu plano para cadastrar mais números.`,
      );
    }

    const normalizedPhone = this.normalizePhone(dto.phoneE164);

    // Prevent simultaneous registration across accounts without authorized transfer
    const existingGlobal = await this.database.db
      .select({ id: phoneAccounts.id, tenantId: phoneAccounts.tenantId })
      .from(phoneAccounts)
      .where(eq(phoneAccounts.phoneE164, normalizedPhone))
      .limit(1);

    if (existingGlobal.length > 0) {
      throw new ConflictException(
        'Este número já está cadastrado na plataforma. Para mudar de titularidade é necessário um procedimento autorizado de transferência.',
      );
    }

    const internalCode = `MW-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const providerType = dto.providerType || (process.env.WHATSAPP_DEFAULT_PROVIDER as ProviderType) || ProviderType.SANDBOX;

    let credentialsEnc: string | null = null;
    if (dto.providerAccessToken) {
      credentialsEnc = this.cryptoService.encrypt(
        JSON.stringify({
          accessToken: dto.providerAccessToken,
          phoneNumberId: dto.providerPhoneNumberId || '',
        }),
      );
    }

    const [created] = await this.database.db
      .insert(phoneAccounts)
      .values({
        tenantId,
        internalCode,
        phoneE164: normalizedPhone,
        accountName: dto.accountName,
        providerType,
        providerPhoneNumberId: dto.providerPhoneNumberId ?? null,
        providerCredentialsEnc: credentialsEnc,
        connectionStatus: ConnectionStatus.AWAITING_CONNECTION,
        networkStatus: NetworkStatus.OUT_OF_NETWORK,
        financialStatus: tenant.financialStatus,
        settings: {
          dailyMessageLimit: 120,
          autoReplyEnabled: true,
        },
      })
      .returning();

    // Assign persistent `me_*` contact alias
    const maxSeqRows = await this.database.db
      .select({ maxSeq: sql<number>`coalesce(max(${networkParticipants.aliasSequence}), 0)::int` })
      .from(networkParticipants);
    const nextSeq = (maxSeqRows[0]?.maxSeq ?? 0) + 1;
    const contactAlias = generateContactAlias(nextSeq);

    await this.database.db.insert(networkParticipants).values({
      tenantId,
      phoneAccountId: created.id,
      contactAlias,
      aliasSequence: nextSeq,
      isEligible: false,
      isActiveInNetwork: false,
    });

    // Initial baseline health snapshot
    await this.recalculateHealth(tenantId, created.id);

    await this.auditService.log({
      tenantId,
      actorUserId: user.userId,
      action: 'PHONE_CREATED',
      entityType: 'phone_account',
      entityId: created.id,
      afterState: { phoneE164: normalizedPhone, accountName: dto.accountName, contactAlias },
      ipAddress,
    });

    this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: created.id });

    return { ...created, providerCredentialsEnc: undefined, contactAlias };
  }

  private async getOwnedPhone(tenantId: string, phoneId: string) {
    const [phone] = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(and(eq(phoneAccounts.id, phoneId), eq(phoneAccounts.tenantId, tenantId)))
      .limit(1);
    if (!phone) {
      throw new NotFoundException('Número não encontrado nesta conta');
    }
    return phone;
  }

  async connect(user: AuthUser, phoneId: string, ipAddress?: string) {
    const tenantId = user.tenantId!;
    const phone = await this.getOwnedPhone(tenantId, phoneId);

    if (
      !canTransitionConnection(
        phone.connectionStatus as ConnectionStatus,
        ConnectionStatus.CONNECTING,
      )
    ) {
      throw new BadRequestException(
        `Transição inválida de ${phone.connectionStatus} para CONNECTING`,
      );
    }

    await this.database.db
      .update(phoneAccounts)
      .set({ connectionStatus: ConnectionStatus.CONNECTING, updatedAt: new Date() })
      .where(eq(phoneAccounts.id, phone.id));

    const provider = this.providerRegistry.get(phone.providerType);
    let credentials: Record<string, string> | undefined;
    if (phone.providerCredentialsEnc) {
      credentials = JSON.parse(this.cryptoService.decrypt(phone.providerCredentialsEnc));
    }

    const result = await provider.connect(phone.phoneE164, credentials, {
      phoneAccountId: phone.id,
      tenantId,
    });
    const now = new Date();

    if (result.awaitingQrScan) {
      this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
      return {
        ...phone,
        providerCredentialsEnc: undefined,
        connectionStatus: ConnectionStatus.CONNECTING,
        awaitingQrScan: true,
        qrCodeDataUrl: result.qrCodeDataUrl ?? null,
      };
    }

    if (result.connected) {
      const [updated] = await this.database.db
        .update(phoneAccounts)
        .set({
          connectionStatus: ConnectionStatus.CONNECTED,
          firstConnectedAt: phone.firstConnectedAt ?? now,
          lastConnectedAt: now,
          lastErrorMessage: null,
          updatedAt: now,
        })
        .where(eq(phoneAccounts.id, phone.id))
        .returning();

      await this.database.db.insert(connectionSessions).values({
        tenantId,
        phoneAccountId: phone.id,
        status: ConnectionStatus.CONNECTED,
        encryptedSessionToken: result.sessionToken
          ? this.cryptoService.encrypt(result.sessionToken)
          : null,
        connectedAt: now,
      });

      await this.recalculateHealth(tenantId, phone.id);
      await this.notifications.notify({
        tenantId,
        userId: user.userId,
        eventType: NotificationEventType.PHONE_CONNECTED,
        title: `Número ${phone.accountName} conectado`,
        body: `O número ${phone.phoneE164} foi conectado com sucesso ao provedor ${phone.providerType}.`,
      });

      await this.auditService.log({
        tenantId,
        actorUserId: user.userId,
        action: 'PHONE_CONNECTED',
        entityType: 'phone_account',
        entityId: phone.id,
        ipAddress,
      });

      this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
      return { ...updated, providerCredentialsEnc: undefined };
    }

    const nextConnStatus = result.restricted
      ? ConnectionStatus.PROVIDER_RESTRICTED
      : ConnectionStatus.CONNECTION_ERROR;
    const nextNetStatus = deriveNetworkStatusOnConnectionChange(
      nextConnStatus,
      phone.networkStatus as NetworkStatus,
    );

    const [failed] = await this.database.db
      .update(phoneAccounts)
      .set({
        connectionStatus: nextConnStatus,
        networkStatus: nextNetStatus,
        errorCount: phone.errorCount + 1,
        lastErrorMessage: result.error ?? 'Falha ao conectar ao provedor',
        updatedAt: now,
      })
      .where(eq(phoneAccounts.id, phone.id))
      .returning();

    await this.database.db
      .update(networkParticipants)
      .set({ isActiveInNetwork: false, isEligible: false, leftAt: now })
      .where(eq(networkParticipants.phoneAccountId, phone.id));

    await this.recalculateHealth(tenantId, phone.id);
    await this.notifications.notify({
      tenantId,
      userId: user.userId,
      eventType: result.restricted
        ? NotificationEventType.PROVIDER_RESTRICTION
        : NotificationEventType.CONNECTION_FAILED,
      title: result.restricted
        ? `Restrição do provedor em ${phone.accountName}`
        : `Falha de conexão em ${phone.accountName}`,
      body: result.error ?? 'Não foi possível estabelecer conexão com o provedor.',
    });

    this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
    return { ...failed, providerCredentialsEnc: undefined };
  }

  async disconnect(user: AuthUser, phoneId: string, reason = 'Desconexão manual pelo cliente', ipAddress?: string) {
    const tenantId = user.tenantId!;
    const phone = await this.getOwnedPhone(tenantId, phoneId);

    const provider = this.providerRegistry.get(phone.providerType);
    await provider.disconnect(phone.phoneE164, { phoneAccountId: phone.id });

    const now = new Date();
    const nextNetStatus = deriveNetworkStatusOnConnectionChange(
      ConnectionStatus.DISCONNECTED,
      phone.networkStatus as NetworkStatus,
    );

    const [updated] = await this.database.db
      .update(phoneAccounts)
      .set({
        connectionStatus: ConnectionStatus.DISCONNECTED,
        networkStatus: nextNetStatus,
        lastDisconnectedAt: now,
        disconnectionCount: phone.disconnectionCount + 1,
        updatedAt: now,
      })
      .where(eq(phoneAccounts.id, phone.id))
      .returning();

    await this.database.db
      .update(networkParticipants)
      .set({ isActiveInNetwork: false, isEligible: false, leftAt: now })
      .where(eq(networkParticipants.phoneAccountId, phone.id));

    // Terminate active test sessions involving this phone
    await this.terminateActiveTestSessions(phone.id, 'Número desconectado');

    await this.database.db
      .update(connectionSessions)
      .set({ status: ConnectionStatus.DISCONNECTED, disconnectedAt: now, disconnectReason: reason })
      .where(and(eq(connectionSessions.phoneAccountId, phone.id), eq(connectionSessions.status, ConnectionStatus.CONNECTED)));

    await this.recalculateHealth(tenantId, phone.id);
    await this.notifications.notify({
      tenantId,
      userId: user.userId,
      eventType: NotificationEventType.PHONE_DISCONNECTED,
      title: `Número ${phone.accountName} desconectado`,
      body: `O número ${phone.phoneE164} foi desconectado (${reason}).`,
    });

    await this.auditService.log({
      tenantId,
      actorUserId: user.userId,
      action: 'PHONE_DISCONNECTED',
      entityType: 'phone_account',
      entityId: phone.id,
      afterState: { reason },
      ipAddress,
    });

    this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
    return { ...updated, providerCredentialsEnc: undefined };
  }

  async getQrCode(tenantId: string, phoneId: string) {
    const phone = await this.getOwnedPhone(tenantId, phoneId);
    if (phone.providerType !== ProviderType.BAILEYS) {
      return { supported: false, qrCodeDataUrl: null, connected: phone.connectionStatus === ConnectionStatus.CONNECTED };
    }
    const state = this.baileysProvider.getQrState(phone.id);
    return { supported: true, ...state };
  }

  async reconnect(user: AuthUser, phoneId: string, ipAddress?: string) {
    const phone = await this.getOwnedPhone(user.tenantId!, phoneId);
    if (phone.connectionStatus === ConnectionStatus.CONNECTED) {
      await this.disconnect(user, phoneId, 'Reconexão solicitada', ipAddress);
    }
    return this.connect(user, phoneId, ipAddress);
  }

  async toggleNetworkParticipation(user: AuthUser, phoneId: string, dto: ToggleNetworkDto, ipAddress?: string) {
    const tenantId = user.tenantId!;
    const phone = await this.getOwnedPhone(tenantId, phoneId);
    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    const now = new Date();

    if (!dto.participate) {
      const [updated] = await this.database.db
        .update(phoneAccounts)
        .set({
          networkStatus:
            phone.networkStatus === NetworkStatus.SUSPENDED_DELINQUENCY
              ? NetworkStatus.SUSPENDED_DELINQUENCY
              : NetworkStatus.OUT_OF_NETWORK,
          updatedAt: now,
        })
        .where(eq(phoneAccounts.id, phone.id))
        .returning();

      await this.database.db
        .update(networkParticipants)
        .set({ isActiveInNetwork: false, leftAt: now })
        .where(eq(networkParticipants.phoneAccountId, phone.id));

      await this.terminateActiveTestSessions(phone.id, 'Número saiu da rede compartilhada');

      await this.auditService.log({
        tenantId,
        actorUserId: user.userId,
        action: 'NETWORK_PARTICIPATION_DISABLED',
        entityType: 'phone_account',
        entityId: phone.id,
        ipAddress,
      });

      this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
      return { ...updated, providerCredentialsEnc: undefined };
    }

    // Check existing consent or record new consent
    const existingConsent = await this.database.db
      .select()
      .from(participantConsents)
      .where(
        and(
          eq(participantConsents.phoneAccountId, phone.id),
          eq(participantConsents.consentType, ConsentType.NETWORK_PARTICIPATION),
          eq(participantConsents.granted, true),
        ),
      )
      .limit(1);

    let hasConsent = existingConsent.length > 0;
    if (!hasConsent && dto.consentAccepted) {
      await this.database.db.insert(participantConsents).values({
        tenantId,
        phoneAccountId: phone.id,
        consentType: ConsentType.NETWORK_PARTICIPATION,
        scopeRef: 'METAWARM_SHARED_NETWORK',
        granted: true,
        grantedByUserId: user.userId,
        ipAddress: ipAddress ?? null,
      });
      hasConsent = true;
    }

    const check = canJoinNetwork({
      connectionStatus: phone.connectionStatus as ConnectionStatus,
      financialStatus: (tenant?.financialStatus || phone.financialStatus) as FinancialStatus,
      hasActiveConsent: hasConsent,
    });

    if (!check.allowed) {
      throw new BadRequestException(check.reason);
    }

    const [updated] = await this.database.db
      .update(phoneAccounts)
      .set({ networkStatus: NetworkStatus.PARTICIPATING, updatedAt: now })
      .where(eq(phoneAccounts.id, phone.id))
      .returning();

    // Keep tenant master network indicator synced when a chip joins the network
    await this.database.db
      .update(tenants)
      .set({ networkMasterEnabled: true, updatedAt: now })
      .where(eq(tenants.id, tenantId));

    await this.database.db
      .update(networkParticipants)
      .set({ isEligible: true, isActiveInNetwork: true, joinedAt: now, lastActivityAt: now })
      .where(eq(networkParticipants.phoneAccountId, phone.id));

    await this.auditService.log({
      tenantId,
      actorUserId: user.userId,
      action: 'NETWORK_PARTICIPATION_ENABLED',
      entityType: 'phone_account',
      entityId: phone.id,
      ipAddress,
    });

    this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
    return { ...updated, providerCredentialsEnc: undefined };
  }

  async toggleTenantMasterNetwork(user: AuthUser, enabled: boolean, ipAddress?: string) {
    const tenantId = user.tenantId!;
    const [tenant] = await this.database.db
      .select()
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);

    if (!tenant) throw new NotFoundException('Conta não encontrada');
    if (enabled && tenant.financialStatus === FinancialStatus.SUSPENDED) {
      throw new ForbiddenException('Conta suspensa por inadimplência. Regularize o pagamento para ligar a rede.');
    }

    await this.database.db
      .update(tenants)
      .set({ networkMasterEnabled: enabled, updatedAt: new Date() })
      .where(eq(tenants.id, tenantId));

    const phones = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.tenantId, tenantId));

    if (!enabled) {
      for (const phone of phones) {
        if (phone.networkStatus === NetworkStatus.PARTICIPATING) {
          await this.toggleNetworkParticipation(user, phone.id, { participate: false }, ipAddress);
        }
      }
    } else {
      for (const phone of phones) {
        if (phone.connectionStatus === ConnectionStatus.CONNECTED) {
          try {
            await this.toggleNetworkParticipation(
              user,
              phone.id,
              { participate: true, consentAccepted: true },
              ipAddress,
            );
          } catch {
            // Skip phones that do not meet eligibility
          }
        }
      }
    }

    this.realtime.emitToTenant(tenantId, 'network:master', { enabled });
    return { networkMasterEnabled: enabled };
  }

  async updateSettings(user: AuthUser, phoneId: string, dto: UpdatePhoneSettingsDto) {
    const tenantId = user.tenantId!;
    const phone = await this.getOwnedPhone(tenantId, phoneId);

    const nextSettings = {
      ...(phone.settings || {}),
      ...(dto.dailyMessageLimit !== undefined ? { dailyMessageLimit: dto.dailyMessageLimit } : {}),
      ...(dto.autoReplyEnabled !== undefined ? { autoReplyEnabled: dto.autoReplyEnabled } : {}),
    };

    let credentialsEnc = phone.providerCredentialsEnc;
    if (dto.providerAccessToken) {
      credentialsEnc = this.cryptoService.encrypt(
        JSON.stringify({
          accessToken: dto.providerAccessToken,
          phoneNumberId: dto.providerPhoneNumberId || phone.providerPhoneNumberId || '',
        }),
      );
    }

    const [updated] = await this.database.db
      .update(phoneAccounts)
      .set({
        accountName: dto.accountName ?? phone.accountName,
        providerPhoneNumberId: dto.providerPhoneNumberId ?? phone.providerPhoneNumberId,
        providerCredentialsEnc: credentialsEnc,
        settings: nextSettings,
        updatedAt: new Date(),
      })
      .where(eq(phoneAccounts.id, phone.id))
      .returning();

    this.realtime.emitToTenant(tenantId, 'phone:updated', { phoneAccountId: phone.id });
    return { ...updated, providerCredentialsEnc: undefined };
  }

  async getActivity(tenantId: string, phoneId: string) {
    await this.getOwnedPhone(tenantId, phoneId);
    const recentMessages = await this.database.db
      .select()
      .from(messages)
      .where(and(eq(messages.tenantId, tenantId), eq(messages.phoneAccountId, phoneId)))
      .orderBy(desc(messages.createdAt))
      .limit(50);

    const recentSessions = await this.database.db
      .select()
      .from(connectionSessions)
      .where(eq(connectionSessions.phoneAccountId, phoneId))
      .orderBy(desc(connectionSessions.connectedAt))
      .limit(20);

    const healthHistory = await this.database.db
      .select()
      .from(accountHealth)
      .where(eq(accountHealth.phoneAccountId, phoneId))
      .orderBy(desc(accountHealth.calculatedAt))
      .limit(20);

    return { recentMessages, recentSessions, healthHistory };
  }

  async remove(user: AuthUser, phoneId: string, ipAddress?: string) {
    const tenantId = user.tenantId!;
    const phone = await this.getOwnedPhone(tenantId, phoneId);

    if (phone.connectionStatus === ConnectionStatus.CONNECTED) {
      await this.disconnect(user, phoneId, 'Remoção do número pelo cliente', ipAddress);
    }

    await this.database.db.delete(phoneAccounts).where(eq(phoneAccounts.id, phone.id));

    await this.auditService.log({
      tenantId,
      actorUserId: user.userId,
      action: 'PHONE_REMOVED',
      entityType: 'phone_account',
      entityId: phone.id,
      beforeState: { phoneE164: phone.phoneE164, accountName: phone.accountName },
      ipAddress,
    });

    this.realtime.emitToTenant(tenantId, 'phone:removed', { phoneAccountId: phone.id });
    return { removed: true };
  }

  async recalculateHealth(tenantId: string, phoneId: string) {
    const [phone] = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.id, phoneId))
      .limit(1);
    if (!phone) return null;

    const msgStats = await this.database.db
      .select({
        total: sql<number>`count(*)::int`,
        delivered: sql<number>`count(*) filter (where ${messages.deliveryStatus} in ('DELIVERED', 'READ', 'SENT'))::int`,
      })
      .from(messages)
      .where(eq(messages.phoneAccountId, phoneId));

    const total = msgStats[0]?.total ?? 0;
    const delivered = msgStats[0]?.delivered ?? 0;
    const deliveryRatePct = total > 0 ? (delivered / total) * 100 : 100;

    const availabilityPct =
      phone.connectionStatus === ConnectionStatus.CONNECTED
        ? Math.max(50, 100 - phone.disconnectionCount * 3)
        : phone.connectionStatus === ConnectionStatus.AWAITING_CONNECTION
          ? 100
          : Math.max(0, 60 - phone.disconnectionCount * 5);

    const hasProviderRestriction = phone.connectionStatus === ConnectionStatus.PROVIDER_RESTRICTED;

    const { score, classification } = calculateOperationalHealth({
      availabilityPct,
      deliveryRatePct,
      recentDisconnections: phone.disconnectionCount,
      integrationErrors: phone.errorCount,
      hasProviderRestriction,
    });

    const [snapshot] = await this.database.db
      .insert(accountHealth)
      .values({
        tenantId,
        phoneAccountId: phoneId,
        score,
        classification,
        availabilityPct: availabilityPct.toFixed(2),
        deliveryRatePct: deliveryRatePct.toFixed(2),
        recentDisconnections: phone.disconnectionCount,
        integrationErrors: phone.errorCount,
        hasProviderRestriction,
      })
      .returning();

    return snapshot;
  }

  async terminateActiveTestSessions(phoneId: string, reason: string) {
    await this.database.db
      .update(testSessions)
      .set({
        status: 'TERMINATED',
        terminationReason: reason,
        endedAt: new Date(),
      })
      .where(
        and(
          eq(testSessions.status, 'ACTIVE'),
          or(
            eq(testSessions.initiatorPhoneId, phoneId),
            eq(testSessions.responderPhoneId, phoneId),
          ),
        ),
      );
  }
}
