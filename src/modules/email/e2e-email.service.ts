import { Injectable } from '@nestjs/common';
import { EmailService, type EmailMessage } from './email.service.js';

@Injectable()
export class E2eEmailService extends EmailService {
  private readonly messages: EmailMessage[] = [];
  async send(message: EmailMessage): Promise<void> {
    this.messages.push(structuredClone(message));
  }
  list() {
    return structuredClone(this.messages);
  }
  clear() {
    this.messages.length = 0;
  }
}
