import { Module } from '@nestjs/common';
import { StripeCoreModule } from '../stripe/stripe-core.module.js';
import { UsersModule } from '../users/users.module.js';
import { ConnectWebhookController } from './connect-webhook.controller.js';
import { SellersController } from './sellers.controller.js';
import { SellersRepository } from './sellers.repository.js';
import { SellersService } from './sellers.service.js';
import { StripeConnectService } from './stripe-connect.service.js';
import { SellerAdminController } from './seller-admin.controller.js';
import { SellerAdminService } from './seller-admin.service.js';

@Module({
  imports: [StripeCoreModule, UsersModule],
  controllers: [
    SellersController,
    ConnectWebhookController,
    SellerAdminController,
  ],
  providers: [
    SellersRepository,
    SellersService,
    StripeConnectService,
    SellerAdminService,
  ],
  exports: [SellersService, SellersRepository, StripeConnectService],
})
export class SellersModule {}
