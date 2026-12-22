import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QUEUES } from '../../common/queues.constants';
import { AiReplyService } from './ai-reply.service';
import { NetworkService } from './network.service';
import { AutoReplyProcessor } from './auto-reply.processor';
import { NetworkController } from './network.controller';

const runWorkersInline = process.env.RUN_WORKERS_INLINE !== 'false';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.AUTO_REPLY })],
  controllers: [NetworkController],
  providers: [
    AiReplyService,
    NetworkService,
    ...(runWorkersInline ? [AutoReplyProcessor] : []),
  ],
  exports: [NetworkService, AiReplyService],
})
export class NetworkModule {}
