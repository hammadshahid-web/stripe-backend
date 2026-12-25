import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';

@Injectable()
export class SellerAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(page = 1, pageSize = 25) {
    if (!Number.isInteger(page) || page < 1 || page > 100_000)
      throw new BadRequestException('page must be a positive integer.');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new BadRequestException('pageSize must be between 1 and 100.');
    const [items, total] = await Promise.all([
      this.prisma.seller.findMany({
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          displayName: true,
          country: true,
          onboardingStatus: true,
          chargesEnabled: true,
          payoutsEnabled: true,
          isSuspended: true,
          suspensionReason: true,
          createdAt: true,
          user: { select: { email: true } },
          _count: { select: { products: true, orders: true } },
        },
      }),
      this.prisma.seller.count(),
    ]);
    return { items, total, page, pageSize };
  }

  async suspend(
    sellerId: string,
    admin: AuthenticatedUser,
    reason: string,
    ip?: string,
  ) {
    const cleanReason = reason.trim();
    if (cleanReason.length < 10 || cleanReason.length > 500)
      throw new BadRequestException(
        'Reason must be between 10 and 500 characters.',
      );
    const seller = await this.prisma.seller.findUnique({
      where: { id: sellerId },
    });
    if (!seller) throw new NotFoundException('Seller not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.seller.update({
        where: { id: sellerId },
        data: {
          isSuspended: true,
          suspendedAt: new Date(),
          suspensionReason: cleanReason,
        },
      });
      await tx.product.updateMany({
        where: { sellerId, status: 'PUBLISHED' },
        data: { status: 'DRAFT', publishedAt: null },
      });
    });
    await this.audit.record({
      actorUserId: admin.id,
      action: 'seller.suspended',
      entityType: 'seller',
      entityId: sellerId,
      metadata: { reason: cleanReason },
      ip,
    });
    return { suspended: true };
  }

  async unsuspend(
    sellerId: string,
    admin: AuthenticatedUser,
    reason: string,
    ip?: string,
  ) {
    const cleanReason = reason.trim();
    if (cleanReason.length < 10 || cleanReason.length > 500)
      throw new BadRequestException(
        'Reason must be between 10 and 500 characters.',
      );
    const seller = await this.prisma.seller.updateMany({
      where: { id: sellerId },
      data: { isSuspended: false, suspendedAt: null, suspensionReason: null },
    });
    if (!seller.count) throw new NotFoundException('Seller not found.');
    await this.audit.record({
      actorUserId: admin.id,
      action: 'seller.unsuspended',
      entityType: 'seller',
      entityId: sellerId,
      metadata: { reason: cleanReason },
      ip,
    });
    return { suspended: false };
  }
}
