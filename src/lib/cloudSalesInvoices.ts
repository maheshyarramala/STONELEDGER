/**
 * Cloud-native sales tax invoice and proforma workflow.
 * No Dexie reads or writes are permitted here.
 */
import type {
  AuditLogEntry, BusinessProfile, BusinessSnapshot, Customer, DocumentRelation,
  DocumentSequence, DocumentSequenceHistoryEntry, DocumentSequenceType,
  DocumentSnapshotRecord, PartySnapshot, SalesInvoice, SalesOrder, Supplier,
} from "../db/types";
import type { GstLineInput } from "./gst";
import { calculateGstDocument } from "./gst";
import { formatDocumentNumber, getFinancialYear, roundCurrency, roundWeight } from "./format";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";

export interface SaveCloudSalesInvoiceInput {
  documentKind: "tax_invoice" | "proforma_invoice";
  invoiceDate: string;
  dueDate?: string;
  paymentTermsDays?: number;
  transactionModel: SalesInvoice["transactionModel"];
  salesOrderUid?: string;
  sourceProformaUid?: string;
  customerUid: string;
  billToPartyUid?: string;
  shipToPartyUid?: string;
  shipToAddressOverride?: Customer["billingAddress"];
  supplierUid?: string;
  placeOfSupplyStateCode: string;
  reverseCharge?: boolean;
  vehicleNumber?: string;
  transporterName?: string;
  lines: GstLineInput[];
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  roundOffEnabled?: boolean;
  termsAndConditions?: string;
  declaration?: string;
  notes?: string;
}
export type CloudSalesInvoice = CloudRecord<SalesInvoice>;
type CloudSequence = CloudRecord<DocumentSequence>;

const uid = (prefix: string) => prefix + "_" + crypto.randomUUID().replace(/-/g, "");
const clone = <T,>(value: T): T => structuredClone(value);
const addDays = (date: string, days: number) => {
  const d = new Date(date + "T00:00:00");
  d.setDate(d.getDate() + Math.max(0, Math.round(days)));
  return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
};
function businessSnapshot(p: BusinessProfile): BusinessSnapshot {
  return {
    legalName:p.legalName, tradeName:p.tradeName || p.legalName, gstin:p.gstin, pan:p.pan,
    address:clone(p.address), mobile:p.mobile, email:p.email, bankDetails:clone(p.bankDetails),
    logoDataUrl:p.logoDataUrl, authorizedSignatory:p.authorizedSignatory,
  };
}
function emptyBusiness(): BusinessSnapshot {
  return { legalName:"", tradeName:"", gstin:"", pan:"", address:{line1:"",city:"",state:"",stateCode:"",pinCode:""}, mobile:"",email:"",bankDetails:{bankName:"",accountNumber:"",ifsc:"",branch:""},authorizedSignatory:"" };
}
function partySnapshot(c: Customer, address?: Customer["billingAddress"]): PartySnapshot {
  return { uid:c.uid, legalName:c.legalName, tradeName:c.tradeName || c.legalName, gstin:c.gstin, address:clone(address ?? c.billingAddress), mobile:c.mobile, email:c.email };
}
function audit(doc: SalesInvoice, action: AuditLogEntry["action"], summary: string): AuditLogEntry {
  return { uid:uid("audit"), timestamp:new Date().toISOString(), entityType:doc.documentKind === "proforma_invoice" ? "proformaInvoice" : "salesInvoice", entityUid:doc.uid, action, summary };
}
function sequenceHistory(type: DocumentSequenceType, fy: string, number: string, value: number, entityUid: string, event: DocumentSequenceHistoryEntry["event"], note: string): DocumentSequenceHistoryEntry {
  return { uid:uid("seqh"), sequenceKey:type+"::"+fy, documentType:type, financialYear:fy, sequenceValue:value, documentNumber:number, entityUid, event, note, timestamp:new Date().toISOString() };
}
function draftRef(prefix: string): string {
  return "DRAFT-"+prefix+"-"+new Date().toISOString().slice(2,10).replace(/-/g,"")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
}
async function allocate(type: DocumentSequenceType, fy: string, entityUid: string, note: string, sequences: CloudSequence[]): Promise<{number:string;value:number;sequence:DocumentSequence;operation:CloudBatchOperation;history:DocumentSequenceHistoryEntry}> {
  const key=type+"::"+fy, row=sequences.find(x=>x.record.key===key);
  const defaults:Record<string,{prefix:string;padding:number;includeFY:boolean;separator:string}> = {
    sales_invoice:{prefix:"SL-INV",padding:4,includeFY:true,separator:"/"},
    proforma_invoice:{prefix:"SL-PRO",padding:4,includeFY:true,separator:"/"},
  };
  const config=row?.record ?? {key,documentType:type,financialYear:fy,...defaults[type],currentValue:0,updatedAt:""};
  const value=config.currentValue+1, now=new Date().toISOString();
  const number=formatDocumentNumber({prefix:config.prefix,financialYear:fy,sequence:value,padding:config.padding,includeFY:config.includeFY,separator:config.separator});
  const sequence:DocumentSequence={...config,currentValue:value,updatedAt:now};
  const operation:CloudBatchOperation=row
    ? {action:"update",table:"documentSequences",uid:row.uid,record:{...sequence,uid:row.uid},expectedRevision:row.revision}
    : {action:"create",table:"documentSequences",uid:key,record:{...sequence,uid:key},expectedRevision:0};
  return {number,value,sequence,operation,history:sequenceHistory(type,fy,number,value,entityUid,"allocated",note)};
}
function validateSalesOrderInvoiceQuantities(
  order: SalesOrder,
  invoiceLines: Array<{ sourceOrderLineId?: string; productUid: string; productName: string; quantity: number }>,
  existingInvoices: CloudRecord<SalesInvoice>[],
  excludeInvoiceUid?: string,
): void {
  const orderLines = new Map(order.items.map((line) => [line.id, line]));
  const previouslyInvoiced: Record<string, number> = {};
  for (const row of existingInvoices) {
    const invoice = row.record;
    if (invoice.documentKind !== "tax_invoice" || invoice.salesOrderUid !== order.uid ||
        invoice.status === "cancelled" || invoice.status === "draft" || invoice.uid === excludeInvoiceUid) continue;
    for (const line of invoice.items) {
      if (!line.sourceOrderLineId) continue;
      previouslyInvoiced[line.sourceOrderLineId] = roundWeight((previouslyInvoiced[line.sourceOrderLineId] || 0) + line.quantity);
    }
  }
  const requested: Record<string, number> = {};
  for (const line of invoiceLines) {
    if (!line.sourceOrderLineId) continue;
    const source = orderLines.get(line.sourceOrderLineId);
    if (!source) throw new Error(line.productName + ": invoice line references a Sales Order line that does not belong to " + order.orderNumber + ".");
    if (source.productUid !== line.productUid) throw new Error(line.productName + ": product does not match the referenced Sales Order line.");
    requested[source.id] = roundWeight((requested[source.id] || 0) + line.quantity);
  }
  for (const [lineId, quantity] of Object.entries(requested)) {
    const source = orderLines.get(lineId)!;
    const remaining = Math.max(0, roundWeight(source.quantity - (previouslyInvoiced[lineId] || 0)));
    if (quantity - remaining > 0.0005) throw new Error(source.productName + ": combined invoice quantity exceeds remaining Sales Order quantity (" + remaining + ").");
  }
}

export async function loadCloudSalesInvoiceRecords(kind?: SalesInvoice["documentKind"]): Promise<CloudSalesInvoice[]> {
  const rows=await listAllCloudRecords<SalesInvoice>("salesInvoices");
  return rows.filter(x=>!kind || x.record.documentKind===kind).sort((a,b)=>b.record.createdAt.localeCompare(a.record.createdAt));
}
export async function getCloudSalesOrderInvoicedQuantities(orderUid:string,excludeUid?:string):Promise<Record<string,number>> {
  const rows=await listAllCloudRecords<SalesInvoice>("salesInvoices"), totals:Record<string,number>={};
  for(const row of rows){const inv=row.record;if(inv.documentKind!=="tax_invoice"||inv.salesOrderUid!==orderUid||inv.status==="cancelled"||inv.status==="draft"||inv.uid===excludeUid)continue;
    for(const line of inv.items){const key=line.sourceOrderLineId||line.productUid;totals[key]=roundWeight((totals[key]||0)+line.quantity);}
  } return totals;
}
export async function saveCloudSalesInvoiceDraft(input:SaveCloudSalesInvoiceInput,current?:CloudSalesInvoice):Promise<SalesInvoice>{
  if(!input.lines.length)throw new Error("Add at least one line item.");
  if(current && (current.record.isImmutable||current.record.status!=="draft"||current.record.documentKind!==input.documentKind))throw new Error("Only editable draft documents of the same type can be changed.");
  const [profiles,customers,suppliers,orders,allInvoices,sequences]=await Promise.all([
    listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<Customer>("customers"),
    listAllCloudRecords<Supplier>("suppliers"),listAllCloudRecords<SalesOrder>("salesOrders"),
    listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<DocumentSequence & {uid:string}>("documentSequences"),
  ]);
  const profileRows=profiles.map(x=>x.record), profile=profileRows.filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0]??profileRows.sort((a,b)=>(b.version??1)-(a.version??1))[0];
  const customer=customers.find(x=>x.record.uid===input.customerUid)?.record;if(!customer)throw new Error("Selected customer was not found in the cloud.");
  const bill=customers.find(x=>x.record.uid===(input.billToPartyUid||customer.uid))?.record??customer;
  const ship=customers.find(x=>x.record.uid===(input.shipToPartyUid||customer.uid))?.record??customer;
  const order=input.salesOrderUid?orders.find(x=>x.record.uid===input.salesOrderUid)?.record:undefined;
  if(input.salesOrderUid&&!order)throw new Error("Linked Sales Order was not found in the cloud.");
  const supplier=input.supplierUid?suppliers.find(x=>x.record.uid===input.supplierUid)?.record:undefined;
  const biz=profile?businessSnapshot(profile):emptyBusiness();
  const billSnap=partySnapshot(bill);
  const shipAddress=input.shipToAddressOverride??order?.deliveryAddressSnapshot??ship.deliveryAddresses?.find(x=>x.isDefault)??ship.billingAddress;
  const shipSnap=partySnapshot(ship,shipAddress);
  const gst=calculateGstDocument({supplierStateCode:biz.address.stateCode,placeOfSupplyStateCode:input.placeOfSupplyStateCode,lines:input.lines,invoiceDiscountPercent:input.invoiceDiscountPercent,invoiceDiscountAmount:input.invoiceDiscountAmount,roundOffEnabled:input.roundOffEnabled!==false,requireGstRateForAllLines:true});
  const fy=getFinancialYear(input.invoiceDate), terms=input.paymentTermsDays??order?.paymentTermsDays??customer.paymentTermsDays??0;
  const now=new Date().toISOString(), due=input.dueDate||addDays(input.invoiceDate,terms);
  if (input.documentKind === "tax_invoice" && order) validateSalesOrderInvoiceQuantities(order, gst.items, allInvoices, current?.record.uid);
  if(current){
    const old=current.record;
    const updated:SalesInvoice={...old,updatedAt:now,invoiceDate:input.invoiceDate,financialYear:fy,dueDate:due,paymentTermsDays:terms,transactionModel:input.transactionModel,salesOrderUid:order?.uid??"",salesOrderNumber:order?.orderNumber??"",supplierUid:supplier?.uid??"",supplierNameSnapshot:supplier?.factoryName??"",businessSnapshot:biz,customerUid:customer.uid,billToSnapshot:billSnap,shipToSnapshot:shipSnap,placeOfSupplyStateCode:gst.placeOfSupplyStateCode,placeOfSupplyStateName:gst.placeOfSupplyStateName,supplyType:gst.supplyType,isInterState:gst.isInterState,reverseCharge:Boolean(input.reverseCharge),vehicleNumber:input.vehicleNumber?.replace(/\s+/g,"").toUpperCase()||undefined,transporterName:input.transporterName?.trim()||undefined,items:gst.items,subtotal:gst.subtotal,lineDiscountTotal:gst.lineDiscountTotal,invoiceDiscountPercent:input.invoiceDiscountPercent??0,invoiceDiscountAmount:gst.invoiceDiscountAmount,discountTotal:gst.discountTotal,taxableValue:gst.taxableValue,cgstTotal:gst.cgstTotal,sgstTotal:gst.sgstTotal,igstTotal:gst.igstTotal,taxTotal:gst.taxTotal,roundOffEnabled:gst.roundOffEnabled,roundOff:gst.roundOff,totalAmount:gst.totalAmount,amountInWords:gst.amountInWords,balanceDue:0,termsAndConditions:input.termsAndConditions?.trim()??"",declaration:input.declaration?.trim()??"",validationWarnings:[...gst.validationErrors,...gst.validationWarnings],notes:(input.notes??"").trim()};
    const ev=audit(updated,"update","Updated draft "+updated.invoiceNumber+" (Rs."+updated.totalAmount+").");
    await applyCloudBatch([{action:"update",table:"salesInvoices",uid:old.uid,record:{...updated},expectedRevision:current.revision},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}]);return updated;
  }
  const docUid=uid(input.documentKind==="proforma_invoice"?"pro":"sinv");
  let number=draftRef("TI"), seqOp:CloudBatchOperation|undefined, hist:DocumentSequenceHistoryEntry|undefined;
  if(input.documentKind==="proforma_invoice"){const allocation=await allocate("proforma_invoice",fy,docUid,"Allocated proforma invoice number.",sequences as CloudSequence[]);number=allocation.number;seqOp=allocation.operation;hist=allocation.history;}
  const record:SalesInvoice={uid:docUid,createdAt:now,updatedAt:now,invoiceNumber:number,financialYear:fy,invoiceDate:input.invoiceDate,documentKind:input.documentKind,sourceProformaUid:input.sourceProformaUid,transactionModel:input.transactionModel,salesOrderUid:order?.uid??"",salesOrderNumber:order?.orderNumber??"",supplierUid:supplier?.uid??"",supplierNameSnapshot:supplier?.factoryName??"",dispatchUids:[],businessSnapshot:biz,customerUid:customer.uid,billToSnapshot:billSnap,shipToSnapshot:shipSnap,placeOfSupplyStateCode:gst.placeOfSupplyStateCode,placeOfSupplyStateName:gst.placeOfSupplyStateName,supplyType:gst.supplyType,isInterState:gst.isInterState,reverseCharge:Boolean(input.reverseCharge),vehicleNumber:input.vehicleNumber?.replace(/\s+/g,"").toUpperCase()||undefined,transporterName:input.transporterName?.trim()||undefined,items:gst.items,subtotal:gst.subtotal,lineDiscountTotal:gst.lineDiscountTotal,invoiceDiscountPercent:input.invoiceDiscountPercent??0,invoiceDiscountAmount:gst.invoiceDiscountAmount,discountTotal:gst.discountTotal,taxableValue:gst.taxableValue,cgstTotal:gst.cgstTotal,sgstTotal:gst.sgstTotal,igstTotal:gst.igstTotal,taxTotal:gst.taxTotal,roundOffEnabled:gst.roundOffEnabled,roundOff:gst.roundOff,totalAmount:gst.totalAmount,amountInWords:gst.amountInWords,receivedAmount:0,balanceDue:0,dueDate:due,paymentTermsDays:terms,termsAndConditions:input.termsAndConditions?.trim()??profile?.defaultInvoiceTerms??"",declaration:input.declaration?.trim()??profile?.defaultGstNote??"",validationWarnings:[...gst.validationErrors,...gst.validationWarnings],isImmutable:false,status:"draft",notes:(input.notes??"").trim()};
  const ev=audit(record,"create","Created draft "+(input.documentKind==="proforma_invoice"?"Proforma":"Tax Invoice")+" "+number+" for "+billSnap.legalName+" (Rs."+record.totalAmount+").");
  const ops:CloudBatchOperation[]=[{action:"create",table:"salesInvoices",uid:record.uid,record:{...record},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
  if(seqOp&&hist){ops.push(seqOp,{action:"create",table:"documentSequenceHistory",uid:hist.uid,record:{...hist},expectedRevision:0});}
  if(order){const rel:DocumentRelation={uid:uid("rel"),sourceType:"sales_order",sourceUid:order.uid,sourceNumber:order.orderNumber,targetType:record.documentKind,targetUid:record.uid,targetNumber:record.invoiceNumber,relationType:input.documentKind==="proforma_invoice"?"order_to_proforma":"order_to_invoice",createdAt:now};ops.push({action:"create",table:"documentRelations",uid:rel.uid,record:{...rel},expectedRevision:0});}
  await applyCloudBatch(ops);return record;
}
function validateBusiness(p:BusinessProfile|undefined):string[]{if(!p)return["Business Profile is not configured."];const e:string[]=[];if(!p.legalName.trim())e.push("Business legal name is missing.");if(!p.address.stateCode.trim())e.push("Business state code is missing.");if(p.gstRegistrationType!=="unregistered"&&!p.gstin.trim())e.push("Business GSTIN is missing.");return e;}
export async function finalizeCloudSalesInvoice(current:CloudSalesInvoice):Promise<SalesInvoice>{
  const existing=current.record;if(existing.documentKind!=="tax_invoice"||existing.status!=="draft"||existing.isImmutable)throw new Error("Only editable draft Tax Invoices can be finalized.");
  const [profiles,orders,allInvoices,sequences]=await Promise.all([listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<SalesOrder>("salesOrders"),listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<DocumentSequence&{uid:string}>("documentSequences")]);
  const ps=profiles.map(x=>x.record),profile=ps.filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0]??ps.sort((a,b)=>(b.version??1)-(a.version??1))[0];
  const errors=validateBusiness(profile);if(errors.length)throw new Error(errors.join(" "));
  const biz=businessSnapshot(profile!);
  const gst=calculateGstDocument({supplierStateCode:biz.address.stateCode,placeOfSupplyStateCode:existing.placeOfSupplyStateCode,lines:existing.items.map(x=>({id:x.id,productUid:x.productUid,productName:x.productName,description:x.description,hsnCode:x.hsnCode,unit:x.unit,customUnitLabel:x.customUnitLabel,sourceOrderLineId:x.sourceOrderLineId,sourceProformaLineId:x.sourceProformaLineId,quantity:x.quantity,rate:x.rate,discountPercent:x.discountPercent,discountAmount:x.discountAmount,gstRatePercent:x.gstRateConfigured===false?null:x.gstRatePercent})),invoiceDiscountPercent:existing.invoiceDiscountPercent,invoiceDiscountAmount:(existing.invoiceDiscountPercent??0)>0?0:existing.invoiceDiscountAmount,roundOffEnabled:existing.roundOffEnabled!==false,requireGstRateForAllLines:true});
  if(!gst.validForFinalization)throw new Error("Cannot finalize invoice: "+gst.validationErrors.join(" "));
  const order=orders.find(x=>x.record.uid===existing.salesOrderUid)?.record;
  if (order) validateSalesOrderInvoiceQuantities(order, gst.items, allInvoices, existing.uid);
  const fy=getFinancialYear(existing.invoiceDate),alloc=await allocate("sales_invoice",fy,existing.uid,"Finalized tax invoice.",sequences as CloudSequence[]),now=new Date().toISOString();
  const finalized:SalesInvoice={...existing,invoiceNumber:alloc.number,financialYear:fy,updatedAt:now,finalizedAt:now,businessSnapshot:biz,placeOfSupplyStateCode:gst.placeOfSupplyStateCode,placeOfSupplyStateName:gst.placeOfSupplyStateName,supplyType:gst.supplyType,isInterState:gst.isInterState,items:gst.items,subtotal:gst.subtotal,lineDiscountTotal:gst.lineDiscountTotal,invoiceDiscountAmount:gst.invoiceDiscountAmount,discountTotal:gst.discountTotal,taxableValue:gst.taxableValue,cgstTotal:gst.cgstTotal,sgstTotal:gst.sgstTotal,igstTotal:gst.igstTotal,taxTotal:gst.taxTotal,roundOff:gst.roundOff,totalAmount:gst.totalAmount,amountInWords:gst.amountInWords,balanceDue:roundCurrency(gst.totalAmount-(existing.receivedAmount??0)),validationWarnings:gst.validationWarnings,isImmutable:true,status:"finalized"};
  const snap:DocumentSnapshotRecord={uid:uid("snap"),documentType:"tax_invoice",documentUid:finalized.uid,documentNumber:finalized.invoiceNumber,financialYear:fy,snapshotVersion:1,businessSnapshot:biz,partySnapshot:clone(finalized.billToSnapshot),shipToSnapshot:clone(finalized.shipToSnapshot),documentPayloadJson:JSON.stringify(finalized),sealedAt:now};
  finalized.businessSnapshotId=snap.uid;
  const ev=audit(finalized,"finalize","Finalized Tax Invoice "+finalized.invoiceNumber+" (Rs."+finalized.totalAmount+"); immutable snapshot sealed.");
  const ops:CloudBatchOperation[]=[{action:"update",table:"salesInvoices",uid:finalized.uid,record:{...finalized},expectedRevision:current.revision},alloc.operation,{action:"create",table:"documentSequenceHistory",uid:alloc.history.uid,record:{...alloc.history},expectedRevision:0},{action:"create",table:"documentSnapshots",uid:snap.uid,record:{...snap},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
  const relations=await listAllCloudRecords<DocumentRelation>("documentRelations");
  for(const row of relations.filter(x=>x.record.targetUid===finalized.uid)){const rel={...row.record,targetNumber:finalized.invoiceNumber};ops.push({action:"update",table:"documentRelations",uid:row.uid,record:{...rel},expectedRevision:row.revision});}
  await applyCloudBatch(ops);return finalized;
}
export async function issueCloudProforma(current:CloudSalesInvoice):Promise<SalesInvoice>{
  const old=current.record;if(old.documentKind!=="proforma_invoice"||old.status==="cancelled"||old.status==="converted"||old.isImmutable)throw new Error("This Proforma Invoice cannot be issued.");
  const now=new Date().toISOString(),issued:SalesInvoice={...old,updatedAt:now,finalizedAt:now,balanceDue:0,isImmutable:true,status:"issued"};
  const snap:DocumentSnapshotRecord={uid:uid("snap"),documentType:"proforma_invoice",documentUid:issued.uid,documentNumber:issued.invoiceNumber,financialYear:issued.financialYear,snapshotVersion:1,businessSnapshot:issued.businessSnapshot,partySnapshot:clone(issued.billToSnapshot),shipToSnapshot:clone(issued.shipToSnapshot),documentPayloadJson:JSON.stringify(issued),sealedAt:now};issued.businessSnapshotId=snap.uid;
  const history=sequenceHistory("proforma_invoice",issued.financialYear,issued.invoiceNumber,0,issued.uid,"finalized","Issued proforma; no receivable and no tax invoice sequence consumed.");
  const ev=audit(issued,"finalize","Issued Proforma Invoice "+issued.invoiceNumber+" (no receivable).");
  await applyCloudBatch([{action:"update",table:"salesInvoices",uid:issued.uid,record:{...issued},expectedRevision:current.revision},{action:"create",table:"documentSnapshots",uid:snap.uid,record:{...snap},expectedRevision:0},{action:"create",table:"documentSequenceHistory",uid:history.uid,record:{...history},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}]);return issued;
}
export async function cancelCloudSalesDocument(current:CloudSalesInvoice,reason:string):Promise<SalesInvoice>{
  if(reason.trim().length<5)throw new Error("Provide a cancellation reason (minimum 5 characters).");if(current.record.status==="cancelled")throw new Error("Document is already cancelled.");
  const old=current.record;
  if(old.documentKind==="tax_invoice"&&old.status!=="draft"){
    const [paymentAllocs,advanceAllocs,allInvoices]=await Promise.all([
      listAllCloudRecords<import("../db/types").PaymentAllocationRecord>("paymentAllocations"),
      listAllCloudRecords<import("../db/types").AdvanceAllocationRecord>("advanceAllocations"),
      listAllCloudRecords<SalesInvoice>("salesInvoices"),
    ]);
    if((old.receivedAmount??0)>0.01)throw new Error("Cannot cancel a Tax Invoice with recorded receipts. Reverse allocated payments/advances first.");
    if(paymentAllocs.some(x=>x.record.status==="active"&&x.record.targetType==="sales_invoice"&&x.record.targetUid===old.uid))throw new Error("Cannot cancel a Tax Invoice with active payment allocations. Reverse or reallocate payments first.");
    if(advanceAllocs.some(x=>x.record.status==="active"&&x.record.targetType==="sales_invoice"&&x.record.targetUid===old.uid))throw new Error("Cannot cancel a Tax Invoice with active advance allocations. Reverse advance adjustments first.");
    if(allInvoices.some(x=>x.record.originalInvoiceUid===old.uid&&(x.record.documentKind==="credit_note"||x.record.documentKind==="debit_note")&&x.record.status!=="cancelled"))throw new Error("Cannot cancel a Tax Invoice with active Credit/Debit Notes linked. Cancel those notes first.");
  }
  const now=new Date().toISOString(),updated:SalesInvoice={...old,status:"cancelled",isImmutable:true,balanceDue:0,cancelledAt:now,cancellationReason:reason.trim(),updatedAt:now};
  const type:DocumentSequenceType=old.documentKind==="proforma_invoice"?"proforma_invoice":"sales_invoice",history=sequenceHistory(type,old.financialYear,old.invoiceNumber,0,old.uid,"cancelled","Cancelled: "+reason.trim()+"; number preserved."),ev=audit(updated,"cancel","Cancelled "+old.invoiceNumber+": "+reason.trim());
  await applyCloudBatch([{action:"update",table:"salesInvoices",uid:old.uid,record:{...updated},expectedRevision:current.revision},{action:"create",table:"documentSequenceHistory",uid:history.uid,record:{...history},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}]);return updated;
}
export async function deleteCloudSalesDraft(current:CloudSalesInvoice):Promise<void>{
  const old=current.record;if(old.status!=="draft"||old.isImmutable)throw new Error("Only unfinalized drafts can be deleted.");
  const [rows,rels]=await Promise.all([listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<DocumentRelation>("documentRelations")]);
  if(rows.some(x=>x.record.originalInvoiceUid===old.uid))throw new Error("Cannot delete: adjustment notes reference this document.");
  const ev=audit(old,"delete","Deleted draft "+old.invoiceNumber+".");
  const ops:CloudBatchOperation[]=[{action:"delete",table:"salesInvoices",uid:old.uid,expectedRevision:current.revision},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
  for(const row of rels.filter(x=>x.record.targetUid===old.uid))ops.push({action:"delete",table:"documentRelations",uid:row.uid,expectedRevision:row.revision});
  await applyCloudBatch(ops);
}

export async function convertCloudProformaToTaxInvoiceDraft(
  proformaUid:string,
  invoiceDate:string=new Date().toISOString().slice(0,10),
):Promise<{proforma:SalesInvoice;taxInvoiceDraft:SalesInvoice}>{
 const [invoices,profiles,orders]=await Promise.all([listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<SalesOrder>("salesOrders")]);
 const source=invoices.find(x=>x.record.uid===proformaUid);if(!source)throw new Error("Proforma invoice was not found in the cloud.");
 const proforma=source.record;if(proforma.documentKind!=="proforma_invoice")throw new Error("Only Proforma Invoices can be converted.");
 if(proforma.status==="cancelled"||proforma.status==="converted"||proforma.convertedToInvoiceUid)throw new Error("This Proforma Invoice has already been cancelled or converted.");
 if (proforma.salesOrderUid) {
  const order = orders.find((x) => x.record.uid === proforma.salesOrderUid)?.record;
  if (order) validateSalesOrderInvoiceQuantities(order, proforma.items, invoices);
 }
 const ps=profiles.map(x=>x.record),profile=ps.filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0]??ps.sort((a,b)=>(b.version??1)-(a.version??1))[0];
 const now=new Date().toISOString(),fy=getFinancialYear(invoiceDate),draftUid=uid("sinv");
 const draft:SalesInvoice={...clone(proforma),id:undefined,uid:draftUid,createdAt:now,updatedAt:now,invoiceNumber:draftRef("TI"),financialYear:fy,invoiceDate,documentKind:"tax_invoice",sourceProformaUid:proforma.uid,sourceProformaNumber:proforma.invoiceNumber,convertedToInvoiceUid:undefined,convertedToInvoiceNumber:undefined,convertedAt:undefined,businessSnapshot:profile?businessSnapshot(profile):proforma.businessSnapshot,businessSnapshotId:undefined,receivedAmount:0,balanceDue:0,isImmutable:false,status:"draft",finalizedAt:undefined,items:proforma.items.map(item=>({...item,id:uid("li"),sourceProformaLineId:item.id}))};
 const updatedProforma:SalesInvoice={...proforma,updatedAt:now,status:"converted",isImmutable:true,convertedToInvoiceUid:draft.uid,convertedToInvoiceNumber:draft.invoiceNumber,convertedAt:now};
 const ev1=audit(updatedProforma,"update","Converted Proforma "+proforma.invoiceNumber+" to Draft Tax Invoice "+draft.invoiceNumber+"; original retained.");
 const ev2=audit(draft,"create","Created Draft Tax Invoice "+draft.invoiceNumber+" from Proforma "+proforma.invoiceNumber+".");
 const ops:CloudBatchOperation[]=[{action:"update",table:"salesInvoices",uid:proforma.uid,record:{...updatedProforma},expectedRevision:source.revision},{action:"create",table:"salesInvoices",uid:draft.uid,record:{...draft},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev1.uid,record:{...ev1},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev2.uid,record:{...ev2},expectedRevision:0}];
 const rel1:DocumentRelation={uid:uid("rel"),sourceType:"proforma_invoice",sourceUid:proforma.uid,sourceNumber:proforma.invoiceNumber,targetType:"tax_invoice",targetUid:draft.uid,targetNumber:draft.invoiceNumber,relationType:"proforma_to_invoice",createdAt:now};
 ops.push({action:"create",table:"documentRelations",uid:rel1.uid,record:{...rel1},expectedRevision:0});
 if(draft.salesOrderUid&&draft.salesOrderNumber){const rel2:DocumentRelation={uid:uid("rel"),sourceType:"sales_order",sourceUid:draft.salesOrderUid,sourceNumber:draft.salesOrderNumber,targetType:"tax_invoice",targetUid:draft.uid,targetNumber:draft.invoiceNumber,relationType:"order_to_invoice",createdAt:now};ops.push({action:"create",table:"documentRelations",uid:rel2.uid,record:{...rel2},expectedRevision:0});}
 await applyCloudBatch(ops);return {proforma:updatedProforma,taxInvoiceDraft:draft};
}
