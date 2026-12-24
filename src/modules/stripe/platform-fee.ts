export interface PlatformFeeConfig {
  platformFeePercent: number;
  platformFeeMinCents: number;
}

export function computePlatformFee(
  priceInCents: number,
  config: PlatformFeeConfig,
): { platformFee: number; sellerAmount: number } {
  if (!Number.isSafeInteger(priceInCents) || priceInCents < 1) {
    throw new RangeError('Price must be a positive safe integer in cents.');
  }
  if (
    !Number.isFinite(config.platformFeePercent) ||
    config.platformFeePercent < 0 ||
    config.platformFeePercent > 50 ||
    !Number.isSafeInteger(config.platformFeeMinCents) ||
    config.platformFeeMinCents < 0
  ) {
    throw new RangeError('Platform fee configuration is invalid.');
  }
  const platformFee = Math.min(
    priceInCents,
    Math.max(
      config.platformFeeMinCents,
      Math.round((priceInCents * config.platformFeePercent) / 100),
    ),
  );
  return { platformFee, sellerAmount: priceInCents - platformFee };
}
