import { Module } from '@nestjs/common';
import { EmailModule } from '../email/email.module.js';
import {
  BuyerOrdersController,
  DownloadsController,
} from './downloads.controller.js';
import { DownloadsService } from './downloads.service.js';

@Module({
  imports: [EmailModule],
  controllers: [DownloadsController, BuyerOrdersController],
  providers: [DownloadsService],
  exports: [DownloadsService],
})
export class DownloadsModule {}
