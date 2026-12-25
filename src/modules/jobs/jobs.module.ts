import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma.module.js';
import { JobsController } from './jobs.controller.js';
import { JobsRegistryService } from './jobs-registry.service.js';
import { JobsService } from './jobs.service.js';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [JobsController],
  providers: [JobsService, JobsRegistryService],
  exports: [JobsService, JobsRegistryService],
})
export class JobsModule {}
