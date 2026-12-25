import { Module } from '@nestjs/common';
import { stripeClientProvider } from './stripe.provider.js';
import { STRIPE_CLIENT } from './stripe.constants.js';
import { E2eCheckoutStore } from './e2e-checkout.store.js';

@Module({
  providers: [E2eCheckoutStore, stripeClientProvider],
  exports: [STRIPE_CLIENT, E2eCheckoutStore],
})
export class StripeCoreModule {}
