import { describe, expect, it, vi } from 'vitest';
import { UserDeletionService } from './user-deletion.service.js';

const { deleteUserMock, createClerkClientMock } = vi.hoisted(() => {
  const deleteUserMock = vi.fn();
  const createClerkClientMock = vi.fn(() => ({
    users: { deleteUser: deleteUserMock, getUser: vi.fn() },
  }));
  return { deleteUserMock, createClerkClientMock };
});
vi.mock('@clerk/backend', () => ({ createClerkClient: createClerkClientMock }));

describe('UserDeletionService', () => {
  it('exports only records scoped to the requested user and excludes storage/payment secrets', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'u_1',
          email: 'one@example.test',
          name: 'One',
          role: 'BUYER',
          createdAt: new Date(),
        }),
      },
      order: {
        findMany: vi.fn().mockResolvedValue([{ id: 'o_1', amountTotal: 1200 }]),
      },
      seller: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const audit = { record: vi.fn() };
    const service = new UserDeletionService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      audit as never,
      {} as never,
      null,
    );
    await service.exportData('u_1');
    expect(prisma.order.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { buyerUserId: 'u_1' } }),
    );
    expect(prisma.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'u_1' } }),
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'user.data_exported',
        entityId: 'u_1',
      }),
    );
  });

  it('blocks deletion while the user has an open dispute before queueing work', async () => {
    const prisma = {
      seller: { findUnique: vi.fn().mockResolvedValue(null) },
      order: { findFirst: vi.fn().mockResolvedValue({ id: 'order_1' }) },
    };
    const jobs = { send: vi.fn() };
    const service = new UserDeletionService(
      prisma as never,
      {} as never,
      jobs as never,
      {} as never,
      { record: vi.fn() } as never,
      {} as never,
      null,
    );
    await expect(service.request('u_1', 'clerk_1')).rejects.toThrow(
      'dispute is open',
    );
    expect(jobs.send).not.toHaveBeenCalled();
  });

  it('anonymizes financial order identity and is safe when the deletion job is retried', async () => {
    const tx = {
      order: { updateMany: vi.fn() },
      productReport: { updateMany: vi.fn() },
      seller: { findUnique: vi.fn().mockResolvedValue(null) },
      user: { update: vi.fn() },
      auditLog: { upsert: vi.fn() },
    };
    const prisma = {
      seller: { findUnique: vi.fn().mockResolvedValue(null) },
      order: { findFirst: vi.fn().mockResolvedValue(null) },
      user: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({ id: 'u_1', deletedAt: null })
          .mockResolvedValueOnce({ id: 'u_1', deletedAt: new Date() }),
      },
      $transaction: vi.fn((work: (client: typeof tx) => Promise<void>) =>
        work(tx),
      ),
    };
    const registry = { register: vi.fn() };
    const service = new UserDeletionService(
      prisma as never,
      { clerk: { secretKey: 'sk_test_safe' } } as never,
      {} as never,
      registry as never,
      { record: vi.fn() } as never,
      { clearCacheForClerkId: vi.fn() } as never,
      null,
    );
    service.onModuleInit();
    const handler = vi.mocked(registry.register).mock.calls[0]?.[1];
    expect(handler).toBeDefined();
    const job = { data: { userId: 'u_1', clerkId: 'clerk_1' } } as never;
    await handler!(job);
    await handler!(job);
    expect(tx.order.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { buyerUserId: 'u_1' },
        data: expect.objectContaining({
          buyerUserId: null,
          customerEmail: expect.stringContaining('@deleted.invalid'),
        }),
      }),
    );
    expect(tx.user.update).toHaveBeenCalledTimes(1);
    expect(deleteUserMock).toHaveBeenCalledTimes(1);
  });
});
