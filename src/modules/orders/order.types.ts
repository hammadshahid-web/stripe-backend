import type { PlanId } from '../../common/constants/plans.constant.js';

export type OrderStatus = 'paid' | 'failed' | 'refunded';

export interface Order {
  id: string;
  planId: PlanId;
  customerEmail: string | null;
  amountTotal: number;
  currency: string;
  status: OrderStatus;
  paymentIntentId: string | null;
  createdAt: Date;
}
