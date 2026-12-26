import { roundWeight } from './format';

export type SupportedUnit = 'MT' | 'KG' | 'QTL' | 'BAG' | 'LOAD' | 'CUSTOM';

export const WEIGHT_UNIT_FACTORS_TO_MT: Record<'MT' | 'KG' | 'QTL', number> = {
  MT: 1,
  KG: 0.001,
  QTL: 0.1,
};

export function isWeightUnit(unit: string): unit is 'MT' | 'KG' | 'QTL' {
  const upper = unit.trim().toUpperCase();
  return upper === 'MT' || upper === 'KG' || upper === 'QTL';
}

/**
 * Converts compatible weight units (MT, KG, QTL) with weighbridge precision.
 * Refuses to silently convert non-weight units (BAG, LOAD, CUSTOM) unless an
 * explicit conversionFactorToMT is provided by the user.
 */
export function normalizeToMT(
  quantity: number,
  unit: string,
  conversionFactorToMT?: number | null
): number | null {
  const safeQty = Number.isFinite(quantity) ? quantity : 0;
  const upper = unit.trim().toUpperCase();
  if (isWeightUnit(upper)) {
    return roundWeight(safeQty * WEIGHT_UNIT_FACTORS_TO_MT[upper]);
  }
  if (
    typeof conversionFactorToMT === 'number' &&
    Number.isFinite(conversionFactorToMT) &&
    conversionFactorToMT > 0
  ) {
    return roundWeight(safeQty * conversionFactorToMT);
  }
  return null;
}

/**
 * Converts a quantity from one compatible unit to another.
 * Throws if either unit is non-weight and no explicit factor is supplied.
 */
export function convertQuantity(
  quantity: number,
  fromUnit: string,
  toUnit: string,
  fromFactorToMT?: number | null,
  toFactorToMT?: number | null
): number {
  const from = fromUnit.trim().toUpperCase();
  const to = toUnit.trim().toUpperCase();
  if (from === to) return roundWeight(quantity);

  const inMT = normalizeToMT(quantity, from, fromFactorToMT);
  if (inMT === null) {
    throw new Error(
      `Cannot convert non-weight unit "${fromUnit}" to "${toUnit}" without a defined conversion factor.`
    );
  }

  if (isWeightUnit(to)) {
    return roundWeight(inMT / WEIGHT_UNIT_FACTORS_TO_MT[to]);
  }
  if (typeof toFactorToMT === 'number' && Number.isFinite(toFactorToMT) && toFactorToMT > 0) {
    return roundWeight(inMT / toFactorToMT);
  }

  throw new Error(
    `Cannot convert "${fromUnit}" to non-weight unit "${toUnit}" without a defined conversion factor.`
  );
}

export interface QuantitySummaryInput {
  ordered: number;
  fulfilled: number;
  short?: number;
  cancelled?: number;
}

export interface QuantitySummary {
  ordered: number;
  fulfilled: number;
  short: number;
  cancelled: number;
  effectiveCommitted: number;
  remaining: number;
  overDelivered: number;
  progressPercent: number;
  isComplete: boolean;
}

/**
 * Computes transparent order quantity reconciliation with weighbridge precision.
 */
export function computeQuantitySummary(input: QuantitySummaryInput): QuantitySummary {
  const ordered = roundWeight(Math.max(0, input.ordered));
  const fulfilled = roundWeight(Math.max(0, input.fulfilled));
  const short = roundWeight(Math.max(0, input.short ?? 0));
  const cancelled = roundWeight(Math.max(0, input.cancelled ?? 0));

  const effectiveCommitted = roundWeight(fulfilled + short + cancelled);
  const rawRemaining = roundWeight(ordered - effectiveCommitted);
  const remaining = Math.max(0, rawRemaining);
  const overDelivered = rawRemaining < 0 ? Math.abs(rawRemaining) : 0;

  const progressPercent =
    ordered > 0 ? Math.min(100, Math.round((effectiveCommitted / ordered) * 1000) / 10) : 0;

  return {
    ordered,
    fulfilled,
    short,
    cancelled,
    effectiveCommitted,
    remaining,
    overDelivered,
    progressPercent,
    isComplete: ordered > 0 && remaining <= 0,
  };
}

export function validateAllocationAgainstRemaining(params: {
  remaining: number;
  requestedFulfilled: number;
  requestedShort?: number;
  requestedCancelled?: number;
  overrideAuthorized?: boolean;
  overrideReason?: string;
}): { ok: boolean; wouldOverAllocate: boolean; overage: number; error?: string } {
  const requestedTotal = roundWeight(
    Math.max(0, params.requestedFulfilled) +
      Math.max(0, params.requestedShort ?? 0) +
      Math.max(0, params.requestedCancelled ?? 0)
  );
  if (requestedTotal <= 0) {
    return {
      ok: false,
      wouldOverAllocate: false,
      overage: 0,
      error: 'Enter a quantity greater than zero.',
    };
  }

  const remaining = roundWeight(Math.max(0, params.remaining));
  const overage = roundWeight(requestedTotal - remaining);

  if (overage > 0.0005) {
    if (!params.overrideAuthorized) {
      return {
        ok: false,
        wouldOverAllocate: true,
        overage,
        error: `Allocated quantity (${requestedTotal}) exceeds remaining balance (${remaining}) by ${overage}. Enable authorized override with a reason if intentional.`,
      };
    }
    if (!params.overrideReason || params.overrideReason.trim().length < 5) {
      return {
        ok: false,
        wouldOverAllocate: true,
        overage,
        error: 'An audit reason (minimum 5 characters) is required for over-delivery/over-receipt override.',
      };
    }
    return { ok: true, wouldOverAllocate: true, overage };
  }

  return { ok: true, wouldOverAllocate: false, overage: 0 };
}

export function getDisplayUnitLabel(unit: string, customUnitLabel?: string): string {
  return unit === 'CUSTOM' && customUnitLabel?.trim() ? customUnitLabel.trim() : unit;
}
