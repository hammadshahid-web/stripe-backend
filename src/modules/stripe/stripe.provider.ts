import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import type { Environment } from '../../config/env.schema.js';
import { STRIPE_API_VERSION, STRIPE_CLIENT } from './stripe.constants.js';
import { E2eCheckoutStore } from './e2e-checkout.store.js';

export const stripeClientProvider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService, PinoLogger, E2eCheckoutStore],
  useFactory: (
    config: ConfigService<Environment, true>,
    logger: PinoLogger,
    e2e: E2eCheckoutStore,
  ): Stripe | null => {
    const secretKey = config.get('STRIPE_SECRET_KEY', { infer: true });
    if (config.get('E2E_MODE', { infer: true })) {
      const frontendUrl = config.getOrThrow('FRONTEND_URL', { infer: true });
      const stripe = new Stripe(secretKey ?? 'sk_test_launchkit_e2e_only', {
        apiVersion: STRIPE_API_VERSION,
        timeout: 10_000,
        maxNetworkRetries: 0,
      });
      stripe.checkout.sessions.create = (async (params) =>
        e2e.create(
          params ?? {},
          frontendUrl,
        )) as typeof stripe.checkout.sessions.create;
      stripe.checkout.sessions.retrieve = (async (id) => {
        const session = e2e.get(id);
        if (!session)
          throw new Stripe.errors.StripeInvalidRequestError({
            message: 'No such test session',
            type: 'invalid_request_error',
          });
        return session;
      }) as typeof stripe.checkout.sessions.retrieve;
      stripe.refunds.create = (async (params) =>
        ({
          id: `re_e2e_${params?.payment_intent ?? 'unknown'}`,
          object: 'refund',
          amount: params?.amount ?? 1000,
          currency: 'usd',
          status: 'succeeded',
          payment_intent: params?.payment_intent ?? null,
        }) as Stripe.Refund) as typeof stripe.refunds.create;
      return stripe;
    }
    if (!secretKey) {
      logger.warn(
        'Stripe is not configured; checkout and session lookup return 503.',
      );
      return null;
    }

    return new Stripe(secretKey, {
      apiVersion: STRIPE_API_VERSION,
      timeout: 10_000,
      maxNetworkRetries: 2,
    });
  },
};
