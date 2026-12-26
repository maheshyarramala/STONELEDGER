/**
 * Cloud-native Credit / Debit Note repository.
 * Original tax invoices remain immutable; adjustment notes are separately numbered
 * and linked through document relations and immutable snapshots.
 */
import type { AuditLogEntry, DocumentRelation, DocumentSequence, DocumentSequenceHistoryEntry, DocumentSnapshotRecord, SalesInvoice } from "../db/types";
import type { GstLineInput } from "./gst";
import { calculateGstDocument } from "./gst";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";

export interface SaveCloudAdjustmentNoteInput {
  documentKind:"credit_note"|"debit_note";
  originalInvoiceUid:string;
  invoiceDate:string;
  adjustmentType:"partial"|"full";
  adjustmentReason:string;
  lines:GstLineInput[];
  roundOffEnabled?:boolean;
  notes?:string;
}
export type CloudAdjustmentNote=CloudRecord<SalesInvoice>;
type CloudSequence=CloudRecord<DocumentSequence>;
const uid=(p:string)=>p+"_"+crypto.randomUUID().replace(/-/g,"");
function draftRef(kind:"credit_note"|"debit_note"):string {
 const prefix=kind==="credit_note"?"CN":"DN";
 return "DRAFT-"+prefix+"-"+new Date().toISOString().slice(2,10).replace(/-/g,"")+"-"+crypto.randomUUID().slice(0,6).toUpperCase();
}
const clone=<T,>(v:T):T=>structuredClone(v);
function audit(doc:SalesInvoice,action:AuditLogEntry["action"],summary:string):AuditLogEntry{
 return {uid:uid("audit"),timestamp:new Date().toISOString(),entityType:doc.documentKind==="credit_note"?"creditNote":"debitNote",entityUid:doc.uid,action,summary};
}
function history(type:"credit_note"|"debit_note",fy:string,num:string,value:number,entityUid:string,event:DocumentSequenceHistoryEntry["event"],note:string):DocumentSequenceHistoryEntry{
 return {uid:uid("seqh"),sequenceKey:type+"::"+fy,documentType:type,financialYear:fy,sequenceValue:value,documentNumber:num,entityUid,event,note,timestamp:new Date().toISOString()};
}
async function allocate(type:"credit_note"|"debit_note",fy:string,entityUid:string,sequences:CloudSequence[]){
 const key=type+"::"+fy,row=sequences.find(x=>x.record.key===key);
 const defaults=type==="credit_note"?{prefix:"SL-CN",padding:4,includeFY:true,separator:"/"}:{prefix:"SL-DN",padding:4,includeFY:true,separator:"/"};
 const config=row?.record??{key,documentType:type,financialYear:fy,...defaults,currentValue:0,updatedAt:""};
 const value=config.currentValue+1,number=formatDocumentNumber({prefix:config.prefix,financialYear:fy,sequence:value,padding:config.padding,includeFY:config.includeFY,separator:config.separator}),now=new Date().toISOString();
 const sequence:DocumentSequence={...config,currentValue:value,updatedAt:now};
 const operation:CloudBatchOperation=row?{action:"update",table:"documentSequences",uid:row.uid,record:{...sequence,uid:row.uid},expectedRevision:row.revision}:{action:"create",table:"documentSequences",uid:key,record:{...sequence,uid:key},expectedRevision:0};
 return {number,value,operation};
}
export async function loadCloudAdjustmentNotes(originalInvoiceUid?:string):Promise<CloudAdjustmentNote[]>{
 const rows=await listAllCloudRecords<SalesInvoice>("salesInvoices");
 return rows.filter(x=>(x.record.documentKind==="credit_note"||x.record.documentKind==="debit_note")&&(!originalInvoiceUid||x.record.originalInvoiceUid===originalInvoiceUid)).sort((a,b)=>b.record.createdAt.localeCompare(a.record.createdAt));
}
export async function getCloudOriginalInvoiceAdjustedTotals(originalUid:string,excludeNoteUid?:string):Promise<{creditTotal:number;debitTotal:number;notes:SalesInvoice[]}>{
 const rows=await loadCloudAdjustmentNotes(originalUid);
 const notes=rows.map(x=>x.record).filter(x=>x.status!=="draft"&&x.status!=="cancelled"&&x.uid!==excludeNoteUid);
 return {creditTotal:roundCurrency(notes.filter(x=>x.documentKind==="credit_note").reduce((s,x)=>s+x.totalAmount,0)),debitTotal:roundCurrency(notes.filter(x=>x.documentKind==="debit_note").reduce((s,x)=>s+x.totalAmount,0)),notes};
}
export async function saveCloudAdjustmentNoteDraft(input:SaveCloudAdjustmentNoteInput,current?:CloudAdjustmentNote):Promise<SalesInvoice>{
 if(!input.originalInvoiceUid)throw new Error("Link an original finalized tax invoice.");
 if(input.adjustmentReason.trim().length<5)throw new Error("Enter a clear reason (minimum 5 characters).");
 if(!input.lines.length)throw new Error("Add at least one adjustment line item.");
 if(current&&(current.record.status!=="draft"||current.record.isImmutable||current.record.documentKind!==input.documentKind))throw new Error("Only an editable draft of the same note type can be changed.");
 const [invoices,profiles]=await Promise.all([listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<import("../db/types").BusinessProfile>("businessProfiles")]);
 const original=invoices.find(x=>x.record.uid===input.originalInvoiceUid)?.record;
 if(!original)throw new Error("Referenced original invoice was not found in the cloud.");
 if(original.documentKind!=="tax_invoice"||original.status==="draft"||original.status==="cancelled")throw new Error("Credit and Debit Notes require an issued or finalized Tax Invoice.");
 const p=profiles.map(x=>x.record).filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0]??profiles.map(x=>x.record).sort((a,b)=>(b.version??1)-(a.version??1))[0];
 const biz=original.businessSnapshot??(p?{legalName:p.legalName,tradeName:p.tradeName||p.legalName,gstin:p.gstin,pan:p.pan,address:clone(p.address),mobile:p.mobile,email:p.email,bankDetails:clone(p.bankDetails),logoDataUrl:p.logoDataUrl,authorizedSignatory:p.authorizedSignatory}:undefined);
 if(!biz)throw new Error("Original invoice has no business snapshot. Cannot create a compliant adjustment note.");
 const gst=calculateGstDocument({supplierStateCode:biz.address.stateCode,placeOfSupplyStateCode:original.placeOfSupplyStateCode,lines:input.lines,roundOffEnabled:input.roundOffEnabled!==false,requireGstRateForAllLines:true});
 if(gst.totalAmount<=0)throw new Error("Adjustment note total must be greater than zero.");
 const rows=await loadCloudAdjustmentNotes(original.uid),adjusted=rows.map(x=>x.record).filter(x=>x.status!=="draft"&&x.status!=="cancelled"&&x.uid!==current?.record.uid);
 const creditTotal=roundCurrency(adjusted.filter(x=>x.documentKind==="credit_note").reduce((s,x)=>s+x.totalAmount,0));
 if(input.documentKind==="credit_note"&&roundCurrency(creditTotal+gst.totalAmount)-original.totalAmount>1)throw new Error("Credit note exceeds original invoice value. Original: Rs."+original.totalAmount.toFixed(2)+", existing credits: Rs."+creditTotal.toFixed(2)+", this note: Rs."+gst.totalAmount.toFixed(2)+".");
 const fy=getFinancialYear(input.invoiceDate),now=new Date().toISOString();
 if(current){
  const old=current.record,updated:SalesInvoice={...old,updatedAt:now,invoiceDate:input.invoiceDate,financialYear:fy,originalInvoiceUid:original.uid,originalInvoiceNumber:original.invoiceNumber,adjustmentType:input.adjustmentType,adjustmentReason:input.adjustmentReason.trim(),items:gst.items,subtotal:gst.subtotal,lineDiscountTotal:gst.lineDiscountTotal,discountTotal:gst.discountTotal,taxableValue:gst.taxableValue,cgstTotal:gst.cgstTotal,sgstTotal:gst.sgstTotal,igstTotal:gst.igstTotal,taxTotal:gst.taxTotal,roundOffEnabled:gst.roundOffEnabled,roundOff:gst.roundOff,totalAmount:gst.totalAmount,amountInWords:gst.amountInWords,validationWarnings:[...gst.validationErrors,...gst.validationWarnings],notes:(input.notes??"").trim()};
  const ev=audit(updated,"update","Updated draft "+updated.documentKind+" "+updated.invoiceNumber+".");
  await applyCloudBatch([{action:"update",table:"salesInvoices",uid:old.uid,record:{...updated},expectedRevision:current.revision},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}]);return updated;
 }
 const record:SalesInvoice={uid:uid(input.documentKind==="credit_note"?"cn":"dn"),createdAt:now,updatedAt:now,invoiceNumber:draftRef(input.documentKind),financialYear:fy,invoiceDate:input.invoiceDate,documentKind:input.documentKind,originalInvoiceUid:original.uid,originalInvoiceNumber:original.invoiceNumber,transactionModel:original.transactionModel,salesOrderUid:original.salesOrderUid,salesOrderNumber:original.salesOrderNumber,dispatchUids:[],businessSnapshot:clone(biz),customerUid:original.customerUid,billToSnapshot:clone(original.billToSnapshot),shipToSnapshot:clone(original.shipToSnapshot),placeOfSupplyStateCode:original.placeOfSupplyStateCode,placeOfSupplyStateName:original.placeOfSupplyStateName,supplyType:original.supplyType,isInterState:original.isInterState,reverseCharge:original.reverseCharge,items:gst.items,subtotal:gst.subtotal,lineDiscountTotal:gst.lineDiscountTotal,discountTotal:gst.discountTotal,taxableValue:gst.taxableValue,cgstTotal:gst.cgstTotal,sgstTotal:gst.sgstTotal,igstTotal:gst.igstTotal,taxTotal:gst.taxTotal,roundOffEnabled:gst.roundOffEnabled,roundOff:gst.roundOff,totalAmount:gst.totalAmount,amountInWords:gst.amountInWords,receivedAmount:0,balanceDue:0,adjustmentType:input.adjustmentType,adjustmentReason:input.adjustmentReason.trim(),validationWarnings:[...gst.validationErrors,...gst.validationWarnings],isImmutable:false,status:"draft",notes:(input.notes??"").trim()};
 const ev=audit(record,"create","Created draft "+input.documentKind+" "+record.invoiceNumber+" against "+original.invoiceNumber+".");
 const rel:DocumentRelation={uid:uid("rel"),sourceType:"tax_invoice",sourceUid:original.uid,sourceNumber:original.invoiceNumber,targetType:input.documentKind,targetUid:record.uid,targetNumber:record.invoiceNumber,relationType:input.documentKind==="credit_note"?"invoice_to_credit_note":"invoice_to_debit_note",createdAt:now};
 await applyCloudBatch([{action:"create",table:"salesInvoices",uid:record.uid,record:{...record},expectedRevision:0},{action:"create",table:"documentRelations",uid:rel.uid,record:{...rel},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}]);return record;
}
export async function finalizeCloudAdjustmentNote(current:CloudAdjustmentNote):Promise<SalesInvoice>{
 const old=current.record;if((old.documentKind!=="credit_note"&&old.documentKind!=="debit_note")||old.status!=="draft"||old.isImmutable)throw new Error("Only editable draft adjustment notes can be finalized.");
 if(!old.originalInvoiceUid)throw new Error("Original invoice reference is missing.");
 const rows=await listAllCloudRecords<SalesInvoice>("salesInvoices"),originalRow=rows.find(x=>x.record.uid===old.originalInvoiceUid),original=originalRow?.record;
 if(!original||original.documentKind!=="tax_invoice"||original.status==="cancelled")throw new Error("Referenced original Tax Invoice is missing or cancelled.");
 const missing=old.items.filter(x=>x.gstRateConfigured===false);if(missing.length)throw new Error("Cannot finalize note: GST rate missing on "+missing.map(x=>x.productName).join(", ")+".");
 if(old.documentKind==="credit_note"){const totals=await getCloudOriginalInvoiceAdjustedTotals(original.uid,old.uid);if(roundCurrency(totals.creditTotal+old.totalAmount)-original.totalAmount>1)throw new Error("Credit note exceeds the remaining original invoice value.");}
 const type=old.documentKind,fy=getFinancialYear(old.invoiceDate),sequences=await listAllCloudRecords<DocumentSequence>("documentSequences"),alloc=await allocate(type,fy,old.uid,sequences as CloudSequence[]),now=new Date().toISOString();
 const totals=await getCloudOriginalInvoiceAdjustedTotals(original.uid,old.uid);
 const creditTotal=roundCurrency(totals.creditTotal+(type==="credit_note"?old.totalAmount:0));
 const debitTotal=roundCurrency(totals.debitTotal+(type==="debit_note"?old.totalAmount:0));
 const adjustedTotal=roundCurrency(Math.max(0,original.totalAmount+debitTotal-creditTotal));
 const received=roundCurrency(original.receivedAmount??0),balanceDue=roundCurrency(Math.max(0,adjustedTotal-received));
 const originalUpdated:SalesInvoice={...original,balanceDue,status:balanceDue<=.01&&(adjustedTotal>0||received>.01)?"paid":received>.01?"partially_paid":"finalized",updatedAt:now};
 const finalized:SalesInvoice={...old,invoiceNumber:alloc.number,financialYear:fy,updatedAt:now,finalizedAt:now,isImmutable:true,status:"finalized"};
 const snap:DocumentSnapshotRecord={uid:uid("snap"),documentType:type,documentUid:finalized.uid,documentNumber:finalized.invoiceNumber,financialYear:fy,snapshotVersion:1,businessSnapshot:finalized.businessSnapshot,partySnapshot:clone(finalized.billToSnapshot),shipToSnapshot:clone(finalized.shipToSnapshot),documentPayloadJson:JSON.stringify(finalized),sealedAt:now};finalized.businessSnapshotId=snap.uid;
 const hist=history(type,fy,finalized.invoiceNumber,alloc.value,finalized.uid,"finalized","Finalized against original invoice "+original.invoiceNumber+"; original remains unchanged.");
 const ev=audit(finalized,"finalize","Finalized "+type+" "+finalized.invoiceNumber+" against "+original.invoiceNumber+".");
 const relations=await listAllCloudRecords<DocumentRelation>("documentRelations"),ops:CloudBatchOperation[]=[{action:"update",table:"salesInvoices",uid:finalized.uid,record:{...finalized},expectedRevision:current.revision},{action:"update",table:"salesInvoices",uid:originalRow!.uid,record:{...originalUpdated},expectedRevision:originalRow!.revision},alloc.operation,{action:"create",table:"documentSnapshots",uid:snap.uid,record:{...snap},expectedRevision:0},{action:"create",table:"documentSequenceHistory",uid:hist.uid,record:{...hist},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
 for(const row of relations.filter(x=>x.record.targetUid===finalized.uid))ops.push({action:"update",table:"documentRelations",uid:row.uid,record:{...row.record,targetNumber:finalized.invoiceNumber},expectedRevision:row.revision});
 await applyCloudBatch(ops);return finalized;
}
export async function cancelCloudAdjustmentNote(current:CloudAdjustmentNote,reason:string):Promise<SalesInvoice>{
 if(reason.trim().length<5)throw new Error("Provide a cancellation reason (minimum 5 characters).");
 if(current.record.status==="cancelled")throw new Error("Adjustment note is already cancelled.");
 const old=current.record,now=new Date().toISOString(),updated:SalesInvoice={...old,status:"cancelled",isImmutable:true,balanceDue:0,cancelledAt:now,cancellationReason:reason.trim(),updatedAt:now};
 const type=old.documentKind as "credit_note"|"debit_note",hist=history(type,old.financialYear,old.invoiceNumber,0,old.uid,"cancelled","Cancelled: "+reason.trim()+"; number preserved."),ev=audit(updated,"cancel","Cancelled "+old.invoiceNumber+": "+reason.trim()+".");
 const ops:CloudBatchOperation[]=[{action:"update",table:"salesInvoices",uid:old.uid,record:{...updated},expectedRevision:current.revision},{action:"create",table:"documentSequenceHistory",uid:hist.uid,record:{...hist},expectedRevision:0},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
 if(old.status!=="draft"&&old.originalInvoiceUid){
  const [invoices]=await Promise.all([listAllCloudRecords<SalesInvoice>("salesInvoices")]);
  const originalRow=invoices.find(x=>x.uid===old.originalInvoiceUid);
  if(originalRow){
   const totals=await getCloudOriginalInvoiceAdjustedTotals(originalRow.uid,old.uid);
   const adjustedTotal=roundCurrency(Math.max(0,originalRow.record.totalAmount+totals.debitTotal-totals.creditTotal));
   const received=roundCurrency(originalRow.record.receivedAmount??0),balanceDue=roundCurrency(Math.max(0,adjustedTotal-received));
   const originalUpdated:SalesInvoice={...originalRow.record,balanceDue,status:balanceDue<=.01&&(adjustedTotal>0||received>.01)?"paid":received>.01?"partially_paid":"finalized",updatedAt:now};
   ops.push({action:"update",table:"salesInvoices",uid:originalRow.uid,record:{...originalUpdated},expectedRevision:originalRow.revision});
  }
 }
 await applyCloudBatch(ops);return updated;
}
export async function deleteCloudAdjustmentDraft(current:CloudAdjustmentNote):Promise<void>{
 const old=current.record;if(old.status!=="draft"||old.isImmutable)throw new Error("Only unfinalized draft notes can be deleted.");
 const [relations]=await Promise.all([listAllCloudRecords<DocumentRelation>("documentRelations")]);
 const ev=audit(old,"delete","Deleted draft "+old.invoiceNumber+".");
 const operations:CloudBatchOperation[]=[{action:"delete",table:"salesInvoices",uid:old.uid,expectedRevision:current.revision},{action:"create",table:"auditLogs",uid:ev.uid,record:{...ev},expectedRevision:0}];
 for(const row of relations.filter(x=>x.record.targetUid===old.uid))operations.push({action:"delete",table:"documentRelations",uid:row.uid,expectedRevision:row.revision});
 await applyCloudBatch(operations);
}
