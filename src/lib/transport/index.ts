import type { DispatchStatus, FreightCalculationMethod, TripStatus } from '@/src/db/types';
import { roundCurrency, roundWeight } from '@/src/lib/format';
import { normalizeToMT } from '@/src/lib/quantity';

/**
 * Reasonable vehicle registration format check that accepts standard Indian plates
 * as well as Bharat (BH) series and older state formats without falsely rejecting
 * legitimate unusual registrations.
 */
export function validateVehicleRegistration(regNo: string): {
  valid: boolean;
  normalized: string;
  warning?: string;
} {
  const cleaned = regNo.replace(/[\s-]+/g, '').toUpperCase();
  if (!cleaned || cleaned.length < 4 || cleaned.length > 15) {
    return {
      valid: false,
      normalized: cleaned,
      warning: 'Vehicle registration number must be between 4 and 15 alphanumeric characters.',
    };
  }
  if (!/^[A-Z0-9]+$/.test(cleaned)) {
    return {
      valid: false,
      normalized: cleaned,
      warning: 'Vehicle registration number should contain only letters and digits.',
    };
  }

  const standardIndian = /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{1,4}$/.test(cleaned);
  const bhSeries = /^[0-9]{2}BH[0-9]{4}[A-Z]{1,2}$/.test(cleaned);
  if (!standardIndian && !bhSeries) {
    return {
      valid: true,
      normalized: cleaned,
      warning:
        'Unusual registration format detected. Accepted for flexibility — please double-check against RC.',
    };
  }

  return { valid: true, normalized: cleaned };
}

/**
 * Optional document expiry check. NEVER invents missing expiry dates.
 */
export function getExpiryStatus(
  isoDate?: string | null,
  warningDays: number = 30
): { status: 'not_recorded' | 'valid' | 'expiring_soon' | 'expired'; daysRemaining: number | null; label: string } {
  if (!isoDate || !isoDate.trim()) {
    return { status: 'not_recorded', daysRemaining: null, label: 'Not recorded' };
  }
  const target = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) {
    return { status: 'not_recorded', daysRemaining: null, label: 'Invalid date' };
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diffDays = Math.ceil((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return { status: 'expired', daysRemaining: diffDays, label: `Expired ${Math.abs(diffDays)}d ago` };
  }
  if (diffDays <= warningDays) {
    return { status: 'expiring_soon', daysRemaining: diffDays, label: `Expires in ${diffDays}d` };
  }
  return { status: 'valid', daysRemaining: diffDays, label: `Valid (${diffDays}d)` };
}

export const TRIP_STATUS_LABELS: Record<TripStatus, string> = {
  draft: 'Draft',
  planned: 'Planned',
  assigned: 'Vehicle Assigned',
  at_loading_point: 'At Loading Point',
  loading: 'Loading in Progress',
  loaded: 'Loaded',
  in_transit: 'In Transit',
  at_delivery_point: 'At Delivery Point',
  partially_delivered: 'Partially Delivered',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export const ALLOWED_TRIP_TRANSITIONS: Record<TripStatus, TripStatus[]> = {
  draft: ['planned', 'assigned', 'cancelled'],
  planned: ['assigned', 'at_loading_point', 'cancelled'],
  assigned: ['at_loading_point', 'loading', 'cancelled'],
  at_loading_point: ['loading', 'loaded', 'cancelled'],
  loading: ['loaded', 'in_transit', 'cancelled'],
  loaded: ['in_transit', 'at_delivery_point', 'cancelled'],
  in_transit: ['at_delivery_point', 'partially_delivered', 'delivered', 'cancelled'],
  at_delivery_point: ['partially_delivered', 'delivered', 'cancelled'],
  partially_delivered: ['delivered', 'completed', 'cancelled'],
  delivered: ['completed'],
  completed: [],
  cancelled: [],
};

export function canTransitionTripStatus(from: TripStatus, to: TripStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TRIP_TRANSITIONS[from]?.includes(to) ?? false;
}

export const DISPATCH_STATUS_LABELS: Record<DispatchStatus, string> = {
  planned: 'Planned',
  prepared: 'Prepared',
  loading_confirmed: 'Loading Confirmed',
  dispatched: 'Dispatched',
  in_transit: 'In Transit',
  partially_delivered: 'Partially Delivered',
  delivered: 'Delivered',
  short_delivered: 'Short Delivered',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

export const ALLOWED_DISPATCH_TRANSITIONS: Record<DispatchStatus, DispatchStatus[]> = {
  planned: ['prepared', 'loading_confirmed', 'cancelled'],
  prepared: ['loading_confirmed', 'dispatched', 'in_transit', 'cancelled'],
  loading_confirmed: ['dispatched', 'in_transit', 'cancelled'],
  dispatched: ['in_transit', 'partially_delivered', 'delivered', 'short_delivered', 'rejected', 'cancelled'],
  in_transit: ['partially_delivered', 'delivered', 'short_delivered', 'rejected', 'cancelled'],
  partially_delivered: ['delivered', 'short_delivered', 'rejected', 'cancelled'],
  delivered: [],
  short_delivered: ['delivered'],
  rejected: ['cancelled'],
  cancelled: [],
};

export function canTransitionDispatchStatus(from: DispatchStatus, to: DispatchStatus): boolean {
  if (from === to) return true;
  return ALLOWED_DISPATCH_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface FreightCalcInput {
  method: FreightCalculationMethod;
  rate: number;
  quantity?: number;
  unit?: string;
  distanceKm?: number;
  customAmount?: number;
  loadingCharges?: number;
  unloadingCharges?: number;
  waitingCharges?: number;
  otherExpenses?: number;
  advancePaid?: number;
  /** GST on freight is strictly opt-in; never auto-applied. */
  freightGstApplicable?: boolean;
  freightGstTreatment?: 'none' | 'rcm' | 'forward_charge';
  freightGstRatePercent?: number | null;
}

export interface FreightCalcResult {
  agreedFreight: number;
  totalCharges: number;
  totalPayableBeforeTax: number;
  freightGstAmount: number;
  grandTotalPayable: number;
  advancePaid: number;
  balancePayable: number;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  warnings: string[];
}

/**
 * Decimal-safe lorry hire & freight calculator.
 * Keeps GST strictly separate and NEVER assumes a freight GST rate.
 */
export function calculateFreightBreakdown(input: FreightCalcInput): FreightCalcResult {
  const warnings: string[] = [];
  const rate = Math.max(0, Number.isFinite(input.rate) ? input.rate : 0);
  const qty = Math.max(0, Number.isFinite(input.quantity ?? 0) ? (input.quantity ?? 0) : 0);
  const dist = Math.max(0, Number.isFinite(input.distanceKm ?? 0) ? (input.distanceKm ?? 0) : 0);

  let agreedFreight = 0;
  if (input.method === 'per_trip' || input.method === 'fixed') {
    agreedFreight = roundCurrency(input.customAmount && input.customAmount > 0 ? input.customAmount : rate);
  } else if (input.method === 'per_tonne') {
    const qtyInMT = input.unit ? normalizeToMT(qty, input.unit) : qty;
    if (qtyInMT === null) {
      warnings.push(
        `Unit "${input.unit}" is not a weight unit; using raw quantity (${qty}) × rate for freight estimate.`
      );
      agreedFreight = roundCurrency(qty * rate);
    } else {
      agreedFreight = roundCurrency(qtyInMT * rate);
    }
  } else if (input.method === 'per_km') {
    if (dist <= 0) {
      warnings.push('Enter distance in km to calculate per-km freight.');
    }
    agreedFreight = roundCurrency(dist * rate);
  } else {
    agreedFreight = roundCurrency(input.customAmount ?? rate);
  }

  const loadingCharges = roundCurrency(Math.max(0, input.loadingCharges ?? 0));
  const unloadingCharges = roundCurrency(Math.max(0, input.unloadingCharges ?? 0));
  const waitingCharges = roundCurrency(Math.max(0, input.waitingCharges ?? 0));
  const otherExpenses = roundCurrency(Math.max(0, input.otherExpenses ?? 0));
  const totalCharges = roundCurrency(
    loadingCharges + unloadingCharges + waitingCharges + otherExpenses
  );
  const totalPayableBeforeTax = roundCurrency(agreedFreight + totalCharges);

  let freightGstAmount = 0;
  if (input.freightGstApplicable && input.freightGstTreatment !== 'none') {
    if (
      typeof input.freightGstRatePercent !== 'number' ||
      !Number.isFinite(input.freightGstRatePercent) ||
      input.freightGstRatePercent < 0
    ) {
      warnings.push(
        'Freight GST is enabled, but no explicit GST rate was entered. GST amount kept at ₹0.00 until configured.'
      );
    } else {
      freightGstAmount = roundCurrency((agreedFreight * input.freightGstRatePercent) / 100);
    }
  }

  // Note: Under RCM, GST is payable by recipient to government, NOT added to transporter bill balance
  const payableToTransporter =
    input.freightGstApplicable && input.freightGstTreatment === 'forward_charge'
      ? roundCurrency(totalPayableBeforeTax + freightGstAmount)
      : totalPayableBeforeTax;

  const advancePaid = roundCurrency(Math.max(0, input.advancePaid ?? 0));
  const balancePayable = roundCurrency(Math.max(0, payableToTransporter - advancePaid));

  let paymentStatus: 'unpaid' | 'partial' | 'paid' = 'unpaid';
  if (payableToTransporter > 0 && balancePayable <= 0.01) {
    paymentStatus = 'paid';
  } else if (advancePaid > 0) {
    paymentStatus = 'partial';
  }

  return {
    agreedFreight,
    totalCharges,
    totalPayableBeforeTax,
    freightGstAmount,
    grandTotalPayable: payableToTransporter,
    advancePaid,
    balancePayable,
    paymentStatus,
    warnings,
  };
}

export interface WeighmentCalcInput {
  grossWeight: number;
  tareWeight: number;
  firstReading?: number;
  secondReading?: number;
  isManualNetWeight?: boolean;
  manualNetWeight?: number;
  manualNetReason?: string;
}

export interface WeighmentCalcResult {
  ok: boolean;
  grossWeight: number;
  tareWeight: number;
  netWeight: number;
  isManualNetWeight: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Decimal-safe weighbridge calculation: Net Weight = Gross Weight − Tare Weight.
 * Rejects negative net weights and missing/inconsistent readings.
 * Allows manual net override ONLY with a clear audit reason.
 */
export function calculateWeighbridgeNet(input: WeighmentCalcInput): WeighmentCalcResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const gross = roundWeight(input.grossWeight);
  const tare = roundWeight(input.tareWeight);

  if (!Number.isFinite(gross) || gross < 0) {
    errors.push('Gross weight must be a valid non-negative number.');
  }
  if (!Number.isFinite(tare) || tare < 0) {
    errors.push('Tare (empty) weight must be a valid non-negative number.');
  }

  if (
    typeof input.firstReading === 'number' &&
    typeof input.secondReading === 'number' &&
    input.firstReading > 0 &&
    input.secondReading > 0
  ) {
    const rMax = roundWeight(Math.max(input.firstReading, input.secondReading));
    const rMin = roundWeight(Math.min(input.firstReading, input.secondReading));
    if (gross > 0 && Math.abs(gross - rMax) > 0.005) {
      warnings.push(`Gross weight (${gross}) differs from higher reading (${rMax}).`);
    }
    if (tare > 0 && Math.abs(tare - rMin) > 0.005) {
      warnings.push(`Tare weight (${tare}) differs from lower reading (${rMin}).`);
    }
  }

  if (input.isManualNetWeight) {
    const manualNet = roundWeight(input.manualNetWeight ?? 0);
    if (!Number.isFinite(manualNet) || manualNet <= 0) {
      errors.push('Manual net weight must be greater than zero.');
    }
    if (!input.manualNetReason || input.manualNetReason.trim().length < 5) {
      errors.push('Provide an audit reason (minimum 5 characters) for manual net weight entry.');
    }
    return {
      ok: errors.length === 0,
      grossWeight: Math.max(0, gross),
      tareWeight: Math.max(0, tare),
      netWeight: Math.max(0, manualNet),
      isManualNetWeight: true,
      errors,
      warnings,
    };
  }

  if (gross <= 0) {
    errors.push('Gross weight must be greater than zero.');
  }
  if (tare <= 0) {
    warnings.push('Tare (empty) weight is zero — verify before marking as official weighment.');
  }

  const net = roundWeight(gross - tare);
  if (net < 0) {
    errors.push(
      `Net weight cannot be negative (Gross ${gross} − Tare ${tare} = ${net}). Check readings.`
    );
  } else if (net === 0 && gross > 0) {
    errors.push('Net weight is zero (Gross equals Tare). Verify readings.');
  }

  return {
    ok: errors.length === 0,
    grossWeight: Math.max(0, gross),
    tareWeight: Math.max(0, tare),
    netWeight: Math.max(0, net),
    isManualNetWeight: false,
    errors,
    warnings,
  };
}
