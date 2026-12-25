import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PinoLogger } from 'nestjs-pino';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { MANUAL_JOB_NAMES, type JobName } from './jobs.constants.js';
import { JobsService } from './jobs.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { Request } from 'express';
import { Req } from '@nestjs/common';

@ApiTags('Admin Jobs')
@ApiBearerAuth()
@Controller('admin/jobs')
@Roles('ADMIN')
export class JobsController {
  constructor(
    private readonly jobs: JobsService,
    private readonly logger: PinoLogger,
    private readonly audit: AuditService,
  ) {}

  @Get('status')
  status() {
    return this.jobs.status();
  }

  @Post(':name/run')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async run(
    @Param('name') name: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Req() request: Request,
  ) {
    if (!MANUAL_JOB_NAMES.includes(name as JobName))
      throw new NotFoundException('Unknown or non-manual job name.');
    const jobId = await this.jobs.trigger(name as JobName);
    this.logger.info(
      { jobName: name, jobId },
      'Manual background job accepted',
    );
    await this.audit.record({
      actorUserId: admin.id,
      action: 'job.manual_run',
      entityType: 'job',
      entityId: name,
      metadata: { jobId },
      ip: request.ip,
    });
    return { accepted: true, jobId };
  }
}
