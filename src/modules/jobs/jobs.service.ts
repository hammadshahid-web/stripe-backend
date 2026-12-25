import {
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { PgBoss, type Job } from 'pg-boss';
import { Prisma } from '../../generated/prisma/client.js';
import type { Environment } from '../../config/env.schema.js';
import { AppConfigService } from '../../config/configuration.js';
import {
  JOB_NAMES,
  JOB_SCHEDULES,
  MANUAL_JOB_NAMES,
  type JobName,
} from './jobs.constants.js';
import { JobsRegistryService } from './jobs-registry.service.js';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private boss: PgBoss | null = null;
  private started = false;
  private handlersRunning = false;

  constructor(
    private readonly config: AppConfigService,
    private readonly env: ConfigService<Environment, true>,
    private readonly registry: JobsRegistryService,
    private readonly logger: PinoLogger,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!this.config.jobs.enabled) {
      this.logger.warn('Background jobs are disabled by JOBS_ENABLED.');
      return;
    }
    const connectionString = this.env.get('DIRECT_URL', { infer: true });
    if (!connectionString) {
      throw new Error('DIRECT_URL is required while JOBS_ENABLED=true.');
    }
    this.boss = new PgBoss({
      connectionString,
      schema: 'pgboss',
      max: 4,
      instanceName: `launchkit-${process.pid}`,
      persistQueueStats: true,
    });
    this.boss.on('error', (error: Error) =>
      this.logger.error({ errorType: error.name }, 'pg-boss reported an error'),
    );
    await this.boss.start();
    this.started = true;

    // pg-boss validates a queue's deadLetter target during createQueue, so
    // provision every dead-letter queue before the queues that reference it.
    for (const name of JOB_NAMES) {
      await this.boss.createQueue(`${name}-dead`);
    }

    for (const name of JOB_NAMES) {
      await this.boss.createQueue(name, {
        retryLimit: name === 'deliver-order' ? 8 : 3,
        retryDelay: 5,
        retryBackoff: true,
        retryDelayMax: 3_600,
        deadLetter: `${name}-dead`,
      });
    }

    for (const [name, handler] of this.registry.entries()) {
      if (this.config.jobs.runInApiProcess)
        await this.registerWorker(name, handler);
      const cron = JOB_SCHEDULES[name];
      if (cron && this.config.jobs.runInApiProcess) {
        await this.boss.schedule(name, cron, {}, { key: `launchkit.${name}` });
      }
    }
    this.handlersRunning = this.config.jobs.runInApiProcess;
    this.logger.info(
      {
        handlersRunning: this.handlersRunning,
        handlerCount: this.registry.entries().length,
      },
      'Background job service started',
    );
  }

  private async registerWorker(
    name: JobName,
    handler: (
      job: Job<Record<string, unknown>>,
    ) => Promise<void | Record<string, unknown>>,
  ) {
    if (!this.boss) return;
    await this.boss.work<Record<string, unknown>>(
      name,
      { batchSize: 1 },
      async ([job]) => {
        if (!job) return;
        const started = Date.now();
        const run = await this.prisma.jobRunLog.create({
          data: { jobName: name, jobId: job.id, status: 'RUNNING' },
        });
        try {
          const counts = await handler(job);
          await this.prisma.jobRunLog.update({
            where: { id: run.id },
            data: {
              status: 'SUCCEEDED',
              finishedAt: new Date(),
              durationMs: Date.now() - started,
              ...(counts ? { counts: counts as Prisma.InputJsonValue } : {}),
            },
          });
        } catch (error: unknown) {
          const message = `${error instanceof Error ? error.name : 'UnknownError'}; attempt failed`;
          await this.prisma.jobRunLog.update({
            where: { id: run.id },
            data: {
              status: 'FAILED',
              finishedAt: new Date(),
              durationMs: Date.now() - started,
              error: message,
            },
          });
          throw error;
        }
      },
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.boss && this.started)
      await this.boss.stop({ graceful: true, timeout: 30_000 });
    this.started = false;
  }

  isHealthy(): boolean {
    return !this.config.jobs.enabled || this.started;
  }

  isStarted(): boolean {
    return this.started;
  }

  isRunningWorkers(): boolean {
    return this.handlersRunning;
  }

  async send(
    name: JobName,
    data: Record<string, unknown>,
    options?: { singletonKey?: string },
  ): Promise<string | null> {
    if (!this.boss || !this.started)
      throw new Error('Job queue is unavailable.');
    return this.boss.send(name, data, {
      retryLimit: name === 'deliver-order' ? 8 : 3,
      retryDelay: 5,
      retryBackoff: true,
      retryDelayMax: 3_600,
      deadLetter: `${name}-dead`,
      ...(options?.singletonKey ? { singletonKey: options.singletonKey } : {}),
    });
  }

  async sendInTransaction(
    name: JobName,
    data: Record<string, unknown>,
    db: {
      executeSql: (
        text: string,
        values: unknown[],
      ) => Promise<{ rows: unknown[] }>;
    },
    options?: { singletonKey?: string },
  ): Promise<string | null> {
    if (!this.boss || !this.started)
      throw new Error('Job queue is unavailable.');
    return this.boss.send(name, data, {
      retryLimit: name === 'deliver-order' ? 8 : 3,
      retryDelay: 5,
      retryBackoff: true,
      retryDelayMax: 3_600,
      deadLetter: `${name}-dead`,
      db,
      ...(options?.singletonKey ? { singletonKey: options.singletonKey } : {}),
    });
  }

  async trigger(name: JobName): Promise<string | null> {
    if (!MANUAL_JOB_NAMES.includes(name))
      throw new Error('Job is not allowed for manual execution.');
    return this.send(name, {}, { singletonKey: `manual:${name}` });
  }

  async status() {
    if (!this.boss || !this.started)
      return { enabled: this.config.jobs.enabled, started: false, queues: [] };
    const queues = await Promise.all(
      JOB_NAMES.map(async (name) => {
        const [stats, dead] = await Promise.all([
          this.boss!.getQueueStats(name, { force: true }),
          this.boss!.getQueueStats(`${name}-dead`, { force: true }),
        ]);
        const counts = stats.reduce(
          (total, item) => ({
            queued: total.queued + item.queuedCount,
            active: total.active + item.activeCount,
            failed: total.failed + item.failedCount,
            completedDelta: total.completedDelta + (item.completedDelta ?? 0),
          }),
          { queued: 0, active: 0, failed: 0, completedDelta: 0 },
        );
        const deadCount = dead.reduce(
          (total, item) => total + item.totalCount,
          0,
        );
        const lastRun = await this.prisma.jobRunLog.findFirst({
          where: { jobName: name },
          orderBy: { startedAt: 'desc' },
          select: {
            status: true,
            startedAt: true,
            finishedAt: true,
            durationMs: true,
            counts: true,
            error: true,
          },
        });
        return {
          name,
          counts,
          deadLetterCount: deadCount,
          schedule: JOB_SCHEDULES[name],
          lastRun,
        };
      }),
    );
    return {
      enabled: true,
      started: true,
      workersRunning: this.handlersRunning,
      queues,
    };
  }
}
