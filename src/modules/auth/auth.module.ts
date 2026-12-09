import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { UsersModule } from '../users/users.module.js';
import { ClerkWebhookController } from './clerk-webhook.controller.js';
import { ClerkAuthGuard } from './guards/clerk-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';

@Module({
  imports: [UsersModule],
  controllers: [ClerkWebhookController],
  providers: [
    { provide: APP_GUARD, useClass: ClerkAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AuthModule {}
