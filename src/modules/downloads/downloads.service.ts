import {
  ConflictException,
  HttpException,
  HttpStatus,
  Optional,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import { EmailService } from '../email/email.service.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.js';
import { Inject } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { hashDownloadToken } from './download-token.js';
import { JobsService } from '../jobs/jobs.service.js';

const GENERIC_RESEND_MESSAGE =
  'If an eligible purchase matches that address, a fresh download link will be sent.';

export type DownloadEligibility =
  'eligible' | 'expired' | 'limit_reached' | 'unavailable';

export function evaluateDownloadEligibility(input: {
  expiresAt: Date;
  downloadCount: number;
  maxDownloads: number;
  status: string;
  needsReview: boolean;
  disputeStatus?: string | null;
}): DownloadEligibility {
  if (input.expiresAt <= new Date()) return 'expired';
  if (input.downloadCount >= input.maxDownloads) return 'limit_reached';
  if (
    (input.status !== 'PAID' &&
      !(
        input.status === 'PARTIALLY_REFUNDED' && input.disputeStatus === 'won'
      )) ||
    input.needsReview
  )
    return 'unavailable';
  return 'eligible';
}

@Injectable()
export class DownloadsService {
  private readonly emailAttempts = new Map<string, number[]>();
  private readonly ipAttempts = new Map<string, number[]>();
  private readonly failedRedeems = new Map<
    string,
    { count: number; expiresAt: number }
  >();
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    private readonly email: EmailService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    @Optional() private readonly jobs?: JobsService,
  ) {}

  async redeem(
    token: string,
    ip = 'unknown',
  ): Promise<{ url: string; fileName: string }> {
    if (this.failedRedeems.size > 5_000) {
      const now = Date.now();
      for (const [address, attempt] of this.failedRedeems) {
        if (attempt.expiresAt <= now) this.failedRedeems.delete(address);
      }
    }
    const bucket = this.failedRedeems.get(ip);
    if (bucket && bucket.expiresAt > Date.now() && bucket.count >= 3) {
      await new Promise((resolve) =>
        setTimeout(
          resolve,
          Math.min(4_000, 250 * 2 ** Math.min(bucket.count - 3, 4)),
        ),
      );
    }
    try {
      const result = await this.redeemAttempt(token);
      this.failedRedeems.delete(ip);
      return result;
    } catch (error) {
      const current = this.failedRedeems.get(ip);
      this.failedRedeems.set(ip, {
        count:
          current && current.expiresAt > Date.now() ? current.count + 1 : 1,
        expiresAt: Date.now() + 15 * 60_000,
      });
      throw error;
    }
  }

  private async redeemAttempt(
    token: string,
  ): Promise<{ url: string; fileName: string }> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new NotFoundException({
        code: 'DOWNLOAD_INVALID',
        message: 'Download link is invalid.',
      });
    const tokenHash = hashDownloadToken(token);
    const record = await this.prisma.download.findUnique({
      where: { tokenHash },
      include: { order: { include: { product: true } } },
    });
    if (!record)
      throw new NotFoundException({
        code: 'DOWNLOAD_INVALID',
        message: 'Download link is invalid.',
      });
    const { order } = record;
    const eligibility = evaluateDownloadEligibility({
      ...record,
      status: order.status,
      needsReview: order.needsReview,
      disputeStatus: order.disputeStatus,
    });
    if (eligibility === 'expired')
      throw new ConflictException({
        code: 'DOWNLOAD_EXPIRED',
        message: 'Download link has expired.',
      });
    if (eligibility === 'limit_reached')
      throw new HttpException(
        {
          code: 'DOWNLOAD_LIMIT_REACHED',
          message: 'Download limit has been reached.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (
      eligibility === 'unavailable' ||
      !order.product?.fileKey ||
      !order.product.fileName
    ) {
      if (!order.product?.fileKey || !order.product.fileName)
        await this.prisma.order.update({
          where: { id: order.id },
          data: { needsReview: true },
        });
      throw new ConflictException({
        code: 'DOWNLOAD_UNAVAILABLE',
        message: 'This purchase is not currently available for download.',
      });
    }
    const now = new Date();
    const updated = await this.prisma.$queryRaw<
      Array<{ order_id: string }>
    >(Prisma.sql`
      UPDATE downloads AS d SET download_count = d.download_count + 1, updated_at = ${now}
      FROM orders AS o
      WHERE d.order_id = o.id AND d.token_hash = ${tokenHash}
        AND d.expires_at > ${now} AND d.download_count < d.max_downloads
        AND (o.status = 'PAID'::order_status OR (o.status = 'PARTIALLY_REFUNDED'::order_status AND o.dispute_status = 'won')) AND o.needs_review = false
      RETURNING d.order_id
    `);
    if (updated.length === 0) return this.redeemFailure(tokenHash);
    const fileName =
      order.product.fileName.replace(/[\\/\r\n";]/g, '_').slice(0, 180) ||
      'download';
    return {
      url: await this.storage.presignDownload(
        order.product.fileKey,
        fileName,
        this.config.marketplace.downloadSignedUrlTtlSeconds,
      ),
      fileName,
    };
  }

  async resendByEmail(email: string, ip: string): Promise<{ message: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    if (
      !this.takeRateLimit(this.emailAttempts, normalizedEmail, 3) ||
      !this.takeRateLimit(this.ipAttempts, ip, 3)
    ) {
      return { message: GENERIC_RESEND_MESSAGE };
    }
    const orders = await this.prisma.order.findMany({
      where: {
        customerEmail: normalizedEmail,
        OR: [
          { status: 'PAID' },
          { status: 'PARTIALLY_REFUNDED', disputeStatus: 'won' },
        ],
        needsReview: false,
        product: { isNot: null },
      },
      include: { product: true, downloads: true },
      orderBy: { createdAt: 'desc' },
      take: 5,
    });
    for (const order of orders) {
      try {
        await this.issueFreshLink(order.id, normalizedEmail);
      } catch {
        // Keep the public response identical whether no order exists or delivery failed.
      }
    }
    return { message: GENERIC_RESEND_MESSAGE };
  }

  async resendOwnedOrder(
    orderId: string,
    buyer: AuthenticatedUser,
  ): Promise<{ message: string }> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, buyerUserId: true, customerEmail: true },
    });
    if (!order || order.buyerUserId !== buyer.id || !order.customerEmail)
      throw new NotFoundException('Order not found.');
    await this.issueFreshLink(order.id, order.customerEmail);
    return { message: 'A fresh download link has been sent.' };
  }

  async issueFreshLink(orderId: string, _email: string): Promise<void> {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { product: true, downloads: true },
    });
    if (
      !order ||
      (order.status !== 'PAID' &&
        !(
          order.status === 'PARTIALLY_REFUNDED' && order.disputeStatus === 'won'
        )) ||
      order.needsReview ||
      !order.product?.fileKey ||
      !order.product.fileName ||
      !order.downloads[0]
    ) {
      if (order && (!order.product?.fileKey || !order.product.fileName))
        await this.prisma.order.update({
          where: { id: order.id },
          data: { needsReview: true },
        });
      return;
    }
    if (!this.jobs) throw new Error('Background job service is unavailable.');
    await this.jobs.send(
      'deliver-order',
      { orderId: order.id, force: true },
      {
        singletonKey: `resend:${order.id}:${Date.now()}`,
      },
    );
  }

  private takeRateLimit(
    bucket: Map<string, number[]>,
    key: string,
    limit: number,
  ): boolean {
    const now = Date.now();
    const existing =
      bucket.get(key)?.filter((timestamp) => timestamp > now - 3_600_000) ?? [];
    if (existing.length >= limit) return false;
    existing.push(now);
    bucket.set(key, existing);
    return true;
  }

  private async redeemFailure(tokenHash: string): Promise<never> {
    const record = await this.prisma.download.findUnique({
      where: { tokenHash },
      include: { order: true },
    });
    if (!record)
      throw new NotFoundException({
        code: 'DOWNLOAD_INVALID',
        message: 'Download link is invalid.',
      });
    if (record.expiresAt <= new Date())
      throw new ConflictException({
        code: 'DOWNLOAD_EXPIRED',
        message: 'Download link has expired.',
      });
    if (record.downloadCount >= record.maxDownloads)
      throw new HttpException(
        {
          code: 'DOWNLOAD_LIMIT_REACHED',
          message: 'Download limit has been reached.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    throw new ConflictException({
      code: 'DOWNLOAD_UNAVAILABLE',
      message: 'This purchase is not currently available for download.',
    });
  }
}
