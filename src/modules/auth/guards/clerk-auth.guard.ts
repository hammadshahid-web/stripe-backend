import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { verifyToken } from '@clerk/backend';
import { PinoLogger } from 'nestjs-pino';
import type { Request } from 'express';
import { AppConfigService } from '../../../config/configuration.js';
import { UsersService } from '../../users/users.service.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { IS_OPTIONAL_AUTH_KEY } from '../decorators/optional-auth.decorator.js';
import type { AuthenticatedUser } from '../auth.types.js';

@Injectable()
export class ClerkAuthGuard implements CanActivate {
  private warnedMissingConfig = false;

  constructor(
    private readonly reflector: Reflector,
    private readonly config: AppConfigService,
    private readonly usersService: UsersService,
    private readonly logger: PinoLogger,
  ) {
    if (
      !this.config.values.clerk.secretKey &&
      this.config.values.app.nodeEnv !== 'production'
    ) {
      this.logger.warn(
        'Clerk is not configured; protected routes will return 503 in development.',
      );
    }
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isOptional = this.reflector.getAllAndOverride<boolean>(
      IS_OPTIONAL_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );
    if ((!isOptional && isPublic) || this.isDocsRoute(context)) return true;

    const { secretKey } = this.config.values.clerk;
    if (!secretKey) {
      if (isOptional) return true;
      if (
        this.config.values.app.nodeEnv !== 'production' &&
        !this.warnedMissingConfig
      ) {
        this.warnedMissingConfig = true;
        this.logger.warn(
          'Clerk is not configured; protected routes will return 503 in development.',
        );
      }
      throw new ServiceUnavailableException(
        'Authentication is not configured. Set Clerk environment variables.',
      );
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const token = this.getBearerToken(request);
    if (isOptional && !token) return true;
    if (!token) {
      throw new UnauthorizedException('Missing bearer token.');
    }

    let payload: Awaited<ReturnType<typeof verifyToken>>;
    try {
      payload = await verifyToken(token, {
        secretKey,
        authorizedParties: [this.config.values.cors.frontendUrl],
      });
    } catch {
      // Never log raw Clerk errors, authorization headers, or session tokens.
      this.logger.debug('Rejected Clerk token verification');
      if (isOptional) return true;
      throw new UnauthorizedException(
        'Invalid or expired authentication token.',
      );
    }

    const clerkId = payload.sub;
    if (!clerkId) {
      if (isOptional) return true;
      throw new UnauthorizedException('Invalid authentication token.');
    }

    // Database/provisioning failures are server errors, not invalid Clerk tokens.
    try {
      request.user = await this.usersService.findOrProvisionByClerkId(clerkId);
    } catch (error: unknown) {
      if (!isOptional) throw error;
      this.logger.debug(
        'Optional Clerk user lookup failed; continuing as guest',
      );
    }
    return true;
  }

  private isDocsRoute(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return false;
    const request = context.switchToHttp().getRequest<Request>();
    const url = request.originalUrl ?? request.url ?? '';
    const path = url.split('?', 1)[0] ?? '';
    return (
      path === '/docs' ||
      path.startsWith('/docs/') ||
      path === '/docs-json' ||
      path === '/docs-yaml'
    );
  }

  private getBearerToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (typeof header !== 'string') return null;
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match?.[1]?.trim() || null;
  }
}
