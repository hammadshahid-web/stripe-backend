import type { Order, OrderStatus } from './order.types.js';

export interface FulfillOnceResult {
  eventInserted: boolean;
  orderDelivered: boolean;
  shouldDeliver: boolean;
}

export interface EventOrderResult {
  eventInserted: boolean;
  orderUpdated: boolean;
}

export interface OrdersRepository {
  claimEvent(eventId: string, eventType?: string): Promise<boolean>;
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

  /** Atomically record a unique event id, upsert a paid order, and report delivery need. */
  fulfillOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<FulfillOnceResult>;
  /** Atomically record an event id and mark an order failed without overwriting paid/refunded orders. */
  markFailedOnce(
    order: Order,
    eventId: string,
    eventType: string,
  ): Promise<boolean>;
  /** Atomically record an event id and mark an order refunded when it can be found. */
  markRefundedOnce(
    paymentIntentId: string,
    eventId: string,
    eventType: string,
  ): Promise<EventOrderResult>;
  /** Insert a processed event id; false means it was already processed. */
  recordEventOnce(eventId: string, eventType: string): Promise<boolean>;
  /** Mark delivery complete only if it has not already been marked. */
  markDelivered(sessionId: string): Promise<boolean>;
}
