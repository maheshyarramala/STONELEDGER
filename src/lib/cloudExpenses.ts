import type { BusinessProfile, DocumentSequence, DocumentSequenceHistoryEntry, ExpenseCategoryRecord, ExpenseRecord, PaymentAllocationRecord, PaymentMode, PaymentPartyType } from "../db/types";
import { DEFAULT_EXPENSE_CATEGORIES } from "./finance";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";

export interface SaveCloudExpenseInput {
  expenseDate: string; category: string; categoryLabel?: string; description: string;
  amountBeforeGst: number; gstRatePercent?: number | null; gstAmount?: number;
  gstTreatment?: ExpenseRecord["gstTreatment"]; paidAmount?: number; paymentMode: PaymentMode;
  paidTo: string; vendorUid?: string; vendorType?: PaymentPartyType;
  linkedTripUid?: string; linkedPurchaseOrderUid?: string; linkedSalesOrderUid?: string;
  linkedInvoiceUid?: string; linkedTransporterUid?: string; referenceNumber?: string;
  attachmentName?: string; attachmentDataUrl?: string; notes?: string;
}
export interface CloudExpenseWorkspace {
  expenses: CloudRecord<ExpenseRecord>[]; categories: CloudRecord<ExpenseCategoryRecord>[];
  trips: CloudRecord<any>[]; lorryHires: CloudRecord<any>[]; purchaseOrders: CloudRecord<any>[]; salesOrders: CloudRecord<any>[];
  transporters: CloudRecord<any>[]; businessProfiles: CloudRecord<BusinessProfile>[];
}
const uid = (prefix: string) => prefix + "_" + crypto.randomUUID().replace(/-/g, "");
const defaults = { prefix: "SL-EXP", padding: 4, includeFY: true, separator: "/" };

function audit(entityUid: string, action: "create" | "update" | "cancel", summary: string, details?: Record<string, unknown>) {
  return { uid: uid("audit"), timestamp: new Date().toISOString(), entityType: "expense", entityUid, action, summary, details: details ? JSON.stringify(details) : undefined };
}

export function validateExpenseEditAgainstAllocations(
  current: ExpenseRecord,
  input: SaveCloudExpenseInput,
  activeAllocations: PaymentAllocationRecord[],
) {
  if (current.status === "cancelled") throw new Error("Cancelled expenses cannot be edited.");
  if (!activeAllocations.length) return;
  const before = roundCurrency(input.amountBeforeGst);
  const gst = (input.gstTreatment ?? "none") === "none" ? 0 : roundCurrency(input.gstAmount ?? (before * (input.gstRatePercent ?? 0)) / 100);
  if (Math.abs(roundCurrency(before + gst) - roundCurrency(current.amount)) > 0.01) {
    throw new Error("This expense has active supplier payment allocations. Reverse or reallocate those payments before changing its total.");
  }
  if ((input.vendorUid !== undefined && input.vendorUid !== current.vendorUid) ||
      (input.vendorType !== undefined && input.vendorType !== current.vendorType)) {
    throw new Error("This expense has active supplier payment allocations. Its supplier cannot be changed until those allocations are reversed.");
  }
  if (input.paidAmount !== undefined && Math.abs(roundCurrency(input.paidAmount) - roundCurrency(current.paidAmount ?? 0)) > 0.01) {
    throw new Error("This expense has active supplier payment allocations. Its paid amount is controlled by the payment ledger.");
  }
}

export function validateExpenseCanBeCancelled(activeAllocations: PaymentAllocationRecord[]) {
  if (activeAllocations.some((row) => row.status === "active")) {
    throw new Error("This expense has active supplier payment allocations. Reverse or reallocate those payments before cancelling the expense.");
  }
}
async function allocateExpenseNumber(fy: string, rows: CloudRecord<DocumentSequence>[], entityUid: string, ops: CloudBatchOperation[]) {
  const key = "expense_voucher::" + fy;
  const found = rows.find(x => x.uid === key || x.record.key === key);
  const cfg = found?.record ?? { ...defaults, documentType: "expense_voucher", financialYear: fy, currentValue: 0, key };
  const value = (found?.record.currentValue ?? 0) + 1;
  const number = formatDocumentNumber({ prefix: cfg.prefix, financialYear: fy, sequence: value, padding: cfg.padding, includeFY: cfg.includeFY, separator: cfg.separator });
  const now = new Date().toISOString();
  const sequence = { ...cfg, uid: found?.uid ?? key, key, documentType: "expense_voucher", financialYear: fy, currentValue: value, updatedAt: now };
  ops.push(found
    ? { action: "update", table: "documentSequences", uid: found.uid, expectedRevision: found.revision, record: sequence as any }
    : { action: "create", table: "documentSequences", uid: key, expectedRevision: 0, record: sequence as any });
  const history: DocumentSequenceHistoryEntry = { uid: uid("seqh"), sequenceKey: key, documentType: "expense_voucher", financialYear: fy, sequenceValue: value, documentNumber: number, entityUid, event: "allocated", note: "Allocated " + number, timestamp: now };
  ops.push({ action: "create", table: "documentSequenceHistory", uid: history.uid, expectedRevision: 0, record: history as any });
  return number;
}

export async function loadCloudExpenseWorkspace(): Promise<CloudExpenseWorkspace> {
  const [expenses, categories, trips, lorryHires, purchaseOrders, salesOrders, transporters, businessProfiles] = await Promise.all([
    listAllCloudRecords<ExpenseRecord>("expenses"), listAllCloudRecords<ExpenseCategoryRecord>("expenseCategories"),
    listAllCloudRecords<any>("trips"), listAllCloudRecords<any>("lorryHires"), listAllCloudRecords<any>("purchaseOrders"),
    listAllCloudRecords<any>("salesOrders"), listAllCloudRecords<any>("transporters"),
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
  ]);
  return { expenses, categories, trips, lorryHires, purchaseOrders, salesOrders, transporters, businessProfiles };
}

export async function ensureCloudExpenseCategories(existing: CloudRecord<ExpenseCategoryRecord>[]) {
  const known = new Set(existing.map(x => x.record.slug));
  const ops: CloudBatchOperation[] = [];
  for (const item of DEFAULT_EXPENSE_CATEGORIES) {
    if (known.has(item.slug)) continue;
    const record = { uid: item.slug, slug: item.slug, label: item.label, isSystem: true, isTransportCategory: item.isTransportCategory, isActive: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    ops.push({ action: "create", table: "expenseCategories", uid: record.uid, expectedRevision: 0, record: record as any });
  }
  if (ops.length) await applyCloudBatch(ops);
}

export async function saveCloudExpense(input: SaveCloudExpenseInput, current: CloudRecord<ExpenseRecord> | null = null) {
  const before = roundCurrency(input.amountBeforeGst);
  if (!input.expenseDate || !Number.isFinite(Date.parse(input.expenseDate))) throw new Error("Enter a valid expense date.");
  if (!Number.isFinite(before) || before <= 0) throw new Error("Expense amount (before GST) must be greater than zero.");
  const gstTreatment = input.gstTreatment ?? "none";
  if (gstTreatment !== "none" && (!Number.isFinite(input.gstRatePercent) || (input.gstRatePercent ?? -1) < 0 || (input.gstRatePercent ?? 101) > 100)) throw new Error("Enter a valid GST rate between 0 and 100.");
  const gst = gstTreatment === "none" ? 0 : roundCurrency(input.gstAmount ?? (before * (input.gstRatePercent ?? 0)) / 100);
  const total = roundCurrency(before + gst);
  const requestedPaid = input.paidAmount ?? current?.record.paidAmount ?? total;
  if (!Number.isFinite(requestedPaid) || requestedPaid < 0 || requestedPaid > total + 0.01) throw new Error("Paid amount must be between zero and the expense total.");
  const paid = roundCurrency(requestedPaid);
  const balance = roundCurrency(total - paid);
  const fy = getFinancialYear(input.expenseDate);
  const [expenses, sequences, trips, purchaseOrders, salesOrders, transporters, lorryHires, paymentAllocations] = await Promise.all([
    listAllCloudRecords<ExpenseRecord>("expenses"), listAllCloudRecords<DocumentSequence>("documentSequences"),
    listAllCloudRecords<any>("trips"), listAllCloudRecords<any>("purchaseOrders"),
    listAllCloudRecords<any>("salesOrders"), listAllCloudRecords<any>("transporters"),
    listAllCloudRecords<any>("lorryHires"), listAllCloudRecords<PaymentAllocationRecord>("paymentAllocations"),
  ]);
  const trip = trips.find(x => x.uid === input.linkedTripUid)?.record;
  const po = purchaseOrders.find(x => x.uid === input.linkedPurchaseOrderUid)?.record;
  const so = salesOrders.find(x => x.uid === input.linkedSalesOrderUid)?.record;
  if (input.linkedTripUid && !trip) throw new Error("The selected trip no longer exists. Refresh and select a valid trip.");
  if (input.linkedPurchaseOrderUid && (!po || po.status === "cancelled")) throw new Error("The selected purchase order is missing or cancelled.");
  if (input.linkedSalesOrderUid && (!so || so.status === "cancelled")) throw new Error("The selected sales order is missing or cancelled.");
  if (current) {
    if (fy !== current.record.financialYear) {
      throw new Error("Cannot change the expense date outside financial year " + current.record.financialYear + " after voucher number " + current.record.expenseNumber + " is assigned.");
    }
    const activeAllocations = paymentAllocations.filter(x => x.record.targetType === "expense" && x.record.targetUid === current.uid && x.record.status === "active").map(x => x.record);
    validateExpenseEditAgainstAllocations(current.record, input, activeAllocations);
  }
  const transporter = transporters.find(x => x.uid === input.linkedTransporterUid)?.record;
  if (input.category === "lorry_freight" && input.linkedTripUid && !current && lorryHires.some(x => x.record.tripUid === input.linkedTripUid && x.record.status !== "cancelled")) {
    throw new Error("This trip already has an active Lorry Hire Voucher. Settle freight through Transporter Payments instead.");
  }
  const reference = input.referenceNumber?.trim().toLowerCase();
  if (reference && expenses.some(x => x.uid !== current?.uid && x.record.financialYear === fy && x.record.status !== "cancelled" && (x.record.referenceNumber ?? "").trim().toLowerCase() === reference)) {
    throw new Error("This expense reference is already recorded in the selected financial year.");
  }
  const now = new Date().toISOString();
  const entityUid = current?.uid ?? uid("exp");
  const ops: CloudBatchOperation[] = [];
  const expenseNumber = current?.record.expenseNumber ?? await allocateExpenseNumber(fy, sequences, entityUid, ops);
  const record: ExpenseRecord = {
    ...(current?.record ?? { uid: entityUid, createdAt: now }),
    uid: entityUid, updatedAt: now, expenseNumber, financialYear: fy, expenseDate: input.expenseDate,
    category: input.category, categoryLabel: input.categoryLabel, description: input.description.trim(),
    amountBeforeGst: before, gstRatePercent: input.gstRatePercent ?? null, gstAmount: gst, gstTreatment,
    amount: total, paidAmount: paid, balanceDue: balance,
    paymentStatus: balance <= 0.01 ? "paid" : paid > 0 ? "partial" : "unpaid",
    paymentMode: input.paymentMode, paidTo: input.paidTo.trim() || transporter?.name || "Vendor",
    vendorUid: input.vendorUid ?? current?.record.vendorUid, vendorType: input.vendorType ?? current?.record.vendorType, sourceType: "manual",
    linkedTripUid: trip?.uid, linkedTripNumber: trip?.tripNumber,
    linkedPurchaseOrderUid: po?.uid, linkedPurchaseOrderNumber: po?.orderNumber,
    linkedSalesOrderUid: so?.uid, linkedSalesOrderNumber: so?.orderNumber,
    linkedInvoiceUid: input.linkedInvoiceUid ?? current?.record.linkedInvoiceUid, linkedTransporterUid: transporter?.uid ?? current?.record.linkedTransporterUid,
    linkedTransporterName: transporter?.name ?? current?.record.linkedTransporterName, referenceNumber: input.referenceNumber?.trim(),
    attachmentName: input.attachmentName ?? current?.record.attachmentName, attachmentDataUrl: input.attachmentDataUrl ?? current?.record.attachmentDataUrl,
    status: "posted", notes: (input.notes ?? "").trim(),
  };
  ops.push(current
    ? { action: "update", table: "expenses", uid: entityUid, expectedRevision: current.revision, record: record as any }
    : { action: "create", table: "expenses", uid: entityUid, expectedRevision: 0, record: record as any });
  ops.push({ action: "create", table: "auditLogs", uid: uid("audit"), expectedRevision: 0, record: audit(entityUid, current ? "update" : "create", (current ? "Updated " : "Recorded ") + "expense " + expenseNumber + " (₹" + total.toFixed(2) + ")", { previousAmount: current?.record.amount, newAmount: total, previousPaidAmount: current?.record.paidAmount ?? 0, newPaidAmount: paid, previousStatus: current?.record.status ?? "new", linkedPurchaseOrderUid: po?.uid, linkedSalesOrderUid: so?.uid, linkedTripUid: trip?.uid }) as any });
  await applyCloudBatch(ops);
  return record;
}

export async function cancelCloudExpense(current: CloudRecord<ExpenseRecord>, reason: string) {
  if (reason.trim().length < 5) throw new Error("Provide a cancellation reason (minimum 5 characters).");
  if (current.record.status === "cancelled") throw new Error("Expense is already cancelled.");
  const allocations = await listAllCloudRecords<PaymentAllocationRecord>("paymentAllocations");
  validateExpenseCanBeCancelled(allocations.filter(x => x.record.targetType === "expense" && x.record.targetUid === current.uid).map(x => x.record));
  const now = new Date().toISOString();
  const record = { ...current.record, status: "cancelled" as const, cancellationReason: reason.trim(), cancelledAt: now, updatedAt: now };
  await applyCloudBatch([
    { action: "update", table: "expenses", uid: current.uid, expectedRevision: current.revision, record: record as any },
    { action: "create", table: "auditLogs", uid: uid("audit"), expectedRevision: 0, record: audit(current.uid, "cancel", "Cancelled expense " + record.expenseNumber + ": " + reason.trim(), { reason: reason.trim(), previousStatus: current.record.status, paidAmountAtCancellation: current.record.paidAmount ?? 0, balanceDueAtCancellation: current.record.balanceDue ?? current.record.amount }) as any },
  ]);
  return record;
}

export async function saveCloudExpenseCategory(label: string, isTransportCategory: boolean) {
  const clean = label.trim();
  if (clean.length < 2 || clean.length > 60) throw new Error("Category name must be between 2 and 60 characters.");
  const rows = await listAllCloudRecords<ExpenseCategoryRecord>("expenseCategories");
  const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  if (!slug || rows.some(x => x.record.slug === slug || x.record.label.toLowerCase() === clean.toLowerCase())) throw new Error("This expense category already exists.");
  const record: ExpenseCategoryRecord = { uid: uid("expcat"), slug, label: clean, isSystem: false, isTransportCategory, isActive: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  await applyCloudBatch([{ action: "create", table: "expenseCategories", uid: record.uid, expectedRevision: 0, record: record as any }]);
  return record;
}
