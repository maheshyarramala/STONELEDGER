/**
 * Cloud trip repository. Trip creation, numbering, relations and audit are committed
 * together; revisions prevent stale cross-device updates.
 */
import type {
  AuditLogEntry, DocumentRelation, DocumentSequence, DocumentSequenceHistoryEntry, Dispatch, Weighment, LorryHireRecord, EwayBillRecord, OrderFulfillment, OrderFulfillmentLineAllocation,
  Driver, PurchaseOrder, SalesOrder, Transporter, Trip, TripStatus, Vehicle,
} from "../db/types";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";
import { formatDocumentNumber, getFinancialYear, roundCurrency, roundWeight } from "./format";
import { normalizeToMT, validateAllocationAgainstRemaining } from "./quantity";
import { canTransitionTripStatus } from "./transport";

export type CloudTrip = CloudRecord<Trip>;
type SequenceRow = CloudRecord<DocumentSequence>;

const uid = (prefix: string) => prefix + "_" + crypto.randomUUID().replace(/-/g, "");
const audit = (entityUid: string, action: AuditLogEntry["action"], summary: string): AuditLogEntry => ({
  uid: uid("audit"), timestamp: new Date().toISOString(), entityType: "trip", entityUid, action, summary,
});

export async function loadCloudTrips(): Promise<CloudTrip[]> {
  const rows = await listAllCloudRecords<Trip>("trips");
  return rows.sort((a,b) => b.record.loadingDate.localeCompare(a.record.loadingDate));
}

export interface CreateCloudTripInput {
  loadingDate: string;
  transactionModel: Trip["transactionModel"];
  purchaseOrderUid?: string;
  salesOrderUid?: string;
  vehicleUid?: string;
  vehicleNumberFallback?: string;
  transporterUid?: string;
  driverUid?: string;
  driverNameFallback?: string;
  driverMobileFallback?: string;
  loadingLocation?: string;
  deliveryLocation?: string;
  expectedQuantity?: number;
  loadedQuantity?: number;
  estimatedFreight?: number;
  freightAmount?: number;
  notes?: string;
  unit?: string;
}

export async function createCloudTrip(input: CreateCloudTripInput): Promise<Trip> {
  if (!input.loadingDate) throw new Error("Enter the trip loading date.");
  const [pos,sos,vehicles,drivers,transporters,sequences] = await Promise.all([
    listAllCloudRecords<PurchaseOrder>("purchaseOrders"),
    listAllCloudRecords<SalesOrder>("salesOrders"),
    listAllCloudRecords<Vehicle>("vehicles"),
    listAllCloudRecords<Driver>("drivers"),
    listAllCloudRecords<Transporter>("transporters"),
    listAllCloudRecords<DocumentSequence>("documentSequences"),
  ]);
  const po = pos.find(x => x.uid === input.purchaseOrderUid)?.record;
  const so = sos.find(x => x.uid === input.salesOrderUid)?.record;
  const vehicle = vehicles.find(x => x.uid === input.vehicleUid)?.record;
  const driver = drivers.find(x => x.uid === input.driverUid)?.record;
  const transporter = transporters.find(x => x.uid === input.transporterUid)?.record;
  const vehicleNumber = vehicle?.registrationNumber || (input.vehicleNumberFallback ?? "").trim().toUpperCase();
  if (!vehicleNumber) throw new Error("Select a vehicle or enter a vehicle registration number.");
  if (input.purchaseOrderUid && !po) throw new Error("Selected purchase order was not found in the cloud.");
  if (input.salesOrderUid && !so) throw new Error("Selected sales order was not found in the cloud.");
  const financialYear = getFinancialYear(input.loadingDate);
  const sequenceKey = "trip_sheet::" + financialYear;
  const currentSequence = sequences.find(x => x.uid === sequenceKey || x.record.key === sequenceKey);
  const config = currentSequence?.record ?? { prefix:"SL-TRP", padding:4, includeFY:true, separator:"/" };
  const sequenceValue = (currentSequence?.record.currentValue ?? 0) + 1;
  const tripNumber = formatDocumentNumber({
    prefix:config.prefix, financialYear, sequence:sequenceValue,
    padding:config.padding, includeFY:config.includeFY, separator:config.separator,
  });
  const now = new Date().toISOString();
  const freight = roundCurrency(Math.max(0,input.freightAmount ?? input.estimatedFreight ?? 0));
  const loaded = roundWeight(Math.max(0,input.loadedQuantity ?? 0));
  const expected = roundWeight(Math.max(0,input.expectedQuantity ?? loaded));
  const loadingExpenses = 0, unloadingExpenses = 0, waitingCharges = 0, otherExpenses = 0;
  const record: Trip = {
    uid:uid("trp"), createdAt:now, updatedAt:now, tripNumber, financialYear,
    loadingDate:input.loadingDate, plannedLoadingDate:input.loadingDate,
    plannedDeliveryDate:"", transactionModel:input.transactionModel,
    purchaseOrderUid:po?.uid ?? "", purchaseOrderNumber:po?.orderNumber ?? "",
    salesOrderUid:so?.uid ?? "", salesOrderNumber:so?.orderNumber ?? "",
    supplierUid:po?.supplierUid || so?.supplierUid || "",
    supplierNameSnapshot:po?.supplierNameSnapshot || so?.supplierNameSnapshot || "",
    customerUid:so?.customerUid || "", customerNameSnapshot:so?.customerNameSnapshot || "",
    billToPartyUid:so?.billingPartyUid || "", billToNameSnapshot:so?.billingPartyNameSnapshot || so?.customerNameSnapshot || "",
    shipToPartyUid:so?.shipToPartyUid || "", shipToNameSnapshot:so?.shipToNameSnapshot || so?.customerNameSnapshot || "",
    loadingLocation:(input.loadingLocation ?? "").trim() || (po?.loadingLocationSnapshot ? po.loadingLocationSnapshot.city + ", " + po.loadingLocationSnapshot.state : ""),
    deliveryLocation:(input.deliveryLocation ?? "").trim() || (so?.deliveryAddressSnapshot ? so.deliveryAddressSnapshot.city + ", " + so.deliveryAddressSnapshot.state : ""),
    vehicleUid:vehicle?.uid ?? "", vehicleNumberSnapshot:vehicleNumber,
    driverUid:driver?.uid ?? "", driverNameSnapshot:driver?.name || (input.driverNameFallback ?? "").trim(),
    driverMobileSnapshot:driver?.mobile || (input.driverMobileFallback ?? "").trim(),
    transporterUid:transporter?.uid ?? "", transporterNameSnapshot:transporter?.name || "",
    unit:input.unit ?? "MT", expectedQuantity:expected, loadedQuantity:loaded,
    deliveredQuantity:0, shortQuantity:0, excessQuantity:0,
    loadingWeightMT:loaded, emptyWeightMT:0, grossWeightMT:0, netWeightMT:loaded,
    estimatedFreight:roundCurrency(Math.max(0,input.estimatedFreight ?? freight)),
    freightAmount:freight, loadingExpenses, unloadingExpenses, waitingCharges, otherExpenses,
    totalTripExpenses:roundCurrency(freight + loadingExpenses + unloadingExpenses + waitingCharges + otherExpenses),
    idempotencyKey:uid("trip_idem"), status:vehicle ? "assigned" : "planned",
    statusHistory:[{fromStatus:"created",toStatus:vehicle ? "assigned" : "planned",timestamp:now,note:"Trip created"}],
    notes:(input.notes ?? "").trim(),
  };
  const sequence: DocumentSequence = {
    ...(currentSequence?.record ?? {} as DocumentSequence),
    key:sequenceKey, documentType:"trip_sheet", financialYear,
    prefix:config.prefix, padding:config.padding, includeFY:config.includeFY,
    separator:config.separator, currentValue:sequenceValue, updatedAt:now,
  };
  const history: DocumentSequenceHistoryEntry = {
    uid:uid("seqh"), sequenceKey, documentType:"trip_sheet", financialYear,
    sequenceValue, documentNumber:tripNumber, entityUid:record.uid,
    event:"allocated", note:"Allocated " + tripNumber, timestamp:now,
  };
  const relations: DocumentRelation[] = [];
  if (po) relations.push({uid:uid("rel"),sourceType:"purchase_order",sourceUid:po.uid,sourceNumber:po.orderNumber,targetType:"trip",targetUid:record.uid,targetNumber:tripNumber,relationType:"order_to_trip",createdAt:now});
  if (so) relations.push({uid:uid("rel"),sourceType:"sales_order",sourceUid:so.uid,sourceNumber:so.orderNumber,targetType:"trip",targetUid:record.uid,targetNumber:tripNumber,relationType:"order_to_trip",createdAt:now});
  const log = audit(record.uid,"create","Created Trip " + tripNumber + " (" + vehicleNumber + ")");
  const ops: CloudBatchOperation[] = [
    {action:"create" as const,table:"trips" as const,uid:record.uid,record:{...record},expectedRevision:0 as const},
    {action:"create" as const,table:"documentSequenceHistory" as const,uid:history.uid,record:{...history},expectedRevision:0 as const},
    {action:"create" as const,table:"auditLogs" as const,uid:log.uid,record:{...log},expectedRevision:0 as const},
    ...relations.map(rel => ({action:"create" as const,table:"documentRelations" as const,uid:rel.uid,record:{...rel},expectedRevision:0 as const})),
  ];
  if (currentSequence) ops.push({action:"update" as const,table:"documentSequences" as const,uid:currentSequence.uid,record:{...sequence,uid:sequenceKey},expectedRevision:currentSequence.revision});
  else ops.push({action:"create" as const,table:"documentSequences" as const,uid:sequenceKey,record:{...sequence,uid:sequenceKey},expectedRevision:0});
  await applyCloudBatch(ops);
  return record;
}

export async function transitionCloudTrip(
  current: CloudTrip, nextStatus: TripStatus, note?: string,
): Promise<Trip> {
  const trip = current.record;
  if (!canTransitionTripStatus(trip.status,nextStatus)) {
    throw new Error('Invalid trip status transition: "' + trip.status + '" → "' + nextStatus + '".');
  }
  if (nextStatus === "cancelled" && (!note || note.trim().length < 5)) {
    throw new Error("Provide a cancellation reason (minimum 5 characters).");
  }
  const now = new Date().toISOString();
  const updated: Trip = {
    ...trip, status:nextStatus, updatedAt:now,
    actualLoadingDate:nextStatus === "loaded" || nextStatus === "in_transit" ? trip.actualLoadingDate || now.slice(0,10) : trip.actualLoadingDate,
    actualDeliveryDate:nextStatus === "delivered" || nextStatus === "completed" ? trip.actualDeliveryDate || now.slice(0,10) : trip.actualDeliveryDate,
    cancellationReason:nextStatus === "cancelled" ? note?.trim() : trip.cancellationReason,
    statusHistory:[...(trip.statusHistory ?? []),{fromStatus:trip.status,toStatus:nextStatus,timestamp:now,note:note?.trim()}],
  };
  const log = audit(trip.uid,nextStatus === "cancelled" ? "cancel" : "update",
    "Trip " + trip.tripNumber + ": " + trip.status + " → " + nextStatus + (note ? " (" + note.trim() + ")" : ""));
  await applyCloudBatch([
    {action:"update",table:"trips",uid:trip.uid,record:{...updated},expectedRevision:current.revision},
    {action:"create",table:"auditLogs",uid:log.uid,record:{...log},expectedRevision:0},
  ]);
  return updated;
}

/** Delete only an unreferenced trip; all dependency checks use central cloud records. */
export async function deleteCloudTrip(current: CloudTrip): Promise<void> {
  const trip = current.record;
  const [dispatches,weighments,hires,ewbs,fulfillments,relations] = await Promise.all([
    listAllCloudRecords<Dispatch>("dispatches"),
    listAllCloudRecords<Weighment>("weighments"),
    listAllCloudRecords<LorryHireRecord>("lorryHires"),
    listAllCloudRecords<EwayBillRecord>("ewayBills"),
    listAllCloudRecords<OrderFulfillment>("orderFulfillments"),
    listAllCloudRecords<DocumentRelation>("documentRelations"),
  ]);
  if (dispatches.some(x => x.record.tripUid === trip.uid) ||
      weighments.some(x => x.record.tripUid === trip.uid) ||
      hires.some(x => x.record.tripUid === trip.uid) ||
      ewbs.some(x => x.record.tripUid === trip.uid) ||
      trip.orderFulfillmentSynced ||
      fulfillments.some(x => x.record.referenceNumber === trip.tripNumber)) {
    throw new Error("Cannot delete Trip " + trip.tripNumber + " because it has linked dispatches, weighments, lorry hire vouchers, E-Way Bills or order fulfillments. Cancel it instead.");
  }
  const related = relations.filter(x => x.record.sourceUid === trip.uid || x.record.targetUid === trip.uid);
  const log = audit(trip.uid,"delete","Deleted unlinked Trip " + trip.tripNumber);
  const operations: CloudBatchOperation[] = [
    {action:"delete",table:"trips",uid:trip.uid,expectedRevision:current.revision},
    {action:"create",table:"auditLogs",uid:log.uid,record:{...log},expectedRevision:0},
    ...related.map(row => ({action:"delete" as const,table:"documentRelations" as const,uid:row.uid,expectedRevision:row.revision})),
  ];
  await applyCloudBatch(operations);
}


export interface RecordCloudTripDeliveryInput {
  eventDate: string;
  deliveredQuantity: number;
  shortQuantity?: number;
  excessQuantity?: number;
  overrideAuthorized?: boolean;
  overrideReason?: string;
  notes?: string;
  idempotencyKey: string;
}

/**
 * Records a trip delivery and all linked order fulfilments in one D1 batch.
 * The trip, PO/SO balances, fulfilment events and audit rows either all commit
 * or all roll back. Each order receives a distinct idempotency key.
 */
export async function recordCloudTripDelivery(
  current: CloudTrip,
  input: RecordCloudTripDeliveryInput,
): Promise<Trip> {
  const trip = current.record;
  if (trip.status === "cancelled") throw new Error("Cannot record delivery for a cancelled trip.");
  if (!input.eventDate) throw new Error("Enter the delivery date.");
  if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8 || input.idempotencyKey.length > 128) throw new Error("A valid delivery submission key is required.");
  const delivered = roundWeight(input.deliveredQuantity);
  const short = roundWeight(input.shortQuantity ?? 0);
  const excess = roundWeight(input.excessQuantity ?? 0);
  if (![delivered, short, excess].every((value) => Number.isFinite(value) && value >= 0) || delivered + short <= 0) {
    throw new Error("Enter a valid delivered quantity or short quantity greater than zero.");
  }
  if (input.overrideAuthorized && (!input.overrideReason || input.overrideReason.trim().length < 5)) {
    throw new Error("An override reason of at least 5 characters is required.");
  }

  const [purchaseOrders, salesOrders, existingFulfilments] = await Promise.all([
    listAllCloudRecords<PurchaseOrder>("purchaseOrders"),
    listAllCloudRecords<SalesOrder>("salesOrders"),
    listAllCloudRecords<OrderFulfillment>("orderFulfillments"),
  ]);
  const operations: CloudBatchOperation[] = [];
  const now = new Date().toISOString();
  const baseKey = input.idempotencyKey.trim();
  const linked: Array<{ type: "purchase" | "sales"; uid: string }> = [];
  if (trip.salesOrderUid) linked.push({ type: "sales", uid: trip.salesOrderUid });
  if (trip.purchaseOrderUid) linked.push({ type: "purchase", uid: trip.purchaseOrderUid });

  const makeOrderFulfilment = <T extends PurchaseOrder | SalesOrder>(
    row: CloudRecord<T>,
    type: "purchase" | "sales",
  ): void => {
    const order = row.record;
    if (order.status === "cancelled") throw new Error("Linked " + type + " order " + order.orderNumber + " is cancelled.");
    if (!order.items.length) throw new Error("Linked order " + order.orderNumber + " has no item lines.");
    const idempotencyKey = baseKey + "::" + (type === "sales" ? "so" : "po");
    if (existingFulfilments.some((item) => item.record.idempotencyKey === idempotencyKey)) {
      throw new Error("This trip delivery has already been synchronized to " + order.orderNumber + ".");
    }

    let quantityLeft = delivered;
    let shortLeft = short;
    const updatedItems = order.items.map((item) => ({ ...item }));
    const allocations: OrderFulfillmentLineAllocation[] = [];
    let overrideUsed = false;
    for (const line of updatedItems) {
      if (quantityLeft <= 0.0005 && shortLeft <= 0.0005) break;
      const remaining = Math.max(0, roundWeight(line.quantity -
        ((line.dispatchedQuantity ?? 0) + (line.shortQuantity ?? 0) + (line.cancelledQuantity ?? 0))));
      if (remaining <= 0.0005) continue;
      const quantity = Math.min(quantityLeft, remaining);
      const shortQuantity = Math.min(shortLeft, Math.max(0, remaining - quantity));
      if (quantity + shortQuantity <= 0.0005) continue;
      const check = validateAllocationAgainstRemaining({
        remaining, requestedFulfilled: quantity, requestedShort: shortQuantity,
        overrideAuthorized: input.overrideAuthorized, overrideReason: input.overrideReason,
      });
      if (!check.ok) throw new Error(line.productName + ": " + (check.error ?? "Invalid quantity."));
      overrideUsed ||= check.wouldOverAllocate;
      line.dispatchedQuantity = roundWeight((line.dispatchedQuantity ?? 0) + quantity);
      line.shortQuantity = roundWeight((line.shortQuantity ?? 0) + shortQuantity);
      allocations.push({
        lineItemId: line.id, productUid: line.productUid, productName: line.productName,
        unit: line.unit, quantity, shortQuantity, cancelledQuantity: 0,
      });
      quantityLeft = roundWeight(quantityLeft - quantity);
      shortLeft = roundWeight(shortLeft - shortQuantity);
    }
    if (quantityLeft > 0.0005 || shortLeft > 0.0005) {
      if (!input.overrideAuthorized) throw new Error("Trip delivery exceeds the remaining quantity of linked order " + order.orderNumber + ".");
      const line = updatedItems[0];
      const check = validateAllocationAgainstRemaining({
        remaining: 0, requestedFulfilled: quantityLeft, requestedShort: shortLeft,
        overrideAuthorized: true, overrideReason: input.overrideReason,
      });
      if (!check.ok) throw new Error(check.error ?? "Over-delivery override is invalid.");
      line.dispatchedQuantity = roundWeight((line.dispatchedQuantity ?? 0) + quantityLeft);
      line.shortQuantity = roundWeight((line.shortQuantity ?? 0) + shortLeft);
      allocations.push({
        lineItemId: line.id, productUid: line.productUid, productName: line.productName,
        unit: line.unit, quantity: quantityLeft, shortQuantity: shortLeft, cancelledQuantity: 0,
      });
      overrideUsed = true;
      quantityLeft = 0;
      shortLeft = 0;
    }

    const totalFulfilled = roundWeight(updatedItems.reduce((sum, item) => sum + (item.dispatchedQuantity ?? 0), 0));
    const totalShort = roundWeight(updatedItems.reduce((sum, item) => sum + (item.shortQuantity ?? 0), 0));
    const totalCancelled = roundWeight(updatedItems.reduce((sum, item) => sum + (item.cancelledQuantity ?? 0), 0));
    const remainingQuantity = Math.max(0, roundWeight(order.totalQuantity - totalFulfilled - totalShort - totalCancelled));
    const updatedOrder = {
      ...order, updatedAt: now, items: updatedItems,
      ...(type === "purchase" ? { receivedQuantity: totalFulfilled } : { dispatchedQuantity: totalFulfilled }),
      shortQuantity: totalShort, cancelledQuantity: totalCancelled, remainingQuantity,
      status: (remainingQuantity <= 0.0005 ? "fulfilled" : "partially_fulfilled") as T["status"],
    };
    const primaryUnit = allocations[0]?.unit ?? "MT";
    const normalized = allocations.map((allocation) => {
      const line = updatedItems.find((item) => item.id === allocation.lineItemId);
      return normalizeToMT(allocation.quantity, allocation.unit, line?.unitConversionFactorToMT);
    });
    const event: OrderFulfillment = {
      uid: uid(type === "sales" ? "dlv" : "rcpt"), createdAt: now, updatedAt: now,
      orderType: type, orderUid: order.uid, orderNumber: order.orderNumber,
      idempotencyKey, eventType: type === "sales" ? "delivery" : "receipt",
      eventDate: input.eventDate, referenceNumber: trip.tripNumber,
      vehicleNumber: trip.vehicleNumberSnapshot, transporterName: trip.transporterNameSnapshot,
      driverName: trip.driverNameSnapshot,
      totalQuantity: delivered, shortQuantity: short, cancelledQuantity: 0,
      unit: allocations.every((item) => item.unit === primaryUnit) ? primaryUnit : "MIXED",
      normalizedMT: normalized.every((value) => value !== null)
        ? roundWeight(normalized.reduce((sum, value) => sum + (value ?? 0), 0)) : null,
      overrideAuthorized: overrideUsed, overrideReason: overrideUsed ? input.overrideReason?.trim() : undefined,
      lineAllocations: allocations, notes: (input.notes ?? "").trim() || "Synchronized from Trip " + trip.tripNumber,
    };
    const log = audit(order.uid, "update", "Trip " + trip.tripNumber + " synchronized " +
      (type === "sales" ? "delivery" : "receipt") + " to " + order.orderNumber);
    operations.push(
      { action: "update", table: type === "sales" ? "salesOrders" : "purchaseOrders", uid: order.uid, record: { ...updatedOrder, uid: order.uid }, expectedRevision: row.revision },
      { action: "create", table: "orderFulfillments", uid: event.uid, record: { ...event }, expectedRevision: 0 },
      { action: "create", table: "auditLogs", uid: log.uid, record: { ...log }, expectedRevision: 0 },
    );
  };

  for (const link of linked) {
    if (link.type === "sales") {
      const row = salesOrders.find((item) => item.uid === link.uid);
      if (!row) throw new Error("Linked sales order is missing from the cloud.");
      makeOrderFulfilment(row, "sales");
    } else {
      const row = purchaseOrders.find((item) => item.uid === link.uid);
      if (!row) throw new Error("Linked purchase order is missing from the cloud.");
      makeOrderFulfilment(row, "purchase");
    }
  }

  const nextDelivered = roundWeight((trip.deliveredQuantity ?? 0) + delivered);
  const nextShort = roundWeight((trip.shortQuantity ?? 0) + short);
  const nextStatus: TripStatus = trip.loadedQuantity && nextDelivered + 0.0005 < trip.loadedQuantity && short <= 0
    ? "partially_delivered" : "delivered";
  const updated: Trip = {
    ...trip, updatedAt: now, actualDeliveryDate: input.eventDate,
    deliveredQuantity: nextDelivered, shortQuantity: nextShort,
    excessQuantity: roundWeight((trip.excessQuantity ?? 0) + excess),
    overrideAuthorized: trip.overrideAuthorized || Boolean(input.overrideAuthorized),
    overrideReason: input.overrideAuthorized ? input.overrideReason?.trim() : trip.overrideReason,
    orderFulfillmentSynced: linked.length > 0 || trip.orderFulfillmentSynced,
    status: nextStatus,
    statusHistory: [...(trip.statusHistory ?? []), {
      fromStatus: trip.status, toStatus: nextStatus, timestamp: now,
      note: "Recorded delivery: " + delivered + " " + (trip.unit ?? "MT") +
        (short > 0 ? ", Short: " + short : "") +
        (input.overrideAuthorized ? " [OVERRIDE: " + input.overrideReason?.trim() + "]" : ""),
    }],
  };
  const tripLog = audit(trip.uid, "update", "Trip " + trip.tripNumber + " delivery recorded: " + delivered + " " + (trip.unit ?? "MT"));
  operations.push(
    { action: "update", table: "trips", uid: trip.uid, record: { ...updated }, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: tripLog.uid, record: { ...tripLog }, expectedRevision: 0 },
  );
  await applyCloudBatch(operations);
  return updated;
}
