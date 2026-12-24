import { Module } from '@nestjs/common';
import { EmailService, ResendEmailService } from './email.service.js';

@Module({
  providers: [{ provide: EmailService, useClass: ResendEmailService }],
  exports: [EmailService],
})
export class EmailModule {}
