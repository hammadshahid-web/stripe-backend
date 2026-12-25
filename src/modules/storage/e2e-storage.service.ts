import { Injectable } from '@nestjs/common';
import {
  mkdir,
  readFile,
  readdir,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { AppConfigService } from '../../config/configuration.js';
import type { StorageService } from './storage.service.js';

@Injectable()
export class E2eStorageService implements StorageService {
  private readonly root = path.resolve(process.cwd(), '.e2e-storage');
  constructor(private readonly config: AppConfigService) {}

  private objectPath(key: string): string {
    if (
      !key ||
      key.includes('\\') ||
      key.split('/').some((part) => !part || part === '.' || part === '..')
    )
      throw new Error('Invalid E2E storage object key.');
    const target = path.resolve(this.root, ...key.split('/'));
    if (!target.startsWith(`${this.root}${path.sep}`))
      throw new Error('Invalid E2E storage object key.');
    return target;
  }

  async createUpload(key: string, contentType: string, _maxBytes: number) {
    const base = `http://127.0.0.1:${this.config.app.port}/__e2e/storage/upload`;
    return {
      url: `${base}?key=${encodeURIComponent(key)}&contentType=${encodeURIComponent(contentType)}`,
      fields: {},
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    };
  }
  async writeUpload(key: string, data: Uint8Array) {
    const filename = this.objectPath(key);
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, data);
  }
  async head(key: string) {
    const filename = this.objectPath(key);
    const [info, data] = await Promise.all([
      stat(filename),
      readFile(filename),
    ]);
    const signature = Buffer.from(data.subarray(0, 4)).toString('hex');
    const contentType =
      signature.startsWith('504b0304') || signature === '504b0506'
        ? 'application/zip'
        : signature.startsWith('89504e47')
          ? 'image/png'
          : signature.startsWith('ffd8ff')
            ? 'image/jpeg'
            : signature.startsWith('52494646')
              ? 'image/webp'
              : undefined;
    return { size: info.size, contentType };
  }
  async firstBytes(key: string, length: number) {
    return new Uint8Array(
      (await readFile(this.objectPath(key))).subarray(0, length),
    );
  }
  async stream(key: string): Promise<AsyncIterable<Uint8Array>> {
    return (await import('node:fs')).createReadStream(this.objectPath(key));
  }
  async delete(key: string) {
    try {
      await unlink(this.objectPath(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  async list(prefix: string, continuationToken?: string) {
    const objects: Array<{ key: string; lastModified: Date | null }> = [];
    const walk = async (directory: string, rel: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) await walk(filename, childRel);
        else if (childRel.startsWith(prefix))
          objects.push({
            key: childRel,
            lastModified: (await stat(filename)).mtime,
          });
      }
    };
    await walk(this.root, '');
    objects.sort((a, b) => a.key.localeCompare(b.key));
    const index = continuationToken ? Number(continuationToken) : 0;
    const slice = objects.slice(index, index + 1000);
    return {
      objects: slice,
      ...(index + slice.length < objects.length
        ? { nextToken: String(index + slice.length) }
        : {}),
    };
  }
  publicUrl(key: string) {
    return `http://127.0.0.1:${this.config.app.port}/__e2e/storage/public?key=${encodeURIComponent(key)}`;
  }
  async presignDownload(key: string) {
    return `http://127.0.0.1:${this.config.app.port}/__e2e/storage/download?key=${encodeURIComponent(key)}`;
  }
  async read(key: string) {
    return readFile(this.objectPath(key));
  }
}
