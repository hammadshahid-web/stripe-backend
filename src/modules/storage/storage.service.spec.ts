import { beforeEach, describe, expect, it, vi } from 'vitest';
import { S3StorageService } from './storage.service.js';
import type { AppConfigService } from '../../config/configuration.js';

vi.mock('@aws-sdk/s3-presigned-post', () => ({
  createPresignedPost: vi.fn().mockResolvedValue({
    url: 'http://localhost:8333/launchkit-products',
    fields: {},
  }),
}));

import { createPresignedPost } from '@aws-sdk/s3-presigned-post';

describe('S3StorageService cover visibility', () => {
  beforeEach(() => vi.clearAllMocks());

  function service() {
    return new S3StorageService({
      app: { nodeEnv: 'test' },
      storage: {
        endpoint: 'http://localhost:8333',
        region: 'us-east-1',
        bucket: 'launchkit-products',
        accessKeyId: 'local-access-key',
        secretAccessKey: 'local-secret-key',
        publicAssetsBaseUrl: 'http://localhost:8333/launchkit-products',
      },
    } as AppConfigService);
  }

  it('signs a public-read ACL only for a cover key', async () => {
    const storage = service();

    await storage.createUpload(
      'covers/seller/product/cover.webp',
      'image/webp',
      2048,
      {
        publicRead: true,
      },
    );

    expect(createPresignedPost).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        Key: 'covers/seller/product/cover.webp',
        Fields: { 'Content-Type': 'image/webp', acl: 'public-read' },
        Conditions: expect.arrayContaining([['eq', '$acl', 'public-read']]),
      }),
    );
  });

  it('refuses to mark product files public', async () => {
    await expect(
      service().createUpload(
        'files/seller/product/file.zip',
        'application/zip',
        2048,
        {
          publicRead: true,
        },
      ),
    ).rejects.toThrow('Public upload access is restricted to cover images.');
    expect(createPresignedPost).not.toHaveBeenCalled();
  });
});
