import { vi } from 'vitest';

const { verifyTokenMock } = vi.hoisted(() => ({ verifyTokenMock: vi.fn() }));
vi.mock('@clerk/backend', () => ({
  verifyToken: verifyTokenMock,
  createClerkClient: vi.fn(() => ({ users: { getUser: vi.fn() } })),
}));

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
import { InMemoryOrdersRepository } from './support/in-memory-orders.repository.js';
import {
  STRIPE_API_VERSION,
  STRIPE_CLIENT,
} from '../src/modules/stripe/stripe.constants.js';
import { SellersRepository } from '../src/modules/sellers/sellers.repository.js';
import { UsersRepository } from '../src/modules/users/users.repository.js';

describe('Seller onboarding routes (e2e)', () => {
  let app: INestApplication<App>;
  const stripe = new Stripe('sk_test_sellers_e2e', {
    apiVersion: STRIPE_API_VERSION,
  });
  const users = new Map<
    string,
    { id: string; clerkId: string; email: string; name: string; role: string }
  >();
  const sellerRows = new Map<string, Record<string, unknown>>();
  const processed = new Set<string>();
  const stripeAccount = {
    id: 'acct_seller_test',
    configuration: {
      merchant: {
        capabilities: {
          card_payments: { status: 'active', status_details: [] },
        },
      },
      recipient: {
        capabilities: {
          stripe_balance: {
            stripe_transfers: { status: 'active', status_details: [] },
          },
        },
      },
    },
    requirements: { entries: [] },
  };
  const retrieveAccount = vi.spyOn(stripe.v2.core.accounts, 'retrieve');
  const parseNotification = vi.spyOn(stripe, 'parseEventNotification');

  const usersRepository = {
    findByClerkId: vi.fn(async (clerkId: string) => users.get(clerkId) ?? null),
    findById: vi.fn(
      async (id: string) =>
        [...users.values()].find((user) => user.id === id) ?? null,
    ),
    create: vi.fn(),
    updateRole: vi.fn(),
    syncProfileByClerkId: vi.fn(),
    anonymizeByClerkId: vi.fn(),
  };

  const sellersRepository = {
    findByUserId: vi.fn(
      async (userId: string) => sellerRows.get(userId) ?? null,
    ),
    findByStripeAccountId: vi.fn(
      async (id: string) =>
        [...sellerRows.values()].find((row) => row.stripeAccountId === id) ??
        null,
    ),
    createAndPromote: vi.fn(async (userId: string, displayName: string) => {
      const row = sellerRows.get(userId) ?? {
        id: `seller_${userId}`,
        userId,
        displayName,
        stripeAccountId: null,
        country: null,
        onboardingStatus: 'NOT_STARTED',
        chargesEnabled: false,
        payoutsEnabled: false,
        requirementsDue: false,
        disabledReason: null,
        lastSyncedAt: null,
      };
      sellerRows.set(userId, row);
      const user = [...users.values()].find((value) => value.id === userId);
      if (user?.role === 'BUYER') user.role = 'SELLER';
      return row;
    }),
    attachStripeAccount: vi.fn(
      async (sellerId: string, id: string, country: string) => {
        const row = [...sellerRows.values()].find(
          (value) => value.id === sellerId,
        );
        if (!row) throw new Error('missing seller');
        row.stripeAccountId = id;
        row.country = country;
        return row;
      },
    ),
    updateStripeStatus: vi.fn(
      async (sellerId: string, status: Record<string, unknown>) => {
        const row = [...sellerRows.values()].find(
          (value) => value.id === sellerId,
        );
        if (!row) throw new Error('missing seller');
        Object.assign(row, status, { lastSyncedAt: new Date() });
        return row;
      },
    ),
    claimEvent: vi.fn(async (id: string) => {
      if (processed.has(id)) return false;
      processed.add(id);
      return true;
    }),
    releaseEvent: vi.fn(async (id: string) => {
      processed.delete(id);
    }),
  };

  beforeAll(async () => {
    process.env.CLERK_SECRET_KEY = 'sk_test_clerk';
    process.env.CLERK_PUBLISHABLE_KEY = 'pk_test_clerk';
    process.env.STRIPE_SECRET_KEY = 'sk_test_connect';
    process.env.STRIPE_CONNECT_WEBHOOK_SECRET = 'whsec_connect_test';
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(STRIPE_CLIENT)
      .useValue(stripe)
      .overrideProvider(PrismaService)
      .useValue({ $queryRaw: vi.fn().mockResolvedValue([1]) })
      .overrideProvider(ORDERS_REPOSITORY)
      .useValue(new InMemoryOrdersRepository())
      .overrideProvider(UsersRepository)
      .useValue(usersRepository)
      .overrideProvider(SellersRepository)
      .useValue(sellersRepository)
      .compile();
    app = moduleFixture.createNestApplication({ rawBody: true });
    configureApp(app, app.get(AppConfigService));
    await app.init();
  });

  beforeEach(() => {
    users.clear();
    sellerRows.clear();
    processed.clear();
    vi.clearAllMocks();
    retrieveAccount.mockResolvedValue(stripeAccount as never);
    parseNotification.mockReturnValue({
      id: 'evt_connect_1',
      type: 'v2.core.account.updated',
      related_object: { id: 'acct_seller_test', type: 'v2.core.account' },
    } as never);
  });

  function addUser(role: string) {
    const clerkId = `clerk_${users.size + 1}`;
    const user = {
      id: `user_${users.size + 1}`,
      clerkId,
      email: `${clerkId}@example.com`,
      name: 'Seller',
      role,
    };
    users.set(clerkId, user);
    verifyTokenMock.mockResolvedValue({ sub: clerkId });
    return user;
  }

  it('requires auth and rejects a buyer reading seller status before onboarding', async () => {
    await request(app.getHttpServer()).get('/sellers/me').expect(401);
    const buyer = addUser('BUYER');
    await request(app.getHttpServer())
      .get('/sellers/me')
      .set('Authorization', 'Bearer token')
      .expect(403);
    expect(buyer.id).toBe('user_1');
  });

  it('creates a seller profile and never exposes the Stripe account id', async () => {
    const buyer = addUser('BUYER');
    const created = await request(app.getHttpServer())
      .post('/sellers')
      .set('Authorization', 'Bearer token')
      .send({ displayName: '  My Studio  ' })
      .expect(201);
    expect(created.body).toMatchObject({
      displayName: 'My Studio',
      onboardingStatus: 'NOT_STARTED',
    });
    expect(created.body).not.toHaveProperty('stripeAccountId');
    expect(buyer.role).toBe('SELLER');

    const ownProfile = await request(app.getHttpServer())
      .get('/sellers/me')
      .set('Authorization', 'Bearer token')
      .expect(200);
    expect(ownProfile.body.displayName).toBe('My Studio');
    expect(ownProfile.body).not.toHaveProperty('stripeAccountId');
  });

  it('rejects bad signatures, syncs valid thin events, and ignores duplicates and unknown accounts', async () => {
    const user = addUser('SELLER');
    sellerRows.set(user.id, {
      id: 'seller_1',
      userId: user.id,
      displayName: 'Seller',
      country: 'US',
      stripeAccountId: 'acct_seller_test',
      onboardingStatus: 'PENDING',
      chargesEnabled: false,
      payoutsEnabled: false,
      requirementsDue: true,
      lastSyncedAt: null,
    });
    parseNotification.mockImplementationOnce(() => {
      throw new Error('invalid signature');
    });
    await request(app.getHttpServer())
      .post('/stripe/webhook/connect')
      .set('stripe-signature', 'bad')
      .send('{}')
      .expect(400);

    await request(app.getHttpServer())
      .post('/stripe/webhook/connect')
      .set('stripe-signature', 'good')
      .send('{}')
      .expect(200);
    await request(app.getHttpServer())
      .post('/stripe/webhook/connect')
      .set('stripe-signature', 'good')
      .send('{}')
      .expect(200);
    expect(retrieveAccount).toHaveBeenCalledTimes(1);
    expect(sellerRows.get(user.id)).toMatchObject({
      onboardingStatus: 'COMPLETE',
      chargesEnabled: true,
      payoutsEnabled: true,
    });

    parseNotification.mockReturnValueOnce({
      id: 'evt_unknown',
      type: 'v2.core.account.updated',
      related_object: { id: 'acct_not_ours' },
    } as never);
    await request(app.getHttpServer())
      .post('/stripe/webhook/connect')
      .set('stripe-signature', 'good')
      .send('{}')
      .expect(200);
    expect(retrieveAccount).toHaveBeenCalledTimes(1);
  });

  afterAll(async () => {
    delete process.env.CLERK_SECRET_KEY;
    delete process.env.CLERK_PUBLISHABLE_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    await app.close();
  });
});
