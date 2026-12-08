import type { Order, OrderStatus } from './order.types.js';

export interface OrdersRepository {
  claimEvent(eventId: string): Promise<boolean>;
  completeEvent(eventId: string): Promise<void>;
  releaseEvent(eventId: string): Promise<void>;
  claimFulfillment(sessionId: string): Promise<boolean>;
  completeFulfillment(sessionId: string): Promise<void>;
  releaseFulfillment(sessionId: string): Promise<void>;
  saveOrder(order: Order): Promise<void>;
  findById(sessionId: string): Promise<Order | undefined>;
  findByPaymentIntentId(paymentIntentId: string): Promise<Order | undefined>;
  updateStatusByPaymentIntentId(
    paymentIntentId: string,
    status: OrderStatus,
  ): Promise<boolean>;
}

// Temporary only: all orders and idempotency records are lost on restart. Replace with a durable repository before production.
export class InMemoryOrdersRepository implements OrdersRepository {
  private readonly orders = new Map<string, Order>();
  private readonly processedEvents = new Set<string>();
  private readonly inFlightEvents = new Set<string>();
  private readonly fulfilledSessions = new Set<string>();
  private readonly inFlightFulfillments = new Set<string>();

  async claimEvent(eventId: string): Promise<boolean> {
    if (this.processedEvents.has(eventId) || this.inFlightEvents.has(eventId)) {
      return false;
    }
    this.inFlightEvents.add(eventId);
    return true;
  }

  async completeEvent(eventId: string): Promise<void> {
    this.inFlightEvents.delete(eventId);
    this.processedEvents.add(eventId);
  }

  async releaseEvent(eventId: string): Promise<void> {
    this.inFlightEvents.delete(eventId);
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
    this.orders.set(order.id, { ...order });
  }

  async findById(sessionId: string): Promise<Order | undefined> {
    const order = this.orders.get(sessionId);
    return order ? { ...order } : undefined;
  }

  async findByPaymentIntentId(
    paymentIntentId: string,
  ): Promise<Order | undefined> {
    const order = [...this.orders.values()].find(
      (candidate) => candidate.paymentIntentId === paymentIntentId,
    );
    return order ? { ...order } : undefined;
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
}
