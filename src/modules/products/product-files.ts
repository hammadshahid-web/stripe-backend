import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { COVER_FILE_TYPES, PRODUCT_FILE_TYPES } from './products.constants.js';

export function sanitizeFileName(input: string) {
  const base = input.replace(/\\/g, '/').split('/').pop() ?? '';
  const safe = base.replace(/[^\p{L}\p{N}._-]/gu, '_').slice(-120);
  return safe || 'upload';
}
export function productKey(
  sellerId: string,
  productId: string,
  fileName: string,
) {
  return `files/${sellerId}/${productId}/${randomUUID()}-${sanitizeFileName(fileName)}`;
}
export function coverKey(
  sellerId: string,
  productId: string,
  contentType: string,
) {
  const ext =
    contentType === 'image/png'
      ? 'png'
      : contentType === 'image/webp'
        ? 'webp'
        : 'jpg';
  return `covers/${sellerId}/${productId}/${randomUUID()}.${ext}`;
}
export function isProductContentType(value: string, kind: 'file' | 'cover') {
  return kind === 'file'
    ? PRODUCT_FILE_TYPES.includes(value as (typeof PRODUCT_FILE_TYPES)[number])
    : COVER_FILE_TYPES.includes(value as (typeof COVER_FILE_TYPES)[number]);
}
export function hasValidMagic(bytes: Uint8Array, contentType: string) {
  if (contentType === 'image/png')
    return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (value, index) => bytes[index] === value,
    );
  if (contentType === 'image/jpeg')
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === 'image/webp')
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  if (contentType === 'application/pdf')
    return (
      bytes[0] === 0x25 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x44 &&
      bytes[3] === 0x46
    );
  if (contentType === 'application/gzip')
    return bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (
    contentType === 'application/zip' ||
    contentType === 'application/x-zip-compressed'
  )
    return (
      bytes[0] === 0x50 &&
      bytes[1] === 0x4b &&
      [0x03, 0x05, 0x07].includes(bytes[2] ?? -1) &&
      [0x04, 0x06, 0x08].includes(bytes[3] ?? -1)
    );
  throw new BadRequestException('Unsupported file type.');
}
