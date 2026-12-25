import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AppConfigService } from '../../config/configuration.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import {
  STORAGE_SERVICE,
  type StorageService,
} from '../storage/storage.service.js';
import type { CreateProductDto, UpdateProductDto } from './dto/product.dto.js';
import { ProductStatus } from '../../generated/prisma/client.js';
import {
  coverKey,
  hasValidMagic,
  isProductContentType,
  productKey,
  sanitizeFileName,
} from './product-files.js';
import { assertProductTransition, canEditProduct } from './product-state.js';
import { ProductsRepository } from './products.repository.js';
import { AuditService } from '../audit/audit.service.js';
import { FILE_SCANNER, type FileScanner } from './file-scanner.js';
import { EmailService, escapeHtml } from '../email/email.service.js';
import type {
  ProductReportReason,
  ProductReportStatus,
} from '../../generated/prisma/client.js';

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);
  private readonly reportLogger = new Logger('ProductReport');

  constructor(
    private readonly repository: ProductsRepository,
    private readonly config: AppConfigService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
    @Inject(FILE_SCANNER) private readonly scanner: FileScanner,
    private readonly audit: AuditService,
    private readonly email: EmailService,
  ) {}

  private safeProduct<
    T extends {
      fileKey: string | null;
      coverImageKey: string | null;
      fileSize?: bigint | null;
    },
  >(product: T) {
    const { fileKey, coverImageKey, fileSize, ...safe } = product;
    return {
      ...safe,
      hasFile: Boolean(fileKey),
      hasCoverImage: Boolean(coverImageKey),
      ...(fileSize !== undefined
        ? { fileSize: fileSize === null ? null : Number(fileSize) }
        : {}),
    };
  }

  private async seller(user: AuthenticatedUser) {
    const seller = await this.repository.findSellerByUserId(user.id);
    if (!seller) throw new NotFoundException('Seller profile not found.');
    return seller;
  }

  private async owned(user: AuthenticatedUser, id: string) {
    const seller = user.role === 'ADMIN' ? null : await this.seller(user);
    const product = await this.repository.findById(id, seller?.id);
    if (!product) throw new NotFoundException('Product not found.');
    return product;
  }

  private slugBase(title: string) {
    return (
      title
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 70) || 'product'
    );
  }

  private async createSlug(title: string) {
    const base = this.slugBase(title);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const slug = `${base}-${randomBytes(3).toString('hex')}`;
      if (!(await this.repository.findBySlug(slug))) return slug;
    }
    throw new ConflictException(
      'Could not generate a unique product URL. Try again.',
    );
  }

  async create(user: AuthenticatedUser, dto: CreateProductDto) {
    const seller = await this.seller(user);
    const product = await this.repository.create({
      sellerId: seller.id,
      slug: await this.createSlug(dto.title),
      title: dto.title.trim(),
      description: dto.description.trim(),
      priceInCents: dto.priceInCents,
    });
    return this.safeProduct(product);
  }

  async mine(user: AuthenticatedUser, page = 1, status?: string) {
    const seller = await this.seller(user);
    if (!Number.isInteger(page) || page < 1 || page > 10000)
      throw new BadRequestException('page must be a positive integer.');
    if (
      status &&
      !Object.values(ProductStatus).includes(status as ProductStatus)
    )
      throw new BadRequestException('Invalid product status.');
    const selectedStatus = status as ProductStatus | undefined;
    const [items, total] = await Promise.all([
      this.repository.listMine(seller.id, (page - 1) * 20, 20, selectedStatus),
      this.repository.countMine(seller.id, selectedStatus),
    ]);
    return {
      items: items.map((product) => this.safeProduct(product)),
      total,
      page,
      pageSize: 20,
    };
  }

  async get(user: AuthenticatedUser, id: string) {
    return this.safeProduct(await this.owned(user, id));
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateProductDto) {
    const product = await this.owned(user, id);
    if (!canEditProduct(product.status))
      throw new ConflictException(
        'Withdraw this product before editing a product under review or published.',
      );
    const updated = await this.repository.update(id, {
      ...(dto.title
        ? { title: dto.title.trim(), slug: await this.createSlug(dto.title) }
        : {}),
      ...(dto.description ? { description: dto.description.trim() } : {}),
      ...(dto.priceInCents !== undefined
        ? { priceInCents: dto.priceInCents }
        : {}),
    });
    return this.safeProduct(updated);
  }

  async delete(user: AuthenticatedUser, id: string) {
    const product = await this.owned(user, id);
    if (await this.repository.countOrders(id)) {
      assertProductTransition(product.status, 'ARCHIVED');
      return this.safeProduct(
        await this.repository.update(id, { status: 'ARCHIVED' }),
      );
    }
    await this.repository.delete(id);
    await Promise.all(
      [product.fileKey, product.coverImageKey]
        .filter((key): key is string => Boolean(key))
        .map((key) => this.storage.delete(key).catch(() => undefined)),
    );
    return { deleted: true };
  }

  async uploadUrl(
    user: AuthenticatedUser,
    id: string,
    dto: {
      kind: 'file' | 'cover';
      fileName: string;
      contentType: string;
      size: number;
    },
  ) {
    const product = await this.owned(user, id);
    if (!canEditProduct(product.status))
      throw new ConflictException(
        'Withdraw the product before replacing files.',
      );
    const maxBytes =
      (dto.kind === 'file'
        ? this.config.storage.maxProductFileMb
        : this.config.storage.maxCoverImageMb) *
      1024 *
      1024;
    if (!isProductContentType(dto.contentType, dto.kind))
      throw new BadRequestException('Unsupported upload content type.');
    if (dto.size > maxBytes)
      throw new BadRequestException(
        'Upload exceeds the configured file size limit.',
      );
    const key =
      dto.kind === 'file'
        ? productKey(product.sellerId, product.id, dto.fileName)
        : coverKey(product.sellerId, product.id, dto.contentType);
    return {
      ...(await this.storage.createUpload(key, dto.contentType, maxBytes, {
        publicRead: dto.kind === 'cover',
      })),
      key,
    };
  }

  async uploadComplete(
    user: AuthenticatedUser,
    id: string,
    kind: 'file' | 'cover',
    key: string,
  ) {
    const product = await this.owned(user, id);
    const prefix = `${kind === 'file' ? 'files' : 'covers'}/${product.sellerId}/${product.id}/`;
    if (!key.startsWith(prefix) || key.includes('..'))
      throw new NotFoundException('Upload not found.');
    try {
      const metadata = await this.storage.head(key);
      const maxBytes =
        (kind === 'file'
          ? this.config.storage.maxProductFileMb
          : this.config.storage.maxCoverImageMb) *
        1024 *
        1024;
      if (
        metadata.size < 1 ||
        metadata.size > maxBytes ||
        !metadata.contentType ||
        !isProductContentType(metadata.contentType, kind)
      )
        throw new BadRequestException('Uploaded file metadata is invalid.');
      const signatureBytes = kind === 'file' ? 8 : 12;
      if (
        !hasValidMagic(
          await this.storage.firstBytes(key, signatureBytes),
          metadata.contentType,
        )
      )
        throw new BadRequestException(
          'Uploaded contents do not match the declared type.',
        );
      if (kind === 'file') await this.scanner.scan(key);
      const data =
        kind === 'file'
          ? {
              fileKey: key,
              fileName: sanitizeFileName(
                key
                  .split('/')
                  .pop()!
                  .replace(/^[0-9a-f-]{36}-/i, ''),
              ),
              fileSize: BigInt(metadata.size),
              fileContentType: metadata.contentType,
              fileUploadedAt: new Date(),
            }
          : { coverImageKey: key };
      const updated = await this.repository.update(id, data);
      const previous =
        kind === 'file' ? product.fileKey : product.coverImageKey;
      if (previous && previous !== key)
        await this.storage.delete(previous).catch(() => undefined);
      return this.safeProduct(updated);
    } catch (error) {
      await this.storage.delete(key).catch(() => undefined);
      throw error;
    }
  }

  async submit(user: AuthenticatedUser, id: string) {
    const product = await this.owned(user, id);
    assertProductTransition(product.status, 'PENDING_REVIEW');
    if (!product.fileKey || !product.title || product.description.length < 20)
      throw new BadRequestException(
        'Add product details and upload the product file before submitting.',
      );
    const seller = await this.repository.findSellerById(product.sellerId);
    if (!seller?.chargesEnabled)
      throw new BadRequestException(
        'Finish Stripe seller onboarding before submitting products for review.',
      );
    return this.safeProduct(
      await this.repository.update(id, {
        status: 'PENDING_REVIEW',
        rejectionReason: null,
      }),
    );
  }

  async withdraw(user: AuthenticatedUser, id: string) {
    const product = await this.owned(user, id);
    assertProductTransition(product.status, 'DRAFT');
    return this.safeProduct(
      await this.repository.update(id, { status: 'DRAFT' }),
    );
  }

  async catalog(query?: string, page = 1, sort = 'newest') {
    if (!Number.isInteger(page) || page < 1 || page > 10000)
      throw new BadRequestException('page must be a positive integer.');
    if (!['newest', 'price-asc', 'price-desc'].includes(sort))
      throw new BadRequestException('Invalid catalog sort.');
    const where = {
      status: 'PUBLISHED' as const,
      ...(query
        ? { title: { contains: query, mode: 'insensitive' as const } }
        : {}),
    };
    const orderBy =
      sort === 'price-asc'
        ? { priceInCents: 'asc' as const }
        : sort === 'price-desc'
          ? { priceInCents: 'desc' as const }
          : { publishedAt: 'desc' as const };
    const [items, total] = await Promise.all([
      this.repository.listCatalog(where, (page - 1) * 20, 20, orderBy),
      this.repository.countCatalog(where),
    ]);
    return {
      items: items.map((product) => ({
        id: product.id,
        slug: product.slug,
        title: product.title,
        description: product.description.slice(0, 240),
        priceInCents: product.priceInCents,
        currency: product.currency,
        coverUrl: product.coverImageKey
          ? this.storage.publicUrl(product.coverImageKey)
          : null,
        seller: { displayName: product.seller.displayName },
      })),
      total,
      page,
      pageSize: 20,
    };
  }

  async catalogItem(slug: string) {
    const product = await this.repository.findCatalogBySlug(slug);
    if (!product) throw new NotFoundException('Product not found.');
    return {
      id: product.id,
      slug: product.slug,
      title: product.title,
      description: product.description,
      priceInCents: product.priceInCents,
      currency: product.currency,
      coverUrl: product.coverImageKey
        ? this.storage.publicUrl(product.coverImageKey)
        : null,
      seller: { displayName: product.seller.displayName },
    };
  }

  async reportProduct(
    productId: string,
    input: {
      reason: ProductReportReason;
      details?: string;
      contactEmail?: string;
    },
    reporterUserId?: string,
  ) {
    const product = await this.repository.findById(productId);
    if (!product || product.status !== 'PUBLISHED')
      throw new NotFoundException('Product not found.');
    return this.repository.createReport({
      productId,
      reporterUserId: reporterUserId ?? null,
      reason: input.reason,
      details: input.details?.trim() || null,
      contactEmail: input.contactEmail?.trim().toLowerCase() || null,
    });
  }

  async adminReports(input: {
    page: number;
    pageSize: number;
    status?: ProductReportStatus;
  }) {
    if (
      !Number.isInteger(input.page) ||
      input.page < 1 ||
      input.page > 100_000 ||
      !Number.isInteger(input.pageSize) ||
      input.pageSize < 1 ||
      input.pageSize > 100
    )
      throw new BadRequestException('Invalid pagination.');
    const [items, total] = await this.repository.listReports({
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
      status: input.status,
    });
    return { items, total, page: input.page, pageSize: input.pageSize };
  }

  async resolveReport(
    reportId: string,
    admin: AuthenticatedUser,
    input: { status: ProductReportStatus; note: string; unpublish: boolean },
    ip?: string,
  ) {
    const report = await this.repository.findReport(reportId);
    if (!report) throw new NotFoundException('Report not found.');
    if (report.status === 'ACTIONED' || report.status === 'DISMISSED')
      throw new ConflictException('This report has already been closed.');
    const note = input.note.trim();
    if (note.length < 5 || note.length > 1000)
      throw new BadRequestException(
        'Resolution note must be between 5 and 1000 characters.',
      );
    await this.repository.resolveReportWithProductAction(
      reportId,
      report.productId,
      {
        status: input.status,
        resolutionNote: note,
        resolvedById: admin.id,
        resolvedAt: new Date(),
      },
      input.unpublish,
    );
    await this.audit.record({
      actorUserId: admin.id,
      action: 'product_report.resolved',
      entityType: 'product_report',
      entityId: reportId,
      metadata: { status: input.status, unpublish: input.unpublish, note },
      ip,
    });
    if (input.unpublish) {
      const title = escapeHtml(report.product.title);
      try {
        await this.email.send({
          to: report.product.seller.user.email,
          subject: 'A product listing was unpublished',
          text: `Your product "${report.product.title}" was unpublished after a marketplace report review.`,
          html: `<p>Your product <strong>${title}</strong> was unpublished after a marketplace report review.</p>`,
        });
      } catch (error: unknown) {
        this.reportLogger.warn(
          {
            errorType: error instanceof Error ? error.name : 'UnknownError',
            reportId,
          },
          'Seller notification email failed after product report action',
        );
      }
    }
    return {
      resolved: true,
      status: input.status,
      unpublished: input.unpublish,
    };
  }

  async adminQueue(status = 'PENDING_REVIEW') {
    if (!Object.values(ProductStatus).includes(status as ProductStatus))
      throw new BadRequestException('Invalid product status.');
    return (await this.repository.listAdmin(status as ProductStatus)).map(
      (product) => this.safeProduct(product),
    );
  }

  async adminAction(
    admin: AuthenticatedUser,
    id: string,
    action: 'approve' | 'reject' | 'unpublish',
    reason?: string,
  ) {
    const product = await this.repository.findAdminProduct(id);
    if (!product) throw new NotFoundException('Product not found.');
    const nextStatus =
      action === 'approve'
        ? 'PUBLISHED'
        : action === 'reject'
          ? 'REJECTED'
          : 'DRAFT';
    assertProductTransition(product.status, nextStatus);
    if (action === 'approve' && !product.seller.chargesEnabled)
      throw new BadRequestException(
        'Seller must finish Stripe onboarding before approval.',
      );
    const cleanReason = reason?.trim();
    if (
      action !== 'approve' &&
      (!cleanReason || cleanReason.length < 10 || cleanReason.length > 500)
    )
      throw new BadRequestException(
        'A reason between 10 and 500 characters is required.',
      );
    const updated = await this.repository.update(id, {
      status: nextStatus,
      rejectionReason: action === 'reject' ? cleanReason : null,
      publishedAt: action === 'approve' ? new Date() : null,
    });
    await this.audit.record({
      actorUserId: admin.id,
      action: `product.${action}`,
      entityType: 'product',
      entityId: id,
      metadata: cleanReason ? { reason: cleanReason } : undefined,
    });
    return this.safeProduct(updated);
  }
}
