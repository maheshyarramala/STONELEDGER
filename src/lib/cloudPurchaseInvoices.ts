/**
 * Cloud-native supplier purchase-invoice workflow.
 * All reads and writes use the central D1 record store; no Dexie access.
 */
import type {
  AuditLogEntry,
  BusinessProfile,
  BusinessSnapshot,
  DocumentRelation,
  DocumentSequence,
  DocumentSequenceHistoryEntry,
  DocumentSequenceType,
  PurchaseInvoice,
  PurchaseMismatchItem,
  PurchaseOrder,
  Supplier,
} from "../db/types";
import type { GstLineInput } from "./gst";
import {
  calculateGstDocument,
  detectPurchaseOrderMismatches,
} from "./gst";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";
import {
  applyCloudBatch,
  listAllCloudRecords,
  type CloudBatchOperation,
  type CloudRecord,
} from "./cloudData";

export interface SaveCloudPurchaseInvoiceInput {
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  invoiceDate: string;
  dueDate?: string;
  paymentTermsDays?: number;
  transactionModel: PurchaseInvoice["transactionModel"];
  purchaseOrderUid?: string;
  supplierUid: string;
  placeOfSupplyStateCode: string;
  lines: GstLineInput[];
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  roundOffEnabled?: boolean;
  notes?: string;
  entrySource?: "from_po" | "manual";
}

type CloudPurchaseInvoice = CloudRecord<PurchaseInvoice>;
type CloudSequence = DocumentSequence & { uid: string };

const PURCHASE_INVOICE_DEFAULT = {
  prefix: "SL-PI",
  padding: 4,
  includeFY: true,
  separator: "/",
};

function snapshotBusiness(profile: BusinessProfile): BusinessSnapshot {
  return {
    legalName: profile.legalName,
    tradeName: profile.tradeName || profile.legalName,
    gstin: profile.gstin,
    pan: profile.pan,
    address: { ...profile.address },
    mobile: profile.mobile,
    email: profile.email,
    bankDetails: { ...profile.bankDetails },
    logoDataUrl: profile.logoDataUrl,
    authorizedSignatory: profile.authorizedSignatory,
  };
}

function snapshotSupplier(supplier: Supplier) {
  return {
    uid: supplier.uid,
    legalName: supplier.legalName || supplier.factoryName,
    tradeName: supplier.factoryName,
    gstin: supplier.gstin,
    address: { ...supplier.address },
    mobile: supplier.phone,
    email: supplier.email,
  };
}

function uid(prefix: string): string {
  return prefix + "_" + crypto.randomUUID().replace(/-/g, "");
}

function audit(
  invoice: PurchaseInvoice,
  action: AuditLogEntry["action"],
  summary: string,
): AuditLogEntry {
  return {
    uid: uid("audit"),
    timestamp: new Date().toISOString(),
    entityType: "purchaseInvoice",
    entityUid: invoice.uid,
    action,
    summary,
  };
}

function addDaysISO(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  date.setDate(date.getDate() + Math.max(0, Math.round(days)));
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function sequenceHistory(
  sequenceKey: string,
  documentNumber: string,
  financialYear: string,
  sequenceValue: number,
  entityUid: string,
  event: DocumentSequenceHistoryEntry["event"],
  note: string,
): DocumentSequenceHistoryEntry {
  return {
    uid: uid("seqh"),
    sequenceKey,
    documentType: "purchase_invoice" as DocumentSequenceType,
    financialYear,
    sequenceValue,
    documentNumber,
    entityUid,
    event,
    note,
    timestamp: new Date().toISOString(),
  };
}

export async function loadCloudPurchaseInvoiceRecords(): Promise<CloudPurchaseInvoice[]> {
  const rows = await listAllCloudRecords<PurchaseInvoice>("purchaseInvoices");
  return rows.sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt));
}

export async function getCloudPurchaseOrderInvoicedQuantities(
  purchaseOrderUid: string,
  excludeInvoiceUid?: string,
): Promise<Record<string, number>> {
  const invoices = await listAllCloudRecords<PurchaseInvoice>("purchaseInvoices");
  const totals: Record<string, number> = {};
  for (const row of invoices) {
    const invoice = row.record;
    if (invoice.purchaseOrderUid !== purchaseOrderUid || invoice.status === "cancelled") continue;
    if (excludeInvoiceUid && invoice.uid === excludeInvoiceUid) continue;
    for (const item of invoice.items) {
      const key = item.sourceOrderLineId || item.productUid;
      totals[key] = Math.round(((totals[key] ?? 0) + item.quantity) * 10000) / 10000;
    }
  }
  return totals;
}

/** Create or update a supplier bill draft; numbering and audit are atomic with the record. */
export async function saveCloudPurchaseInvoiceDraft(
  input: SaveCloudPurchaseInvoiceInput,
  current?: CloudPurchaseInvoice,
): Promise<PurchaseInvoice> {
  if (!input.supplierInvoiceNumber.trim()) {
    throw new Error("Supplier's original invoice number is required.");
  }
  if (!input.lines.length) throw new Error("Add at least one purchase item line.");
  if (current && (current.record.isImmutable || current.record.status !== "draft")) {
    throw new Error("Only editable draft purchase invoice records can be changed.");
  }

  const [profiles, suppliers, purchaseOrders, invoices, sequences] = await Promise.all([
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
    listAllCloudRecords<Supplier>("suppliers"),
    listAllCloudRecords<PurchaseOrder>("purchaseOrders"),
    listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),
    listAllCloudRecords<CloudSequence>("documentSequences"),
  ]);
  const businessProfile = profiles.map((row) => row.record)
    .filter((profile) => profile.isActive)
    .sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
    ?? profiles.map((row) => row.record).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];
  const supplier = suppliers.find((row) => row.record.uid === input.supplierUid)?.record;
  if (!supplier) throw new Error("Selected supplier / factory was not found in the cloud.");
  const po = input.purchaseOrderUid
    ? purchaseOrders.find((row) => row.record.uid === input.purchaseOrderUid)?.record
    : undefined;
  if (input.purchaseOrderUid && !po) {
    throw new Error("The linked Purchase Order was not found in the cloud.");
  }

  const gstCalc = calculateGstDocument({
    supplierStateCode: supplier.address.stateCode,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode || businessProfile?.address.stateCode || supplier.address.stateCode,
    lines: input.lines,
    invoiceDiscountPercent: input.invoiceDiscountPercent,
    invoiceDiscountAmount: input.invoiceDiscountAmount,
    roundOffEnabled: input.roundOffEnabled !== false,
    requireGstRateForAllLines: true,
  });
  const previous: Record<string, number> = {};
  if (po) {
    for (const row of invoices) {
      const inv = row.record;
      if (inv.purchaseOrderUid !== po.uid || inv.status === "cancelled") continue;
      if (current && inv.uid === current.record.uid) continue;
      for (const item of inv.items) {
        const key = item.sourceOrderLineId || item.productUid;
        previous[key] = Math.round(((previous[key] ?? 0) + item.quantity) * 10000) / 10000;
      }
    }
  }
  const mismatches: PurchaseMismatchItem[] = po
    ? detectPurchaseOrderMismatches({
        purchaseOrder: po,
        invoiceItems: gstCalc.items,
        invoiceTaxableValue: gstCalc.taxableValue,
        invoiceTaxTotal: gstCalc.taxTotal,
        invoiceTotalAmount: gstCalc.totalAmount,
        previouslyInvoicedByLineId: previous,
      })
    : [];

  const financialYear = getFinancialYear(input.invoiceDate);
  const paymentTermsDays = input.paymentTermsDays ?? po?.paymentTermsDays ?? supplier.paymentTermsDays ?? 0;
  const dueDate = input.dueDate || addDaysISO(input.invoiceDate, paymentTermsDays);
  const businessSnapshot: BusinessSnapshot | undefined = businessProfile
    ? snapshotBusiness(businessProfile)
    : undefined;
  const supplierSnapshot = snapshotSupplier(supplier);
  const now = new Date().toISOString();

  if (current) {
    const existing = current.record;
    if (financialYear !== existing.financialYear) {
      throw new Error("Cannot change the invoice date outside financial year " + existing.financialYear + " after voucher number " + existing.invoiceNumber + " is assigned.");
    }
    const updated: PurchaseInvoice = {
      ...existing,
      updatedAt: now,
      supplierInvoiceNumber: input.supplierInvoiceNumber.trim(),
      supplierInvoiceDate: input.supplierInvoiceDate,
      financialYear,
      invoiceDate: input.invoiceDate,
      dueDate,
      paymentTermsDays,
      transactionModel: input.transactionModel,
      purchaseOrderUid: po?.uid ?? "",
      purchaseOrderNumber: po?.orderNumber ?? "",
      entrySource: input.entrySource ?? (po ? "from_po" : "manual"),
      supplierUid: supplier.uid,
      supplierSnapshot,
      businessSnapshot,
      placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
      placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
      supplyType: gstCalc.supplyType,
      isInterState: gstCalc.isInterState,
      items: gstCalc.items,
      subtotal: gstCalc.subtotal,
      lineDiscountTotal: gstCalc.lineDiscountTotal,
      invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
      invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
      discountTotal: gstCalc.discountTotal,
      taxableValue: gstCalc.taxableValue,
      cgstTotal: gstCalc.cgstTotal,
      sgstTotal: gstCalc.sgstTotal,
      igstTotal: gstCalc.igstTotal,
      taxTotal: gstCalc.taxTotal,
      roundOffEnabled: gstCalc.roundOffEnabled,
      roundOff: gstCalc.roundOff,
      totalAmount: gstCalc.totalAmount,
      balanceDue: 0,
      mismatches,
      hasMismatch: mismatches.length > 0,
      validationWarnings: [...gstCalc.validationErrors, ...gstCalc.validationWarnings],
      notes: (input.notes ?? "").trim(),
    };
    const event = audit(updated, "update", "Updated Purchase Invoice Record " + updated.invoiceNumber + " (Supplier Bill: " + updated.supplierInvoiceNumber + ")");
    await applyCloudBatch([
      { action: "update", table: "purchaseInvoices", uid: existing.uid, record: { ...updated }, expectedRevision: current.revision },
      { action: "create", table: "auditLogs", uid: event.uid, record: { ...event }, expectedRevision: 0 },
    ]);
    return updated;
  }

  const sequenceKey = "purchase_invoice::" + financialYear;
  const sequenceRow = sequences.find((row) => row.uid === sequenceKey || row.record.key === sequenceKey);
  const sequenceValue = (sequenceRow?.record.currentValue ?? 0) + 1;
  const config = sequenceRow?.record ?? { ...PURCHASE_INVOICE_DEFAULT };
  const invoiceNumber = formatDocumentNumber({
    prefix: config.prefix,
    financialYear,
    sequence: sequenceValue,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
  });
  const record: PurchaseInvoice = {
    uid: uid("pinv"),
    createdAt: now,
    updatedAt: now,
    invoiceNumber,
    supplierInvoiceNumber: input.supplierInvoiceNumber.trim(),
    supplierInvoiceDate: input.supplierInvoiceDate,
    financialYear,
    invoiceDate: input.invoiceDate,
    dueDate,
    paymentTermsDays,
    transactionModel: input.transactionModel,
    purchaseOrderUid: po?.uid ?? "",
    purchaseOrderNumber: po?.orderNumber ?? "",
    entrySource: input.entrySource ?? (po ? "from_po" : "manual"),
    supplierUid: supplier.uid,
    supplierSnapshot,
    businessSnapshot,
    placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
    placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
    supplyType: gstCalc.supplyType,
    isInterState: gstCalc.isInterState,
    items: gstCalc.items,
    subtotal: gstCalc.subtotal,
    lineDiscountTotal: gstCalc.lineDiscountTotal,
    invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
    invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
    discountTotal: gstCalc.discountTotal,
    taxableValue: gstCalc.taxableValue,
    cgstTotal: gstCalc.cgstTotal,
    sgstTotal: gstCalc.sgstTotal,
    igstTotal: gstCalc.igstTotal,
    taxTotal: gstCalc.taxTotal,
    roundOffEnabled: gstCalc.roundOffEnabled,
    roundOff: gstCalc.roundOff,
    totalAmount: gstCalc.totalAmount,
    paidAmount: 0,
    balanceDue: 0,
    mismatches,
    hasMismatch: mismatches.length > 0,
    mismatchAcknowledged: false,
    validationWarnings: [...gstCalc.validationErrors, ...gstCalc.validationWarnings],
    isImmutable: false,
    status: "draft",
    notes: (input.notes ?? "").trim(),
  };
  const event = audit(record, "create", "Recorded draft supplier bill " + record.supplierInvoiceNumber + " as " + record.invoiceNumber + " (Rs." + record.totalAmount + ")");
  const history = sequenceHistory(sequenceKey, invoiceNumber, financialYear, sequenceValue, record.uid, "allocated", "Internal reference for supplier bill " + record.supplierInvoiceNumber);
  const sequenceRecord: CloudSequence = {
    uid: sequenceKey,
    key: sequenceKey,
    documentType: "purchase_invoice",
    financialYear,
    prefix: config.prefix,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
    currentValue: sequenceValue,
    updatedAt: now,
  };
  const operations: CloudBatchOperation[] = [
    { action: "create", table: "purchaseInvoices", uid: record.uid, record: { ...record }, expectedRevision: 0 },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
    { action: "create", table: "auditLogs", uid: event.uid, record: { ...event }, expectedRevision: 0 },
  ];
  operations.push(sequenceRow
    ? { action: "update", table: "documentSequences", uid: sequenceRow.uid, record: { ...sequenceRecord }, expectedRevision: sequenceRow.revision }
    : { action: "create", table: "documentSequences", uid: sequenceKey, record: { ...sequenceRecord }, expectedRevision: 0 });
  if (po) {
    const relation: DocumentRelation = {
      uid: uid("rel"),
      sourceType: "purchase_order",
      sourceUid: po.uid,
      sourceNumber: po.orderNumber,
      targetType: "purchase_invoice",
      targetUid: record.uid,
      targetNumber: record.invoiceNumber,
      relationType: "po_to_purchase_invoice",
      createdAt: now,
    };
    operations.push({ action: "create", table: "documentRelations", uid: relation.uid, record: { ...relation }, expectedRevision: 0 });
  }
  await applyCloudBatch(operations);
  return record;
}

/** Finalization seals an immutable snapshot and activates the payable balance atomically. */
export async function finalizeCloudPurchaseInvoice(
  current: CloudPurchaseInvoice,
  options?: { acknowledgeMismatch?: boolean; mismatchNote?: string },
): Promise<PurchaseInvoice> {
  const existing = current.record;
  if (existing.status !== "draft" || existing.isImmutable) {
    throw new Error("Purchase invoice " + existing.invoiceNumber + " is already " + existing.status + ".");
  }
  const missingRates = existing.items.filter((item) => item.gstRateConfigured === false);
  if (missingRates.length) {
    throw new Error("Cannot finalize: missing GST rate on " + missingRates.map((item) => item.productName).join(", ") + ".");
  }
  if (existing.hasMismatch && !options?.acknowledgeMismatch) {
    throw new Error("Review and acknowledge the linked Purchase Order mismatches before finalizing.");
  }
  const now = new Date().toISOString();
  const finalized: PurchaseInvoice = {
    ...existing,
    updatedAt: now,
    finalizedAt: now,
    balanceDue: roundCurrency(existing.totalAmount - (existing.paidAmount ?? 0)),
    mismatchAcknowledged: Boolean(existing.hasMismatch && options?.acknowledgeMismatch),
    mismatchNote: options?.mismatchNote?.trim(),
    isImmutable: true,
    status: "finalized",
  };
  const snapshot = {
    uid: uid("snap"),
    documentType: "purchase_invoice" as const,
    documentUid: finalized.uid,
    documentNumber: finalized.invoiceNumber,
    financialYear: finalized.financialYear,
    snapshotVersion: 1,
    businessSnapshot: finalized.businessSnapshot,
    partySnapshot: finalized.supplierSnapshot,
    documentPayloadJson: JSON.stringify(finalized),
    sealedAt: now,
  };
  const history = sequenceHistory(
    "purchase_invoice::" + finalized.financialYear,
    finalized.invoiceNumber,
    finalized.financialYear,
    0,
    finalized.uid,
    "finalized",
    "Supplier bill finalized" + (finalized.hasMismatch ? " (mismatch acknowledged: " + (finalized.mismatchNote || "yes") + ")" : ""),
  );
  const event = audit(finalized, "finalize", "Finalized Purchase Invoice Record " + finalized.invoiceNumber + " (Supplier Bill: " + finalized.supplierInvoiceNumber + ", Total Rs." + finalized.totalAmount + ")");
  await applyCloudBatch([
    { action: "update", table: "purchaseInvoices", uid: finalized.uid, record: { ...finalized }, expectedRevision: current.revision },
    { action: "create", table: "documentSnapshots", uid: snapshot.uid, record: { ...snapshot }, expectedRevision: 0 },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
    { action: "create", table: "auditLogs", uid: event.uid, record: { ...event }, expectedRevision: 0 },
  ]);
  return finalized;
}

export async function cancelCloudPurchaseInvoice(
  current: CloudPurchaseInvoice,
  reason: string,
): Promise<PurchaseInvoice> {
  if (!reason || reason.trim().length < 5) throw new Error("Provide a cancellation reason (minimum 5 characters).");
  if (current.record.status === "cancelled") throw new Error("Already cancelled.");
  if (current.record.status !== "draft") {
    const [paymentAllocs, advanceAllocs] = await Promise.all([
      listAllCloudRecords<import("../db/types").PaymentAllocationRecord>("paymentAllocations"),
      listAllCloudRecords<import("../db/types").AdvanceAllocationRecord>("advanceAllocations"),
    ]);
    if ((current.record.paidAmount ?? 0) > 0.01) {
      throw new Error("Cannot cancel a Purchase Invoice with recorded payments. Reverse allocated payments/advances first.");
    }
    if (paymentAllocs.some((x) => x.record.status === "active" && x.record.targetType === "purchase_invoice" && x.record.targetUid === current.record.uid)) {
      throw new Error("Cannot cancel a Purchase Invoice with active payment allocations. Reverse or reallocate payments first.");
    }
    if (advanceAllocs.some((x) => x.record.status === "active" && x.record.targetType === "purchase_invoice" && x.record.targetUid === current.record.uid)) {
      throw new Error("Cannot cancel a Purchase Invoice with active advance allocations. Reverse advance adjustments first.");
    }
  }
  const now = new Date().toISOString();
  const updated: PurchaseInvoice = {
    ...current.record,
    status: "cancelled",
    isImmutable: true,
    balanceDue: 0,
    cancelledAt: now,
    cancellationReason: reason.trim(),
    updatedAt: now,
  };
  const history = sequenceHistory(
    "purchase_invoice::" + updated.financialYear,
    updated.invoiceNumber,
    updated.financialYear,
    0,
    updated.uid,
    "cancelled",
    "Cancelled (" + reason.trim() + "). Number preserved.",
  );
  const event = audit(updated, "cancel", "Cancelled Purchase Invoice Record " + updated.invoiceNumber + ": " + reason.trim());
  await applyCloudBatch([
    { action: "update", table: "purchaseInvoices", uid: updated.uid, record: { ...updated }, expectedRevision: current.revision },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
    { action: "create", table: "auditLogs", uid: event.uid, record: { ...event }, expectedRevision: 0 },
  ]);
  return updated;
}
