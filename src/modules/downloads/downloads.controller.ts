import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Header,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { DownloadsService } from './downloads.service.js';
import { RedeemDownloadDto, ResendDownloadDto } from './dto/download.dto.js';

@ApiTags('Downloads')
@Controller('downloads')
export class DownloadsController {
  constructor(private readonly downloads: DownloadsService) {}

  @Post('redeem')
  @Header('Cache-Control', 'private, no-store')
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Redeem a single-use-count download token for a short-lived signed URL',
  })
  @ApiOkResponse({
    schema: {
      example: {
        url: 'https://storage.example/signed',
        fileName: 'product.zip',
      },
    },
  })
  redeem(
    @Body() body: RedeemDownloadDto,
    @Req() request: Request,
  ): Promise<{ url: string; fileName: string }> {
    return this.downloads.redeem(body.token, request.ip ?? 'unknown');
  }

  @Post('resend')
  @Public()
  @HttpCode(HttpStatus.OK)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Request a fresh purchase download link without revealing account existence',
  })
  resend(
    @Body() body: ResendDownloadDto,
    @Req() request: Request,
  ): Promise<{ message: string }> {
    return this.downloads.resendByEmail(body.email, request.ip ?? 'unknown');
  }
}

@ApiTags('Orders')
@Controller('orders')
export class BuyerOrdersController {
  constructor(private readonly downloads: DownloadsService) {}

  @Post(':id/resend')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 3_600_000 } })
  @ApiOperation({
    summary: 'Resend the download link for the signed-in buyer’s order',
  })
  resend(
    @Param('id') orderId: string,
    @CurrentUser() buyer: AuthenticatedUser,
  ): Promise<{ message: string }> {
    return this.downloads.resendOwnedOrder(orderId, buyer);
  }
}
