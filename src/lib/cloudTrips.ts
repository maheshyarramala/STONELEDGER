/**
 * Cloud trip repository. Trip creation, numbering, relations and audit are committed
 * together; revisions prevent stale cross-device updates.
 */
import type {
  AuditLogEntry, DocumentRelation, DocumentSequence, DocumentSequenceHistoryEntry, Dispatch, Weighment, LorryHireRecord, EwayBillRecord, OrderFulfillment,
  Driver, PurchaseOrder, SalesOrder, Transporter, Trip, TripStatus, Vehicle,
} from "../db/types";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";
import { formatDocumentNumber, getFinancialYear, roundCurrency, roundWeight } from "./format";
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
