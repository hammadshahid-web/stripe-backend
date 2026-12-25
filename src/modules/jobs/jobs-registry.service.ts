import { Injectable } from '@nestjs/common';
import type { Job } from 'pg-boss';
import type { JobName } from './jobs.constants.js';

export type JobHandler = (
  job: Job<Record<string, unknown>>,
) => Promise<void | Record<string, unknown>>;

@Injectable()
export class JobsRegistryService {
  private readonly handlers = new Map<JobName, JobHandler>();

  register(name: JobName, handler: JobHandler): void {
    if (this.handlers.has(name))
      throw new Error(`Job handler already registered: ${name}`);
    this.handlers.set(name, handler);
  }

  get(name: JobName): JobHandler | undefined {
    return this.handlers.get(name);
  }

  entries(): Array<[JobName, JobHandler]> {
    return [...this.handlers.entries()];
  }
}
