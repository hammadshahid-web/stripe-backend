import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type Stripe from 'stripe';
import { isPlanId } from '../../common/constants/plans.constant.js';
import { ORDERS_REPOSITORY } from './orders.constants.js';
import type { Order, OrderStatus } from './order.types.js';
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

  async fulfill(session: Stripe.Checkout.Session): Promise<void> {
    const order = this.toOrder(session, 'paid');
    const claimed = await this.repository.claimFulfillment(session.id);
    if (!claimed) {
      this.logger.debug(
        { sessionId: session.id },
        'Duplicate fulfillment skipped',
      );
      return;
    }

    try {
      await this.repository.saveOrder(order);
      await this.delivery.sendDownloadEmail(order);
      await this.repository.completeFulfillment(session.id);
      this.logger.info(
        { orderId: order.id, planId: order.planId },
        'Order fulfilled exactly once',
      );
    } catch (error: unknown) {
      await this.repository.releaseFulfillment(session.id);
      throw error;
    }
  }

  async markFailed(session: Stripe.Checkout.Session): Promise<void> {
    const existing = await this.findOrder(session.id);
    if (existing?.status === 'paid' || existing?.status === 'refunded') return;
    await this.repository.saveOrder(this.toOrder(session, 'failed'));
  }

  async markRefunded(paymentIntentId: string): Promise<boolean> {
    return this.repository.updateStatusByPaymentIntentId(
      paymentIntentId,
      'refunded',
    );
  }

  private async findOrder(sessionId: string): Promise<Order | undefined> {
    return this.repository.findById(sessionId);
  }

  private toOrder(
    session: Stripe.Checkout.Session,
    status: OrderStatus,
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
    };
  }
}
