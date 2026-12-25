import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createClerkClient } from '@clerk/backend';
import { PinoLogger } from 'nestjs-pino';
import { Prisma } from '../../generated/prisma/client.js';
import type { User, UserRole } from '../../generated/prisma/client.js';
import { AppConfigService } from '../../config/configuration.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { UsersRepository } from './users.repository.js';
import { AuditService } from '../audit/audit.service.js';

interface CachedUser {
  user: AuthenticatedUser;
  expiresAt: number;
}

type ClerkClient = ReturnType<typeof createClerkClient>;

@Injectable()
export class UsersService {
  private readonly cache = new Map<string, CachedUser>();
  private readonly cacheTtlMs = 30_000;
  private clerkClient: ClerkClient | null = null;

  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly config: AppConfigService,
    private readonly logger: PinoLogger,
    private readonly audit: AuditService,
  ) {}

  isClerkConfigured(): boolean {
    return Boolean(this.config.values.clerk.secretKey);
  }

  private getClerkClient(): ClerkClient {
    const secretKey = this.config.values.clerk.secretKey;
    if (!secretKey) {
      throw new ServiceUnavailableException(
        'Authentication is not configured. Set Clerk environment variables.',
      );
    }
    if (!this.clerkClient) {
      this.clerkClient = createClerkClient({ secretKey });
    }
    return this.clerkClient;
  }

  private toAuthenticatedUser(user: User): AuthenticatedUser {
    if (!user.clerkId) {
      throw new ConflictException('User record is missing a Clerk identity.');
    }
    return {
      id: user.id,
      clerkId: user.clerkId,
      email: user.email,
      name: user.name,
      role: user.role,
    };
  }

  private cacheUser(user: AuthenticatedUser): void {
    this.cache.set(user.clerkId, {
      user,
      expiresAt: Date.now() + this.cacheTtlMs,
    });
  }

  private getCachedUser(clerkId: string): AuthenticatedUser | null {
    const cached = this.cache.get(clerkId);
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      this.cache.delete(clerkId);
      return null;
    }
    return cached.user;
  }

  clearCacheForClerkId(clerkId: string): void {
    this.cache.delete(clerkId);
  }

  async findOrProvisionByClerkId(clerkId: string): Promise<AuthenticatedUser> {
    const cached = this.getCachedUser(clerkId);
    if (cached) return cached;

    const existing = await this.usersRepository.findByClerkId(clerkId);
    if (existing) {
      const user = this.toAuthenticatedUser(existing);
      this.cacheUser(user);
      return user;
    }

    const clerkUser = await this.getClerkClient().users.getUser(clerkId);
    const primaryEmail = clerkUser.emailAddresses.find(
      (email) => email.id === clerkUser.primaryEmailAddressId,
    );
    const email = primaryEmail?.emailAddress?.toLowerCase();
    if (!email) {
      throw new ConflictException(
        'Clerk user does not have a primary email address.',
      );
    }

    const isVerified = primaryEmail?.verification?.status === 'verified';
    const adminEmails = this.config.values.clerk.adminEmails;
    const role: UserRole =
      isVerified && adminEmails.includes(email) ? 'ADMIN' : 'BUYER';
    const name =
      [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(' ') ||
      clerkUser.username ||
      null;

    try {
      const created = await this.usersRepository.create({
        clerkId,
        email,
        name,
        role,
      });
      const user = this.toAuthenticatedUser(created);
      this.cacheUser(user);
      this.logger.info(
        { userId: created.id, role: created.role },
        'Provisioned user from Clerk identity',
      );
      return user;
    } catch (error: unknown) {
      // Race condition: two parallel first requests may attempt to create the same user.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const raced = await this.usersRepository.findByClerkId(clerkId);
        if (raced) {
          const user = this.toAuthenticatedUser(raced);
          this.cacheUser(user);
          return user;
        }
      }
      throw error;
    }
  }

  async getCurrentUser(clerkId: string): Promise<AuthenticatedUser> {
    return this.findOrProvisionByClerkId(clerkId);
  }

  async updateRole(
    actor: AuthenticatedUser,
    userId: string,
    role: UserRole,
    ip?: string,
  ): Promise<AuthenticatedUser> {
    if (actor.id === userId && actor.role === 'ADMIN' && role !== 'ADMIN') {
      throw new ForbiddenException(
        'Admins cannot remove their own admin role.',
      );
    }

    const updated = await this.usersRepository.updateRole(userId, role);
    if (!updated) {
      throw new NotFoundException('User not found.');
    }

    this.clearCacheForClerkId(updated.clerkId ?? '');
    if (updated.clerkId) {
      this.cacheUser(this.toAuthenticatedUser(updated));
    }

    await this.audit.record({
      actorUserId: actor.id,
      action: 'user.role_updated',
      entityType: 'user',
      entityId: updated.id,
      metadata: { role },
      ip,
    });

    return this.toAuthenticatedUser(updated);
  }

  async syncFromClerkWebhook(
    clerkId: string,
    data: { email: string; name: string | null },
    options: { emailVerified?: boolean } = {},
  ): Promise<void> {
    const normalizedEmail = data.email.toLowerCase();
    const synced = await this.usersRepository.syncProfileByClerkId(clerkId, {
      email: normalizedEmail,
      name: data.name,
    });
    if (synced) {
      this.clearCacheForClerkId(clerkId);
      return;
    }

    // If the user was never provisioned locally, create from webhook data.
    // Existing roles are never changed; verified ADMIN_EMAILS can bootstrap ADMIN.
    const adminEmails = this.config.values.clerk.adminEmails;
    const role =
      options.emailVerified && adminEmails.includes(normalizedEmail)
        ? 'ADMIN'
        : 'BUYER';
    try {
      await this.usersRepository.create({
        clerkId,
        email: normalizedEmail,
        name: data.name,
        role,
      });
      this.logger.info({ clerkId, role }, 'Created user from Clerk webhook');
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // Another request/webhook created it first; sync profile if present.
        await this.usersRepository.syncProfileByClerkId(clerkId, {
          email: normalizedEmail,
          name: data.name,
        });
        this.clearCacheForClerkId(clerkId);
        return;
      }
      throw error;
    }
  }

  async deleteFromClerkWebhook(clerkId: string): Promise<void> {
    const anonymized = await this.usersRepository.anonymizeByClerkId(clerkId);
    if (anonymized) {
      this.clearCacheForClerkId(clerkId);
      this.logger.info(
        { userId: anonymized.id },
        'Anonymized deleted Clerk user',
      );
    }
  }
}
