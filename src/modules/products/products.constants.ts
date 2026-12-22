export const PRODUCT_FILE_TYPES = [
  'application/zip',
  'application/x-zip-compressed',
  'application/pdf',
  'application/gzip',
] as const;
export const COVER_FILE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;
export const MIN_PRODUCT_PRICE_CENTS = 100;
export const MAX_PRODUCT_PRICE_CENTS = 100_000;
export const PRODUCT_PAGE_SIZE = 20;
