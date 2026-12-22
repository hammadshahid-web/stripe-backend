import { describe, expect, it } from 'vitest';
import { hasValidMagic, sanitizeFileName } from './product-files.js';
describe('product file helpers', () => {
  it('strips paths and unsafe filename characters', () =>
    expect(sanitizeFileName('../my file.pdf')).toBe('my_file.pdf'));
  it('checks PDF, gzip and ZIP signatures', () => {
    expect(
      hasValidMagic(Uint8Array.from([37, 80, 68, 70]), 'application/pdf'),
    ).toBe(true);
    expect(hasValidMagic(Uint8Array.from([31, 139]), 'application/gzip')).toBe(
      true,
    );
    expect(
      hasValidMagic(Uint8Array.from([80, 75, 3, 4]), 'application/zip'),
    ).toBe(true);
    expect(
      hasValidMagic(Uint8Array.from([77, 90, 0, 0]), 'application/pdf'),
    ).toBe(false);
  });
});
