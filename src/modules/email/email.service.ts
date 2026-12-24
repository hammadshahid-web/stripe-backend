import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { Resend } from 'resend';
import { AppConfigService } from '../../config/configuration.js';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export abstract class EmailService {
  abstract send(message: EmailMessage): Promise<void>;
}

@Injectable()
export class ResendEmailService extends EmailService {
  private readonly resend: Resend | null;
  constructor(
    private readonly config: AppConfigService,
    private readonly logger: PinoLogger,
  ) {
    super();
    this.resend = config.marketplace.resendApiKey
      ? new Resend(config.marketplace.resendApiKey)
      : null;
  }

  async send(message: EmailMessage): Promise<void> {
    if (!this.resend) {
      if (this.config.app.nodeEnv === 'production')
        throw new ServiceUnavailableException('Email delivery is unavailable.');
      this.logger.debug(
        { subject: message.subject, text: message.text },
        'Development email fallback',
      );
      return;
    }
    const from = this.config.marketplace.emailFrom;
    if (!from)
      throw new ServiceUnavailableException('Email sender is not configured.');
    const result = await this.resend.emails.send({
      from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    });
    if (result.error)
      throw new Error(
        `Email provider rejected delivery (${result.error.name}).`,
      );
  }
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        character
      ] ?? character,
  );
}

export function purchaseReceiptTemplate(input: {
  productTitle: string;
  amount: string;
  orderId: string;
  downloadUrl: string;
  expiresAt: string;
  maxDownloads: number;
}): Pick<EmailMessage, 'subject' | 'html' | 'text'> {
  const title = escapeHtml(input.productTitle);
  const amount = escapeHtml(input.amount);
  const orderId = escapeHtml(input.orderId);
  const downloadUrl = escapeHtml(input.downloadUrl);
  const expiresAt = escapeHtml(input.expiresAt);
  const subject = `Your download: ${input.productTitle}`;
  const text = `Thanks for your purchase: ${input.productTitle}\nAmount: ${input.amount}\nOrder: ${input.orderId}\nDownload: ${input.downloadUrl}\nThis link expires ${input.expiresAt} and allows ${input.maxDownloads} downloads.`;
  const html = `<main><h1>Purchase complete</h1><p>Product: ${title}</p><p>Amount: ${amount}</p><p>Order: ${orderId}</p><p><a href="${downloadUrl}">Download your file</a></p><p>This link expires ${expiresAt} and allows ${input.maxDownloads} downloads.</p></main>`;
  return { subject, html, text };
}
