import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OrdersOperationsService } from './orders-operations.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';

const buyer = {
  id: 'buyer_1',
  clerkId: 'clerk_buyer',
  email: 'buyer@example.com',
  name: 'Buyer',
  role: 'BUYER',
} as AuthenticatedUser;
const sellerUser = {
  id: 'seller_user',
  clerkId: 'clerk_seller',
  email: 'seller@example.com',
  name: 'Seller',
  role: 'SELLER',
} as AuthenticatedUser;
const admin = {
  id: 'admin_1',
  clerkId: 'clerk_admin',
  email: 'admin@example.com',
  name: 'Admin',
  role: 'ADMIN',
} as AuthenticatedUser;

function service(options?: {
  orders?: Record<string, unknown>[];
  seller?: { id: string } | null;
}) {
  const orders = options?.orders ?? [];
  const prisma = {
    order: {
      findMany: vi.fn().mockResolvedValue(orders),
      findFirst: vi
        .fn()
        .mockImplementation(
          async ({ where }: { where: { id?: string; sellerId?: string } }) => {
            const order = orders.find(
              (item) =>
                item.id === where.id &&
                (!where.sellerId || item.sellerId === where.sellerId),
            );
            return order ?? null;
          },
        ),
      count: vi.fn().mockResolvedValue(orders.length),
      update: vi.fn().mockResolvedValue({}),
    },
    seller: {
      findUnique: vi
        .fn()
        .mockResolvedValue(options?.seller ?? { id: 'seller_1' }),
    },
  };
  const stripe = {
    refunds: {
      create: vi
        .fn()
        .mockResolvedValue({ id: 're_test', status: 'pending', amount: 500 }),
    },
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const instance = new OrdersOperationsService(
    prisma as never,
    { clerk: { adminEmails: [] } } as never,
    { send: vi.fn() } as never,
    stripe as never,
    audit as never,
  );
  return { instance, prisma, stripe, audit };
}

const order = (overrides: Record<string, unknown> = {}) => ({
  id: 'order_1',
  sellerId: 'seller_1',
  buyerUserId: 'buyer_1',
  planId: null,
  productTitle: 'Starter kit',
  amountTotal: 5000,
  priceInCents: 5000,
  platformFee: 500,
  sellerAmount: 4500,
  refundedAmount: 0,
  paymentIntentId: 'pi_test',
  currency: 'usd',
  status: 'PAID',
  needsReview: false,
  reviewNote: null,
  disputeStatus: null,
  customerEmail: 'buyer@example.com',
  createdAt: new Date('2026-12-22T00:00:00.000Z'),
  downloads: [
    {
      expiresAt: new Date(Date.now() + 60_000),
      downloadCount: 0,
      maxDownloads: 3,
    },
  ],
  ...overrides,
});

describe('OrdersOperationsService', () => {
  it('limits buyer purchases to the authenticated buyer and omits emails and download tokens', async () => {
    const { instance, prisma } = service({ orders: [order()] });
    const result = await instance.buyerOrders(buyer);
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { buyerUserId: buyer.id, planId: null },
      }),
    );
    expect(result.items[0]).toMatchObject({
      id: 'order_1',
      productTitle: 'Starter kit',
      canDownload: true,
    });
    expect(result.items[0]).not.toHaveProperty('customerEmail');
    expect(result.items[0]).not.toHaveProperty('downloadToken');
  });

  it('returns 404 when a seller requests an order owned by another seller', async () => {
    const { instance } = service({
      orders: [order({ sellerId: 'seller_other' })],
    });
    await expect(
      instance.sellerOrder(sellerUser, 'order_1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('masks the buyer email in seller order views', async () => {
    const { instance } = service({ orders: [order()] });
    const result = await instance.sellerOrders(sellerUser);
    expect(result.items[0]?.customerEmail).toBe('b***@example.com');
    expect(result.items[0]?.customerEmail).not.toBe('buyer@example.com');
  });

  it('rejects an over-refund before calling Stripe', async () => {
    const { instance, stripe } = service({
      orders: [order({ refundedAmount: 4000 })],
    });
    await expect(
      instance.refund('order_1', admin, {
        amountInCents: 1001,
        reason: 'Customer request',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });

  it('creates full and partial refunds with proportional destination-charge reversals and stable idempotency', async () => {
    const { instance, stripe, audit } = service({ orders: [order()] });
    await instance.refund('order_1', admin, { reason: 'Full customer refund' });
    await instance.refund('order_1', admin, {
      amountInCents: 500,
      reason: 'Partial customer refund',
    });
    const calls = vi.mocked(stripe.refunds.create).mock.calls;
    expect(calls[0]?.[0]).toMatchObject({
      payment_intent: 'pi_test',
      amount: 5000,
      reverse_transfer: true,
      refund_application_fee: true,
    });
    expect(calls[1]?.[0]).toMatchObject({
      amount: 500,
      reverse_transfer: true,
      refund_application_fee: true,
    });
    expect(calls[0]?.[1]?.idempotencyKey).toContain('order_1');
    expect(calls[1]?.[1]?.idempotencyKey).not.toBe(
      calls[0]?.[1]?.idempotencyKey,
    );
    expect(audit.record).toHaveBeenCalledTimes(2);
  });

  it('keeps refund idempotency stable for a retried identical request', async () => {
    const { instance, stripe } = service({ orders: [order()] });
    await instance.refund('order_1', admin, {
      amountInCents: 500,
      reason: 'Customer request',
    });
    await instance.refund('order_1', admin, {
      amountInCents: 500,
      reason: 'Customer request',
    });
    expect(stripe.refunds.create).toHaveBeenCalledTimes(2);
    expect(stripe.refunds.create.mock.calls[0]?.[1]?.idempotencyKey).toBe(
      stripe.refunds.create.mock.calls[1]?.[1]?.idempotencyKey,
    );
  });

  it('clears review with an audit note and admin identity', async () => {
    const { instance, prisma, audit } = service({
      orders: [order({ needsReview: true })],
    });
    await instance.clearReview(
      'order_1',
      admin,
      'Verified the listing and buyer report.',
    );
    expect(prisma.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          needsReview: false,
          reviewClearedById: admin.id,
          reviewNote: 'Verified the listing and buyer report.',
        }),
      }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'order.review_cleared' }),
    );
  });
});
