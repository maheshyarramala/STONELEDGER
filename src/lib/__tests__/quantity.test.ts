import { describe, expect, it } from 'vitest';
import {
  computeQuantitySummary,
  convertQuantity,
  normalizeToMT,
  validateAllocationAgainstRemaining,
} from '../quantity';

describe('quantity engine', () => {
  it('normalizes compatible weight units (MT, KG, QTL) with weighbridge precision', () => {
    expect(normalizeToMT(25.375, 'MT')).toBe(25.375);
    expect(normalizeToMT(2500, 'KG')).toBe(2.5);
    expect(normalizeToMT(125, 'QTL')).toBe(12.5);
    expect(convertQuantity(2.45, 'MT', 'KG')).toBe(2450);
    expect(convertQuantity(500, 'KG', 'QTL')).toBe(5);
  });

  it('refuses to silently convert non-weight units without an explicit factor', () => {
    expect(normalizeToMT(100, 'BAG')).toBeNull();
    expect(normalizeToMT(2, 'LOAD')).toBeNull();
    expect(() => convertQuantity(100, 'BAG', 'MT')).toThrow(/without a defined conversion factor/);
    // Succeeds when explicit factor is provided
    expect(normalizeToMT(100, 'BAG', 0.05)).toBe(5);
    expect(convertQuantity(100, 'BAG', 'KG', 0.05)).toBe(5000);
  });

  it('tracks partial delivery remaining quantities (100 - 25 - 30 - 20 = 25)', () => {
    const step1 = computeQuantitySummary({ ordered: 100, fulfilled: 25 });
    expect(step1.remaining).toBe(75);
    expect(step1.progressPercent).toBe(25);
    expect(step1.isComplete).toBe(false);

    const step3 = computeQuantitySummary({ ordered: 100, fulfilled: 75 });
    expect(step3.remaining).toBe(25);
    expect(step3.progressPercent).toBe(75);

    const done = computeQuantitySummary({ ordered: 100, fulfilled: 98, short: 2 });
    expect(done.remaining).toBe(0);
    expect(done.isComplete).toBe(true);
  });

  it('blocks over-allocation unless explicitly authorized with an audit reason', () => {
    const blocked = validateAllocationAgainstRemaining({
      remaining: 25,
      requestedFulfilled: 28,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.wouldOverAllocate).toBe(true);

    const missingReason = validateAllocationAgainstRemaining({
      remaining: 25,
      requestedFulfilled: 28,
      overrideAuthorized: true,
      overrideReason: 'ok',
    });
    expect(missingReason.ok).toBe(false);

    const allowed = validateAllocationAgainstRemaining({
      remaining: 25,
      requestedFulfilled: 28,
      overrideAuthorized: true,
      overrideReason: 'Weighbridge variance accepted by customer',
    });
    expect(allowed.ok).toBe(true);
    expect(allowed.overage).toBe(3);
  });
});
