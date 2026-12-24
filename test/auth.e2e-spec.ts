import { vi } from 'vitest';

const { verifyTokenMock, verifyWebhookMock } = vi.hoisted(() => ({
  verifyTokenMock: vi.fn(),
  verifyWebhookMock: vi.fn(),
}));

vi.mock('@clerk/backend', () => ({
  verifyToken: verifyTokenMock,
  createClerkClient: vi.fn(() => ({ users: { getUser: vi.fn() } })),
}));

vi.mock('@clerk/backend/webhooks', () => ({
  verifyWebhook: verifyWebhookMock,
}));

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
import { UsersRepository } from '../src/modules/users/users.repository.js';
import { InMemoryOrdersRepository } from './support/in-memory-orders.repository.js';

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  const users = new Map<string, any>();

  const usersRepositoryMock = {
    findByClerkId: vi.fn(async (clerkId: string) => users.get(clerkId) ?? null),
    findById: vi.fn(
      async (id: string) =>
        [...users.values()].find((u) => u.id === id) ?? null,
    ),
    create: vi.fn(async (input: any) => {
      const user = {
        id: `usr_${users.size + 1}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...input,
      };
      users.set(input.clerkId, user);
      return user;
    }),
    updateRole: vi.fn(async (id: string, role: string) => {
      const user = [...users.values()].find((u) => u.id === id);
      if (!user) return null;
      user.role = role;
      return user;
    }),
    syncProfileByClerkId: vi.fn(async (clerkId: string, data: any) => {
      const user = users.get(clerkId);
      if (!user) return null;
      Object.assign(user, data);
      return user;
    }),
    anonymizeByClerkId: vi.fn(async (clerkId: string) => {
      const user = users.get(clerkId);
      if (!user) return null;
      user.clerkId = null;
      user.email = `deleted+${user.id}@deleted.local`;
      user.name = null;
      users.delete(clerkId);
      return user;
    }),
  };

  beforeAll(async () => {
    process.env.ENABLE_LEGACY_PLAN_CHECKOUT = 'true';
    process.env.CLERK_SECRET_KEY = 'sk_test_123';
    process.env.CLERK_PUBLISHABLE_KEY = 'pk_test_123';
    process.env.CLERK_WEBHOOK_SIGNING_SECRET = 'whsec_clerk_test';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STRIPE_CLIENT)
      .useValue(null)
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: vi.fn().mockResolvedValue([1]) })
      .overrideProvider(ORDERS_REPOSITORY)
      .useValue(new InMemoryOrdersRepository())
      .overrideProvider(UsersRepository)
      .useValue(usersRepositoryMock)
      .compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app, app.get(AppConfigService));
    await app.init();
  });

  beforeEach(() => {
    users.clear();
    vi.clearAllMocks();
  });

  it('returns 401 for a protected route without a token', async () => {
    const response = await request(app.getHttpServer())
      .get('/users/me')
      .expect(401);
    expect(response.body.statusCode).toBe(401);
  });

  it('returns 200 for a protected route with a valid token', async () => {
    users.set('clerk_user_1', {
      id: 'usr_1',
      clerkId: 'clerk_user_1',
      email: 'buyer@example.com',
      name: 'Buyer',
      role: 'BUYER',
    });
    verifyTokenMock.mockResolvedValue({ sub: 'clerk_user_1' });

    const response = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', 'Bearer valid_token')
      .expect(200);

    expect(response.body).toMatchObject({
      id: 'usr_1',
      email: 'buyer@example.com',
      name: 'Buyer',
      role: 'BUYER',
    });
  });

  it('returns 403 for a role-protected route with the wrong role', async () => {
    users.set('clerk_user_2', {
      id: 'usr_2',
      clerkId: 'clerk_user_2',
      email: 'buyer2@example.com',
      name: 'Buyer2',
      role: 'BUYER',
    });
    verifyTokenMock.mockResolvedValue({ sub: 'clerk_user_2' });

    const response = await request(app.getHttpServer())
      .patch('/users/someone/role')
      .set('Authorization', 'Bearer valid_token')
      .send({ role: 'SELLER' })
      .expect(403);

    expect(response.body.statusCode).toBe(403);
  });

  it('allows public routes without a token', async () => {
    await request(app.getHttpServer()).get('/').expect(200);
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('keeps guest Stripe checkout working without a token', async () => {
    const response = await request(app.getHttpServer())
      .post('/stripe/checkout')
      .send({ planId: 'basic' })
      .expect(503); // Stripe not configured in this test fixture, but route is public/auth not blocking

    expect(response.body).toMatchObject({
      statusCode: 503,
      message: 'Stripe is not configured.',
    });
  });

  it('rejects a Clerk webhook with a bad signature', async () => {
    verifyWebhookMock.mockRejectedValue(new Error('bad signature'));

    const response = await request(app.getHttpServer())
      .post('/webhooks/clerk')
      .set('svix-id', 'msg_1')
      .set('svix-timestamp', '123')
      .set('svix-signature', 'v1,bad')
      .send({ type: 'user.created', data: { id: 'clerk_x' } })
      .expect(400);

    expect(response.body.statusCode).toBe(400);
  });

  it('accepts a valid Clerk webhook and syncs the user', async () => {
    verifyWebhookMock.mockResolvedValue({
      type: 'user.created',
      data: {
        id: 'clerk_webhook_1',
        primary_email_address_id: 'em_1',
        email_addresses: [{ id: 'em_1', email_address: 'hook@example.com' }],
        first_name: 'Hook',
        last_name: 'User',
      },
    });

    const response = await request(app.getHttpServer())
      .post('/webhooks/clerk')
      .set('svix-id', 'msg_1')
      .set('svix-timestamp', '123')
      .set('svix-signature', 'v1,good')
      .send({ any: 'payload' })
      .expect(200);

    expect(response.body).toEqual({ received: true });
    expect(usersRepositoryMock.create).toHaveBeenCalled();
  });

  afterAll(async () => {
    delete process.env.CLERK_SECRET_KEY;
    delete process.env.CLERK_PUBLISHABLE_KEY;
    delete process.env.CLERK_WEBHOOK_SIGNING_SECRET;
    await app.close();
  });
});
