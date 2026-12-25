import { Global, Module } from '@nestjs/common';
import { AppConfigService } from '../../config/configuration.js';
import { E2eStorageController } from './e2e-storage.controller.js';
import { E2eStorageService } from './e2e-storage.service.js';
import { S3StorageService, STORAGE_SERVICE } from './storage.service.js';
@Global()
@Module({
  controllers: [E2eStorageController],
  providers: [
    S3StorageService,
    E2eStorageService,
    {
      provide: STORAGE_SERVICE,
      inject: [AppConfigService, S3StorageService, E2eStorageService],
      useFactory: (
        config: AppConfigService,
        s3: S3StorageService,
        local: E2eStorageService,
      ) => (config.app.e2eMode ? local : s3),
    },
  ],
  exports: [STORAGE_SERVICE, S3StorageService],
})
export class StorageModule {}
