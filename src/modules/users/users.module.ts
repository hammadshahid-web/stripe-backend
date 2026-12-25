import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';
import { UserDeletionService } from './user-deletion.service.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { StripeCoreModule } from '../stripe/stripe-core.module.js';

@Module({
  imports: [JobsModule, StripeCoreModule],
  controllers: [UsersController],
  providers: [UsersRepository, UsersService, UserDeletionService],
  exports: [UsersService],
})
export class UsersModule {}
