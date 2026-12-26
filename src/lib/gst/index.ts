import { getStateByCode } from '@/src/db/indianStates';
import type { InvoiceLineItem, PurchaseMismatchItem, PurchaseOrder } from '@/src/db/types';
import { roundCurrency, roundWeight } from '@/src/lib/format';
import { isValidHSNFormat } from '@/src/lib/validation';
import { amountToWordsINR } from './amountInWords';

export { amountToWordsINR };

export type GstSupplyType = 'intra_state' | 'inter_state';

export interface GstLineInput {
  id: string;
  productUid: string;
  productName: string;
  description?: string;
  hsnCode?: string;
  unit: string;
  customUnitLabel?: string;
  sourceOrderLineId?: string;
  sourceProformaLineId?: string;
  quantity: number;
  rate: number;
  discountPercent?: number;
  discountAmount?: number; // Fixed INR discount used when discountPercent is 0 or unset
  gstRatePercent: number | null | undefined; // NEVER fabricated; null triggers validation error
}

export interface GstCalculationInput {
  supplierStateCode: string;
  placeOfSupplyStateCode: string;
  lines: GstLineInput[];
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number; // Fixed INR discount used when invoiceDiscountPercent is 0 or unset
  roundOffEnabled?: boolean;
  /**
   * When true, missing GST rates are reported as blocking validation errors.
   * Preview calculations still succeed using 0% solely to display taxable amounts.
   */
  requireGstRateForAllLines?: boolean;
}

export interface GstHsnSummaryRow {
  hsnCode: string;
  gstRatePercent: number;
  taxableValue: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  totalTax: number;
}

export interface GstCalculationResult {
  validForFinalization: boolean;
  validationErrors: string[];
  validationWarnings: string[];
  supplyType: GstSupplyType;
  isInterState: boolean;
  supplierStateCode: string;
  supplierStateName: string;
  placeOfSupplyStateCode: string;
  placeOfSupplyStateName: string;
  items: InvoiceLineItem[];
  hsnSummary: GstHsnSummaryRow[];
  subtotal: number;
  lineDiscountTotal: number;
  invoiceDiscountAmount: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  preRoundTotal: number;
  roundOffEnabled: boolean;
  roundOff: number;
  totalAmount: number;
  amountInWords: string;
}

function normalizeStateCode(code: string | undefined | null): string {
  const cleaned = (code ?? '').trim();
  if (!cleaned) return '';
  if (/^\d{1,2}$/.test(cleaned)) return cleaned.padStart(2, '0');
  return cleaned;
}

/**
 * Resolves intra-state vs inter-state supply classification using stored Indian GST state codes.
 * Flags missing or invalid state codes explicitly instead of guessing.
 */
export function resolvePlaceOfSupply(
  supplierStateCodeInput: string | undefined | null,
  placeOfSupplyStateCodeInput: string | undefined | null
): {
  valid: boolean;
  supplierStateCode: string;
  supplierStateName: string;
  placeOfSupplyStateCode: string;
  placeOfSupplyStateName: string;
  supplyType: GstSupplyType;
  isInterState: boolean;
  errors: string[];
} {
  const supplierStateCode = normalizeStateCode(supplierStateCodeInput);
  const placeOfSupplyStateCode = normalizeStateCode(placeOfSupplyStateCodeInput);
  const supplierState = getStateByCode(supplierStateCode);
  const posState = getStateByCode(placeOfSupplyStateCode);
  const errors: string[] = [];

  if (!supplierState) {
    errors.push(
      supplierStateCode
        ? `Invalid supplier state code "${supplierStateCode}".`
        : 'Supplier / business state code is missing.'
    );
  }
  if (!posState) {
    errors.push(
      placeOfSupplyStateCode
        ? `Invalid place of supply state code "${placeOfSupplyStateCode}".`
        : 'Place of supply state code is missing.'
    );
  }

  const isInterState =
    Boolean(supplierState && posState) && supplierStateCode !== placeOfSupplyStateCode;

  return {
    valid: errors.length === 0,
    supplierStateCode,
    supplierStateName: supplierState?.name ?? '',
    placeOfSupplyStateCode,
    placeOfSupplyStateName: posState?.name ?? '',
    supplyType: isInterState ? 'inter_state' : 'intra_state',
    isInterState,
    errors,
  };
}

/**
 * Centralized GST Calculation Engine.
 * - Never fabricates HSN codes or GST rates.
 * - Applies line discounts first, then allocates invoice-level discount proportionally
 *   using largest-remainder adjustment (zero double-counting).
 * - Keeps GST strictly separate from taxable revenue/cost/margin.
 */
export function calculateGstDocument(input: GstCalculationInput): GstCalculationResult {
  const roundOffEnabled = input.roundOffEnabled !== false;
  const requireRates = input.requireGstRateForAllLines !== false;

  const pos = resolvePlaceOfSupply(input.supplierStateCode, input.placeOfSupplyStateCode);
  const validationErrors: string[] = [...pos.errors];
  const validationWarnings: string[] = [];

  if (input.lines.length === 0) {
    validationErrors.push('At least one line item is required.');
  }

  // Step 1: line gross & line discount
  const prelim = input.lines.map((line, index) => {
    const label = line.productName.trim() || `Line ${index + 1}`;
    const qty = roundWeight(Math.max(0, Number.isFinite(line.quantity) ? line.quantity : 0));
    const rate = roundCurrency(Math.max(0, Number.isFinite(line.rate) ? line.rate : 0));

    if (qty <= 0) {
      validationErrors.push(`${label}: Quantity must be greater than zero.`);
    }
    if (rate < 0) {
      validationErrors.push(`${label}: Rate cannot be negative.`);
    }

    const gross = roundCurrency(qty * rate);
    const discPct = Math.max(0, Math.min(100, Number.isFinite(line.discountPercent ?? 0) ? (line.discountPercent ?? 0) : 0));
    const rawLineDisc =
      discPct > 0
        ? roundCurrency((gross * discPct) / 100)
        : roundCurrency(Math.max(0, Number.isFinite(line.discountAmount ?? 0) ? (line.discountAmount ?? 0) : 0));
    const lineDiscount = Math.min(gross, rawLineDisc);
    const netBeforeInvoiceDisc = roundCurrency(Math.max(0, gross - lineDiscount));

    // GST rate validation (never invent a rate)
    const rawRate = line.gstRatePercent;
    const rateConfigured = typeof rawRate === 'number' && Number.isFinite(rawRate);
    let safeGstRate = 0;

    if (!rateConfigured) {
      const msg = `${label}: GST rate is not configured. Enter an explicit verified GST rate before finalizing.`;
      if (requireRates) {
        validationErrors.push(msg);
      } else {
        validationWarnings.push(msg);
      }
    } else if (rawRate < 0 || rawRate > 40) {
      validationErrors.push(`${label}: Invalid GST rate (${rawRate}%). Must be between 0% and 40%.`);
    } else {
      safeGstRate = rawRate;
    }

    // HSN/SAC validation (never invent HSN)
    const hsnClean = (line.hsnCode ?? '').trim();
    if (!hsnClean) {
      validationWarnings.push(`${label}: HSN/SAC code is missing. Verify before issuing a statutory tax invoice.`);
    } else if (!isValidHSNFormat(hsnClean)) {
      validationWarnings.push(`${label}: HSN/SAC code "${hsnClean}" should be 4, 6, or 8 digits.`);
    }

    return {
      line,
      label,
      qty,
      rate,
      gross,
      discPct,
      lineDiscount,
      netBeforeInvoiceDisc,
      rateConfigured,
      safeGstRate,
      hsnClean,
    };
  });

  const subtotal = roundCurrency(prelim.reduce((sum, p) => sum + p.gross, 0));
  const lineDiscountTotal = roundCurrency(prelim.reduce((sum, p) => sum + p.lineDiscount, 0));
  const taxableBeforeInvDisc = roundCurrency(
    prelim.reduce((sum, p) => sum + p.netBeforeInvoiceDisc, 0)
  );

  // Step 2: invoice-level discount applied ONLY on taxable value after line discounts
  const invDiscPct = Math.max(
    0,
    Math.min(100, Number.isFinite(input.invoiceDiscountPercent ?? 0) ? (input.invoiceDiscountPercent ?? 0) : 0)
  );
  const rawInvDisc =
    invDiscPct > 0
      ? roundCurrency((taxableBeforeInvDisc * invDiscPct) / 100)
      : roundCurrency(
          Math.max(0, Number.isFinite(input.invoiceDiscountAmount ?? 0) ? (input.invoiceDiscountAmount ?? 0) : 0)
        );
  const invoiceDiscountAmount = Math.min(taxableBeforeInvDisc, rawInvDisc);

  let remainingInvDisc = invoiceDiscountAmount;
  const lastPositiveIdx = prelim.reduce(
    (acc, p, idx) => (p.netBeforeInvoiceDisc > 0 ? idx : acc),
    -1
  );

  // Step 3: proportional discount allocation & tax split per line
  const items: InvoiceLineItem[] = prelim.map((p, idx) => {
    let orderDiscountShare = 0;
    if (invoiceDiscountAmount > 0 && taxableBeforeInvDisc > 0 && p.netBeforeInvoiceDisc > 0) {
      if (idx === lastPositiveIdx) {
        orderDiscountShare = roundCurrency(Math.min(p.netBeforeInvoiceDisc, remainingInvDisc));
      } else {
        orderDiscountShare = roundCurrency(
          (p.netBeforeInvoiceDisc / taxableBeforeInvDisc) * invoiceDiscountAmount
        );
        orderDiscountShare = Math.min(orderDiscountShare, p.netBeforeInvoiceDisc, remainingInvDisc);
        remainingInvDisc = roundCurrency(remainingInvDisc - orderDiscountShare);
      }
    }

    const taxableValue = roundCurrency(Math.max(0, p.netBeforeInvoiceDisc - orderDiscountShare));
    const gstRate = p.safeGstRate;

    let cgstRate = 0;
    let sgstRate = 0;
    let igstRate = 0;
    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;

    if (pos.isInterState) {
      igstRate = gstRate;
      igstAmount = roundCurrency((taxableValue * gstRate) / 100);
    } else {
      const halfRate = gstRate / 2;
      cgstRate = halfRate;
      sgstRate = halfRate;
      cgstAmount = roundCurrency((taxableValue * halfRate) / 100);
      sgstAmount = roundCurrency((taxableValue * halfRate) / 100);
    }

    const lineTotal = roundCurrency(taxableValue + cgstAmount + sgstAmount + igstAmount);

    return {
      id: p.line.id,
      productUid: p.line.productUid,
      productName: p.line.productName,
      description: p.line.description ?? '',
      hsnCode: p.hsnClean,
      unit: p.line.unit,
      customUnitLabel: p.line.customUnitLabel,
      sourceOrderLineId: p.line.sourceOrderLineId,
      sourceProformaLineId: p.line.sourceProformaLineId,
      quantity: p.qty,
      rate: p.rate,
      grossAmount: p.gross,
      discountPercent: p.discPct,
      discountAmount: p.lineDiscount,
      orderDiscountShare,
      taxableValue,
      gstRatePercent: gstRate,
      gstRateConfigured: p.rateConfigured,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      lineTotal,
    };
  });

  // Step 4: HSN/SAC summary grouping
  const hsnMap = new Map<string, GstHsnSummaryRow>();
  for (const item of items) {
    const keyHsn = item.hsnCode || 'UNSPECIFIED';
    const key = `${keyHsn}::${item.gstRatePercent}`;
    const existing = hsnMap.get(key) ?? {
      hsnCode: keyHsn,
      gstRatePercent: item.gstRatePercent,
      taxableValue: 0,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      totalTax: 0,
    };
    existing.taxableValue = roundCurrency(existing.taxableValue + item.taxableValue);
    existing.cgstAmount = roundCurrency(existing.cgstAmount + item.cgstAmount);
    existing.sgstAmount = roundCurrency(existing.sgstAmount + item.sgstAmount);
    existing.igstAmount = roundCurrency(existing.igstAmount + item.igstAmount);
    existing.totalTax = roundCurrency(existing.cgstAmount + existing.sgstAmount + existing.igstAmount);
    hsnMap.set(key, existing);
  }

  const taxableValue = roundCurrency(items.reduce((s, i) => s + i.taxableValue, 0));
  const cgstTotal = roundCurrency(items.reduce((s, i) => s + i.cgstAmount, 0));
  const sgstTotal = roundCurrency(items.reduce((s, i) => s + i.sgstAmount, 0));
  const igstTotal = roundCurrency(items.reduce((s, i) => s + i.igstAmount, 0));
  const taxTotal = roundCurrency(cgstTotal + sgstTotal + igstTotal);
  const preRoundTotal = roundCurrency(taxableValue + taxTotal);
  const totalAmount = roundOffEnabled ? Math.round(preRoundTotal) : preRoundTotal;
  const roundOff = roundOffEnabled ? roundCurrency(totalAmount - preRoundTotal) : 0;

  return {
    validForFinalization: validationErrors.length === 0,
    validationErrors,
    validationWarnings,
    supplyType: pos.supplyType,
    isInterState: pos.isInterState,
    supplierStateCode: pos.supplierStateCode,
    supplierStateName: pos.supplierStateName,
    placeOfSupplyStateCode: pos.placeOfSupplyStateCode,
    placeOfSupplyStateName: pos.placeOfSupplyStateName,
    items,
    hsnSummary: Array.from(hsnMap.values()),
    subtotal,
    lineDiscountTotal,
    invoiceDiscountAmount,
    discountTotal: roundCurrency(lineDiscountTotal + invoiceDiscountAmount),
    taxableValue,
    cgstTotal,
    sgstTotal,
    igstTotal,
    taxTotal,
    preRoundTotal,
    roundOffEnabled,
    roundOff,
    totalAmount,
    amountInWords: amountToWordsINR(totalAmount),
  };
}

/**
 * Compares a supplier's Purchase Invoice Record against the linked Purchase Order
 * to highlight quantity, rate, HSN, GST rate, tax amount, and total mismatches.
 * Accounts for previously invoiced quantities when partially invoicing a PO.
 */
export function detectPurchaseOrderMismatches(params: {
  purchaseOrder: PurchaseOrder;
  invoiceItems: InvoiceLineItem[];
  invoiceTaxableValue: number;
  invoiceTaxTotal: number;
  invoiceTotalAmount: number;
  previouslyInvoicedByLineId?: Record<string, number>;
}): PurchaseMismatchItem[] {
  const { purchaseOrder, invoiceItems, previouslyInvoicedByLineId = {} } = params;
  const mismatches: PurchaseMismatchItem[] = [];
  const poLineMap = new Map(purchaseOrder.items.map((item) => [item.id, item]));
  const poByProductMap = new Map(purchaseOrder.items.map((item) => [item.productUid, item]));

  let expectedTaxableForInvoicedQty = 0;
  let expectedTaxForInvoicedQty = 0;

  for (const invLine of invoiceItems) {
    const poLine =
      (invLine.sourceOrderLineId ? poLineMap.get(invLine.sourceOrderLineId) : undefined) ??
      poByProductMap.get(invLine.productUid);

    if (!poLine) {
      mismatches.push({
        field: 'quantity',
        lineItemId: invLine.id,
        productName: invLine.productName,
        poValue: 'Not on PO',
        invoiceValue: invLine.quantity,
        message: `${invLine.productName} is billed on the supplier invoice but was not found on PO ${purchaseOrder.orderNumber}.`,
      });
      continue;
    }

    const prevQty = previouslyInvoicedByLineId[poLine.id] ?? 0;
    const eligibleQty = Math.max(0, roundWeight(poLine.quantity - prevQty));

    if (invLine.quantity - eligibleQty > 0.0005) {
      mismatches.push({
        field: 'quantity',
        lineItemId: invLine.id,
        productName: invLine.productName,
        poValue: eligibleQty,
        invoiceValue: invLine.quantity,
        difference: roundWeight(invLine.quantity - eligibleQty),
        message: `${invLine.productName}: Billed qty (${invLine.quantity}) exceeds remaining PO qty (${eligibleQty}).`,
      });
    }

    if (Math.abs(invLine.rate - poLine.rate) > 0.01) {
      mismatches.push({
        field: 'rate',
        lineItemId: invLine.id,
        productName: invLine.productName,
        poValue: poLine.rate,
        invoiceValue: invLine.rate,
        difference: roundCurrency(invLine.rate - poLine.rate),
        message: `${invLine.productName}: Rate differs (PO: Rs.${poLine.rate.toFixed(2)}, Bill: Rs.${invLine.rate.toFixed(2)}).`,
      });
    }

    if ((poLine.hsnCode || '').trim() && (invLine.hsnCode || '').trim() && poLine.hsnCode.trim() !== invLine.hsnCode.trim()) {
      mismatches.push({
        field: 'hsn',
        lineItemId: invLine.id,
        productName: invLine.productName,
        poValue: poLine.hsnCode,
        invoiceValue: invLine.hsnCode,
        message: `${invLine.productName}: HSN differs (PO: ${poLine.hsnCode}, Bill: ${invLine.hsnCode}).`,
      });
    }

    if (Math.abs(invLine.gstRatePercent - poLine.gstRatePercent) > 0.001) {
      mismatches.push({
        field: 'gst_rate',
        lineItemId: invLine.id,
        productName: invLine.productName,
        poValue: poLine.gstRatePercent,
        invoiceValue: invLine.gstRatePercent,
        difference: roundCurrency(invLine.gstRatePercent - poLine.gstRatePercent),
        message: `${invLine.productName}: GST rate differs (PO: ${poLine.gstRatePercent}%, Bill: ${invLine.gstRatePercent}%).`,
      });
    }

    // Compare expected proportional value for the billed quantity
    const poUnitTaxable = poLine.quantity > 0 ? poLine.taxableValue / poLine.quantity : poLine.rate;
    const expectedLineTaxable = roundCurrency(poUnitTaxable * invLine.quantity);
    const expectedLineTax = roundCurrency((expectedLineTaxable * poLine.gstRatePercent) / 100);
    expectedTaxableForInvoicedQty = roundCurrency(expectedTaxableForInvoicedQty + expectedLineTaxable);
    expectedTaxForInvoicedQty = roundCurrency(expectedTaxForInvoicedQty + expectedLineTax);
  }

  if (Math.abs(params.invoiceTaxableValue - expectedTaxableForInvoicedQty) > 1) {
    mismatches.push({
      field: 'taxable_value',
      poValue: expectedTaxableForInvoicedQty,
      invoiceValue: params.invoiceTaxableValue,
      difference: roundCurrency(params.invoiceTaxableValue - expectedTaxableForInvoicedQty),
      message: `Taxable subtotal differs from PO expectation (Expected: Rs.${expectedTaxableForInvoicedQty.toFixed(2)}, Bill: Rs.${params.invoiceTaxableValue.toFixed(2)}).`,
    });
  }

  if (Math.abs(params.invoiceTaxTotal - expectedTaxForInvoicedQty) > 1) {
    mismatches.push({
      field: 'tax_amount',
      poValue: expectedTaxForInvoicedQty,
      invoiceValue: params.invoiceTaxTotal,
      difference: roundCurrency(params.invoiceTaxTotal - expectedTaxForInvoicedQty),
      message: `Tax total differs from PO expectation (Expected: Rs.${expectedTaxForInvoicedQty.toFixed(2)}, Bill: Rs.${params.invoiceTaxTotal.toFixed(2)}).`,
    });
  }

  const expectedTotal = Math.round(expectedTaxableForInvoicedQty + expectedTaxForInvoicedQty);
  if (Math.abs(params.invoiceTotalAmount - expectedTotal) > 1) {
    mismatches.push({
      field: 'total_amount',
      poValue: expectedTotal,
      invoiceValue: params.invoiceTotalAmount,
      difference: roundCurrency(params.invoiceTotalAmount - expectedTotal),
      message: `Invoice total differs from PO expectation (Expected: Rs.${expectedTotal.toFixed(2)}, Bill: Rs.${params.invoiceTotalAmount.toFixed(2)}).`,
    });
  }

  return mismatches;
}
