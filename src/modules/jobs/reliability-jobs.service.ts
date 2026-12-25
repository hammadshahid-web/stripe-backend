import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.js';
import { STRIPE_CLIENT } from '../stripe/stripe.constants.js';
import { StripeService } from '../stripe/stripe.service.js';
import { MarketplaceOrdersService } from '../orders/marketplace-orders.service.js';
import { StripeConnectService } from '../sellers/stripe-connect.service.js';
import { JobsRegistryService } from './jobs-registry.service.js';
import { JobsService } from './jobs.service.js';

@Injectable()
export class ReliabilityJobsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly registry: JobsRegistryService,
    private readonly jobs: JobsService,
    private readonly stripeApi: StripeService,
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    private readonly marketplace: MarketplaceOrdersService,
    private readonly connect: StripeConnectService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    private readonly logger: PinoLogger,
  ) {}

  onModuleInit(): void {
    this.registry.register('reconcile-checkout-sessions', (job) =>
      this.reconcileCheckoutSessions(job.id),
    );
    this.registry.register('reconcile-pending-orders', () =>
      this.reconcilePendingOrders(),
    );
    this.registry.register('sync-sellers', () => this.syncSellers());
    this.registry.register('reconcile-refunds', () => this.reconcileRefunds());
    this.registry.register('cleanup-orphan-uploads', () =>
      this.cleanupOrphanUploads(),
    );
    this.registry.register('cleanup-downloads', () => this.cleanupDownloads());
    this.registry.register('cleanup-processed-events', () =>
      this.cleanupProcessedEvents(),
    );
  }

  private async reconcileCheckoutSessions(jobId: string) {
    const createdAfter =
      Math.floor(Date.now() / 1000) -
      this.config.jobs.reconciliationLookbackDays * 86_400;
    let cursor: string | undefined;
    let scanned = 0;
    let recovered = 0;
    do {
      const page = await this.stripeApi.listCheckoutSessions({
        createdAfter,
        startingAfter: cursor,
      });
      for (const session of page.data) {
        scanned += 1;
        if (session.payment_status !== 'paid' || !session.metadata?.productId)
          continue;
        const existing = await this.prisma.order.findUnique({
          where: { checkoutSessionId: session.id },
          select: { id: true },
        });
        if (existing) continue;
        await this.marketplace.fulfill(
          session,
          `reconcile:${session.id}`,
          'reconciliation.checkout_session',
        );
        const order = await this.prisma.order.findUnique({
          where: { checkoutSessionId: session.id },
          select: { id: true },
        });
        if (order) {
          await this.prisma.order.update({
            where: { id: order.id },
            data: { recoveredByReconciliation: true },
          });
          recovered += 1;
          this.logger.warn(
            { jobId, orderId: order.id },
            'Paid Stripe Checkout session recovered by reconciliation',
          );
        }
      }
      cursor = page.has_more ? page.data.at(-1)?.id : undefined;
      if (cursor) await new Promise((resolve) => setTimeout(resolve, 150));
    } while (cursor);
    this.logger.info(
      { jobId, scanned, recovered, errors: 0 },
      'Checkout reconciliation completed',
    );
    return { scanned, recovered, errors: 0 };
  }

  private async reconcilePendingOrders() {
    const cutoff = new Date(Date.now() - 30 * 60_000);
    let cursor: { id: string } | undefined;
    let examined = 0;
    let enqueued = 0;
    while (true) {
      const orders = await this.prisma.order.findMany({
        where: {
          planId: null,
          status: 'PAID',
          deliveredAt: null,
          needsReview: false,
          createdAt: { lte: cutoff },
        },
        select: { id: true },
        take: 100,
        orderBy: { id: 'asc' },
        ...(cursor ? { cursor, skip: 1 } : {}),
      });
      examined += orders.length;
      for (const order of orders) {
        const id = await this.jobs.send(
          'deliver-order',
          { orderId: order.id },
          { singletonKey: `order:${order.id}` },
        );
        if (id) enqueued += 1;
      }
      if (orders.length < 100) break;
      cursor = { id: orders[orders.length - 1]!.id };
    }
    return { examined, enqueued, errors: 0 };
  }

  private async syncSellers() {
    const stale = new Date(Date.now() - 24 * 3_600_000);
    let cursor: { id: string } | undefined;
    let examined = 0;
    let synced = 0;
    let errors = 0;
    while (true) {
      const sellers = await this.prisma.seller.findMany({
        where: {
          stripeAccountId: { not: null },
          OR: [
            { onboardingStatus: { in: ['PENDING', 'RESTRICTED'] } },
            { lastSyncedAt: null },
            { lastSyncedAt: { lt: stale } },
          ],
        },
        orderBy: { id: 'asc' },
        take: 40,
        ...(cursor ? { cursor, skip: 1 } : {}),
      });
      examined += sellers.length;
      for (const seller of sellers) {
        try {
          await this.connect.syncSeller(seller);
          synced += 1;
        } catch (error: unknown) {
          errors += 1;
          this.logger.warn(
            {
              sellerId: seller.id,
              errorType: error instanceof Error ? error.name : 'UnknownError',
            },
            'Seller account sync failed',
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      if (sellers.length < 40) break;
      cursor = { id: sellers[sellers.length - 1]!.id };
    }
    return { examined, synced, errors };
  }

  private async reconcileRefunds() {
    if (!this.stripe) throw new Error('Stripe is not configured.');
    const createdAfter =
      Math.floor(Date.now() / 1000) -
      this.config.jobs.reconciliationLookbackDays * 86_400;
    let cursor: string | undefined;
    let checked = 0;
    let fixed = 0;
    do {
      const page = await this.stripe.charges.list({
        created: { gte: createdAfter },
        limit: 100,
        ...(cursor ? { starting_after: cursor } : {}),
      });
      for (const charge of page.data) {
        if (charge.amount_refunded < 1) continue;
        const pi = charge.payment_intent;
        const piId = typeof pi === 'string' ? pi : pi?.id;
        if (!piId || !(await this.marketplace.isMarketplacePayment(piId)))
          continue;
        checked += 1;
        const order = await this.prisma.order.findFirst({
          where: { paymentIntentId: piId },
          select: { id: true, refundedAmount: true },
        });
        if (!order || order.refundedAmount === charge.amount_refunded) continue;
        const day = new Date().toISOString().slice(0, 10);
        await this.marketplace.refund(
          piId,
          charge.amount_refunded,
          `reconcile-refund:${charge.id}:${charge.amount_refunded}:${day}`,
          'reconciliation.refund',
        );
        fixed += 1;
      }
      cursor = page.has_more ? page.data.at(-1)?.id : undefined;
      if (cursor) await new Promise((resolve) => setTimeout(resolve, 150));
    } while (cursor);
    return { checked, fixed, errors: 0 };
  }

  private async cleanupOrphanUploads() {
    const referenced = await this.prisma.product.findMany({
      select: { fileKey: true, coverImageKey: true },
    });
    const keys = new Set(
      referenced.flatMap((product) =>
        [product.fileKey, product.coverImageKey].filter((key): key is string =>
          Boolean(key),
        ),
      ),
    );
    const olderThan =
      Date.now() - this.config.jobs.uploadOrphanTtlHours * 3_600_000;
    let scanned = 0;
    const candidates: string[] = [];
    for (const prefix of ['files/', 'covers/']) {
      let cursor: string | undefined;
      do {
        const page = await this.storage.list(prefix, cursor);
        for (const object of page.objects) {
          scanned += 1;
          if (
            !keys.has(object.key) &&
            object.lastModified &&
            object.lastModified.getTime() < olderThan
          )
            candidates.push(object.key);
        }
        cursor = page.nextToken;
      } while (cursor);
    }
    let deleted = 0;
    let skippedReferenced = 0;
    let errors = 0;
    if (!this.config.jobs.orphanUploadsDryRun) {
      for (let i = 0; i < candidates.length; i += 20) {
        const batch = candidates.slice(i, i + 20);
        // Recheck immediately before deletion so a product save racing the list pass wins.
        const latestProducts = await this.prisma.product.findMany({
          where: {
            OR: [{ fileKey: { in: batch } }, { coverImageKey: { in: batch } }],
          },
          select: { fileKey: true, coverImageKey: true },
        });
        const latestRefs = new Set(
          latestProducts.flatMap((product) =>
            [product.fileKey, product.coverImageKey].filter(
              (key): key is string => Boolean(key),
            ),
          ),
        );
        const safeBatch = batch.filter((key) => !latestRefs.has(key));
        skippedReferenced += batch.length - safeBatch.length;
        const outcomes = await Promise.allSettled(
          safeBatch.map((key) => this.storage.delete(key)),
        );
        deleted += outcomes.filter(
          (outcome) => outcome.status === 'fulfilled',
        ).length;
        errors += outcomes.filter(
          (outcome) => outcome.status === 'rejected',
        ).length;
      }
    }
    this.logger.info(
      {
        scanned,
        orphanCandidates: candidates.length,
        deleted,
        skippedReferenced,
        errors,
        dryRun: this.config.jobs.orphanUploadsDryRun,
      },
      'Orphan upload cleanup completed',
    );
    return {
      scanned,
      orphanCandidates: candidates.length,
      deleted,
      skippedReferenced,
      dryRun: this.config.jobs.orphanUploadsDryRun,
      errors,
    };
  }

  private async cleanupDownloads() {
    const cutoff = new Date(Date.now() - 90 * 86_400_000);
    const result = await this.prisma.download.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    return { deleted: result.count, errors: 0 };
  }

  private async cleanupProcessedEvents() {
    const cutoff = new Date(Date.now() - 60 * 86_400_000);
    const result = await this.prisma.processedEvent.deleteMany({
      where: { createdAt: { lt: cutoff } },
    });
    return { deleted: result.count, errors: 0 };
  }
}
