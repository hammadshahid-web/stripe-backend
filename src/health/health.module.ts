import { Module } from '@nestjs/common';
import { TerminusModule } from '@nestjs/terminus';
import { HealthController } from './health.controller.js';
import { JobsModule } from '../modules/jobs/jobs.module.js';
import { JobsHealthIndicator } from '../modules/jobs/jobs-health.indicator.js';

@Module({
  imports: [
    TerminusModule.forRoot({ gracefulShutdownTimeoutMs: 1_000 }),
    JobsModule,
  ],
  controllers: [HealthController],
  providers: [JobsHealthIndicator],
})
export class HealthModule {}
