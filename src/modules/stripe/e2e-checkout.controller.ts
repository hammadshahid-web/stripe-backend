import {
  Body,
  Controller,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import Stripe from 'stripe';
import { ConfigService } from '@nestjs/config';
import { AppConfigService } from '../../config/configuration.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { WebhookHandlers } from './webhook/webhook-handlers.js';
import { StripeService } from './stripe.service.js';
import { E2eCheckoutStore } from './e2e-checkout.store.js';
import { STRIPE_API_VERSION } from './stripe.constants.js';
import { PrismaService } from '../../database/prisma.service.js';

@Controller('__e2e/checkout')
export class E2eCheckoutController {
  constructor(
    private readonly appConfig: AppConfigService,
    private readonly config: ConfigService,
    private readonly store: E2eCheckoutStore,
    private readonly stripe: StripeService,
    private readonly handlers: WebhookHandlers,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Post('reset')
  reset() {
    if (!this.appConfig.app.e2eMode) throw new NotFoundException();
    this.store.clear();
    return { reset: true };
  }

  @Public()
  @Post('refund/:orderId')
  async refund(@Param('orderId') orderId: string) {
    if (!this.appConfig.app.e2eMode) throw new NotFoundException();
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, planId: null },
    });
    if (!order?.paymentIntentId) throw new NotFoundException();
    const payload = JSON.stringify({
      id: `evt_e2e_refund_${order.id}`,
      object: 'event',
      api_version: STRIPE_API_VERSION,
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: `ch_e2e_${order.id}`,
          object: 'charge',
          amount: order.amountTotal,
          amount_refunded: order.amountTotal,
          currency: order.currency,
          payment_intent: order.paymentIntentId,
          metadata: { productId: order.productId },
        },
      },
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type: 'charge.refunded',
    });
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new NotFoundException();
    const signer = new Stripe('sk_test_launchkit_e2e_only', {
      apiVersion: STRIPE_API_VERSION,
    });
    const signature = signer.webhooks.generateTestHeaderString({
      payload,
      secret,
    });
    const event = this.stripe.constructWebhookEvent(
      Buffer.from(payload),
      signature,
    );
    await this.handlers.process(event);
    return { refunded: true, orderId };
  }

  @Public()
  @Post(':sessionId/complete')
  async complete(
    @Param('sessionId') sessionId: string,
    @Body() body: { email?: string },
  ) {
    if (!this.appConfig.app.e2eMode) throw new NotFoundException();
    const session = this.store.markPaid(sessionId, body?.email);
    if (!session) throw new NotFoundException();
    const payload = JSON.stringify({
      id: `evt_e2e_${sessionId}`,
      object: 'event',
      api_version: STRIPE_API_VERSION,
      created: Math.floor(Date.now() / 1000),
      data: { object: session },
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type: 'checkout.session.completed',
    });
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw new NotFoundException();
    const signer = new Stripe('sk_test_launchkit_e2e_only', {
      apiVersion: STRIPE_API_VERSION,
    });
    const signature = signer.webhooks.generateTestHeaderString({
      payload,
      secret,
    });
    const event = this.stripe.constructWebhookEvent(
      Buffer.from(payload),
      signature,
    );
    await this.handlers.process(event);
    return { paid: true, sessionId };
  }
}
