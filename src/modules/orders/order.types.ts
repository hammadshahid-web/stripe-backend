import type { PlanId } from '../../common/constants/plans.constant.js';

export type OrderStatus = 'paid' | 'failed' | 'refunded';

export interface Order {
  id: string; // Checkout Session id. The database also has a separate primary key.
  planId: PlanId;
  customerEmail: string | null;
  amountTotal: number;
  currency: string;
  status: OrderStatus;
  paymentIntentId: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
}
