import type {
  Order,
  OrderStatus,
} from '../../src/modules/orders/order.types.js';
import type {
  EventOrderResult,
  FulfillOnceResult,
  OrdersRepository,
} from '../../src/modules/orders/orders.repository.js';

interface ProcessedEvent {
  type: string;
  processedAt: Date;
}

function copy(order: Order): Order {
  return {
    ...order,
    createdAt: new Date(order.createdAt),
    deliveredAt: order.deliveredAt ? new Date(order.deliveredAt) : null,
  };
}

// TEST SUPPORT ONLY: data is lost on restart. Production uses PrismaOrdersRepository.
export class InMemoryOrdersRepository implements OrdersRepository {
  private readonly orders = new Map<string, Order>();
  private readonly processedEvents = new Map<string, ProcessedEvent>();
  private readonly inFlightEvents = new Set<string>();
  private readonly fulfilledSessions = new Set<string>();
  private readonly inFlightFulfillments = new Set<string>();

  async claimEvent(eventId: string, _eventType = 'unknown'): Promise<boolean> {
    if (this.processedEvents.has(eventId) || this.inFlightEvents.has(eventId)) {
      return false;
    }
    this.inFlightEvents.add(eventId);
    return true;
  }

  async completeEvent(eventId: string): Promise<void> {
    this.inFlightEvents.delete(eventId);
    this.processedEvents.set(eventId, {
      type: 'unknown',
      processedAt: new Date(),
    });
  }

  async releaseEvent(eventId: string): Promise<void> {
    this.inFlightEvents.delete(eventId);
    this.processedEvents.delete(eventId);
  }

  async claimFulfillment(sessionId: string): Promise<boolean> {
    if (
      this.fulfilledSessions.has(sessionId) ||
      this.inFlightFulfillments.has(sessionId)
    ) {
      return false;
    }
    this.inFlightFulfillments.add(sessionId);
    return true;
  }

  async completeFulfillment(sessionId: string): Promise<void> {
    this.inFlightFulfillments.delete(sessionId);
    this.fulfilledSessions.add(sessionId);
  }

  async releaseFulfillment(sessionId: string): Promise<void> {
    this.inFlightFulfillments.delete(sessionId);
  }

  async saveOrder(order: Order): Promise<void> {
    this.orders.set(order.id, copy(order));
  }

  async findById(sessionId: string): Promise<Order | undefined> {
    const order = this.orders.get(sessionId);
    return order ? copy(order) : undefined;
  }

  async findByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<Order | undefined> {
    const order = [...this.orders.values()].find(
      (candidate) => candidate.paymentIntentId === paymentIntentId,
    );
    return order ? copy(order) : undefined;
  }

  async updateStatusByPaymentIntentId(
    paymentIntentId: string,
    status: OrderStatus,
  ): Promise<boolean> {
    const order = [...this.orders.values()].find(
      (candidate) => candidate.paymentIntentId === paymentIntentId,
    );
    if (!order) return false;
    this.orders.set(order.id, { ...order, status });
    return true;
  }

  async fulfillOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<FulfillOnceResult> {
    if (this.processedEvents.has(eventId)) {
      const existing = this.orders.get(order.id);
      const orderDelivered =
        existing?.deliveredAt !== null && existing?.deliveredAt !== undefined;
      return {
        eventInserted: false,
        orderDelivered,
        shouldDeliver: existing !== undefined && !orderDelivered,
      };
    }

    this.processedEvents.set(eventId, {
      type: eventType,
      processedAt: new Date(),
    });
    const existing = this.orders.get(order.id);
    const saved: Order = {
      ...order,
      status: 'paid',
      createdAt: existing?.createdAt ?? order.createdAt,
      deliveredAt: existing?.deliveredAt ?? null,
    };
    this.orders.set(order.id, copy(saved));
    const orderDelivered = saved.deliveredAt !== null;
    return {
      eventInserted: true,
      orderDelivered,
      shouldDeliver: !orderDelivered,
    };
  }

  async markFailedOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<boolean> {
    if (this.processedEvents.has(eventId)) return false;
    this.processedEvents.set(eventId, {
      type: eventType,
      processedAt: new Date(),
    });

    const existing = this.orders.get(order.id);
    if (existing?.status !== 'paid' && existing?.status !== 'refunded') {
      this.orders.set(order.id, {
        ...order,
        status: 'failed',
        createdAt: existing?.createdAt ?? order.createdAt,
        deliveredAt: existing?.deliveredAt ?? null,
      });
    }
    return true;
  }

  async markRefundedOnce(
    paymentIntentId: string,
    eventId: string,
    eventType: string,
  ): Promise<EventOrderResult> {
    if (this.processedEvents.has(eventId)) {
      return { eventInserted: false, orderUpdated: false };
    }
    this.processedEvents.set(eventId, {
      type: eventType,
      processedAt: new Date(),
    });

    const order = [...this.orders.values()].find(
      (candidate) => candidate.paymentIntentId === paymentIntentId,
    );
    if (!order) return { eventInserted: true, orderUpdated: false };
    this.orders.set(order.id, { ...order, status: 'refunded' });
    return { eventInserted: true, orderUpdated: true };
  }

  async recordEventOnce(eventId: string, eventType: string): Promise<boolean> {
    if (this.processedEvents.has(eventId)) return false;
    this.processedEvents.set(eventId, {
      type: eventType,
      processedAt: new Date(),
    });
    return true;
  }

  async markDelivered(sessionId: string): Promise<boolean> {
    const order = this.orders.get(sessionId);
    if (!order || order.deliveredAt !== null) return false;
    this.orders.set(sessionId, { ...order, deliveredAt: new Date() });
    return true;
  }
}
