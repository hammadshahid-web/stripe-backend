import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import { JobsService } from './jobs.service.js';

@Injectable()
export class JobsHealthIndicator {
  constructor(
    private readonly health: HealthIndicatorService,
    private readonly jobs: JobsService,
  ) {}

  async check(key = 'jobs') {
    const indicator = this.health.check(key);
    return this.jobs.isHealthy()
      ? indicator.up({ workersRunning: this.jobs.isRunningWorkers() })
      : indicator.down({ message: 'Queue is not connected.' });
  }
}
