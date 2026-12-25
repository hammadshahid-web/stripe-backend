import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { StripeController } from './stripe.controller.js';
import { StripeService } from './stripe.service.js';
import { StripeCoreModule } from './stripe-core.module.js';
import { WebhookController } from './webhook/webhook.controller.js';
import { WebhookHandlers } from './webhook/webhook-handlers.js';
import { MarketplaceCheckoutController } from './marketplace-checkout.controller.js';
import { E2eCheckoutController } from './e2e-checkout.controller.js';

@Module({
  imports: [OrdersModule, SellersModule, StripeCoreModule],
  controllers: [
    StripeController,
    MarketplaceCheckoutController,
    WebhookController,
    E2eCheckoutController,
  ],
  providers: [StripeService, WebhookHandlers],
  exports: [StripeService, StripeCoreModule],
})
export class StripeModule {}
