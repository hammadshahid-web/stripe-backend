import { Injectable } from '@nestjs/common';
import { Prisma, ProductStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class ProductsRepository {
  constructor(private readonly prisma: PrismaService) {}

  findSellerByUserId(userId: string) {
    return this.prisma.seller.findUnique({ where: { userId } });
  }

  findSellerById(id: string) {
    return this.prisma.seller.findUnique({ where: { id } });
  }

  findById(id: string, sellerId?: string) {
    return this.prisma.product.findFirst({
      where: { id, ...(sellerId ? { sellerId } : {}) },
    });
  }

  findBySlug(slug: string) {
    return this.prisma.product.findUnique({
      where: { slug },
      select: { id: true },
    });
  }

  create(data: Prisma.ProductUncheckedCreateInput) {
    return this.prisma.product.create({ data });
  }

  update(id: string, data: Prisma.ProductUncheckedUpdateInput) {
    return this.prisma.product.update({ where: { id }, data });
  }

  delete(id: string) {
    return this.prisma.product.delete({ where: { id } });
  }

  countOrders(productId: string) {
    return this.prisma.order.count({ where: { productId } });
  }

  listMine(
    sellerId: string,
    skip: number,
    take: number,
    status?: ProductStatus,
  ) {
    return this.prisma.product.findMany({
      where: { sellerId, ...(status ? { status } : {}) },
      skip,
      take,
      orderBy: { updatedAt: 'desc' },
    });
  }

  countMine(sellerId: string, status?: ProductStatus) {
    return this.prisma.product.count({
      where: { sellerId, ...(status ? { status } : {}) },
    });
  }

  listCatalog(
    where: Prisma.ProductWhereInput,
    skip: number,
    take: number,
    orderBy: Prisma.ProductOrderByWithRelationInput,
  ) {
    return this.prisma.product.findMany({
      where,
      skip,
      take,
      orderBy,
      include: { seller: { select: { displayName: true } } },
    });
  }

  countCatalog(where: Prisma.ProductWhereInput) {
    return this.prisma.product.count({ where });
  }

  findCatalogBySlug(slug: string) {
    return this.prisma.product.findFirst({
      where: { slug, status: 'PUBLISHED' },
      include: { seller: { select: { displayName: true } } },
    });
  }

  listAdmin(status: ProductStatus) {
    return this.prisma.product.findMany({
      where: { status },
      include: { seller: { select: { displayName: true } } },
      orderBy: { updatedAt: 'asc' },
    });
  }

  findAdminProduct(id: string) {
    return this.prisma.product.findUnique({
      where: { id },
      include: { seller: true },
    });
  }
}
