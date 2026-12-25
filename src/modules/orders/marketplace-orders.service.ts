import { Injectable, Optional } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PinoLogger } from 'nestjs-pino';
import type Stripe from 'stripe';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import { DeliveryService } from './delivery.service.js';
import { computePlatformFee } from '../stripe/platform-fee.js';
import { OrdersOperationsService } from './orders-operations.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { fromPrisma } from 'pg-boss';

@Injectable()
export class MarketplaceOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly delivery: DeliveryService,
    private readonly logger: PinoLogger,
    private readonly operations: OrdersOperationsService,
    @Optional() private readonly jobs?: JobsService,
  ) {}

  async fulfill(
    session: Stripe.Checkout.Session,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    const productId = session.metadata?.productId;
    if (!productId) throw new Error('Marketplace session has no product id.');
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { seller: true },
    });
    const metadataPrice = Number(session.metadata?.priceInCents);
    const metadataFee = Number(session.metadata?.platformFee);
    const validMetadataPrice =
      Number.isSafeInteger(metadataPrice) && metadataPrice > 0;
    // Server-written session metadata preserves the price snapshot if a seller
    // edits the listing after Checkout was created.
    const expectedPrice = validMetadataPrice
      ? metadataPrice
      : (product?.priceInCents ??
        (session.amount_total && session.amount_total > 0
          ? session.amount_total
          : 1));
    const expectedFee = computePlatformFee(
      expectedPrice,
      this.config.marketplace,
    );
    const metadataBuyerId = session.metadata?.buyerUserId || null;
    const buyerExists = metadataBuyerId
      ? await this.prisma.user.findUnique({
          where: { id: metadataBuyerId },
          select: { id: true },
        })
      : null;
    const mismatch =
      !product ||
      !validMetadataPrice ||
      session.amount_total !== expectedPrice ||
      !Number.isSafeInteger(metadataFee) ||
      metadataFee !== expectedFee.platformFee ||
      session.metadata?.sellerId !== product?.sellerId ||
      Boolean(metadataBuyerId && !buyerExists) ||
      (session.metadata?.currency !== undefined &&
        session.metadata.currency !== session.currency);
    const paymentIntent = session.payment_intent;
    const paymentIntentId =
      typeof paymentIntent === 'string'
        ? paymentIntent
        : (paymentIntent?.id ?? null);
    const email =
      session.customer_details?.email ?? session.customer_email ?? null;
    const buyerUserId = buyerExists?.id ?? null;
    const orderData = {
      checkoutSessionId: session.id,
      paymentIntentId,
      planId: null,
      productId: product?.id ?? null,
      sellerId: product?.sellerId ?? null,
      buyerUserId,
      customerEmail: email,
      productTitle:
        session.metadata?.productTitle ??
        product?.title ??
        'Unavailable product',
      priceInCents: expectedPrice,
      amountTotal: session.amount_total ?? 0,
      platformFee: expectedFee.platformFee,
      sellerAmount: expectedFee.sellerAmount,
      currency:
        session.metadata?.currency ??
        session.currency ??
        product?.currency ??
        'usd',
      status: 'PAID' as const,
      needsReview: mismatch || !product?.fileKey || !product.fileName,
      refundedAmount: 0,
    };

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.processedEvent.create({
          data: { stripeEventId: eventId, type: eventType },
        });
        const order = await tx.order.upsert({
          where: { checkoutSessionId: session.id },
          create: orderData,
          update: {
            paymentIntentId,
            customerEmail: email,
            productTitle: orderData.productTitle,
            priceInCents: expectedPrice,
            amountTotal: orderData.amountTotal,
            platformFee: expectedFee.platformFee,
            sellerAmount: expectedFee.sellerAmount,
            needsReview: mismatch || !product?.fileKey || !product.fileName,
          },
        });
        if (product?.fileKey && product.fileName && !order.deliveredAt) {
          await tx.download.upsert({
            where: { orderId: order.id },
            create: {
              orderId: order.id,
              tokenHash: this.delivery.createToken().hash,
              expiresAt: new Date(
                Date.now() +
                  this.config.marketplace.downloadLinkTtlHours * 3_600_000,
              ),
              maxDownloads: this.config.marketplace.downloadMaxCount,
            },
            update: {},
          });
          if (!mismatch && this.jobs) {
            await this.jobs.sendInTransaction(
              'deliver-order',
              { orderId: order.id },
              fromPrisma(tx),
              { singletonKey: `order:${order.id}` },
            );
          }
        }
      });
    } catch (error: unknown) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'P2002'
      )
        throw error;
      const prior = await this.prisma.order.findUnique({
        where: { checkoutSessionId: session.id },
      });
      if (!prior || prior.deliveredAt) return;
    }

    if (mismatch)
      this.logger.error(
        { orderId: session.id, productId },
        'Marketplace payment metadata or amount mismatch; order held for review',
      );
    if (mismatch) return;
    if (!product?.fileKey || !product.fileName) {
      await this.prisma.order.updateMany({
        where: { checkoutSessionId: session.id },
        data: { needsReview: true },
      });
      this.logger.error(
        { orderId: session.id, productId },
        'Paid marketplace product has no downloadable file',
      );
      return;
    }
  }

  async deliverOrder(
    orderId: string,
    retryCount = 0,
    force = false,
  ): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { product: true, downloads: true },
    });
    const downloadableStatus =
      order?.status === 'PAID' ||
      (order?.status === 'PARTIALLY_REFUNDED' && order.disputeStatus === 'won');
    if (
      !order ||
      (!force && order.deliveredAt) ||
      !downloadableStatus ||
      order.needsReview
    )
      return;
    if (
      !order.product?.fileKey ||
      !order.product.fileName ||
      !order.downloads[0] ||
      !order.customerEmail
    ) {
      await this.prisma.order.update({
        where: { id: order.id },
        data: { needsReview: true },
      });
      this.logger.error(
        { orderId },
        'Paid order cannot be delivered because product file or buyer email is missing',
      );
      return;
    }
    const token = this.delivery.createToken();
    const expiresAt = new Date(
      Date.now() + this.config.marketplace.downloadLinkTtlHours * 3_600_000,
    );
    const claimId = randomUUID();
    const claim = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        deliveredAt: null,
        OR: [
          { deliveryClaimId: null },
          { deliveryClaimedAt: { lt: new Date(Date.now() - 120_000) } },
        ],
      },
      data: { deliveryClaimId: claimId, deliveryClaimedAt: new Date() },
    });
    if (claim.count === 0) return;

    try {
      const amount = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: order.currency.toUpperCase(),
      }).format((order.priceInCents ?? order.amountTotal) / 100);
      await this.delivery.deliverMarketplace({
        orderId: order.id,
        sessionId: order.checkoutSessionId,
        claimId,
        email: order.customerEmail,
        token: token.raw,
        expiresAt,
        productTitle: order.productTitle ?? order.product.title,
        amount,
        maxDownloads: this.config.marketplace.downloadMaxCount,
      });
    } catch (error: unknown) {
      await this.prisma.order.updateMany({
        where: { id: order.id, deliveryClaimId: claimId },
        data:
          retryCount >= 8
            ? {
                deliveryClaimId: null,
                deliveryClaimedAt: null,
                needsReview: true,
              }
            : { deliveryClaimId: null, deliveryClaimedAt: null },
      });
      if (retryCount >= 8) {
        this.logger.error(
          {
            orderId: order.id,
            errorType: error instanceof Error ? error.name : 'UnknownError',
          },
          'Order delivery retries exhausted; order needs review',
        );
        throw error;
      }
      throw error;
    }
  }

  async refund(
    paymentIntentId: string,
    amountRefunded: number,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.processedEvent.create({
          data: { stripeEventId: eventId, type: eventType },
        });
        const order = await tx.order.findFirst({
          where: { paymentIntentId },
          select: { id: true, amountTotal: true },
        });
        if (!order)
          throw new Error(
            'Refund arrived before its marketplace order exists.',
          );
        const fullyRefunded = amountRefunded >= order.amountTotal;
        await tx.order.update({
          where: { id: order.id },
          data: {
            refundedAmount: amountRefunded,
            status: fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          },
        });
        if (fullyRefunded)
          await tx.download.updateMany({
            where: { orderId: order.id },
            data: { expiresAt: new Date() },
          });
      });
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'P2002')
        return;
      throw error;
    }
  }

  async isMarketplacePayment(paymentIntentId: string): Promise<boolean> {
    const order = await this.prisma.order.findFirst({
      where: { paymentIntentId },
      select: { planId: true },
    });
    return Boolean(order && order.planId === null);
  }

  async dispute(
    paymentIntentId: string,
    disputeStatus: string,
    disputeId: string,
    eventId: string,
    eventType: string,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.processedEvent.create({
          data: { stripeEventId: eventId, type: eventType },
        });
        const order = await tx.order.findFirst({
          where: { paymentIntentId },
          select: {
            id: true,
            refundedAmount: true,
            amountTotal: true,
            createdAt: true,
          },
        });
        if (!order)
          throw new Error(
            'Dispute arrived before its marketplace order exists.',
          );
        const won =
          eventType === 'charge.dispute.closed' && disputeStatus === 'won';
        const status = won
          ? order.refundedAmount >= order.amountTotal
            ? 'REFUNDED'
            : order.refundedAmount > 0
              ? 'PARTIALLY_REFUNDED'
              : 'PAID'
          : 'DISPUTED';
        await tx.order.update({
          where: { id: order.id },
          data: {
            status,
            needsReview: !won,
            disputeStatus,
          },
        });
        if (!won)
          await tx.download.updateMany({
            where: { orderId: order.id },
            data: { expiresAt: new Date() },
          });
        else if (status === 'PAID' || status === 'PARTIALLY_REFUNDED')
          await tx.download.updateMany({
            where: { orderId: order.id },
            data: {
              expiresAt: new Date(
                order.createdAt.getTime() +
                  this.config.marketplace.downloadLinkTtlHours * 3_600_000,
              ),
            },
          });
      });
      const order = await this.prisma.order.findFirst({
        where: { paymentIntentId },
        select: { id: true },
      });
      if (order && eventType === 'charge.dispute.created') {
        this.logger.error(
          { orderId: order.id, paymentIntentId, disputeId, eventId },
          'Marketplace order disputed; download access revoked',
        );
        await this.operations.notifyDispute(order.id, disputeId, 'created');
      }
      if (order && eventType === 'charge.dispute.closed')
        this.logger.warn(
          {
            orderId: order.id,
            paymentIntentId,
            disputeId,
            eventId,
            disputeStatus,
          },
          'Marketplace dispute closed',
        );
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'P2002')
        return;
      throw error;
    }
  }
}
