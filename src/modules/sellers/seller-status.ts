import type { OnboardingStatus } from '../../generated/prisma/client.js';

export interface DerivedSellerStatus {
  onboardingStatus: OnboardingStatus;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  requirementsDue: boolean;
  disabledReason: string | null;
  warning?: string;
}

type RecordValue = Record<string, unknown>;

function record(value: unknown): RecordValue | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as RecordValue)
    : null;
}

function nested(root: RecordValue, ...path: string[]): unknown {
  let value: unknown = root;
  for (const key of path) {
    const current = record(value);
    if (!current) return undefined;
    value = current[key];
  }
  return value;
}

function capabilityActive(value: unknown): boolean {
  return record(value)?.status === 'active';
}

function firstDetail(value: unknown): string | null {
  if (!Array.isArray(value)) return null;
  const detail = record(value[0]);
  const code = detail?.code;
  return typeof code === 'string' ? code : null;
}

export function deriveSellerStatus(account: unknown): DerivedSellerStatus {
  if (account === null || account === undefined) {
    return {
      onboardingStatus: 'NOT_STARTED',
      chargesEnabled: false,
      payoutsEnabled: false,
      requirementsDue: false,
      disabledReason: null,
    };
  }

  const value = record(account);
  const configuration = record(value?.configuration);
  if (!value || typeof value.id !== 'string' || !configuration) {
    return {
      onboardingStatus: 'PENDING',
      chargesEnabled: false,
      payoutsEnabled: false,
      requirementsDue: false,
      disabledReason: null,
      warning: 'Unexpected Stripe account shape; status fell back to PENDING.',
    };
  }

  const chargesEnabled = capabilityActive(
    nested(configuration, 'merchant', 'capabilities', 'card_payments'),
  );
  const payoutsEnabled = capabilityActive(
    nested(
      configuration,
      'recipient',
      'capabilities',
      'stripe_balance',
      'stripe_transfers',
    ),
  );

  const requirements = record(value.requirements);
  if (!requirements || !Array.isArray(requirements.entries)) {
    return {
      onboardingStatus: 'PENDING',
      chargesEnabled,
      payoutsEnabled,
      requirementsDue: false,
      disabledReason: null,
      warning:
        'Stripe account requirements were missing or malformed; status fell back to PENDING.',
    };
  }
  const entries = requirements.entries;
  if (
    entries.some((entry) => {
      const deadline = record(record(entry)?.minimum_deadline);
      return (
        !deadline ||
        ![
          'currently_due',
          'past_due',
          'eventually_due',
          'currently_due',
        ].includes(String(deadline.status))
      );
    })
  ) {
    return {
      onboardingStatus: 'PENDING',
      chargesEnabled,
      payoutsEnabled,
      requirementsDue: false,
      disabledReason: null,
      warning:
        'Stripe account requirements contained an unknown shape; status fell back to PENDING.',
    };
  }
  const dueRequirements = entries.filter((entry) => {
    const deadline = nested(record(entry) ?? {}, 'minimum_deadline', 'status');
    return deadline === 'currently_due' || deadline === 'past_due';
  });
  const requirementsDue = dueRequirements.length > 0;
  const pastDue = dueRequirements.some(
    (entry) =>
      nested(record(entry) ?? {}, 'minimum_deadline', 'status') === 'past_due',
  );
  const disabledReason =
    (value.closed === true ? 'account_closed' : null) ??
    firstDetail(
      nested(
        configuration,
        'merchant',
        'capabilities',
        'card_payments',
        'status_details',
      ),
    ) ??
    firstDetail(
      nested(
        configuration,
        'recipient',
        'capabilities',
        'stripe_balance',
        'stripe_transfers',
        'status_details',
      ),
    );
  const capabilityRestricted = [
    nested(
      configuration,
      'merchant',
      'capabilities',
      'card_payments',
      'status',
    ),
    nested(
      configuration,
      'recipient',
      'capabilities',
      'stripe_balance',
      'stripe_transfers',
      'status',
    ),
  ].some(
    (status) =>
      status === 'restricted' ||
      status === 'rejected' ||
      status === 'unsupported',
  );

  let onboardingStatus: OnboardingStatus = 'PENDING';
  if (value.closed === true || capabilityRestricted || pastDue) {
    onboardingStatus = 'RESTRICTED';
  } else if (chargesEnabled && payoutsEnabled && !requirementsDue) {
    onboardingStatus = 'COMPLETE';
  }

  return {
    onboardingStatus,
    chargesEnabled,
    payoutsEnabled,
    requirementsDue,
    disabledReason,
  };
}
