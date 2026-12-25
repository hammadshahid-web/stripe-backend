import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Header,
  Param,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { UsersService } from './users.service.js';
import { UserDeletionService } from './user-deletion.service.js';

@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly deletion: UserDeletionService,
  ) {}

  @Get('me')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }

  @Get('me/export')
  @Header('Cache-Control', 'private, no-store')
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  exportMyData(@CurrentUser() user: AuthenticatedUser) {
    return this.deletion.exportData(user.id);
  }

  @Delete('me')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 2, ttl: 3_600_000 } })
  deleteMyAccount(
    @CurrentUser() user: AuthenticatedUser,
    @Req() request: Request,
  ) {
    return this.deletion.request(user.id, user.clerkId, request.ip);
  }

  @Patch(':id/role')
  @Roles('ADMIN')
  async updateRole(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateRoleDto,
    @Req() request: Request,
  ) {
    const user = await this.usersService.updateRole(
      actor,
      id,
      body.role,
      request.ip,
    );
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }
}
