import { Test } from '@nestjs/testing';
import { APP_GUARD } from '@nestjs/core';
import type {
  CanActivate,
  ExecutionContext,
  INestApplication,
} from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import type { AuthenticatedUser } from '../src/modules/auth/auth.types.js';
import { RolesGuard } from '../src/modules/auth/guards/roles.guard.js';
import { OrdersOperationsService } from '../src/modules/orders/orders-operations.service.js';
import {
  BuyerOrdersController,
  SellerOrdersController,
  AdminOrdersController,
} from '../src/modules/orders/orders-operations.controller.js';

class TestUserGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: AuthenticatedUser;
    }>();
    const role = request.headers['x-test-role'];
    if (role)
      request.user = {
        id: `${role.toLowerCase()}_1`,
        clerkId: 'test_clerk',
        email: 'test@example.com',
        name: 'Test User',
        role: role as AuthenticatedUser['role'],
      };
    return true;
  }
}

describe('Marketplace order route authorization (e2e)', () => {
  let app: INestApplication<App>;
  const orders = {
    buyerOrders: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    sellerOrders: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    sellerOrder: vi.fn().mockResolvedValue({ id: 'order_1' }),
    sellerStats: vi.fn().mockResolvedValue({
      gross: 0,
      platformFees: 0,
      net: 0,
      refunded: 0,
      orderCount: 0,
      last30Days: [],
    }),
    adminOrders: vi
      .fn()
      .mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20 }),
    refund: vi.fn().mockResolvedValue({ refundId: 're_1' }),
    clearReview: vi.fn().mockResolvedValue({ cleared: true }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [
        BuyerOrdersController,
        SellerOrdersController,
        AdminOrdersController,
      ],
      providers: [
        { provide: OrdersOperationsService, useValue: orders },
        { provide: APP_GUARD, useClass: TestUserGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  });

  it('allows any authenticated role to read only its own purchases', async () => {
    await request(app.getHttpServer()).get('/orders/mine').expect(403);
    await request(app.getHttpServer())
      .get('/orders/mine')
      .set('x-test-role', 'BUYER')
      .expect(200);
    expect(orders.buyerOrders).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'buyer_1' }),
      undefined,
      undefined,
    );
  });

  it('allows a seller to view seller routes and rejects a buyer with 403', async () => {
    await request(app.getHttpServer())
      .get('/sellers/me/orders')
      .set('x-test-role', 'BUYER')
      .expect(403);
    await request(app.getHttpServer())
      .get('/sellers/me/orders')
      .set('x-test-role', 'SELLER')
      .expect(200);
  });

  it('protects admin order routes from sellers and buyers', async () => {
    await request(app.getHttpServer())
      .get('/admin/orders')
      .set('x-test-role', 'SELLER')
      .expect(403);
    await request(app.getHttpServer())
      .get('/admin/orders')
      .set('x-test-role', 'BUYER')
      .expect(403);
    await request(app.getHttpServer())
      .get('/admin/orders')
      .set('x-test-role', 'ADMIN')
      .expect(200);
  });

  afterAll(async () => app.close());
});
