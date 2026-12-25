import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { PrismaHealthIndicator } from '../database/prisma-health.indicator.js';
import { Public } from '../modules/auth/decorators/public.decorator.js';
import { JobsHealthIndicator } from '../modules/jobs/jobs-health.indicator.js';

@Controller()
export class HealthController {
  constructor(
    private readonly healthCheck: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
    private readonly database: PrismaHealthIndicator,
    private readonly jobs: JobsHealthIndicator,
  ) {}

  @Get('health')
  @Public()
  @HealthCheck()
  @SkipThrottle()
  async check() {
    const result = await this.healthCheck.check([
      () => this.memory.checkHeap('memory_heap', 256 * 1024 * 1024),
      () => this.database.check('database'),
      () => this.jobs.check('jobs'),
    ]);

    return { ...result, uptime: Number(process.uptime().toFixed(2)) };
  }
}
