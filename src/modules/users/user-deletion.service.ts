import {
  ConflictException,
  Injectable,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createClerkClient } from '@clerk/backend';
import Stripe from 'stripe';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import { JobsRegistryService } from '../jobs/jobs-registry.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { STRIPE_CLIENT } from '../stripe/stripe.constants.js';
import { Inject } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { UsersService } from './users.service.js';

@Injectable()
export class UserDeletionService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly jobs: JobsService,
    private readonly registry: JobsRegistryService,
    private readonly audit: AuditService,
    private readonly users: UsersService,
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
  ) {}

  onModuleInit(): void {
    this.registry.register('delete-user-account', async (job) => {
      const userId = job.data.userId;
      const clerkId = job.data.clerkId;
      if (typeof userId !== 'string' || typeof clerkId !== 'string')
        throw new Error('delete-user-account requires userId and clerkId.');
      await this.deleteAccount(userId, clerkId);
    });
  }

  async exportData(userId: string) {
    const [user, buyerOrders, seller] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
        },
      }),
      this.prisma.order.findMany({
        where: { buyerUserId: userId },
        select: {
          id: true,
          productTitle: true,
          amountTotal: true,
          currency: true,
          status: true,
          refundedAmount: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.seller.findUnique({
        where: { userId },
        select: {
          id: true,
          displayName: true,
          country: true,
          onboardingStatus: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          products: {
            select: {
              id: true,
              title: true,
              description: true,
              priceInCents: true,
              currency: true,
              status: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);
    await this.audit.record({
      actorUserId: userId,
      action: 'user.data_exported',
      entityType: 'user',
      entityId: userId,
    });
    return { profile: user, buyerOrders, seller };
  }

  private async blockers(userId: string): Promise<string | null> {
    const seller = await this.prisma.seller.findUnique({
      where: { userId },
      select: { id: true, stripeAccountId: true },
    });
    const openDispute = await this.prisma.order.findFirst({
      where: {
        status: 'DISPUTED',
        OR: [
          { buyerUserId: userId },
          ...(seller ? [{ sellerId: seller.id }] : []),
        ],
      },
      select: { id: true },
    });
    if (openDispute)
      return 'Account deletion is blocked while an order dispute is open.';

    if (seller?.stripeAccountId) {
      if (!this.stripe)
        throw new ServiceUnavailableException(
          'Stripe is unavailable; pending payouts cannot be checked yet.',
        );
      const payouts = await this.stripe.payouts.list(
        { limit: 100, status: 'pending' },
        { stripeAccount: seller.stripeAccountId },
      );
      if (payouts.data.length > 0)
        return 'Account deletion is blocked while a payout is pending. Wait for the payout to finish, then try again.';
    }
    return null;
  }

  async request(userId: string, clerkId: string, ip?: string) {
    const blocker = await this.blockers(userId);
    if (blocker) throw new ConflictException(blocker);
    const jobId = await this.jobs.send(
      'delete-user-account',
      { userId, clerkId },
      { singletonKey: `delete-user-${userId}` },
    );
    await this.audit.record({
      actorUserId: userId,
      action: 'user.deletion_requested',
      entityType: 'user',
      entityId: userId,
      ip,
      dedupeKey: `user-deletion-request:${userId}`,
    });
    return { accepted: true, jobId };
  }

  private async deleteClerkIdentity(clerkId: string): Promise<void> {
    const secretKey = this.config.clerk.secretKey;
    if (!secretKey)
      throw new ServiceUnavailableException('Clerk is not configured.');
    const clerk = createClerkClient({ secretKey });
    try {
      await clerk.users.deleteUser(clerkId);
    } catch (error: unknown) {
      // A retry after Clerk deleted the identity is successful if it is gone.
      try {
        await clerk.users.getUser(clerkId);
      } catch {
        return;
      }
      throw error;
    }
  }

  private async deleteAccount(userId: string, clerkId: string): Promise<void> {
    const blocker = await this.blockers(userId);
    if (blocker) throw new ConflictException(blocker);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.deletedAt) return;

    await this.deleteClerkIdentity(clerkId);
    const anonymizedEmail = `deleted+${createHash('sha256').update(userId).digest('hex').slice(0, 24)}@deleted.invalid`;
    await this.prisma.$transaction(async (tx) => {
      await tx.order.updateMany({
        where: { buyerUserId: userId },
        data: { customerEmail: anonymizedEmail, buyerUserId: null },
      });
      await tx.productReport.updateMany({
        where: { reporterUserId: userId },
        data: { reporterUserId: null, contactEmail: null },
      });
      const seller = await tx.seller.findUnique({
        where: { userId },
        select: { id: true },
      });
      if (seller) {
        await tx.product.updateMany({
          where: { sellerId: seller.id, status: 'PUBLISHED' },
          data: { status: 'ARCHIVED', publishedAt: null },
        });
        await tx.seller.update({
          where: { id: seller.id },
          data: {
            displayName: 'Deleted seller',
            isSuspended: true,
            suspensionReason: 'Account deleted',
            suspendedAt: new Date(),
          },
        });
      }
      await tx.user.update({
        where: { id: userId },
        data: {
          clerkId: null,
          email: anonymizedEmail,
          name: null,
          deletedAt: new Date(),
        },
      });
      await tx.auditLog.upsert({
        where: { dedupeKey: `user-deleted:${userId}` },
        create: {
          actorUserId: userId,
          action: 'user.deleted',
          entityType: 'user',
          entityId: userId,
          dedupeKey: `user-deleted:${userId}`,
        },
        update: {},
      });
    });
    this.users.clearCacheForClerkId(clerkId);
  }
}
