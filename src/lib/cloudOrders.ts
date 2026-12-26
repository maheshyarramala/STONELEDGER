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
