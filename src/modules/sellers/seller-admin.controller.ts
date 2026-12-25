import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, MaxLength, MinLength } from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { SellerAdminService } from './seller-admin.service.js';

class SellerSuspensionDto {
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason!: string;
}

@ApiTags('Admin Sellers')
@ApiBearerAuth()
@Controller('admin/sellers')
@Roles('ADMIN')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class SellerAdminController {
  constructor(private readonly sellers: SellerAdminService) {}

  @Get()
  list(
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize = 25,
  ) {
    return this.sellers.list(page, pageSize);
  }

  @Post(':id/suspend')
  suspend(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body() body: SellerSuspensionDto,
    @Req() request: Request,
  ) {
    return this.sellers.suspend(id, admin, body.reason, request.ip);
  }

  @Post(':id/unsuspend')
  unsuspend(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body() body: SellerSuspensionDto,
    @Req() request: Request,
  ) {
    return this.sellers.unsuspend(id, admin, body.reason, request.ip);
  }
}
