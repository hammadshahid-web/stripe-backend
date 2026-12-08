import { Module } from '@nestjs/common';
import { ORDERS_REPOSITORY } from './orders.constants.js';
import { InMemoryOrdersRepository } from './orders.repository.js';
import { DeliveryService } from './delivery.service.js';
import { OrdersService } from './orders.service.js';

@Module({
  providers: [
    { provide: ORDERS_REPOSITORY, useClass: InMemoryOrdersRepository },
    DeliveryService,
    OrdersService,
  ],
  exports: [ORDERS_REPOSITORY, OrdersService],
})
export class OrdersModule {}
