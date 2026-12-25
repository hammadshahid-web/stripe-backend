import { Module } from '@nestjs/common';
import { AppConfigService } from '../../config/configuration.js';
import { E2eEmailController } from './e2e-email.controller.js';
import { E2eEmailService } from './e2e-email.service.js';
import { EmailService, ResendEmailService } from './email.service.js';

@Module({
  controllers: [E2eEmailController],
  providers: [
    ResendEmailService,
    E2eEmailService,
    {
      provide: EmailService,
      inject: [AppConfigService, ResendEmailService, E2eEmailService],
      useFactory: (
        config: AppConfigService,
        resend: ResendEmailService,
        e2e: E2eEmailService,
      ) => (config.app.e2eMode ? e2e : resend),
    },
  ],
  exports: [EmailService],
})
export class EmailModule {}
