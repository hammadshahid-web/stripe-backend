import {
  createDownloadToken,
  hashDownloadToken,
} from '../downloads/download-token.js';
import { MarketplaceOrdersService } from './marketplace-orders.service.js';
import { describe, expect, it, vi } from 'vitest';

describe('marketplace download token primitives', () => {
  it('creates a 32-byte base64url token and stores only its stable SHA-256 hash', () => {
    const token = createDownloadToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(hashDownloadToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashDownloadToken(token)).toBe(hashDownloadToken(token));
    expect(hashDownloadToken(token)).not.toBe(token);
  });
});

describe('marketplace dispute transitions', () => {
  function setup(refundedAmount = 0) {
    const order = {
      id: 'order_dispute',
      amountTotal: 5000,
      refundedAmount,
      createdAt: new Date(Date.now() - 60_000),
    };
    const tx = {
      processedEvent: { create: vi.fn().mockResolvedValue({}) },
      order: {
        findFirst: vi.fn().mockResolvedValue(order),
        update: vi.fn().mockResolvedValue({}),
      },
      download: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: vi.fn(
        async (callback: (value: typeof tx) => Promise<void>) => callback(tx),
      ),
      order: { findFirst: vi.fn().mockResolvedValue({ id: order.id }) },
    };
    const logger = { error: vi.fn(), warn: vi.fn() };
    const operations = { notifyDispute: vi.fn().mockResolvedValue(undefined) };
    const instance = new MarketplaceOrdersService(
      prisma as never,
      { marketplace: { downloadLinkTtlHours: 72 } } as never,
      {} as never,
      logger as never,
      operations as never,
    );
    return { instance, prisma, tx, logger, operations };
  }

  it('marks a created dispute for review, revokes downloads, and alerts admins with the Stripe dispute id', async () => {
    const { instance, tx, logger, operations } = setup();
    await instance.dispute(
      'pi_test',
      'needs_response',
      'dp_test',
      'evt_created',
      'charge.dispute.created',
    );
    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: 'order_dispute' },
      data: {
        status: 'DISPUTED',
        needsReview: true,
        disputeStatus: 'needs_response',
      },
    });
    expect(tx.download.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orderId: 'order_dispute' },
        data: { expiresAt: expect.any(Date) },
      }),
    );
    expect(logger.error).toHaveBeenCalled();
    expect(operations.notifyDispute).toHaveBeenCalledWith(
      'order_dispute',
      'dp_test',
      'created',
    );
  });

  it.each([
    {
      label: 'won',
      outcome: 'won',
      refunded: 0,
      status: 'PAID',
      review: false,
      restores: true,
    },
    {
      label: 'won after partial refund',
      outcome: 'won',
      refunded: 500,
      status: 'PARTIALLY_REFUNDED',
      review: false,
      restores: true,
    },
    {
      label: 'won after full refund',
      outcome: 'won',
      refunded: 5000,
      status: 'REFUNDED',
      review: false,
      restores: false,
    },
    {
      label: 'lost',
      outcome: 'lost',
      refunded: 0,
      status: 'DISPUTED',
      review: true,
      restores: false,
      revokes: true,
    },
  ])(
    'handles a dispute closed $label',
    async ({
      outcome,
      refunded,
      status,
      review,
      restores,
      revokes = false,
    }) => {
      const { instance, tx } = setup(refunded);
      await instance.dispute(
        'pi_test',
        outcome,
        'dp_test',
        `evt_${outcome}`,
        'charge.dispute.closed',
      );
      expect(tx.order.update).toHaveBeenCalledWith({
        where: { id: 'order_dispute' },
        data: { status, needsReview: review, disputeStatus: outcome },
      });
      if (restores)
        expect(tx.download.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { orderId: 'order_dispute' },
            data: { expiresAt: expect.any(Date) },
          }),
        );
      else if (revokes)
        expect(tx.download.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { orderId: 'order_dispute' },
            data: { expiresAt: expect.any(Date) },
          }),
        );
      else expect(tx.download.updateMany).not.toHaveBeenCalled();
    },
  );

  it('ignores a duplicate processed webhook event', async () => {
    const { instance, tx } = setup();
    tx.processedEvent.create.mockRejectedValueOnce(
      Object.assign(new Error('duplicate'), { code: 'P2002' }),
    );
    await expect(
      instance.dispute(
        'pi_test',
        'needs_response',
        'dp_test',
        'evt_duplicate',
        'charge.dispute.created',
      ),
    ).resolves.toBeUndefined();
    expect(tx.order.update).not.toHaveBeenCalled();
  });
});

describe('marketplace delivery job attempts', () => {
  function service(deliveryError: Error) {
    const order = {
      id: 'order_delivery',
      checkoutSessionId: 'cs_test_delivery',
      deliveredAt: null,
      status: 'PAID',
      needsReview: false,
      customerEmail: 'buyer@example.test',
      productTitle: 'Test file',
      priceInCents: 5000,
      amountTotal: 5000,
      currency: 'usd',
      product: { fileKey: 'files/test/file.zip', fileName: 'file.zip' },
      downloads: [{ maxDownloads: 5 }],
    };
    const prisma = {
      order: {
        findUnique: vi.fn().mockResolvedValue(order),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const delivery = {
      createToken: vi
        .fn()
        .mockReturnValue({ raw: 'a'.repeat(43), hash: 'hash' }),
      deliverMarketplace: vi.fn().mockRejectedValue(deliveryError),
    };
    const logger = { error: vi.fn(), warn: vi.fn() };
    const instance = new MarketplaceOrdersService(
      prisma as never,
      {
        marketplace: { downloadLinkTtlHours: 168, downloadMaxCount: 5 },
      } as never,
      delivery as never,
      logger as never,
      {} as never,
    );
    return { instance, prisma, delivery, logger };
  }

  it('leaves transient delivery failures retryable before the eighth retry', async () => {
    const { instance, prisma } = service(
      new Error('mail provider unavailable'),
    );
    await expect(instance.deliverOrder('order_delivery', 7)).rejects.toThrow(
      'mail provider unavailable',
    );
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { deliveryClaimId: null, deliveryClaimedAt: null },
      }),
    );
  });

  it('marks the order for review when delivery retries are exhausted', async () => {
    const { instance, prisma, logger } = service(
      new Error('mail provider unavailable'),
    );
    await expect(instance.deliverOrder('order_delivery', 8)).rejects.toThrow(
      'mail provider unavailable',
    );
    expect(prisma.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          deliveryClaimId: null,
          deliveryClaimedAt: null,
          needsReview: true,
        },
      }),
    );
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ orderId: 'order_delivery' }),
      expect.stringContaining('retries exhausted'),
    );
  });
});
