import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import * as crypto from 'crypto';
import {
  phoneAccounts,
  networkParticipants,
  contacts,
  testSessions,
  messages,
  messageEvents,
  conversationScenarios,
  systemSettings,
  eq,
  and,
  ne,
  desc,
  inArray,
  sql,
} from '@metawarm/database';
import {
  ConnectionStatus,
  DeliveryStatus,
  FinancialStatus,
  MessageDirection,
  NetworkStatus,
  ReplyStatus,
  ScenarioType,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { CryptoService } from '../../common/crypto.service';
import { RedisService } from '../../common/redis.service';
import { QUEUES } from '../../common/queues.constants';
import { WhatsAppProviderRegistry } from '../providers/whatsapp-providers.service';
import { BaileysWhatsAppProvider } from '../providers/baileys-provider.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { pickRandomTestImage } from './test-media.helper';

@Injectable()
export class NetworkService {
  private readonly logger = new Logger(NetworkService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly cryptoService: CryptoService,
    private readonly redis: RedisService,
    private readonly providerRegistry: WhatsAppProviderRegistry,
    private readonly baileysProvider: BaileysWhatsAppProvider,
    private readonly realtime: RealtimeGateway,
    @InjectQueue(QUEUES.AUTO_REPLY) private readonly autoReplyQueue: Queue,
  ) {
    this.baileysProvider.registerInboundHandler(async (payload) => {
      // Match exact E.164 or Brazilian 8/9-digit equivalent
      const digits = payload.senderPhoneE164.replace(/\D/g, '');
      const phoneVariants = [`+${digits}`];
      if (digits.startsWith('55') && digits.length === 12) {
        phoneVariants.push(`+${digits.slice(0, 4)}9${digits.slice(4)}`);
      } else if (digits.startsWith('55') && digits.length === 13 && digits[4] === '9') {
        phoneVariants.push(`+${digits.slice(0, 4)}${digits.slice(5)}`);
      }

      const [senderPhone] = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(inArray(phoneAccounts.phoneE164, phoneVariants))
        .limit(1);

      let activeSessionId: string | null = null;
      if (senderPhone) {
        const sessions = await this.database.db
          .select()
          .from(testSessions)
          .where(
            and(
              eq(testSessions.status, 'ACTIVE'),
              sql`((${testSessions.initiatorPhoneId} = ${senderPhone.id} AND ${testSessions.responderPhoneId} = ${payload.recipientPhoneId}) OR (${testSessions.initiatorPhoneId} = ${payload.recipientPhoneId} AND ${testSessions.responderPhoneId} = ${senderPhone.id}))`,
            ),
          )
          .orderBy(desc(testSessions.startedAt))
          .limit(1);
        activeSessionId = sessions[0]?.id ?? null;
      }

      await this.ingestInboundMessage({
        recipientPhoneId: payload.recipientPhoneId,
        senderPhoneId: senderPhone?.id ?? null,
        senderPhoneE164: payload.senderPhoneE164,
        testSessionId: activeSessionId,
        providerMessageId: `in_${payload.recipientPhoneId.slice(0, 8)}_${payload.providerMessageId}`,
        body: payload.body,
        isExternalPrivate: !activeSessionId,
      });
    });
  }

  async getPublicNetworkSummary() {
    const onlineRows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(networkParticipants)
      .where(
        and(
          eq(networkParticipants.isActiveInNetwork, true),
          eq(networkParticipants.isEligible, true),
        ),
      );

    const activeSessionsRows = await this.database.db
      .select({ count: sql<number>`count(*)::int` })
      .from(testSessions)
      .where(eq(testSessions.status, 'ACTIVE'));

    return {
      onlineInNetwork: onlineRows[0]?.count ?? 0,
      activeTestSessions: activeSessionsRows[0]?.count ?? 0,
    };
  }

  async listContactsForTenant(tenantId: string) {
    return this.database.db
      .select()
      .from(contacts)
      .where(eq(contacts.tenantId, tenantId))
      .orderBy(desc(contacts.lastContactAt))
      .limit(100);
  }

  async listTestSessionsForTenant(tenantId: string) {
    return this.database.db
      .select()
      .from(testSessions)
      .where(eq(testSessions.initiatorTenantId, tenantId))
      .orderBy(desc(testSessions.startedAt))
      .limit(50);
  }

  async listRecentMessagesForTenant(tenantId: string, limit = 40) {
    return this.database.db
      .select({
        id: messages.id,
        direction: messages.direction,
        body: messages.body,
        deliveryStatus: messages.deliveryStatus,
        replyStatus: messages.replyStatus,
        isAutomatedTest: messages.isAutomatedTest,
        createdAt: messages.createdAt,
        accountName: phoneAccounts.accountName,
        phoneE164: phoneAccounts.phoneE164,
      })
      .from(messages)
      .innerJoin(phoneAccounts, eq(messages.phoneAccountId, phoneAccounts.id))
      .where(eq(messages.tenantId, tenantId))
      .orderBy(desc(messages.createdAt))
      .limit(limit);
  }

  /**
   * Continuous Shared Network Engine (Section 6):
   * Runs every 30s while eligible participants are active in the network,
   * independently of whether any user has the dashboard open.
   */
  @Cron('*/30 * * * * *')
  async runContinuousNetworkTick() {
    if (process.env.NODE_ENV === 'test') return;
    const lockOk = await this.redis.acquireLock('network:continuous-tick', 25);
    if (!lockOk) return;

    try {
      const eligiblePhones = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(
          and(
            eq(phoneAccounts.connectionStatus, ConnectionStatus.CONNECTED),
            eq(phoneAccounts.networkStatus, NetworkStatus.PARTICIPATING),
            ne(phoneAccounts.financialStatus, FinancialStatus.SUSPENDED),
          ),
        )
        .limit(20);

      if (eligiblePhones.length < 2) return;

      const realPhones = eligiblePhones.filter((p) => p.providerType !== 'SANDBOX');
      const sandboxPhones = eligiblePhones.filter((p) => p.providerType === 'SANDBOX');
      const pool = realPhones.length >= 2 ? realPhones : sandboxPhones;
      if (pool.length < 2) return;

      const shuffled = [...pool].sort(() => Math.random() - 0.5);
      const initiator = shuffled[0];
      const responder = shuffled.find((p) => p.id !== initiator.id);
      if (!responder) return;

      const scenarios = [
        ScenarioType.GREETING,
        ScenarioType.COMMERCIAL_SUPPORT,
        ScenarioType.QA,
        ScenarioType.PRODUCT_INFO,
        ScenarioType.SERVICE_CONFIRMATION,
        ScenarioType.DELIVERY_TEST,
        ScenarioType.MEDIA_TEST,
        ScenarioType.MEDIA_TEST,
      ];
      const scenarioType = scenarios[Math.floor(Math.random() * scenarios.length)];

      await this.startAuthorizedTestSession({
        tenantId: initiator.tenantId,
        initiatorPhoneId: initiator.id,
        responderPhoneId: responder.id,
        scenarioType,
      });
    } catch (err) {
      this.logger.warn(`Continuous network tick skipped: ${(err as Error).message}`);
    }
  }

  async listScenarios() {
    return this.database.db
      .select()
      .from(conversationScenarios)
      .where(eq(conversationScenarios.isActive, true));
  }

  /**
   * Processes verified Meta WhatsApp Cloud API webhook payloads.
   * External private messages are ingested with isExternalPrivate=true and NEVER auto-replied.
   */
  async handleMetaCloudWebhook(payload: Record<string, any>): Promise<number> {
    let processed = 0;
    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change?.value;
        const phoneNumberId = value?.metadata?.phone_number_id;
        const incomingList = Array.isArray(value?.messages) ? value.messages : [];
        if (!phoneNumberId || incomingList.length === 0) continue;

        const [recipient] = await this.database.db
          .select()
          .from(phoneAccounts)
          .where(eq(phoneAccounts.providerPhoneNumberId, String(phoneNumberId)))
          .limit(1);
        if (!recipient) continue;

        for (const msg of incomingList) {
          const senderDigits = String(msg?.from || '').replace(/\D/g, '');
          const body = msg?.text?.body || msg?.caption || '';
          if (!senderDigits || !body) continue;

          const senderE164 = `+${senderDigits}`;
          const [senderPhone] = await this.database.db
            .select()
            .from(phoneAccounts)
            .where(eq(phoneAccounts.phoneE164, senderE164))
            .limit(1);

          let activeSessionId: string | null = null;
          if (senderPhone) {
            const sessions = await this.database.db
              .select()
              .from(testSessions)
              .where(
                and(
                  eq(testSessions.status, 'ACTIVE'),
                  sql`((${testSessions.initiatorPhoneId} = ${senderPhone.id} AND ${testSessions.responderPhoneId} = ${recipient.id}) OR (${testSessions.initiatorPhoneId} = ${recipient.id} AND ${testSessions.responderPhoneId} = ${senderPhone.id}))`,
                ),
              )
              .orderBy(desc(testSessions.startedAt))
              .limit(1);
            activeSessionId = sessions[0]?.id ?? null;
          }

          await this.ingestInboundMessage({
            recipientPhoneId: recipient.id,
            senderPhoneId: senderPhone?.id ?? null,
            senderPhoneE164: senderE164,
            testSessionId: activeSessionId,
            providerMessageId: `meta_in_${recipient.id.slice(0, 8)}_${msg.id || Date.now()}`,
            body,
            isExternalPrivate: !activeSessionId,
          });
          processed++;
        }
      }
    }
    return processed;
  }

  private async getOperationalLimits() {
    const [setting] = await this.database.db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, 'operational_limits'))
      .limit(1);
    const val = (setting?.value as Record<string, number>) || {};
    return {
      maxTestTurnsPerSession: val.maxTestTurnsPerSession ?? 6,
      autoReplyMaxRetries: val.autoReplyMaxRetries ?? 5,
    };
  }

  /**
   * Starts an authorized technical test session between two eligible active network participants.
   */
  async startAuthorizedTestSession(params: {
    tenantId: string;
    initiatorPhoneId: string;
    responderPhoneId?: string;
    scenarioType: ScenarioType;
    customMessage?: string;
  }) {
    const [initiator] = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(
        and(
          eq(phoneAccounts.id, params.initiatorPhoneId),
          eq(phoneAccounts.tenantId, params.tenantId),
        ),
      )
      .limit(1);

    if (!initiator) throw new NotFoundException('Número de origem não encontrado');
    if (
      initiator.connectionStatus !== ConnectionStatus.CONNECTED ||
      initiator.networkStatus !== NetworkStatus.PARTICIPATING ||
      initiator.financialStatus === FinancialStatus.SUSPENDED
    ) {
      throw new BadRequestException(
        'O número de origem deve estar conectado, adimplente e ativo na rede compartilhada.',
      );
    }

    // Find an eligible responder in the shared network
    let responder;
    if (params.responderPhoneId) {
      const [found] = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(
          and(
            eq(phoneAccounts.id, params.responderPhoneId),
            eq(phoneAccounts.connectionStatus, ConnectionStatus.CONNECTED),
            eq(phoneAccounts.networkStatus, NetworkStatus.PARTICIPATING),
            ne(phoneAccounts.financialStatus, FinancialStatus.SUSPENDED),
          ),
        )
        .limit(1);
      responder = found;
    } else {
      const isSandbox = initiator.providerType === 'SANDBOX';
      const candidates = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(
          and(
            ne(phoneAccounts.id, initiator.id),
            eq(phoneAccounts.connectionStatus, ConnectionStatus.CONNECTED),
            eq(phoneAccounts.networkStatus, NetworkStatus.PARTICIPATING),
            ne(phoneAccounts.financialStatus, FinancialStatus.SUSPENDED),
            isSandbox
              ? eq(phoneAccounts.providerType, 'SANDBOX')
              : ne(phoneAccounts.providerType, 'SANDBOX'),
          ),
        )
        .limit(10);
      responder = candidates[Math.floor(Math.random() * candidates.length)];
    }

    if (!responder) {
      throw new BadRequestException(
        'Nenhum outro número elegível ativo na rede compartilhada disponível para sessão de teste no momento.',
      );
    }

    const limits = await this.getOperationalLimits();

    const [session] = await this.database.db
      .insert(testSessions)
      .values({
        initiatorTenantId: initiator.tenantId,
        responderTenantId: responder.tenantId,
        initiatorPhoneId: initiator.id,
        responderPhoneId: responder.id,
        scenarioType: params.scenarioType,
        status: 'ACTIVE',
        turnCount: 0,
        maxTurns: limits.maxTestTurnsPerSession,
        isAutomatedTest: true,
      })
      .returning();

    // Pick initial message from scenario library or custom test prompt
    let messageBody = params.customMessage;
    if (!messageBody) {
      const [scenario] = await this.database.db
        .select()
        .from(conversationScenarios)
        .where(eq(conversationScenarios.scenarioType, params.scenarioType))
        .limit(1);
      if (scenario?.prompts?.length) {
        messageBody = scenario.prompts[Math.floor(Math.random() * scenario.prompts.length)];
      } else {
        messageBody = `[Teste Automatizado MetaWarm] Validação técnica do cenário ${params.scenarioType}.`;
      }
    }

    if (params.scenarioType === ScenarioType.FAILURE_TEST && !params.customMessage) {
      messageBody = `[Teste de Falha MetaWarm] __SIMULATE_FAILURE__`;
    }

    const shouldSendImage =
      params.scenarioType === ScenarioType.MEDIA_TEST ||
      (!params.customMessage && params.scenarioType !== ScenarioType.FAILURE_TEST && Math.random() < 0.25);

    let mediaBuffer: Buffer | null = null;
    if (shouldSendImage) {
      const img = pickRandomTestImage();
      mediaBuffer = img.buffer;
      if (!params.customMessage) {
        messageBody = img.caption;
      }
    }

    const sendResult = await this.sendAuthorizedSessionMessage({
      sessionId: session.id,
      fromPhone: initiator,
      toPhone: responder,
      body: messageBody,
      contentType: shouldSendImage ? 'IMAGE' : 'TEXT',
      mediaBuffer,
    });

    await this.database.db
      .update(phoneAccounts)
      .set({ totalTestsExecuted: initiator.totalTestsExecuted + 1 })
      .where(eq(phoneAccounts.id, initiator.id));

    return { session, initialMessage: sendResult };
  }

  /**
   * Sends an outbound message in an authorized test session and delivers it to the responder
   * (in Sandbox mode, immediately triggers inbound ingestion + mandatory auto-reply queue).
   */
  async sendAuthorizedSessionMessage(params: {
    sessionId: string;
    fromPhone: typeof phoneAccounts.$inferSelect;
    toPhone: typeof phoneAccounts.$inferSelect;
    body: string;
    contentType?: 'TEXT' | 'IMAGE' | 'AUDIO' | 'DOCUMENT';
    mediaBuffer?: Buffer | null;
    replyToMessageId?: string;
  }) {
    const provider = this.providerRegistry.get(params.fromPhone.providerType);
    let accessToken: string | undefined;
    if (params.fromPhone.providerCredentialsEnc) {
      const creds = JSON.parse(this.cryptoService.decrypt(params.fromPhone.providerCredentialsEnc));
      accessToken = creds.accessToken;
    }

    const resolvedContentType = params.contentType || 'TEXT';
    const resolvedMediaBuffer =
      resolvedContentType === 'IMAGE'
        ? params.mediaBuffer || pickRandomTestImage().buffer
        : null;

    const result = await provider.sendMessage({
      phoneAccountId: params.fromPhone.id,
      fromPhoneE164: params.fromPhone.phoneE164,
      toPhoneE164: params.toPhone.phoneE164,
      phoneNumberId: params.fromPhone.providerPhoneNumberId,
      accessToken,
      contentType: resolvedContentType,
      body: params.body,
      mediaBuffer: resolvedMediaBuffer,
      isAutomatedTest: true,
    });

    const providerMsgId =
      result.providerMessageId || `mw_fail_${crypto.randomBytes(8).toString('hex')}`;

    const [outbound] = await this.database.db
      .insert(messages)
      .values({
        tenantId: params.fromPhone.tenantId,
        phoneAccountId: params.fromPhone.id,
        peerPhoneAccountId: params.toPhone.id,
        testSessionId: params.sessionId,
        direction: MessageDirection.OUTBOUND,
        providerMessageId: providerMsgId,
        replyToMessageId: params.replyToMessageId ?? null,
        contentType: params.contentType || 'TEXT',
        body: params.body,
        deliveryStatus: result.success ? DeliveryStatus.DELIVERED : DeliveryStatus.FAILED,
        replyStatus: ReplyStatus.NOT_APPLICABLE,
        isAutomatedTest: true,
        isExternalPrivate: false,
        errorMessage: result.error ?? null,
      })
      .returning();

    await this.database.db.insert(messageEvents).values({
      tenantId: params.fromPhone.tenantId,
      messageId: outbound.id,
      eventType: result.success ? 'DELIVERED' : 'FAILED',
      payload: { providerType: params.fromPhone.providerType, error: result.error },
    });

    await this.database.db
      .update(phoneAccounts)
      .set({
        totalMessagesSent: sql`${phoneAccounts.totalMessagesSent} + 1`,
        ...(result.success ? {} : { errorCount: sql`${phoneAccounts.errorCount} + 1`, lastErrorMessage: result.error }),
        updatedAt: new Date(),
      })
      .where(eq(phoneAccounts.id, params.fromPhone.id));

    await this.recordContactInteraction(params.fromPhone.tenantId, params.toPhone.id, params.toPhone.phoneE164);

    this.realtime.emitToTenant(params.fromPhone.tenantId, 'message:new', outbound);

    // If delivered to another managed participant (Sandbox or Baileys), record inbound and enqueue mandatory auto-reply
    // (Deduplicated by `in_<recipient>_<providerMsgId>` if Baileys messages.upsert also fires)
    if (
      result.success &&
      (provider.capabilities.isSandbox || params.toPhone.providerType === 'BAILEYS')
    ) {
      await this.ingestInboundMessage({
        recipientPhoneId: params.toPhone.id,
        senderPhoneId: params.fromPhone.id,
        senderPhoneE164: params.fromPhone.phoneE164,
        testSessionId: params.sessionId,
        providerMessageId: `in_${params.toPhone.id.slice(0, 8)}_${providerMsgId}`,
        body: params.body,
        contentType: params.contentType || 'TEXT',
        isExternalPrivate: false,
      });
    }

    return outbound;
  }

  /**
   * Ingests an inbound message (from Sandbox or Meta Cloud API Webhook).
   * STRICT RULE (Section 23):
   * - Private external messages (isExternalPrivate = true or not belonging to an authorized test session)
   *   are NEVER auto-replied!
   * - Eligible test session messages are ALWAYS persisted with replyStatus = PENDING
   *   and enqueued in BullMQ until answered (with deduplication).
   */
  async ingestInboundMessage(params: {
    recipientPhoneId: string;
    senderPhoneId?: string | null;
    senderPhoneE164: string;
    testSessionId?: string | null;
    providerMessageId: string;
    body: string;
    contentType?: 'TEXT' | 'IMAGE' | 'AUDIO' | 'DOCUMENT';
    isExternalPrivate: boolean;
  }) {
    // Deduplication by providerMessageId
    const existing = await this.database.db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.providerMessageId, params.providerMessageId))
      .limit(1);
    if (existing.length > 0) {
      return { deduplicated: true, messageId: existing[0].id };
    }

    const [recipient] = await this.database.db
      .select()
      .from(phoneAccounts)
      .where(eq(phoneAccounts.id, params.recipientPhoneId))
      .limit(1);
    if (!recipient) return { ignored: true };

    const isEligibleForAutoReply =
      !params.isExternalPrivate &&
      Boolean(params.testSessionId) &&
      recipient.connectionStatus === ConnectionStatus.CONNECTED &&
      recipient.networkStatus === NetworkStatus.PARTICIPATING &&
      recipient.financialStatus !== FinancialStatus.SUSPENDED &&
      recipient.settings?.autoReplyEnabled !== false;

    const [inbound] = await this.database.db
      .insert(messages)
      .values({
        tenantId: recipient.tenantId,
        phoneAccountId: recipient.id,
        peerPhoneAccountId: params.senderPhoneId ?? null,
        testSessionId: params.testSessionId ?? null,
        direction: MessageDirection.INBOUND,
        providerMessageId: params.providerMessageId,
        contentType: params.contentType || 'TEXT',
        body: params.body,
        deliveryStatus: DeliveryStatus.DELIVERED,
        replyStatus: isEligibleForAutoReply ? ReplyStatus.PENDING : ReplyStatus.NOT_APPLICABLE,
        isAutomatedTest: !params.isExternalPrivate,
        isExternalPrivate: params.isExternalPrivate,
      })
      .returning();

    await this.database.db
      .update(phoneAccounts)
      .set({
        totalMessagesReceived: sql`${phoneAccounts.totalMessagesReceived} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(phoneAccounts.id, recipient.id));

    // Always ensure the sender contact is registered for the receiving number (both DB catalog & WhatsApp device)
    if (params.senderPhoneE164) {
      await this.recordContactInteraction(
        recipient.tenantId,
        params.senderPhoneId ?? null,
        params.senderPhoneE164,
        recipient.id,
      );
    }

    this.realtime.emitToTenant(recipient.tenantId, 'message:new', inbound);

    if (isEligibleForAutoReply) {
      const limits = await this.getOperationalLimits();
      const naturalDelayMs = recipient.providerType === 'SANDBOX' ? 0 : 4000;
      await this.autoReplyQueue.add(
        'reply-test-message',
        { inboundMessageId: inbound.id },
        {
          jobId: `reply_${inbound.id}`, // Guarantees no duplicate jobs for the same message
          delay: naturalDelayMs,
          attempts: limits.autoReplyMaxRetries,
          backoff: { type: 'exponential', delay: 2000 },
          removeOnComplete: 500,
          removeOnFail: false,
        },
      );

      await this.database.db.insert(messageEvents).values({
        tenantId: recipient.tenantId,
        messageId: inbound.id,
        eventType: 'REPLY_SCHEDULED',
        payload: { queue: QUEUES.AUTO_REPLY },
      });
    }

    return { deduplicated: false, message: inbound, autoReplyQueued: isEligibleForAutoReply };
  }

  private async recordContactInteraction(
    tenantId: string,
    peerPhoneId: string | null,
    peerPhoneE164: string,
    receivingPhoneAccountId?: string,
  ) {
    let participant: typeof networkParticipants.$inferSelect | undefined;
    if (peerPhoneId) {
      const [found] = await this.database.db
        .select()
        .from(networkParticipants)
        .where(eq(networkParticipants.phoneAccountId, peerPhoneId))
        .limit(1);
      participant = found;
    }

    const alias = participant?.contactAlias || `me_Contato_${peerPhoneE164.replace(/\D/g, '').slice(-4)}`;

    const existing = await this.database.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.tenantId, tenantId), eq(contacts.phoneE164, peerPhoneE164)))
      .limit(1);

    if (existing.length > 0) {
      await this.database.db
        .update(contacts)
        .set({
          interactionCount: existing[0].interactionCount + 1,
          lastContactAt: new Date(),
          networkStatus: participant?.isActiveInNetwork ? 'PARTICIPATING' : existing[0].networkStatus,
        })
        .where(eq(contacts.id, existing[0].id));
    } else {
      await this.database.db.insert(contacts).values({
        tenantId,
        phoneE164: peerPhoneE164,
        internalAlias: alias,
        networkStatus: participant?.isActiveInNetwork ? 'PARTICIPATING' : 'OUT_OF_NETWORK',
        interactionCount: 1,
      });
    }

    // Ensure the sender contact is registered on the receiving Baileys WhatsApp device (idempotent per device)
    if (receivingPhoneAccountId) {
      await this.baileysProvider.ensureContactSaved(receivingPhoneAccountId, peerPhoneE164, alias);
    }
  }
}
