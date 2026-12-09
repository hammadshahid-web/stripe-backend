import type { UserRole } from '../../generated/prisma/client.js';

export interface AuthenticatedUser {
  id: string;
  clerkId: string;
  email: string;
  name: string | null;
  role: UserRole;
}
