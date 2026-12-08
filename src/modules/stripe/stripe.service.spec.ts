import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import type { Environment } from '../../config/env.schema.js';
import { StripeService } from './stripe.service.js';

describe('StripeService', () => {
  const createSession = vi.fn();
  const retrieveSession = vi.fn();
  const constructEvent = vi.fn();
  const logError = vi.fn();
  const stripe = {
    checkout: {
      sessions: { create: createSession, retrieve: retrieveSession },
    },
    webhooks: { constructEvent },
  } as unknown as Stripe;
  const logger = {
    error: logError,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  } as unknown as PinoLogger;
  const config = {
    get: vi.fn((key: string) =>
      key === 'STRIPE_WEBHOOK_SECRET' ? 'whsec_unit_test' : undefined,
    ),
    getOrThrow: vi.fn(() => 'http://localhost:3000'),
  } as unknown as ConfigService<Environment, true>;
  let service: StripeService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new StripeService(stripe, config, logger);
    createSession.mockResolvedValue({
      id: 'cs_test_session',
      url: 'https://checkout.stripe.com/c/pay/cs_test_session',
    });
    retrieveSession.mockResolvedValue({
      id: 'cs_test_session',
      status: 'complete',
      payment_status: 'paid',
      metadata: { planId: 'pro' },
      customer_details: { email: 'customer@example.com' },
      customer_email: null,
    });
  });

  it('builds a pro Checkout Session from server-owned plans and returns its URL', async () => {
    await expect(
      service.createCheckoutSession('pro', 'request-key-1'),
    ).resolves.toEqual({
      url: 'https://checkout.stripe.com/c/pay/cs_test_session',
    });

    const [params, requestOptions] = createSession.mock.calls[0] as [
      Stripe.Checkout.SessionCreateParams,
      Stripe.RequestOptions,
    ];
    expect(params).toMatchObject({
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 5_900,
            product_data: { name: 'LaunchKit Pro' },
          },
          quantity: 1,
        },
      ],
      metadata: { planId: 'pro' },
      payment_intent_data: { metadata: { planId: 'pro' } },
      billing_address_collection: 'auto',
      success_url:
        'http://localhost:3000/success?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: 'http://localhost:3000/cancel',
    });
    expect(requestOptions.idempotencyKey).toBe('request-key-1');
  });

  it('rejects unknown plans without calling Stripe', async () => {
    await expect(
      service.createCheckoutSession('enterprise'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('returns only the approved display fields for a session', async () => {
    await expect(service.retrieveSession('cs_test_session')).resolves.toEqual({
      status: 'complete',
      paymentStatus: 'paid',
      planId: 'pro',
      customerEmail: 'customer@example.com',
    });
  });

  it('returns a generic 502 when Stripe fails', async () => {
    createSession.mockRejectedValueOnce(new Error('private Stripe detail'));
    const request = service.createCheckoutSession('basic');
    await expect(request).rejects.toBeInstanceOf(BadGatewayException);
    await expect(request).rejects.toThrow(
      'Unable to start checkout. Please try again.',
    );
    expect(logError).toHaveBeenCalled();
  });
});
