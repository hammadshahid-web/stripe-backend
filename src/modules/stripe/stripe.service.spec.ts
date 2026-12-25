import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import Stripe from 'stripe';
import type { Environment } from '../../config/env.schema.js';
import { StripeService } from './stripe.service.js';
import type { AppConfigService } from '../../config/configuration.js';
import type { PrismaService } from '../../database/prisma.service.js';

describe('StripeService', () => {
  const createSession = vi.fn();
  const retrieveSession = vi.fn();
  const constructEvent = vi.fn();
  const logError = vi.fn();
  const findProduct = vi.fn();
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
    service = new StripeService(
      stripe,
      config,
      {
        stripe: { webhookToleranceSeconds: 300 },
        marketplace: {
          enableLegacyPlanCheckout: true,
          platformFeePercent: 15,
          platformFeeMinCents: 50,
        },
      } as AppConfigService,
      {
        product: { findFirst: findProduct },
        order: { findUnique: vi.fn() },
      } as unknown as PrismaService,
      logger,
    );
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
    findProduct.mockResolvedValue({
      id: 'product_1',
      title: 'A book',
      slug: 'a-book',
      currency: 'usd',
      priceInCents: 2_000,
      sellerId: 'seller_1',
      status: 'PUBLISHED',
      seller: {
        userId: 'seller_user',
        stripeAccountId: 'acct_test_1',
        chargesEnabled: true,
        isSuspended: false,
      },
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
      customerEmail: 'c***@example.com',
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

  it('passes the configured timestamp tolerance to Stripe webhook verification', () => {
    const rawBody = Buffer.from('{"id":"evt_old"}');
    constructEvent.mockReturnValueOnce({
      id: 'evt_old',
      type: 'checkout.session.completed',
    });
    expect(service.constructWebhookEvent(rawBody, 'sig')).toMatchObject({
      id: 'evt_old',
    });
    expect(constructEvent).toHaveBeenCalledWith(
      rawBody,
      'sig',
      'whsec_unit_test',
      300,
    );
  });

  it('builds a marketplace destination charge only from database product values', async () => {
    await expect(
      service.createMarketplaceCheckout('product_1', undefined, 'key_1'),
    ).resolves.toEqual({
      url: 'https://checkout.stripe.com/c/pay/cs_test_session',
    });
    expect(findProduct).toHaveBeenCalledWith({
      where: { id: 'product_1' },
      include: { seller: true },
    });
    const [params, options] = createSession.mock.calls.at(-1) as [
      Stripe.Checkout.SessionCreateParams,
      Stripe.RequestOptions,
    ];
    expect(params).toMatchObject({
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: 'usd',
            unit_amount: 2_000,
            product_data: { name: 'A book' },
          },
          quantity: 1,
        },
      ],
      payment_intent_data: {
        application_fee_amount: 300,
        transfer_data: { destination: 'acct_test_1' },
        metadata: {
          productId: 'product_1',
          sellerId: 'seller_1',
          priceInCents: '2000',
          platformFee: '300',
        },
      },
      metadata: {
        productId: 'product_1',
        sellerId: 'seller_1',
        priceInCents: '2000',
        platformFee: '300',
      },
      cancel_url: 'http://localhost:3000/cancel?product=a-book',
    });
    expect(params).not.toHaveProperty('payment_intent_data.on_behalf_of');
    expect(options.idempotencyKey).toBe('key_1');
  });

  it('rejects unavailable, unready, and self-owned products before contacting Stripe', async () => {
    findProduct.mockResolvedValueOnce(null);
    await expect(
      service.createMarketplaceCheckout('missing', undefined, 'key_2'),
    ).rejects.toBeInstanceOf(NotFoundException);
    findProduct.mockResolvedValueOnce({
      status: 'PUBLISHED',
      seller: {
        chargesEnabled: false,
        stripeAccountId: 'acct_test_1',
        isSuspended: false,
      },
    });
    await expect(
      service.createMarketplaceCheckout('pending', undefined, 'key_3'),
    ).rejects.toBeInstanceOf(ConflictException);
    findProduct.mockResolvedValueOnce({
      status: 'PUBLISHED',
      seller: {
        isSuspended: false,
        userId: 'buyer_1',
        chargesEnabled: true,
        stripeAccountId: 'acct_test_1',
      },
    });
    await expect(
      service.createMarketplaceCheckout(
        'own',
        { id: 'buyer_1', email: 'buyer@example.test' } as never,
        'key_4',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('returns 409 for suspended sellers even after their listing is unpublished', async () => {
    findProduct.mockResolvedValueOnce({
      status: 'DRAFT',
      seller: { isSuspended: true },
    });
    await expect(
      service.createMarketplaceCheckout('suspended', undefined, 'key_5'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(createSession).not.toHaveBeenCalled();
  });
});
