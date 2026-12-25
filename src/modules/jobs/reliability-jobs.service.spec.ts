import { describe, expect, it, vi } from 'vitest';
import { JobsRegistryService } from './jobs-registry.service.js';
import { ReliabilityJobsService } from './reliability-jobs.service.js';

describe('ReliabilityJobsService', () => {
  it('recovers a missing paid Checkout order through the normal fulfillment path once across retries', async () => {
    const session = {
      id: 'cs_paid_recovery',
      payment_status: 'paid',
      metadata: { productId: 'product_1' },
    };
    let orderExists = false;
    const prisma = {
      order: {
        findUnique: vi.fn(async () => (orderExists ? { id: 'order_1' } : null)),
        update: vi.fn(async () => {
          orderExists = true;
          return { id: 'order_1' };
        }),
      },
    };
    const stripeApi = {
      listCheckoutSessions: vi
        .fn()
        .mockResolvedValueOnce({ data: [session], has_more: true })
        .mockResolvedValue({ data: [], has_more: false }),
    };
    const marketplace = {
      fulfill: vi.fn(async () => {
        orderExists = true;
      }),
    };
    const registry = new JobsRegistryService();
    const service = new ReliabilityJobsService(
      prisma as never,
      { jobs: { reconciliationLookbackDays: 7 } } as never,
      registry,
      {} as never,
      stripeApi as never,
      null,
      marketplace as never,
      {} as never,
      {} as never,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    );
    service.onModuleInit();
    const handler = registry.get('reconcile-checkout-sessions');
    expect(handler).toBeDefined();
    const job = { id: 'job_reconcile', data: {}, retryCount: 0 } as never;
    await handler!(job);
    await handler!(job);
    expect(stripeApi.listCheckoutSessions).toHaveBeenCalledTimes(3);
    expect(marketplace.fulfill).toHaveBeenCalledTimes(1);
    expect(marketplace.fulfill).toHaveBeenCalledWith(
      session,
      'reconcile:cs_paid_recovery',
      'reconciliation.checkout_session',
    );
  });

  it('never deletes an upload that becomes referenced during the cleanup pass', async () => {
    const orphan = 'files/seller/product/old.zip';
    const prisma = {
      product: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ fileKey: orphan, coverImageKey: null }]),
      },
    };
    const storage = {
      list: vi.fn().mockResolvedValue({
        objects: [
          { key: orphan, lastModified: new Date(Date.now() - 48 * 3_600_000) },
        ],
      }),
      delete: vi.fn(),
    };
    const registry = new JobsRegistryService();
    const service = new ReliabilityJobsService(
      prisma as never,
      {
        jobs: { uploadOrphanTtlHours: 24, orphanUploadsDryRun: false },
      } as never,
      registry,
      {} as never,
      {} as never,
      null,
      {} as never,
      {} as never,
      storage as never,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    );
    service.onModuleInit();
    await registry.get('cleanup-orphan-uploads')!({
      id: 'cleanup_job',
      data: {},
      retryCount: 0,
    } as never);
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('re-enqueues stale paid orders idempotently using a per-order singleton key', async () => {
    const prisma = {
      order: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([{ id: 'order_1' }])
          .mockResolvedValueOnce([]),
      },
    };
    const jobs = { send: vi.fn().mockResolvedValue('job_1') };
    const registry = new JobsRegistryService();
    const service = new ReliabilityJobsService(
      prisma as never,
      {} as never,
      registry,
      jobs as never,
      {} as never,
      null,
      {} as never,
      {} as never,
      {} as never,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    );
    service.onModuleInit();

    const job = { id: 'job_pending', data: {}, retryCount: 0 } as never;
    await registry.get('reconcile-pending-orders')!(job);
    await registry.get('reconcile-pending-orders')!(job);

    expect(jobs.send).toHaveBeenCalledTimes(1);
    expect(jobs.send).toHaveBeenCalledWith(
      'deliver-order',
      { orderId: 'order_1' },
      { singletonKey: 'order:order_1' },
    );
  });

  it('repairs refund drift through the existing refund updater and is idempotent', async () => {
    let refundedAmount = 0;
    const prisma = {
      order: {
        findFirst: vi.fn(async () => ({ id: 'order_1', refundedAmount })),
      },
    };
    const stripe = {
      charges: {
        list: vi.fn().mockResolvedValue({
          data: [
            {
              id: 'ch_1',
              amount_refunded: 1200,
              payment_intent: 'pi_1',
            },
          ],
          has_more: false,
        }),
      },
    };
    const marketplace = {
      isMarketplacePayment: vi.fn().mockResolvedValue(true),
      refund: vi.fn(async (_pi: string, amount: number) => {
        refundedAmount = amount;
      }),
    };
    const registry = new JobsRegistryService();
    const service = new ReliabilityJobsService(
      prisma as never,
      { jobs: { reconciliationLookbackDays: 7 } } as never,
      registry,
      {} as never,
      {} as never,
      stripe as never,
      marketplace as never,
      {} as never,
      {} as never,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    );
    service.onModuleInit();

    const job = { id: 'job_refund', data: {}, retryCount: 0 } as never;
    await registry.get('reconcile-refunds')!(job);
    await registry.get('reconcile-refunds')!(job);

    expect(marketplace.refund).toHaveBeenCalledTimes(1);
    expect(marketplace.refund).toHaveBeenCalledWith(
      'pi_1',
      1200,
      expect.stringMatching(/^reconcile-refund:ch_1:1200:/),
      'reconciliation.refund',
    );
  });

  it('deletes only expired download and processed-event rows, safely on repeat runs', async () => {
    const prisma = {
      download: { deleteMany: vi.fn().mockResolvedValue({ count: 2 }) },
      processedEvent: {
        deleteMany: vi.fn().mockResolvedValue({ count: 3 }),
      },
    };
    const registry = new JobsRegistryService();
    const service = new ReliabilityJobsService(
      prisma as never,
      {} as never,
      registry,
      {} as never,
      {} as never,
      null,
      {} as never,
      {} as never,
      {} as never,
      { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
    );
    service.onModuleInit();

    const cleanDownloads = registry.get('cleanup-downloads')!;
    const cleanEvents = registry.get('cleanup-processed-events')!;
    const job = { id: 'job_cleanup', data: {}, retryCount: 0 } as never;
    await cleanDownloads(job);
    await cleanDownloads(job);
    await cleanEvents(job);
    await cleanEvents(job);

    expect(prisma.download.deleteMany).toHaveBeenCalledTimes(2);
    expect(prisma.download.deleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lt: expect.any(Date) } },
    });
    expect(prisma.processedEvent.deleteMany).toHaveBeenCalledTimes(2);
    expect(prisma.processedEvent.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: expect.any(Date) } },
    });
  });
});
