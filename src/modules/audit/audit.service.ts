import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';

export interface AuditEntry {
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  dedupeKey?: string;
}

function sanitizeMetadataValue(value: unknown, key = ''): unknown {
  if (
    /token|secret|signature|password|presigned|downloadurl|client_secret/i.test(
      key,
    )
  )
    return '[REDACTED]';
  if (typeof value === 'string') {
    return value
      .replace(/\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]+\b/g, '[REDACTED]')
      .replace(/\bwhsec_[A-Za-z0-9]+\b/g, '[REDACTED]')
      .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(
        /([?&](?:token|signature|client_secret|X-Amz-Signature)=)[^&#\s]+/gi,
        '$1[REDACTED]',
      );
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number')
    return value;
  if (Array.isArray(value))
    return value.map((item) => sanitizeMetadataValue(item));
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        sanitizeMetadataValue(childValue, childKey),
      ]),
    );
  }
  if (typeof value === 'undefined') return '[undefined]';
  if (typeof value === 'symbol' || typeof value === 'function')
    return `[${typeof value}]`;
  return '[unserializable]';
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    const data = {
      actorUserId: entry.actorUserId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      metadata: entry.metadata
        ? (sanitizeMetadataValue(entry.metadata) as Prisma.InputJsonObject)
        : Prisma.JsonNull,
      ip: entry.ip ?? null,
      dedupeKey: entry.dedupeKey ?? null,
    };
    if (entry.dedupeKey) {
      await this.prisma.auditLog.upsert({
        where: { dedupeKey: entry.dedupeKey },
        create: data,
        update: {},
      });
      return;
    }
    await this.prisma.auditLog.create({ data });
  }

  async list(input: {
    page: number;
    pageSize: number;
    action?: string;
    entityType?: string;
    actorUserId?: string;
  }) {
    const where = {
      ...(input.action ? { action: input.action } : {}),
      ...(input.entityType ? { entityType: input.entityType } : {}),
      ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip: (input.page - 1) * input.pageSize,
        take: input.pageSize,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page: input.page, pageSize: input.pageSize };
  }
}
