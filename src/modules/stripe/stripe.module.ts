import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { StripeController } from './stripe.controller.js';
import { StripeService } from './stripe.service.js';
import { stripeClientProvider } from './stripe.provider.js';
import { WebhookController } from './webhook/webhook.controller.js';
import { WebhookHandlers } from './webhook/webhook-handlers.js';

@Module({
  imports: [OrdersModule],
  controllers: [StripeController, WebhookController],
  providers: [stripeClientProvider, StripeService, WebhookHandlers],
})
export class StripeModule {}
