import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const backend = root;
const api = 'http://127.0.0.1:3001';

test.beforeEach(async ({ request }) => {
  const seeded = spawnSync(process.execPath, ['prisma/seed.e2e.ts'], {
    cwd: backend,
    env: { ...process.env, NODE_ENV: 'test', E2E_MODE: 'true' },
    encoding: 'utf8',
  });
  if (seeded.status !== 0)
    throw new Error(
      `E2E fixture seed failed: ${seeded.stderr || seeded.stdout}`,
    );
  expect((await request.post(`${api}/__e2e/emails/reset`)).ok()).toBeTruthy();
  expect((await request.post(`${api}/__e2e/checkout/reset`)).ok()).toBeTruthy();
});

test('guest searches the catalog and opens a published product', async ({
  page,
}) => {
  await page.goto('/products');
  await expect(
    page.getByRole('heading', { name: 'E2E Sample Product' }),
  ).toBeVisible();
  await page.getByLabel(/search/i).fill('E2E Sample');
  await page.getByRole('button', { name: /search/i }).click();
  await expect(page).toHaveURL(/q=E2E/);
  await page.getByRole('link', { name: /E2E Sample Product/i }).click();
  await expect(
    page.getByRole('heading', { name: 'E2E Sample Product', level: 1 }),
  ).toBeVisible();
});

test('guest checkout fulfills once, captures the receipt, and enforces download limits', async ({
  page,
  request,
}) => {
  await page.goto('/products/e2e-sample-product');
  await page.getByRole('button', { name: /buy now/i }).click();
  await expect(page).toHaveURL(/e2e-test\/checkout\?session_id=cs_test_e2e_/);
  await page.getByLabel('Receipt email').fill('e2e-buyer@example.test');
  await page.getByRole('button', { name: 'Complete test payment' }).click();
  await expect(page).toHaveURL(/\/success\?session_id=cs_test_e2e_/);
  await expect(
    page.getByRole('heading', { name: /purchase is complete/i }),
  ).toBeVisible();

  await expect
    .poll(
      async () => {
        const response = await request.get(`${api}/__e2e/emails`);
        return (await response.json()).length;
      },
      { timeout: 20_000 },
    )
    .toBe(1);
  const emailsResponse = await request.get(`${api}/__e2e/emails`);
  const [receipt] = (await emailsResponse.json()) as Array<{
    to: string;
    html: string;
    text: string;
  }>;
  expect(receipt?.to).toBe('e2e-buyer@example.test');
  const token = receipt?.html.match(/\/download\/([A-Za-z0-9_-]+)/)?.[1];
  expect(token).toBeTruthy();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await request
      .post(`${api}/downloads/redeem`, { data: { token } })
      .then((response) => expect(response.ok()).toBeTruthy());
  }
  const exhausted = await request.post(`${api}/downloads/redeem`, {
    data: { token },
  });
  expect(exhausted.status()).toBe(429);
});

test('public storefront pages have no serious or critical axe violations', async ({
  page,
}) => {
  const urls = ['/', '/products', '/products/e2e-sample-product', '/success'];
  for (const url of urls) {
    await page.goto(url);
    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter((violation) =>
      ['serious', 'critical'].includes(violation.impact ?? ''),
    );
    expect(
      serious,
      `${url} has accessibility violations: ${serious.map((item) => item.id).join(', ')}`,
    ).toEqual([]);
  }
});
