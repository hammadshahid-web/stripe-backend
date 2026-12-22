import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { BecomeSellerDto } from './dto/become-seller.dto.js';
import { CreateOnboardingLinkDto } from './dto/create-onboarding-link.dto.js';
import { SellersService } from './sellers.service.js';

@ApiTags('Sellers')
@ApiBearerAuth()
@Controller('sellers')
@Throttle({ default: { limit: 30, ttl: 60_000 } })
export class SellersController {
  constructor(private readonly sellers: SellersService) {}

  @Post()
  @Roles('BUYER', 'SELLER', 'ADMIN')
  @ApiOperation({ summary: 'Create or return the current user seller profile' })
  @ApiCreatedResponse({
    schema: {
      example: { displayName: 'My Studio', onboardingStatus: 'NOT_STARTED' },
    },
  })
  becomeSeller(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: BecomeSellerDto,
  ) {
    return this.sellers.becomeSeller(user, body.displayName);
  }

  @Get('me')
  @Roles('SELLER', 'ADMIN')
  @ApiOkResponse({
    schema: {
      example: {
        displayName: 'My Studio',
        onboardingStatus: 'PENDING',
        chargesEnabled: false,
        payoutsEnabled: false,
        requirementsDue: true,
        lastSyncedAt: null,
      },
    },
  })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.sellers.getMe(user.id);
  }

  @Post('me/onboarding-link')
  @Roles('SELLER')
  @ApiOperation({
    summary: 'Create a Stripe-hosted onboarding link for the seller country',
  })
  @ApiBody({ type: CreateOnboardingLinkDto })
  @ApiCreatedResponse({
    schema: { example: { url: 'https://connect.stripe.com/...' } },
  })
  createOnboardingLink(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateOnboardingLinkDto,
  ) {
    return this.sellers.createOnboardingLink(user, body.country);
  }

  @Post('me/sync')
  @HttpCode(200)
  @Roles('SELLER')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOkResponse({ description: 'Current status retrieved from Stripe.' })
  sync(@CurrentUser() user: AuthenticatedUser) {
    return this.sellers.sync(user.id);
  }

  @Post('me/dashboard-link')
  @Roles('SELLER')
  @ApiCreatedResponse({
    schema: { example: { url: 'https://connect.stripe.com/...' } },
  })
  dashboardLink(@CurrentUser() user: AuthenticatedUser) {
    return this.sellers.createDashboardLink(user.id);
  }
}
