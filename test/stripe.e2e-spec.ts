import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import Stripe from 'stripe';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AppConfigService } from '../src/config/configuration.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { ORDERS_REPOSITORY } from '../src/modules/orders/orders.constants.js';
import {
  STRIPE_API_VERSION,
  STRIPE_CLIENT,
} from '../src/modules/stripe/stripe.constants.js';
import { InMemoryOrdersRepository } from './support/in-memory-orders.repository.js';

const webhookSecret = 'whsec_e2e_test_secret';
const stripeClient = new Stripe('sk_test_e2e_only', {
  apiVersion: STRIPE_API_VERSION,
});
const checkoutUrl = 'https://checkout.stripe.com/c/pay/cs_test_e2e';
const checkoutSession = {
  id: 'cs_test_e2e',
  object: 'checkout.session',
  url: checkoutUrl,
  status: 'complete',
  payment_status: 'paid',
  metadata: { planId: 'pro' },
  customer_details: { email: 'buyer@example.com' },
  customer_email: null,
} as unknown as Stripe.Response<Stripe.Checkout.Session>;
const prismaMock = {
  $queryRaw: vi.fn().mockResolvedValue([1]),
  product: {
    findFirst: vi.fn().mockResolvedValue({
      id: 'product_e2e',
      title: 'Test PDF',
      slug: 'test-pdf',
      status: 'PUBLISHED',
      currency: 'usd',
      priceInCents: 2_000,
      sellerId: 'seller_e2e',
      seller: {
        userId: 'seller_user',
        stripeAccountId: 'acct_e2e',
        chargesEnabled: true,
      },
    }),
  },
  order: { findUnique: vi.fn().mockResolvedValue(null) },
};

describe('Stripe endpoints (e2e)', () => {
  let app: INestApplication<App>;
  const createSession = vi.spyOn(stripeClient.checkout.sessions, 'create');
  const retrieveSession = vi.spyOn(stripeClient.checkout.sessions, 'retrieve');

  beforeAll(async () => {
    process.env.ENABLE_LEGACY_PLAN_CHECKOUT = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STRIPE_CLIENT)
      .useValue(stripeClient)
      .overrideProvider(PrismaService)
      .useValue(prismaMock)
      .overrideProvider(ORDERS_REPOSITORY)
      .useValue(new InMemoryOrdersRepository())
      .compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app, app.get(AppConfigService));
    await app.init();
  });

  beforeEach(() => {
    createSession.mockReset().mockResolvedValue(checkoutSession);
    retrieveSession.mockReset().mockResolvedValue(checkoutSession);
  });

  it('rejects missing and invalid plan ids', async () => {
    await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({})
      .expect(400);
    await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'enterprise' })
      .expect(400);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('returns only a Checkout URL for a valid plan', async () => {
    const response = await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'pro' })
      .expect(201);

    expect(response.body).toEqual({ url: checkoutUrl });
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession.mock.calls[0]?.[0]).toMatchObject({
      metadata: { planId: 'pro' },
      payment_intent_data: { metadata: { planId: 'pro' } },
    });
  });

  it('creates guest marketplace checkout from the stored product data and rejects tampered fields', async () => {
    const response = await request(app.getHttpServer())
      .post('/checkout')
      .send({ productId: 'product_e2e', priceInCents: 1, sellerId: 'attacker' })
      .expect(400);
    expect(response.body.statusCode).toBe(400);
    expect(createSession).not.toHaveBeenCalled();

    const checkout = await request(app.getHttpServer())
      .post('/checkout')
      .send({ productId: 'product_e2e' })
      .expect(201);
    expect(checkout.body).toEqual({ url: checkoutUrl });
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession.mock.calls[0]?.[0]).toMatchObject({
      line_items: [
        {
          price_data: {
            unit_amount: 2_000,
            product_data: { name: 'Test PDF' },
          },
          quantity: 1,
        },
      ],
      payment_intent_data: {
        application_fee_amount: 300,
        transfer_data: { destination: 'acct_e2e' },
      },
    });
  });

  it('treats an invalid optional Clerk bearer token as guest checkout', async () => {
    await request(app.getHttpServer())
      .post('/checkout')
      .set('Authorization', 'Bearer deliberately-invalid-token')
      .send({ productId: 'product_e2e' })
      .expect(201);
    expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty(
      'customer_email',
    );
  });

  it('rejects a checkout session id without the cs_ prefix', async () => {
    await request(app.getHttpServer())
      .get('/stripe/session/pi_invalid')
      .expect(400);
    expect(retrieveSession).not.toHaveBeenCalled();
  });

  it('returns only safe display fields for a Checkout Session', async () => {
    const response = await request(app.getHttpServer())
      .get('/stripe/session/cs_test_e2e')
      .expect(200);

    expect(response.body).toEqual({
      status: 'complete',
      paymentStatus: 'paid',
      planId: 'pro',
      customerEmail: 'b***@example.com',
    });
  });

  it('rejects a bad webhook signature and missing signature', async () => {
    const payload = JSON.stringify({
      id: 'evt_bad_signature',
      object: 'event',
      type: 'customer.created',
      data: { object: { id: 'cus_test', object: 'customer' } },
    });

    await request(app.getHttpServer())
      .post('/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', 'invalid')
      .send(payload)
      .expect(400);

    await request(app.getHttpServer())
      .post('/stripe/webhook')
      .set('Content-Type', 'application/json')
      .send(payload)
      .expect(400);
  });

  it('accepts a correctly signed webhook payload', async () => {
    const payload = JSON.stringify({
      id: 'evt_valid_signature',
      object: 'event',
      api_version: STRIPE_API_VERSION,
      created: Math.floor(Date.now() / 1_000),
      data: { object: { id: 'cus_test', object: 'customer' } },
      livemode: false,
      pending_webhooks: 1,
      request: { id: null, idempotency_key: null },
      type: 'customer.created',
    });
    const signature = stripeClient.webhooks.generateTestHeaderString({
      payload,
      secret: webhookSecret,
    });

    const response = await request(app.getHttpServer())
      .post('/stripe/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature)
      .send(payload)
      .expect(200);

    expect(response.body).toEqual({ received: true });
  });

  afterAll(async () => {
    await app.close();
  });
});
