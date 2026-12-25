export const JOBS_REGISTRY = Symbol('JOBS_REGISTRY');
export const JOBS_SERVICE = Symbol('JOBS_SERVICE');

export const JOB_NAMES = [
  'deliver-order',
  'reconcile-checkout-sessions',
  'reconcile-pending-orders',
  'sync-sellers',
  'reconcile-refunds',
  'cleanup-orphan-uploads',
  'cleanup-downloads',
  'cleanup-processed-events',
  'delete-user-account',
] as const;
export type JobName = (typeof JOB_NAMES)[number];
export const MANUAL_JOB_NAMES: JobName[] = [
  'reconcile-checkout-sessions',
  'reconcile-pending-orders',
  'sync-sellers',
  'reconcile-refunds',
];

export const JOB_SCHEDULES: Record<JobName, string | null> = {
  'deliver-order': null,
  'reconcile-checkout-sessions': '*/15 * * * *',
  'reconcile-pending-orders': '0 * * * *',
  'sync-sellers': '0 */6 * * *',
  'reconcile-refunds': '0 2 * * *',
  'cleanup-orphan-uploads': '0 * * * *',
  'cleanup-downloads': '0 3 * * *',
  'cleanup-processed-events': '30 3 * * *',
  'delete-user-account': null,
};
