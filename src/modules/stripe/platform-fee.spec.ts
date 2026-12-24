import { computePlatformFee } from './platform-fee.js';

describe('computePlatformFee', () => {
  const config = { platformFeePercent: 15, platformFeeMinCents: 50 };

  it('rounds to whole cents and returns the seller remainder', () => {
    expect(computePlatformFee(2_001, config)).toEqual({
      platformFee: 300,
      sellerAmount: 1_701,
    });
  });

  it('applies the minimum and caps the fee at the purchase price', () => {
    expect(computePlatformFee(200, config)).toEqual({
      platformFee: 50,
      sellerAmount: 150,
    });
    expect(computePlatformFee(1, config)).toEqual({
      platformFee: 1,
      sellerAmount: 0,
    });
  });

  it('supports zero fee and the configured 50 percent boundary', () => {
    expect(
      computePlatformFee(100, {
        platformFeePercent: 0,
        platformFeeMinCents: 0,
      }),
    ).toEqual({ platformFee: 0, sellerAmount: 100 });
    expect(
      computePlatformFee(101, {
        platformFeePercent: 50,
        platformFeeMinCents: 0,
      }),
    ).toEqual({ platformFee: 51, sellerAmount: 50 });
  });

  it('rejects invalid prices and fee configuration', () => {
    expect(() => computePlatformFee(0, config)).toThrow(RangeError);
    expect(() =>
      computePlatformFee(100, {
        platformFeePercent: 51,
        platformFeeMinCents: 0,
      }),
    ).toThrow(RangeError);
  });
});
