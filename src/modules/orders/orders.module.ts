import { Module } from '@nestjs/common';
import { ORDERS_REPOSITORY } from './orders.constants.js';
import { PrismaOrdersRepository } from './prisma-orders.repository.js';
import { DeliveryService } from './delivery.service.js';
import { OrdersService } from './orders.service.js';
import { MarketplaceOrdersService } from './marketplace-orders.service.js';
import { EmailModule } from '../email/email.module.js';
import { StripeCoreModule } from '../stripe/stripe-core.module.js';
import {
  BuyerOrdersController,
  SellerOrdersController,
  AdminOrdersController,
} from './orders-operations.controller.js';
import { OrdersOperationsService } from './orders-operations.service.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { OrdersJobRegistrar } from './orders-job-registrar.js';

@Module({
  imports: [EmailModule, StripeCoreModule, JobsModule],
  controllers: [
    BuyerOrdersController,
    SellerOrdersController,
    AdminOrdersController,
  ],
  providers: [
    { provide: ORDERS_REPOSITORY, useClass: PrismaOrdersRepository },
    DeliveryService,
    OrdersService,
    MarketplaceOrdersService,
    OrdersOperationsService,
    OrdersJobRegistrar,
  ],
  exports: [
    ORDERS_REPOSITORY,
    OrdersService,
    MarketplaceOrdersService,
    OrdersOperationsService,
  ],
})
export class OrdersModule {}
