import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import { Prisma, type OrderStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import { EmailService } from '../email/email.service.js';
import { STRIPE_CLIENT } from '../stripe/stripe.constants.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { AuditService } from '../audit/audit.service.js';

const PAGE_SIZE = 20;
const masked = (email: string | null): string | null => {
  if (!email) return null;
  const [local, domain] = email.split('@');
  return local && domain ? `${local[0]}***@${domain}` : null;
};

function pageValues(page: number, pageSize: number) {
  if (!Number.isInteger(page) || page < 1 || page > 100_000)
    throw new BadRequestException('page must be a positive integer.');
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new BadRequestException('pageSize must be between 1 and 100.');
  return { skip: (page - 1) * pageSize, take: pageSize };
}

@Injectable()
export class OrdersOperationsService {
  private readonly logger = new Logger(OrdersOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly appConfig: AppConfigService,
    private readonly email: EmailService,
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    private readonly audit: AuditService,
  ) {}

  async buyerOrders(user: AuthenticatedUser, page = 1, pageSize = PAGE_SIZE) {
    const paging = pageValues(page, pageSize);
    const where = { buyerUserId: user.id, planId: null };
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        ...paging,
        orderBy: { createdAt: 'desc' },
        include: {
          downloads: {
            select: {
              expiresAt: true,
              downloadCount: true,
              maxDownloads: true,
            },
          },
        },
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      items: items.map((order) => ({
        id: order.id,
        productTitle: order.productTitle ?? 'Digital product',
        priceInCents: order.priceInCents ?? order.amountTotal,
        currency: order.currency,
        status: order.status,
        createdAt: order.createdAt,
        canDownload:
          (order.status === 'PAID' ||
            (order.status === 'PARTIALLY_REFUNDED' &&
              order.disputeStatus === 'won')) &&
          !order.needsReview &&
          order.downloads.some(
            (download) =>
              download.expiresAt > new Date() &&
              download.downloadCount < download.maxDownloads,
          ),
      })),
      total,
      page,
      pageSize,
    };
  }

  private async sellerForUser(userId: string) {
    const seller = await this.prisma.seller.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!seller) throw new NotFoundException('Seller profile not found.');
    return seller;
  }

  async sellerOrders(user: AuthenticatedUser, page = 1, pageSize = PAGE_SIZE) {
    const paging = pageValues(page, pageSize);
    const seller = await this.sellerForUser(user.id);
    const where = { sellerId: seller.id, planId: null };
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        ...paging,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      items: orders.map((order) => ({
        id: order.id,
        productTitle: order.productTitle ?? 'Digital product',
        priceInCents: order.priceInCents ?? order.amountTotal,
        platformFee: order.platformFee ?? 0,
        sellerAmount: order.sellerAmount ?? order.amountTotal,
        currency: order.currency,
        status: order.status,
        createdAt: order.createdAt,
        customerEmail: masked(order.customerEmail),
      })),
      total,
      page,
      pageSize,
    };
  }

  async sellerOrder(user: AuthenticatedUser, orderId: string) {
    const seller = await this.sellerForUser(user.id);
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, sellerId: seller.id, planId: null },
    });
    if (!order) throw new NotFoundException('Order not found.');
    return {
      id: order.id,
      productTitle: order.productTitle ?? 'Digital product',
      priceInCents: order.priceInCents ?? order.amountTotal,
      platformFee: order.platformFee ?? 0,
      sellerAmount: order.sellerAmount ?? order.amountTotal,
      currency: order.currency,
      status: order.status,
      createdAt: order.createdAt,
      customerEmail: masked(order.customerEmail),
    };
  }

  async sellerStats(user: AuthenticatedUser) {
    const seller = await this.sellerForUser(user.id);
    const since = new Date();
    since.setDate(since.getDate() - 29);
    since.setHours(0, 0, 0, 0);
    const orders = await this.prisma.order.findMany({
      where: { sellerId: seller.id, planId: null },
      select: {
        amountTotal: true,
        platformFee: true,
        sellerAmount: true,
        refundedAmount: true,
        status: true,
        createdAt: true,
      },
    });
    const delivered = orders.filter((order) => order.status !== 'FAILED');
    const netForOrder = (order: (typeof orders)[number]) => {
      const sellerAmount = order.sellerAmount ?? order.amountTotal;
      const sellerRefund = order.amountTotal
        ? Math.round((order.refundedAmount * sellerAmount) / order.amountTotal)
        : 0;
      return Math.max(0, sellerAmount - sellerRefund);
    };
    const feesForOrder = (order: (typeof orders)[number]) => {
      const platformFee = order.platformFee ?? 0;
      const feeRefund = order.amountTotal
        ? Math.round((order.refundedAmount * platformFee) / order.amountTotal)
        : 0;
      return Math.max(0, platformFee - feeRefund);
    };
    const series = Array.from({ length: 30 }, (_, index) => {
      const date = new Date(since);
      date.setDate(date.getDate() + index);
      const key = date.toISOString().slice(0, 10);
      const daily = orders.filter(
        (order) => order.createdAt.toISOString().slice(0, 10) === key,
      );
      return {
        date: key,
        gross: daily.reduce((sum, order) => sum + order.amountTotal, 0),
        platformFees: daily.reduce(
          (sum, order) => sum + feesForOrder(order),
          0,
        ),
        net: daily.reduce((sum, order) => sum + netForOrder(order), 0),
      };
    });
    return {
      gross: delivered.reduce((sum, order) => sum + order.amountTotal, 0),
      platformFees: delivered.reduce(
        (sum, order) => sum + feesForOrder(order),
        0,
      ),
      net: delivered.reduce((sum, order) => sum + netForOrder(order), 0),
      refunded: orders.reduce((sum, order) => sum + order.refundedAmount, 0),
      orderCount: orders.length,
      last30Days: series,
    };
  }

  async adminOrders(query: {
    page?: number;
    pageSize?: number;
    status?: OrderStatus;
    needsReview?: boolean;
    sellerId?: string;
    from?: string;
    to?: string;
  }) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PAGE_SIZE;
    const paging = pageValues(page, pageSize);
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from) {
      createdAt.gte = new Date(query.from);
      if (Number.isNaN(createdAt.gte.getTime()))
        throw new BadRequestException('from must be an ISO date.');
    }
    if (query.to) {
      createdAt.lte = new Date(query.to);
      if (Number.isNaN(createdAt.lte.getTime()))
        throw new BadRequestException('to must be an ISO date.');
    }
    if (createdAt.gte && createdAt.lte && createdAt.gte > createdAt.lte)
      throw new BadRequestException('from must be earlier than to.');
    const where: Prisma.OrderWhereInput = {
      planId: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.needsReview !== undefined
        ? { needsReview: query.needsReview }
        : {}),
      ...(query.sellerId ? { sellerId: query.sellerId } : {}),
      ...(Object.keys(createdAt).length ? { createdAt } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        ...paging,
        orderBy: { createdAt: 'desc' },
        include: { seller: { select: { displayName: true } } },
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      items: items.map((order) => ({
        id: order.id,
        productTitle: order.productTitle ?? 'Digital product',
        priceInCents: order.priceInCents ?? order.amountTotal,
        platformFee: order.platformFee ?? 0,
        sellerAmount: order.sellerAmount ?? order.amountTotal,
        refundedAmount: order.refundedAmount,
        currency: order.currency,
        status: order.status,
        needsReview: order.needsReview,
        reviewNote: order.reviewNote,
        disputeStatus: order.disputeStatus,
        createdAt: order.createdAt,
        customerEmail: masked(order.customerEmail),
        sellerId: order.sellerId,
        sellerName: order.seller?.displayName ?? null,
      })),
      total,
      page,
      pageSize,
    };
  }

  async anomalies(page = 1, pageSize = PAGE_SIZE) {
    const paging = pageValues(page, pageSize);
    const where: Prisma.OrderWhereInput = {
      planId: null,
      OR: [
        { needsReview: true },
        { status: 'PAID', deliveredAt: null },
        { recoveredByReconciliation: true },
      ],
    };
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        ...paging,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.order.count({ where }),
    ]);
    return {
      items: items.map((order) => ({
        id: order.id,
        productTitle: order.productTitle ?? 'Digital product',
        status: order.status,
        needsReview: order.needsReview,
        deliveredAt: order.deliveredAt,
        recoveredByReconciliation: order.recoveredByReconciliation,
        createdAt: order.createdAt,
        customerEmail: masked(order.customerEmail),
      })),
      total,
      page,
      pageSize,
    };
  }

  async refund(
    orderId: string,
    admin: AuthenticatedUser,
    input: { amountInCents?: number; reason: string },
  ) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, planId: null },
    });
    if (!order) throw new NotFoundException('Marketplace order not found.');
    if (!order.paymentIntentId)
      throw new ConflictException('Order has no refundable PaymentIntent.');
    if (!['PAID', 'PARTIALLY_REFUNDED'].includes(order.status))
      throw new ConflictException('Only paid orders can be refunded.');
    const remaining = order.amountTotal - order.refundedAmount;
    const amount = input.amountInCents ?? remaining;
    if (!Number.isSafeInteger(amount) || amount < 1)
      throw new BadRequestException(
        'amountInCents must be a positive integer.',
      );
    if (amount > remaining)
      throw new BadRequestException({
        code: 'REFUND_EXCEEDS_REMAINING',
        message: `Refund exceeds the remaining refundable amount of ${remaining} cents.`,
      });
    if (!this.stripe)
      throw new ServiceUnavailableException('Stripe is not configured.');
    const fingerprint = createHash('sha256')
      .update(`${amount}\n${input.reason.trim()}`)
      .digest('hex')
      .slice(0, 32);
    const idempotencyKey = `admin-refund:${order.id}:${fingerprint}`;
    let refund: Stripe.Refund;
    try {
      refund = await this.stripe.refunds.create(
        {
          payment_intent: order.paymentIntentId,
          amount,
          reverse_transfer: true,
          refund_application_fee: true,
          metadata: {
            orderId: order.id,
            adminId: admin.id,
            adminReason: input.reason.trim().slice(0, 450),
          },
        },
        { idempotencyKey },
      );
    } catch (error: unknown) {
      this.logger.error(
        {
          adminId: admin.id,
          orderId,
          amountInCents: amount,
          errorType: error instanceof Error ? error.name : 'UnknownError',
        },
        'Admin marketplace refund request failed',
      );
      throw new ConflictException(
        'Stripe could not create this refund. Check the order and try again.',
      );
    }
    await this.audit.record({
      actorUserId: admin.id,
      action: 'order.refund_requested',
      entityType: 'order',
      entityId: orderId,
      metadata: {
        amountInCents: amount,
        reason: input.reason.trim(),
        refundId: refund.id,
      },
    });
    return {
      refundId: refund.id,
      status: refund.status,
      amountInCents: refund.amount,
      orderStatus: 'webhook-pending',
    };
  }

  async clearReview(orderId: string, admin: AuthenticatedUser, note: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, planId: null },
    });
    if (!order) throw new NotFoundException('Marketplace order not found.');
    await this.prisma.order.update({
      where: { id: order.id },
      data: {
        needsReview: false,
        reviewNote: note.trim(),
        reviewClearedById: admin.id,
        reviewClearedAt: new Date(),
      },
    });
    await this.audit.record({
      actorUserId: admin.id,
      action: 'order.review_cleared',
      entityType: 'order',
      entityId: orderId,
      metadata: { note: note.trim() },
    });
    return { cleared: true };
  }

  async notifyDispute(orderId: string, disputeId: string, status: string) {
    const emails = this.appConfig.clerk.adminEmails;
    if (!emails.length) {
      this.logger.error(
        `Dispute ${disputeId} for order ${orderId}; ADMIN_EMAILS is empty.`,
      );
      return;
    }
    for (const to of emails) {
      try {
        await this.email.send({
          to,
          subject: `Marketplace dispute ${status}: ${orderId}`,
          text: `A Stripe dispute ${status} was recorded for marketplace order ${orderId}. Dispute: ${disputeId}. Review it in Stripe and the admin orders dashboard.`,
          html: `<p>A Stripe dispute <strong>${status}</strong> was recorded for marketplace order <code>${orderId}</code>.</p><p>Dispute: <code>${disputeId}</code>. Review it in Stripe and the admin orders dashboard.</p>`,
        });
      } catch (error: unknown) {
        this.logger.error(
          `Unable to email admin about dispute ${disputeId}: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
    }
  }
}
