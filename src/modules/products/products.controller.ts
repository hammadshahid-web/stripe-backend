import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { ProductsService } from './products.service.js';
import {
  CreateProductDto,
  RejectProductDto,
  UnpublishProductDto,
  UpdateProductDto,
  UploadCompleteDto,
  UploadUrlDto,
} from './dto/product.dto.js';

@ApiTags('Products')
@ApiBearerAuth()
@Controller('products')
@Roles('SELLER', 'ADMIN')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}
  @Post() create(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: CreateProductDto,
  ) {
    return this.products.create(u, b);
  }
  @Get('mine') mine(
    @CurrentUser() u: AuthenticatedUser,
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('status') status?: string,
  ) {
    return this.products.mine(u, page, status);
  }
  @Post(':id/upload-url')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  uploadUrl(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Body() b: UploadUrlDto,
  ) {
    return this.products.uploadUrl(u, id, b);
  }
  @Post(':id/upload-complete')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  complete(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Body() b: UploadCompleteDto,
  ) {
    return this.products.uploadComplete(u, id, b.kind, b.key);
  }
  @Post(':id/submit') submit(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.products.submit(u, id);
  }
  @Post(':id/withdraw') withdraw(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.products.withdraw(u, id);
  }
  @Get(':id') get(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.products.get(u, id);
  }
  @Patch(':id') update(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Body() b: UpdateProductDto,
  ) {
    return this.products.update(u, id, b);
  }
  @Delete(':id') delete(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.products.delete(u, id);
  }
}
@ApiTags('Catalog')
@Controller('catalog/products')
export class CatalogController {
  constructor(private readonly products: ProductsService) {}
  @Public() @Get() @Throttle({ default: { limit: 30, ttl: 60_000 } }) list(
    @Query('q') q?: string,
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('sort') sort = 'newest',
  ) {
    return this.products.catalog(q, page, sort);
  }
  @Public()
  @Get(':slug')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  item(@Param('slug') slug: string) {
    return this.products.catalogItem(slug);
  }
}
@ApiTags('Admin Products')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/products')
export class AdminProductsController {
  constructor(private readonly products: ProductsService) {}
  @Get() queue(@Query('status') status?: string) {
    return this.products.adminQueue(status);
  }
  @Post(':id/approve') approve(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.products.adminAction(u, id, 'approve');
  }
  @Post(':id/reject') reject(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Body() b: RejectProductDto,
  ) {
    return this.products.adminAction(u, id, 'reject', b.reason);
  }
  @Post(':id/unpublish') unpublish(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id') id: string,
    @Body() b: UnpublishProductDto,
  ) {
    return this.products.adminAction(u, id, 'unpublish', b.reason);
  }
}
