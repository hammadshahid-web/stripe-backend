import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import type { Order } from './order.types.js';

@Injectable()
export class DeliveryService {
  constructor(private readonly logger: PinoLogger) {}

  async sendDownloadEmail(order: Order, eventId?: string): Promise<void> {
    // TODO: Replace this placeholder with the real email and download-delivery provider.
    this.logger.info(
      {
        orderId: order.id,
        eventId: eventId ?? null,
        planId: order.planId,
      },
      `would send download email for plan ${order.planId}`,
    );
  }
}
