import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';
import { RedisService } from './redis.service';
import { CryptoService } from './crypto.service';
import { AuditService } from './audit.service';

@Global()
@Module({
  providers: [DatabaseService, RedisService, CryptoService, AuditService],
  exports: [DatabaseService, RedisService, CryptoService, AuditService],
})
export class CommonModule {}
