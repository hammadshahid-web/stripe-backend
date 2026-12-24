import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Post,
  Req,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CreateMarketplaceCheckoutDto } from './dto/create-marketplace-checkout.dto.js';
import { StripeService } from './stripe.service.js';

@ApiTags('Marketplace Checkout')
@Controller()
export class MarketplaceCheckoutController {
  constructor(private readonly stripe: StripeService) {}

  @Post('checkout')
  @OptionalAuth()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Create a marketplace product Checkout Session' })
  @ApiCreatedResponse({
    schema: { example: { url: 'https://checkout.stripe.com/...' } },
  })
  createCheckout(
    @Body() body: CreateMarketplaceCheckoutDto,
    @Req() request: Request & { user?: AuthenticatedUser },
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<{ url: string }> {
    if (
      idempotencyKey !== undefined &&
      !/^[A-Za-z0-9._:-]{1,255}$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Invalid Idempotency-Key header.');
    }
    const requestId = typeof request.id === 'string' ? request.id : undefined;
    return this.stripe.createMarketplaceCheckout(
      body.productId,
      request.user,
      idempotencyKey ?? requestId ?? randomUUID(),
    );
  }
}
