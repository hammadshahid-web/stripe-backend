import { Module } from '@nestjs/common';
import { stripeClientProvider } from './stripe.provider.js';
import { STRIPE_CLIENT } from './stripe.constants.js';

@Module({ providers: [stripeClientProvider], exports: [STRIPE_CLIENT] })
export class StripeCoreModule {}
