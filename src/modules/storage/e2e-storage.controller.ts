import {
  Controller,
  Get,
  NotFoundException,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AppConfigService } from '../../config/configuration.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { E2eStorageService } from './e2e-storage.service.js';

@Controller('__e2e/storage')
export class E2eStorageController {
  constructor(
    private readonly config: AppConfigService,
    private readonly storage: E2eStorageService,
  ) {}
  private ensureE2e() {
    if (!this.config.app.e2eMode) throw new NotFoundException();
  }

  @Public()
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024 } }),
  )
  async upload(
    @Query('key') key: string,
    @UploadedFile() file: { buffer: Buffer } | undefined,
  ) {
    this.ensureE2e();
    if (!key || !file?.buffer) throw new NotFoundException();
    await this.storage.writeUpload(key, file.buffer);
    return { stored: true };
  }

  @Public()
  @Get('public')
  async publicAsset(@Query('key') key: string, @Res() res: Response) {
    this.ensureE2e();
    if (!key.startsWith('covers/')) throw new NotFoundException();
    return this.send(key, res, false);
  }

  @Public()
  @Get('download')
  async download(@Query('key') key: string, @Res() res: Response) {
    this.ensureE2e();
    return this.send(key, res, true);
  }

  private async send(key: string, res: Response, attachment: boolean) {
    try {
      const body = await this.storage.read(key);
      res.setHeader(
        'Content-Type',
        (await this.storage.head(key)).contentType ??
          'application/octet-stream',
      );
      if (attachment) res.setHeader('Content-Disposition', 'attachment');
      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).send(body);
    } catch {
      throw new NotFoundException();
    }
  }
}
