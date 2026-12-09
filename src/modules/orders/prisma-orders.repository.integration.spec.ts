import { execSync } from 'node:child_process';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaOrdersRepository } from './prisma-orders.repository.js';
import type { Order } from './order.types.js';
import type { PrismaService } from '../../database/prisma.service.js';

const testDatabaseUrl = process.env.DATABASE_URL_TEST;
const describeIntegration = testDatabaseUrl ? describe : describe.skip;

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'cs_test_integration_1',
    planId: 'basic',
    customerEmail: 'buyer@example.com',
    amountTotal: 2900,
    currency: 'usd',
    status: 'paid',
    paymentIntentId: 'pi_test_integration_1',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    deliveredAt: null,
    ...overrides,
  };
}

describeIntegration('PrismaOrdersRepository (integration)', () => {
  let prisma: PrismaClient;
  let repository: PrismaOrdersRepository;

  beforeAll(async () => {
    execSync('npx prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: testDatabaseUrl },
      stdio: 'pipe',
    });

    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: testDatabaseUrl! }),
    });
    await prisma.$connect();
    repository = new PrismaOrdersRepository(prisma as unknown as PrismaService);
  }, 30_000);

  beforeEach(async () => {
    await prisma.download.deleteMany();
    await prisma.order.deleteMany();
    await prisma.processedEvent.deleteMany();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('creates an order', async () => {
    await repository.saveOrder(makeOrder());

    const found = await repository.findById('cs_test_integration_1');
    expect(found).toMatchObject({
      id: 'cs_test_integration_1',
      planId: 'basic',
      customerEmail: 'buyer@example.com',
      amountTotal: 2900,
      currency: 'usd',
      status: 'paid',
      paymentIntentId: 'pi_test_integration_1',
      deliveredAt: null,
    });
  });

  it('rejects a duplicate event id atomically', async () => {
    const order = makeOrder({ id: 'cs_test_dup_seq' });

    const first = await repository.fulfillOnce(
      order,
      'evt_dup_seq_1',
      'checkout.session.completed',
    );
    const second = await repository.fulfillOnce(
      order,
      'evt_dup_seq_1',
      'checkout.session.completed',
    );

    expect(first.eventInserted).toBe(true);
    expect(second.eventInserted).toBe(false);
    expect(
      await prisma.order.count({ where: { checkoutSessionId: order.id } }),
    ).toBe(1);
    expect(
      await prisma.processedEvent.count({
        where: { stripeEventId: 'evt_dup_seq_1' },
      }),
    ).toBe(1);
  });

  it('concurrent duplicate events produce exactly one order', async () => {
    const order = makeOrder({
      id: 'cs_test_concurrent',
      paymentIntentId: 'pi_concurrent',
    });

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        repository.fulfillOnce(
          order,
          'evt_concurrent_1',
          'checkout.session.completed',
        ),
      ),
    );

    expect(results.filter((result) => result.eventInserted)).toHaveLength(1);
    expect(
      await prisma.order.count({ where: { checkoutSessionId: order.id } }),
    ).toBe(1);
    expect(
      await prisma.processedEvent.count({
        where: { stripeEventId: 'evt_concurrent_1' },
      }),
    ).toBe(1);
  });

  it('updates status on refund', async () => {
    await repository.saveOrder(makeOrder({ status: 'paid' }));

    const result = await repository.markRefundedOnce(
      'pi_test_integration_1',
      'evt_refund_1',
      'charge.refunded',
    );

    expect(result).toEqual({ eventInserted: true, orderUpdated: true });
    const found = await repository.findById('cs_test_integration_1');
    expect(found?.status).toBe('refunded');
  });

  it('guards deliveredAt so delivery is not repeated', async () => {
    const order = makeOrder({ id: 'cs_test_delivery_guard' });

    const first = await repository.fulfillOnce(
      order,
      'evt_delivery_1',
      'checkout.session.completed',
    );
    expect(first.shouldDeliver).toBe(true);

    const marked = await repository.markDelivered(order.id);
    expect(marked).toBe(true);

    // Simulate a retry after the event was recorded but delivery was already completed.
    const second = await repository.fulfillOnce(
      order,
      'evt_delivery_2',
      'checkout.session.completed',
    );
    expect(second.shouldDeliver).toBe(false);

    const stored = await prisma.order.findUnique({
      where: { checkoutSessionId: order.id },
    });
    expect(stored?.deliveredAt).not.toBeNull();

    // markDelivered is idempotent.
    const markedAgain = await repository.markDelivered(order.id);
    expect(markedAgain).toBe(false);
  });
});

if (!testDatabaseUrl) {
  // Integration tests are intentionally skipped unless a real Postgres test DB is configured.
  console.warn(
    'Skipping PrismaOrdersRepository integration tests: DATABASE_URL_TEST is not set.',
  );
}
