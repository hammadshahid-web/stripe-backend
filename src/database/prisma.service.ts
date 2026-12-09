import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { AppConfigService } from '../config/configuration.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configuration: AppConfigService) {
    const connectionString = configuration.database.url;
    if (!connectionString) {
      throw new Error(
        'DATABASE_URL is required unless NODE_ENV=test; in test, DATABASE_URL_TEST can be used.',
      );
    }

    super({
      adapter: new PrismaPg({ connectionString }),
      // Webhook transactions can arrive while a remote pooled database is
      // waking up or briefly busy. Allow a reasonable connection-acquisition
      // window so Stripe can receive a successful acknowledgement.
      transactionOptions: { maxWait: 10_000, timeout: 15_000 },
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
