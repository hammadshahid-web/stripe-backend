import { describe, expect, it } from 'vitest';
import { assertProductTransition, canEditProduct } from './product-state.js';
describe('product state transitions', () => {
  it.each([
    ['DRAFT', 'PENDING_REVIEW'],
    ['PENDING_REVIEW', 'PUBLISHED'],
    ['PENDING_REVIEW', 'REJECTED'],
    ['PENDING_REVIEW', 'DRAFT'],
    ['PUBLISHED', 'DRAFT'],
    ['REJECTED', 'PENDING_REVIEW'],
    ['DRAFT', 'ARCHIVED'],
  ] as const)('%s -> %s is allowed', (from, to) =>
    expect(() => assertProductTransition(from, to)).not.toThrow(),
  );
  it.each([
    ['DRAFT', 'PUBLISHED'],
    ['PUBLISHED', 'REJECTED'],
    ['ARCHIVED', 'DRAFT'],
  ] as const)('%s -> %s is forbidden', (from, to) =>
    expect(() => assertProductTransition(from, to)).toThrow(),
  );
  it('only draft and rejected products are editable', () => {
    expect(canEditProduct('DRAFT')).toBe(true);
    expect(canEditProduct('REJECTED')).toBe(true);
    expect(canEditProduct('PUBLISHED')).toBe(false);
  });
});
