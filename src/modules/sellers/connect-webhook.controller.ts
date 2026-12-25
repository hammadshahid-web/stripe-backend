import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  InternalServerErrorException,
  Post,
  Req,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { Public } from '../auth/decorators/public.decorator.js';
import { SellersService } from './sellers.service.js';
import { StripeConnectService } from './stripe-connect.service.js';

const ACCOUNT_EVENTS = new Set([
  'v2.core.account.updated',
  'v2.core.account[requirements].updated',
  'v2.core.account[configuration.merchant].capability_status_updated',
  'v2.core.account[configuration.recipient].capability_status_updated',
  'v2.core.account.closed',
]);

@ApiTags('Stripe Connect Webhooks')
@Controller('stripe/webhook')
export class ConnectWebhookController {
  constructor(
    private readonly connect: StripeConnectService,
    private readonly sellers: SellersService,
    private readonly logger: PinoLogger,
  ) {}

  @Post('connect')
  @Public()
  @SkipThrottle()
  @HttpCode(200)
  @ApiOperation({ summary: 'Receive Stripe Connect thin account events' })
  @ApiOkResponse({ schema: { example: { received: true } } })
  @ApiBadRequestResponse({
    description: 'Missing body or invalid Stripe signature.',
  })
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ): Promise<{ received: true }> {
    if (!request.rawBody || !signature) {
      throw new BadRequestException(
        'Webhook raw body and signature are required.',
      );
    }

    let event: ReturnType<StripeConnectService['parseEventNotification']>;
    try {
      event = this.connect.parseEventNotification(request.rawBody, signature);
    } catch (error: unknown) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.warn('Stripe Connect webhook signature verification failed');
      throw new BadRequestException(
        'Invalid Stripe Connect webhook signature.',
      );
    }

    const claimed = await this.sellers.claimConnectEvent(event.id, event.type);
    if (!claimed) {
      this.logger.debug(
        { eventId: event.id, eventType: event.type },
        'Duplicate Connect event skipped',
      );
      return { received: true };
    }

    try {
      if (ACCOUNT_EVENTS.has(event.type)) {
        const relatedObject =
          'related_object' in event ? event.related_object : undefined;
        const accountId =
          relatedObject &&
          'id' in relatedObject &&
          typeof relatedObject.id === 'string'
            ? relatedObject.id
            : undefined;
        if (accountId) {
          const found = await this.sellers.syncByStripeAccountId(accountId);
          if (!found)
            this.logger.debug(
              { eventId: event.id },
              'Connect event references an unknown account',
            );
        }
      }
    } catch (error: unknown) {
      try {
        await this.sellers.releaseConnectEvent(event.id);
      } catch (releaseError: unknown) {
        this.logger.error(
          {
            errorType:
              releaseError instanceof Error
                ? releaseError.name
                : 'UnknownError',
            eventId: event.id,
          },
          'Could not release failed Connect event claim',
        );
      }
      this.logger.error(
        {
          errorType: error instanceof Error ? error.name : 'UnknownError',
          eventId: event.id,
          eventType: event.type,
        },
        'Connect webhook handler failed; Stripe should retry',
      );
      throw new InternalServerErrorException(
        'Connect webhook processing failed.',
      );
    }

    return { received: true };
  }
}
