export type PlanId = 'basic' | 'pro' | 'bundle';

export interface PlanDefinition {
  name: string;
  amountInCents: number;
}

// Server is the source of truth for prices. Never trust amounts sent from the client.
export const PLANS: Record<PlanId, PlanDefinition> = {
  basic: { name: 'LaunchKit Basic', amountInCents: 2_900 },
  pro: { name: 'LaunchKit Pro', amountInCents: 5_900 },
  bundle: { name: 'LaunchKit Bundle', amountInCents: 9_900 },
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && Object.hasOwn(PLANS, value);
}
