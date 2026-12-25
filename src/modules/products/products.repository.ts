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

  createReport(data: Prisma.ProductReportUncheckedCreateInput) {
    return this.prisma.productReport.create({ data });
  }

  listReports(input: {
    skip: number;
    take: number;
    status?: Prisma.ProductReportWhereInput['status'];
  }) {
    const where = input.status ? { status: input.status } : {};
    return Promise.all([
      this.prisma.productReport.findMany({
        where,
        skip: input.skip,
        take: input.take,
        orderBy: { createdAt: 'desc' },
        include: {
          product: {
            select: {
              id: true,
              slug: true,
              title: true,
              seller: {
                select: {
                  id: true,
                  displayName: true,
                  user: { select: { email: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.productReport.count({ where }),
    ]);
  }

  findReport(id: string) {
    return this.prisma.productReport.findUnique({
      where: { id },
      include: {
        product: { include: { seller: { include: { user: true } } } },
      },
    });
  }

  resolveReport(id: string, data: Prisma.ProductReportUncheckedUpdateInput) {
    return this.prisma.productReport.update({ where: { id }, data });
  }

  resolveReportWithProductAction(
    id: string,
    productId: string,
    data: Prisma.ProductReportUncheckedUpdateInput,
    unpublish: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      if (unpublish) {
        await tx.product.updateMany({
          where: { id: productId, status: 'PUBLISHED' },
          data: { status: 'DRAFT', publishedAt: null },
        });
      }
      return tx.productReport.update({ where: { id }, data });
    });
  }
}
