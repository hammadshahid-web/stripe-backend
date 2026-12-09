import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

export interface PrismaHealthIndicatorResult {
  [key: string]: { status: 'up' | 'down' };
}

@Injectable()
export class PrismaHealthIndicator {
  constructor(private readonly prisma: PrismaService) {}

  async check(key = 'database'): Promise<PrismaHealthIndicatorResult> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { [key]: { status: 'up' } };
    } catch {
      return { [key]: { status: 'down' } };
    }
  }
}
