import { Injectable } from '@nestjs/common';
import type { User, UserRole } from '../../generated/prisma/client.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../database/prisma.service.js';

export interface CreateUserInput {
  clerkId: string;
  email: string;
  name: string | null;
  role: UserRole;
}

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByClerkId(clerkId: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { clerkId } });
  }

  async findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async create(input: CreateUserInput): Promise<User> {
    return this.prisma.user.create({ data: input });
  }

  async updateRole(id: string, role: UserRole): Promise<User | null> {
    try {
      return await this.prisma.user.update({ where: { id }, data: { role } });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        return null;
      }
      throw error;
    }
  }

  async syncProfileByClerkId(
    clerkId: string,
    data: { email: string; name: string | null },
  ): Promise<User | null> {
    try {
      return await this.prisma.user.update({
        where: { clerkId },
        data,
      });
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2025'
      ) {
        return null;
      }
      throw error;
    }
  }

  async anonymizeByClerkId(clerkId: string): Promise<User | null> {
    const existing = await this.findByClerkId(clerkId);
    if (!existing) return null;

    const anonymizedEmail = `deleted+${existing.id}@deleted.local`;
    return this.prisma.user.update({
      where: { clerkId },
      data: {
        clerkId: null,
        email: anonymizedEmail,
        name: null,
      },
    });
  }
}
