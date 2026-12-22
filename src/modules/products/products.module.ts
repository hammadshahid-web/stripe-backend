import { Module } from '@nestjs/common';
import {
  ProductsController,
  CatalogController,
  AdminProductsController,
} from './products.controller.js';
import { ProductsService } from './products.service.js';
import { ProductsRepository } from './products.repository.js';
@Module({
  controllers: [ProductsController, CatalogController, AdminProductsController],
  providers: [ProductsService, ProductsRepository],
})
export class ProductsModule {}
