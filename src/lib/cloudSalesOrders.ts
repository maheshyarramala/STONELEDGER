/**
 * Cloud-native sales-order creation and editing.
 * Keeps the existing pricing, GST, commission, margin, party snapshots,
 * fulfilled-quantity preservation, numbering history and audit semantics.
 */
import type { SaveSalesOrderInput } from "../db/orders";
import type {
  AddressBlock,
  AuditLogEntry,
  BusinessProfile,
  Customer,
  DocumentSequence,
  DocumentSequenceHistoryEntry,
  DocumentSequenceType,
  OrderCommissionConfig,
  PurchaseOrder,
  SalesOrder,
  Supplier,
} from "../db/types";
import { createBusinessSnapshot } from "../db/masters";
import {
  calculateCommissionIncome,
  calculateEstimatedMargin,
  calculateOrderTotals,
  determineInterState,
} from "./pricing";
import {
  formatDocumentNumber,
  getFinancialYear,
  roundCurrency,
  roundWeight,
} from "./format";
import {
  applyCloudBatch,
  listAllCloudRecords,
  type CloudBatchOperation,
  type CloudRecord,
} from "./cloudData";

type CloudSalesOrder = CloudRecord<SalesOrder>;
type CloudSequence = DocumentSequence & { uid: string };

const SALES_ORDER_DEFAULT = {
  prefix: "SL-SO",
  padding: 4,
  includeFY: true,
  separator: "/",
};

function makeUid(prefix: string): string {
  return prefix + "_" + crypto.randomUUID().replace(/-/g, "");
}

function makeAudit(
  order: SalesOrder,
  action: AuditLogEntry["action"],
  summary: string,
): AuditLogEntry {
  return {
    uid: makeUid("audit"),
    timestamp: new Date().toISOString(),
    entityType: "salesOrder",
    entityUid: order.uid,
    action,
    summary,
  };
}

function summarizeLineChanges(
  oldItems: SalesOrder["items"],
  newItems: SalesOrder["items"],
): string[] {
  const notes: string[] = [];
  const oldMap = new Map(oldItems.map((item) => [item.id, item]));
  for (const item of newItems) {
    const previous = oldMap.get(item.id);
    if (!previous) {
      notes.push("Added " + item.productName + " (" + item.quantity + " " + item.unit + ")");
    } else {
      if (previous.quantity !== item.quantity) {
        notes.push("Qty " + item.productName + ": " + previous.quantity + " -> " + item.quantity + " " + item.unit);
      }
      if (previous.rate !== item.rate) {
        notes.push("Rate " + item.productName + ": " + previous.rate + " -> " + item.rate);
      }
    }
  }
  return notes;
}

function snapshotAddress(address: AddressBlock): AddressBlock {
  return { ...address };
}

export async function loadCloudSalesOrderRecords(): Promise<CloudSalesOrder[]> {
  const rows = await listAllCloudRecords<SalesOrder>("salesOrders");
  return rows.sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt));
}

/** Save a new SO or edit an existing SO using its latest cloud revision. */
export async function saveCloudSalesOrder(
  input: Omit<SaveSalesOrderInput, "id">,
  current?: CloudSalesOrder,
): Promise<SalesOrder> {
  if (!input.lines.length) throw new Error("Add at least one limestone product line.");
  if (current?.record.status === "cancelled") {
    throw new Error("Cancelled sales orders cannot be modified.");
  }

  const financialYear = getFinancialYear(input.orderDate);
  const [customers, suppliers, profiles, purchaseOrders, sequences] = await Promise.all([
    listAllCloudRecords<Customer>("customers"),
    listAllCloudRecords<Supplier>("suppliers"),
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
    listAllCloudRecords<PurchaseOrder>("purchaseOrders"),
    listAllCloudRecords<CloudSequence>("documentSequences"),
  ]);

  const customer = customers.find((row) => row.record.uid === input.customerUid)?.record;
  if (!customer) throw new Error("Selected customer was not found in the cloud.");
  const billingParty = input.billingPartyUid && input.billingPartyUid !== customer.uid
    ? customers.find((row) => row.record.uid === input.billingPartyUid)?.record ?? customer
    : customer;
  const shipToParty = input.shipToPartyUid && input.shipToPartyUid !== customer.uid
    ? customers.find((row) => row.record.uid === input.shipToPartyUid)?.record ?? customer
    : customer;
  const selectedDelivery = input.deliveryLocationId
    ? shipToParty.deliveryAddresses.find((location) => location.id === input.deliveryLocationId)
    : shipToParty.deliveryAddresses.find((location) => location.isDefault);
  if (input.deliveryLocationId && !selectedDelivery) {
    throw new Error("The selected delivery location no longer exists. Refresh and select it again.");
  }
  const deliveryAddressSnapshot: AddressBlock = selectedDelivery
    ? {
        label: selectedDelivery.label,
        line1: selectedDelivery.line1,
        line2: selectedDelivery.line2,
        city: selectedDelivery.city,
        district: selectedDelivery.district,
        state: selectedDelivery.state,
        stateCode: selectedDelivery.stateCode,
        pinCode: selectedDelivery.pinCode,
      }
    : snapshotAddress(shipToParty.billingAddress);

  const supplier = input.supplierUid
    ? suppliers.find((row) => row.record.uid === input.supplierUid)?.record
    : undefined;
  if (input.supplierUid && !supplier) {
    throw new Error("The selected factory / principal was not found in the cloud.");
  }

  const businessProfile = profiles.map((row) => row.record)
    .filter((profile) => profile.isActive)
    .sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
    ?? profiles.map((row) => row.record).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];

  const posRule = businessProfile?.defaultPlaceOfSupplyRule ?? "delivery_location";
  const placeOfSupplyStateCode = posRule === "customer_billing"
    ? billingParty.billingAddress.stateCode
    : deliveryAddressSnapshot.stateCode;
  const businessStateCode = businessProfile?.address.stateCode || billingParty.billingAddress.stateCode;
  const isInterState = determineInterState(businessStateCode, placeOfSupplyStateCode);
  const calculated = calculateOrderTotals({
    lines: input.lines,
    isInterState,
    orderDiscountPercent: input.orderDiscountPercent,
    orderDiscountAmount: input.orderDiscountAmount,
  });

  let commissionConfig: OrderCommissionConfig | undefined;
  let commissionAmount = 0;
  if (input.transactionModel === "commission_agency" && input.commissionConfig) {
    commissionAmount = calculateCommissionIncome({
      mode: input.commissionConfig.mode,
      rate: input.commissionConfig.rate,
      quantity: calculated.normalizedTotalMT ?? calculated.totalQuantity,
      taxableValue: calculated.taxableValue,
    });
    commissionConfig = {
      ...input.commissionConfig,
      calculatedCommission: commissionAmount,
    };
  }

  let linkedPoCost = roundCurrency(input.estimatedPurchaseCost ?? 0);
  if (input.linkedPurchaseOrderUid && !linkedPoCost) {
    const linkedPo = purchaseOrders.find((row) => row.record.uid === input.linkedPurchaseOrderUid)?.record;
    if (linkedPo) linkedPoCost = linkedPo.taxableValue;
  }
  const marginSummary = calculateEstimatedMargin({
    transactionModel: input.transactionModel,
    salesTaxableValue: calculated.taxableValue,
    purchaseTaxableCost: linkedPoCost,
    commissionIncome: commissionAmount,
    allocatedExpenses: input.estimatedAllocatedExpenses ?? 0,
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
    const dispatched = existing.dispatchedQuantity ?? 0;
    const shortQty = existing.shortQuantity ?? 0;
    const cancelledQty = existing.cancelledQuantity ?? 0;
    const remaining = Math.max(
      0,
      roundWeight(calculated.totalQuantity - dispatched - shortQty - cancelledQty),
    );
    const changes = summarizeLineChanges(existing.items, mergedItems);
    const updated: SalesOrder = {
      ...existing,
      updatedAt: now,
      orderDate: input.orderDate,
      expectedDeliveryDate: input.expectedDeliveryDate || "",
      transactionModel: input.transactionModel,
      customerUid: customer.uid,
      customerNameSnapshot: customer.legalName,
      customerGstinSnapshot: customer.gstin,
      billingPartyUid: billingParty.uid,
      billingPartyNameSnapshot: billingParty.legalName,
      billingAddressSnapshot: snapshotAddress(billingParty.billingAddress),
      shipToPartyUid: shipToParty.uid,
      shipToNameSnapshot: shipToParty.legalName,
      deliveryLocationId: selectedDelivery?.id,
      deliveryAddressSnapshot,
      supplierUid: supplier?.uid,
      supplierNameSnapshot: supplier?.factoryName,
      linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || "",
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
      commissionAmount,
      commissionConfig,
      estimatedPurchaseCost: linkedPoCost,
      estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
      estimatedMargin: marginSummary.estimatedMargin,
      paymentTermsDays: input.paymentTermsDays ?? customer.paymentTermsDays,
      notes: (input.notes ?? "").trim(),
      specialInstructions: (input.specialInstructions ?? "").trim(),
    };
    const audit = makeAudit(
      updated,
      "update",
      "Updated SO " + updated.orderNumber + (changes.length ? " (" + changes.join("; ") + ")" : ""),
    );
    await applyCloudBatch([
      {
        action: "update",
        table: "salesOrders",
        uid: existing.uid,
        record: { ...updated },
        expectedRevision: current.revision,
      },
      { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
    ]);
    return updated;
  }

  const sequenceKey = "sales_order::" + financialYear;
  const sequenceRow = sequences.find((row) => row.uid === sequenceKey || row.record.key === sequenceKey);
  const sequence = (sequenceRow?.record.currentValue ?? 0) + 1;
  const config = sequenceRow?.record ?? { ...SALES_ORDER_DEFAULT };
  const orderNumber = formatDocumentNumber({
    prefix: config.prefix,
    financialYear,
    sequence,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
  });
  const order: SalesOrder = {
    uid: makeUid("so"),
    createdAt: now,
    updatedAt: now,
    orderNumber,
    financialYear,
    orderDate: input.orderDate,
    expectedDeliveryDate: input.expectedDeliveryDate || "",
    transactionModel: input.transactionModel,
    customerUid: customer.uid,
    customerNameSnapshot: customer.legalName,
    customerGstinSnapshot: customer.gstin,
    billingPartyUid: billingParty.uid,
    billingPartyNameSnapshot: billingParty.legalName,
    billingAddressSnapshot: snapshotAddress(billingParty.billingAddress),
    shipToPartyUid: shipToParty.uid,
    shipToNameSnapshot: shipToParty.legalName,
    deliveryLocationId: selectedDelivery?.id,
    deliveryAddressSnapshot,
    supplierUid: supplier?.uid,
    supplierNameSnapshot: supplier?.factoryName,
    linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || "",
    businessSnapshot: businessProfile ? createBusinessSnapshot(businessProfile) : undefined,
    placeOfSupplyStateCode,
    isInterState,
    items: calculated.items,
    totalQuantity: calculated.totalQuantity,
    dispatchedQuantity: 0,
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
    commissionAmount,
    commissionConfig,
    estimatedPurchaseCost: linkedPoCost,
    estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
    estimatedMargin: marginSummary.estimatedMargin,
    paymentTermsDays: input.paymentTermsDays ?? customer.paymentTermsDays,
    status: input.status ?? "draft",
    paymentStatus: "unpaid",
    notes: (input.notes ?? "").trim(),
    specialInstructions: (input.specialInstructions ?? "").trim(),
  };
  const audit = makeAudit(
    order,
    "create",
    "Created SO " + order.orderNumber + " (" + order.transactionModel + ") for " +
      customer.legalName + " (" + order.totalQuantity + " units, Rs." + order.totalAmount + ")",
  );
  const history: DocumentSequenceHistoryEntry = {
    uid: makeUid("seqh"),
    sequenceKey,
    documentType: "sales_order" as DocumentSequenceType,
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
    documentType: "sales_order",
    financialYear,
    prefix: config.prefix,
    padding: config.padding,
    includeFY: config.includeFY,
    separator: config.separator,
    currentValue: sequence,
    updatedAt: now,
  };
  const operations: CloudBatchOperation[] = [
    { action: "create", table: "salesOrders", uid: order.uid, record: { ...order }, expectedRevision: 0 },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ];
  if (sequenceRow) {
    operations.push({
      action: "update",
      table: "documentSequences",
      uid: sequenceRow.uid,
      record: { ...sequenceRecord },
      expectedRevision: sequenceRow.revision,
    });
  } else {
    operations.push({
      action: "create",
      table: "documentSequences",
      uid: sequenceKey,
      record: { ...sequenceRecord },
      expectedRevision: 0,
    });
  }
  await applyCloudBatch(operations);
  return order;
}
