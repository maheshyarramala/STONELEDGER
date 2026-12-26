/**
 * Cloud Lorry Hire repository. Voucher, sequence, trip cost snapshot, relation and
 * audit event are committed atomically. Payment/advance settlement is handled by
 * cloudFinance.ts against the same lorryHires collection.
 */
import type { AuditLogEntry, DocumentRelation, DocumentSequence, DocumentSequenceHistoryEntry, FreightCalculationMethod, LorryHireRecord, Transporter, Vehicle, Driver, Trip } from "../db/types";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";
import { calculateFreightBreakdown } from "./transport";
import { formatDocumentNumber, getFinancialYear, roundCurrency, roundWeight } from "./format";

const uid=(prefix:string)=>prefix+"_"+crypto.randomUUID().replace(/-/g,"");
const audit=(entityUid:string,action:AuditLogEntry["action"],summary:string):AuditLogEntry=>({uid:uid("audit"),timestamp:new Date().toISOString(),entityType:"lorryHire",entityUid,action,summary});
export type CloudLorryHire=CloudRecord<LorryHireRecord>;
export async function loadCloudLorryHires():Promise<CloudLorryHire[]>{
 const rows=await listAllCloudRecords<LorryHireRecord>("lorryHires");
 return rows.sort((a,b)=>b.record.hireDate.localeCompare(a.record.hireDate));
}
export interface SaveCloudLorryHireInput {
 hireDate:string;tripUid?:string;transporterUid?:string;vehicleUid?:string;vehicleNumberFallback?:string;
 driverUid?:string;driverNameFallback?:string;driverMobileFallback?:string;originLocation:string;destinationLocation:string;
 quantity:number;unit?:string;distanceKm?:number;freightMethod:FreightCalculationMethod;freightRate:number;
 loadingCharges?:number;unloadingCharges?:number;waitingCharges?:number;otherExpenses?:number;advancePaid?:number;
 freightGstApplicable?:boolean;freightGstTreatment?:"none"|"rcm"|"forward_charge";freightGstRatePercent?:number|null;notes?:string;
}
export async function saveCloudLorryHire(input:SaveCloudLorryHireInput):Promise<LorryHireRecord>{
 if(!input.hireDate)throw new Error("Enter the hire date.");
 if(!Number.isFinite(input.quantity)||input.quantity<0)throw new Error("Quantity must be a valid non-negative number.");
 const [trips,transporters,vehicles,drivers,sequences,hires]=await Promise.all([
  listAllCloudRecords<Trip>("trips"),listAllCloudRecords<Transporter>("transporters"),listAllCloudRecords<Vehicle>("vehicles"),
  listAllCloudRecords<Driver>("drivers"),listAllCloudRecords<DocumentSequence>("documentSequences"),listAllCloudRecords<LorryHireRecord>("lorryHires")
 ]);
 const tripRow=trips.find(x=>x.uid===input.tripUid),transporter=transporters.find(x=>x.uid===input.transporterUid)?.record;
 const vehicle=vehicles.find(x=>x.uid===input.vehicleUid)?.record,driver=drivers.find(x=>x.uid===input.driverUid)?.record;
 if(input.tripUid&&!tripRow)throw new Error("Selected trip was not found in the cloud.");
 const trip=tripRow?.record;
 if(trip?.status==="cancelled")throw new Error("Cannot attach a Lorry Hire voucher to a cancelled trip.");
 if(input.transporterUid&&!transporter)throw new Error("Selected transporter was not found in the cloud.");
 if(input.vehicleUid&&!vehicle)throw new Error("Selected vehicle was not found in the cloud.");
 if(input.driverUid&&!driver)throw new Error("Selected driver was not found in the cloud.");
 const vehicleNumber=(vehicle?.registrationNumber||(input.vehicleNumberFallback??"").trim()).toUpperCase();
 if(!vehicleNumber)throw new Error("Select a vehicle or enter a vehicle registration number.");
 const financialYear=getFinancialYear(input.hireDate),sequenceKey="lorry_hire_voucher::"+financialYear;
 const seqRow=sequences.find(x=>x.uid===sequenceKey||x.record.key===sequenceKey);
 const cfg=seqRow?.record??{prefix:"SL-LHV",padding:4,includeFY:true,separator:"/"};
 const sequenceValue=(seqRow?.record.currentValue??0)+1;
 const voucherNumber=formatDocumentNumber({prefix:cfg.prefix,financialYear,sequence:sequenceValue,padding:cfg.padding,includeFY:cfg.includeFY,separator:cfg.separator});
 if(hires.some(x=>x.record.voucherNumber===voucherNumber))throw new Error("Voucher number already exists. Refresh and try again.");
 const calc=calculateFreightBreakdown({method:input.freightMethod,rate:input.freightRate,quantity:input.quantity,unit:input.unit??"MT",distanceKm:input.distanceKm,loadingCharges:input.loadingCharges,unloadingCharges:input.unloadingCharges,waitingCharges:input.waitingCharges,otherExpenses:input.otherExpenses,advancePaid:input.advancePaid,freightGstApplicable:input.freightGstApplicable,freightGstTreatment:input.freightGstTreatment,freightGstRatePercent:input.freightGstRatePercent});
 const now=new Date().toISOString(),record:LorryHireRecord={
  uid:uid("lhv"),createdAt:now,updatedAt:now,voucherNumber,financialYear,hireDate:input.hireDate,
  tripUid:trip?.uid,tripNumber:trip?.tripNumber,transporterUid:transporter?.uid,
  transporterNameSnapshot:transporter?.name??"Direct / Market Lorry",vehicleUid:vehicle?.uid,vehicleNumberSnapshot:vehicleNumber,
  driverUid:driver?.uid,driverNameSnapshot:driver?.name??(input.driverNameFallback??"").trim(),
  driverMobileSnapshot:driver?.mobile??(input.driverMobileFallback??"").trim(),originLocation:input.originLocation.trim(),
  destinationLocation:input.destinationLocation.trim(),quantity:roundWeight(input.quantity),unit:input.unit??"MT",
  distanceKm:input.distanceKm,freightMethod:input.freightMethod,freightRate:roundCurrency(input.freightRate),
  agreedFreight:calc.agreedFreight,loadingCharges:roundCurrency(Math.max(0,input.loadingCharges??0)),
  unloadingCharges:roundCurrency(Math.max(0,input.unloadingCharges??0)),waitingCharges:roundCurrency(Math.max(0,input.waitingCharges??0)),
  otherExpenses:roundCurrency(Math.max(0,input.otherExpenses??0)),totalPayableBeforeTax:calc.totalPayableBeforeTax,
  freightGstApplicable:Boolean(input.freightGstApplicable),freightGstTreatment:input.freightGstApplicable?input.freightGstTreatment??"none":"none",
  freightGstRatePercent:input.freightGstApplicable?input.freightGstRatePercent??null:null,freightGstAmount:calc.freightGstAmount,
  grandTotalPayable:calc.grandTotalPayable,advancePaid:calc.advancePaid,balancePayable:calc.balancePayable,
  paymentStatus:calc.paymentStatus,linkedPurchaseOrderUid:trip?.purchaseOrderUid,linkedSalesOrderUid:trip?.salesOrderUid,
  notes:(input.notes??"").trim(),status:"confirmed"
 };
 const history:DocumentSequenceHistoryEntry={uid:uid("seqh"),sequenceKey,documentType:"lorry_hire_voucher",financialYear,sequenceValue,documentNumber:voucherNumber,entityUid:record.uid,event:"allocated",note:"Allocated "+voucherNumber,timestamp:now};
 const ops:CloudBatchOperation[]=[
  {action:"create",table:"lorryHires",uid:record.uid,record:{...record},expectedRevision:0},
  {action:"create",table:"documentSequenceHistory",uid:history.uid,record:{...history},expectedRevision:0},
  {action:"create",table:"auditLogs",uid:uid("audit"),record:{...audit(record.uid,"create","Created Lorry Hire Voucher "+voucherNumber+" for "+vehicleNumber+"; payable ₹"+record.grandTotalPayable.toFixed(2)+".")},expectedRevision:0}
 ];
 if(tripRow){
  const totalTripExpenses=roundCurrency(record.agreedFreight+record.loadingCharges+record.unloadingCharges+record.waitingCharges+record.otherExpenses);
  const updatedTrip:Trip={...trip!,freightAmount:record.agreedFreight,loadingExpenses:record.loadingCharges,unloadingExpenses:record.unloadingCharges,waitingCharges:record.waitingCharges,otherExpenses:record.otherExpenses,totalTripExpenses,lorryHireUid:record.uid,updatedAt:now};
  ops.push({action:"update",table:"trips",uid:tripRow.uid,record:updatedTrip as Trip & Record<string,unknown>,expectedRevision:tripRow.revision});
  const relation:DocumentRelation={uid:uid("rel"),sourceType:"trip",sourceUid:trip!.uid,sourceNumber:trip!.tripNumber,targetType:"lorry_hire",targetUid:record.uid,targetNumber:voucherNumber,relationType:"trip_to_lorry_hire",createdAt:now};
  ops.push({action:"create",table:"documentRelations",uid:relation.uid,record:relation as DocumentRelation & Record<string,unknown>,expectedRevision:0});
  ops.push({action:"create",table:"auditLogs",uid:uid("audit"),record:{...audit(trip!.uid,"update","Linked Lorry Hire Voucher "+voucherNumber+"; trip freight and expenses updated.")},expectedRevision:0});
 }
 const nextSeq:DocumentSequence & {uid:string}={...(seqRow?.record??{key:sequenceKey,documentType:"lorry_hire_voucher",financialYear,prefix:"SL-LHV",padding:4,includeFY:true,separator:"/",currentValue:0}),uid:sequenceKey,key:sequenceKey,documentType:"lorry_hire_voucher",financialYear,currentValue:sequenceValue,updatedAt:now};
 if(seqRow)ops.push({action:"update",table:"documentSequences",uid:seqRow.uid,record:nextSeq as DocumentSequence & {uid:string} & Record<string,unknown>,expectedRevision:seqRow.revision});
 else ops.push({action:"create",table:"documentSequences",uid:sequenceKey,record:nextSeq as DocumentSequence & {uid:string} & Record<string,unknown>,expectedRevision:0});
 await applyCloudBatch(ops);
 return record;
}


/** Remove only this voucher's cost contribution, preserving any other trip costs. */
export function removeLorryHireTripCosts(trip: Trip, hire: LorryHireRecord): Trip {
 const subtract = (current: number | undefined, amount: number) => roundCurrency(Math.max(0, (current ?? 0) - amount));
 const hireCosts = roundCurrency(hire.agreedFreight + hire.loadingCharges + hire.unloadingCharges + hire.waitingCharges + hire.otherExpenses);
 return {
  ...trip,
  freightAmount: subtract(trip.freightAmount, hire.agreedFreight),
  loadingExpenses: subtract(trip.loadingExpenses, hire.loadingCharges),
  unloadingExpenses: subtract(trip.unloadingExpenses, hire.unloadingCharges),
  waitingCharges: subtract(trip.waitingCharges, hire.waitingCharges),
  otherExpenses: subtract(trip.otherExpenses, hire.otherExpenses),
  totalTripExpenses: subtract(trip.totalTripExpenses, hireCosts),
  lorryHireUid: undefined,
 };
}
export async function cancelCloudLorryHire(current:CloudLorryHire,reason:string):Promise<LorryHireRecord>{
 const note=reason.trim();if(note.length<5)throw new Error("Enter a cancellation reason of at least 5 characters.");
 const [payments,advances,trips,relations]=await Promise.all([
  listAllCloudRecords<{targetType:string;targetUid:string;status:string}>("paymentAllocations"),
  listAllCloudRecords<{targetType:string;targetUid:string;status:string}>("advanceAllocations"),
  listAllCloudRecords<Trip>("trips"),
  listAllCloudRecords<DocumentRelation>("documentRelations")
 ]);
 const activePayment=payments.some(x=>x.record.targetType==="lorry_hire"&&x.record.targetUid===current.uid&&x.record.status==="active");
 const activeAdvance=advances.some(x=>x.record.targetType==="lorry_hire"&&x.record.targetUid===current.uid&&x.record.status==="active");
 if(activePayment||activeAdvance)throw new Error("This voucher has payment or advance allocations. Reverse those allocations first; cancellation is blocked to protect transporter balances.");
 if(current.record.status==="cancelled")throw new Error("This Lorry Hire voucher is already cancelled.");
 const now=new Date().toISOString(),updated:LorryHireRecord={...current.record,status:"cancelled",cancellationReason:note,updatedAt:now,balancePayable:0,paymentStatus:"paid"};
 const ops:CloudBatchOperation[]=[{action:"update",table:"lorryHires",uid:current.uid,record:updated as LorryHireRecord & Record<string,unknown>,expectedRevision:current.revision},
  {action:"create",table:"auditLogs",uid:uid("audit"),record:{...audit(current.uid,"cancel","Cancelled Lorry Hire Voucher "+current.record.voucherNumber+": "+note)},expectedRevision:0}];
 const tripRow=trips.find(x=>x.record.lorryHireUid===current.uid);
 if(tripRow){
  const linked=relations.filter(x=>x.record.targetType==="lorry_hire"&&x.record.targetUid===current.uid);
  for(const rel of linked)ops.push({action:"delete",table:"documentRelations",uid:rel.uid,expectedRevision:rel.revision});
  const t=tripRow.record;
  const cleared:Trip={...removeLorryHireTripCosts(t,current.record),updatedAt:now};
  ops.push({action:"update",table:"trips",uid:tripRow.uid,record:cleared as Trip & Record<string,unknown>,expectedRevision:tripRow.revision});
  ops.push({action:"create",table:"auditLogs",uid:uid("audit"),record:{...audit(tripRow.uid,"update","Removed cancelled Lorry Hire Voucher "+current.record.voucherNumber+" from trip cost snapshot.")},expectedRevision:0});
 }
 await applyCloudBatch(ops);return updated;
}


/** Replace a voucher only while it is unsettled; numbering and creation metadata remain immutable. */
export async function updateCloudLorryHire(current: CloudLorryHire, input: SaveCloudLorryHireInput): Promise<LorryHireRecord> {
 if (current.record.status !== "confirmed") throw new Error("Only confirmed Lorry Hire vouchers can be edited.");
 if (!input.hireDate || getFinancialYear(input.hireDate) !== current.record.financialYear) throw new Error("The hire date must remain within the voucher's original financial year.");
 if (!Number.isFinite(input.quantity) || input.quantity < 0) throw new Error("Quantity must be a valid non-negative number.");
 const [trips, transporters, vehicles, drivers, paymentAllocations, advanceAllocations, relations] = await Promise.all([
  listAllCloudRecords<Trip>("trips"), listAllCloudRecords<Transporter>("transporters"),
  listAllCloudRecords<Vehicle>("vehicles"), listAllCloudRecords<Driver>("drivers"),
  listAllCloudRecords<{targetType:string;targetUid:string;status:string}>("paymentAllocations"),
  listAllCloudRecords<{targetType:string;targetUid:string;status:string}>("advanceAllocations"),
  listAllCloudRecords<DocumentRelation>("documentRelations"),
 ]);
 if (paymentAllocations.some(x => x.record.targetType === "lorry_hire" && x.record.targetUid === current.uid && x.record.status === "active")
  || advanceAllocations.some(x => x.record.targetType === "lorry_hire" && x.record.targetUid === current.uid && x.record.status === "active")) {
  throw new Error("This voucher has active payment or advance allocations. Reverse them before editing.");
 }
 const oldTripRow = current.record.tripUid ? trips.find(x => x.uid === current.record.tripUid) : undefined;
 const newTripRow = input.tripUid ? trips.find(x => x.uid === input.tripUid) : undefined;
 if (input.tripUid && !newTripRow) throw new Error("Selected trip was not found in the cloud.");
 if (newTripRow?.record.status === "cancelled") throw new Error("Cannot attach a Lorry Hire voucher to a cancelled trip.");
 if (newTripRow && newTripRow.uid !== oldTripRow?.uid && newTripRow.record.lorryHireUid && newTripRow.record.lorryHireUid !== current.uid) throw new Error("The selected trip already has another Lorry Hire voucher.");
 const transporter = transporters.find(x => x.uid === input.transporterUid)?.record;
 const vehicle = vehicles.find(x => x.uid === input.vehicleUid)?.record;
 const driver = drivers.find(x => x.uid === input.driverUid)?.record;
 if (input.transporterUid && !transporter) throw new Error("Selected transporter was not found in the cloud.");
 if (input.vehicleUid && !vehicle) throw new Error("Selected vehicle was not found in the cloud.");
 if (input.driverUid && !driver) throw new Error("Selected driver was not found in the cloud.");
 const vehicleNumber = (vehicle?.registrationNumber || (input.vehicleNumberFallback ?? "").trim()).toUpperCase();
 if (!vehicleNumber) throw new Error("Select a vehicle or enter a vehicle registration number.");
 const calc = calculateFreightBreakdown({
  method: input.freightMethod, rate: input.freightRate, quantity: input.quantity, unit: input.unit ?? "MT",
  distanceKm: input.distanceKm, loadingCharges: input.loadingCharges, unloadingCharges: input.unloadingCharges,
  waitingCharges: input.waitingCharges, otherExpenses: input.otherExpenses, advancePaid: input.advancePaid,
  freightGstApplicable: input.freightGstApplicable, freightGstTreatment: input.freightGstTreatment,
  freightGstRatePercent: input.freightGstRatePercent,
 });
 const now = new Date().toISOString();
 const trip = newTripRow?.record;
 const updated: LorryHireRecord = {
  ...current.record, updatedAt: now, hireDate: input.hireDate, tripUid: trip?.uid, tripNumber: trip?.tripNumber,
  transporterUid: transporter?.uid, transporterNameSnapshot: transporter?.name ?? "Direct / Market Lorry",
  vehicleUid: vehicle?.uid, vehicleNumberSnapshot: vehicleNumber, driverUid: driver?.uid,
  driverNameSnapshot: driver?.name ?? (input.driverNameFallback ?? "").trim(),
  driverMobileSnapshot: driver?.mobile ?? (input.driverMobileFallback ?? "").trim(),
  originLocation: input.originLocation.trim(), destinationLocation: input.destinationLocation.trim(),
  quantity: roundWeight(input.quantity), unit: input.unit ?? "MT", distanceKm: input.distanceKm,
  freightMethod: input.freightMethod, freightRate: roundCurrency(input.freightRate), agreedFreight: calc.agreedFreight,
  loadingCharges: roundCurrency(Math.max(0, input.loadingCharges ?? 0)),
  unloadingCharges: roundCurrency(Math.max(0, input.unloadingCharges ?? 0)),
  waitingCharges: roundCurrency(Math.max(0, input.waitingCharges ?? 0)),
  otherExpenses: roundCurrency(Math.max(0, input.otherExpenses ?? 0)),
  totalPayableBeforeTax: calc.totalPayableBeforeTax, freightGstApplicable: Boolean(input.freightGstApplicable),
  freightGstTreatment: input.freightGstApplicable ? input.freightGstTreatment ?? "none" : "none",
  freightGstRatePercent: input.freightGstApplicable ? input.freightGstRatePercent ?? null : null,
  freightGstAmount: calc.freightGstAmount, grandTotalPayable: calc.grandTotalPayable,
  advancePaid: calc.advancePaid, balancePayable: calc.balancePayable, paymentStatus: calc.paymentStatus,
  linkedPurchaseOrderUid: trip?.purchaseOrderUid, linkedSalesOrderUid: trip?.salesOrderUid,
  notes: (input.notes ?? "").trim(),
 };
 const ops: CloudBatchOperation[] = [
  {action:"update",table:"lorryHires",uid:current.uid,record:updated as LorryHireRecord & Record<string,unknown>,expectedRevision:current.revision},
  {action:"create",table:"auditLogs",uid:uid("audit"),record:{...audit(current.uid,"update","Updated Lorry Hire Voucher "+current.record.voucherNumber+"; voucher number retained.")},expectedRevision:0},
 ];
 const costTotal = (h:LorryHireRecord) => roundCurrency(h.agreedFreight+h.loadingCharges+h.unloadingCharges+h.waitingCharges+h.otherExpenses);
 const applyCosts = (base:Trip, h:LorryHireRecord, sign:1|-1):Trip => ({
  ...base, freightAmount:roundCurrency(Math.max(0,base.freightAmount+sign*h.agreedFreight)),
  loadingExpenses:roundCurrency(Math.max(0,base.loadingExpenses+sign*h.loadingCharges)),
  unloadingExpenses:roundCurrency(Math.max(0,base.unloadingExpenses+sign*h.unloadingCharges)),
  waitingCharges:roundCurrency(Math.max(0,(base.waitingCharges??0)+sign*h.waitingCharges)),
  otherExpenses:roundCurrency(Math.max(0,base.otherExpenses+sign*h.otherExpenses)),
  totalTripExpenses:roundCurrency(Math.max(0,base.totalTripExpenses+sign*costTotal(h))),
  lorryHireUid:sign===1?current.uid:undefined, updatedAt:now,
 });
 if (oldTripRow && oldTripRow.uid === newTripRow?.uid) {
  const base = removeLorryHireTripCosts(oldTripRow.record,current.record);
  const next = applyCosts(base,updated,1);
  ops.push({action:"update",table:"trips",uid:oldTripRow.uid,record:next as Trip & Record<string,unknown>,expectedRevision:oldTripRow.revision});
 } else {
  if (oldTripRow) {
   const oldNext = removeLorryHireTripCosts(oldTripRow.record,current.record);
   ops.push({action:"update",table:"trips",uid:oldTripRow.uid,record:{...oldNext,updatedAt:now} as Trip & Record<string,unknown>,expectedRevision:oldTripRow.revision});
  }
  if (newTripRow) {
   const next = applyCosts(newTripRow.record,updated,1);
   ops.push({action:"update",table:"trips",uid:newTripRow.uid,record:next as Trip & Record<string,unknown>,expectedRevision:newTripRow.revision});
  }
 }
 for (const rel of relations.filter(x=>x.record.targetType==="lorry_hire"&&x.record.targetUid===current.uid)) {
  ops.push({action:"delete",table:"documentRelations",uid:rel.uid,expectedRevision:rel.revision});
 }
 if (trip) {
  const relation:DocumentRelation={uid:uid("rel"),sourceType:"trip",sourceUid:trip.uid,sourceNumber:trip.tripNumber,targetType:"lorry_hire",targetUid:current.uid,targetNumber:current.record.voucherNumber,relationType:"trip_to_lorry_hire",createdAt:now};
  ops.push({action:"create",table:"documentRelations",uid:relation.uid,record:relation as DocumentRelation & Record<string,unknown>,expectedRevision:0});
 }
 if (ops.length > 40) throw new Error("Too many linked records to update this voucher atomically.");
 await applyCloudBatch(ops);
 return updated;
}
