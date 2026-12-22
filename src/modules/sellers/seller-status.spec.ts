import { deriveSellerStatus } from './seller-status.js';

const account = (overrides: Record<string, unknown> = {}) => ({
  id: 'acct_test',
  configuration: {
    merchant: {
      capabilities: {
        card_payments: { status: 'pending', status_details: [] },
      },
    },
    recipient: {
      capabilities: {
        stripe_balance: {
          stripe_transfers: { status: 'pending', status_details: [] },
        },
      },
    },
  },
  requirements: {
    entries: [
      {
        awaiting_action_from: 'user',
        minimum_deadline: { status: 'currently_due' },
      },
    ],
  },
  ...overrides,
});

describe('deriveSellerStatus', () => {
  it('returns NOT_STARTED when no Stripe account exists', () => {
    expect(deriveSellerStatus(null)).toMatchObject({
      onboardingStatus: 'NOT_STARTED',
    });
  });

  it('returns PENDING while the seller still has onboarding requirements', () => {
    expect(deriveSellerStatus(account())).toMatchObject({
      onboardingStatus: 'PENDING',
      requirementsDue: true,
      chargesEnabled: false,
      payoutsEnabled: false,
    });
  });

  it('returns COMPLETE only when both capabilities are active and nothing is due', () => {
    const value = account({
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
    });
    expect(deriveSellerStatus(value)).toMatchObject({
      onboardingStatus: 'COMPLETE',
      chargesEnabled: true,
      payoutsEnabled: true,
      requirementsDue: false,
    });
  });

  it('returns RESTRICTED for a restricted capability or closed account', () => {
    expect(
      deriveSellerStatus(
        account({
          configuration: {
            merchant: {
              capabilities: {
                card_payments: {
                  status: 'restricted',
                  status_details: [{ code: 'requirements_past_due' }],
                },
              },
            },
          },
        }),
      ),
    ).toMatchObject({
      onboardingStatus: 'RESTRICTED',
      disabledReason: 'requirements_past_due',
    });
    expect(deriveSellerStatus(account({ closed: true }))).toMatchObject({
      onboardingStatus: 'RESTRICTED',
      disabledReason: 'account_closed',
    });
  });

  it('returns RESTRICTED when a requirement deadline is past due', () => {
    expect(
      deriveSellerStatus(
        account({
          requirements: {
            entries: [
              {
                awaiting_action_from: 'user',
                minimum_deadline: { status: 'past_due' },
              },
            ],
          },
        }),
      ),
    ).toMatchObject({ onboardingStatus: 'RESTRICTED', requirementsDue: true });
  });

  it('falls back to PENDING for an unexpected shape without throwing', () => {
    expect(deriveSellerStatus({ id: 'acct_missing_shape' })).toMatchObject({
      onboardingStatus: 'PENDING',
      warning: expect.any(String),
    });
  });
});
