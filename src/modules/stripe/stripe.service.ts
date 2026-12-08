import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { isPlanId, PLANS } from '../../common/constants/plans.constant.js';
import type { Environment } from '../../config/env.schema.js';
import { STRIPE_CLIENT } from './stripe.constants.js';

export interface CheckoutSessionDisplay {
  status: Stripe.Checkout.Session.Status | null;
  paymentStatus: Stripe.Checkout.Session.PaymentStatus;
  planId: string | null;
  customerEmail: string | null;
}

@Injectable()
export class StripeService {
  private readonly frontendUrl: string;
  private readonly webhookSecret: string | undefined;

  constructor(
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    config: ConfigService<Environment, true>,
    private readonly logger: PinoLogger,
  ) {
    this.frontendUrl = config
      .getOrThrow('FRONTEND_URL', { infer: true })
      .replace(/\/$/, '');
    this.webhookSecret = config.get('STRIPE_WEBHOOK_SECRET', { infer: true });
  }

  async createCheckoutSession(
    requestedPlanId: unknown,
    requestIdempotencyKey?: string,
  ): Promise<{ url: string }> {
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

  async retrieveSession(sessionId: string): Promise<CheckoutSessionDisplay> {
    const stripe = this.requireStripe();
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const planId = session.metadata?.planId;
      return {
        status: session.status,
        paymentStatus: session.payment_status,
        planId: isPlanId(planId) ? planId : null,
        customerEmail:
          session.customer_details?.email ?? session.customer_email ?? null,
      };
    } catch (error: unknown) {
      this.logger.error(
        { ...this.errorSummary(error), sessionId },
        'Stripe Checkout Session retrieval failed',
      );
      throw new BadGatewayException('Unable to retrieve checkout status.');
    }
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
