import { Injectable } from '@nestjs/common';
import type {
  Order as PrismaOrder,
  OrderStatus as PrismaOrderStatus,
} from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { isPlanId } from '../../common/constants/plans.constant.js';
import type { Order, OrderStatus } from './order.types.js';
import type {
  EventOrderResult,
  FulfillOnceResult,
  OrdersRepository,
} from './orders.repository.js';

type TransactionClient = Prisma.TransactionClient;

function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function toPrismaStatus(status: OrderStatus): PrismaOrderStatus {
  return status.toUpperCase() as PrismaOrderStatus;
}

function toDomainStatus(status: PrismaOrderStatus): OrderStatus {
  return status.toLowerCase() as OrderStatus;
}

function toDomainOrder(record: PrismaOrder): Order {
  if (!record.planId || !isPlanId(record.planId)) {
    throw new Error(
      `Order ${record.checkoutSessionId} has no valid current planId.`,
    );
  }

  return {
    id: record.checkoutSessionId,
    planId: record.planId,
    customerEmail: record.customerEmail,
    amountTotal: record.amountTotal,
    currency: record.currency,
    status: toDomainStatus(record.status),
    paymentIntentId: record.paymentIntentId,
    createdAt: record.createdAt,
    deliveredAt: record.deliveredAt,
  };
}

function orderCreateData(order: Order) {
  return {
    checkoutSessionId: order.id,
    paymentIntentId: order.paymentIntentId,
    planId: order.planId,
    customerEmail: order.customerEmail,
    amountTotal: order.amountTotal,
    currency: order.currency,
    status: toPrismaStatus(order.status),
    createdAt: order.createdAt,
    updatedAt: new Date(),
  };
}

async function insertProcessedEvent(
  tx: TransactionClient,
  eventId: string,
  eventType: string,
): Promise<void> {
  await tx.processedEvent.create({
    data: {
      stripeEventId: eventId,
      type: eventType,
      processedAt: new Date(),
    },
  });
}

// Replace this implementation with another OrdersRepository implementation when
// moving to a different database. No Stripe-facing APIs depend on Prisma types.
@Injectable()
export class PrismaOrdersRepository implements OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async claimEvent(eventId: string, eventType = 'unknown'): Promise<boolean> {
    try {
      await insertProcessedEvent(this.prisma, eventId, eventType);
      return true;
    } catch (error: unknown) {
      if (isUniqueConstraintViolation(error)) return false;
      throw error;
    }
  }

  async completeEvent(eventId: string): Promise<void> {
    await this.prisma.processedEvent.updateMany({
      where: { stripeEventId: eventId },
      data: { processedAt: new Date() },
    });
  }

  async releaseEvent(eventId: string): Promise<void> {
    await this.prisma.processedEvent.deleteMany({
      where: { stripeEventId: eventId },
    });
  }

  async claimFulfillment(sessionId: string): Promise<boolean> {
    const order = await this.prisma.order.findUnique({
      where: { checkoutSessionId: sessionId },
    });
    return order?.deliveredAt === null || order?.deliveredAt === undefined;
  }

  async completeFulfillment(sessionId: string): Promise<void> {
    await this.markDelivered(sessionId);
  }

  async releaseFulfillment(): Promise<void> {
    // Kept for backwards compatibility. Fulfillment uses atomic ProcessedEvent
    // insertion and Order.upsert; no in-process locks are held.
  }

  async saveOrder(order: Order): Promise<void> {
    const data = orderCreateData(order);
    await this.prisma.order.upsert({
      where: { checkoutSessionId: order.id },
      create: data,
      update: {
        paymentIntentId: order.paymentIntentId,
        planId: order.planId,
        customerEmail: order.customerEmail,
        amountTotal: order.amountTotal,
        currency: order.currency,
        status: toPrismaStatus(order.status),
      },
    });
  }

  async findById(sessionId: string): Promise<Order | undefined> {
    const order = await this.prisma.order.findUnique({
      where: { checkoutSessionId: sessionId },
    });
    return order ? toDomainOrder(order) : undefined;
  }

  async findByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<Order | undefined> {
    const order = await this.prisma.order.findFirst({
      where: { paymentIntentId },
    });
    return order ? toDomainOrder(order) : undefined;
  }

  async updateStatusByPaymentIntentId(
    paymentIntentId: string,
    status: OrderStatus,
  ): Promise<boolean> {
    const result = await this.prisma.order.updateMany({
      where: { paymentIntentId },
      data: { status: toPrismaStatus(status) },
    });
    return result.count > 0;
  }

  async fulfillOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<FulfillOnceResult> {
    const checkoutSessionId = order.id;
    try {
      return await this.prisma.$transaction(async (tx) => {
        await insertProcessedEvent(tx, eventId, eventType);

        const data = orderCreateData({ ...order, status: 'paid' });
        const savedOrder = await tx.order.upsert({
          where: { checkoutSessionId },
          create: data,
          update: {
            paymentIntentId: order.paymentIntentId,
            planId: order.planId,
            customerEmail: order.customerEmail,
            amountTotal: order.amountTotal,
            currency: order.currency,
            status: 'PAID',
          },
        });

        const orderDelivered = savedOrder.deliveredAt !== null;
        return {
          eventInserted: true,
          orderDelivered,
          shouldDeliver: !orderDelivered,
        };
      });
    } catch (error: unknown) {
      if (!isUniqueConstraintViolation(error)) throw error;

      const [event, existingOrder] = await Promise.all([
        this.prisma.processedEvent.findUnique({
          where: { stripeEventId: eventId },
        }),
        this.prisma.order.findUnique({ where: { checkoutSessionId } }),
      ]);
      const orderDelivered =
        existingOrder?.deliveredAt !== null &&
        existingOrder?.deliveredAt !== undefined;

      return {
        eventInserted: false,
        orderDelivered,
        // A committed event + undelivered order can be retried after a failed
        // attempt. If another concurrent request inserted it, that request owns
        // delivery; PostgreSQL serializes the unique insertion.
        shouldDeliver: event !== null && !orderDelivered,
      };
    }
  }

  async markFailedOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<boolean> {
    const checkoutSessionId = order.id;
    const data = orderCreateData({ ...order, status: 'failed' });

    try {
      await this.prisma.$transaction(async (tx) => {
        await insertProcessedEvent(tx, eventId, eventType);

        const updated = await tx.order.updateMany({
          where: {
            checkoutSessionId,
            status: { notIn: ['PAID', 'REFUNDED'] },
          },
          data: {
            paymentIntentId: order.paymentIntentId,
            customerEmail: order.customerEmail,
            amountTotal: order.amountTotal,
            currency: order.currency,
            status: 'FAILED',
          },
        });

        if (updated.count === 0) {
          await tx.order.createMany({
            data: [{ ...data, status: 'FAILED' }],
            skipDuplicates: true,
          });
        }
      });
      return true;
    } catch (error: unknown) {
      if (isUniqueConstraintViolation(error)) return false;
      throw error;
    }
  }

  async markRefundedOnce(
    paymentIntentId: string,
    eventId: string,
    eventType: string,
  ): Promise<EventOrderResult> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await insertProcessedEvent(tx, eventId, eventType);
        const updated = await tx.order.updateMany({
          where: { paymentIntentId },
          data: { status: 'REFUNDED' },
        });
        return { eventInserted: true, orderUpdated: updated.count > 0 };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintViolation(error)) {
        return { eventInserted: false, orderUpdated: false };
      }
      throw error;
    }
  }

  async recordEventOnce(eventId: string, eventType: string): Promise<boolean> {
    try {
      await insertProcessedEvent(this.prisma, eventId, eventType);
      return true;
    } catch (error: unknown) {
      if (isUniqueConstraintViolation(error)) return false;
      throw error;
    }
  }

  async markDelivered(sessionId: string): Promise<boolean> {
    const result = await this.prisma.order.updateMany({
      where: { checkoutSessionId: sessionId, deliveredAt: null },
      data: { deliveredAt: new Date() },
    });
    return result.count === 1;
  }
}
