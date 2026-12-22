import type { Seller } from '../../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { SellersService } from './sellers.service.js';
import { StripeConnectService } from './stripe-connect.service.js';

const seller = {
  id: 'seller_1',
  userId: 'user_1',
  displayName: 'My Studio',
  country: null,
  stripeAccountId: null,
  onboardingStatus: 'NOT_STARTED',
  chargesEnabled: false,
  payoutsEnabled: false,
  requirementsDue: false,
  disabledReason: null,
  lastSyncedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
} as Seller;

function makeStripeClient() {
  const account = { id: 'acct_once' };
  const createAccount = vi.fn().mockResolvedValue(account);
  const createLink = vi
    .fn()
    .mockResolvedValue({ url: 'https://connect.stripe.test/link' });
  const stripe = {
    v2: {
      core: {
        accounts: { create: createAccount },
        accountLinks: { create: createLink },
      },
    },
  };
  return { stripe, createAccount, createLink };
}

describe('seller onboarding services', () => {
  it('creates a seller idempotently through the repository contract', async () => {
    const repository = {
      createAndPromote: vi.fn().mockResolvedValue(seller),
    };
    const service = new SellersService(
      repository as never,
      {} as StripeConnectService,
      { clearCacheForClerkId: vi.fn() } as never,
    );
    const user: AuthenticatedUser = {
      id: 'user_1',
      clerkId: 'clerk_1',
      email: 'seller@example.com',
      name: 'Seller',
      role: 'BUYER',
    };

    await service.becomeSeller(user, 'My Studio');
    await service.becomeSeller({ ...user, role: 'SELLER' }, 'Ignored on retry');

    expect(repository.createAndPromote).toHaveBeenCalledTimes(2);
    expect(repository.createAndPromote).toHaveBeenNthCalledWith(
      1,
      'user_1',
      'My Studio',
    );
  });

  it('uses a stable Stripe idempotency key for parallel account creation', async () => {
    const { stripe, createAccount, createLink } = makeStripeClient();
    const repository = {
      attachStripeAccount: vi.fn().mockResolvedValue({
        ...seller,
        stripeAccountId: 'acct_once',
        country: 'US',
      }),
    };
    const connect = new StripeConnectService(
      stripe as never,
      { values: { cors: { frontendUrl: 'http://localhost:3000' } } } as never,
      repository as never,
      { warn: vi.fn() } as never,
    );
    const userSeller = { ...seller };

    await Promise.all([
      connect.createOnboardingLink(userSeller, 'seller@example.com', 'US'),
      connect.createOnboardingLink(userSeller, 'seller@example.com', 'US'),
    ]);

    expect(createAccount).toHaveBeenCalledTimes(2);
    expect(createAccount.mock.calls[0]?.[1]).toEqual(
      createAccount.mock.calls[1]?.[1],
    );
    expect(createAccount.mock.calls[0]?.[1]).toMatchObject({
      idempotencyKey: 'seller:seller_1:connect-account:v1',
      apiVersion: '2026-12-16.endive',
    });
    expect(createAccount.mock.calls[0]?.[0]).toMatchObject({
      identity: { country: 'US' },
    });
    expect(createLink).toHaveBeenCalledTimes(2);
    expect(createLink).toHaveBeenCalledWith(
      expect.objectContaining({ account: 'acct_once' }),
      { apiVersion: '2026-12-16.endive' },
    );
  });
});
