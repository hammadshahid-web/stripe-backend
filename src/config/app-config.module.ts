import { Global, Module } from '@nestjs/common';
import { AppConfigService } from './configuration.js';

@Global()
@Module({
  providers: [AppConfigService],
  exports: [AppConfigService],
})
export class AppConfigModule {}
