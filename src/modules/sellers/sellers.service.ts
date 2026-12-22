import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { UsersService } from '../users/users.service.js';
import { SellersRepository } from './sellers.repository.js';
import { StripeConnectService } from './stripe-connect.service.js';

export interface SellerResponse {
  displayName: string;
  country: string | null;
  onboardingStatus: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: boolean;
  lastSyncedAt: Date | null;
}

function toResponse(seller: {
  displayName: string;
  country: string | null;
  onboardingStatus: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: boolean;
  lastSyncedAt: Date | null;
}): SellerResponse {
  return {
    displayName: seller.displayName,
    country: seller.country,
    onboardingStatus: seller.onboardingStatus,
    chargesEnabled: seller.chargesEnabled,
    payoutsEnabled: seller.payoutsEnabled,
    requirementsDue: seller.requirementsDue,
    lastSyncedAt: seller.lastSyncedAt,
  };
}

@Injectable()
export class SellersService {
  constructor(
    private readonly repository: SellersRepository,
    private readonly stripeConnect: StripeConnectService,
    private readonly users: UsersService,
  ) {}

  async becomeSeller(
    user: AuthenticatedUser,
    displayName: string,
  ): Promise<SellerResponse> {
    const seller = await this.repository.createAndPromote(user.id, displayName);
    this.users.clearCacheForClerkId(user.clerkId);
    return toResponse(seller);
  }

  async getMe(userId: string): Promise<SellerResponse> {
    const seller = await this.repository.findByUserId(userId);
    if (!seller) throw new NotFoundException('Seller profile not found.');
    return toResponse(seller);
  }

  private async requireSeller(userId: string) {
    const seller = await this.repository.findByUserId(userId);
    if (!seller) throw new NotFoundException('Seller profile not found.');
    return seller;
  }

  async createOnboardingLink(
    user: AuthenticatedUser,
    country: string,
  ): Promise<{ url: string }> {
    const seller = await this.requireSeller(user.id);
    return {
      url: await this.stripeConnect.createOnboardingLink(
        seller,
        user.email,
        country,
      ),
    };
  }

  async sync(userId: string): Promise<SellerResponse> {
    const seller = await this.requireSeller(userId);
    return toResponse(await this.stripeConnect.syncSeller(seller));
  }

  async createDashboardLink(userId: string): Promise<{ url: string }> {
    const seller = await this.requireSeller(userId);
    if (seller.onboardingStatus === 'NOT_STARTED') {
      throw new NotFoundException(
        'Start Stripe onboarding before opening the dashboard.',
      );
    }
    return { url: await this.stripeConnect.createDashboardLink(seller) };
  }

  syncByStripeAccountId(stripeAccountId: string): Promise<boolean> {
    return this.stripeConnect.syncByStripeAccountId(stripeAccountId);
  }

  claimConnectEvent(eventId: string, eventType: string): Promise<boolean> {
    return this.repository.claimEvent(eventId, eventType);
  }

  releaseConnectEvent(eventId: string): Promise<void> {
    return this.repository.releaseEvent(eventId);
  }
}
