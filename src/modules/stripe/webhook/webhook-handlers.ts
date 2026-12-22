import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type Stripe from 'stripe';
import { ORDERS_REPOSITORY } from '../../orders/orders.constants.js';
import type { OrdersRepository } from '../../orders/orders.repository.js';
import { OrdersService } from '../../orders/orders.service.js';
import { SellersService } from '../../sellers/sellers.service.js';

@Injectable()
export class WebhookHandlers {
  constructor(
    @Inject(ORDERS_REPOSITORY)
    private readonly repository: OrdersRepository,
    private readonly orders: OrdersService,
    private readonly sellers: SellersService,
    private readonly logger: PinoLogger,
  ) {}

  async process(event: Stripe.Event): Promise<void> {
    try {
      switch (event.type) {
        case 'checkout.session.completed':
          await this.handleCheckoutSessionCompleted(
            event.data.object,
            event.id,
            event.type,
          );
          break;
        case 'checkout.session.async_payment_succeeded':
          await this.handleAsyncPaymentSucceeded(
            event.data.object,
            event.id,
            event.type,
          );
          break;
        case 'checkout.session.async_payment_failed':
          await this.handleAsyncPaymentFailed(
            event.data.object,
            event.id,
            event.type,
          );
          break;
        case 'payment_intent.payment_failed':
          await this.handlePaymentIntentFailed(
            event.data.object,
            event.id,
            event.type,
          );
          break;
        case 'charge.refunded':
          await this.handleChargeRefunded(
            event.data.object,
            event.id,
            event.type,
          );
          break;
        case 'account.updated':
          await this.handleConnectedAccountUpdated(event.data.object, event.id);
          break;
        default:
          await this.recordUnknownEvent(event.id, event.type);
      }
    } catch (error: unknown) {
      try {
        await this.repository.releaseEvent(event.id);
      } catch (releaseError: unknown) {
        this.logger.error(
          { err: releaseError, eventId: event.id, eventType: event.type },
          'Failed to release Stripe event claim after handler error',
        );
      }
      throw error;
    }
  }

  private async handleConnectedAccountUpdated(
    account: Stripe.Account,
    eventId: string,
  ): Promise<void> {
    await this.repository.recordEventOnce(eventId, 'account.updated');
    await this.sellers.syncByStripeAccountId(account.id);
  }

  private async handleCheckoutSessionCompleted(
    session: Stripe.Checkout.Session,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    if (session.payment_status !== 'paid') {
      this.logger.info(
        { sessionId: session.id, paymentStatus: session.payment_status },
        'Checkout completed before payment; fulfillment deferred',
      );
      await this.repository.recordEventOnce(eventId, eventType);
      return;
    }

    await this.orders.fulfill(session, eventId, eventType);
  }

  private async handleAsyncPaymentSucceeded(
    session: Stripe.Checkout.Session,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    await this.orders.fulfill(session, eventId, eventType);
  }

  private async handleAsyncPaymentFailed(
    session: Stripe.Checkout.Session,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    this.logger.warn(
      { sessionId: session.id },
      'Asynchronous Checkout payment failed',
    );
    await this.orders.markFailed(session, eventId, eventType);
  }

  private async handlePaymentIntentFailed(
    paymentIntent: Stripe.PaymentIntent,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    await this.repository.recordEventOnce(eventId, eventType);
    this.logger.warn(
      { paymentIntentId: paymentIntent.id },
      'Stripe PaymentIntent payment failed',
    );
  }

  private async handleChargeRefunded(
    charge: Stripe.Charge,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    const paymentIntent = charge.payment_intent;
    const paymentIntentId =
      typeof paymentIntent === 'string' ? paymentIntent : paymentIntent?.id;
    if (!paymentIntentId) {
      await this.repository.recordEventOnce(eventId, eventType);
      this.logger.warn(
        { chargeId: charge.id },
        'Refund has no PaymentIntent id',
      );
      return;
    }

    const { eventInserted, orderUpdated } =
      await this.repository.markRefundedOnce(
        paymentIntentId,
        eventId,
        eventType,
      );
    if (!eventInserted) {
      this.logger.debug(
        { eventId, eventType },
        'Duplicate Stripe event skipped',
      );
      return;
    }
    if (!orderUpdated) {
      this.logger.warn(
        { chargeId: charge.id, paymentIntentId },
        'Refund received without marking an order refunded',
      );
    }
  }

  private async recordUnknownEvent(
    eventId: string,
    eventType: string,
  ): Promise<void> {
    const inserted = await this.repository.recordEventOnce(eventId, eventType);
    if (!inserted) {
      this.logger.debug(
        { eventId, eventType },
        'Duplicate Stripe event skipped',
      );
      return;
    }
    this.logger.debug(
      { eventId, eventType },
      'Unrecognized Stripe event acknowledged',
    );
  }
}
