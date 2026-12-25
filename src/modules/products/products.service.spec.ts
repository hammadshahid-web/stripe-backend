import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProductsService } from './products.service.js';
import { ProductsRepository } from './products.repository.js';
import type { PrismaService } from '../../database/prisma.service.js';
import type { AppConfigService } from '../../config/configuration.js';
import type { StorageService } from '../storage/storage.service.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';

describe('product ownership and upload checks', () => {
  const user: AuthenticatedUser = {
    id: 'user_a',
    clerkId: 'clerk_a',
    email: 'a@example.test',
    name: 'A',
    role: 'SELLER',
  };
  const config = {
    storage: { maxProductFileMb: 100, maxCoverImageMb: 2 },
  } as AppConfigService;

  function setup() {
    const prisma = {
      seller: {
        findUnique: vi.fn(
          async ({ where }: { where: { userId?: string; id?: string } }) =>
            where.userId === 'user_a'
              ? { id: 'seller_a' }
              : where.userId === 'user_b'
                ? { id: 'seller_b' }
                : where.id === 'seller_a'
                  ? { id: 'seller_a', chargesEnabled: true }
                  : null,
        ),
      },
      product: {
        findFirst: vi.fn(
          async ({ where }: { where: { id: string; sellerId?: string } }) =>
            where.sellerId === 'seller_a' && where.id === 'p1'
              ? {
                  id: 'p1',
                  sellerId: 'seller_a',
                  status: 'DRAFT',
                  fileKey: 'files/seller_a/p1/abc-book.zip',
                  coverImageKey: 'covers/seller_a/p1/abc.webp',
                  title: 'A product',
                  description: 'A description long enough for this test.',
                  priceInCents: 100,
                }
              : null,
        ),
        findUnique: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
        count: vi.fn(async () => 0),
        create: vi.fn(async () => ({
          id: 'p2',
          sellerId: 'seller_a',
          status: 'DRAFT',
          fileKey: null,
          coverImageKey: null,
          title: 'A product',
          description: 'A description long enough for this test.',
          priceInCents: 100,
        })),
        delete: vi.fn(),
        update: vi.fn(async () => ({
          id: 'p1',
          sellerId: 'seller_a',
          status: 'ARCHIVED',
          fileKey: 'files/seller_a/p1/abc-book.zip',
          coverImageKey: 'covers/seller_a/p1/abc.webp',
          title: 'A product',
          description: 'A description long enough for this test.',
          priceInCents: 100,
        })),
      },
      order: { count: vi.fn(async () => 0) },
    };
    const storageMocks = {
      delete: vi.fn<StorageService['delete']>().mockResolvedValue(undefined),
      list: vi.fn<StorageService['list']>().mockResolvedValue({ objects: [] }),
      createUpload: vi.fn<StorageService['createUpload']>(),
      head: vi.fn<StorageService['head']>(),
      firstBytes: vi.fn<StorageService['firstBytes']>(),
      stream: vi.fn<StorageService['stream']>(),
      publicUrl: vi.fn<StorageService['publicUrl']>(),
      presignDownload: vi.fn<StorageService['presignDownload']>(),
    };
    const repository = new ProductsRepository(
      prisma as unknown as PrismaService,
    );
    const service = new ProductsService(
      repository,
      config,
      storageMocks as StorageService,
      { scan: vi.fn() } as never,
      { record: vi.fn() } as never,
      { send: vi.fn() } as never,
    );
    return { service, prisma, storageMocks };
  }

  it('returns 404 for another seller on product read and modify/upload actions', async () => {
    const { service } = setup();
    const other = { ...user, id: 'user_b' };
    const checks = [
      () => service.get(other, 'p1'),
      () => service.update(other, 'p1', { title: 'New title' }),
      () => service.delete(other, 'p1'),
      () =>
        service.uploadUrl(other, 'p1', {
          kind: 'file',
          fileName: 'f.zip',
          contentType: 'application/zip',
          size: 10,
        }),
      () =>
        service.uploadComplete(other, 'p1', 'file', 'files/seller_a/p1/a.zip'),
      () => service.submit(other, 'p1'),
      () => service.withdraw(other, 'p1'),
    ];
    for (const check of checks)
      await expect(check()).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps storage keys out of seller product responses and returns readiness flags', async () => {
    const { service } = setup();
    const result = await service.get(user, 'p1');
    expect(result).toMatchObject({ hasFile: true, hasCoverImage: true });
    expect(result).not.toHaveProperty('fileKey');
    expect(result).not.toHaveProperty('coverImageKey');
  });

  it('archives products with orders without returning storage keys', async () => {
    const { service, prisma } = setup();
    vi.mocked(prisma.order.count).mockResolvedValue(1);
    const result = await service.delete(user, 'p1');
    expect(result).not.toHaveProperty('fileKey');
    expect(result).not.toHaveProperty('coverImageKey');
  });

  it('rejects unsupported catalog sorting and invalid pages', async () => {
    const { service } = setup();
    await expect(
      service.catalog(undefined, 1, 'unknown'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.catalog(undefined, 0)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects unsupported and oversized uploads before contacting storage', async () => {
    const { service, storageMocks } = setup();
    await expect(
      service.uploadUrl(user, 'p1', {
        kind: 'file',
        fileName: 'bad.exe',
        contentType: 'application/octet-stream',
        size: 10,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.uploadUrl(user, 'p1', {
        kind: 'file',
        fileName: 'large.zip',
        contentType: 'application/zip',
        size: 101 * 1024 * 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storageMocks.createUpload).not.toHaveBeenCalled();
  });

  it('marks only cover uploads public in the signed form policy', async () => {
    const { service, storageMocks } = setup();
    storageMocks.createUpload.mockResolvedValue({
      url: 'http://storage.test',
      fields: {},
      expiresAt: new Date().toISOString(),
    });

    await service.uploadUrl(user, 'p1', {
      kind: 'cover',
      fileName: 'cover.webp',
      contentType: 'image/webp',
      size: 100,
    });
    await service.uploadUrl(user, 'p1', {
      kind: 'file',
      fileName: 'book.zip',
      contentType: 'application/zip',
      size: 100,
    });

    expect(storageMocks.createUpload).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('covers/'),
      'image/webp',
      2 * 1024 * 1024,
      { publicRead: true },
    );
    expect(storageMocks.createUpload).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('files/'),
      'application/zip',
      100 * 1024 * 1024,
      { publicRead: false },
    );
  });

  it('rejects upload completion keys outside this product and seller prefix', async () => {
    const { service, storageMocks } = setup();
    await expect(
      service.uploadComplete(
        user,
        'p1',
        'file',
        'files/seller_b/other/forged.zip',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storageMocks.head).not.toHaveBeenCalled();
  });

  it('deletes a file whose bytes do not match its declared type', async () => {
    const { service, storageMocks } = setup();
    storageMocks.head.mockResolvedValue({
      size: 8,
      contentType: 'application/pdf',
    });
    storageMocks.firstBytes.mockResolvedValue(
      Uint8Array.from([0x4d, 0x5a, 0, 0, 0, 0, 0, 0]),
    );
    const key =
      'files/seller_a/p1/00000000-0000-0000-0000-000000000000-doc.pdf';
    await expect(
      service.uploadComplete(user, 'p1', 'file', key),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storageMocks.delete).toHaveBeenCalledWith(key);
  });

  it('rejects a cover image whose bytes do not match its declared image type', async () => {
    const { service, storageMocks } = setup();
    storageMocks.head.mockResolvedValue({
      size: 12,
      contentType: 'image/webp',
    });
    storageMocks.firstBytes.mockResolvedValue(
      Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    );
    const key = 'covers/seller_a/p1/cover.webp';

    await expect(
      service.uploadComplete(user, 'p1', 'cover', key),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(storageMocks.delete).toHaveBeenCalledWith(key);
  });

  it('stores a bounded abuse report against an existing published product without accepting extra fields', async () => {
    const repository = {
      findById: vi
        .fn()
        .mockResolvedValue({ id: 'p_public', status: 'PUBLISHED' }),
      createReport: vi
        .fn()
        .mockResolvedValue({ id: 'report_1', status: 'OPEN' }),
    };
    const service = new ProductsService(
      repository as never,
      config,
      {} as never,
      { scan: vi.fn() } as never,
      { record: vi.fn() } as never,
      { send: vi.fn() } as never,
    );
    await service.reportProduct(
      'p_public',
      {
        reason: 'MALWARE',
        details: 'The archive appears unsafe.',
        contactEmail: 'reporter@example.test',
      },
      'user_1',
    );
    expect(repository.createReport).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 'p_public',
        reason: 'MALWARE',
        reporterUserId: 'user_1',
        contactEmail: 'reporter@example.test',
      }),
    );
  });
});
