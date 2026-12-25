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
  BadRequestException,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Request } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import type { ProductReportStatus } from '../../generated/prisma/client.js';
import { ProductsService } from './products.service.js';
import {
  CreateProductDto,
  RejectProductDto,
  UnpublishProductDto,
  UpdateProductDto,
  UploadCompleteDto,
  UploadUrlDto,
} from './dto/product.dto.js';

class ProductReportDto {
  @IsIn(['copyright', 'malware', 'scam', 'prohibited', 'other']) reason!:
    'copyright' | 'malware' | 'scam' | 'prohibited' | 'other';
  @IsOptional() @IsString() @MaxLength(1000) details?: string;
  @IsOptional() @IsEmail() @MaxLength(254) contactEmail?: string;
}

class ResolveProductReportDto {
  @IsIn(['REVIEWED', 'ACTIONED', 'DISMISSED']) status!: ProductReportStatus;
  @IsString() @MinLength(5) @MaxLength(1000) note!: string;
  @IsOptional() @IsBoolean() unpublish?: boolean;
}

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

  @OptionalAuth()
  @Post(':id/report')
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } })
  report(
    @Param('id') id: string,
    @Body() body: ProductReportDto,
    @Req() request: Request & { user?: AuthenticatedUser },
  ) {
    const reason = body.reason.toUpperCase() as
      'COPYRIGHT' | 'MALWARE' | 'SCAM' | 'PROHIBITED' | 'OTHER';
    return this.products.reportProduct(
      id,
      { reason, details: body.details, contactEmail: body.contactEmail },
      request.user?.id,
    );
  }
}
@ApiTags('Admin Products')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/products')
@Throttle({ default: { limit: 30, ttl: 60_000 } })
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

@ApiTags('Admin Product Reports')
@ApiBearerAuth()
@Roles('ADMIN')
@Controller('admin/product-reports')
@Throttle({ default: { limit: 20, ttl: 60_000 } })
export class AdminProductReportsController {
  constructor(private readonly products: ProductsService) {}
  @Get()
  list(
    @Query('page', new ParseIntPipe({ optional: true })) page = 1,
    @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize = 25,
    @Query('status') status?: ProductReportStatus,
  ) {
    if (
      status &&
      !['OPEN', 'REVIEWED', 'ACTIONED', 'DISMISSED'].includes(status)
    )
      throw new BadRequestException('Invalid report status.');
    return this.products.adminReports({ page, pageSize, status });
  }
  @Post(':id/resolve')
  resolve(
    @Param('id') id: string,
    @CurrentUser() admin: AuthenticatedUser,
    @Body() body: ResolveProductReportDto,
    @Req() request: Request,
  ) {
    return this.products.resolveReport(
      id,
      admin,
      {
        status: body.status,
        note: body.note,
        unpublish: body.unpublish === true,
      },
      request.ip,
    );
  }
}
