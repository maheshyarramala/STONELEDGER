import type { AuditLogEntry, AddressBlock, BusinessProfile, BusinessSnapshot, DeliveryChallan, DeliveryChallanLineItem, Dispatch, DispatchStatus, DocumentRelation, DocumentSequence, DocumentSequenceHistoryEntry, SalesInvoice, SalesOrder, Trip, PurchaseOrder } from "../db/types";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";
import { formatDocumentNumber, getFinancialYear, roundWeight } from "./format";
import { canTransitionDispatchStatus } from "./transport";

export type CloudDispatch = CloudRecord<Dispatch>;
export type CloudDeliveryChallan = CloudRecord<DeliveryChallan>;
const uid = (prefix: string) => prefix + "_" + crypto.randomUUID().replace(/-/g, "");
const audit = (entityType: string, entityUid: string, action: AuditLogEntry["action"], summary: string): AuditLogEntry => ({ uid: uid("audit"), timestamp: new Date().toISOString(), entityType, entityUid, action, summary });
const relation = (sourceType: string, sourceUid: string, sourceNumber: string, targetType: string, targetUid: string, targetNumber: string, relationType: DocumentRelation["relationType"], createdAt: string): DocumentRelation => ({ uid: uid("rel"), sourceType, sourceUid, sourceNumber, targetType, targetUid, targetNumber, relationType, createdAt });

export async function loadCloudDispatchWorkspace() {
  const [dispatches, challans, salesOrders, salesInvoices, trips] = await Promise.all([
    listAllCloudRecords<Dispatch>("dispatches"), listAllCloudRecords<DeliveryChallan>("deliveryChallans"),
    listAllCloudRecords<SalesOrder>("salesOrders"), listAllCloudRecords<SalesInvoice>("salesInvoices"),
    listAllCloudRecords<Trip>("trips"),
  ]);
  return {
    dispatches: dispatches.sort((a,b) => b.record.dispatchDate.localeCompare(a.record.dispatchDate)),
    challans: challans.sort((a,b) => b.record.challanDate.localeCompare(a.record.challanDate)),
    salesOrders: salesOrders.map(x => x.record), salesInvoices: salesInvoices.map(x => x.record), trips: trips.map(x => x.record),
  };
}

async function allocateDeliveryNumber(financialYear: string, entityUid: string, note: string) {
  const key = "delivery_challan::" + financialYear;
  const rows = await listAllCloudRecords<DocumentSequence>("documentSequences");
  const current = rows.find(x => x.uid === key || x.record.key === key);
  const config = current?.record ?? { key, documentType: "delivery_challan" as const, financialYear, prefix: "SL-DC", padding: 4, includeFY: true, separator: "/", currentValue: 0, updatedAt: new Date().toISOString() };
  const value = config.currentValue + 1;
  const number = formatDocumentNumber({ prefix: config.prefix, financialYear, sequence: value, padding: config.padding, includeFY: config.includeFY, separator: config.separator });
  const now = new Date().toISOString();
  const seq: DocumentSequence = { ...config, key, currentValue: value, updatedAt: now };
  const history: DocumentSequenceHistoryEntry = { uid: uid("seqh"), sequenceKey: key, documentType: "delivery_challan", financialYear, sequenceValue: value, documentNumber: number, entityUid, event: "allocated", note, timestamp: now };
  const operations: CloudBatchOperation[] = [
    current ? { action: "update", table: "documentSequences", uid: current.uid, record: { ...seq, uid: current.uid }, expectedRevision: current.revision } : { action: "create", table: "documentSequences", uid: key, record: { ...seq, uid: key }, expectedRevision: 0 },
    { action: "create", table: "documentSequenceHistory", uid: history.uid, record: { ...history }, expectedRevision: 0 },
  ];
  return { number, operations };
}

export interface SaveCloudDispatchInput {
  dispatchDate: string; dispatchTime?: string; salesOrderUid?: string; purchaseOrderUid?: string; salesInvoiceUid?: string; tripUid?: string;
  transporterUid?: string; transporterName?: string; vehicleNumber: string; driverUid?: string; driverName?: string; driverMobile?: string;
  loadingLocation?: string; deliveryLocation?: string; unit?: string; dispatchedQuantityMT: number; receivedQuantityMT?: number;
  shortQuantityMT?: number; rejectedQuantityMT?: number; returnedQuantityMT?: number; deliveryDate?: string;
  deliveryConfirmedBy?: string; deliveryRemarks?: string; status?: DispatchStatus; notes?: string;
}

export async function saveCloudDispatch(input: SaveCloudDispatchInput, current?: CloudDispatch): Promise<Dispatch> {
  if (!input.dispatchDate || !input.vehicleNumber.trim()) throw new Error("Dispatch date and vehicle number are required.");
  const quantities = [input.dispatchedQuantityMT, input.receivedQuantityMT ?? 0, input.shortQuantityMT ?? 0, input.rejectedQuantityMT ?? 0, input.returnedQuantityMT ?? 0];
  if (!quantities.every(x => Number.isFinite(x) && x >= 0) || input.dispatchedQuantityMT <= 0) throw new Error("Dispatch quantities must be valid; dispatched quantity must be greater than zero.");
  const [sos, pos, invoices, trips] = await Promise.all([
    listAllCloudRecords<SalesOrder>("salesOrders"), listAllCloudRecords<PurchaseOrder>("purchaseOrders"),
    listAllCloudRecords<SalesInvoice>("salesInvoices"), listAllCloudRecords<Trip>("trips"),
  ]);
  const so = sos.find(x => x.uid === input.salesOrderUid)?.record;
  const po = pos.find(x => x.uid === input.purchaseOrderUid)?.record;
  const inv = invoices.find(x => x.uid === input.salesInvoiceUid)?.record;
  const trip = trips.find(x => x.uid === input.tripUid);
  if (input.salesOrderUid && !so) throw new Error("Selected sales order was not found in cloud.");
  if (input.purchaseOrderUid && !po) throw new Error("Selected purchase order was not found in cloud.");
  if (input.salesInvoiceUid && (!inv || inv.documentKind !== "tax_invoice" || !["finalized","issued","partially_paid","paid"].includes(inv.status))) throw new Error("Select a finalized, non-cancelled tax invoice.");
  if (input.tripUid && !trip) throw new Error("Selected trip was not found in cloud.");
  const status = input.status ?? current?.record.status ?? "prepared";
  if (current && !canTransitionDispatchStatus(current.record.status, status)) throw new Error("Invalid dispatch status transition.");
  const now = new Date().toISOString();
  const warning = inv ? undefined : "No finalized Sales Invoice linked yet. Allowed under configurable workflow — link or issue invoice before statutory filing if required.";
  let record: Dispatch;
  const ops: CloudBatchOperation[] = [];
  if (!current) {
    const newUid = uid("dsp");
    const seq = await allocateDeliveryNumber(getFinancialYear(input.dispatchDate), newUid, "Dispatch reference allocated");
    ops.push(...seq.operations);
    record = {
      uid: newUid, createdAt: now, updatedAt: now, challanNumber: "DSP-" + seq.number.replace(/^SL-DC\/?/, ""),
      financialYear: getFinancialYear(input.dispatchDate), dispatchDate: input.dispatchDate, dispatchTime: input.dispatchTime?.trim() || "",
      salesOrderUid: so?.uid, salesOrderNumber: so?.orderNumber, purchaseOrderUid: po?.uid, purchaseOrderNumber: po?.orderNumber,
      salesInvoiceUid: inv?.uid, salesInvoiceNumber: inv?.invoiceNumber, tripUid: trip?.record.uid, tripNumber: trip?.record.tripNumber,
      transporterUid: input.transporterUid || trip?.record.transporterUid, transporterName: input.transporterName?.trim() || trip?.record.transporterNameSnapshot || "",
      vehicleNumber: input.vehicleNumber.trim().toUpperCase(), driverUid: input.driverUid || trip?.record.driverUid,
      driverName: input.driverName?.trim() || trip?.record.driverNameSnapshot || "", driverMobile: input.driverMobile?.trim() || trip?.record.driverMobileSnapshot || "",
      loadingLocation: input.loadingLocation?.trim() || trip?.record.loadingLocation || "", deliveryLocation: input.deliveryLocation?.trim() || trip?.record.deliveryLocation || "",
      unit: input.unit ?? "MT", dispatchedQuantityMT: roundWeight(input.dispatchedQuantityMT), receivedQuantityMT: roundWeight(input.receivedQuantityMT ?? 0),
      shortQuantityMT: roundWeight(input.shortQuantityMT ?? 0), rejectedQuantityMT: roundWeight(input.rejectedQuantityMT ?? 0),
      returnedQuantityMT: roundWeight(input.returnedQuantityMT ?? 0), deliveryDate: input.deliveryDate || "",
      deliveryConfirmedBy: input.deliveryConfirmedBy?.trim() || "", deliveryRemarks: input.deliveryRemarks?.trim() || "",
      invoiceRequirementWarning: warning, status, idempotencyKey: uid("dsp_idem"), notes: (input.notes ?? "").trim(),
    };
    if (so) ops.push({ action: "create", table: "documentRelations", uid: uid("rel"), record: { ...relation("sales_order",so.uid,so.orderNumber,"dispatch",record.uid,record.challanNumber,"order_to_dispatch",now) }, expectedRevision: 0 });
    if (trip) ops.push({ action: "create", table: "documentRelations", uid: uid("rel"), record: { ...relation("trip",trip.record.uid,trip.record.tripNumber,"dispatch",record.uid,record.challanNumber,"trip_to_dispatch",now) }, expectedRevision: 0 });
    ops.push({ action: "create", table: "dispatches", uid: record.uid, record: { ...record }, expectedRevision: 0 });
    ops.push({ action: "create", table: "auditLogs", uid: uid("audit"), record: { ...audit("dispatch",record.uid,"create","Created Dispatch "+record.challanNumber+" ("+record.vehicleNumber+", "+record.dispatchedQuantityMT+" "+record.unit+")") }, expectedRevision: 0 });
  } else {
    const linkedInvoiceUid = inv?.uid ?? current.record.salesInvoiceUid;
    record = { ...current.record, updatedAt: now, salesInvoiceUid: linkedInvoiceUid, salesInvoiceNumber: inv?.invoiceNumber ?? current.record.salesInvoiceNumber,
      invoiceRequirementWarning: linkedInvoiceUid ? "" : warning, vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
      dispatchedQuantityMT: roundWeight(input.dispatchedQuantityMT), receivedQuantityMT: roundWeight(input.receivedQuantityMT ?? current.record.receivedQuantityMT),
      shortQuantityMT: roundWeight(input.shortQuantityMT ?? current.record.shortQuantityMT), rejectedQuantityMT: roundWeight(input.rejectedQuantityMT ?? current.record.rejectedQuantityMT),
      returnedQuantityMT: roundWeight(input.returnedQuantityMT ?? current.record.returnedQuantityMT ?? 0), deliveryDate: input.deliveryDate ?? current.record.deliveryDate,
      deliveryConfirmedBy: input.deliveryConfirmedBy?.trim() ?? current.record.deliveryConfirmedBy, deliveryRemarks: input.deliveryRemarks?.trim() ?? current.record.deliveryRemarks,
      status, notes: (input.notes ?? current.record.notes).trim() };
    ops.push({ action: "update", table: "dispatches", uid: record.uid, record: { ...record }, expectedRevision: current.revision });
    ops.push({ action: "create", table: "auditLogs", uid: uid("audit"), record: { ...audit("dispatch",record.uid,"update","Updated Dispatch "+record.challanNumber+" (status: "+record.status+")") }, expectedRevision: 0 });
  }
  await applyCloudBatch(ops);
  return record;
}

export interface SaveCloudDeliveryChallanInput {
  challanDate: string; reasonForMovement: string; salesOrderUid?: string; dispatchUid?: string; tripUid?: string; salesInvoiceUid?: string;
  customerUid?: string; consigneeName: string; consigneeGstin?: string; deliveryAddress: AddressBlock; transporterUid?: string;
  transporterName: string; vehicleNumber: string; driverName?: string; driverMobile?: string; items: DeliveryChallanLineItem[]; remarks?: string;
}

export async function issueCloudDeliveryChallan(input: SaveCloudDeliveryChallanInput): Promise<DeliveryChallan> {
  if (!input.challanDate || !input.consigneeName.trim() || !input.vehicleNumber.trim()) throw new Error("Challan date, consignee and vehicle are required.");
  if (!input.items.length || input.items.some(x => !Number.isFinite(x.quantity) || x.quantity <= 0)) throw new Error("Add at least one item with a positive quantity.");
  const [sos, invoices, trips, dispatches, profiles] = await Promise.all([
    listAllCloudRecords<SalesOrder>("salesOrders"), listAllCloudRecords<SalesInvoice>("salesInvoices"),
    listAllCloudRecords<Trip>("trips"), listAllCloudRecords<Dispatch>("dispatches"), listAllCloudRecords<BusinessProfile>("businessProfiles"),
  ]);
  const dispatch = dispatches.find(x => x.uid === input.dispatchUid);
  const so = sos.find(x => x.uid === input.salesOrderUid || (!input.salesOrderUid && x.uid === dispatch?.record.salesOrderUid))?.record;
  const inv = invoices.find(x => x.uid === input.salesInvoiceUid || (!input.salesInvoiceUid && x.uid === dispatch?.record.salesInvoiceUid))?.record;
  const trip = trips.find(x => x.uid === input.tripUid || (!input.tripUid && x.uid === dispatch?.record.tripUid));
  const profile = profiles.map(x => x.record).find(x => x.isActive);
  if (input.salesOrderUid && !so) throw new Error("Selected sales order was not found in cloud.");
  if (input.salesInvoiceUid && !inv) throw new Error("Selected sales invoice was not found in cloud.");
  if (inv && (inv.documentKind !== "tax_invoice" || !["finalized","issued","partially_paid","paid"].includes(inv.status))) throw new Error("A Delivery Challan can only link to a finalized, non-cancelled tax invoice.");
  if (input.tripUid && !trip) throw new Error("Selected trip was not found in cloud.");
  if (input.dispatchUid && !dispatch) throw new Error("Selected dispatch was not found in cloud.");
  if (dispatch?.record.deliveryChallanUid) throw new Error("This dispatch already has a linked Delivery Challan.");
  if (dispatch && so && dispatch.record.salesOrderUid && dispatch.record.salesOrderUid !== so.uid) throw new Error("Sales order does not match the selected dispatch.");
  if (dispatch && trip && dispatch.record.tripUid && dispatch.record.tripUid !== trip.uid) throw new Error("Trip does not match the selected dispatch.");
  const newUid = uid("dc");
  const seq = await allocateDeliveryNumber(getFinancialYear(input.challanDate), newUid, "Delivery Challan issued");
  const now = new Date().toISOString();
  const items = input.items.map(x => ({ ...x, quantity: roundWeight(x.quantity) }));
  const totalQuantity = roundWeight(items.reduce((sum,x) => sum + x.quantity,0));
  const snapshot: BusinessSnapshot | undefined = profile ? {
    legalName: profile.legalName, tradeName: profile.tradeName, gstin: profile.gstin, pan: profile.pan,
    address: { ...profile.address }, mobile: profile.mobile, email: profile.email, bankDetails: { ...profile.bankDetails },
    logoDataUrl: profile.logoDataUrl, authorizedSignatory: profile.authorizedSignatory,
  } : undefined;
  const record: DeliveryChallan = {
    uid: newUid, createdAt: now, updatedAt: now, challanNumber: seq.number, financialYear: getFinancialYear(input.challanDate),
    challanDate: input.challanDate, reasonForMovement: input.reasonForMovement.trim() || "Supply of Limestone",
    salesOrderUid: so?.uid, salesOrderNumber: so?.orderNumber, dispatchUid: dispatch?.uid, tripUid: trip?.uid, tripNumber: trip?.record.tripNumber,
    salesInvoiceUid: inv?.uid, salesInvoiceNumber: inv?.invoiceNumber, businessSnapshot: snapshot, customerUid: input.customerUid || so?.customerUid,
    consignorName: profile?.legalName || "Business Profile Not Set", consignorGstin: profile?.gstin || "",
    consignorAddress: profile?.address ?? { line1:"", city:"", state:"", stateCode:"", pinCode:"" },
    consigneeName: input.consigneeName.trim(), consigneeGstin: (input.consigneeGstin ?? "").trim().toUpperCase(),
    deliveryAddress: { ...input.deliveryAddress }, transporterUid: input.transporterUid, transporterName: input.transporterName.trim(),
    vehicleNumber: input.vehicleNumber.trim().toUpperCase(), driverName: (input.driverName ?? "").trim(), driverMobile: (input.driverMobile ?? "").trim(),
    items, totalQuantity, unit: items[0]?.unit || "MT", customerAcknowledgedBy: "", acknowledgedDate: "", deliveryDate: "",
    remarks: (input.remarks ?? "").trim(), status: "issued", isImmutable: true,
  };
  const ops: CloudBatchOperation[] = [...seq.operations, { action: "create", table: "deliveryChallans", uid: record.uid, record: { ...record }, expectedRevision: 0 }];
  if (so) ops.push({ action: "create", table: "documentRelations", uid: uid("rel"), record: { ...relation("sales_order",so.uid,so.orderNumber,"delivery_challan",record.uid,record.challanNumber,"order_to_challan",now) }, expectedRevision: 0 });
  if (trip) ops.push({ action: "create", table: "documentRelations", uid: uid("rel"), record: { ...relation("trip",trip.record.uid,trip.record.tripNumber,"delivery_challan",record.uid,record.challanNumber,"trip_to_challan",now) }, expectedRevision: 0 });
  if (dispatch) {
    const updated = { ...dispatch.record, deliveryChallanUid: record.uid, deliveryChallanNumber: record.challanNumber, updatedAt: now };
    ops.push({ action: "update", table: "dispatches", uid: updated.uid, record: { ...updated }, expectedRevision: dispatch.revision });
    ops.push({ action: "create", table: "documentRelations", uid: uid("rel"), record: { ...relation("dispatch",dispatch.record.uid,dispatch.record.challanNumber,"delivery_challan",record.uid,record.challanNumber,"dispatch_to_challan",now) }, expectedRevision: 0 });
  }
  ops.push({ action: "create", table: "auditLogs", uid: uid("audit"), record: { ...audit("deliveryChallan",record.uid,"create","Issued Delivery Challan "+record.challanNumber+" ("+record.vehicleNumber+", "+record.totalQuantity+" "+record.unit+")") }, expectedRevision: 0 });
  await applyCloudBatch(ops);
  return record;
}

export async function acknowledgeCloudDeliveryChallan(current: CloudDeliveryChallan, acknowledgedBy: string, acknowledgedDate: string): Promise<DeliveryChallan> {
  if (current.record.status === "cancelled") throw new Error("A cancelled challan cannot be acknowledged.");
  if (!acknowledgedBy.trim() || !acknowledgedDate) throw new Error("Enter customer acknowledgement name and date.");
  const now = new Date().toISOString();
  const record = { ...current.record, updatedAt: now, customerAcknowledgedBy: acknowledgedBy.trim(), acknowledgedDate, deliveryDate: acknowledgedDate, status: "delivered" as const };
  const log = audit("deliveryChallan",record.uid,"update","Customer acknowledgement recorded for "+record.challanNumber);
  await applyCloudBatch([
    { action: "update", table: "deliveryChallans", uid: record.uid, record: { ...record }, expectedRevision: current.revision },
    { action: "create", table: "auditLogs", uid: log.uid, record: { ...log }, expectedRevision: 0 },
  ]);
  return record;
}
