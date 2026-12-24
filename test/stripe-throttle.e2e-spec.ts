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

describe('Stripe checkout throttle (e2e)', () => {
  let app: INestApplication<App>;
  const stripeClient = new Stripe('sk_test_throttle_only', {
    apiVersion: STRIPE_API_VERSION,
  });

  beforeAll(async () => {
    process.env.ENABLE_LEGACY_PLAN_CHECKOUT = 'true';
    vi.spyOn(stripeClient.checkout.sessions, 'create').mockResolvedValue({
      id: 'cs_test_throttle',
      object: 'checkout.session',
      url: 'https://checkout.stripe.com/c/pay/cs_test_throttle',
    } as unknown as Stripe.Response<Stripe.Checkout.Session>);

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STRIPE_CLIENT)
      .useValue(stripeClient)
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: vi.fn().mockResolvedValue([1]) })
      .overrideProvider(ORDERS_REPOSITORY)
      .useValue(new InMemoryOrdersRepository())
      .compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app, app.get(AppConfigService));
    await app.init();
  });

  it('allows ten checkout requests and rejects the next one', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await request(app.getHttpServer())
        .post('/stripe/checkout')
        .send({ planId: 'basic' })
        .expect(201);
    }

    await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'basic' })
      .expect(429);
  });

  afterAll(async () => {
    await app.close();
  });
});
