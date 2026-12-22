import type Stripe from 'stripe';

export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');
export const STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-11-18.endive';

// Accounts v2 Connect calls use the current API version per request. Existing
// checkout and snapshot webhook behavior stays on STRIPE_API_VERSION.
export const STRIPE_CONNECT_API_VERSION = '2026-12-16.endive';
