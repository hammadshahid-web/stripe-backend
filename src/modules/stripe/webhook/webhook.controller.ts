import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  InternalServerErrorException,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { PinoLogger } from 'nestjs-pino';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { StripeService } from '../stripe.service.js';
import { WebhookHandlers } from './webhook-handlers.js';
import { Public } from '../../auth/decorators/public.decorator.js';

@ApiTags('Stripe Webhooks')
@Controller('stripe')
export class WebhookController {
  constructor(
    private readonly stripe: StripeService,
    private readonly handlers: WebhookHandlers,
    private readonly logger: PinoLogger,
  ) {}

  @Post('webhook')
  @Public()
  @HttpCode(HttpStatus.OK)
  @SkipThrottle()
  @ApiOperation({ summary: 'Receive and verify Stripe webhook events' })
  @ApiOkResponse({ schema: { example: { received: true } } })
  @ApiBadRequestResponse({ description: 'Missing body or invalid signature.' })
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ): Promise<{ received: true }> {
    if (!request.rawBody || !signature) {
      this.logger.warn(
        'Stripe webhook rejected: raw body or signature is missing',
      );
      throw new BadRequestException(
        'Webhook raw body and signature are required.',
      );
    }

    const event = this.stripe.constructWebhookEvent(request.rawBody, signature);
    try {
      await this.handlers.process(event);
    } catch (error: unknown) {
      this.logger.error(
        {
          errorType: error instanceof Error ? error.name : 'UnknownError',
          eventId: event.id,
          eventType: event.type,
        },
        'Stripe webhook handler failed; Stripe should retry this event',
      );
      throw new InternalServerErrorException('Webhook processing failed.');
    }

    return { received: true };
  }
}
