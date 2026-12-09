import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { verifyWebhook } from '@clerk/backend/webhooks';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { AppConfigService } from '../../config/configuration.js';
import { Public } from './decorators/public.decorator.js';
import { UsersService } from '../users/users.service.js';

interface ClerkWebhookEvent {
  type: string;
  data: {
    id?: string;
    primary_email_address_id?: string | null;
    email_addresses?: Array<{
      id: string;
      email_address: string;
      verification?: { status?: string | null } | null;
    }>;
    first_name?: string | null;
    last_name?: string | null;
    username?: string | null;
  };
}

@Controller('webhooks')
export class ClerkWebhookController {
  constructor(
    private readonly config: AppConfigService,
    private readonly usersService: UsersService,
    private readonly logger: PinoLogger,
  ) {}

  @Post('clerk')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  async handleClerkWebhook(
    @Req() request: Request & { rawBody?: Buffer },
    @Headers('svix-id') svixId?: string,
    @Headers('svix-timestamp') svixTimestamp?: string,
    @Headers('svix-signature') svixSignature?: string,
  ): Promise<{ received: true }> {
    const secret = this.config.values.clerk.webhookSigningSecret;
    if (!secret) {
      throw new ServiceUnavailableException(
        'Clerk webhook is not configured. Set CLERK_WEBHOOK_SIGNING_SECRET.',
      );
    }

    const rawBody = request.rawBody?.toString('utf8');
    if (!rawBody) {
      throw new BadRequestException('Missing raw request body.');
    }

    let event: ClerkWebhookEvent;
    try {
      // verifyWebhook validates the Svix signature using the signing secret.
      event = (await verifyWebhook(
        new Request('https://clerk.webhook.local/webhooks/clerk', {
          method: 'POST',
          headers: {
            'svix-id': svixId ?? '',
            'svix-timestamp': svixTimestamp ?? '',
            'svix-signature': svixSignature ?? '',
            'content-type': 'application/json',
          },
          body: rawBody,
        }),
        { signingSecret: secret },
      )) as ClerkWebhookEvent;
    } catch {
      this.logger.warn('Rejected Clerk webhook signature');
      throw new BadRequestException('Invalid Clerk webhook signature.');
    }

    const clerkId = event.data?.id;
    if (!clerkId) {
      throw new BadRequestException(
        'Clerk webhook payload is missing user id.',
      );
    }

    switch (event.type) {
      case 'user.created':
      case 'user.updated': {
        const email = this.extractPrimaryEmail(event.data);
        if (!email) {
          // Keep idempotent/safe: acknowledge events we cannot usefully sync.
          this.logger.warn(
            { clerkId, eventType: event.type },
            'Clerk webhook user has no primary email; skipping sync',
          );
          return { received: true };
        }
        const name = this.extractName(event.data);
        // Sync email/name only. Never overwrite role for an existing user.
        await this.usersService.syncFromClerkWebhook(
          clerkId,
          { email, name },
          { emailVerified: this.extractEmailVerified(event.data) },
        );
        return { received: true };
      }
      case 'user.deleted':
        // Soft-handle deletion: anonymize the local user instead of deleting rows
        // that may be referenced by future relations/orders.
        await this.usersService.deleteFromClerkWebhook(clerkId);
        return { received: true };
      default:
        return { received: true };
    }
  }

  private extractPrimaryEmail(data: ClerkWebhookEvent['data']): string | null {
    const primary = data.email_addresses?.find(
      (email) => email.id === data.primary_email_address_id,
    );
    const fallback = data.primary_email_address_id
      ? undefined
      : data.email_addresses?.[0];
    const email = primary?.email_address ?? fallback?.email_address;
    return email ? email.toLowerCase() : null;
  }

  private extractEmailVerified(data: ClerkWebhookEvent['data']): boolean {
    const primary = data.email_addresses?.find(
      (email) => email.id === data.primary_email_address_id,
    );
    return primary?.verification?.status === 'verified';
  }

  private extractName(data: ClerkWebhookEvent['data']): string | null {
    const name = [data.first_name, data.last_name]
      .filter(
        (part): part is string =>
          typeof part === 'string' && part.trim().length > 0,
      )
      .join(' ')
      .trim();
    return name || data.username?.trim() || null;
  }
}
