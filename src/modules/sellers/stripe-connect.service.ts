import {
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import { AppConfigService } from '../../config/configuration.js';
import {
  STRIPE_CLIENT,
  STRIPE_CONNECT_API_VERSION,
} from '../stripe/stripe.constants.js';
import { SellersRepository } from './sellers.repository.js';
import type { Seller } from '../../generated/prisma/client.js';
import { Inject } from '@nestjs/common';
import { deriveSellerStatus } from './seller-status.js';

@Injectable()
export class StripeConnectService {
  private readonly frontendUrl: string;

  constructor(
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    private readonly config: AppConfigService,
    private readonly sellers: SellersRepository,
    private readonly logger: PinoLogger,
  ) {
    this.frontendUrl = config.values.cors.frontendUrl.replace(/\/$/, '');
  }

  private client(): Stripe {
    if (!this.stripe) {
      throw new ServiceUnavailableException('Stripe is not configured.');
    }
    return this.stripe;
  }

  private logStripeFailure(operation: string, error: unknown): void {
    const value =
      typeof error === 'object' && error !== null
        ? (error as Record<string, unknown>)
        : {};
    this.logger.error(
      {
        operation,
        stripeErrorType:
          typeof value.type === 'string' ? value.type : undefined,
        stripeErrorCode:
          typeof value.code === 'string' ? value.code : undefined,
        stripeErrorParam:
          typeof value.param === 'string' ? value.param : undefined,
        stripeStatusCode:
          typeof value.statusCode === 'number' ? value.statusCode : undefined,
        stripeRequestId:
          typeof value.requestId === 'string' ? value.requestId : undefined,
      },
      'Stripe Connect API request failed',
    );
  }

  private unsupportedMerchantCountry(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) return null;
    const message = (error as Record<string, unknown>).message;
    if (typeof message !== 'string') return null;
    const match = message.match(
      /configuration\.merchant is currently unavailable in ([A-Z]{2}) for your platform/i,
    );
    return match?.[1]?.toUpperCase() ?? null;
  }

  async createOnboardingLink(
    seller: Seller,
    email: string,
    country: string,
  ): Promise<string> {
    if (this.config.app?.e2eMode) {
      let accountId = seller.stripeAccountId;
      if (!accountId) {
        accountId = `acct_e2e_${seller.id}`;
        await this.sellers.attachStripeAccount(seller.id, accountId, country);
      }
      return `${this.frontendUrl}/e2e-test/connect/onboarding?account=${encodeURIComponent(accountId)}`;
    }
    const stripe = this.client();
    let accountId = seller.stripeAccountId;
    if (!accountId) {
      let account: Stripe.V2.Core.Account;
      try {
        account = await stripe.v2.core.accounts.create(
          {
            contact_email: email,
            display_name: seller.displayName,
            identity: { country },
            dashboard: 'express',
            defaults: {
              responsibilities: {
                fees_collector: 'application',
                losses_collector: 'application',
              },
            },
            configuration: {
              merchant: {
                capabilities: { card_payments: { requested: true } },
              },
              recipient: {
                capabilities: {
                  stripe_balance: { stripe_transfers: { requested: true } },
                },
              },
            },
            include: [
              'configuration.merchant',
              'configuration.recipient',
              'requirements',
            ],
          },
          {
            idempotencyKey: `seller:${seller.id}:connect-account:v1`,
            apiVersion: STRIPE_CONNECT_API_VERSION,
          },
        );
      } catch (error: unknown) {
        this.logStripeFailure('accounts.create', error);
        const unsupportedCountry = this.unsupportedMerchantCountry(error);
        if (unsupportedCountry) {
          throw new UnprocessableEntityException(
            `Stripe seller onboarding is not available for businesses in ${unsupportedCountry}. Use the seller’s actual business country; Stripe Connect must support that country for this platform.`,
          );
        }
        throw error;
      }
      accountId = account.id;
      await this.sellers.attachStripeAccount(seller.id, accountId, country);
    }

    let link: Stripe.V2.Core.AccountLink;
    try {
      link = await stripe.v2.core.accountLinks.create(
        {
          account: accountId,
          use_case: {
            type: 'account_onboarding',
            account_onboarding: {
              collection_options: { fields: 'currently_due' },
              refresh_url: `${this.frontendUrl}/dashboard/seller/onboarding/refresh`,
              return_url: `${this.frontendUrl}/dashboard/seller/onboarding/return`,
            },
          },
        },
        { apiVersion: STRIPE_CONNECT_API_VERSION },
      );
    } catch (error: unknown) {
      this.logStripeFailure('accountLinks.create', error);
      throw error;
    }
    return link.url;
  }

  async createDashboardLink(seller: Seller): Promise<string> {
    if (this.config.app?.e2eMode) {
      return `${this.frontendUrl}/e2e-test/connect/dashboard?account=${encodeURIComponent(seller.stripeAccountId ?? 'unlinked')}`;
    }
    if (!seller.stripeAccountId) {
      throw new ConflictException(
        'Complete Stripe onboarding before opening the dashboard.',
      );
    }
    const link = await this.client().v2.core.accountLinks.create(
      {
        account: seller.stripeAccountId,
        use_case: {
          type: 'account_dashboard',
          account_dashboard: {
            refresh_url: `${this.frontendUrl}/dashboard/seller/onboarding/refresh`,
          },
        },
      },
      { apiVersion: STRIPE_CONNECT_API_VERSION },
    );
    return link.url;
  }

  async syncSeller(seller: Seller): Promise<Seller> {
    if (this.config.app?.e2eMode) return seller;
    if (!seller.stripeAccountId) return seller;
    const account = await this.client().v2.core.accounts.retrieve(
      seller.stripeAccountId,
      {
        include: [
          'configuration.merchant',
          'configuration.recipient',
          'requirements',
        ],
      },
      { apiVersion: STRIPE_CONNECT_API_VERSION },
    );
    const derived = deriveSellerStatus(account);
    if (derived.warning)
      this.logger.warn({ sellerId: seller.id }, derived.warning);
    return this.sellers.updateStripeStatus(seller.id, derived);
  }

  async syncByStripeAccountId(stripeAccountId: string): Promise<boolean> {
    const seller = await this.sellers.findByStripeAccountId(stripeAccountId);
    if (!seller) return false;
    await this.syncSeller(seller);
    return true;
  }

  parseEventNotification(
    rawBody: Buffer,
    signature: string,
  ): Stripe.V2.Core.EventNotification {
    const secret = this.config.values.stripe.connectWebhookSecret;
    if (!secret) {
      throw new ServiceUnavailableException(
        'Stripe Connect webhook is not configured.',
      );
    }
    return this.client().parseEventNotification(
      rawBody,
      signature,
      secret,
      this.config.stripe.webhookToleranceSeconds,
    );
  }
}
