import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'));
} catch {
  /* CI supplies environment variables directly. */
}

if (process.env.NODE_ENV === 'production' || process.env.E2E_MODE !== 'true') {
  throw new Error('E2E seed requires E2E_MODE=true outside production.');
}
const databaseUrl = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;
if (
  !databaseUrl ||
  !/(?:e2e|test)$/i.test(new URL(databaseUrl).pathname.replace(/^\//, ''))
) {
  throw new Error('Refusing to seed: database name must end with e2e or test.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: databaseUrl }),
});
const storageRoot = path.resolve(process.cwd(), '.e2e-storage');
const adminEmail = process.env.E2E_ADMIN_EMAIL ?? 'e2e-admin@example.test';
const sellerEmail = process.env.E2E_SELLER_EMAIL ?? 'e2e-seller@example.test';
const buyerEmail = process.env.E2E_BUYER_EMAIL ?? 'e2e-buyer@example.test';
try {
  await prisma.$connect();
  await prisma.download.deleteMany();
  await prisma.order.deleteMany();
  await prisma.processedEvent.deleteMany();
  await prisma.auditLog.deleteMany();
  await prisma.jobRunLog.deleteMany();
  await prisma.productReport.deleteMany();
  await prisma.product.deleteMany();
  await prisma.seller.deleteMany();
  await prisma.user.deleteMany();
  await rm(storageRoot, { recursive: true, force: true });

  const admin = await prisma.user.create({
    data: {
      id: 'usr_e2e_admin',
      clerkId: process.env.E2E_ADMIN_CLERK_ID ?? null,
      email: adminEmail,
      name: 'E2E Admin',
      role: 'ADMIN',
    },
  });
  const sellerUser = await prisma.user.create({
    data: {
      id: 'usr_e2e_seller',
      clerkId: process.env.E2E_SELLER_CLERK_ID ?? null,
      email: sellerEmail,
      name: 'E2E Seller',
      role: 'SELLER',
    },
  });
  const buyer = await prisma.user.create({
    data: {
      id: 'usr_e2e_buyer',
      clerkId: process.env.E2E_BUYER_CLERK_ID ?? null,
      email: buyerEmail,
      name: 'E2E Buyer',
      role: 'BUYER',
    },
  });
  const seller = await prisma.seller.create({
    data: {
      id: 'sel_e2e_seller',
      userId: sellerUser.id,
      displayName: 'E2E Seller Store',
      country: 'US',
      stripeAccountId: 'acct_e2e_seller',
      onboardingStatus: 'COMPLETE',
      chargesEnabled: true,
      payoutsEnabled: true,
      requirementsDue: false,
    },
  });
  const fileKey = 'files/sel_e2e_seller/prod_e2e_published/fixture.zip';
  const filePath = path.resolve(storageRoot, ...fileKey.split('/'));
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(
    filePath,
    Buffer.from('UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==', 'base64'),
  );
  await prisma.product.create({
    data: {
      id: 'prod_e2e_published',
      sellerId: seller.id,
      title: 'E2E Sample Product',
      slug: 'e2e-sample-product',
      description:
        'A deterministic product used by isolated browser end-to-end tests.',
      priceInCents: 1000,
      currency: 'usd',
      fileKey,
      fileName: 'fixture.zip',
      fileSize: BigInt(22),
      fileContentType: 'application/zip',
      fileUploadedAt: new Date(),
      status: 'PUBLISHED',
      publishedAt: new Date(),
    },
  });
  console.log(
    `E2E fixtures seeded: ${admin.email}, ${sellerUser.email}, ${buyer.email}`,
  );
} finally {
  await prisma.$disconnect();
}
