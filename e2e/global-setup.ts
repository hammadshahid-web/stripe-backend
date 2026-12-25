import { clerkSetup } from '@clerk/testing/playwright';

export default async function globalSetup() {
  if (process.env.CLERK_SECRET_KEY) await clerkSetup();
}
