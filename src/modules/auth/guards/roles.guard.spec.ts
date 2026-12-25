import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { RolesGuard } from './roles.guard.js';

function makeContext(role?: 'BUYER' | 'SELLER' | 'ADMIN'): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => ({
        user: role
          ? {
              id: 'u1',
              clerkId: 'clerk_1',
              email: 'a@example.com',
              name: 'A',
              role,
            }
          : undefined,
      }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows when no roles metadata is required', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext('BUYER'))).toBe(true);
  });

  it('allows a user with the required role', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['SELLER']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext('SELLER'))).toBe(true);
  });

  it('allows ADMIN when SELLER is required', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['SELLER']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(guard.canActivate(makeContext('ADMIN'))).toBe(true);
  });

  it('rejects a buyer when SELLER is required', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['SELLER']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext('BUYER'))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects a buyer on an admin-only route with 403', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['ADMIN']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext('BUYER'))).toThrow(
      ForbiddenException,
    );
  });

  it('rejects when there is no authenticated user', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['ADMIN']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);
    expect(() => guard.canActivate(makeContext(undefined))).toThrow(
      ForbiddenException,
    );
  });
});
