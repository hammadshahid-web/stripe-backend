import { ConflictException } from '@nestjs/common';
import type { ProductStatus } from '../../generated/prisma/client.js';

const transitions: Record<ProductStatus, readonly ProductStatus[]> = {
  DRAFT: ['PENDING_REVIEW', 'ARCHIVED'],
  PENDING_REVIEW: ['DRAFT', 'PUBLISHED', 'REJECTED'],
  PUBLISHED: ['DRAFT', 'ARCHIVED'],
  REJECTED: ['PENDING_REVIEW', 'ARCHIVED'],
  ARCHIVED: [],
};
export function assertProductTransition(
  from: ProductStatus,
  to: ProductStatus,
) {
  if (!transitions[from].includes(to))
    throw new ConflictException(`Product cannot move from ${from} to ${to}.`);
}
export function canEditProduct(status: ProductStatus) {
  return status === 'DRAFT' || status === 'REJECTED';
}
