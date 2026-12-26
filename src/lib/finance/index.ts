import { getFinancialYear, roundCurrency, roundWeight } from '@/src/lib/format';
import { normalizeToMT } from '@/src/lib/quantity';
import type {
  AdvanceAllocationRecord,
  AdvanceRecord,
  Customer,
  ExpenseRecord,
  FinancialAdjustmentRecord,
  LorryHireRecord,
  OpeningBalanceRecord,
  PaymentAllocationRecord,
  PaymentRecord,
  PurchaseInvoice,
  PurchaseOrder,
  SalesInvoice,
  SalesOrder,
  Supplier,
  TransactionModel,
  Transporter,
  Trip,
} from '@/src/db/types';

// ============================================================
// CONSTANTS & LABELS
// ============================================================

export const PAYMENT_MODE_LABELS: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  cheque: 'Cheque',
  other: 'Other',
};

export const PAYMENT_TYPE_LABELS: Record<string, string> = {
  customer_receipt: 'Customer Receipt',
  supplier_payment: 'Supplier Payment',
  transporter_payment: 'Transporter Payment',
  other_payment: 'Other Payment',
  customer_advance: 'Customer Advance',
  supplier_advance: 'Supplier Advance',
  transport_advance: 'Transport Advance',
  refund_to_customer: 'Refund to Customer',
  refund_from_supplier: 'Refund from Supplier',
};

export const DEFAULT_EXPENSE_CATEGORIES: Array<{
  slug: string;
  label: string;
  isTransportCategory: boolean;
}> = [
  { slug: 'lorry_freight', label: 'Lorry Freight', isTransportCategory: true },
  { slug: 'loading', label: 'Loading Charges', isTransportCategory: true },
  { slug: 'unloading', label: 'Unloading Charges', isTransportCategory: true },
  { slug: 'weighbridge_charges', label: 'Weighbridge Charges', isTransportCategory: true },
  { slug: 'fuel', label: 'Fuel / Diesel', isTransportCategory: true },
  { slug: 'driver_expenses', label: 'Driver Expenses', isTransportCategory: true },
  { slug: 'labour', label: 'Labour Charges', isTransportCategory: false },
  { slug: 'office_expenses', label: 'Office Expenses', isTransportCategory: false },
  { slug: 'rent', label: 'Rent', isTransportCategory: false },
  { slug: 'electricity', label: 'Electricity', isTransportCategory: false },
  { slug: 'telephone_internet', label: 'Telephone & Internet', isTransportCategory: false },
  { slug: 'repairs_maintenance', label: 'Repairs & Maintenance', isTransportCategory: false },
  { slug: 'bank_charges', label: 'Bank Charges', isTransportCategory: false },
  { slug: 'professional_fees', label: 'Professional Fees', isTransportCategory: false },
  { slug: 'diesel_reimbursement', label: 'Diesel Reimbursement', isTransportCategory: true },
  { slug: 'miscellaneous', label: 'Other / Miscellaneous', isTransportCategory: false },
];

export const EXPENSE_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  DEFAULT_EXPENSE_CATEGORIES.map((c) => [c.slug, c.label])
);

export type AgeingBucketId = 'not_due' | '1_30' | '31_60' | '61_90' | '90_plus';

export interface AgeingBuckets {
  not_due: number;
  '1_30': number;
  '31_60': number;
  '61_90': number;
  '90_plus': number;
  total: number;
}

export function createEmptyAgeingBuckets(): AgeingBuckets {
  return { not_due: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0, total: 0 };
}

export const AGEING_BUCKET_LABELS: Record<AgeingBucketId, string> = {
  not_due: 'Not Due',
  '1_30': '1–30 Days',
  '31_60': '31–60 Days',
  '61_90': '61–90 Days',
  '90_plus': '> 90 Days',
};

export function daysBetweenISO(fromISO: string, toISO: string): number {
  const from = new Date(`${fromISO.slice(0, 10)}T00:00:00`);
  const to = new Date(`${toISO.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  return Math.floor((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

export function computeAgeingBucket(
  dueDateISO: string | undefined | null,
  asOfDateISO: string
): { bucket: AgeingBucketId; daysOverdue: number } {
  if (!dueDateISO) return { bucket: 'not_due', daysOverdue: 0 };
  const diff = daysBetweenISO(dueDateISO, asOfDateISO);
  if (diff <= 0) return { bucket: 'not_due', daysOverdue: 0 };
  if (diff <= 30) return { bucket: '1_30', daysOverdue: diff };
  if (diff <= 60) return { bucket: '31_60', daysOverdue: diff };
  if (diff <= 90) return { bucket: '61_90', daysOverdue: diff };
  return { bucket: '90_plus', daysOverdue: diff };
}

// ============================================================
// ELIGIBLE DOCUMENT & DATE HELPERS
// ============================================================

export function isFinalizedSalesInvoice(inv: SalesInvoice): boolean {
  return (
    inv.documentKind === 'tax_invoice' &&
    inv.status !== 'draft' &&
    inv.status !== 'cancelled'
  );
}

export function isPostedSalesNote(inv: SalesInvoice): boolean {
  return (
    (inv.documentKind === 'credit_note' || inv.documentKind === 'debit_note') &&
    inv.status !== 'draft' &&
    inv.status !== 'cancelled'
  );
}

export function isFinalizedPurchaseInvoice(inv: PurchaseInvoice): boolean {
  return inv.status !== 'draft' && inv.status !== 'cancelled';
}

export function isInDateRange(
  dateISO: string | undefined,
  filters?: { financialYear?: string; dateFrom?: string; dateTo?: string; docFY?: string }
): boolean {
  if (!dateISO) return false;
  if (filters?.financialYear && filters.financialYear !== 'all') {
    const fy = filters.docFY || getFinancialYear(dateISO);
    if (fy !== filters.financialYear) return false;
  }
  if (filters?.dateFrom && dateISO < filters.dateFrom) return false;
  if (filters?.dateTo && dateISO > filters.dateTo) return false;
  return true;
}

// ============================================================
// ALLOCATION VALIDATION GUARDS
// ============================================================

export interface AllocationValidationItem {
  targetUid: string;
  targetNumber: string;
  allocatedAmount: number;
  eligibleOutstanding: number;
}

export function isSupplierExpenseEligibleForPayment(expense: ExpenseRecord, paymentType: string, supplierUid: string): boolean {
  return paymentType === 'supplier_payment' &&
    expense.status !== 'cancelled' &&
    expense.vendorType === 'supplier' &&
    expense.vendorUid === supplierUid;
}

export function isLorryHireEligibleForTransporterPayment(hire: LorryHireRecord, paymentType: string, transporterUid: string): boolean {
  return paymentType === 'transporter_payment' &&
    hire.status === 'confirmed' &&
    hire.transporterUid === transporterUid;
}

export function applyLorryHireAdvance(hire: LorryHireRecord, amount: number): LorryHireRecord {
  const value = roundCurrency(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Advance adjustment must be greater than zero.');
  const outstanding = getLorryHireOutstanding(hire);
  if (value > outstanding + 0.01) throw new Error('Advance adjustment exceeds the Lorry Hire outstanding balance.');
  const advancePaid = roundCurrency((hire.advancePaid ?? 0) + value);
  const balancePayable = roundCurrency(Math.max(0, outstanding - value));
  const total = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
  return { ...hire, advancePaid, balancePayable, paymentStatus: balancePayable <= 0.01 && total > 0 ? 'paid' : 'partial' };
}

export function reverseLorryHireAdvance(hire: LorryHireRecord, amount: number): LorryHireRecord {
  const value = roundCurrency(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Advance reversal must be greater than zero.');
  const advancePaid = roundCurrency(hire.advancePaid ?? 0);
  if (value > advancePaid + 0.01) throw new Error('Advance reversal exceeds the amount adjusted against this Lorry Hire voucher.');
  const total = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
  const nextAdvancePaid = roundCurrency(Math.max(0, advancePaid - value));
  const balancePayable = roundCurrency(Math.min(total - nextAdvancePaid, (hire.balancePayable ?? getLorryHireOutstanding(hire)) + value));
  return { ...hire, advancePaid: nextAdvancePaid, balancePayable, paymentStatus: balancePayable <= 0.01 && total > 0 ? 'paid' : balancePayable < total - 0.01 ? 'partial' : 'unpaid' };
}

/** Apply a transporter payout to a confirmed Lorry Hire voucher. */
export function applyLorryHirePayment(hire: LorryHireRecord, amount: number): LorryHireRecord {
  const value = roundCurrency(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Lorry Hire payment must be greater than zero.');
  const outstanding = getLorryHireOutstanding(hire);
  if (value > outstanding + 0.01) throw new Error('Payment exceeds the Lorry Hire outstanding balance.');
  const balancePayable = roundCurrency(Math.max(0, outstanding - value));
  const total = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
  return { ...hire, balancePayable, paymentStatus: balancePayable <= 0.01 && total > 0 ? 'paid' : 'partial' };
}

/** Restore only the amount previously settled by payment; advance adjustments remain untouched. */
export function reverseLorryHirePayment(hire: LorryHireRecord, amount: number): LorryHireRecord {
  const value = roundCurrency(amount);
  if (!Number.isFinite(value) || value <= 0) throw new Error('Lorry Hire payment reversal must be greater than zero.');
  const total = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
  const advancePaid = roundCurrency(hire.advancePaid ?? 0);
  const outstanding = getLorryHireOutstanding(hire);
  const paymentSettled = roundCurrency(Math.max(0, total - advancePaid - outstanding));
  if (value > paymentSettled + 0.01) throw new Error('Payment reversal exceeds the amount settled by transporter payouts.');
  const balancePayable = roundCurrency(Math.min(Math.max(0, total - advancePaid), outstanding + value));
  return { ...hire, balancePayable, paymentStatus: balancePayable <= 0.01 && total > 0 ? 'paid' : balancePayable < total - 0.01 ? 'partial' : 'unpaid' };
}

export function getLorryHireOutstanding(hire: LorryHireRecord): number {
  const outstanding = hire.balancePayable ?? hire.grandTotalPayable ?? hire.totalPayableBeforeTax;
  return roundCurrency(Math.max(0, outstanding));
}

export function getExpenseOutstanding(expense: ExpenseRecord): number {
  const outstanding = expense.balanceDue ?? (expense.amount - (expense.paidAmount ?? 0));
  return roundCurrency(Math.max(0, outstanding));
}

export function validatePaymentAllocation(params: {
  paymentAmount: number;
  allocations: AllocationValidationItem[];
  allowUnallocatedAsAdvance?: boolean;
}): {
  ok: boolean;
  totalAllocated: number;
  unallocatedAmount: number;
  errors: string[];
} {
  const errors: string[] = [];
  const payAmt = roundCurrency(params.paymentAmount);

  if (!Number.isFinite(payAmt) || payAmt <= 0) {
    errors.push('Payment amount must be greater than zero.');
  }

  const seenTargets = new Set<string>();
  let totalAllocated = 0;

  for (const alloc of params.allocations) {
    const amt = roundCurrency(alloc.allocatedAmount);
    if (amt < 0) {
      errors.push(`${alloc.targetNumber}: Allocation amount cannot be negative.`);
      continue;
    }
    if (amt === 0) continue;
    if (seenTargets.has(alloc.targetUid)) {
      errors.push(`Duplicate allocation detected for document ${alloc.targetNumber}.`);
      continue;
    }
    seenTargets.add(alloc.targetUid);

    if (amt > roundCurrency(alloc.eligibleOutstanding) + 0.01) {
      errors.push(
        `${alloc.targetNumber}: Allocated ₹${amt.toFixed(2)} exceeds eligible outstanding ₹${roundCurrency(alloc.eligibleOutstanding).toFixed(2)}.`
      );
    }
    totalAllocated = roundCurrency(totalAllocated + amt);
  }

  if (totalAllocated > payAmt + 0.01) {
    errors.push(
      `Total allocated (₹${totalAllocated.toFixed(2)}) exceeds payment amount (₹${payAmt.toFixed(2)}).`
    );
  }

  const unallocatedAmount = roundCurrency(Math.max(0, payAmt - totalAllocated));
  if (!params.allowUnallocatedAsAdvance && unallocatedAmount > 0.01 && params.allocations.length > 0) {
    // Allowed only when deliberately retaining as advance / unallocated
  }

  return {
    ok: errors.length === 0,
    totalAllocated,
    unallocatedAmount,
    errors,
  };
}

export function validateAdvanceAllocation(params: {
  availableAdvance: number;
  allocatedAmount: number;
  targetOutstanding: number;
  targetNumber: string;
}): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const avail = roundCurrency(params.availableAdvance);
  const amt = roundCurrency(params.allocatedAmount);
  const out = roundCurrency(params.targetOutstanding);

  if (!Number.isFinite(amt) || amt <= 0) {
    errors.push('Adjustment amount must be greater than zero.');
  }
  if (amt > avail + 0.01) {
    errors.push(
      `Adjustment ₹${amt.toFixed(2)} exceeds available advance balance ₹${avail.toFixed(2)}.`
    );
  }
  if (amt > out + 0.01) {
    errors.push(
      `${params.targetNumber}: Adjustment ₹${amt.toFixed(2)} exceeds outstanding balance ₹${out.toFixed(2)}.`
    );
  }
  return { ok: errors.length === 0, errors };
}

// ============================================================
// INVOICE NOTE-ADJUSTED BALANCES (WITHOUT MUTATING ORIGINALS)
// ============================================================

export function getSalesInvoiceCreditDebitAdjustments(
  invoiceUid: string,
  allSalesInvoices: SalesInvoice[]
): { creditNotesTotal: number; debitNotesTotal: number; netAdjustment: number } {
  let creditNotesTotal = 0;
  let debitNotesTotal = 0;
  for (const doc of allSalesInvoices) {
    if (!isPostedSalesNote(doc) || doc.originalInvoiceUid !== invoiceUid) continue;
    if (doc.documentKind === 'credit_note') {
      creditNotesTotal = roundCurrency(creditNotesTotal + doc.totalAmount);
    } else if (doc.documentKind === 'debit_note') {
      debitNotesTotal = roundCurrency(debitNotesTotal + doc.totalAmount);
    }
  }
  return {
    creditNotesTotal,
    debitNotesTotal,
    netAdjustment: roundCurrency(debitNotesTotal - creditNotesTotal),
  };
}

/** Effective receivable after posted credit/debit notes, before receipts or advances. */
export function getSalesInvoiceAdjustedTotal(
  invoice: SalesInvoice,
  allSalesInvoices: SalesInvoice[]
): number {
  const adjustment = getSalesInvoiceCreditDebitAdjustments(invoice.uid, allSalesInvoices);
  return roundCurrency(Math.max(0, invoice.totalAmount + adjustment.netAdjustment));
}

/** Outstanding customer receivable after posted notes and receipts already allocated to the invoice. */
export function getSalesInvoiceAdjustedOutstanding(
  invoice: SalesInvoice,
  allSalesInvoices: SalesInvoice[]
): number {
  return roundCurrency(Math.max(0, getSalesInvoiceAdjustedTotal(invoice, allSalesInvoices) - (invoice.receivedAmount ?? 0)));
}

// ============================================================
// UNIFIED EXPENSES (SINGLE SOURCE OF TRUTH — NO DOUBLE-COUNT)
// ============================================================

export interface UnifiedExpenseRow {
  uid: string;
  expenseNumber: string;
  financialYear: string;
  date: string;
  category: string;
  categoryLabel: string;
  description: string;
  paidTo: string;
  sourceType: 'manual' | 'lorry_hire' | 'trip';
  sourceLabel: string;
  sourceUid?: string;
  amountBeforeGst: number;
  gstAmount: number;
  gstTreatment: string;
  totalAmount: number;
  paidAmount: number;
  balanceDue: number;
  paymentStatus: 'unpaid' | 'partial' | 'paid';
  linkedTripUid?: string;
  linkedTripNumber?: string;
  linkedOrderNumber?: string;
  status: 'posted' | 'cancelled';
  isTransport: boolean;
  rawExpense?: ExpenseRecord;
  rawLorryHire?: LorryHireRecord;
  rawTrip?: Trip;
}

const TRANSPORT_CATEGORY_SET = new Set(
  DEFAULT_EXPENSE_CATEGORIES.filter((c) => c.isTransportCategory).map((c) => c.slug)
);

export function computeUnifiedExpenses(params: {
  manualExpenses: ExpenseRecord[];
  lorryHires: LorryHireRecord[];
  trips: Trip[];
  categoryLabels?: Record<string, string>;
  includeCancelled?: boolean;
}): UnifiedExpenseRow[] {
  const labels = { ...EXPENSE_CATEGORY_LABELS, ...(params.categoryLabels ?? {}) };
  const rows: UnifiedExpenseRow[] = [];
  const linkedSourceUids = new Set<string>();
  const manualFreightTripUids = new Set<string>();

  for (const exp of params.manualExpenses) {
    if (!params.includeCancelled && exp.status === 'cancelled') continue;
    if (exp.sourceUid) linkedSourceUids.add(exp.sourceUid);
    if (exp.linkedTripUid && exp.category === 'lorry_freight' && exp.status !== 'cancelled') {
      manualFreightTripUids.add(exp.linkedTripUid);
    }

    const beforeGst = roundCurrency(exp.amountBeforeGst ?? exp.amount ?? 0);
    const gstAmt = roundCurrency(exp.gstAmount ?? 0);
    const total = roundCurrency(exp.amount ?? beforeGst + gstAmt);
    const paid = roundCurrency(exp.paidAmount ?? (exp.paymentStatus === 'unpaid' ? 0 : total));
    const bal = roundCurrency(Math.max(0, total - paid));

    rows.push({
      uid: exp.uid,
      expenseNumber: exp.expenseNumber,
      financialYear: exp.financialYear || getFinancialYear(exp.expenseDate),
      date: exp.expenseDate,
      category: exp.category,
      categoryLabel: exp.categoryLabel || labels[exp.category] || exp.category,
      description: exp.description || exp.notes || '',
      paidTo: exp.paidTo || '—',
      sourceType: exp.sourceType ?? 'manual',
      sourceLabel:
        exp.sourceType === 'lorry_hire'
          ? 'Lorry Hire'
          : exp.sourceType === 'trip'
            ? 'Trip Sheet'
            : 'Manual Entry',
      sourceUid: exp.sourceUid,
      amountBeforeGst: beforeGst,
      gstAmount: gstAmt,
      gstTreatment: exp.gstTreatment ?? 'none',
      totalAmount: total,
      paidAmount: paid,
      balanceDue: bal,
      paymentStatus: bal <= 0.01 && total > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      linkedTripUid: exp.linkedTripUid,
      linkedTripNumber: exp.linkedTripNumber,
      linkedOrderNumber: exp.linkedSalesOrderNumber || exp.linkedPurchaseOrderNumber,
      status: exp.status ?? 'posted',
      isTransport: TRANSPORT_CATEGORY_SET.has(exp.category),
      rawExpense: exp,
    });
  }

  const voucheredTripUids = new Set<string>();
  for (const lh of params.lorryHires) {
    if (lh.status === 'cancelled' && !params.includeCancelled) continue;
    if (lh.tripUid && lh.status !== 'cancelled') voucheredTripUids.add(lh.tripUid);
    // Avoid double-counting if already mirrored as a manual expense referencing this lorry hire
    if (linkedSourceUids.has(lh.uid)) continue;

    const beforeGst = roundCurrency(lh.totalPayableBeforeTax ?? 0);
    const gstAmt = roundCurrency(lh.freightGstAmount ?? 0);
    const payable = roundCurrency(lh.grandTotalPayable ?? beforeGst);
    const paid = roundCurrency(Math.max(0, payable - (lh.balancePayable ?? payable)));
    const bal = roundCurrency(Math.max(0, lh.balancePayable ?? payable - paid));

    rows.push({
      uid: lh.uid,
      expenseNumber: lh.voucherNumber,
      financialYear: lh.financialYear || getFinancialYear(lh.hireDate),
      date: lh.hireDate,
      category: 'lorry_freight',
      categoryLabel: labels.lorry_freight || 'Lorry Freight',
      description: `Freight ${lh.originLocation || ''} → ${lh.destinationLocation || ''} (${lh.vehicleNumberSnapshot})`.trim(),
      paidTo: lh.transporterNameSnapshot,
      sourceType: 'lorry_hire',
      sourceLabel: 'Lorry Hire Voucher (Bundle 5)',
      sourceUid: lh.uid,
      amountBeforeGst: beforeGst,
      gstAmount: gstAmt,
      gstTreatment: lh.freightGstApplicable ? (lh.freightGstTreatment ?? 'rcm') : 'none',
      totalAmount: payable,
      paidAmount: paid,
      balanceDue: bal,
      paymentStatus: bal <= 0.01 && payable > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
      linkedTripUid: lh.tripUid,
      linkedTripNumber: lh.tripNumber,
      status: lh.status === 'cancelled' ? 'cancelled' : 'posted',
      isTransport: true,
      rawLorryHire: lh,
    });
  }

  // Only include trip freight expenses if NO active lorry hire voucher AND NO manual freight expense covers the trip
  for (const trip of params.trips) {
    if (trip.status === 'cancelled') continue;
    if (voucheredTripUids.has(trip.uid)) continue;
    if (manualFreightTripUids.has(trip.uid)) continue;
    if (linkedSourceUids.has(trip.uid)) continue;
    const totalTripExp = roundCurrency(trip.totalTripExpenses ?? 0);
    if (totalTripExp <= 0) continue;

    rows.push({
      uid: trip.uid,
      expenseNumber: trip.tripNumber,
      financialYear: trip.financialYear || getFinancialYear(trip.loadingDate),
      date: trip.loadingDate,
      category: 'lorry_freight',
      categoryLabel: labels.lorry_freight || 'Lorry Freight',
      description: `Trip expenses (${trip.vehicleNumberSnapshot})`,
      paidTo: trip.transporterNameSnapshot || 'Direct / Market Lorry',
      sourceType: 'trip',
      sourceLabel: 'Trip Sheet (Unvouchered)',
      sourceUid: trip.uid,
      amountBeforeGst: totalTripExp,
      gstAmount: 0,
      gstTreatment: 'none',
      totalAmount: totalTripExp,
      paidAmount: 0,
      balanceDue: totalTripExp,
      paymentStatus: 'unpaid',
      linkedTripUid: trip.uid,
      linkedTripNumber: trip.tripNumber,
      linkedOrderNumber: trip.salesOrderNumber || trip.purchaseOrderNumber,
      status: 'posted',
      isTransport: true,
      rawTrip: trip,
    });
  }

  return rows.sort((a, b) => b.date.localeCompare(a.date) || b.expenseNumber.localeCompare(a.expenseNumber));
}

// ============================================================
// CUSTOMER & SUPPLIER LEDGER ENGINES
// ============================================================

export interface LedgerEntry {
  id: string;
  date: string;
  documentType:
    | 'opening_balance'
    | 'tax_invoice'
    | 'purchase_invoice'
    | 'credit_note'
    | 'debit_note'
    | 'receipt'
    | 'payment'
    | 'advance'
    | 'advance_adjustment'
    | 'adjustment'
    | 'reversal';
  documentLabel: string;
  reference: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  balanceSide: 'Dr' | 'Cr';
  dueDate?: string;
  outstanding?: number;
}

export interface OutstandingInvoiceRow {
  uid: string;
  number: string;
  supplierInvoiceNumber?: string;
  date: string;
  dueDate: string;
  originalAmount: number;
  noteAdjustment: number;
  settledAmount: number;
  balanceDue: number;
  daysOverdue: number;
  bucket: AgeingBucketId;
  status: string;
}

export interface PartyLedgerResult {
  partyUid: string;
  partyName: string;
  partyGstin: string;
  partyType: 'customer' | 'supplier';
  openingBalanceAmount: number;
  openingBalanceSide: 'Dr' | 'Cr';
  totalDebits: number;
  totalCredits: number;
  closingBalance: number; // positive = Dr (customer owes / supplier advance), negative = Cr
  closingSide: 'Dr' | 'Cr';
  netOutstanding: number; // customer receivable (>=0) or supplier payable (>=0)
  unallocatedAdvance: number;
  entries: LedgerEntry[];
  outstandingInvoices: OutstandingInvoiceRow[];
  ageing: AgeingBuckets;
}

export function buildCustomerLedger(params: {
  customer: Customer;
  salesInvoices: SalesInvoice[];
  payments: PaymentRecord[];
  advances: AdvanceRecord[];
  advanceAllocations: AdvanceAllocationRecord[];
  openingBalances: OpeningBalanceRecord[];
  adjustments: FinancialAdjustmentRecord[];
  asOfDate: string;
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
  docTypeFilter?: string;
}): PartyLedgerResult {
  const { customer } = params;
  const rawEntries: Array<Omit<LedgerEntry, 'runningBalance' | 'balanceSide'>> = [];

  // Explicit opening balances only (never invented)
  const partyOBs = params.openingBalances.filter(
    (ob) =>
      ob.accountType === 'customer' &&
      ob.partyUid === customer.uid &&
      ob.status === 'active' &&
      (!params.financialYear || params.financialYear === 'all' || ob.financialYear === params.financialYear) &&
      (!params.dateTo || ob.effectiveDate <= params.dateTo)
  );
  for (const ob of partyOBs) {
    rawEntries.push({
      id: `ob_${ob.uid}`,
      date: ob.effectiveDate,
      documentType: 'opening_balance',
      documentLabel: 'Opening Balance',
      reference: `OB/${ob.financialYear}`,
      description: ob.sourceDescription || 'Confirmed manual opening balance',
      debit: ob.balanceType === 'dr' ? roundCurrency(ob.amount) : 0,
      credit: ob.balanceType === 'cr' ? roundCurrency(ob.amount) : 0,
    });
  }

  // Finalized tax invoices + credit/debit notes (NEVER proformas/drafts/cancelled)
  const custInvoices = params.salesInvoices.filter((inv) => inv.customerUid === customer.uid);
  const outstandingInvoices: OutstandingInvoiceRow[] = [];
  const ageing = createEmptyAgeingBuckets();

  for (const inv of custInvoices) {
    if (isFinalizedSalesInvoice(inv)) {
      const dueDate = inv.dueDate || inv.invoiceDate;
      const adjustedOutstanding = getSalesInvoiceAdjustedOutstanding(inv, custInvoices);
      if (
        isInDateRange(inv.invoiceDate, {
          financialYear: params.financialYear,
          dateFrom: params.dateFrom,
          dateTo: params.dateTo,
          docFY: inv.financialYear,
        })
      ) {
        rawEntries.push({
          id: `inv_${inv.uid}`,
          date: inv.invoiceDate,
          documentType: 'tax_invoice',
          documentLabel: 'Tax Invoice',
          reference: inv.invoiceNumber,
          description: `Sales Tax Invoice${inv.salesOrderNumber ? ` (${inv.salesOrderNumber})` : ''}`,
          debit: roundCurrency(inv.totalAmount),
          credit: 0,
          dueDate,
          outstanding: adjustedOutstanding,
        });
      }

      if (adjustedOutstanding > 0.01) {
        const adj = getSalesInvoiceCreditDebitAdjustments(inv.uid, custInvoices);
        const { bucket, daysOverdue } = computeAgeingBucket(dueDate, params.asOfDate);
        ageing[bucket] = roundCurrency(ageing[bucket] + adjustedOutstanding);
        ageing.total = roundCurrency(ageing.total + adjustedOutstanding);
        outstandingInvoices.push({
          uid: inv.uid,
          number: inv.invoiceNumber,
          date: inv.invoiceDate,
          dueDate,
          originalAmount: roundCurrency(inv.totalAmount),
          noteAdjustment: adj.netAdjustment,
          settledAmount: roundCurrency(inv.receivedAmount),
          balanceDue: adjustedOutstanding,
          daysOverdue,
          bucket,
          status: inv.status,
        });
      }
    } else if (isPostedSalesNote(inv)) {
      if (
        isInDateRange(inv.invoiceDate, {
          financialYear: params.financialYear,
          dateFrom: params.dateFrom,
          dateTo: params.dateTo,
          docFY: inv.financialYear,
        })
      ) {
        rawEntries.push({
          id: `note_${inv.uid}`,
          date: inv.invoiceDate,
          documentType: inv.documentKind === 'credit_note' ? 'credit_note' : 'debit_note',
          documentLabel: inv.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note',
          reference: inv.invoiceNumber,
          description: `${inv.adjustmentReason || inv.notes || 'Invoice adjustment'}${
            inv.originalInvoiceNumber ? ` (ref ${inv.originalInvoiceNumber})` : ''
          }`,
          debit: inv.documentKind === 'debit_note' ? roundCurrency(inv.totalAmount) : 0,
          credit: inv.documentKind === 'credit_note' ? roundCurrency(inv.totalAmount) : 0,
        });
      }
    }
  }

  // Payments / receipts (including reversals clearly shown)
  const custPayments = params.payments.filter(
    (p) => p.partyType === 'customer' && p.partyUid === customer.uid
  );
  for (const p of custPayments) {
    if (
      !isInDateRange(p.paymentDate, {
        financialYear: params.financialYear,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        docFY: p.financialYear,
      })
    ) {
      continue;
    }
    const isRefund = p.direction === 'refund_paid';
    rawEntries.push({
      id: `pay_${p.uid}`,
      date: p.paymentDate,
      documentType: p.paymentType === 'customer_advance' ? 'advance' : 'receipt',
      documentLabel: PAYMENT_TYPE_LABELS[p.paymentType ?? 'customer_receipt'] ?? 'Receipt',
      reference: p.linkedReceiptNumber || p.referenceNumber,
      description: `${PAYMENT_MODE_LABELS[p.mode] ?? p.mode}${
        p.bankOrUpiRef ? ` · Ref ${p.bankOrUpiRef}` : ''
      }${p.allocations?.length ? ` · ${p.allocations.map((a) => a.invoiceNumber).join(', ')}` : ' · Unallocated / Advance'}`,
      debit: isRefund ? roundCurrency(p.amount) : 0,
      credit: isRefund ? 0 : roundCurrency(p.amount),
    });

    if (p.status === 'reversed' || p.status === 'cancelled') {
      rawEntries.push({
        id: `rev_${p.uid}`,
        date: (p.reversedAt ?? p.updatedAt).slice(0, 10),
        documentType: 'reversal',
        documentLabel: p.status === 'cancelled' ? 'Cancelled Receipt' : 'Receipt Reversal',
        reference: p.referenceNumber,
        description: p.reversalReason || 'Payment reversed with audit trail',
        debit: isRefund ? 0 : roundCurrency(p.amount),
        credit: isRefund ? roundCurrency(p.amount) : 0,
      });
    }
  }

  // Standalone manual financial adjustments
  const custAdjs = params.adjustments.filter(
    (a) => a.partyType === 'customer' && a.partyUid === customer.uid && a.status === 'posted'
  );
  for (const adj of custAdjs) {
    if (
      !isInDateRange(adj.adjustmentDate, {
        financialYear: params.financialYear,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        docFY: adj.financialYear,
      })
    ) {
      continue;
    }
    rawEntries.push({
      id: `adj_${adj.uid}`,
      date: adj.adjustmentDate,
      documentType: 'adjustment',
      documentLabel: adj.adjustmentType === 'debit' ? 'Debit Adjustment' : 'Credit Adjustment',
      reference: adj.adjustmentNumber,
      description: adj.reason,
      debit: adj.adjustmentType === 'debit' ? roundCurrency(adj.amount) : 0,
      credit: adj.adjustmentType === 'credit' ? roundCurrency(adj.amount) : 0,
    });
  }

  // Sort chronologically and compute running balance (Dr positive = Customer owes business)
  rawEntries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const filteredEntries =
    params.docTypeFilter && params.docTypeFilter !== 'all'
      ? rawEntries.filter((e) => e.documentType === params.docTypeFilter)
      : rawEntries;

  let running = 0;
  let totalDebits = 0;
  let totalCredits = 0;
  const entries: LedgerEntry[] = filteredEntries.map((e) => {
    totalDebits = roundCurrency(totalDebits + e.debit);
    totalCredits = roundCurrency(totalCredits + e.credit);
    running = roundCurrency(running + e.debit - e.credit);
    return {
      ...e,
      runningBalance: Math.abs(running),
      balanceSide: running >= 0 ? 'Dr' : 'Cr',
    };
  });

  const unallocatedAdvance = roundCurrency(
    params.advances
      .filter(
        (a) =>
          a.partyType === 'customer' &&
          a.partyUid === customer.uid &&
          a.status !== 'reversed' &&
          a.status !== 'cancelled'
      )
      .reduce((s, a) => s + a.availableBalance, 0)
  );

  const obNet = partyOBs.reduce(
    (s, ob) => s + (ob.balanceType === 'dr' ? ob.amount : -ob.amount),
    0
  );

  return {
    partyUid: customer.uid,
    partyName: customer.legalName,
    partyGstin: customer.gstin || '',
    partyType: 'customer',
    openingBalanceAmount: roundCurrency(Math.abs(obNet)),
    openingBalanceSide: obNet >= 0 ? 'Dr' : 'Cr',
    totalDebits,
    totalCredits,
    closingBalance: roundCurrency(Math.abs(running)),
    closingSide: running >= 0 ? 'Dr' : 'Cr',
    netOutstanding: roundCurrency(Math.max(0, running)),
    unallocatedAdvance,
    entries,
    outstandingInvoices: outstandingInvoices.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    ageing,
  };
}

export function buildSupplierLedger(params: {
  supplier: Supplier;
  purchaseInvoices: PurchaseInvoice[];
  payments: PaymentRecord[];
  advances: AdvanceRecord[];
  advanceAllocations: AdvanceAllocationRecord[];
  openingBalances: OpeningBalanceRecord[];
  adjustments: FinancialAdjustmentRecord[];
  asOfDate: string;
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
  docTypeFilter?: string;
}): PartyLedgerResult {
  const { supplier } = params;
  const rawEntries: Array<Omit<LedgerEntry, 'runningBalance' | 'balanceSide'>> = [];

  const partyOBs = params.openingBalances.filter(
    (ob) =>
      ob.accountType === 'supplier' &&
      ob.partyUid === supplier.uid &&
      ob.status === 'active' &&
      (!params.financialYear || params.financialYear === 'all' || ob.financialYear === params.financialYear) &&
      (!params.dateTo || ob.effectiveDate <= params.dateTo)
  );
  for (const ob of partyOBs) {
    rawEntries.push({
      id: `ob_${ob.uid}`,
      date: ob.effectiveDate,
      documentType: 'opening_balance',
      documentLabel: 'Opening Balance',
      reference: `OB/${ob.financialYear}`,
      description: ob.sourceDescription || 'Confirmed manual opening balance',
      debit: ob.balanceType === 'dr' ? roundCurrency(ob.amount) : 0,
      credit: ob.balanceType === 'cr' ? roundCurrency(ob.amount) : 0,
    });
  }

  // Supplier purchase invoice records (Cr = payable to supplier)
  const supInvoices = params.purchaseInvoices.filter((inv) => inv.supplierUid === supplier.uid);
  const outstandingInvoices: OutstandingInvoiceRow[] = [];
  const ageing = createEmptyAgeingBuckets();

  for (const inv of supInvoices) {
    if (!isFinalizedPurchaseInvoice(inv)) continue;
    const dueDate = inv.dueDate || inv.invoiceDate;
    if (
      isInDateRange(inv.invoiceDate, {
        financialYear: params.financialYear,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        docFY: inv.financialYear,
      })
    ) {
      rawEntries.push({
        id: `pi_${inv.uid}`,
        date: inv.invoiceDate,
        documentType: 'purchase_invoice',
        documentLabel: 'Supplier Invoice',
        reference: `${inv.invoiceNumber} (Bill: ${inv.supplierInvoiceNumber})`,
        description: `Factory Purchase Invoice${inv.purchaseOrderNumber ? ` (${inv.purchaseOrderNumber})` : ''}`,
        debit: 0,
        credit: roundCurrency(inv.totalAmount),
        dueDate,
        outstanding: roundCurrency(inv.balanceDue),
      });
    }

    if (inv.balanceDue > 0.01) {
      const { bucket, daysOverdue } = computeAgeingBucket(dueDate, params.asOfDate);
      ageing[bucket] = roundCurrency(ageing[bucket] + inv.balanceDue);
      ageing.total = roundCurrency(ageing.total + inv.balanceDue);
      outstandingInvoices.push({
        uid: inv.uid,
        number: inv.invoiceNumber,
        supplierInvoiceNumber: inv.supplierInvoiceNumber,
        date: inv.invoiceDate,
        dueDate,
        originalAmount: roundCurrency(inv.totalAmount),
        noteAdjustment: 0,
        settledAmount: roundCurrency(inv.paidAmount),
        balanceDue: roundCurrency(inv.balanceDue),
        daysOverdue,
        bucket,
        status: inv.status,
      });
    }
  }

  // Supplier payments (Dr = reduces payable)
  const supPayments = params.payments.filter(
    (p) => p.partyType === 'supplier' && p.partyUid === supplier.uid
  );
  for (const p of supPayments) {
    if (
      !isInDateRange(p.paymentDate, {
        financialYear: params.financialYear,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        docFY: p.financialYear,
      })
    ) {
      continue;
    }
    const isRefundFromSupplier = p.direction === 'refund_received';
    rawEntries.push({
      id: `pay_${p.uid}`,
      date: p.paymentDate,
      documentType: p.paymentType === 'supplier_advance' ? 'advance' : 'payment',
      documentLabel: PAYMENT_TYPE_LABELS[p.paymentType ?? 'supplier_payment'] ?? 'Payment',
      reference: p.referenceNumber,
      description: `${PAYMENT_MODE_LABELS[p.mode] ?? p.mode}${
        p.bankOrUpiRef ? ` · Ref ${p.bankOrUpiRef}` : ''
      }${p.allocations?.length ? ` · ${p.allocations.map((a) => a.invoiceNumber).join(', ')}` : ' · Unallocated / Advance'}`,
      debit: isRefundFromSupplier ? 0 : roundCurrency(p.amount),
      credit: isRefundFromSupplier ? roundCurrency(p.amount) : 0,
    });

    if (p.status === 'reversed' || p.status === 'cancelled') {
      rawEntries.push({
        id: `rev_${p.uid}`,
        date: (p.reversedAt ?? p.updatedAt).slice(0, 10),
        documentType: 'reversal',
        documentLabel: p.status === 'cancelled' ? 'Cancelled Payment' : 'Payment Reversal',
        reference: p.referenceNumber,
        description: p.reversalReason || 'Payment reversed with audit trail',
        debit: isRefundFromSupplier ? roundCurrency(p.amount) : 0,
        credit: isRefundFromSupplier ? 0 : roundCurrency(p.amount),
      });
    }
  }

  const supAdjs = params.adjustments.filter(
    (a) => a.partyType === 'supplier' && a.partyUid === supplier.uid && a.status === 'posted'
  );
  for (const adj of supAdjs) {
    if (
      !isInDateRange(adj.adjustmentDate, {
        financialYear: params.financialYear,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        docFY: adj.financialYear,
      })
    ) {
      continue;
    }
    rawEntries.push({
      id: `adj_${adj.uid}`,
      date: adj.adjustmentDate,
      documentType: 'adjustment',
      documentLabel: adj.adjustmentType === 'debit' ? 'Debit Adjustment' : 'Credit Adjustment',
      reference: adj.adjustmentNumber,
      description: adj.reason,
      debit: adj.adjustmentType === 'debit' ? roundCurrency(adj.amount) : 0,
      credit: adj.adjustmentType === 'credit' ? roundCurrency(adj.amount) : 0,
    });
  }

  rawEntries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const filteredEntries =
    params.docTypeFilter && params.docTypeFilter !== 'all'
      ? rawEntries.filter((e) => e.documentType === params.docTypeFilter)
      : rawEntries;

  // For suppliers, positive balance = Cr (business owes supplier)
  let netCr = 0;
  let totalDebits = 0;
  let totalCredits = 0;
  const entries: LedgerEntry[] = filteredEntries.map((e) => {
    totalDebits = roundCurrency(totalDebits + e.debit);
    totalCredits = roundCurrency(totalCredits + e.credit);
    netCr = roundCurrency(netCr + e.credit - e.debit);
    return {
      ...e,
      runningBalance: Math.abs(netCr),
      balanceSide: netCr >= 0 ? 'Cr' : 'Dr',
    };
  });

  const unallocatedAdvance = roundCurrency(
    params.advances
      .filter(
        (a) =>
          a.partyType === 'supplier' &&
          a.partyUid === supplier.uid &&
          a.status !== 'reversed' &&
          a.status !== 'cancelled'
      )
      .reduce((s, a) => s + a.availableBalance, 0)
  );

  const obNet = partyOBs.reduce(
    (s, ob) => s + (ob.balanceType === 'cr' ? ob.amount : -ob.amount),
    0
  );

  return {
    partyUid: supplier.uid,
    partyName: supplier.factoryName || supplier.legalName,
    partyGstin: supplier.gstin || '',
    partyType: 'supplier',
    openingBalanceAmount: roundCurrency(Math.abs(obNet)),
    openingBalanceSide: obNet >= 0 ? 'Cr' : 'Dr',
    totalDebits,
    totalCredits,
    closingBalance: roundCurrency(Math.abs(netCr)),
    closingSide: netCr >= 0 ? 'Cr' : 'Dr',
    netOutstanding: roundCurrency(Math.max(0, netCr)),
    unallocatedAdvance,
    entries,
    outstandingInvoices: outstandingInvoices.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    ageing,
  };
}

// ============================================================
// TRANSPORTER PAYABLE SUMMARY (INTEGRATED WITH BUNDLE 5)
// ============================================================

export interface TransporterPayableSummary {
  transporterUid: string;
  transporterName: string;
  tripCount: number;
  voucherCount: number;
  totalFreightBeforeTax: number;
  totalFreightGst: number;
  totalPayable: number;
  totalAdvancesPaid: number;
  totalPaymentsSettled: number;
  balancePayable: number;
  availableAdvance: number;
}

export function buildTransporterPayableSummaries(params: {
  transporters: Transporter[];
  lorryHires: LorryHireRecord[];
  payments: PaymentRecord[];
  advances: AdvanceRecord[];
}): TransporterPayableSummary[] {
  const byId = new Map<string, TransporterPayableSummary>();

  for (const t of params.transporters) {
    byId.set(t.uid, {
      transporterUid: t.uid,
      transporterName: t.name,
      tripCount: 0,
      voucherCount: 0,
      totalFreightBeforeTax: 0,
      totalFreightGst: 0,
      totalPayable: 0,
      totalAdvancesPaid: 0,
      totalPaymentsSettled: 0,
      balancePayable: 0,
      availableAdvance: 0,
    });
  }

  for (const lh of params.lorryHires) {
    if (lh.status === 'cancelled') continue;
    const key = lh.transporterUid || `direct::${lh.transporterNameSnapshot}`;
    let row = byId.get(key);
    if (!row) {
      row = {
        transporterUid: key,
        transporterName: lh.transporterNameSnapshot || 'Direct / Market Lorry',
        tripCount: 0,
        voucherCount: 0,
        totalFreightBeforeTax: 0,
        totalFreightGst: 0,
        totalPayable: 0,
        totalAdvancesPaid: 0,
        totalPaymentsSettled: 0,
        balancePayable: 0,
        availableAdvance: 0,
      };
      byId.set(key, row);
    }
    row.voucherCount += 1;
    if (lh.tripUid) row.tripCount += 1;
    row.totalFreightBeforeTax = roundCurrency(row.totalFreightBeforeTax + (lh.totalPayableBeforeTax ?? 0));
    row.totalFreightGst = roundCurrency(row.totalFreightGst + (lh.freightGstAmount ?? 0));
    row.totalPayable = roundCurrency(row.totalPayable + (lh.grandTotalPayable ?? lh.totalPayableBeforeTax ?? 0));
    row.totalAdvancesPaid = roundCurrency(row.totalAdvancesPaid + (lh.advancePaid ?? 0));
    row.balancePayable = roundCurrency(row.balancePayable + (lh.balancePayable ?? 0));
  }

  for (const p of params.payments) {
    if (p.status === 'reversed' || p.status === 'cancelled') continue;
    if (p.partyType !== 'transporter') continue;
    const row = byId.get(p.partyUid);
    if (!row) continue;
    row.totalPaymentsSettled = roundCurrency(row.totalPaymentsSettled + p.amount);
  }

  for (const a of params.advances) {
    if (a.partyType !== 'transporter' || a.status === 'reversed' || a.status === 'cancelled') continue;
    const row = byId.get(a.partyUid);
    if (!row) continue;
    row.availableAdvance = roundCurrency(row.availableAdvance + a.availableBalance);
  }

  return Array.from(byId.values()).sort((a, b) => b.balancePayable - a.balancePayable);
}

// ============================================================
// COMPREHENSIVE FINANCIAL & MANAGEMENT REPORT ENGINE
// ============================================================

export interface FinancialReportInput {
  salesInvoices: SalesInvoice[];
  purchaseInvoices: PurchaseInvoice[];
  purchaseOrders: PurchaseOrder[];
  salesOrders: SalesOrder[];
  trips: Trip[];
  lorryHires: LorryHireRecord[];
  payments: PaymentRecord[];
  advances: AdvanceRecord[];
  manualExpenses: ExpenseRecord[];
  customers: Customer[];
  suppliers: Supplier[];
  transporters: Transporter[];
  openingBalances: OpeningBalanceRecord[];
  adjustments: FinancialAdjustmentRecord[];
  categoryLabels?: Record<string, string>;
  financialYear?: string; // 'all' or '2026-27'
  dateFrom?: string;
  dateTo?: string;
  asOfDate: string;
}

export interface GstRateRow {
  ratePercent: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalGst: number;
}

export interface FinancialReportResult {
  sales: {
    taxableValue: number;
    gstCollected: number;
    grossInvoiceValue: number;
    creditNotesTaxable: number;
    creditNotesGst: number;
    creditNotesTotal: number;
    debitNotesTaxable: number;
    debitNotesGst: number;
    debitNotesTotal: number;
    netSalesTaxable: number;
    netSalesGross: number;
    invoiceCount: number;
    byCustomer: Array<{ customerUid: string; name: string; taxableValue: number; grossValue: number; count: number }>;
    byProduct: Array<{ productName: string; hsnCode: string; quantity: number; unit: string; taxableValue: number }>;
    byMonth: Array<{ month: string; taxableValue: number; grossValue: number }>;
    byModel: Record<TransactionModel, { taxableValue: number; grossValue: number; count: number }>;
  };
  purchases: {
    taxableValue: number;
    gstRecorded: number;
    grossValue: number;
    invoiceCount: number;
    poCount: number;
    poTotalTaxable: number;
    poVsInvoiceDiff: number;
    bySupplier: Array<{ supplierUid: string; name: string; taxableValue: number; grossValue: number; count: number }>;
    byProduct: Array<{ productName: string; hsnCode: string; quantity: number; unit: string; taxableValue: number }>;
    byMonth: Array<{ month: string; taxableValue: number; grossValue: number }>;
  };
  quantities: {
    totalPurchasedMT: number;
    totalDispatchedMT: number;
    totalDeliveredMT: number;
    remainingPOMT: number;
    remainingSOMT: number;
    tripCount: number;
    totalShortQty: number;
    totalExcessQty: number;
    byVehicle: Array<{ vehicleNumber: string; trips: number; loadedQty: number; deliveredQty: number }>;
    byTransporter: Array<{ name: string; trips: number; loadedQty: number; deliveredQty: number }>;
    byCustomer: Array<{ name: string; orderedMT: number; dispatchedMT: number; remainingMT: number }>;
    bySupplier: Array<{ name: string; orderedMT: number; receivedMT: number; remainingMT: number }>;
  };
  receivablesPayables: {
    customerOutstanding: number;
    customerAgeing: AgeingBuckets;
    supplierOutstanding: number;
    supplierAgeing: AgeingBuckets;
    transporterOutstanding: number;
    customerAdvances: number;
    supplierAdvances: number;
    transporterAdvances: number;
    unallocatedReceipts: number;
    overdueCustomerCount: number;
    overdueSupplierCount: number;
    upcomingDueInvoices: Array<{ kind: 'receivable' | 'payable'; number: string; partyName: string; dueDate: string; balanceDue: number }>;
  };
  cashFlow: {
    collections: number;
    supplierPayments: number;
    transporterPayments: number;
    otherPayments: number;
    totalOutflows: number;
    monthlySeries: Array<{ month: string; sales: number; purchases: number; collections: number; payments: number }>;
  };
  expenses: {
    totalBeforeGst: number;
    totalGst: number;
    totalAmount: number;
    freightTotal: number;
    otherOperatingTotal: number;
    paidTotal: number;
    unpaidTotal: number;
    byCategory: Array<{ category: string; label: string; amount: number; count: number }>;
    byMonth: Array<{ month: string; amount: number }>;
    unifiedRows: UnifiedExpenseRow[];
  };
  profitAndLoss: {
    // purchase_resale
    resaleRevenueExGst: number;
    resalePurchaseCostExGst: number;
    // commission_agency (commission income only — goods value NEVER included as revenue)
    commissionIncomeExGst: number;
    // bill_to_ship_to
    billToShipToRevenueExGst: number;
    billToShipToCostExGst: number;
    // Expenses
    freightExpensesExGst: number;
    otherExpensesExGst: number;
    totalExpensesExGst: number;
    // Margins (strictly excl. GST)
    estimatedOperatingMargin: number;
    realizedOperatingMargin: number;
    collectionRealizationRatio: number;
    // GST kept strictly separate
    gstCollected: number;
    gstRecordedOnPurchasesAndExpenses: number;
  };
  gstSummary: {
    salesByRate: GstRateRow[];
    outputCgst: number;
    outputSgst: number;
    outputIgst: number;
    outputTotal: number;
    noteAdjustmentCgst: number;
    noteAdjustmentSgst: number;
    noteAdjustmentIgst: number;
    netOutputGst: number;
    purchasesByRate: GstRateRow[];
    inputCgst: number;
    inputSgst: number;
    inputIgst: number;
    expenseGstUnverified: number;
    expenseGstEligible: number;
    totalRecordedInputGst: number;
    netGstComparison: number;
  };
}

export function computeFinancialReport(input: FinancialReportInput): FinancialReportResult {
  const dateFilter = {
    financialYear: input.financialYear,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
  };

  // --- SALES ---
  const custMap = new Map<string, { customerUid: string; name: string; taxableValue: number; grossValue: number; count: number }>();
  const salesProdMap = new Map<string, { productName: string; hsnCode: string; quantity: number; unit: string; taxableValue: number }>();
  const salesMonthMap = new Map<string, { taxableValue: number; grossValue: number }>();
  const byModel: Record<TransactionModel, { taxableValue: number; grossValue: number; count: number }> = {
    purchase_resale: { taxableValue: 0, grossValue: 0, count: 0 },
    commission_agency: { taxableValue: 0, grossValue: 0, count: 0 },
    bill_to_ship_to: { taxableValue: 0, grossValue: 0, count: 0 },
  };

  const salesByRateMap = new Map<number, GstRateRow>();
  let salesTaxable = 0;
  let salesGst = 0;
  let salesGross = 0;
  let cnTaxable = 0;
  let cnGst = 0;
  let cnTotal = 0;
  let dnTaxable = 0;
  let dnGst = 0;
  let dnTotal = 0;
  let invoiceCount = 0;
  let outputCgst = 0;
  let outputSgst = 0;
  let outputIgst = 0;
  let noteAdjCgst = 0;
  let noteAdjSgst = 0;
  let noteAdjIgst = 0;
  let resaleRevenue = 0;
  let btstRevenue = 0;
  let resaleCnTaxable = 0;
  let resaleDnTaxable = 0;
  let btstCnTaxable = 0;
  let btstDnTaxable = 0;
  let totalFinalizedInvGross = 0;
  let totalFinalizedInvCollected = 0;

  for (const inv of input.salesInvoices) {
    if (!isInDateRange(inv.invoiceDate, { ...dateFilter, docFY: inv.financialYear })) continue;

    if (isFinalizedSalesInvoice(inv)) {
      invoiceCount += 1;
      const gst = roundCurrency(inv.cgstTotal + inv.sgstTotal + inv.igstTotal);
      salesTaxable = roundCurrency(salesTaxable + inv.taxableValue);
      salesGst = roundCurrency(salesGst + gst);
      salesGross = roundCurrency(salesGross + inv.totalAmount);
      outputCgst = roundCurrency(outputCgst + inv.cgstTotal);
      outputSgst = roundCurrency(outputSgst + inv.sgstTotal);
      outputIgst = roundCurrency(outputIgst + inv.igstTotal);

      totalFinalizedInvGross = roundCurrency(totalFinalizedInvGross + inv.totalAmount);
      totalFinalizedInvCollected = roundCurrency(totalFinalizedInvCollected + inv.receivedAmount);

      if (inv.transactionModel === 'purchase_resale') {
        resaleRevenue = roundCurrency(resaleRevenue + inv.taxableValue);
      } else if (inv.transactionModel === 'bill_to_ship_to') {
        btstRevenue = roundCurrency(btstRevenue + inv.taxableValue);
      }

      byModel[inv.transactionModel].taxableValue = roundCurrency(
        byModel[inv.transactionModel].taxableValue + inv.taxableValue
      );
      byModel[inv.transactionModel].grossValue = roundCurrency(
        byModel[inv.transactionModel].grossValue + inv.totalAmount
      );
      byModel[inv.transactionModel].count += 1;

      const cName = inv.billToSnapshot?.legalName || 'Unknown Customer';
      const cEntry = custMap.get(inv.customerUid) ?? {
        customerUid: inv.customerUid,
        name: cName,
        taxableValue: 0,
        grossValue: 0,
        count: 0,
      };
      cEntry.taxableValue = roundCurrency(cEntry.taxableValue + inv.taxableValue);
      cEntry.grossValue = roundCurrency(cEntry.grossValue + inv.totalAmount);
      cEntry.count += 1;
      custMap.set(inv.customerUid, cEntry);

      const m = inv.invoiceDate.slice(0, 7);
      const sm = salesMonthMap.get(m) ?? { taxableValue: 0, grossValue: 0 };
      sm.taxableValue = roundCurrency(sm.taxableValue + inv.taxableValue);
      sm.grossValue = roundCurrency(sm.grossValue + inv.totalAmount);
      salesMonthMap.set(m, sm);

      for (const it of inv.items) {
        const pKey = `${it.productName}::${it.unit}`;
        const pe = salesProdMap.get(pKey) ?? {
          productName: it.productName,
          hsnCode: it.hsnCode || '',
          quantity: 0,
          unit: it.unit,
          taxableValue: 0,
        };
        pe.quantity = roundWeight(pe.quantity + it.quantity);
        pe.taxableValue = roundCurrency(pe.taxableValue + it.taxableValue);
        salesProdMap.set(pKey, pe);

        const rate = Number(it.gstRatePercent) || 0;
        const rr = salesByRateMap.get(rate) ?? {
          ratePercent: rate,
          taxableValue: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          totalGst: 0,
        };
        rr.taxableValue = roundCurrency(rr.taxableValue + it.taxableValue);
        rr.cgst = roundCurrency(rr.cgst + it.cgstAmount);
        rr.sgst = roundCurrency(rr.sgst + it.sgstAmount);
        rr.igst = roundCurrency(rr.igst + it.igstAmount);
        rr.totalGst = roundCurrency(rr.cgst + rr.sgst + rr.igst);
        salesByRateMap.set(rate, rr);
      }
    } else if (isPostedSalesNote(inv)) {
      const gst = roundCurrency(inv.cgstTotal + inv.sgstTotal + inv.igstTotal);
      if (inv.documentKind === 'credit_note') {
        cnTaxable = roundCurrency(cnTaxable + inv.taxableValue);
        cnGst = roundCurrency(cnGst + gst);
        cnTotal = roundCurrency(cnTotal + inv.totalAmount);
        noteAdjCgst = roundCurrency(noteAdjCgst - inv.cgstTotal);
        noteAdjSgst = roundCurrency(noteAdjSgst - inv.sgstTotal);
        noteAdjIgst = roundCurrency(noteAdjIgst - inv.igstTotal);
        if (inv.transactionModel === 'bill_to_ship_to') {
          btstCnTaxable = roundCurrency(btstCnTaxable + inv.taxableValue);
        } else {
          resaleCnTaxable = roundCurrency(resaleCnTaxable + inv.taxableValue);
        }
      } else {
        dnTaxable = roundCurrency(dnTaxable + inv.taxableValue);
        dnGst = roundCurrency(dnGst + gst);
        dnTotal = roundCurrency(dnTotal + inv.totalAmount);
        noteAdjCgst = roundCurrency(noteAdjCgst + inv.cgstTotal);
        noteAdjSgst = roundCurrency(noteAdjSgst + inv.sgstTotal);
        noteAdjIgst = roundCurrency(noteAdjIgst + inv.igstTotal);
        if (inv.transactionModel === 'bill_to_ship_to') {
          btstDnTaxable = roundCurrency(btstDnTaxable + inv.taxableValue);
        } else {
          resaleDnTaxable = roundCurrency(resaleDnTaxable + inv.taxableValue);
        }
      }
    }
  }

  // Commission income comes ONLY from commission_agency sales orders (never underlying goods value)
  let commissionIncome = 0;
  for (const so of input.salesOrders) {
    if (so.status === 'draft' || so.status === 'cancelled') continue;
    if (!isInDateRange(so.orderDate, { ...dateFilter, docFY: so.financialYear })) continue;
    if (so.transactionModel === 'commission_agency') {
      commissionIncome = roundCurrency(
        commissionIncome + (so.commissionAmount ?? so.commissionConfig?.calculatedCommission ?? 0)
      );
    }
  }

  // --- PURCHASES ---
  const supMap = new Map<string, { supplierUid: string; name: string; taxableValue: number; grossValue: number; count: number }>();
  const purchProdMap = new Map<string, { productName: string; hsnCode: string; quantity: number; unit: string; taxableValue: number }>();
  const purchMonthMap = new Map<string, { taxableValue: number; grossValue: number }>();
  const purchByRateMap = new Map<number, GstRateRow>();
  let purchTaxable = 0;
  let purchGst = 0;
  let purchGross = 0;
  let purchCount = 0;
  let inputCgst = 0;
  let inputSgst = 0;
  let inputIgst = 0;
  let resalePurchCost = 0;
  let btstPurchCost = 0;

  for (const inv of input.purchaseInvoices) {
    if (!isFinalizedPurchaseInvoice(inv)) continue;
    if (!isInDateRange(inv.invoiceDate, { ...dateFilter, docFY: inv.financialYear })) continue;
    purchCount += 1;
    const gst = roundCurrency(inv.cgstTotal + inv.sgstTotal + inv.igstTotal);
    purchTaxable = roundCurrency(purchTaxable + inv.taxableValue);
    purchGst = roundCurrency(purchGst + gst);
    purchGross = roundCurrency(purchGross + inv.totalAmount);
    inputCgst = roundCurrency(inputCgst + inv.cgstTotal);
    inputSgst = roundCurrency(inputSgst + inv.sgstTotal);
    inputIgst = roundCurrency(inputIgst + inv.igstTotal);

    if (inv.transactionModel === 'purchase_resale') {
      resalePurchCost = roundCurrency(resalePurchCost + inv.taxableValue);
    } else if (inv.transactionModel === 'bill_to_ship_to') {
      btstPurchCost = roundCurrency(btstPurchCost + inv.taxableValue);
    }

    const sName = inv.supplierSnapshot?.tradeName || inv.supplierSnapshot?.legalName || 'Unknown Supplier';
    const sEntry = supMap.get(inv.supplierUid) ?? {
      supplierUid: inv.supplierUid,
      name: sName,
      taxableValue: 0,
      grossValue: 0,
      count: 0,
    };
    sEntry.taxableValue = roundCurrency(sEntry.taxableValue + inv.taxableValue);
    sEntry.grossValue = roundCurrency(sEntry.grossValue + inv.totalAmount);
    sEntry.count += 1;
    supMap.set(inv.supplierUid, sEntry);

    const m = inv.invoiceDate.slice(0, 7);
    const pm = purchMonthMap.get(m) ?? { taxableValue: 0, grossValue: 0 };
    pm.taxableValue = roundCurrency(pm.taxableValue + inv.taxableValue);
    pm.grossValue = roundCurrency(pm.grossValue + inv.totalAmount);
    purchMonthMap.set(m, pm);

    for (const it of inv.items) {
      const pKey = `${it.productName}::${it.unit}`;
      const pe = purchProdMap.get(pKey) ?? {
        productName: it.productName,
        hsnCode: it.hsnCode || '',
        quantity: 0,
        unit: it.unit,
        taxableValue: 0,
      };
      pe.quantity = roundWeight(pe.quantity + it.quantity);
      pe.taxableValue = roundCurrency(pe.taxableValue + it.taxableValue);
      purchProdMap.set(pKey, pe);

      const rate = Number(it.gstRatePercent) || 0;
      const rr = purchByRateMap.get(rate) ?? {
        ratePercent: rate,
        taxableValue: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        totalGst: 0,
      };
      rr.taxableValue = roundCurrency(rr.taxableValue + it.taxableValue);
      rr.cgst = roundCurrency(rr.cgst + it.cgstAmount);
      rr.sgst = roundCurrency(rr.sgst + it.sgstAmount);
      rr.igst = roundCurrency(rr.igst + it.igstAmount);
      rr.totalGst = roundCurrency(rr.cgst + rr.sgst + rr.igst);
      purchByRateMap.set(rate, rr);
    }
  }

  const activePOs = input.purchaseOrders.filter(
    (po) => po.status !== 'cancelled' && isInDateRange(po.orderDate, { ...dateFilter, docFY: po.financialYear })
  );
  const poTotalTaxable = roundCurrency(activePOs.reduce((s, po) => s + po.taxableValue, 0));

  // --- QUANTITIES & TRANSPORT ---
  const activeSOs = input.salesOrders.filter(
    (so) => so.status !== 'cancelled' && isInDateRange(so.orderDate, { ...dateFilter, docFY: so.financialYear })
  );
  const activeTrips = input.trips.filter(
    (t) => t.status !== 'cancelled' && isInDateRange(t.loadingDate, { ...dateFilter, docFY: t.financialYear })
  );

  const byVehicleMap = new Map<string, { vehicleNumber: string; trips: number; loadedQty: number; deliveredQty: number }>();
  const byTransMap = new Map<string, { name: string; trips: number; loadedQty: number; deliveredQty: number }>();
  let totalShortQty = 0;
  let totalExcessQty = 0;
  let totalDeliveredTripMT = 0;

  for (const t of activeTrips) {
    const unit = t.unit ?? 'MT';
    const loadedMT = normalizeToMT(t.loadedQuantity ?? t.loadingWeightMT ?? 0, unit) ?? (t.loadedQuantity ?? 0);
    const delivMT = normalizeToMT(t.deliveredQuantity ?? 0, unit) ?? (t.deliveredQuantity ?? 0);
    totalDeliveredTripMT = roundWeight(totalDeliveredTripMT + delivMT);
    totalShortQty = roundWeight(totalShortQty + (t.shortQuantity ?? 0));
    totalExcessQty = roundWeight(totalExcessQty + (t.excessQuantity ?? 0));

    const vKey = t.vehicleNumberSnapshot || 'UNKNOWN';
    const ve = byVehicleMap.get(vKey) ?? { vehicleNumber: vKey, trips: 0, loadedQty: 0, deliveredQty: 0 };
    ve.trips += 1;
    ve.loadedQty = roundWeight(ve.loadedQty + loadedMT);
    ve.deliveredQty = roundWeight(ve.deliveredQty + delivMT);
    byVehicleMap.set(vKey, ve);

    const trKey = t.transporterNameSnapshot || 'Direct / Market Lorry';
    const te = byTransMap.get(trKey) ?? { name: trKey, trips: 0, loadedQty: 0, deliveredQty: 0 };
    te.trips += 1;
    te.loadedQty = roundWeight(te.loadedQty + loadedMT);
    te.deliveredQty = roundWeight(te.deliveredQty + delivMT);
    byTransMap.set(trKey, te);
  }

  const byCustQty = new Map<string, { name: string; orderedMT: number; dispatchedMT: number; remainingMT: number }>();
  for (const so of activeSOs) {
    const key = so.customerUid;
    const ce = byCustQty.get(key) ?? { name: so.customerNameSnapshot, orderedMT: 0, dispatchedMT: 0, remainingMT: 0 };
    ce.orderedMT = roundWeight(ce.orderedMT + so.totalQuantity);
    ce.dispatchedMT = roundWeight(ce.dispatchedMT + so.dispatchedQuantity);
    ce.remainingMT = roundWeight(ce.remainingMT + so.remainingQuantity);
    byCustQty.set(key, ce);
  }

  const bySupQty = new Map<string, { name: string; orderedMT: number; receivedMT: number; remainingMT: number }>();
  for (const po of activePOs) {
    const key = po.supplierUid;
    const se = bySupQty.get(key) ?? { name: po.supplierNameSnapshot, orderedMT: 0, receivedMT: 0, remainingMT: 0 };
    se.orderedMT = roundWeight(se.orderedMT + po.totalQuantity);
    se.receivedMT = roundWeight(se.receivedMT + po.receivedQuantity);
    se.remainingMT = roundWeight(se.remainingMT + po.remainingQuantity);
    bySupQty.set(key, se);
  }

  // --- UNIFIED EXPENSES (NO DOUBLE-COUNT) ---
  const unifiedAll = computeUnifiedExpenses({
    manualExpenses: input.manualExpenses,
    lorryHires: input.lorryHires,
    trips: input.trips,
    categoryLabels: input.categoryLabels,
  });
  const unifiedFiltered = unifiedAll.filter((e) =>
    isInDateRange(e.date, { ...dateFilter, docFY: e.financialYear })
  );

  let expBeforeGst = 0;
  let expGst = 0;
  let expTotal = 0;
  let freightTotal = 0;
  let otherOperatingTotal = 0;
  let expPaid = 0;
  let expUnpaid = 0;
  let expGstUnverified = 0;
  let expGstEligible = 0;
  const expCatMap = new Map<string, { category: string; label: string; amount: number; count: number }>();
  const expMonthMap = new Map<string, number>();

  for (const e of unifiedFiltered) {
    expBeforeGst = roundCurrency(expBeforeGst + e.amountBeforeGst);
    expGst = roundCurrency(expGst + e.gstAmount);
    expTotal = roundCurrency(expTotal + e.totalAmount);
    expPaid = roundCurrency(expPaid + e.paidAmount);
    expUnpaid = roundCurrency(expUnpaid + e.balanceDue);
    if (e.isTransport) {
      freightTotal = roundCurrency(freightTotal + e.amountBeforeGst);
    } else {
      otherOperatingTotal = roundCurrency(otherOperatingTotal + e.amountBeforeGst);
    }
    if (e.gstAmount > 0) {
      if (e.gstTreatment === 'taxable_itc_eligible') {
        expGstEligible = roundCurrency(expGstEligible + e.gstAmount);
      } else {
        expGstUnverified = roundCurrency(expGstUnverified + e.gstAmount);
      }
    }

    const ce = expCatMap.get(e.category) ?? { category: e.category, label: e.categoryLabel, amount: 0, count: 0 };
    ce.amount = roundCurrency(ce.amount + e.totalAmount);
    ce.count += 1;
    expCatMap.set(e.category, ce);

    const m = e.date.slice(0, 7);
    expMonthMap.set(m, roundCurrency((expMonthMap.get(m) ?? 0) + e.totalAmount));
  }

  // --- CASH FLOW ---
  let collections = 0;
  let supplierPayments = 0;
  let transporterPayments = 0;
  let otherPayments = 0;
  let unallocatedReceipts = 0;
  const collMonthMap = new Map<string, number>();
  const payMonthMap = new Map<string, number>();

  for (const p of input.payments) {
    if (p.status === 'reversed' || p.status === 'cancelled') continue;
    if (!isInDateRange(p.paymentDate, { ...dateFilter, docFY: p.financialYear })) continue;
    const m = p.paymentDate.slice(0, 7);
    if (p.direction === 'received_from_customer' || p.direction === 'refund_received') {
      collections = roundCurrency(collections + p.amount);
      collMonthMap.set(m, roundCurrency((collMonthMap.get(m) ?? 0) + p.amount));
      if (p.direction === 'received_from_customer' && (p.unallocatedAmount ?? 0) > 0) {
        unallocatedReceipts = roundCurrency(unallocatedReceipts + (p.unallocatedAmount ?? 0));
      }
    } else if (p.direction === 'paid_to_supplier') {
      supplierPayments = roundCurrency(supplierPayments + p.amount);
      payMonthMap.set(m, roundCurrency((payMonthMap.get(m) ?? 0) + p.amount));
    } else if (p.direction === 'paid_to_transporter') {
      transporterPayments = roundCurrency(transporterPayments + p.amount);
      payMonthMap.set(m, roundCurrency((payMonthMap.get(m) ?? 0) + p.amount));
    } else {
      otherPayments = roundCurrency(otherPayments + p.amount);
      payMonthMap.set(m, roundCurrency((payMonthMap.get(m) ?? 0) + p.amount));
    }
  }

  // --- RECEIVABLES, PAYABLES & AGEING ---
  const custAgeing = createEmptyAgeingBuckets();
  const supAgeing = createEmptyAgeingBuckets();
  let custOutstanding = 0;
  let supOutstanding = 0;
  let overdueCustomerCount = 0;
  let overdueSupplierCount = 0;
  const upcomingDue: Array<{ kind: 'receivable' | 'payable'; number: string; partyName: string; dueDate: string; balanceDue: number }> = [];

  for (const inv of input.salesInvoices) {
    if (!isFinalizedSalesInvoice(inv) || inv.balanceDue <= 0.01) continue;
    const due = inv.dueDate || inv.invoiceDate;
    const { bucket, daysOverdue } = computeAgeingBucket(due, input.asOfDate);
    custAgeing[bucket] = roundCurrency(custAgeing[bucket] + inv.balanceDue);
    custAgeing.total = roundCurrency(custAgeing.total + inv.balanceDue);
    custOutstanding = roundCurrency(custOutstanding + inv.balanceDue);
    if (daysOverdue > 0) overdueCustomerCount += 1;
    upcomingDue.push({
      kind: 'receivable',
      number: inv.invoiceNumber,
      partyName: inv.billToSnapshot?.legalName || 'Customer',
      dueDate: due,
      balanceDue: roundCurrency(inv.balanceDue),
    });
  }

  for (const inv of input.purchaseInvoices) {
    if (!isFinalizedPurchaseInvoice(inv) || inv.balanceDue <= 0.01) continue;
    const due = inv.dueDate || inv.invoiceDate;
    const { bucket, daysOverdue } = computeAgeingBucket(due, input.asOfDate);
    supAgeing[bucket] = roundCurrency(supAgeing[bucket] + inv.balanceDue);
    supAgeing.total = roundCurrency(supAgeing.total + inv.balanceDue);
    supOutstanding = roundCurrency(supOutstanding + inv.balanceDue);
    if (daysOverdue > 0) overdueSupplierCount += 1;
    upcomingDue.push({
      kind: 'payable',
      number: inv.invoiceNumber,
      partyName: inv.supplierSnapshot?.tradeName || inv.supplierSnapshot?.legalName || 'Supplier',
      dueDate: due,
      balanceDue: roundCurrency(inv.balanceDue),
    });
  }

  const transporterOutstanding = roundCurrency(
    input.lorryHires
      .filter((lh) => lh.status !== 'cancelled')
      .reduce((s, lh) => s + Math.max(0, lh.balancePayable ?? 0), 0)
  );

  const sumAdv = (type: string) =>
    roundCurrency(
      input.advances
        .filter((a) => a.partyType === type && a.status !== 'reversed' && a.status !== 'cancelled')
        .reduce((s, a) => s + a.availableBalance, 0)
    );

  // --- MONTHLY SERIES ---
  const allMonths = Array.from(
    new Set([
      ...salesMonthMap.keys(),
      ...purchMonthMap.keys(),
      ...collMonthMap.keys(),
      ...payMonthMap.keys(),
    ])
  ).sort();

  const monthlySeries = allMonths.map((month) => ({
    month,
    sales: salesMonthMap.get(month)?.taxableValue ?? 0,
    purchases: purchMonthMap.get(month)?.taxableValue ?? 0,
    collections: collMonthMap.get(month) ?? 0,
    payments: payMonthMap.get(month) ?? 0,
  }));

  // --- PROFIT & LOSS (GST STRICTLY EXCLUDED) ---
  const netSalesTaxable = roundCurrency(salesTaxable - cnTaxable + dnTaxable);
  const netSalesGross = roundCurrency(salesGross - cnTotal + dnTotal);
  const totalRecognizedRevenue = roundCurrency(
    resaleRevenue - cnTaxable + dnTaxable + commissionIncome + btstRevenue
  );
  const totalCostOfGoods = roundCurrency(resalePurchCost + btstPurchCost);
  const estimatedOperatingMargin = roundCurrency(
    totalRecognizedRevenue - totalCostOfGoods - expBeforeGst
  );
  const collectionRealizationRatio =
    totalFinalizedInvGross > 0
      ? Math.min(1, Math.max(0, totalFinalizedInvCollected / totalFinalizedInvGross))
      : 0;
  const realizedOperatingMargin = roundCurrency(
    estimatedOperatingMargin * collectionRealizationRatio
  );

  // --- GST SUMMARY ---
  const netOutCgst = roundCurrency(outputCgst + noteAdjCgst);
  const netOutSgst = roundCurrency(outputSgst + noteAdjSgst);
  const netOutIgst = roundCurrency(outputIgst + noteAdjIgst);
  const netOutputGst = roundCurrency(netOutCgst + netOutSgst + netOutIgst);
  const totalRecordedInputGst = roundCurrency(purchGst + expGst);

  return {
    sales: {
      taxableValue: salesTaxable,
      gstCollected: salesGst,
      grossInvoiceValue: salesGross,
      creditNotesTaxable: cnTaxable,
      creditNotesGst: cnGst,
      creditNotesTotal: cnTotal,
      debitNotesTaxable: dnTaxable,
      debitNotesGst: dnGst,
      debitNotesTotal: dnTotal,
      netSalesTaxable,
      netSalesGross,
      invoiceCount,
      byCustomer: Array.from(custMap.values()).sort((a, b) => b.taxableValue - a.taxableValue),
      byProduct: Array.from(salesProdMap.values()).sort((a, b) => b.taxableValue - a.taxableValue),
      byMonth: Array.from(salesMonthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, v]) => ({ month, ...v })),
      byModel,
    },
    purchases: {
      taxableValue: purchTaxable,
      gstRecorded: purchGst,
      grossValue: purchGross,
      invoiceCount: purchCount,
      poCount: activePOs.length,
      poTotalTaxable,
      poVsInvoiceDiff: roundCurrency(poTotalTaxable - purchTaxable),
      bySupplier: Array.from(supMap.values()).sort((a, b) => b.taxableValue - a.taxableValue),
      byProduct: Array.from(purchProdMap.values()).sort((a, b) => b.taxableValue - a.taxableValue),
      byMonth: Array.from(purchMonthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, v]) => ({ month, ...v })),
    },
    quantities: {
      totalPurchasedMT: roundWeight(activePOs.reduce((s, po) => s + po.receivedQuantity, 0)),
      totalDispatchedMT: roundWeight(activeSOs.reduce((s, so) => s + so.dispatchedQuantity, 0)),
      totalDeliveredMT: totalDeliveredTripMT,
      remainingPOMT: roundWeight(activePOs.reduce((s, po) => s + po.remainingQuantity, 0)),
      remainingSOMT: roundWeight(activeSOs.reduce((s, so) => s + so.remainingQuantity, 0)),
      tripCount: activeTrips.length,
      totalShortQty,
      totalExcessQty,
      byVehicle: Array.from(byVehicleMap.values()).sort((a, b) => b.loadedQty - a.loadedQty),
      byTransporter: Array.from(byTransMap.values()).sort((a, b) => b.loadedQty - a.loadedQty),
      byCustomer: Array.from(byCustQty.values()).sort((a, b) => b.orderedMT - a.orderedMT),
      bySupplier: Array.from(bySupQty.values()).sort((a, b) => b.orderedMT - a.orderedMT),
    },
    receivablesPayables: {
      customerOutstanding: custOutstanding,
      customerAgeing: custAgeing,
      supplierOutstanding: supOutstanding,
      supplierAgeing: supAgeing,
      transporterOutstanding,
      customerAdvances: sumAdv('customer'),
      supplierAdvances: sumAdv('supplier'),
      transporterAdvances: sumAdv('transporter'),
      unallocatedReceipts,
      overdueCustomerCount,
      overdueSupplierCount,
      upcomingDueInvoices: upcomingDue.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 12),
    },
    cashFlow: {
      collections,
      supplierPayments,
      transporterPayments,
      otherPayments,
      totalOutflows: roundCurrency(supplierPayments + transporterPayments + otherPayments),
      monthlySeries,
    },
    expenses: {
      totalBeforeGst: expBeforeGst,
      totalGst: expGst,
      totalAmount: expTotal,
      freightTotal,
      otherOperatingTotal,
      paidTotal: expPaid,
      unpaidTotal: expUnpaid,
      byCategory: Array.from(expCatMap.values()).sort((a, b) => b.amount - a.amount),
      byMonth: Array.from(expMonthMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, amount]) => ({ month, amount })),
      unifiedRows: unifiedFiltered,
    },
    profitAndLoss: {
      resaleRevenueExGst: roundCurrency(resaleRevenue - resaleCnTaxable + resaleDnTaxable),
      resalePurchaseCostExGst: resalePurchCost,
      commissionIncomeExGst: commissionIncome,
      billToShipToRevenueExGst: roundCurrency(btstRevenue - btstCnTaxable + btstDnTaxable),
      billToShipToCostExGst: btstPurchCost,
      freightExpensesExGst: freightTotal,
      otherExpensesExGst: otherOperatingTotal,
      totalExpensesExGst: expBeforeGst,
      estimatedOperatingMargin,
      realizedOperatingMargin,
      collectionRealizationRatio: roundCurrency(collectionRealizationRatio),
      gstCollected: roundCurrency(salesGst - cnGst + dnGst),
      gstRecordedOnPurchasesAndExpenses: totalRecordedInputGst,
    },
    gstSummary: {
      salesByRate: Array.from(salesByRateMap.values()).sort((a, b) => a.ratePercent - b.ratePercent),
      outputCgst,
      outputSgst,
      outputIgst,
      outputTotal: salesGst,
      noteAdjustmentCgst: noteAdjCgst,
      noteAdjustmentSgst: noteAdjSgst,
      noteAdjustmentIgst: noteAdjIgst,
      netOutputGst,
      purchasesByRate: Array.from(purchByRateMap.values()).sort((a, b) => a.ratePercent - b.ratePercent),
      inputCgst,
      inputSgst,
      inputIgst,
      expenseGstUnverified: expGstUnverified,
      expenseGstEligible: expGstEligible,
      totalRecordedInputGst,
      netGstComparison: roundCurrency(netOutputGst - totalRecordedInputGst),
    },
  };
}
