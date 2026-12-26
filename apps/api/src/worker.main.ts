import * as dotenv from 'dotenv';
import * as path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { CommonModule } from './common/common.module';
import { validateProductionEnv } from './common/env-validator';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { ProvidersModule } from './modules/providers/providers.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { NetworkModule } from './modules/network/network.module';
import { BillingModule } from './modules/billing/billing.module';
import { AutoReplyProcessor } from './modules/network/auto-reply.processor';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT || 6379),
        password: process.env.REDIS_PASSWORD || undefined,
      },
    }),
    CommonModule,
    RealtimeModule,
    ProvidersModule,
    NotificationsModule,
    NetworkModule,
    BillingModule,
  ],
  providers: [AutoReplyProcessor],
})
class WorkerAppModule {}

async function bootstrapWorker() {
  validateProductionEnv();
  const app = await NestFactory.createApplicationContext(WorkerAppModule);
  app.enableShutdownHooks();
  console.log('[MetaWarm Worker] Standalone BullMQ & Cron Worker started.');
}

bootstrapWorker();
