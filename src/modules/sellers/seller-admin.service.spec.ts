import { describe, expect, it, vi } from 'vitest';
import { SellerAdminService } from './seller-admin.service.js';

describe('SellerAdminService', () => {
  it('suspends a seller, unpublishes their live listings, and records an audit event', async () => {
    const tx = {
      seller: { update: vi.fn() },
      product: { updateMany: vi.fn() },
    };
    const prisma = {
      seller: { findUnique: vi.fn().mockResolvedValue({ id: 'seller_1' }) },
      $transaction: vi.fn((work: (client: typeof tx) => Promise<void>) =>
        work(tx),
      ),
    };
    const audit = { record: vi.fn() };
    const service = new SellerAdminService(prisma as never, audit as never);
    await service.suspend(
      'seller_1',
      { id: 'admin_1' } as never,
      'Repeated policy violations',
      '127.0.0.1',
    );
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: { sellerId: 'seller_1', status: 'PUBLISHED' },
      data: { status: 'DRAFT', publishedAt: null },
    });
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'seller.suspended',
        entityId: 'seller_1',
      }),
    );
  });
});
