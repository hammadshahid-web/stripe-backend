import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  S3Client,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppConfigService } from '../../config/configuration.js';

export interface StorageService {
  createUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    options?: { publicRead?: boolean },
  ): Promise<{
    url: string;
    fields: Record<string, string>;
    expiresAt: string;
  }>;
  head(key: string): Promise<{ size: number; contentType: string | undefined }>;
  firstBytes(key: string, length: number): Promise<Uint8Array>;
  stream(key: string): Promise<AsyncIterable<Uint8Array>>;
  delete(key: string): Promise<void>;
  list(
    prefix: string,
    continuationToken?: string,
  ): Promise<{
    objects: Array<{ key: string; lastModified: Date | null }>;
    nextToken?: string;
  }>;
  publicUrl(key: string): string | null;
  presignDownload(
    key: string,
    fileName: string,
    ttlSeconds: number,
  ): Promise<string>;
}
export const STORAGE_SERVICE = Symbol('STORAGE_SERVICE');
type PostCondition =
  ['content-length-range', number, number] | ['eq', string, string];

@Injectable()
export class S3StorageService implements StorageService {
  private readonly client: S3Client | null;
  private readonly bucket?: string;
  private readonly publicBase?: string;
  private readonly logger = new Logger(S3StorageService.name);
  constructor(config: AppConfigService) {
    const s = config.storage;
    this.bucket = s.bucket;
    this.publicBase = s.publicAssetsBaseUrl?.replace(/\/$/, '');
    this.client =
      s.region && s.bucket && s.accessKeyId && s.secretAccessKey
        ? new S3Client({
            region: s.region,
            ...(s.endpoint ? { endpoint: s.endpoint } : {}),
            forcePathStyle: Boolean(s.endpoint),
            credentials: {
              accessKeyId: s.accessKeyId,
              secretAccessKey: s.secretAccessKey,
            },
          })
        : null;
    if (!this.client && config.app.nodeEnv !== 'production')
      this.logger.warn(
        'File storage is not configured; product upload routes return 503.',
      );
  }
  private requireStorage(): { client: S3Client; bucket: string } {
    if (!this.client || !this.bucket)
      throw new ServiceUnavailableException('File storage is not configured.');
    return { client: this.client, bucket: this.bucket };
  }
  async createUpload(
    key: string,
    contentType: string,
    maxBytes: number,
    options?: { publicRead?: boolean },
  ) {
    const { client, bucket } = this.requireStorage();
    const publicRead = options?.publicRead === true;
    if (publicRead && !key.startsWith('covers/'))
      throw new Error('Public upload access is restricted to cover images.');
    const conditions: PostCondition[] = [
      ['content-length-range', 1, maxBytes],
      ['eq', '$Content-Type', contentType],
      ...(publicRead
        ? ([['eq', '$acl', 'public-read']] as ['eq', string, string][])
        : []),
    ];
    const result = await createPresignedPost(client, {
      Bucket: bucket,
      Key: key,
      Expires: 300,
      Fields: {
        'Content-Type': contentType,
        ...(publicRead ? { acl: 'public-read' } : {}),
      },
      Conditions: conditions,
    });
    return {
      url: result.url,
      fields: result.fields,
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    };
  }
  async head(key: string) {
    const { client, bucket } = this.requireStorage();
    const o = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (o.ContentLength === undefined)
      throw new Error('Uploaded object has no content length.');
    return { size: o.ContentLength, contentType: o.ContentType };
  }
  async firstBytes(key: string, length: number) {
    const { client, bucket } = this.requireStorage();
    const o = await client.send(
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        Range: `bytes=0-${length - 1}`,
      }),
    );
    return new Uint8Array(await o.Body!.transformToByteArray());
  }
  async stream(key: string): Promise<AsyncIterable<Uint8Array>> {
    const { client, bucket } = this.requireStorage();
    const result = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
    );
    if (!result.Body || !(Symbol.asyncIterator in result.Body))
      throw new Error(
        'Storage object cannot be streamed for malware scanning.',
      );
    return result.Body as AsyncIterable<Uint8Array>;
  }
  async delete(key: string) {
    const { client, bucket } = this.requireStorage();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }
  async list(prefix: string, continuationToken?: string) {
    const { client, bucket } = this.requireStorage();
    const result = await client.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
        MaxKeys: 1000,
      }),
    );
    return {
      objects: (result.Contents ?? []).flatMap((item) =>
        item.Key
          ? [{ key: item.Key, lastModified: item.LastModified ?? null }]
          : [],
      ),
      ...(result.IsTruncated && result.NextContinuationToken
        ? { nextToken: result.NextContinuationToken }
        : {}),
    };
  }
  publicUrl(key: string) {
    return this.publicBase
      ? `${this.publicBase}/${key.split('/').map(encodeURIComponent).join('/')}`
      : null;
  }
  async presignDownload(
    key: string,
    fileName: string,
    ttlSeconds: number,
  ): Promise<string> {
    const { client, bucket } = this.requireStorage();
    const safeName =
      fileName
        .replace(/[\\/\r\n";]/g, '_')
        .replace(/[^\x20-\x7E]/g, '_')
        .slice(0, 180) || 'download';
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: `attachment; filename="${safeName}"`,
      }),
      { expiresIn: ttlSeconds },
    );
  }
}
