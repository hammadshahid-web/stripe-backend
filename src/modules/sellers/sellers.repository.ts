import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type {
  OnboardingStatus,
  Seller,
} from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { DerivedSellerStatus } from './seller-status.js';

@Injectable()
export class SellersRepository {
  constructor(private readonly prisma: PrismaService) {}

  findByUserId(userId: string): Promise<Seller | null> {
    return this.prisma.seller.findUnique({ where: { userId } });
  }

  findByStripeAccountId(stripeAccountId: string): Promise<Seller | null> {
    return this.prisma.seller.findUnique({ where: { stripeAccountId } });
  }

  async createAndPromote(userId: string, displayName: string): Promise<Seller> {
    return this.prisma.$transaction(async (tx) => {
      const seller = await tx.seller.upsert({
        where: { userId },
        create: { userId, displayName },
        update: {},
      });
      await tx.user.updateMany({
        where: { id: userId, role: 'BUYER' },
        data: { role: 'SELLER' },
      });
      return seller;
    });
  }

  async attachStripeAccount(
    sellerId: string,
    stripeAccountId: string,
    country: string,
  ): Promise<Seller> {
    return this.prisma.seller.update({
      where: { id: sellerId },
      data: { stripeAccountId, country },
    });
  }

  async updateStripeStatus(
    sellerId: string,
    status: DerivedSellerStatus,
  ): Promise<Seller> {
    return this.prisma.seller.update({
      where: { id: sellerId },
      data: {
        onboardingStatus: status.onboardingStatus as OnboardingStatus,
        chargesEnabled: status.chargesEnabled,
        payoutsEnabled: status.payoutsEnabled,
        requirementsDue: status.requirementsDue,
        disabledReason: status.disabledReason,
        lastSyncedAt: new Date(),
      },
    });
  }

  async claimEvent(eventId: string, eventType: string): Promise<boolean> {
    try {
      await this.prisma.processedEvent.create({
        data: { stripeEventId: eventId, type: eventType },
      });
      return true;
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        return false;
      throw error;
    }
  }

  async releaseEvent(eventId: string): Promise<void> {
    await this.prisma.processedEvent.deleteMany({
      where: { stripeEventId: eventId },
    });
  }
}
