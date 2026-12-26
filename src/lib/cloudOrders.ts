/**
 * Cloud order repository.
 *
 * Reads preserve the D1 revision alongside each order. Mutations are deliberately
 * revision-guarded and committed with their audit entry in one D1 batch.
 * Order creation/editing and fulfilment calculations are migrated separately;
 * do not use Dexie order writers from a cloud-backed screen.
 */
import type {
  AuditLogEntry,
  OrderFulfillment,
  OrderStatus,
  PurchaseOrder,
  SalesOrder,
} from "../db/types";
import {
  applyCloudBatch,
  listAllCloudRecords,
  type CloudRecord,
} from "./cloudData";

export type CloudPurchaseOrder = CloudRecord<PurchaseOrder>;
export type CloudSalesOrder = CloudRecord<SalesOrder>;

export async function loadCloudPurchaseOrders(): Promise<CloudPurchaseOrder[]> {
  const rows = await listAllCloudRecords<PurchaseOrder>("purchaseOrders");
  return rows.sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt));
}

export async function loadCloudSalesOrders(): Promise<CloudSalesOrder[]> {
  const rows = await listAllCloudRecords<SalesOrder>("salesOrders");
  return rows.sort((a, b) => b.record.createdAt.localeCompare(a.record.createdAt));
}

export async function loadCloudOrderFulfillments(orderUid: string): Promise<OrderFulfillment[]> {
  if (!orderUid) return [];
  const rows = await listAllCloudRecords<OrderFulfillment>("orderFulfillments");
  return rows
    .map((row) => row.record)
    .filter((row) => row.orderUid === orderUid)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function loadCloudOrderAudit(orderUid: string): Promise<AuditLogEntry[]> {
  if (!orderUid) return [];
  const rows = await listAllCloudRecords<AuditLogEntry>("auditLogs");
  return rows
    .map((row) => row.record)
    .filter((row) => row.entityUid === orderUid)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function makeAudit(
  entityType: "purchaseOrder" | "salesOrder",
  entityUid: string,
  action: AuditLogEntry["action"],
  summary: string,
): AuditLogEntry {
  const now = new Date().toISOString();
  return {
    uid: "audit_" + crypto.randomUUID().replace(/-/g, ""),
    timestamp: now,
    entityType,
    entityUid,
    action,
    summary,
  };
}

export async function changeCloudPurchaseOrderStatus(
  current: CloudPurchaseOrder,
  status: Extract<OrderStatus, "confirmed" | "cancelled">,
  reason?: string,
): Promise<PurchaseOrder> {
  const order = current.record;
  if (order.status === "cancelled") throw new Error("Order is already cancelled.");
  if (status === "cancelled" && order.receivedQuantity > 0 && (!reason || reason.trim().length < 5)) {
    throw new Error("Provide a cancellation reason (at least 5 characters) when cancelling a partially received order.");
  }
  const now = new Date().toISOString();
  const updated: PurchaseOrder = {
    ...order,
    status,
    updatedAt: now,
    cancelledAt: status === "cancelled" ? now : order.cancelledAt,
    cancellationReason: status === "cancelled" ? reason?.trim() || "Cancelled by user" : order.cancellationReason,
  };
  const audit = makeAudit(
    "purchaseOrder",
    order.uid,
    status === "cancelled" ? "cancel" : "finalize",
    status === "cancelled"
      ? "Cancelled PO " + order.orderNumber + ": " + updated.cancellationReason
      : "Confirmed PO " + order.orderNumber,
  );
  await applyCloudBatch([
    { action: "update", table: "purchaseOrders", uid: order.uid, record: { ...updated }, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ]);
  return updated;
}

export async function changeCloudSalesOrderStatus(
  current: CloudSalesOrder,
  status: Extract<OrderStatus, "confirmed" | "cancelled">,
  reason?: string,
): Promise<SalesOrder> {
  const order = current.record;
  if (order.status === "cancelled") throw new Error("Order is already cancelled.");
  if (status === "cancelled" && order.dispatchedQuantity > 0 && (!reason || reason.trim().length < 5)) {
    throw new Error("Provide a cancellation reason (at least 5 characters) when cancelling a partially delivered order.");
  }
  const now = new Date().toISOString();
  const updated: SalesOrder = {
    ...order,
    status,
    updatedAt: now,
    cancelledAt: status === "cancelled" ? now : order.cancelledAt,
    cancellationReason: status === "cancelled" ? reason?.trim() || "Cancelled by user" : order.cancellationReason,
  };
  const audit = makeAudit(
    "salesOrder",
    order.uid,
    status === "cancelled" ? "cancel" : "finalize",
    status === "cancelled"
      ? "Cancelled SO " + order.orderNumber + ": " + updated.cancellationReason
      : "Confirmed SO " + order.orderNumber,
  );
  await applyCloudBatch([
    { action: "update", table: "salesOrders", uid: order.uid, record: { ...updated }, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ]);
  return updated;
}

export async function deleteCloudPurchaseOrder(current: CloudPurchaseOrder): Promise<void> {
  const order = current.record;
  if (order.status !== "draft") {
    throw new Error("Only draft purchase orders can be deleted; cancel a confirmed order instead.");
  }
  const [fulfillments, invoices] = await Promise.all([
    listAllCloudRecords<OrderFulfillment>("orderFulfillments"),
    listAllCloudRecords<{ uid: string; purchaseOrderUid?: string }>("purchaseInvoices"),
  ]);
  if (fulfillments.some((row) => row.record.orderUid === order.uid) ||
      invoices.some((row) => row.record.purchaseOrderUid === order.uid)) {
    throw new Error("This purchase order has receipts or purchase bills and cannot be deleted; cancel it instead.");
  }
  const audit = makeAudit("purchaseOrder", order.uid, "delete", "Deleted draft PO " + order.orderNumber);
  await applyCloudBatch([
    { action: "delete", table: "purchaseOrders", uid: order.uid, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ]);
}

export async function deleteCloudSalesOrder(current: CloudSalesOrder): Promise<void> {
  const order = current.record;
  if (order.status !== "draft") {
    throw new Error("Only draft sales orders can be deleted; cancel a confirmed order instead.");
  }
  const [fulfillments, invoices] = await Promise.all([
    listAllCloudRecords<OrderFulfillment>("orderFulfillments"),
    listAllCloudRecords<{ uid: string; salesOrderUid?: string }>("salesInvoices"),
  ]);
  if (fulfillments.some((row) => row.record.orderUid === order.uid) ||
      invoices.some((row) => row.record.salesOrderUid === order.uid)) {
    throw new Error("This sales order has deliveries or invoices and cannot be deleted; cancel it instead.");
  }
  const audit = makeAudit("salesOrder", order.uid, "delete", "Deleted draft SO " + order.orderNumber);
  await applyCloudBatch([
    { action: "delete", table: "salesOrders", uid: order.uid, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: audit.uid, record: { ...audit }, expectedRevision: 0 },
  ]);
}


import { roundWeight } from "./format";
import {
  normalizeToMT,
  validateAllocationAgainstRemaining,
} from "./quantity";
import type { RecordFulfillmentInput } from "../db/orders";
import type { OrderFulfillmentLineAllocation } from "../db/types";

type FulfillableOrder = PurchaseOrder | SalesOrder;

/**
 * Records a partial receipt/delivery and updates its order in one optimistic,
 * idempotent D1 batch. The caller must pass the latest CloudRecord revision.
 * The database unique index on orderFulfillments.idempotencyKey is the final
 * cross-device duplicate-submission guard.
 */
async function recordCloudFulfillment<T extends FulfillableOrder>(
  current: CloudRecord<T>,
  input: RecordFulfillmentInput,
  orderType: "purchase" | "sales",
): Promise<{ order: T; fulfillment: OrderFulfillment }> {
  const order = current.record;
  if (!input.orderUid || input.orderUid !== order.uid) {
    throw new Error("The fulfillment does not match the selected order.");
  }
  if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8 || input.idempotencyKey.length > 128) {
    throw new Error("A valid unique submission key is required. Reopen the receipt/delivery form and retry.");
  }
  if (!input.eventDate) throw new Error("Enter the receipt/delivery date.");
  if (order.status === "cancelled") {
    throw new Error("Cannot record fulfillment against a cancelled order.");
  }

  const activeAllocs = input.lineAllocations.filter(
    (allocation) =>
      (allocation.quantity || 0) > 0 ||
      (allocation.shortQuantity || 0) > 0 ||
      (allocation.cancelledQuantity || 0) > 0,
  );
  if (activeAllocs.length === 0) {
    throw new Error(orderType === "purchase"
      ? "Enter a receipt quantity greater than zero for at least one line."
      : "Enter a delivery quantity greater than zero for at least one line.");
  }

  let anyOverrideUsed = false;
  const recordedAllocations: OrderFulfillmentLineAllocation[] = [];
  const updatedItems = order.items.map((item) => ({ ...item }));

  for (const allocation of activeAllocs) {
    if (![allocation.quantity, allocation.shortQuantity ?? 0, allocation.cancelledQuantity ?? 0]
      .every((value) => Number.isFinite(value) && value >= 0)) {
      throw new Error("Fulfillment quantities must be valid non-negative numbers.");
    }
    const line = updatedItems.find((item) => item.id === allocation.lineItemId);
    if (!line) throw new Error("An order line in this fulfillment could not be found.");

    const lineRemaining = Math.max(
      0,
      roundWeight(
        line.quantity -
          ((line.dispatchedQuantity ?? 0) +
            (line.shortQuantity ?? 0) +
            (line.cancelledQuantity ?? 0)),
      ),
    );
    const check = validateAllocationAgainstRemaining({
      remaining: lineRemaining,
      requestedFulfilled: allocation.quantity,
      requestedShort: allocation.shortQuantity,
      requestedCancelled: allocation.cancelledQuantity,
      overrideAuthorized: input.overrideAuthorized,
      overrideReason: input.overrideReason,
    });
    if (!check.ok) throw new Error(line.productName + ": " + check.error);
    if (check.wouldOverAllocate) anyOverrideUsed = true;

    line.dispatchedQuantity = roundWeight((line.dispatchedQuantity ?? 0) + allocation.quantity);
    line.shortQuantity = roundWeight((line.shortQuantity ?? 0) + (allocation.shortQuantity ?? 0));
    line.cancelledQuantity = roundWeight(
      (line.cancelledQuantity ?? 0) + (allocation.cancelledQuantity ?? 0),
    );
    recordedAllocations.push({
      lineItemId: line.id,
      productUid: line.productUid,
      productName: line.productName,
      unit: line.unit,
      quantity: roundWeight(allocation.quantity),
      shortQuantity: roundWeight(allocation.shortQuantity ?? 0),
      cancelledQuantity: roundWeight(allocation.cancelledQuantity ?? 0),
    });
  }

  const fulfilledQuantity = roundWeight(
    updatedItems.reduce((sum, item) => sum + (item.dispatchedQuantity ?? 0), 0),
  );
  const shortQuantity = roundWeight(
    updatedItems.reduce((sum, item) => sum + (item.shortQuantity ?? 0), 0),
  );
  const cancelledQuantity = roundWeight(
    updatedItems.reduce((sum, item) => sum + (item.cancelledQuantity ?? 0), 0),
  );
  const remainingQuantity = Math.max(
    0,
    roundWeight(order.totalQuantity - fulfilledQuantity - shortQuantity - cancelledQuantity),
  );
  const nextStatus: OrderStatus =
    remainingQuantity <= 0.0005 ? "fulfilled" : "partially_fulfilled";

  const eventTotalQty = roundWeight(recordedAllocations.reduce((sum, item) => sum + item.quantity, 0));
  const eventShortQty = roundWeight(recordedAllocations.reduce((sum, item) => sum + item.shortQuantity, 0));
  const eventCancelledQty = roundWeight(
    recordedAllocations.reduce((sum, item) => sum + item.cancelledQuantity, 0),
  );
  const primaryUnit = recordedAllocations[0]?.unit ?? "MT";
  const allSameUnit = recordedAllocations.every((item) => item.unit === primaryUnit);
  const mtValues = recordedAllocations.map((allocation) => {
    const line = updatedItems.find((item) => item.id === allocation.lineItemId);
    return normalizeToMT(allocation.quantity, allocation.unit, line?.unitConversionFactorToMT);
  });
  const normalizedMT = mtValues.every((value) => value !== null)
    ? roundWeight(mtValues.reduce((sum, value) => sum + (value ?? 0), 0))
    : null;

  const now = new Date().toISOString();
  const eventPrefix = orderType === "purchase" ? "RCPT" : "DLV";
  const fulfillment: OrderFulfillment = {
    uid: (orderType === "purchase" ? "rcpt_" : "dlv_") + crypto.randomUUID().replace(/-/g, ""),
    createdAt: now,
    updatedAt: now,
    orderType,
    orderUid: order.uid,
    orderNumber: order.orderNumber,
    idempotencyKey: input.idempotencyKey.trim(),
    eventType: orderType === "purchase" ? "receipt" : "delivery",
    eventDate: input.eventDate,
    referenceNumber: input.referenceNumber.trim() ||
      eventPrefix + "-" + Date.now().toString(36).toUpperCase(),
    vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
    transporterName: input.transporterName?.trim() ?? "",
    driverName: input.driverName?.trim() ?? "",
    totalQuantity: eventTotalQty,
    shortQuantity: eventShortQty,
    cancelledQuantity: eventCancelledQty,
    unit: allSameUnit ? primaryUnit : "MIXED",
    normalizedMT,
    overrideAuthorized: anyOverrideUsed,
    overrideReason: anyOverrideUsed ? input.overrideReason?.trim() : undefined,
    lineAllocations: recordedAllocations,
    notes: (input.notes ?? "").trim(),
  };

  const updatedOrder = {
    ...order,
    updatedAt: now,
    items: updatedItems,
    ...(orderType === "purchase"
      ? { receivedQuantity: fulfilledQuantity }
      : { dispatchedQuantity: fulfilledQuantity }),
    shortQuantity,
    cancelledQuantity,
    remainingQuantity,
    status: nextStatus,
  } as T;

  const audit = makeAudit(
    orderType === "purchase" ? "purchaseOrder" : "salesOrder",
    order.uid,
    "update",
    "Recorded " + (orderType === "purchase" ? "receipt " : "delivery ") +
      fulfillment.referenceNumber + " for " + order.orderNumber +
      ": " + eventTotalQty + " " + fulfillment.unit +
      " (remaining: " + remainingQuantity + ")" +
      (anyOverrideUsed ? " [OVERRIDE: " + (fulfillment.overrideReason ?? "") + "]" : ""),
  );

  await applyCloudBatch([
    {
      action: "update",
      table: orderType === "purchase" ? "purchaseOrders" : "salesOrders",
      uid: order.uid,
      record: { ...updatedOrder },
      expectedRevision: current.revision,
    },
    {
      action: "create",
      table: "orderFulfillments",
      uid: fulfillment.uid,
      record: { ...fulfillment },
      expectedRevision: 0,
    },
    {
      action: "create",
      table: "auditLogs",
      uid: audit.uid,
      record: { ...audit },
      expectedRevision: 0,
    },
  ]);
  return { order: updatedOrder, fulfillment };
}

export function recordCloudPurchaseReceipt(
  current: CloudPurchaseOrder,
  input: RecordFulfillmentInput,
): Promise<{ order: PurchaseOrder; fulfillment: OrderFulfillment }> {
  return recordCloudFulfillment(current, input, "purchase");
}

export function recordCloudSalesDelivery(
  current: CloudSalesOrder,
  input: RecordFulfillmentInput,
): Promise<{ order: SalesOrder; fulfillment: OrderFulfillment }> {
  return recordCloudFulfillment(current, input, "sales");
}
