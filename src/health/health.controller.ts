import { Controller, Get } from '@nestjs/common';
import {
  HealthCheck,
  HealthCheckService,
  MemoryHealthIndicator,
} from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';

@Controller()
export class HealthController {
  constructor(
    private readonly healthCheck: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
  ) {}

  @Get('health')
  @HealthCheck()
  @SkipThrottle()
  async check() {
    const result = await this.healthCheck.check([
      () => this.memory.checkHeap('memory_heap', 256 * 1024 * 1024),
    ]);

    return { ...result, uptime: Number(process.uptime().toFixed(2)) };
  }
}
