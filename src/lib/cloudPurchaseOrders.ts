/**
 * Cloud-native purchase-order creation and editing.
 *
 * Pricing, GST, supplier snapshots and fulfilled-quantity preservation mirror
 * the established Dexie workflow. The order, sequence allocation/history and
 * audit event are committed in one optimistic D1 batch.
 */
import type { SavePurchaseOrderInput } from "../db/orders";
import type {
  AuditLogEntry,
  BusinessProfile,
  DocumentSequence,
  DocumentSequenceHistoryEntry,
  PurchaseOrder,
  Supplier,
} from "../db/types";
import { calculateOrderTotals, determineInterState } from "./pricing";
import { formatDocumentNumber, getFinancialYear, roundCurrency, roundWeight } from "./format";
import { createBusinessSnapshot } from "../db/masters";
import {
  applyCloudBatch,
  listAllCloudRecords,
  type CloudBatchOperation,
  type CloudRecord,
} from "./cloudData";

type CloudSequence = DocumentSequence & { uid: string };
type CloudPurchaseOrder = CloudRecord<PurchaseOrder>;

const PURCHASE_ORDER_DEFAULT = {
  prefix: "SL-PO",
  padding: 4,
  includeFY: true,
  separator: "/",
};

function makeUid(prefix: string): string {
  return prefix + "_" + crypto.randomUUID().replace(/-/g, "");
}

function makeAudit(order: PurchaseOrder, action: AuditLogEntry["action"], summary: string): AuditLogEntry {
  return {
    uid: makeUid("audit"),
    timestamp: new Date().toISOString(),
    entityType: "purchaseOrder",
    entityUid: order.uid,
    action,
    summary,
  };
}

function summarizeChanges(oldItems: PurchaseOrder["items"], newItems: PurchaseOrder["items"]): string[] {
  const notes: string[] = [];
  const oldMap = new Map(oldItems.map((item) => [item.id, item]));
  for (const item of newItems) {
    const prev = oldMap.get(item.id);
    if (!prev) notes.push("Added " + item.productName + " (" + item.quantity + " " + item.unit + ")");
    else {
      if (prev.quantity !== item.quantity) notes.push("Qty " + item.productName + ": " + prev.quantity + " -> " + item.quantity + " " + item.unit);
      if (prev.rate !== item.rate) notes.push("Rate " + item.productName + ": " + prev.rate + " -> " + item.rate);
    }
  }
  return notes;
}

export async function loadCloudPurchaseOrderRecords(): Promise<CloudPurchaseOrder[]> {
  const rows = await listAllCloudRecords<PurchaseOrder>("purchaseOrders");
  return rows.sort((a, b) => (b.record.createdAt ?? "").localeCompare(a.record.createdAt ?? ""));
}

/** Save a new PO or edit an existing PO using its latest cloud revision. */
export async function saveCloudPurchaseOrder(
  input: Omit<SavePurchaseOrderInput, "id">,
  current?: CloudPurchaseOrder,
): Promise<PurchaseOrder> {
  if (!input.lines.length) throw new Error("Add at least one limestone product line.");
  if (current?.record.status === "cancelled") throw new Error("Cancelled purchase orders cannot be modified.");

  const financialYear = getFinancialYear(input.orderDate);
  const [suppliers, profiles, sequences, sequenceHistory] = await Promise.all([
    listAllCloudRecords<Supplier>("suppliers"),
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
    listAllCloudRecords<CloudSequence>("documentSequences"),
    listAllCloudRecords<DocumentSequenceHistoryEntry>("documentSequenceHistory"),
  ]);
  const supplierRow = suppliers.find((row) => row.record.uid === input.supplierUid);
  if (!supplierRow) throw new Error("Selected supplier / factory was not found in the cloud.");
  const supplier = supplierRow.record;
  const businessProfile = profiles.map((row) => row.record)
    .filter((profile) => profile.isActive)
    .sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
    ?? profiles.map((row) => row.record).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];

  const selectedLocation = input.supplierLocationId
    ? supplier.locations.find((location) => location.id === input.supplierLocationId)
    : supplier.locations.find((location) => location.isDefault);
  if (input.supplierLocationId && !selectedLocation) {
    throw new Error("The selected supplier loading location no longer exists. Refresh and select it again.");
  }
  const loadingLocationSnapshot = selectedLocation
    ? {
        label: selectedLocation.label, line1: selectedLocation.line1, line2: selectedLocation.line2,
        city: selectedLocation.city, district: selectedLocation.district, state: selectedLocation.state,
        stateCode: selectedLocation.stateCode, pinCode: selectedLocation.pinCode,
      }
    : { ...supplier.address };
  const placeOfSupplyStateCode = businessProfile?.address.stateCode || loadingLocationSnapshot.stateCode;
  const isInterState = determineInterState(loadingLocationSnapshot.stateCode, placeOfSupplyStateCode);
  const calculated = calculateOrderTotals({
    lines: input.lines,
    isInterState,
    orderDiscountPercent: input.orderDiscountPercent,
    orderDiscountAmount: input.orderDiscountAmount,
  });
  const now = new Date().toISOString();

  if (current) {
    const existing = current.record;
    const oldMap = new Map(existing.items.map((item) => [item.id, item]));
    const mergedItems = calculated.items.map((item) => {
      const previous = oldMap.get(item.id);
      return {
        ...item,
        dispatchedQuantity: previous?.dispatchedQuantity ?? 0,
        shortQuantity: previous?.shortQuantity ?? 0,
        cancelledQuantity: previous?.cancelledQuantity ?? 0,
      };
    });
    const received = existing.receivedQuantity ?? 0;
    const shortQty = existing.shortQuantity ?? 0;
    const cancelledQty = existing.cancelledQuantity ?? 0;
    const remaining = Math.max(0, roundWeight(calculated.totalQuantity - received - shortQty - cancelledQty));
    const diffNotes = summarizeChanges(existing.items, mergedItems);
    const updated: PurchaseOrder = {
      ...existing,
      updatedAt: now,
      orderDate: input.orderDate,
      expectedLoadingDate: input.expectedLoadingDate || "",
      transactionModel: input.transactionModel,
      supplierUid: supplier.uid,
      supplierLocationId: selectedLocation?.id,
      supplierNameSnapshot: supplier.factoryName,
      supplierGstinSnapshot: supplier.gstin,
      supplierAddressSnapshot: { ...supplier.address },
      loadingLocationSnapshot,
      billToPartyUid: input.billToPartyUid || "",
      shipToPartyUid: input.shipToPartyUid || "",
      linkedSalesOrderUid: input.linkedSalesOrderUid || "",
      placeOfSupplyStateCode,
      isInterState,
      items: mergedItems,
      totalQuantity: calculated.totalQuantity,
      remainingQuantity: remaining,
      subtotal: calculated.subtotal,
      discountTotal: calculated.discountTotal,
      orderDiscountPercent: input.orderDiscountPercent ?? 0,
      orderDiscountAmount: calculated.orderDiscountAmount,
      taxableValue: calculated.taxableValue,
      cgstTotal: calculated.cgstTotal,
      sgstTotal: calculated.sgstTotal,
      igstTotal: calculated.igstTotal,
      roundOff: calculated.roundOff,
      totalAmount: calculated.totalAmount,
      estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
      paymentTermsDays: input.paymentTermsDays ?? supplier.paymentTermsDays,
      notes: (input.notes ?? "").trim(),
    };
    const audit = makeAudit(updated, "update", "Updated PO " + updated.orderNumber + (diffNotes.length ? " (" + diffNotes.join("; ") + ")" : ""));
    await applyCloudBatch([
      { action: "update", table: "purchaseOrders", uid: existing.uid, record: { ...updated }, expectedRevision: current.revision },
      { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
    ]);
    return updated;
  }

  const sequenceKey = "purchase_order::" + financialYear;
  const sequenceRow = sequences.find((row) => row.uid === sequenceKey || row.record.key === sequenceKey);
  const sequence = (sequenceRow?.record.currentValue ?? 0) + 1;
  const config = sequenceRow?.record ?? { ...PURCHASE_ORDER_DEFAULT };
  const orderNumber = formatDocumentNumber({
    prefix: config.prefix,
    financialYear,
    sequence,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
  });
  const order: PurchaseOrder = {
    uid: makeUid("po"),
    createdAt: now,
    updatedAt: now,
    orderNumber,
    financialYear,
    orderDate: input.orderDate,
    expectedLoadingDate: input.expectedLoadingDate || "",
    transactionModel: input.transactionModel,
    supplierUid: supplier.uid,
    supplierLocationId: selectedLocation?.id,
    supplierNameSnapshot: supplier.factoryName,
    supplierGstinSnapshot: supplier.gstin,
    supplierAddressSnapshot: { ...supplier.address },
    loadingLocationSnapshot,
    billToPartyUid: input.billToPartyUid || "",
    shipToPartyUid: input.shipToPartyUid || "",
    linkedSalesOrderUid: input.linkedSalesOrderUid || "",
    businessSnapshot: businessProfile ? createBusinessSnapshot(businessProfile) : undefined,
    placeOfSupplyStateCode,
    isInterState,
    items: calculated.items,
    totalQuantity: calculated.totalQuantity,
    receivedQuantity: 0,
    shortQuantity: 0,
    cancelledQuantity: 0,
    remainingQuantity: calculated.totalQuantity,
    subtotal: calculated.subtotal,
    discountTotal: calculated.discountTotal,
    orderDiscountPercent: input.orderDiscountPercent ?? 0,
    orderDiscountAmount: calculated.orderDiscountAmount,
    taxableValue: calculated.taxableValue,
    cgstTotal: calculated.cgstTotal,
    sgstTotal: calculated.sgstTotal,
    igstTotal: calculated.igstTotal,
    roundOff: calculated.roundOff,
    totalAmount: calculated.totalAmount,
    estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
    paymentTermsDays: input.paymentTermsDays ?? supplier.paymentTermsDays,
    status: input.status ?? "draft",
    paymentStatus: "unpaid",
    notes: (input.notes ?? "").trim(),
  };
  const audit = makeAudit(order, "create", "Created PO " + order.orderNumber + " for " + supplier.factoryName + " (" + order.totalQuantity + " units, Rs." + order.totalAmount + ")");
  const history: DocumentSequenceHistoryEntry = {
    uid: makeUid("seqh"),
    sequenceKey,
    documentType: "purchase_order",
    financialYear,
    sequenceValue: sequence,
    documentNumber: orderNumber,
    entityUid: order.uid,
    event: "allocated",
    note: "Allocated " + orderNumber,
    timestamp: now,
  };
  const sequenceRecord: CloudSequence = {
    uid: sequenceKey,
    key: sequenceKey,
    documentType: "purchase_order",
    financialYear,
    prefix: config.prefix,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
    currentValue: sequence,
    updatedAt: now,
  };
  const operations: CloudBatchOperation[] = [
    { action: "create", table: "purchaseOrders", uid: order.uid, record: { ...order }, expectedRevision: 0 },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ];
  if (sequenceRow) {
    operations.push({
      action: "update", table: "documentSequences", uid: sequenceRow.uid,
      record: { ...sequenceRecord }, expectedRevision: sequenceRow.revision,
    });
  } else {
    operations.push({ action: "create", table: "documentSequences", uid: sequenceKey, record: { ...sequenceRecord }, expectedRevision: 0 });
  }
  await applyCloudBatch(operations);
  return order;
}
