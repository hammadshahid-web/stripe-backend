import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import type { Environment } from '../../config/env.schema.js';
import { STRIPE_API_VERSION, STRIPE_CLIENT } from './stripe.constants.js';

export const stripeClientProvider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService, PinoLogger],
  useFactory: (
    config: ConfigService<Environment, true>,
    logger: PinoLogger,
  ): Stripe | null => {
    const secretKey = config.get('STRIPE_SECRET_KEY', { infer: true });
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
