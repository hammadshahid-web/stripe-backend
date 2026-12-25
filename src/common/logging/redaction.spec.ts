import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { LOG_REDACTION_PATHS } from './redaction.js';

describe('pino secret redaction', () => {
  it('removes bearer, webhook, download, Clerk, Stripe and presigned URL values', () => {
    let output = '';
    const logger = pino(
      { redact: { paths: [...LOG_REDACTION_PATHS], censor: '[REDACTED]' } },
      {
        write: (chunk: string) => {
          output += chunk;
        },
      },
    );
    logger.info({
      req: {
        headers: {
          authorization: 'Bearer clerk-secret',
          'stripe-signature': 'sig-secret',
        },
        body: {
          token: 'download-secret',
          downloadUrl: 'https://storage.test/file?signature=secret',
        },
      },
      clerk: { secret: 'clerk-api-secret' },
      stripe: { client_secret: 'pi-secret' },
      download: {
        presignedUrl: 'https://storage.test/signed?X-Amz-Signature=secret',
      },
    });
    for (const secret of [
      'clerk-secret',
      'sig-secret',
      'download-secret',
      'clerk-api-secret',
      'pi-secret',
      'X-Amz-Signature=secret',
    ])
      expect(output).not.toContain(secret);
    expect(output.match(/\[REDACTED\]/g)?.length).toBeGreaterThanOrEqual(6);
  });
});
