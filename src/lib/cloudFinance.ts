import type { AdvanceRecord, AuditLogEntry, BusinessProfile, BusinessSnapshot, Customer, DocumentSequence, DocumentSequenceHistoryEntry, DocumentSequenceType, ExpenseRecord, LorryHireRecord, PaymentAllocationEntry, PaymentAllocationRecord, PaymentEventRecord, PaymentMode, PaymentPartyType, PaymentRecord, PaymentRecordType, PurchaseInvoice, ReceiptRecord, SalesInvoice, Supplier, Transporter } from "../db/types";
import { amountToWordsINR } from "../lib/gst/amountInWords";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";
import { validatePaymentAllocation, isFinalizedPurchaseInvoice, isFinalizedSalesInvoice } from "./finance";
import { applyCloudBatch, listAllCloudRecords, getCloudRecord, type CloudBatchOperation, type CloudRecord } from "./cloudData";

type Seq = DocumentSequence & { uid: string };
type TargetType = "sales_invoice" | "purchase_invoice" | "lorry_hire" | "expense";
export interface CloudPaymentAllocationInput { targetType: TargetType; targetUid: string; allocatedAmount: number; }
export interface RecordCloudPaymentInput {
 paymentDate:string; paymentType:PaymentRecordType; partyType:PaymentPartyType; partyUid:string;
 partyNameFallback?:string; mode:PaymentMode; amount:number; bankAccountDescription?:string;
 bankOrUpiRef?:string; upiRef?:string; chequeNumber?:string; chequeDate?:string;
 attachmentName?:string; attachmentDataUrl?:string; notes?:string;
 allocations?:CloudPaymentAllocationInput[]; keepUnallocatedAsAdvance?:boolean;
}
const uid=(p:string)=>p+"_"+crypto.randomUUID().replace(/-/g,"");
const defaults:Partial<Record<DocumentSequenceType,{prefix:string;padding:number;includeFY:boolean;separator:string}>>={
 payment_receipt:{prefix:"SL-REC",padding:4,includeFY:true,separator:"/"},
 supplier_payment_voucher:{prefix:"SL-SPV",padding:4,includeFY:true,separator:"/"},
 transporter_payment_voucher:{prefix:"SL-TPV",padding:4,includeFY:true,separator:"/"},
 expense_voucher:{prefix:"SL-EXP",padding:4,includeFY:true,separator:"/"},
 advance_voucher:{prefix:"SL-ADV",padding:4,includeFY:true,separator:"/"},
};
function businessSnapshot(p?:BusinessProfile):BusinessSnapshot {
 if(!p)return {legalName:"Business Profile Not Set",tradeName:"STONELEDGER ERP",gstin:"",pan:"",address:{line1:"",city:"",state:"",stateCode:"",pinCode:""},mobile:"",email:"",bankDetails:{bankName:"",accountNumber:"",ifsc:"",branch:""},authorizedSignatory:""};
 return {legalName:p.legalName,tradeName:p.tradeName||p.legalName,gstin:p.gstin,pan:p.pan,address:{...p.address},mobile:p.mobile,email:p.email,bankDetails:{...p.bankDetails},logoDataUrl:p.logoDataUrl,authorizedSignatory:p.authorizedSignatory};
}
function audit(entityUid:string,entityType:string,action:AuditLogEntry["action"],summary:string):AuditLogEntry {
 return {uid:uid("audit"),timestamp:new Date().toISOString(),entityType,entityUid,action,summary};
}
async function allocateSequence(type:DocumentSequenceType,fy:string,rows:CloudRecord<Seq>[],entityUid:string,ops:CloudBatchOperation[]){
 const key=type+"::"+fy,found=rows.find(x=>x.record.key===key||x.uid===key),cfg=found?.record??defaults[type];
 if(!cfg?.prefix)throw new Error("Payment document numbering format is missing for "+type+".");
 const value=(found?.record.currentValue??0)+1,number=formatDocumentNumber({prefix:cfg.prefix,financialYear:fy,sequence:value,padding:cfg.padding,includeFY:cfg.includeFY,separator:cfg.separator}),now=new Date().toISOString();
 const record={...cfg,uid:found?.uid??key,key,documentType:type,financialYear:fy,currentValue:value,updatedAt:now};
 ops.push(found?{action:"update",table:"documentSequences",uid:found.uid,expectedRevision:found.revision,record:record as any}:{action:"create",table:"documentSequences",uid:key,expectedRevision:0,record:record as any});
 const h:DocumentSequenceHistoryEntry={uid:uid("seqh"),sequenceKey:key,documentType:type,financialYear:fy,sequenceValue:value,documentNumber:number,entityUid,event:"allocated",note:"Allocated "+number,timestamp:now};
 ops.push({action:"create",table:"documentSequenceHistory",uid:h.uid,expectedRevision:0,record:h as any});
 return number;
}
type Target=SalesInvoice|PurchaseInvoice|LorryHireRecord|ExpenseRecord;
function targetUpdate(type:TargetType,row:CloudRecord<Target>,amount:number,now:string){
 const r=row.record as any;
 if(type==="sales_invoice"||type==="purchase_invoice"){
  const paid=roundCurrency(Math.max(0,(type==="sales_invoice"?(r.receivedAmount??0):(r.paidAmount??0))+amount));
  const balance=roundCurrency(Math.max(0,r.totalAmount-paid));
  const status=r.status==="cancelled"?"cancelled":balance<=.01&&r.totalAmount>0?"paid":paid>.01?"partially_paid":"finalized";
  return {...r,...(type==="sales_invoice"?{receivedAmount:paid}:{paidAmount:paid}),balanceDue:balance,status,updatedAt:now};
 }
 if(type==="lorry_hire"){
  const total=roundCurrency(r.grandTotalPayable??r.totalPayableBeforeTax),balance=roundCurrency(Math.max(0,(r.balancePayable??total)-amount));
  return {...r,balancePayable:balance,paymentStatus:balance<=.01&&total>0?"paid":balance<total-.01?"partial":"unpaid",updatedAt:now};
 }
 const paid=roundCurrency(Math.max(0,(r.paidAmount??0)+amount)),balance=roundCurrency(Math.max(0,r.amount-paid));
 return {...r,paidAmount:paid,balanceDue:balance,paymentStatus:balance<=.01&&r.amount>0?"paid":paid>.01?"partial":"unpaid",updatedAt:now};
}
export async function loadCloudPaymentWorkspace(){
 const [profiles,payments,receipts,advances,advanceAllocations,openingBalances,customers,suppliers,transporters,salesInvoices,purchaseInvoices,lorryHires,expenses]=await Promise.all([
  listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<PaymentRecord>("payments"),listAllCloudRecords<ReceiptRecord>("receipts"),
  listAllCloudRecords<AdvanceRecord>("advances"),listAllCloudRecords<any>("advanceAllocations"),listAllCloudRecords<any>("openingBalances"),
  listAllCloudRecords<Customer>("customers"),listAllCloudRecords<Supplier>("suppliers"),listAllCloudRecords<Transporter>("transporters"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<LorryHireRecord>("lorryHires"),listAllCloudRecords<ExpenseRecord>("expenses")
 ]);
 const records=(rows:any[],field:string)=>rows.sort((a,b)=>String(b.record[field]??"").localeCompare(String(a.record[field]??""))).map(x=>x.record);
 return {biz:profiles.map(x=>x.record).filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0],
  payments:records(payments,"paymentDate"),receipts:records(receipts,"receiptDate"),advances:records(advances,"advanceDate"),
  advanceAllocations:advanceAllocations.map(x=>x.record),openingBalances:records(openingBalances,"effectiveDate"),
  customers:customers.map(x=>x.record),suppliers:suppliers.map(x=>x.record),transporters:transporters.map(x=>x.record),
  salesInvoices:salesInvoices.map(x=>x.record),purchaseInvoices:purchaseInvoices.map(x=>x.record),lorryHires:lorryHires.map(x=>x.record),expenses:expenses.map(x=>x.record)};
}
export async function recordCloudPayment(input:RecordCloudPaymentInput):Promise<{payment:PaymentRecord;receipt?:ReceiptRecord;advance?:AdvanceRecord}>{
 const amount=roundCurrency(input.amount);if(!Number.isFinite(amount)||amount<=0)throw new Error("Payment amount must be greater than zero.");
 const unsupported=(input.allocations??[]).find(x=>x.targetType==="lorry_hire"||x.targetType==="expense");
 if(unsupported)throw new Error("Transport voucher and expense settlement are not enabled yet; those dependent modules must be cloud-backed first.");
 if(input.partyType==="transporter")throw new Error("Transporter payouts are not enabled until Lorry Hire and transporter payment workflows are fully cloud-backed.");
 const fy=getFinancialYear(input.paymentDate),now=new Date().toISOString();
 const direction:PaymentRecord["direction"]=input.paymentType==="customer_receipt"||input.paymentType==="customer_advance"?"received_from_customer":input.paymentType==="supplier_payment"||input.paymentType==="supplier_advance"?"paid_to_supplier":input.paymentType==="transporter_payment"||input.paymentType==="transport_advance"?"paid_to_transporter":input.paymentType==="refund_to_customer"?"refund_paid":input.paymentType==="refund_from_supplier"?"refund_received":"paid_other";
 const [profiles,customers,suppliers,transporters,sales,purchases,hires,expenses,sequences]=await Promise.all([
  listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<Customer>("customers"),listAllCloudRecords<Supplier>("suppliers"),listAllCloudRecords<Transporter>("transporters"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<LorryHireRecord>("lorryHires"),listAllCloudRecords<ExpenseRecord>("expenses"),listAllCloudRecords<Seq>("documentSequences")
 ]);
 const party=(input.partyType==="customer"?customers:input.partyType==="supplier"?suppliers:input.partyType==="transporter"?transporters:[]).find(x=>x.uid===input.partyUid)?.record as any;
 if(input.partyType!=="other"&&!party)throw new Error("Selected party was not found in the central database.");
 const partyName=input.partyType==="customer"?party.legalName:input.partyType==="supplier"?(party.factoryName||party.legalName):input.partyType==="transporter"?party.name:(input.partyNameFallback||"Other Party").trim();
 const tables={sales_invoice:sales,purchase_invoice:purchases,lorry_hire:hires,expense:expenses};
 const resolved=[];
 for(const a of (input.allocations??[]).filter(x=>roundCurrency(x.allocatedAmount)>0)){
  const row=tables[a.targetType].find(x=>x.uid===a.targetUid);if(!row)throw new Error("An allocation target is no longer available. Refresh and retry.");
  const r=row.record as any;let number:string,outstanding:number;
  if(a.targetType==="sales_invoice"){if(!isFinalizedSalesInvoice(r))throw new Error("Sales invoice "+r.invoiceNumber+" is not finalized.");number=r.invoiceNumber;outstanding=r.balanceDue;}
  else if(a.targetType==="purchase_invoice"){if(!isFinalizedPurchaseInvoice(r))throw new Error("Purchase invoice "+r.invoiceNumber+" is not eligible for settlement.");number=r.invoiceNumber;outstanding=r.balanceDue;}
  else if(a.targetType==="lorry_hire"){if(r.status==="cancelled")throw new Error("Lorry hire voucher is cancelled.");number=r.voucherNumber;outstanding=r.balancePayable;}
  else {if(r.status==="cancelled")throw new Error("Expense is cancelled.");number=r.expenseNumber;outstanding=r.balanceDue??0;}
  resolved.push({type:a.targetType,row,number,amount:roundCurrency(a.allocatedAmount),outstanding:roundCurrency(outstanding)});
 }
 const validation=validatePaymentAllocation({paymentAmount:amount,allocations:resolved.map(x=>({targetType:x.type,targetUid:x.row.uid,targetNumber:x.number,allocatedAmount:x.amount,eligibleOutstanding:x.outstanding})),allowUnallocatedAsAdvance:input.keepUnallocatedAsAdvance??true});
 if(!validation.ok)throw new Error(validation.errors[0]);
 const seqType:DocumentSequenceType=input.partyType==="customer"&&direction==="received_from_customer"?"payment_receipt":input.partyType==="supplier"?"supplier_payment_voucher":input.partyType==="transporter"?"transporter_payment_voucher":"expense_voucher";
 const paymentUid=uid("pay"),ops:CloudBatchOperation[]=[],seqNumber=await allocateSequence(seqType,fy,sequences,paymentUid,ops);
 const entries:PaymentAllocationEntry[]=resolved.map(x=>({invoiceUid:x.row.uid,invoiceNumber:x.number,allocatedAmount:x.amount,targetType:x.type}));
 const payment:PaymentRecord={uid:paymentUid,createdAt:now,updatedAt:now,referenceNumber:seqNumber,financialYear:fy,paymentType:input.paymentType,direction,partyType:input.partyType,partyUid:input.partyUid,partyNameSnapshot:partyName,paymentDate:input.paymentDate,currency:"INR",mode:input.mode,amount,allocatedAmount:validation.totalAllocated,unallocatedAmount:validation.unallocatedAmount,allocations:entries,bankAccountDescription:input.bankAccountDescription?.trim(),bankOrUpiRef:input.bankOrUpiRef?.trim()||input.upiRef?.trim(),upiRef:input.upiRef?.trim(),chequeNumber:input.chequeNumber?.trim(),chequeDate:input.chequeDate?.trim(),attachmentName:input.attachmentName,attachmentDataUrl:input.attachmentDataUrl,status:"posted",notes:(input.notes??"").trim()};
 const event=(kind:PaymentEventRecord["eventType"],summary:string,amt?:number)=>{const e:PaymentEventRecord={uid:uid("pevt"),createdAt:now,updatedAt:now,paymentUid,paymentRefNumber:seqNumber,eventType:kind,summary,amount:amt,actor:"StoneLedger"};ops.push({action:"create",table:"paymentEvents",uid:e.uid,expectedRevision:0,record:e as any});};
 ops.push({action:"create",table:"payments",uid:paymentUid,expectedRevision:0,record:payment as any});
 event("created","Recorded "+input.paymentType.replace(/_/g," ")+" "+seqNumber+" for ₹"+amount.toFixed(2),amount);
 const tableFor={sales_invoice:"salesInvoices",purchase_invoice:"purchaseInvoices",lorry_hire:"lorryHires",expense:"expenses"} as const;
 for(const x of resolved){
  const a:PaymentAllocationRecord={uid:uid("palloc"),createdAt:now,updatedAt:now,paymentUid,paymentRefNumber:seqNumber,partyType:input.partyType,partyUid:input.partyUid,targetType:x.type,targetUid:x.row.uid,targetNumber:x.number,allocatedAmount:x.amount,allocationDate:input.paymentDate,status:"active"};
  ops.push({action:"create",table:"paymentAllocations",uid:a.uid,expectedRevision:0,record:a as any});
  ops.push({action:"update",table:tableFor[x.type],uid:x.row.uid,expectedRevision:x.row.revision,record:targetUpdate(x.type,x.row,x.amount,now) as any});
  event("allocated","Allocated ₹"+x.amount.toFixed(2)+" to "+x.number,x.amount);
 }
 let receipt:ReceiptRecord|undefined,advance:AdvanceRecord|undefined;
 const profile=profiles.map(x=>x.record).filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0];
 if(input.partyType==="customer"&&direction==="received_from_customer"){
  receipt={uid:uid("rcpt"),createdAt:now,updatedAt:now,receiptNumber:seqNumber,financialYear:fy,paymentUid,paymentRefNumber:seqNumber,customerUid:input.partyUid,customerNameSnapshot:partyName,customerGstinSnapshot:party.gstin||"",customerAddressSnapshot:party.billingAddress,receiptDate:input.paymentDate,amount,allocatedAmount:validation.totalAllocated,unallocatedAdvanceAmount:validation.unallocatedAmount,allocations:entries,mode:input.mode,referenceNumber:payment.bankOrUpiRef||payment.chequeNumber||"",amountInWords:amountToWordsINR(amount),businessSnapshot:businessSnapshot(profile),status:"issued",notes:payment.notes};
  payment.linkedReceiptUid=receipt.uid;payment.linkedReceiptNumber=receipt.receiptNumber;
  ops[ops.findIndex(x=>x.table==="payments"&&x.uid===paymentUid)]={action:"create",table:"payments",uid:paymentUid,expectedRevision:0,record:payment as any};
  ops.push({action:"create",table:"receipts",uid:receipt.uid,expectedRevision:0,record:receipt as any});event("receipt_issued","Issued Customer Receipt "+receipt.receiptNumber,amount);
 }
 const explicit=["customer_advance","supplier_advance","transport_advance"].includes(input.paymentType);
 if((explicit||(input.keepUnallocatedAsAdvance!==false))&&validation.unallocatedAmount>.01&&["received_from_customer","paid_to_supplier","paid_to_transporter"].includes(direction)){
  const advNumber=await allocateSequence("advance_voucher",fy,sequences,paymentUid,ops);
  advance={uid:uid("adv"),createdAt:now,updatedAt:now,advanceNumber:advNumber,financialYear:fy,partyType:input.partyType,partyUid:input.partyUid,partyNameSnapshot:partyName,advanceDate:input.paymentDate,direction:direction==="received_from_customer"?"received":"paid",mode:input.mode,originalAmount:validation.unallocatedAmount,adjustedAmount:0,availableBalance:validation.unallocatedAmount,paymentUid,referenceNumber:seqNumber,bankOrUpiRef:payment.bankOrUpiRef,chequeNumber:payment.chequeNumber,chequeDate:payment.chequeDate,status:"open",notes:"Unallocated balance retained as advance from "+seqNumber+"."};
  payment.linkedAdvanceUid=advance.uid;ops[ops.findIndex(x=>x.table==="payments"&&x.uid===paymentUid)]={action:"create",table:"payments",uid:paymentUid,expectedRevision:0,record:payment as any};
  ops.push({action:"create",table:"advances",uid:advance.uid,expectedRevision:0,record:advance as any});
 }
 const a=audit(paymentUid,"payment","create","Recorded "+seqNumber+" ("+partyName+", ₹"+amount.toFixed(2)+", allocated ₹"+validation.totalAllocated.toFixed(2)+").");
 ops.push({action:"create",table:"auditLogs",uid:a.uid,expectedRevision:0,record:a as any});
 if(ops.length>40)throw new Error("This payment has too many allocation rows to save atomically. Reduce allocations and retry.");
 await applyCloudBatch(ops);return {payment,receipt,advance};
}
