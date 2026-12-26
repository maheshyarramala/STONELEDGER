import { roundCurrency, roundWeight } from './format';
import { normalizeToMT } from './quantity';
import type { OrderCommissionConfig, OrderLineItem, TransactionModel } from '@/src/db/types';

export interface PricingLineInput {
  id: string;
  productUid: string;
  productName: string;
  description?: string;
  hsnCode?: string;
  unit: string;
  customUnitLabel?: string;
  unitConversionFactorToMT?: number | null;
  quantity: number;
  dispatchedQuantity?: number;
  cancelledQuantity?: number;
  shortQuantity?: number;
  rate: number;
  masterRateSnapshot?: number;
  discountPercent?: number;
  discountAmount?: number; // Fixed line discount in INR; used if > 0 and discountPercent is 0
  gstRatePercent: number; // User-configured only; never fabricated
}

export interface CalculateOrderTotalsInput {
  lines: PricingLineInput[];
  isInterState: boolean;
  orderDiscountPercent?: number;
  orderDiscountAmount?: number; // Fixed order-level discount; used when orderDiscountPercent is 0
}

export interface CalculatedOrderTotals {
  items: OrderLineItem[];
  totalQuantity: number;
  normalizedTotalMT: number | null;
  subtotal: number;
  lineDiscountTotal: number;
  orderDiscountAmount: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  preRoundTotal: number;
  roundOff: number;
  totalAmount: number;
}

/**
 * Centralized line & order pricing engine.
 * - Applies line-level discount first, then distributes order-level discount
 *   proportionally across line taxable values without double-counting.
 * - Keeps GST strictly separate from taxable value & margin.
 */
export function calculateOrderTotals(input: CalculateOrderTotalsInput): CalculatedOrderTotals {
  const prelim = input.lines.map((line) => {
    const qty = roundWeight(Math.max(0, line.quantity));
    const rate = roundCurrency(Math.max(0, line.rate));
    const gross = roundCurrency(qty * rate);

    const discPct = Math.max(0, Math.min(100, line.discountPercent ?? 0));
    const lineDiscRaw =
      discPct > 0
        ? roundCurrency((gross * discPct) / 100)
        : roundCurrency(Math.max(0, line.discountAmount ?? 0));
    const lineDiscount = Math.min(gross, lineDiscRaw);
    const netBeforeOrderDiscount = roundCurrency(Math.max(0, gross - lineDiscount));

    return { line, qty, rate, gross, discPct, lineDiscount, netBeforeOrderDiscount };
  });

  const subtotal = roundCurrency(prelim.reduce((sum, p) => sum + p.gross, 0));
  const lineDiscountTotal = roundCurrency(prelim.reduce((sum, p) => sum + p.lineDiscount, 0));
  const taxableBeforeOrderDisc = roundCurrency(
    prelim.reduce((sum, p) => sum + p.netBeforeOrderDiscount, 0)
  );

  // Order-level discount computed on taxable value AFTER line discounts (no double counting)
  const orderDiscPct = Math.max(0, Math.min(100, input.orderDiscountPercent ?? 0));
  const orderDiscRaw =
    orderDiscPct > 0
      ? roundCurrency((taxableBeforeOrderDisc * orderDiscPct) / 100)
      : roundCurrency(Math.max(0, input.orderDiscountAmount ?? 0));
  const orderDiscountAmount = Math.min(taxableBeforeOrderDisc, orderDiscRaw);

  // Proportional allocation using largest-remainder adjustment on the last positive line
  let remainingOrderDisc = orderDiscountAmount;
  const lastPositiveIdx = prelim.reduce(
    (acc, p, idx) => (p.netBeforeOrderDiscount > 0 ? idx : acc),
    -1
  );

  const items: OrderLineItem[] = prelim.map((p, idx) => {
    let orderDiscountShare = 0;
    if (orderDiscountAmount > 0 && taxableBeforeOrderDisc > 0 && p.netBeforeOrderDiscount > 0) {
      if (idx === lastPositiveIdx) {
        orderDiscountShare = roundCurrency(Math.min(p.netBeforeOrderDiscount, remainingOrderDisc));
      } else {
        orderDiscountShare = roundCurrency(
          (p.netBeforeOrderDiscount / taxableBeforeOrderDisc) * orderDiscountAmount
        );
        orderDiscountShare = Math.min(orderDiscountShare, p.netBeforeOrderDiscount, remainingOrderDisc);
        remainingOrderDisc = roundCurrency(remainingOrderDisc - orderDiscountShare);
      }
    }

    const taxableValue = roundCurrency(Math.max(0, p.netBeforeOrderDiscount - orderDiscountShare));
    const gstRate = Math.max(0, Math.min(40, p.line.gstRatePercent ?? 0));

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (input.isInterState) {
      igstAmount = roundCurrency((taxableValue * gstRate) / 100);
    } else {
      const halfRate = gstRate / 2;
      cgstAmount = roundCurrency((taxableValue * halfRate) / 100);
      sgstAmount = roundCurrency((taxableValue * halfRate) / 100);
    }

    const totalAmount = roundCurrency(taxableValue + cgstAmount + sgstAmount + igstAmount);

    return {
      id: p.line.id,
      productUid: p.line.productUid,
      productName: p.line.productName,
      description: p.line.description ?? '',
      hsnCode: p.line.hsnCode ?? '',
      unit: p.line.unit,
      customUnitLabel: p.line.customUnitLabel,
      unitConversionFactorToMT: p.line.unitConversionFactorToMT ?? null,
      quantity: p.qty,
      dispatchedQuantity: roundWeight(p.line.dispatchedQuantity ?? 0),
      cancelledQuantity: roundWeight(p.line.cancelledQuantity ?? 0),
      shortQuantity: roundWeight(p.line.shortQuantity ?? 0),
      rate: p.rate,
      masterRateSnapshot: p.line.masterRateSnapshot,
      discountPercent: p.discPct,
      discountAmount: p.lineDiscount,
      orderDiscountShare,
      taxableValue,
      gstRatePercent: gstRate,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalAmount,
    };
  });

  const taxableValue = roundCurrency(items.reduce((sum, i) => sum + i.taxableValue, 0));
  const cgstTotal = roundCurrency(items.reduce((sum, i) => sum + i.cgstAmount, 0));
  const sgstTotal = roundCurrency(items.reduce((sum, i) => sum + i.sgstAmount, 0));
  const igstTotal = roundCurrency(items.reduce((sum, i) => sum + i.igstAmount, 0));
  const taxTotal = roundCurrency(cgstTotal + sgstTotal + igstTotal);
  const preRoundTotal = roundCurrency(taxableValue + taxTotal);
  const totalAmount = Math.round(preRoundTotal);
  const roundOff = roundCurrency(totalAmount - preRoundTotal);

  const totalQuantity = roundWeight(items.reduce((sum, i) => sum + i.quantity, 0));

  let allConvertible = items.length > 0;
  let mtSum = 0;
  for (const item of items) {
    const normalized = normalizeToMT(item.quantity, item.unit, item.unitConversionFactorToMT);
    if (normalized === null) {
      allConvertible = false;
      break;
    }
    mtSum += normalized;
  }

  return {
    items,
    totalQuantity,
    normalizedTotalMT: allConvertible ? roundWeight(mtSum) : null,
    subtotal,
    lineDiscountTotal,
    orderDiscountAmount,
    discountTotal: roundCurrency(lineDiscountTotal + orderDiscountAmount),
    taxableValue,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    preRoundTotal,
    roundOff,
    totalAmount,
  };
}

export function calculateCommissionIncome(params: {
  mode: OrderCommissionConfig['mode'];
  rate: number;
  quantity: number;
  taxableValue: number;
}): number {
  const safeRate = Math.max(0, Number.isFinite(params.rate) ? params.rate : 0);
  if (params.mode === 'per_mt') {
    return roundCurrency(Math.max(0, params.quantity) * safeRate);
  }
  if (params.mode === 'percent') {
    return roundCurrency((Math.max(0, params.taxableValue) * safeRate) / 100);
  }
  return roundCurrency(safeRate);
}

export interface EstimatedMarginResult {
  transactionModel: TransactionModel;
  recognizedRevenueExGst: number;
  purchaseCostExGst: number;
  allocatedExpenses: number;
  estimatedMargin: number;
  marginNote: string;
}

/**
 * Estimates order-level business margin strictly excluding GST input/output.
 * - Purchase & Resale / Bill-to-Ship-to: Sales taxable value − Purchase taxable cost − Allocated expenses.
 * - Commission / Agency: Commission income − Allocated expenses (underlying goods value is NOT revenue).
 */
export function calculateEstimatedMargin(params: {
  transactionModel: TransactionModel;
  salesTaxableValue: number;
  purchaseTaxableCost?: number;
  commissionIncome?: number;
  allocatedExpenses?: number;
}): EstimatedMarginResult {
  const expenses = roundCurrency(Math.max(0, params.allocatedExpenses ?? 0));

  if (params.transactionModel === 'commission_agency') {
    const commission = roundCurrency(Math.max(0, params.commissionIncome ?? 0));
    return {
      transactionModel: params.transactionModel,
      recognizedRevenueExGst: commission,
      purchaseCostExGst: 0,
      allocatedExpenses: expenses,
      estimatedMargin: roundCurrency(commission - expenses),
      marginNote:
        'Estimated commission margin (ex-GST). Underlying goods value is excluded from agent revenue.',
    };
  }

  const revenue = roundCurrency(Math.max(0, params.salesTaxableValue));
  const cost = roundCurrency(Math.max(0, params.purchaseTaxableCost ?? 0));
  return {
    transactionModel: params.transactionModel,
    recognizedRevenueExGst: revenue,
    purchaseCostExGst: cost,
    allocatedExpenses: expenses,
    estimatedMargin: roundCurrency(revenue - cost - expenses),
    marginNote:
      'Estimated gross margin (ex-GST) before finalized invoices and actual trip expenses.',
  };
}

export function determineInterState(
  businessStateCode: string | undefined,
  placeOfSupplyStateCode: string | undefined
): boolean {
  if (!businessStateCode || !placeOfSupplyStateCode) return false;
  return businessStateCode.padStart(2, '0') !== placeOfSupplyStateCode.padStart(2, '0');
}
