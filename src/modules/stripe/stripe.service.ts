import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { createHash, randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { PrismaService } from '../../database/prisma.service.js';
import { AppConfigService } from '../../config/configuration.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { computePlatformFee } from './platform-fee.js';
import { isPlanId, PLANS } from '../../common/constants/plans.constant.js';
import type { Environment } from '../../config/env.schema.js';
import { STRIPE_CLIENT } from './stripe.constants.js';

export interface CheckoutSessionDisplay {
  status: Stripe.Checkout.Session.Status | null;
  paymentStatus: Stripe.Checkout.Session.PaymentStatus;
  planId: string | null;
  customerEmail: string | null;
  orderStatus?: string | null;
  productTitle?: string | null;
  orderId?: string | null;
}

@Injectable()
export class StripeService {
  private readonly frontendUrl: string;
  private readonly webhookSecret: string | undefined;
  private readonly marketplaceConfig: AppConfigService['marketplace'];

  constructor(
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    config: ConfigService<Environment, true>,
    private readonly appConfig: AppConfigService,
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.frontendUrl = config
      .getOrThrow('FRONTEND_URL', { infer: true })
      .replace(/\/$/, '');
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
    this.marketplaceConfig = appConfig.marketplace;
  }

  async createCheckoutSession(
    requestedPlanId: unknown,
    requestIdempotencyKey?: string,
  ): Promise<{ url: string }> {
    if (!this.marketplaceConfig.enableLegacyPlanCheckout)
      throw new NotFoundException();
    if (!isPlanId(requestedPlanId)) {
      throw new BadRequestException(
        'planId must be one of: basic, pro, bundle.',
      );
    }
    const stripe = this.requireStripe();
    const plan = PLANS[requestedPlanId];
    const idempotencyKey = requestIdempotencyKey ?? randomUUID();

    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          line_items: [
            {
              price_data: {
                currency: 'usd',
                unit_amount: plan.amountInCents,
                product_data: { name: plan.name },
              },
              quantity: 1,
            },
          ],
          metadata: { planId: requestedPlanId },
          payment_intent_data: { metadata: { planId: requestedPlanId } },
          billing_address_collection: 'auto',
          success_url: `${this.frontendUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${this.frontendUrl}/cancel`,
        },
        { idempotencyKey },
      );

      if (!session.url) {
        this.logger.error(
          { planId: requestedPlanId },
          'Stripe returned a Checkout Session without a URL',
        );
        throw new BadGatewayException(
          'Unable to start checkout. Please try again.',
        );
      }

      return { url: session.url };
    } catch (error: unknown) {
      if (error instanceof BadGatewayException) throw error;
      this.logger.error(
        { ...this.errorSummary(error), planId: requestedPlanId },
        'Stripe Checkout Session creation failed',
      );
      throw new BadGatewayException(
        'Unable to start checkout. Please try again.',
      );
    }
  }

  async createMarketplaceCheckout(
    productId: string,
    buyer: AuthenticatedUser | undefined,
    requestIdempotencyKey: string,
  ): Promise<{ url: string }> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId },
      include: { seller: true },
    });
    if (!product)
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product is unavailable.',
      });
    if (product.seller.isSuspended)
      throw new ConflictException({
        code: 'SELLER_SUSPENDED',
        message: 'This seller is temporarily unable to accept new orders.',
      });
    if (product.status !== 'PUBLISHED')
      throw new NotFoundException({
        code: 'PRODUCT_NOT_FOUND',
        message: 'Product is unavailable.',
      });
    if (!product.seller.chargesEnabled || !product.seller.stripeAccountId) {
      throw new ConflictException({
        code: 'SELLER_NOT_READY',
        message: 'Seller cannot accept payments.',
      });
    }
    if (buyer?.id === product.seller.userId) {
      throw new BadRequestException({
        code: 'OWN_PRODUCT',
        message: 'You cannot purchase your own product.',
      });
    }
    const fee = computePlatformFee(
      product.priceInCents,
      this.marketplaceConfig,
    );
    const stripe = this.requireStripe();
    const metadata: Stripe.MetadataParam = {
      productId: product.id,
      sellerId: product.sellerId,
      priceInCents: String(product.priceInCents),
      platformFee: String(fee.platformFee),
      productTitle: product.title,
      currency: product.currency,
      ...(buyer ? { buyerUserId: buyer.id } : {}),
    };
    try {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          line_items: [
            {
              price_data: {
                currency: product.currency,
                unit_amount: product.priceInCents,
                product_data: { name: product.title },
              },
              quantity: 1,
            },
          ],
          payment_intent_data: {
            application_fee_amount: fee.platformFee,
            transfer_data: { destination: product.seller.stripeAccountId },
            metadata,
          },
          metadata,
          ...(buyer ? { customer_email: buyer.email } : {}),
          expires_at: Math.floor(Date.now() / 1_000) + 30 * 60,
          success_url: `${this.frontendUrl}/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${this.frontendUrl}/cancel?product=${encodeURIComponent(product.slug)}`,
        },
        { idempotencyKey: requestIdempotencyKey },
      );
      if (!session.url)
        throw new BadGatewayException(
          'Unable to start checkout. Please try again.',
        );
      return { url: session.url };
    } catch (error: unknown) {
      if (error instanceof BadGatewayException) throw error;
      this.logger.error(
        { ...this.errorSummary(error), productId },
        'Marketplace Checkout Session creation failed',
      );
      throw new BadGatewayException(
        'Unable to start checkout. Please try again.',
      );
    }
  }

  async retrieveSession(sessionId: string): Promise<CheckoutSessionDisplay> {
    const stripe = this.requireStripe();
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const planId = session.metadata?.planId;
      if (session.metadata?.productId) {
        const order = await this.prisma.order.findUnique({
          where: { checkoutSessionId: session.id },
        });
        const email =
          session.customer_details?.email ??
          session.customer_email ??
          order?.customerEmail ??
          null;
        return {
          status: session.status,
          paymentStatus: session.payment_status,
          planId: null,
          customerEmail: this.maskEmail(email),
          orderStatus: order?.status ?? null,
          productTitle: order?.productTitle ?? null,
          orderId: order?.id ?? null,
        };
      }
      return {
        status: session.status,
        paymentStatus: session.payment_status,
        planId: isPlanId(planId) ? planId : null,
        customerEmail: this.maskEmail(
          session.customer_details?.email ?? session.customer_email ?? null,
        ),
      };
    } catch (error: unknown) {
      this.logger.error(
        {
          ...this.errorSummary(error),
          sessionIdHash: createHash('sha256')
            .update(sessionId)
            .digest('hex')
            .slice(0, 12),
        },
        'Stripe Checkout Session retrieval failed',
      );
      throw new BadGatewayException('Unable to retrieve checkout status.');
    }
  }

  async listCheckoutSessions(input: {
    createdAfter: number;
    startingAfter?: string;
  }) {
    const stripe = this.requireStripe();
    return stripe.checkout.sessions.list({
      created: { gte: input.createdAfter },
      limit: 100,
      ...(input.startingAfter ? { starting_after: input.startingAfter } : {}),
    });
  }

  private maskEmail(email: string | null): string | null {
    if (!email) return null;
    const [local, domain] = email.split('@');
    if (!local || !domain) return null;
    return `${local[0]}***@${domain}`;
  }

  constructWebhookEvent(rawBody: Buffer, signature: string): Stripe.Event {
    const stripe = this.requireStripe();
    if (!this.webhookSecret) {
      throw new ServiceUnavailableException('Stripe is not configured.');
    }

    try {
      return stripe.webhooks.constructEvent(
        rawBody,
        signature,
        this.webhookSecret,
        this.appConfig.stripe.webhookToleranceSeconds,
      );
    } catch {
      this.logger.warn('Stripe webhook signature verification failed');
      throw new BadRequestException('Invalid Stripe webhook signature.');
    }
  }

  private requireStripe(): Stripe {
    if (!this.stripe) {
      throw new ServiceUnavailableException('Stripe is not configured.');
    }
    return this.stripe;
  }

  private errorSummary(error: unknown): Record<string, string | number | null> {
    if (error instanceof Stripe.errors.StripeError) {
      return {
        stripeErrorType: error.type,
        stripeErrorCode: error.code ?? null,
        stripeStatusCode: error.statusCode ?? null,
        stripeRequestId: error.requestId ?? null,
      };
    }
    return {
      errorType: error instanceof Error ? error.name : 'UnknownError',
    };
  }
}
