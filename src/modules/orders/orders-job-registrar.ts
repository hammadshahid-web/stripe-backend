import { Injectable, type OnModuleInit } from '@nestjs/common';
import { JobsRegistryService } from '../jobs/jobs-registry.service.js';
import { MarketplaceOrdersService } from './marketplace-orders.service.js';

@Injectable()
export class OrdersJobRegistrar implements OnModuleInit {
  constructor(
    private readonly registry: JobsRegistryService,
    private readonly marketplace: MarketplaceOrdersService,
  ) {}

  onModuleInit(): void {
    this.registry.register('deliver-order', async (job) => {
      const orderId = job.data.orderId;
      if (typeof orderId !== 'string')
        throw new Error('deliver-order requires an orderId.');
      await this.marketplace.deliverOrder(
        orderId,
        job.retryCount,
        job.data.force === true,
      );
    });
  }
}
