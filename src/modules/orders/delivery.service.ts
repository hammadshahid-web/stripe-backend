import {
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Order } from './order.types.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import {
  EmailService,
  purchaseReceiptTemplate,
} from '../email/email.service.js';
import {
  createDownloadToken,
  hashDownloadToken,
} from '../downloads/download-token.js';

export interface MarketplaceDeliveryInput {
  orderId: string;
  sessionId: string;
  claimId: string;
  email: string | null;
  token: string;
  expiresAt: Date;
  productTitle: string;
  amount: string;
  maxDownloads: number;
}

@Injectable()
export class DeliveryService {
  constructor(
    private readonly logger: PinoLogger,
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly config?: AppConfigService,
    @Optional() private readonly email?: EmailService,
  ) {}

  createToken(): { raw: string; hash: string } {
    const raw = createDownloadToken();
    return { raw, hash: hashDownloadToken(raw) };
  }

  async deliverMarketplace(input: MarketplaceDeliveryInput): Promise<void> {
    if (!this.prisma || !this.config || !this.email) {
      throw new ServiceUnavailableException(
        'Marketplace delivery is not configured.',
      );
    }
    if (!input.email)
      throw new Error('Paid marketplace session is missing a customer email.');
    // Replace the hash before every retry; the raw token is never persisted.
    await this.prisma.download.update({
      where: { orderId: input.orderId },
      data: {
        tokenHash: hashDownloadToken(input.token),
        expiresAt: input.expiresAt,
        downloadCount: 0,
      },
    });
    const link = `${this.config.cors.frontendUrl.replace(/\/$/, '')}/download/${input.token}`;
    const message = purchaseReceiptTemplate({
      productTitle: input.productTitle,
      amount: input.amount,
      orderId: input.sessionId,
      downloadUrl: link,
      expiresAt: input.expiresAt.toISOString(),
      maxDownloads: input.maxDownloads,
    });
    await this.email.send({ to: input.email, ...message });
    const marked = await this.prisma.order.updateMany({
      where: {
        checkoutSessionId: input.sessionId,
        deliveryClaimId: input.claimId,
      },
      data: {
        deliveredAt: new Date(),
        deliveryClaimId: null,
        deliveryClaimedAt: null,
      },
    });
    if (marked.count !== 1) {
      throw new Error('Marketplace delivery claim was lost before completion.');
    }
  }

  async sendDownloadEmail(order: Order, eventId?: string): Promise<void> {
    // Fixed-plan demo orders do not have a private product file. Marketplace
    // orders use MarketplaceOrdersService and the Resend-backed EmailService.
    this.logger.debug(
      {
        orderId: order.id,
        eventId: eventId ?? null,
        planId: order.planId,
      },
      `Legacy fixed-plan order acknowledged for plan ${order.planId}`,
    );
  }
}
