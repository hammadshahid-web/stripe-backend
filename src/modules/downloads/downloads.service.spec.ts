import { ConflictException } from '@nestjs/common';
import { AppConfigService } from '../../config/configuration.js';
import type { PrismaService } from '../../database/prisma.service.js';
import { EmailService } from '../email/email.service.js';
import type { StorageService } from '../storage/storage.service.js';
import {
  DownloadsService,
  evaluateDownloadEligibility,
} from './downloads.service.js';

describe('download eligibility', () => {
  const active = {
    expiresAt: new Date(Date.now() + 60_000),
    downloadCount: 0,
    maxDownloads: 5,
    status: 'PAID',
    needsReview: false,
  };

  it('allows eligible paid orders only', () => {
    expect(evaluateDownloadEligibility(active)).toBe('eligible');
    expect(
      evaluateDownloadEligibility({
        ...active,
        status: 'PARTIALLY_REFUNDED',
        disputeStatus: 'won',
      }),
    ).toBe('eligible');
  });
  it('rejects expired, exhausted, refunded, disputed, and review-held links', () => {
    expect(
      evaluateDownloadEligibility({ ...active, expiresAt: new Date(0) }),
    ).toBe('expired');
    expect(evaluateDownloadEligibility({ ...active, downloadCount: 5 })).toBe(
      'limit_reached',
    );
    expect(evaluateDownloadEligibility({ ...active, status: 'REFUNDED' })).toBe(
      'unavailable',
    );
    expect(evaluateDownloadEligibility({ ...active, status: 'DISPUTED' })).toBe(
      'unavailable',
    );
    expect(evaluateDownloadEligibility({ ...active, needsReview: true })).toBe(
      'unavailable',
    );
  });

  it('atomically consumes a download and returns an attachment URL', async () => {
    const prisma = {
      download: {
        findUnique: vi.fn().mockResolvedValue({
          tokenHash: 'a'.repeat(64),
          expiresAt: new Date(Date.now() + 60_000),
          downloadCount: 0,
          maxDownloads: 5,
          order: {
            id: 'order_db_id',
            status: 'PAID',
            needsReview: false,
            product: {
              fileKey: 'private/file.zip',
              fileName: 'file.zip',
              seller: { isSuspended: true },
            },
          },
        }),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ order_id: 'order_db_id' }]),
    };
    const storage = {
      presignDownload: vi
        .fn()
        .mockResolvedValue('https://storage.example/signed'),
    };
    const service = new DownloadsService(
      prisma as unknown as PrismaService,
      { marketplace: { downloadSignedUrlTtlSeconds: 60 } } as AppConfigService,
      {} as EmailService,
      storage as unknown as StorageService,
    );
    const token = Buffer.alloc(32, 7).toString('base64url');
    await expect(service.redeem(token)).resolves.toEqual({
      url: 'https://storage.example/signed',
      fileName: 'file.zip',
    });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(storage.presignDownload).toHaveBeenCalledWith(
      'private/file.zip',
      'file.zip',
      60,
    );
  });

  it('returns a safe unavailable error when the atomic redemption condition fails', async () => {
    const prisma = {
      download: {
        findUnique: vi.fn().mockResolvedValue({
          expiresAt: new Date(Date.now() + 60_000),
          downloadCount: 0,
          maxDownloads: 5,
          order: {
            status: 'REFUNDED',
            needsReview: false,
            product: { fileKey: 'private/file.zip', fileName: 'file.zip' },
          },
        }),
      },
      $queryRaw: vi.fn().mockResolvedValue([]),
    };
    const service = new DownloadsService(
      prisma as unknown as PrismaService,
      { marketplace: {} } as AppConfigService,
      {} as EmailService,
      {} as StorageService,
    );
    const token = Buffer.alloc(32, 8).toString('base64url');
    await expect(service.redeem(token)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('uses the same generic response whether the email has an order or not', async () => {
    const prisma = { order: { findMany: vi.fn().mockResolvedValue([]) } };
    const service = new DownloadsService(
      prisma as unknown as PrismaService,
      { marketplace: {} } as AppConfigService,
      {} as EmailService,
      {} as StorageService,
    );
    await expect(
      service.resendByEmail('missing@example.test', '127.0.0.1'),
    ).resolves.toEqual({
      message:
        'If an eligible purchase matches that address, a fresh download link will be sent.',
    });
    for (let count = 0; count < 3; count += 1) {
      await expect(
        service.resendByEmail('missing@example.test', '127.0.0.1'),
      ).resolves.toEqual({
        message:
          'If an eligible purchase matches that address, a fresh download link will be sent.',
      });
    }
    expect(prisma.order.findMany).toHaveBeenCalledTimes(3);
  });
});
