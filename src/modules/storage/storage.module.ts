import { Global, Module } from '@nestjs/common';
import { S3StorageService, STORAGE_SERVICE } from './storage.service.js';
@Global()
@Module({
  providers: [
    S3StorageService,
    { provide: STORAGE_SERVICE, useExisting: S3StorageService },
  ],
  exports: [STORAGE_SERVICE, S3StorageService],
})
export class StorageModule {}
