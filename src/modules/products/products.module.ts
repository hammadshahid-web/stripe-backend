import { Module } from '@nestjs/common';
import {
  ProductsController,
  CatalogController,
  AdminProductsController,
  AdminProductReportsController,
} from './products.controller.js';
import { ProductsService } from './products.service.js';
import { ProductsRepository } from './products.repository.js';
import { FileScannerModule } from './file-scanner.module.js';
import { StorageModule } from '../storage/storage.module.js';
import { EmailModule } from '../email/email.module.js';
@Module({
  imports: [FileScannerModule, StorageModule, EmailModule],
  controllers: [
    ProductsController,
    CatalogController,
    AdminProductsController,
    AdminProductReportsController,
  ],
  providers: [ProductsService, ProductsRepository],
})
export class ProductsModule {}
