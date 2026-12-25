import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { OrdersOperationsService } from './orders-operations.service.js';
import {
  AdminOrdersQueryDto,
  ClearReviewDto,
  PaginationDto,
  RefundOrderDto,
} from './dto/order.dto.js';

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class BuyerOrdersController {
  constructor(private readonly orders: OrdersOperationsService) {}

  @Get('mine')
  @Roles('BUYER', 'SELLER', 'ADMIN')
  mine(@CurrentUser() user: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.orders.buyerOrders(user, query.page, query.pageSize);
  }
}

@ApiTags('Seller Orders')
@ApiBearerAuth()
@Controller('sellers/me')
@Roles('SELLER')
export class SellerOrdersController {
  constructor(private readonly orders: OrdersOperationsService) {}

  @Get('orders')
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: PaginationDto) {
    return this.orders.sellerOrders(user, query.page, query.pageSize);
  }

  @Get('orders/:id')
  get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.orders.sellerOrder(user, id);
  }

  @Get('stats')
  stats(@CurrentUser() user: AuthenticatedUser) {
    return this.orders.sellerStats(user);
  }
}

@ApiTags('Admin Orders')
@ApiBearerAuth()
@Controller('admin/orders')
@Roles('ADMIN')
export class AdminOrdersController {
  constructor(private readonly orders: OrdersOperationsService) {}

  @Get()
  list(@Query() query: AdminOrdersQueryDto) {
    return this.orders.adminOrders(query);
  }

  @Get('anomalies')
  anomalies(@Query() query: PaginationDto) {
    return this.orders.anomalies(query.page, query.pageSize);
  }

  @Post(':id/refund')
  refund(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: RefundOrderDto,
  ) {
    return this.orders.refund(id, admin, body);
  }

  @Post(':id/clear-review')
  clearReview(
    @CurrentUser() admin: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: ClearReviewDto,
  ) {
    return this.orders.clearReview(id, admin, body.note);
  }
}
