import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CreateCheckoutDto } from './dto/create-checkout.dto.js';
import {
  StripeService,
  type CheckoutSessionDisplay,
} from './stripe.service.js';
import { Public } from '../auth/decorators/public.decorator.js';

@ApiTags('Stripe')
@Controller('stripe')
export class StripeController {
  constructor(private readonly stripe: StripeService) {}

  @Post('checkout')
  // Deprecated fixed-plan path; remove after clients migrate to POST /checkout.
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Create a legacy fixed-plan Checkout Session',
    deprecated: true,
  })
  @ApiCreatedResponse({
    schema: { example: { url: 'https://checkout.stripe.com/...' } },
  })
  @ApiBadRequestResponse({ description: 'Invalid planId.' })
  createCheckout(
    @Body() body: CreateCheckoutDto,
    @Req() request: Request,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ url: string }> {
    if (
      idempotencyKey !== undefined &&
      !/^[A-Za-z0-9._:-]{1,255}$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Invalid Idempotency-Key header.');
    }
    const generatedIdempotencyKey =
      typeof request.id === 'string' ? request.id : undefined;
    const requestKey = idempotencyKey ?? generatedIdempotencyKey;
    return this.stripe.createCheckoutSession(body.planId, requestKey);
  }

  @Get('session/:sessionId')
  @Header('Cache-Control', 'private, no-store')
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Retrieve non-sensitive Checkout Session status' })
  @ApiParam({ name: 'sessionId', example: 'cs_test_123' })
  @ApiOkResponse({
    schema: {
      example: {
        status: 'complete',
        paymentStatus: 'paid',
        planId: 'basic',
        customerEmail: 'customer@example.com',
      },
    },
  })
  @ApiBadRequestResponse({ description: 'Session id must begin with cs_.' })
  retrieveSession(
    @Param('sessionId') sessionId: string,
  ): Promise<CheckoutSessionDisplay> {
    if (!sessionId.startsWith('cs_')) {
      throw new BadRequestException('sessionId must start with cs_.');
    }
    return this.stripe.retrieveSession(sessionId);
  }
}
