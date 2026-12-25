import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { SellersModule } from '../sellers/sellers.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { StripeModule } from '../stripe/stripe.module.js';
import { JobsModule } from './jobs.module.js';
import { ReliabilityJobsService } from './reliability-jobs.service.js';

@Module({
  imports: [
    JobsModule,
    OrdersModule,
    SellersModule,
    StorageModule,
    StripeModule,
  ],
  providers: [ReliabilityJobsService],
})
export class ReliabilityModule {}
