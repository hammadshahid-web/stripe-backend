import { Controller, Get, NotFoundException, Post } from '@nestjs/common';
import { AppConfigService } from '../../config/configuration.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { E2eEmailService } from './e2e-email.service.js';

@Controller('__e2e/emails')
export class E2eEmailController {
  constructor(
    private readonly config: AppConfigService,
    private readonly emails: E2eEmailService,
  ) {}
  @Public()
  @Get()
  list() {
    if (!this.config.app.e2eMode) throw new NotFoundException();
    return this.emails.list();
  }

  @Public()
  @Post('reset')
  reset() {
    if (!this.config.app.e2eMode) throw new NotFoundException();
    this.emails.clear();
    return { reset: true };
  }
}
