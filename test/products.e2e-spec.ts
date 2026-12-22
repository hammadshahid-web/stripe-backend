import {
  CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import {
  ProductsController,
  CatalogController,
  AdminProductsController,
} from '../src/modules/products/products.controller.js';
import { ProductsService } from '../src/modules/products/products.service.js';
import type { AuthenticatedUser } from '../src/modules/auth/auth.types.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { IS_PUBLIC_KEY } from '../src/modules/auth/decorators/public.decorator.js';

@Injectable()
class TestAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | string[] | undefined>;
      user?: AuthenticatedUser;
    }>();
    const roleHeader = request.headers['x-test-role'];
    if (typeof roleHeader !== 'string')
      throw new UnauthorizedException('Missing test identity.');
    const role = roleHeader.toUpperCase();
    if (role !== 'BUYER' && role !== 'SELLER' && role !== 'ADMIN')
      throw new UnauthorizedException('Invalid test identity.');
    request.user = {
      id: `user_${role.toLowerCase()}`,
      clerkId: `clerk_${role.toLowerCase()}`,
      email: `${role.toLowerCase()}@example.test`,
      name: role,
      role,
    };
    return true;
  }
}

describe('Products routes (e2e)', () => {
  let app: INestApplication<App>;
  const safeProduct = {
    id: 'p1',
    slug: 'example-a1b2c3',
    title: 'Example',
    description: 'A product description that is long enough.',
    priceInCents: 1000,
    currency: 'usd',
    status: 'DRAFT',
    hasFile: true,
    hasCoverImage: false,
  };
  const service = {
    create: vi.fn().mockResolvedValue(safeProduct),
    mine: vi
      .fn()
      .mockResolvedValue({
        items: [safeProduct],
        total: 1,
        page: 1,
        pageSize: 20,
      }),
    get: vi.fn().mockResolvedValue(safeProduct),
    update: vi.fn().mockResolvedValue(safeProduct),
    delete: vi.fn().mockResolvedValue({ deleted: true }),
    uploadUrl: vi
      .fn()
      .mockResolvedValue({
        url: 'http://storage.test',
        fields: {},
        key: 'files/seller/p1/test.pdf',
      }),
    uploadComplete: vi.fn().mockResolvedValue(safeProduct),
    submit: vi
      .fn()
      .mockResolvedValue({ ...safeProduct, status: 'PENDING_REVIEW' }),
    withdraw: vi.fn().mockResolvedValue(safeProduct),
    catalog: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    catalogItem: vi.fn().mockResolvedValue(safeProduct),
    adminQueue: vi.fn().mockResolvedValue([]),
    adminAction: vi.fn().mockResolvedValue(safeProduct),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [
        ProductsController,
        CatalogController,
        AdminProductsController,
      ],
      providers: [
        { provide: ProductsService, useValue: service },
        TestAuthGuard,
        RolesGuard,
        { provide: APP_GUARD, useExisting: TestAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  it('returns 401 for an unauthenticated seller-route request', async () => {
    await request(app.getHttpServer()).get('/products/mine').expect(401);
  });

  it('returns 403 when a buyer requests seller products', async () => {
    await request(app.getHttpServer())
      .get('/products/mine')
      .set('x-test-role', 'buyer')
      .expect(403);
  });

  it('allows a seller to read their product and omits private storage keys', async () => {
    const response = await request(app.getHttpServer())
      .get('/products/p1')
      .set('x-test-role', 'seller')
      .expect(200);
    expect(response.body).toMatchObject({ id: 'p1', hasFile: true });
    expect(response.body).not.toHaveProperty('fileKey');
    expect(response.body).not.toHaveProperty('coverImageKey');
  });

  it('allows unauthenticated access to the public catalog', async () => {
    const response = await request(app.getHttpServer())
      .get('/catalog/products')
      .expect(200);
    expect(response.body).toMatchObject({ items: [], total: 0 });
  });

  it('restricts the admin queue to admins', async () => {
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('x-test-role', 'seller')
      .expect(403);
    await request(app.getHttpServer())
      .get('/admin/products')
      .set('x-test-role', 'admin')
      .expect(200);
  });

  afterAll(async () => {
    await app.close();
  });
});
