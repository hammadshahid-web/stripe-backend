import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clerk } from '@clerk/testing/playwright';
import AxeBuilder from '@axe-core/playwright';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = root;
const api = 'http://127.0.0.1:3001';
const roles = ['ADMIN', 'SELLER', 'BUYER'] as const;
const clerkReady = Boolean(
  process.env.CLERK_SECRET_KEY &&
  roles.every(
    (role) =>
      process.env[`E2E_${role}_EMAIL`] && process.env[`E2E_${role}_CLERK_ID`],
  ),
);

async function seed(request: APIRequestContext) {
  const result = spawnSync(process.execPath, ['prisma/seed.e2e.ts'], {
    cwd: backend,
    env: { ...process.env, NODE_ENV: 'test', E2E_MODE: 'true' },
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error(
      `E2E fixture seed failed: ${result.stderr || result.stdout}`,
    );
  for (const endpoint of ['/__e2e/emails/reset', '/__e2e/checkout/reset']) {
    const response = await request.post(`${api}${endpoint}`);
    expect(response.ok(), `fixture reset ${endpoint}`).toBeTruthy();
  }
}

async function signIn(page: Page, role: (typeof roles)[number]) {
  const emailAddress = process.env[`E2E_${role}_EMAIL`];
  if (!emailAddress)
    throw new Error(`E2E_${role}_EMAIL is required for Clerk role tests.`);
  await page.goto('/');
  await page.evaluate(async () => {
    if (window.Clerk?.session) await window.Clerk.signOut();
  });
  await clerk.signIn({ page, emailAddress });
}

test.describe('authenticated marketplace journeys', () => {
  test.skip(
    !clerkReady,
    'Set Clerk development keys, three fixture emails, and their Clerk user IDs to run authenticated browser journeys.',
  );

  test.beforeEach(async ({ request }) => seed(request));

  test('buyer becomes a seller and gets a test-only Connect onboarding link', async ({
    page,
  }) => {
    await signIn(page, 'BUYER');
    await page.goto('/dashboard/seller');
    await page.getByLabel('Seller display name').fill('E2E New Seller');
    await page.getByRole('button', { name: 'Become a seller' }).click();
    await expect(
      page.getByRole('heading', { name: 'Seller dashboard' }),
    ).toBeVisible();
    await expect(
      page.getByText('E2E New Seller', { exact: true }),
    ).toBeVisible();

    const token = await page.evaluate(() => window.Clerk?.session?.getToken());
    expect(token).toBeTruthy();
    const profile = await page.request.get(`${api}/sellers/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(profile.ok()).toBeTruthy();
    expect((await profile.json()).displayName).toBe('E2E New Seller');

    const onboarding = await page.request.post(
      `${api}/sellers/me/onboarding-link`,
      {
        headers: { Authorization: `Bearer ${token}` },
        data: { country: 'US' },
      },
    );
    expect(onboarding.ok()).toBeTruthy();
    expect((await onboarding.json()).url).toContain(
      '/e2e-test/connect/onboarding?account=acct_e2e_',
    );
    await page.getByLabel('Seller country').fill('US');
    await page.getByRole('button', { name: 'Start onboarding' }).click();
    await expect(page).toHaveURL(
      /e2e-test\/connect\/onboarding\?account=acct_e2e_/,
    );
    await expect(
      page.getByRole('heading', { name: 'Test Stripe Connect onboarding' }),
    ).toBeVisible();
  });

  test('seller uploads and submits; admin approves; buyer purchases; admin refund blocks download', async ({
    page,
    request,
  }) => {
    await signIn(page, 'SELLER');
    await page.goto('/dashboard/products/new');
    await page.getByLabel('Title').fill('Browser E2E Product');
    await page
      .getByLabel('Description')
      .fill('A product created by the Playwright seller workflow.');
    await page.getByLabel('Price (USD)').fill('12.50');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page).toHaveURL(/\/dashboard\/products\/[^/]+$/);
    const productId = new URL(page.url()).pathname.split('/').at(-1)!;
    await page.getByLabel('Product file').setInputFiles({
      name: 'playwright-fixture.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==', 'base64'),
    });
    await expect(page.getByRole('status')).toContainText('Upload complete.');
    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Pending review')).toBeVisible();

    await signIn(page, 'ADMIN');
    await page.goto('/dashboard/admin/products');
    const productCard = page
      .locator('article')
      .filter({ hasText: 'Browser E2E Product' });
    await productCard.getByRole('button', { name: 'Approve' }).click();
    await page.goto('/products?q=Browser%20E2E');
    await expect(
      page.getByRole('link', { name: /Browser E2E Product/ }),
    ).toBeVisible();

    await signIn(page, 'BUYER');
    await page.goto('/products/browser-e2e-product');
    await page.getByRole('button', { name: /buy now/i }).click();
    await expect(page).toHaveURL(/e2e-test\/checkout\?session_id=cs_test_e2e_/);
    await page.getByLabel('Receipt email').fill(process.env.E2E_BUYER_EMAIL!);
    await page.getByRole('button', { name: 'Complete test payment' }).click();
    await expect(page).toHaveURL(/\/success\?session_id=/);
    await page.goto('/dashboard/purchases');
    const purchase = page
      .getByRole('row')
      .filter({ hasText: 'Browser E2E Product' });
    await expect(purchase).toBeVisible();
    await purchase.getByRole('button', { name: /resend|download/i }).click();
    await expect
      .poll(
        async () =>
          (await (await request.get(`${api}/__e2e/emails`)).json()).length,
      )
      .toBe(2);

    await signIn(page, 'ADMIN');
    await page.goto('/dashboard/admin/orders');
    const order = page.locator('tr').filter({ hasText: 'Browser E2E Product' });
    await order.getByRole('button', { name: 'Refund' }).click();
    await page.getByLabel('Reason').fill('E2E refund verification');
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Confirm' }).click();
    const adminToken = await page.evaluate(() =>
      window.Clerk?.session?.getToken(),
    );
    const adminOrders = await page.request.get(
      `${api}/admin/orders?page=1&pageSize=50`,
      { headers: { Authorization: `Bearer ${adminToken}` } },
    );
    const found = (await adminOrders.json()).items.find(
      (item: { productTitle: string }) =>
        item.productTitle === 'Browser E2E Product',
    );
    expect(found?.id).toBeTruthy();
    const refunded = await request.post(
      `${api}/__e2e/checkout/refund/${found.id}`,
    );
    expect(refunded.ok()).toBeTruthy();

    await signIn(page, 'BUYER');
    await page.goto('/dashboard/purchases');
    const refundedPurchase = page
      .getByRole('row')
      .filter({ hasText: 'Browser E2E Product' });
    await expect(refundedPurchase).toContainText(/refunded/i);
    await expect(
      refundedPurchase.getByRole('button', { name: /resend|download/i }),
    ).toBeDisabled();
    const axe = await new AxeBuilder({ page }).analyze();
    expect(
      axe.violations.filter((item) =>
        ['serious', 'critical'].includes(item.impact ?? ''),
      ),
    ).toEqual([]);
    expect(productId).toBeTruthy();
  });

  test('buyer cannot call seller/admin APIs and seller gets 404 for another seller product', async ({
    page,
  }) => {
    await signIn(page, 'BUYER');
    const buyerToken = await page.evaluate(() =>
      window.Clerk?.session?.getToken(),
    );
    const sellerApi = await page.request.get(`${api}/products/mine`, {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    expect(sellerApi.status()).toBe(403);
    const adminApi = await page.request.get(`${api}/admin/orders`, {
      headers: { Authorization: `Bearer ${buyerToken}` },
    });
    expect(adminApi.status()).toBe(403);
    await signIn(page, 'SELLER');
    const sellerToken = await page.evaluate(() =>
      window.Clerk?.session?.getToken(),
    );
    const otherProduct = await page.request.get(
      `${api}/products/prod_not_owned_by_seller`,
      { headers: { Authorization: `Bearer ${sellerToken}` } },
    );
    expect(otherProduct.status()).toBe(404);
  });

  test('seller and admin dashboards pass serious and critical axe checks', async ({
    page,
  }) => {
    for (const [role, url] of [
      ['SELLER', '/dashboard/seller'],
      ['ADMIN', '/dashboard/admin/products'],
    ] as const) {
      await signIn(page, role);
      await page.goto(url);
      const violations = (
        await new AxeBuilder({ page }).analyze()
      ).violations.filter((item) =>
        ['serious', 'critical'].includes(item.impact ?? ''),
      );
      expect(
        violations,
        `${url}: ${violations.map((item) => item.id).join(', ')}`,
      ).toEqual([]);
    }
  });
});
