import { vi } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import type { User } from '../../generated/prisma/client.js';
import { UsersService } from './users.service.js';

const { getUserMock, createClerkClientMock } = vi.hoisted(() => {
  const getUserMock = vi.fn();
  const createClerkClientMock = vi.fn(() => ({
    users: { getUser: getUserMock },
  }));
  return { getUserMock, createClerkClientMock };
});

vi.mock('@clerk/backend', () => ({
  createClerkClient: createClerkClientMock,
}));

function makeDbUser(overrides: Partial<User> = {}): User {
  return {
    id: 'usr_1',
    clerkId: 'clerk_1',
    email: 'person@example.com',
    name: 'Person Example',
    role: 'BUYER',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null,
    ...overrides,
  };
}

function makeService(options?: { adminEmails?: string[] }) {
  const usersRepository = {
    findByClerkId: vi.fn(),
    findById: vi.fn(),
    create: vi.fn(),
    updateRole: vi.fn(),
    syncProfileByClerkId: vi.fn(),
    anonymizeByClerkId: vi.fn(),
  };

  const config = {
    values: {
      clerk: {
        secretKey: 'sk_test_123',
        publishableKey: 'pk_test_123',
        webhookSigningSecret: 'whsec_123',
        adminEmails: options?.adminEmails ?? [],
      },
    },
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    error: vi.fn(),
  };

  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new UsersService(
    usersRepository as never,
    config as never,
    logger as never,
    audit as never,
  );
  return { service, usersRepository, logger, audit };
}

describe('UsersService.findOrProvisionByClerkId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns an existing user without calling Clerk', async () => {
    const { service, usersRepository } = makeService();
    usersRepository.findByClerkId.mockResolvedValue(makeDbUser());

    const user = await service.findOrProvisionByClerkId('clerk_1');

    expect(user).toMatchObject({ id: 'usr_1', role: 'BUYER' });
    expect(createClerkClientMock).not.toHaveBeenCalled();
    expect(usersRepository.create).not.toHaveBeenCalled();
  });

  it('provisions a new buyer when no local user exists', async () => {
    const { service, usersRepository } = makeService();
    usersRepository.findByClerkId.mockResolvedValue(null);
    getUserMock.mockResolvedValue({
      id: 'clerk_2',
      primaryEmailAddressId: 'em_1',
      emailAddresses: [
        {
          id: 'em_1',
          emailAddress: 'new@example.com',
          verification: { status: 'verified' },
        },
      ],
      firstName: 'New',
      lastName: 'User',
      username: null,
    });
    usersRepository.create.mockResolvedValue(
      makeDbUser({
        id: 'usr_2',
        clerkId: 'clerk_2',
        email: 'new@example.com',
        name: 'New User',
        role: 'BUYER',
      }),
    );

    const user = await service.findOrProvisionByClerkId('clerk_2');

    expect(usersRepository.create).toHaveBeenCalledWith({
      clerkId: 'clerk_2',
      email: 'new@example.com',
      name: 'New User',
      role: 'BUYER',
    });
    expect(user.role).toBe('BUYER');
  });

  it('provisions an admin when verified email is in ADMIN_EMAILS', async () => {
    const { service, usersRepository } = makeService({
      adminEmails: ['admin@example.com'],
    });
    usersRepository.findByClerkId.mockResolvedValue(null);
    getUserMock.mockResolvedValue({
      id: 'clerk_admin',
      primaryEmailAddressId: 'em_1',
      emailAddresses: [
        {
          id: 'em_1',
          emailAddress: 'Admin@Example.com',
          verification: { status: 'verified' },
        },
      ],
      firstName: 'Ada',
      lastName: 'Min',
      username: null,
    });
    usersRepository.create.mockResolvedValue(
      makeDbUser({
        id: 'usr_admin',
        clerkId: 'clerk_admin',
        email: 'admin@example.com',
        name: 'Ada Min',
        role: 'ADMIN',
      }),
    );

    const user = await service.findOrProvisionByClerkId('clerk_admin');

    expect(usersRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'ADMIN', email: 'admin@example.com' }),
    );
    expect(user.role).toBe('ADMIN');
  });

  it('handles concurrent creation by returning the user created by the other request', async () => {
    const { service, usersRepository } = makeService();
    usersRepository.findByClerkId
      .mockResolvedValueOnce(null) // initial lookup
      .mockResolvedValueOnce(
        makeDbUser({
          id: 'usr_race',
          clerkId: 'clerk_race',
          email: 'race@example.com',
        }),
      ); // after P2002
    getUserMock.mockResolvedValue({
      id: 'clerk_race',
      primaryEmailAddressId: 'em_1',
      emailAddresses: [
        {
          id: 'em_1',
          emailAddress: 'race@example.com',
          verification: { status: 'verified' },
        },
      ],
      firstName: null,
      lastName: null,
      username: 'racer',
    });
    usersRepository.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: '7.10.1',
      }),
    );

    const user = await service.findOrProvisionByClerkId('clerk_race');

    expect(user).toMatchObject({ id: 'usr_race', clerkId: 'clerk_race' });
  });

  it('does not provision an admin when the verified email requirement is not met', async () => {
    const { service, usersRepository } = makeService({
      adminEmails: ['admin@example.com'],
    });
    usersRepository.findByClerkId.mockResolvedValue(null);
    getUserMock.mockResolvedValue({
      id: 'clerk_unverified_admin',
      primaryEmailAddressId: 'em_1',
      emailAddresses: [
        {
          id: 'em_1',
          emailAddress: 'admin@example.com',
          verification: { status: 'unverified' },
        },
      ],
      firstName: 'Ada',
      lastName: 'Min',
      username: null,
    });
    usersRepository.create.mockResolvedValue(
      makeDbUser({
        id: 'usr_unverified_admin',
        clerkId: 'clerk_unverified_admin',
        email: 'admin@example.com',
        role: 'BUYER',
      }),
    );

    await service.findOrProvisionByClerkId('clerk_unverified_admin');

    expect(usersRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'BUYER' }),
    );
  });
});

describe('UsersService.updateRole', () => {
  it('prevents an admin from removing their own admin role', async () => {
    const { service, usersRepository } = makeService();
    const actor = {
      id: 'usr_admin',
      clerkId: 'clerk_admin',
      email: 'admin@example.com',
      name: 'Admin',
      role: 'ADMIN' as const,
    };

    await expect(service.updateRole(actor, actor.id, 'SELLER')).rejects.toThrow(
      'Admins cannot remove their own admin role.',
    );
    expect(usersRepository.updateRole).not.toHaveBeenCalled();
  });

  it('persists an audit record for a successful role update', async () => {
    const { service, usersRepository, audit } = makeService();
    usersRepository.updateRole.mockResolvedValue(
      makeDbUser({ role: 'SELLER' }),
    );
    await service.updateRole(
      {
        id: 'admin_1',
        clerkId: 'clerk_admin',
        email: 'admin@example.com',
        name: 'Admin',
        role: 'ADMIN',
      },
      'usr_1',
      'SELLER',
      '127.0.0.1',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'user.role_updated',
        entityId: 'usr_1',
        ip: '127.0.0.1',
      }),
    );
  });
});

describe('UsersService.syncFromClerkWebhook', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('syncs email and name for an existing user without touching their role', async () => {
    const { service, usersRepository } = makeService();
    usersRepository.syncProfileByClerkId.mockResolvedValue(
      makeDbUser({ role: 'SELLER', email: 'new@example.com' }),
    );

    await service.syncFromClerkWebhook(
      'clerk_1',
      { email: 'New@Example.com', name: 'New Name' },
      { emailVerified: true },
    );

    expect(usersRepository.syncProfileByClerkId).toHaveBeenCalledWith(
      'clerk_1',
      { email: 'new@example.com', name: 'New Name' },
    );
    expect(usersRepository.create).not.toHaveBeenCalled();
    expect(usersRepository.updateRole).not.toHaveBeenCalled();
  });

  it('creates an admin on first verified provisioning when email is in ADMIN_EMAILS', async () => {
    const { service, usersRepository } = makeService({
      adminEmails: ['admin@example.com'],
    });
    usersRepository.syncProfileByClerkId.mockResolvedValue(null);
    usersRepository.create.mockResolvedValue(makeDbUser({ role: 'ADMIN' }));

    await service.syncFromClerkWebhook(
      'clerk_new_admin',
      { email: 'Admin@Example.com', name: 'Admin' },
      { emailVerified: true },
    );

    expect(usersRepository.create).toHaveBeenCalledWith({
      clerkId: 'clerk_new_admin',
      email: 'admin@example.com',
      name: 'Admin',
      role: 'ADMIN',
    });
  });

  it('creates a buyer when first provisioning email is not verified', async () => {
    const { service, usersRepository } = makeService({
      adminEmails: ['admin@example.com'],
    });
    usersRepository.syncProfileByClerkId.mockResolvedValue(null);
    usersRepository.create.mockResolvedValue(makeDbUser());

    await service.syncFromClerkWebhook(
      'clerk_new_buyer',
      { email: 'admin@example.com', name: null },
      { emailVerified: false },
    );

    expect(usersRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: 'BUYER' }),
    );
  });
});
