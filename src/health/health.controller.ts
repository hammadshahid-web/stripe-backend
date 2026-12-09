import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaHealthIndicator } from '../database/prisma-health.indicator.js';
import { Public } from '../modules/auth/decorators/public.decorator.js';

@Controller()
export class HealthController {
  constructor(
    private readonly healthCheck: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
    private readonly database: PrismaHealthIndicator,
  ) {}

  @Get('health')
  @Public()
  @HealthCheck()
  @SkipThrottle()
  async check() {
    const result = await this.healthCheck.check([
      () => this.memory.checkHeap('memory_heap', 256 * 1024 * 1024),
      () => this.database.check('database'),
    ]);

    return { ...result, uptime: Number(process.uptime().toFixed(2)) };
  }
}
