import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type Stripe from 'stripe';
import { ORDERS_REPOSITORY } from '../../orders/orders.constants.js';
import type { OrdersRepository } from '../../orders/orders.repository.js';
import { OrdersService } from '../../orders/orders.service.js';

@Injectable()
export class WebhookHandlers {
  constructor(
    @Inject(ORDERS_REPOSITORY)
    private readonly repository: OrdersRepository,
    private readonly orders: OrdersService,
    private readonly logger: PinoLogger,
  ) {}

  async process(event: Stripe.Event): Promise<void> {
    const claimed = await this.repository.claimEvent(event.id);
    if (!claimed) {
      this.logger.debug(
        { eventId: event.id, eventType: event.type },
        'Duplicate Stripe event skipped',
      );
      return;
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed':
          await this.handleCheckoutSessionCompleted(event.data.object);
          break;
        case 'checkout.session.async_payment_succeeded':
          await this.handleAsyncPaymentSucceeded(event.data.object);
          break;
        case 'checkout.session.async_payment_failed':
          await this.handleAsyncPaymentFailed(event.data.object);
          break;
        case 'payment_intent.payment_failed':
          this.handlePaymentIntentFailed(event.data.object);
          break;
        case 'charge.refunded':
          await this.handleChargeRefunded(event.data.object);
          break;
        default:
          this.logger.debug(
            { eventId: event.id, eventType: event.type },
            'Unrecognized Stripe event acknowledged',
          );
      }
      await this.repository.completeEvent(event.id);
    } catch (error: unknown) {
      await this.repository.releaseEvent(event.id);
      throw error;
    }
  }

  private async handleCheckoutSessionCompleted(
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    if (session.payment_status !== 'paid') {
      this.logger.info(
        { sessionId: session.id, paymentStatus: session.payment_status },
        'Checkout completed before payment; fulfillment deferred',
      );
      return;
    }
    await this.orders.fulfill(session);
  }

  private async handleAsyncPaymentSucceeded(
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    await this.orders.fulfill(session);
  }

  private async handleAsyncPaymentFailed(
    session: Stripe.Checkout.Session,
  ): Promise<void> {
    this.logger.warn(
      { sessionId: session.id },
      'Asynchronous Checkout payment failed',
    );
    await this.orders.markFailed(session);
  }

  private handlePaymentIntentFailed(paymentIntent: Stripe.PaymentIntent): void {
    this.logger.warn(
      { paymentIntentId: paymentIntent.id },
      'Stripe PaymentIntent payment failed',
    );
  }

  private async handleChargeRefunded(charge: Stripe.Charge): Promise<void> {
    const paymentIntent = charge.payment_intent;
    const paymentIntentId =
      typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
    if (!paymentIntentId) {
      this.logger.warn(
        { chargeId: charge.id },
        'Refund has no PaymentIntent id',
      );
      return;
    }

    const updated = await this.orders.markRefunded(paymentIntentId);
    if (!updated) {
      this.logger.warn(
        { chargeId: charge.id, paymentIntentId },
        'Refund received before its order was found',
      );
    }
  }
}
