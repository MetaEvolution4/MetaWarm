import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import {
  messages,
  messageEvents,
  phoneAccounts,
  networkParticipants,
  testSessions,
  jobExecutions,
  eq,
  asc,
  sql,
} from '@metawarm/database';
import {
  ConnectionStatus,
  DeliveryStatus,
  FinancialStatus,
  MessageDirection,
  NetworkStatus,
  ReplyStatus,
} from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { RedisService } from '../../common/redis.service';
import { QUEUES } from '../../common/queues.constants';
import { AiReplyService } from './ai-reply.service';
import { NetworkService } from './network.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

@Processor(QUEUES.AUTO_REPLY, { concurrency: 10 })
export class AutoReplyProcessor extends WorkerHost {
  private readonly logger = new Logger(AutoReplyProcessor.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly aiReplyService: AiReplyService,
    private readonly networkService: NetworkService,
    private readonly realtime: RealtimeGateway,
  ) {
    super();
  }

  async process(job: Job<{ inboundMessageId: string }>): Promise<{ status: string }> {
    const { inboundMessageId } = job.data;
    const lockKey = `autoreply:${inboundMessageId}`;
    const acquired = await this.redis.acquireLock(lockKey, 60);
    if (!acquired) {
      return { status: 'locked_duplicate' };
    }

    const [jobExec] = await this.database.db
      .insert(jobExecutions)
      .values({
        queueName: QUEUES.AUTO_REPLY,
        jobId: String(job.id),
        jobName: job.name,
        status: 'RUNNING',
        attempts: job.attemptsMade + 1,
        payloadSummary: { inboundMessageId },
      })
      .returning();

    try {
      const [inbound] = await this.database.db
        .select()
        .from(messages)
        .where(eq(messages.id, inboundMessageId))
        .limit(1);

      if (!inbound) {
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'not_found' };
      }

      // 1. Strict deduplication: never reply twice to the same message
      if (inbound.replyStatus === ReplyStatus.REPLIED) {
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'already_replied' };
      }

      // 2. Strict privacy rule: never auto-reply to external private messages
      if (inbound.isExternalPrivate || !inbound.testSessionId) {
        await this.database.db
          .update(messages)
          .set({ replyStatus: ReplyStatus.NOT_APPLICABLE, updatedAt: new Date() })
          .where(eq(messages.id, inbound.id));
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'external_private_ignored' };
      }

      // 3. Verify phone eligibility right before replying (stop if disconnected, off-network, or suspended)
      const [responderPhone] = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(eq(phoneAccounts.id, inbound.phoneAccountId))
        .limit(1);

      if (
        !responderPhone ||
        responderPhone.connectionStatus !== ConnectionStatus.CONNECTED ||
        responderPhone.networkStatus !== NetworkStatus.PARTICIPATING ||
        responderPhone.financialStatus === FinancialStatus.SUSPENDED
      ) {
        await this.database.db
          .update(messages)
          .set({
            replyStatus: ReplyStatus.FAILED,
            errorMessage: 'Processamento interrompido: número desconectado, fora da rede ou suspenso',
            updatedAt: new Date(),
          })
          .where(eq(messages.id, inbound.id));
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'aborted_ineligible' };
      }

      // 4. Anti-loop protection via session turn count
      const [session] = await this.database.db
        .select()
        .from(testSessions)
        .where(eq(testSessions.id, inbound.testSessionId))
        .limit(1);

      if (!session || session.status !== 'ACTIVE') {
        await this.database.db
          .update(messages)
          .set({ replyStatus: ReplyStatus.NOT_APPLICABLE, updatedAt: new Date() })
          .where(eq(messages.id, inbound.id));
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'session_inactive' };
      }

      if (session.turnCount >= session.maxTurns) {
        await this.database.db
          .update(testSessions)
          .set({ status: 'COMPLETED', endedAt: new Date(), terminationReason: 'Limite máximo de turnos atingido (proteção anti-loop)' })
          .where(eq(testSessions.id, session.id));
        await this.database.db
          .update(messages)
          .set({ replyStatus: ReplyStatus.NOT_APPLICABLE, updatedAt: new Date() })
          .where(eq(messages.id, inbound.id));
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'loop_limit_reached' };
      }

      // 5. Find peer phone
      const peerId = inbound.peerPhoneAccountId;
      if (!peerId) {
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'missing_peer' };
      }
      const [peerPhone] = await this.database.db
        .select()
        .from(phoneAccounts)
        .where(eq(phoneAccounts.id, peerId))
        .limit(1);
      if (!peerPhone) {
        await this.finishJob(jobExec.id, 'COMPLETED');
        return { status: 'peer_not_found' };
      }

      // 6. Gather conversation context & responder alias
      const sessionHistory = await this.database.db
        .select()
        .from(messages)
        .where(eq(messages.testSessionId, session.id))
        .orderBy(asc(messages.createdAt))
        .limit(12);

      const [participant] = await this.database.db
        .select()
        .from(networkParticipants)
        .where(eq(networkParticipants.phoneAccountId, responderPhone.id))
        .limit(1);

      const replyText = await this.aiReplyService.generateContextualReply({
        incomingMessage: inbound.body,
        conversationHistory: sessionHistory.map((m) => ({
          role: m.phoneAccountId === responderPhone.id && m.direction === MessageDirection.OUTBOUND ? 'assistant' : 'user',
          content: m.body,
        })),
        scenarioType: session.scenarioType,
        responderAlias: participant?.contactAlias || responderPhone.accountName,
      });

      // Increment turnCount before sending to prevent infinite loops
      const nextTurn = session.turnCount + 1;
      await this.database.db
        .update(testSessions)
        .set({
          turnCount: nextTurn,
          ...(nextTurn >= session.maxTurns ? { status: 'COMPLETED', endedAt: new Date() } : {}),
        })
        .where(eq(testSessions.id, session.id));

      // Send reply via authorized provider (~20% chance of attaching a test image)
      const sendImageReply = Math.random() < 0.2;
      const outboundReply = await this.networkService.sendAuthorizedSessionMessage({
        sessionId: session.id,
        fromPhone: responderPhone,
        toPhone: peerPhone,
        body: replyText,
        contentType: sendImageReply ? 'IMAGE' : 'TEXT',
        replyToMessageId: inbound.id,
      });

      if (outboundReply.deliveryStatus === DeliveryStatus.FAILED) {
        throw new Error(outboundReply.errorMessage || 'Falha no envio da resposta automática');
      }

      // Mark inbound message as REPLIED
      await this.database.db
        .update(messages)
        .set({
          replyStatus: ReplyStatus.REPLIED,
          replyAttempts: sql`${messages.replyAttempts} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(messages.id, inbound.id));

      await this.database.db.insert(messageEvents).values({
        tenantId: responderPhone.tenantId,
        messageId: inbound.id,
        eventType: 'REPLY_SENT',
        payload: { replyMessageId: outboundReply.id, turn: nextTurn },
      });

      this.realtime.emitToTenant(responderPhone.tenantId, 'autoreply:completed', {
        inboundMessageId: inbound.id,
        replyMessageId: outboundReply.id,
      });

      await this.finishJob(jobExec.id, 'COMPLETED');
      return { status: 'replied' };
    } catch (err) {
      this.logger.error(`AutoReply job failed for ${inboundMessageId}: ${(err as Error).message}`);
      await this.database.db
        .update(messages)
        .set({
          replyAttempts: sql`${messages.replyAttempts} + 1`,
          replyStatus: job.attemptsMade + 1 >= (job.opts.attempts || 5) ? ReplyStatus.FAILED : ReplyStatus.PENDING,
          errorMessage: (err as Error).message,
          updatedAt: new Date(),
        })
        .where(eq(messages.id, inboundMessageId));

      await this.finishJob(jobExec.id, 'FAILED', (err as Error).message);
      throw err;
    } finally {
      await this.redis.releaseLock(lockKey);
    }
  }

  private async finishJob(id: string, status: string, errorMessage?: string) {
    await this.database.db
      .update(jobExecutions)
      .set({ status, errorMessage: errorMessage ?? null, finishedAt: new Date() })
      .where(eq(jobExecutions.id, id));
  }
}
