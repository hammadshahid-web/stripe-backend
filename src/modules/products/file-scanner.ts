import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createConnection, type Socket } from 'node:net';
import { AppConfigService } from '../../config/configuration.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.js';
import { Inject } from '@nestjs/common';

export class MalwareDetectedError extends Error {
  constructor() {
    super('Uploaded file was identified as malware.');
    this.name = 'MalwareDetectedError';
  }
}

export abstract class FileScanner {
  abstract scan(key: string): Promise<void>;
}
export const FILE_SCANNER = Symbol('FILE_SCANNER');

@Injectable()
export class NoopFileScanner extends FileScanner {
  async scan(_key: string): Promise<void> {}
}

@Injectable()
export class ClamAvFileScanner extends FileScanner {
  constructor(
    private readonly config: AppConfigService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {
    super();
  }

  private async write(socket: Socket, chunk: Buffer): Promise<void> {
    if (socket.write(chunk)) return;
    await new Promise<void>((resolve, reject) => {
      socket.once('drain', resolve);
      socket.once('error', reject);
    });
  }

  async scan(key: string): Promise<void> {
    const { host, port } = this.config.clamav;
    const stream = await this.storage.stream(key);
    const socket = createConnection({ host, port });
    socket.setTimeout(120_000);
    const response = new Promise<string>((resolve, reject) => {
      let text = '';
      socket.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
      socket.once('end', () => resolve(text));
      socket.once('timeout', () => reject(new Error('ClamAV scan timed out.')));
      socket.once('error', reject);
    });

    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', resolve);
        socket.once('error', reject);
      });
      await this.write(socket, Buffer.from('zINSTREAM\0'));
      for await (const bytes of stream) {
        const chunk = Buffer.from(bytes);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(chunk.length);
        await this.write(socket, length);
        await this.write(socket, chunk);
      }
      await this.write(socket, Buffer.alloc(4));
      socket.end();
      const result = await response;
      if (result.includes(' FOUND')) throw new MalwareDetectedError();
      if (!result.includes(' OK'))
        throw new Error('ClamAV returned an invalid scan response.');
    } finally {
      socket.destroy();
    }
  }
}

@Injectable()
export class ConfiguredFileScanner {
  private readonly logger = new Logger(ConfiguredFileScanner.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly clamav: ClamAvFileScanner,
    private readonly noop: NoopFileScanner,
  ) {}

  async scan(key: string): Promise<void> {
    if (!this.config.clamav.enabled) return this.noop.scan(key);
    try {
      await this.clamav.scan(key);
    } catch (error: unknown) {
      if (error instanceof MalwareDetectedError) throw error;
      this.logger.warn(
        { errorType: error instanceof Error ? error.name : 'UnknownError' },
        'ClamAV scan could not complete',
      );
      if (this.config.clamav.failClosed)
        throw new ServiceUnavailableException(
          'Malware scanning is unavailable; upload was not accepted.',
        );
    }
  }
}
