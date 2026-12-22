import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators';
import { DatabaseService } from '../../common/database.service';
import { RedisService } from '../../common/redis.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get()
  async check() {
    let dbOk = false;
    let redisOk = false;
    try {
      await this.database.pool.query('SELECT 1');
      dbOk = true;
    } catch {
      dbOk = false;
    }
    try {
      const pong = await this.redis.client.ping();
      redisOk = pong === 'PONG';
    } catch {
      redisOk = false;
    }
    return {
      status: dbOk && redisOk ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      services: { postgres: dbOk, redis: redisOk },
    };
  }
}
