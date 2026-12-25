import { Test, type TestingModule } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AppConfigService } from '../src/config/configuration.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { ORDERS_REPOSITORY } from '../src/modules/orders/orders.constants.js';
import { STRIPE_CLIENT } from '../src/modules/stripe/stripe.constants.js';
import { InMemoryOrdersRepository } from './support/in-memory-orders.repository.js';

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    process.env.ENABLE_LEGACY_PLAN_CHECKOUT = 'true';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STRIPE_CLIENT)
      .useValue(null)
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: vi.fn().mockResolvedValue([1]) })
      .overrideProvider(ORDERS_REPOSITORY)
      .useValue(new InMemoryOrdersRepository())
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app, app.get(AppConfigService));
    await app.init();
  });

  it('keeps GET / available', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('returns a healthy status, uptime, and heap check from GET /health', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .expect(200);

    expect(response.body.status).toBe('ok');
    expect(response.body.uptime).toEqual(expect.any(Number));
    expect(response.body.info.memory_heap.status).toBe('up');
    expect(response.body.info.database.status).toBe('up');
    expect(response.body.info.jobs.status).toBe('up');
  });

  it('returns the standard error shape for an unknown route', async () => {
    const response = await request(app.getHttpServer())
      .get('/missing-route')
      .expect(404);

    expect(response.body).toEqual({
      statusCode: 404,
      message: 'Cannot GET /missing-route',
      error: 'Not Found',
      path: '/missing-route',
      timestamp: expect.any(String),
    });
  });

  it('validates checkout plan ids before attempting to contact Stripe', async () => {
    const response = await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'enterprise' })
      .expect(400);

    expect(response.body.statusCode).toBe(400);
    expect(response.body.path).toBe('/stripe/checkout');
    expect(response.body.timestamp).toEqual(expect.any(String));
  });

  it('returns a clear service-unavailable error when Stripe is not configured', async () => {
    const response = await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'basic' })
      .expect(503);

    expect(response.body).toMatchObject({
      statusCode: 503,
      message: 'Stripe is not configured.',
      path: '/stripe/checkout',
    });
  });

  it('allows the configured frontend origin through CORS', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://localhost:3000')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
  });

  it('does not allow an unrelated origin through CORS', async () => {
    const response = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'https://untrusted.example')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  afterAll(async () => {
    await app.close();
  });
});
