import type Stripe from 'stripe';

export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');
export const STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-11-18.endive';
