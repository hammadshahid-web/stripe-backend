import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Order } from './order.types.js';

@Injectable()
export class DeliveryService {
  constructor(private readonly logger: PinoLogger) {}

  async sendDownloadEmail(order: Order): Promise<void> {
    // TODO: Replace this placeholder with the real email and download-delivery provider.
    this.logger.info(
      {
        email: order.customerEmail,
        planId: order.planId,
        orderId: order.id,
      },
      `would send download email to ${order.customerEmail ?? '<unknown>'} for plan ${order.planId}`,
    );
  }
}
