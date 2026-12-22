import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import {
  notifications,
  notificationPreferences,
  tenants,
  eq,
  and,
  desc,
} from '@metawarm/database';
import { NotificationEventType } from '@metawarm/shared';
import { DatabaseService } from '../../common/database.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface EmitNotificationInput {
  tenantId: string;
  userId?: string | null;
  eventType: NotificationEventType;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private transporter: nodemailer.Transporter | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly realtime: RealtimeGateway,
  ) {
    if (process.env.SMTP_HOST && process.env.SMTP_USER) {
      this.transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: Number(process.env.SMTP_PORT || 587) === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
    }
  }

  async notify(input: EmitNotificationInput): Promise<void> {
    const [pref] = await this.database.db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.tenantId, input.tenantId),
          eq(notificationPreferences.eventType, input.eventType),
        ),
      )
      .limit(1);

    const inAppEnabled = pref ? pref.inAppEnabled : true;
    const emailEnabled = pref ? pref.emailEnabled : true;

    if (inAppEnabled) {
      const [created] = await this.database.db
        .insert(notifications)
        .values({
          tenantId: input.tenantId,
          userId: input.userId ?? null,
          eventType: input.eventType,
          channel: 'IN_APP',
          title: input.title,
          body: input.body,
          metadata: input.metadata ?? {},
          sentAt: new Date(),
        })
        .returning();

      this.realtime.emitToTenant(input.tenantId, 'notification:new', created);
    }

    if (emailEnabled && this.transporter) {
      try {
        const [tenant] = await this.database.db
          .select({ email: tenants.email })
          .from(tenants)
          .where(eq(tenants.id, input.tenantId))
          .limit(1);
        if (tenant?.email) {
          await this.transporter.sendMail({
            from: process.env.SMTP_FROM || 'MetaWarm <no-reply@metawarm.com.br>',
            to: tenant.email,
            subject: `[MetaWarm] ${input.title}`,
            text: input.body,
          });
        }
      } catch (err) {
        this.logger.warn(`Email notification failed: ${(err as Error).message}`);
      }
    }
  }

  async listForTenant(tenantId: string, limit = 50) {
    return this.database.db
      .select()
      .from(notifications)
      .where(eq(notifications.tenantId, tenantId))
      .orderBy(desc(notifications.createdAt))
      .limit(limit);
  }

  async markAsRead(tenantId: string, notificationId: string) {
    await this.database.db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.id, notificationId), eq(notifications.tenantId, tenantId)));
    return { read: true };
  }

  async markAllAsRead(tenantId: string) {
    await this.database.db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.tenantId, tenantId));
    return { readAll: true };
  }

  async getPreferences(tenantId: string) {
    const existing = await this.database.db
      .select()
      .from(notificationPreferences)
      .where(eq(notificationPreferences.tenantId, tenantId));

    const map = new Map(existing.map((e) => [e.eventType, e]));
    return Object.values(NotificationEventType).map((eventType) => ({
      eventType,
      inAppEnabled: map.get(eventType)?.inAppEnabled ?? true,
      emailEnabled: map.get(eventType)?.emailEnabled ?? true,
    }));
  }

  async updatePreference(
    tenantId: string,
    eventType: NotificationEventType,
    inAppEnabled: boolean,
    emailEnabled: boolean,
  ) {
    const existing = await this.database.db
      .select()
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.tenantId, tenantId),
          eq(notificationPreferences.eventType, eventType),
        ),
      )
      .limit(1);

    if (existing.length > 0) {
      await this.database.db
        .update(notificationPreferences)
        .set({ inAppEnabled, emailEnabled })
        .where(eq(notificationPreferences.id, existing[0].id));
    } else {
      await this.database.db.insert(notificationPreferences).values({
        tenantId,
        eventType,
        inAppEnabled,
        emailEnabled,
      });
    }
    return { eventType, inAppEnabled, emailEnabled };
  }
}
