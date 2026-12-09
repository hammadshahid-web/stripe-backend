import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type Stripe from 'stripe';
import { isPlanId } from '../../common/constants/plans.constant.js';
import { ORDERS_REPOSITORY } from './orders.constants.js';
import type { Order } from './order.types.js';
import type { OrdersRepository } from './orders.repository.js';
import { DeliveryService } from './delivery.service.js';

@Injectable()
export class OrdersService {
  constructor(
    @Inject(ORDERS_REPOSITORY)
    private readonly repository: OrdersRepository,
    private readonly delivery: DeliveryService,
    private readonly logger: PinoLogger,
  ) {}

  async fulfill(
    session: Stripe.Checkout.Session,
    eventId = session.id,
    eventType = 'checkout.session.completed',
  ): Promise<void> {
    const order = this.toOrder(session, 'paid');
    const result = await this.repository.fulfillOnce(order, eventId, eventType);

    if (!result.shouldDeliver) {
      this.logger.debug(
        { sessionId: session.id, eventId },
        'Duplicate fulfillment skipped',
      );
      return;
    }

    await this.delivery.sendDownloadEmail(order, eventId);
    await this.repository.markDelivered(session.id);

    this.logger.info(
      { orderId: order.id, planId: order.planId, eventId },
      'Order fulfilled exactly once',
    );
  }

  async markFailed(
    session: Stripe.Checkout.Session,
    eventId = session.id,
    eventType = 'checkout.session.async_payment_failed',
  ): Promise<void> {
    await this.repository.markFailedOnce(
      this.toOrder(session, 'failed'),
      eventId,
      eventType,
    );
  }

  async markRefunded(
    paymentIntentId: string,
    eventId = paymentIntentId,
    eventType = 'charge.refunded',
  ): Promise<boolean> {
    const result = await this.repository.markRefundedOnce(
      paymentIntentId,
      eventId,
      eventType,
    );
    return result.orderUpdated;
  }

  private toOrder(
    session: Stripe.Checkout.Session,
    status: Order['status'],
  ): Order {
    const planId = session.metadata?.planId;
    if (!isPlanId(planId)) {
      throw new Error(
        'Checkout session is missing a valid planId in metadata.',
      );
    }

    const paymentIntent = session.payment_intent;
    const paymentIntentId =
      typeof paymentIntent === 'string'
        ? paymentIntent
        : (paymentIntent?.id ?? null);

    return {
      id: session.id,
      planId,
      customerEmail:
        session.customer_details?.email ?? session.customer_email ?? null,
      amountTotal: session.amount_total ?? 0,
      currency: session.currency ?? 'usd',
      status,
      paymentIntentId,
      createdAt: new Date(session.created * 1_000),
      deliveredAt: null,
    };
  }
}
