import type { AdvanceAllocationRecord, AdvanceRecord, AuditLogEntry, BusinessProfile, BusinessSnapshot, Customer, DocumentSequence, DocumentSequenceHistoryEntry, DocumentSequenceType, ExpenseRecord, LorryHireRecord, OpeningBalanceRecord, PaymentAllocationEntry, PaymentAllocationRecord, PaymentEventRecord, PaymentMode, PaymentPartyType, PaymentRecord, PaymentRecordType, PurchaseInvoice, ReceiptRecord, SalesInvoice, Supplier, Transporter } from "../db/types";
import { amountToWordsINR } from "../lib/gst/amountInWords";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";
import { validatePaymentAllocation, isFinalizedPurchaseInvoice, isFinalizedSalesInvoice, isSupplierExpenseEligibleForPayment, getExpenseOutstanding, isLorryHireEligibleForTransporterPayment, getLorryHireOutstanding, getSalesInvoiceAdjustedTotal, getSalesInvoiceAdjustedOutstanding, applyLorryHireAdvance, reverseLorryHireAdvance, applyLorryHirePayment, reverseLorryHirePayment } from "./finance";
import { applyCloudBatch, listAllCloudRecords, getCloudRecord, type CloudBatchOperation, type CloudRecord } from "./cloudData";

type Seq = DocumentSequence & { uid: string };
type TargetType = "sales_invoice" | "purchase_invoice" | "lorry_hire" | "expense";

export function validateInvoiceAllocationParty(input: {
 targetType: "sales_invoice" | "purchase_invoice";
 paymentType: PaymentRecordType;
 partyType: PaymentPartyType;
 partyUid: string;
 invoicePartyUid: string;
}): void {
 const expectedParty = input.targetType === "sales_invoice" ? "customer" : "supplier";
 const allowedTypes: PaymentRecordType[] = input.targetType === "sales_invoice"
  ? ["customer_receipt", "customer_advance"]
  : ["supplier_payment", "supplier_advance"];
 if (input.partyType !== expectedParty || input.partyUid !== input.invoicePartyUid || !allowedTypes.includes(input.paymentType)) {
  throw new Error(input.targetType === "sales_invoice"
   ? "Only a receipt or customer advance from the invoice's customer can be allocated to a sales invoice."
   : "Only a supplier payment or supplier advance from the invoice's supplier can be allocated to a purchase invoice.");
 }
}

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
function targetUpdate(type:TargetType,row:CloudRecord<Target>,amount:number,now:string,allSalesInvoices:SalesInvoice[]=[]){
 const r=row.record as any;
 if(type==="sales_invoice"||type==="purchase_invoice"){
  const paid=roundCurrency(Math.max(0,(type==="sales_invoice"?(r.receivedAmount??0):(r.paidAmount??0))+amount));
  const effectiveTotal=type==="sales_invoice"?getSalesInvoiceAdjustedTotal(r as SalesInvoice,allSalesInvoices):r.totalAmount;
  const balance=roundCurrency(Math.max(0,effectiveTotal-paid));
  const status=r.status==="cancelled"?"cancelled":balance<=.01&&(effectiveTotal>0||paid>.01)?"paid":paid>.01?"partially_paid":"finalized";
  return {...r,...(type==="sales_invoice"?{receivedAmount:paid}:{paidAmount:paid}),balanceDue:balance,status,updatedAt:now};
 }
 if(type==="lorry_hire"){
  const updated=amount>0?applyLorryHirePayment(r as LorryHireRecord,amount):reverseLorryHirePayment(r as LorryHireRecord,Math.abs(amount));
  return {...updated,updatedAt:now};
 }
 const paid=roundCurrency(Math.max(0,(r.paidAmount??0)+amount)),balance=roundCurrency(Math.max(0,r.amount-paid));
 return {...r,paidAmount:paid,balanceDue:balance,paymentStatus:balance<=.01&&r.amount>0?"paid":paid>.01?"partial":"unpaid",updatedAt:now};
}
export async function loadCloudPaymentWorkspace(){
 const [profiles,payments,receipts,advances,advanceAllocations,paymentAllocations,openingBalances,customers,suppliers,transporters,salesInvoices,purchaseInvoices,lorryHires,expenses,paymentEvents]=await Promise.all([
  listAllCloudRecords<BusinessProfile>("businessProfiles"),listAllCloudRecords<PaymentRecord>("payments"),listAllCloudRecords<ReceiptRecord>("receipts"),
  listAllCloudRecords<AdvanceRecord>("advances"),listAllCloudRecords<any>("advanceAllocations"),listAllCloudRecords<any>("paymentAllocations"),listAllCloudRecords<any>("openingBalances"),
  listAllCloudRecords<Customer>("customers"),listAllCloudRecords<Supplier>("suppliers"),listAllCloudRecords<Transporter>("transporters"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<LorryHireRecord>("lorryHires"),listAllCloudRecords<ExpenseRecord>("expenses"),
  listAllCloudRecords<PaymentEventRecord>("paymentEvents")
 ]);
 const records=(rows:any[],field:string)=>rows.sort((a,b)=>String(b.record[field]??"").localeCompare(String(a.record[field]??""))).map(x=>x.record);
 return {biz:profiles.map(x=>x.record).filter(x=>x.isActive).sort((a,b)=>(b.version??1)-(a.version??1))[0],
  payments:records(payments,"paymentDate"),paymentEvents:records(paymentEvents,"createdAt"),receipts:records(receipts,"receiptDate"),advances:records(advances,"advanceDate"),
  advanceAllocations:advanceAllocations.map(x=>x.record),paymentAllocations:paymentAllocations.map(x=>x.record),openingBalances:records(openingBalances,"effectiveDate"),
  customers:customers.map(x=>x.record),suppliers:suppliers.map(x=>x.record),transporters:transporters.map(x=>x.record),
  salesInvoices:salesInvoices.map(x=>x.record),purchaseInvoices:purchaseInvoices.map(x=>x.record),lorryHires:lorryHires.map(x=>x.record),expenses:expenses.map(x=>x.record)};
}
export async function recordCloudPayment(input:RecordCloudPaymentInput):Promise<{payment:PaymentRecord;receipt?:ReceiptRecord;advance?:AdvanceRecord}>{
 const amount=roundCurrency(input.amount);if(!Number.isFinite(amount)||amount<=0)throw new Error("Payment amount must be greater than zero.");
 if(input.partyType==="transporter"&&input.paymentType!=="transporter_payment"&&input.paymentType!=="transport_advance")throw new Error("Unsupported transporter payment type.");
 if(input.partyType==="transporter"&&input.paymentType==="transport_advance"&&(input.allocations??[]).some(x=>roundCurrency(x.allocatedAmount)>0))throw new Error("A transport advance must remain unallocated until it is adjusted against a Lorry Hire voucher.");
 const unsupported=(input.allocations??[]).find(x=>x.targetType==="lorry_hire"&&input.partyType!=="transporter");
 if(unsupported)throw new Error("Lorry Hire vouchers can only be settled through a payment to their linked transporter.");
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
  if(a.targetType==="expense"&&(input.partyType!=="supplier"||!isSupplierExpenseEligibleForPayment(r,input.paymentType,input.partyUid)))throw new Error("Only non-cancelled expenses explicitly linked to the selected supplier can be settled by a supplier payment.");
  if(a.targetType==="lorry_hire"&&(input.partyType!=="transporter"||!isLorryHireEligibleForTransporterPayment(r,input.paymentType,input.partyUid)))throw new Error("Only active Lorry Hire vouchers linked to the selected transporter can be settled.");
  if(a.targetType==="sales_invoice"){validateInvoiceAllocationParty({targetType:a.targetType,paymentType:input.paymentType,partyType:input.partyType,partyUid:input.partyUid,invoicePartyUid:r.customerUid});if(!isFinalizedSalesInvoice(r))throw new Error("Sales invoice "+r.invoiceNumber+" is not finalized.");number=r.invoiceNumber;outstanding=getSalesInvoiceAdjustedOutstanding(r as SalesInvoice,sales.map(x=>x.record));}
  else if(a.targetType==="purchase_invoice"){validateInvoiceAllocationParty({targetType:a.targetType,paymentType:input.paymentType,partyType:input.partyType,partyUid:input.partyUid,invoicePartyUid:r.supplierUid});if(!isFinalizedPurchaseInvoice(r))throw new Error("Purchase invoice "+r.invoiceNumber+" is not eligible for settlement.");number=r.invoiceNumber;outstanding=r.balanceDue;}
  else if(a.targetType==="lorry_hire"){if(r.status==="cancelled")throw new Error("Lorry hire voucher is cancelled.");number=r.voucherNumber;outstanding=r.balancePayable;}
  else {if(r.status==="cancelled")throw new Error("Expense is cancelled.");number=r.expenseNumber;outstanding=getExpenseOutstanding(r);}
  resolved.push({type:a.targetType,row,number,amount:roundCurrency(a.allocatedAmount),outstanding:roundCurrency(outstanding)});
 }
 const validation=validatePaymentAllocation({paymentAmount:amount,allocations:resolved.map(x=>({targetType:x.type,targetUid:x.row.uid,targetNumber:x.number,allocatedAmount:x.amount,eligibleOutstanding:x.outstanding})),allowUnallocatedAsAdvance:input.paymentType==="transport_advance"?true:(input.keepUnallocatedAsAdvance??true)});
 if(!validation.ok)throw new Error(validation.errors[0]);
 if(input.partyType==="transporter"&&input.paymentType==="transporter_payment"&&(resolved.some(x=>x.type!=="lorry_hire")||validation.unallocatedAmount>.01||resolved.length===0))throw new Error("A transporter payment must be fully allocated to active Lorry Hire vouchers.");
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
  ops.push({action:"update",table:tableFor[x.type],uid:x.row.uid,expectedRevision:x.row.revision,record:targetUpdate(x.type,x.row,x.amount,now,x.type==="sales_invoice"?sales.map(y=>y.record):[]) as any});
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

export async function reallocateCloudPayment(paymentUid:string,newAllocations:CloudPaymentAllocationInput[],reason:string):Promise<PaymentRecord>{
 if(reason.trim().length<5)throw new Error("Provide a reallocation reason (minimum 5 characters).");
 const [payments,allocRows,sales,purchases,expenses,hires,advances,receipts]=await Promise.all([
  listAllCloudRecords<PaymentRecord>("payments"),listAllCloudRecords<PaymentAllocationRecord>("paymentAllocations"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<ExpenseRecord>("expenses"),listAllCloudRecords<LorryHireRecord>("lorryHires"),
  listAllCloudRecords<AdvanceRecord>("advances"),listAllCloudRecords<ReceiptRecord>("receipts")
 ]);
 const pr=payments.find(x=>x.uid===paymentUid);if(!pr)throw new Error("Payment not found.");
 const p=pr.record;if(p.status==="reversed"||p.status==="cancelled")throw new Error("Cannot reallocate a reversed or cancelled payment.");
 if(p.partyType==="transporter"&&p.paymentType!=="transporter_payment")throw new Error("Only posted transporter payments can be reallocated.");
 const adv=p.linkedAdvanceUid?advances.find(x=>x.uid===p.linkedAdvanceUid):undefined;
 if(adv&&adv.record.adjustedAmount>.01)throw new Error("Reverse the linked advance allocations before reallocating this payment.");
 const active=allocRows.filter(x=>x.record.paymentUid===paymentUid&&x.record.status==="active");
 const delta=new Map<string,{row:CloudRecord<SalesInvoice|PurchaseInvoice|ExpenseRecord|LorryHireRecord>;type:"sales_invoice"|"purchase_invoice"|"expense"|"lorry_hire";amount:number}>();
 for(const a of active){
  if(a.record.targetType!=="sales_invoice"&&a.record.targetType!=="purchase_invoice"&&a.record.targetType!=="expense"&&a.record.targetType!=="lorry_hire")throw new Error("This payment includes a target module that is not yet cloud-backed.");
  const type=a.record.targetType,row=(type==="sales_invoice"?sales:type==="purchase_invoice"?purchases:type==="expense"?expenses:hires).find(x=>x.uid===a.record.targetUid);
  if(!row)throw new Error("An existing allocation target is missing.");
  const key=type+":"+row.uid,entry=delta.get(key)??{row,type,amount:0};entry.amount-=a.record.allocatedAmount;delta.set(key,entry);
 }
 const resolved:Array<{row:CloudRecord<SalesInvoice|PurchaseInvoice|ExpenseRecord|LorryHireRecord>;type:"sales_invoice"|"purchase_invoice"|"expense"|"lorry_hire";number:string;amount:number}>=[];
 const seen=new Set<string>();
 for(const a of newAllocations.filter(x=>roundCurrency(x.allocatedAmount)>0)){
  if(a.targetType!=="sales_invoice"&&a.targetType!=="purchase_invoice"&&a.targetType!=="expense"&&a.targetType!=="lorry_hire")throw new Error("This allocation target is not supported.");
  const key=a.targetType+":"+a.targetUid;if(seen.has(key))throw new Error("A document can appear only once in a payment allocation.");seen.add(key);
  const row=(a.targetType==="sales_invoice"?sales:a.targetType==="purchase_invoice"?purchases:a.targetType==="expense"?expenses:hires).find(x=>x.uid===a.targetUid);if(!row)throw new Error("An allocation target is no longer available.");
  const r=row.record as any;
  if(a.targetType==="sales_invoice")validateInvoiceAllocationParty({targetType:a.targetType,paymentType:p.paymentType??"other_payment",partyType:p.partyType,partyUid:p.partyUid,invoicePartyUid:r.customerUid});
  if(a.targetType==="purchase_invoice")validateInvoiceAllocationParty({targetType:a.targetType,paymentType:p.paymentType??"other_payment",partyType:p.partyType,partyUid:p.partyUid,invoicePartyUid:r.supplierUid});
  if(a.targetType==="sales_invoice"?!isFinalizedSalesInvoice(r):a.targetType==="purchase_invoice"?!isFinalizedPurchaseInvoice(r):a.targetType==="expense"?p.partyType!=="supplier"||!isSupplierExpenseEligibleForPayment(r,p.paymentType??"",p.partyUid):p.partyType!=="transporter"||p.paymentType!=="transporter_payment"||r.status==="cancelled"||r.transporterUid!==p.partyUid)throw new Error("An allocation target is not eligible for this payment party.");
  const prior=delta.get(key)?.amount??0,paid=a.targetType==="sales_invoice"?(r.receivedAmount??0):(r.paidAmount??0);
  const outstanding=a.targetType==="expense"?roundCurrency(Math.max(0,getExpenseOutstanding(r)-prior)):a.targetType==="lorry_hire"?roundCurrency(Math.max(0,getLorryHireOutstanding(r)-prior)):a.targetType==="sales_invoice"?roundCurrency(Math.max(0,getSalesInvoiceAdjustedTotal(r as SalesInvoice,sales.map(x=>x.record))-(paid+prior))):roundCurrency(Math.max(0,r.totalAmount-(paid+prior))),amount=roundCurrency(a.allocatedAmount);
  if(amount<=0||amount>outstanding+.01)throw new Error("Allocation exceeds the restored outstanding balance for "+(a.targetType==="expense"?r.expenseNumber:a.targetType==="lorry_hire"?r.voucherNumber:r.invoiceNumber)+".");
  resolved.push({row,type:a.targetType,number:a.targetType==="expense"?r.expenseNumber:a.targetType==="lorry_hire"?r.voucherNumber:r.invoiceNumber,amount});
  const entry=delta.get(key)??{row,type:a.targetType,amount:0};entry.amount+=amount;delta.set(key,entry);
 }
 const total=roundCurrency(resolved.reduce((s,x)=>s+x.amount,0));if(total>p.amount+.01)throw new Error("Allocated total exceeds the payment amount.");
 if(p.partyType==="transporter"&&(resolved.some(x=>x.type!=="lorry_hire")||Math.abs(total-p.amount)>.01||resolved.length===0))throw new Error("A transporter payment must remain fully allocated to active Lorry Hire vouchers.");
 const now=new Date().toISOString(),ops:CloudBatchOperation[]=[];
 for(const a of active)ops.push({action:"update",table:"paymentAllocations",uid:a.uid,expectedRevision:a.revision,record:{...a.record,status:"reversed",reversedAt:now,reversalReason:"Reallocated: "+reason.trim(),updatedAt:now} as any});
 for(const entry of delta.values())if(Math.abs(entry.amount)>.005)ops.push({action:"update",table:entry.type==="sales_invoice"?"salesInvoices":entry.type==="purchase_invoice"?"purchaseInvoices":entry.type==="expense"?"expenses":"lorryHires",uid:entry.row.uid,expectedRevision:entry.row.revision,record:targetUpdate(entry.type,entry.row,entry.amount,now,entry.type==="sales_invoice"?sales.map(y=>y.record):[]) as any});
 const entries:PaymentAllocationEntry[]=resolved.map(x=>({invoiceUid:x.row.uid,invoiceNumber:x.number,allocatedAmount:x.amount,targetType:x.type}));
 for(const x of resolved){const a:PaymentAllocationRecord={uid:uid("palloc"),createdAt:now,updatedAt:now,paymentUid,paymentRefNumber:p.referenceNumber,partyType:p.partyType,partyUid:p.partyUid,targetType:x.type,targetUid:x.row.uid,targetNumber:x.number,allocatedAmount:x.amount,allocationDate:now.slice(0,10),status:"active"};ops.push({action:"create",table:"paymentAllocations",uid:a.uid,expectedRevision:0,record:a as any});}
 const updated:PaymentRecord={...p,allocations:entries,allocatedAmount:total,unallocatedAmount:roundCurrency(p.amount-total),updatedAt:now};
 ops.push({action:"update",table:"payments",uid:paymentUid,expectedRevision:pr.revision,record:updated as any});
 if(p.linkedReceiptUid){const rr=receipts.find(x=>x.uid===p.linkedReceiptUid);if(rr)ops.push({action:"update",table:"receipts",uid:rr.uid,expectedRevision:rr.revision,record:{...rr.record,allocations:entries,allocatedAmount:total,unallocatedAdvanceAmount:updated.unallocatedAmount,updatedAt:now} as any});}
 const ev:PaymentEventRecord={uid:uid("pevt"),createdAt:now,updatedAt:now,paymentUid,paymentRefNumber:p.referenceNumber,eventType:"reallocated",summary:"Reallocated "+p.referenceNumber+": ₹"+total.toFixed(2)+" allocated",details:reason.trim(),actor:"StoneLedger"};
 ops.push({action:"create",table:"paymentEvents",uid:ev.uid,expectedRevision:0,record:ev as any});
 const al=audit(paymentUid,"payment","update","Reallocated payment "+p.referenceNumber+": "+reason.trim()+".");ops.push({action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any});
 if(ops.length>40)throw new Error("This reallocation affects too many rows to save atomically. Reduce allocations and retry.");
 await applyCloudBatch(ops);return updated;
}

export async function reverseCloudPayment(paymentUid:string,reason:string):Promise<PaymentRecord>{
 if(reason.trim().length<5)throw new Error("Provide a reversal reason (minimum 5 characters).");
 const [payments,allocRows,advances,receipts,sales,purchases,expenses,hires]=await Promise.all([
  listAllCloudRecords<PaymentRecord>("payments"),listAllCloudRecords<PaymentAllocationRecord>("paymentAllocations"),
  listAllCloudRecords<AdvanceRecord>("advances"),listAllCloudRecords<ReceiptRecord>("receipts"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<ExpenseRecord>("expenses"),listAllCloudRecords<LorryHireRecord>("lorryHires")
 ]);
 const pr=payments.find(x=>x.uid===paymentUid);if(!pr)throw new Error("Payment not found.");
 const p=pr.record;if(p.status==="reversed"||p.status==="cancelled")throw new Error("Payment is already reversed or cancelled.");
 const adv=p.linkedAdvanceUid?advances.find(x=>x.uid===p.linkedAdvanceUid):undefined;
 if(adv&&adv.record.adjustedAmount>.01)throw new Error("Reverse the linked advance allocations before reversing this payment.");
 const now=new Date().toISOString(),ops:CloudBatchOperation[]=[];
 if(adv)ops.push({action:"update",table:"advances",uid:adv.uid,expectedRevision:adv.revision,record:{...adv.record,status:"reversed",availableBalance:0,reversalReason:reason.trim(),reversedAt:now,updatedAt:now} as any});
 const active=allocRows.filter(x=>x.record.paymentUid===paymentUid&&x.record.status==="active");
 const deltas=new Map<string,{row:CloudRecord<SalesInvoice|PurchaseInvoice|ExpenseRecord|LorryHireRecord>;type:"sales_invoice"|"purchase_invoice"|"expense"|"lorry_hire";amount:number}>();
 for(const a of active){
  if(a.record.targetType!=="sales_invoice"&&a.record.targetType!=="purchase_invoice"&&a.record.targetType!=="expense"&&a.record.targetType!=="lorry_hire")throw new Error("This payment touches a module that is not yet cloud-backed; reversal is blocked.");
  const type=a.record.targetType,row=(type==="sales_invoice"?sales:type==="purchase_invoice"?purchases:type==="expense"?expenses:hires).find(x=>x.uid===a.record.targetUid);if(!row)throw new Error("An allocated invoice is missing.");
  const key=type+":"+row.uid,entry=deltas.get(key)??{row,type,amount:0};entry.amount-=a.record.allocatedAmount;deltas.set(key,entry);
  ops.push({action:"update",table:"paymentAllocations",uid:a.uid,expectedRevision:a.revision,record:{...a.record,status:"reversed",reversedAt:now,reversalReason:reason.trim(),updatedAt:now} as any});
 }
 for(const x of deltas.values())ops.push({action:"update",table:x.type==="sales_invoice"?"salesInvoices":x.type==="purchase_invoice"?"purchaseInvoices":x.type==="expense"?"expenses":"lorryHires",uid:x.row.uid,expectedRevision:x.row.revision,record:targetUpdate(x.type,x.row,x.amount,now,x.type==="sales_invoice"?sales.map(y=>y.record):[]) as any});
 if(p.linkedReceiptUid){const rr=receipts.find(x=>x.uid===p.linkedReceiptUid);if(rr)ops.push({action:"update",table:"receipts",uid:rr.uid,expectedRevision:rr.revision,record:{...rr.record,status:"reversed",reversalReason:reason.trim(),reversedAt:now,updatedAt:now} as any});}
 const updated:PaymentRecord={...p,status:"reversed",reversalReason:reason.trim(),reversedAt:now,updatedAt:now};ops.push({action:"update",table:"payments",uid:paymentUid,expectedRevision:pr.revision,record:updated as any});
 const ev:PaymentEventRecord={uid:uid("pevt"),createdAt:now,updatedAt:now,paymentUid,paymentRefNumber:p.referenceNumber,eventType:"reversed",summary:"Reversed "+p.referenceNumber,amount:p.amount,details:reason.trim(),actor:"StoneLedger"};ops.push({action:"create",table:"paymentEvents",uid:ev.uid,expectedRevision:0,record:ev as any});
 const al=audit(paymentUid,"payment","cancel","Reversed payment "+p.referenceNumber+": "+reason.trim()+".");ops.push({action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any});
 await applyCloudBatch(ops);return updated;
}


export interface ApplyCloudAdvanceInput {
 advanceUid:string;
 targetType:"sales_invoice"|"purchase_invoice"|"lorry_hire"|"expense";
 targetUid:string;
 allocatedAmount:number;
 allocationDate:string;
 notes?:string;
}

export async function applyCloudAdvanceToTarget(input:ApplyCloudAdvanceInput):Promise<AdvanceAllocationRecord>{
 if(input.targetType!=="sales_invoice"&&input.targetType!=="purchase_invoice"&&input.targetType!=="lorry_hire")throw new Error("This advance target is not supported.");
 const amount=roundCurrency(input.allocatedAmount);if(!Number.isFinite(amount)||amount<=0)throw new Error("Advance adjustment amount must be greater than zero.");
 const [advances,advanceAllocations,sales,purchases,hires]=await Promise.all([
  listAllCloudRecords<AdvanceRecord>("advances"),listAllCloudRecords<AdvanceAllocationRecord>("advanceAllocations"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<LorryHireRecord>("lorryHires")
 ]);
 const ar=advances.find(x=>x.uid===input.advanceUid);if(!ar)throw new Error("Advance record not found in the central database.");
 const adv=ar.record;if(adv.status==="reversed"||adv.status==="cancelled")throw new Error("This advance is reversed or cancelled.");
 if(adv.availableBalance<amount-.01)throw new Error("Adjustment exceeds the available advance balance.");
 const table=input.targetType==="sales_invoice"?sales:input.targetType==="purchase_invoice"?purchases:hires;
 const tr=table.find(x=>x.uid===input.targetUid);if(!tr)throw new Error("Target document not found in the central database.");
 const target=tr.record as any;
 if(input.targetType==="sales_invoice"?!isFinalizedSalesInvoice(target):input.targetType==="purchase_invoice"?!isFinalizedPurchaseInvoice(target):target.status!=="confirmed")throw new Error("Only finalized invoices or confirmed Lorry Hire vouchers can receive an advance adjustment.");
 const expectedParty=input.targetType==="sales_invoice"?target.customerUid:input.targetType==="purchase_invoice"?target.supplierUid:target.transporterUid;
 if(input.targetType==="sales_invoice"&&(adv.partyType!=="customer"||adv.direction!=="received"))throw new Error("Only a received customer advance can be adjusted against a sales invoice.");
 if(input.targetType==="purchase_invoice"&&(adv.partyType!=="supplier"||adv.direction!=="paid"))throw new Error("Only a paid supplier advance can be adjusted against a purchase invoice.");
 if(input.targetType==="lorry_hire"&&(adv.partyType!=="transporter"||adv.direction!=="paid"))throw new Error("Only a paid transporter advance can be adjusted against Lorry Hire.");
 if(expectedParty&&expectedParty!==adv.partyUid)throw new Error("The selected document does not belong to the advance party.");
 const outstanding=input.targetType==="lorry_hire"?getLorryHireOutstanding(target):input.targetType==="sales_invoice"?getSalesInvoiceAdjustedOutstanding(target as SalesInvoice,sales.map(x=>x.record)):roundCurrency(target.balanceDue??Math.max(0,target.totalAmount-(target.paidAmount??0)));
 if(amount>outstanding+.01)throw new Error("Advance adjustment exceeds the invoice outstanding balance.");
 const now=new Date().toISOString(),allocation:AdvanceAllocationRecord={uid:uid("aalloc"),createdAt:now,updatedAt:now,advanceUid:adv.uid,advanceNumber:adv.advanceNumber,partyType:adv.partyType,partyUid:adv.partyUid,targetType:input.targetType,targetUid:tr.uid,targetNumber:input.targetType==="lorry_hire"?target.voucherNumber:target.invoiceNumber,allocatedAmount:amount,allocationDate:input.allocationDate,status:"active",notes:input.notes?.trim()};
 const nextAdjusted=roundCurrency(adv.adjustedAmount+amount),nextAvailable=roundCurrency(Math.max(0,adv.originalAmount-nextAdjusted));
 const updatedAdvance:AdvanceRecord={...adv,adjustedAmount:nextAdjusted,availableBalance:nextAvailable,status:nextAvailable<=.01?"fully_adjusted":"partially_adjusted",updatedAt:now};
 const ops:CloudBatchOperation[]=[
  {action:"create",table:"advanceAllocations",uid:allocation.uid,expectedRevision:0,record:allocation as any},
  {action:"update",table:"advances",uid:ar.uid,expectedRevision:ar.revision,record:updatedAdvance as any},
  {action:"update",table:input.targetType==="sales_invoice"?"salesInvoices":input.targetType==="purchase_invoice"?"purchaseInvoices":"lorryHires",uid:tr.uid,expectedRevision:tr.revision,record:(input.targetType==="lorry_hire"?{...applyLorryHireAdvance(target,amount),updatedAt:now}:targetUpdate(input.targetType as "sales_invoice"|"purchase_invoice",tr as CloudRecord<SalesInvoice|PurchaseInvoice>,amount,now,input.targetType==="sales_invoice"?sales.map(x=>x.record):[])) as any}
 ];
 const al=audit(adv.uid,"advance","update","Adjusted ₹"+amount.toFixed(2)+" from "+adv.advanceNumber+" against "+(input.targetType==="lorry_hire"?target.voucherNumber:target.invoiceNumber)+".");
 ops.push({action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any});
 await applyCloudBatch(ops);return allocation;
}

export async function reverseCloudAdvanceAllocation(allocationUid:string,reason:string):Promise<void>{
 if(reason.trim().length<5)throw new Error("Provide a reversal reason (minimum 5 characters).");
 const [allocations,advances,sales,purchases,hires]=await Promise.all([
  listAllCloudRecords<AdvanceAllocationRecord>("advanceAllocations"),listAllCloudRecords<AdvanceRecord>("advances"),
  listAllCloudRecords<SalesInvoice>("salesInvoices"),listAllCloudRecords<PurchaseInvoice>("purchaseInvoices"),listAllCloudRecords<LorryHireRecord>("lorryHires")
 ]);
 const row=allocations.find(x=>x.uid===allocationUid);if(!row)throw new Error("Advance allocation not found.");
 const allocation=row.record;if(allocation.status==="reversed")throw new Error("This advance allocation is already reversed.");
 if(allocation.targetType!=="sales_invoice"&&allocation.targetType!=="purchase_invoice"&&allocation.targetType!=="lorry_hire")throw new Error("This allocation targets a module that is not yet cloud-backed; reversal is blocked.");
 const ar=advances.find(x=>x.uid===allocation.advanceUid);if(!ar)throw new Error("Parent advance not found.");
 const table=allocation.targetType==="sales_invoice"?sales:allocation.targetType==="purchase_invoice"?purchases:hires,tr=table.find(x=>x.uid===allocation.targetUid);if(!tr)throw new Error("Allocated document not found.");
 const adv=ar.record;if(adv.status==="reversed"||adv.status==="cancelled")throw new Error("Cannot reverse an allocation on a reversed or cancelled advance.");
 const now=new Date().toISOString(),nextAdjusted=roundCurrency(Math.max(0,adv.adjustedAmount-allocation.allocatedAmount)),nextAvailable=roundCurrency(Math.max(0,adv.originalAmount-nextAdjusted));
 const updatedAllocation:AdvanceAllocationRecord={...allocation,status:"reversed",reversedAt:now,reversalReason:reason.trim(),updatedAt:now};
 const updatedAdvance:AdvanceRecord={...adv,adjustedAmount:nextAdjusted,availableBalance:nextAvailable,status:nextAdjusted<=.01?"open":"partially_adjusted",updatedAt:now};
 const ops:CloudBatchOperation[]=[
  {action:"update",table:"advanceAllocations",uid:row.uid,expectedRevision:row.revision,record:updatedAllocation as any},
  {action:"update",table:"advances",uid:ar.uid,expectedRevision:ar.revision,record:updatedAdvance as any},
  {action:"update",table:allocation.targetType==="sales_invoice"?"salesInvoices":allocation.targetType==="purchase_invoice"?"purchaseInvoices":"lorryHires",uid:tr.uid,expectedRevision:tr.revision,record:(allocation.targetType==="lorry_hire"?{...reverseLorryHireAdvance(tr.record as LorryHireRecord,allocation.allocatedAmount),updatedAt:now}:targetUpdate(allocation.targetType,tr as CloudRecord<SalesInvoice|PurchaseInvoice>,-allocation.allocatedAmount,now,allocation.targetType==="sales_invoice"?sales.map(x=>x.record):[])) as any}
 ];
 const al=audit(adv.uid,"advance","cancel","Reversed advance adjustment ₹"+allocation.allocatedAmount.toFixed(2)+" on "+allocation.targetNumber+": "+reason.trim()+".");
 ops.push({action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any});
 await applyCloudBatch(ops);
}

export interface SaveCloudOpeningBalanceInput {
 financialYear:string;accountType:OpeningBalanceRecord["accountType"];partyUid?:string;accountLabel:string;
 effectiveDate:string;amount:number;balanceType:"dr"|"cr";sourceDescription:string;confirmedByUser:boolean;notes?:string;
}
export async function saveCloudOpeningBalance(input:SaveCloudOpeningBalanceInput):Promise<OpeningBalanceRecord>{
 if(!input.confirmedByUser)throw new Error("Please explicitly confirm this opening balance entry before saving.");
 const amount=roundCurrency(input.amount);if(!Number.isFinite(amount)||amount<=0)throw new Error("Opening balance amount must be greater than zero.");
 if(!input.sourceDescription.trim())throw new Error("Source description is required for every opening balance.");
 if(!input.accountLabel.trim())throw new Error("Account label is required.");
 const baseKey=input.financialYear+"::"+input.accountType+"::"+(input.partyUid||input.accountLabel.trim().toLowerCase());
 const rows=await listAllCloudRecords<OpeningBalanceRecord>("openingBalances");
 const existing=rows.find(x=>(x.record.uniqueKey===baseKey||x.record.uniqueKey.startsWith(baseKey+"::"))&&x.record.status==="active");
 if(existing)throw new Error("An active opening balance already exists for "+existing.record.accountLabel+" in FY "+input.financialYear+". Reverse it first before entering a replacement.");
 const now=new Date().toISOString(),record:OpeningBalanceRecord={uid:uid("ob"),createdAt:now,updatedAt:now,uniqueKey:baseKey,financialYear:input.financialYear,accountType:input.accountType,partyUid:input.partyUid,accountLabel:input.accountLabel.trim(),effectiveDate:input.effectiveDate,amount,balanceType:input.balanceType,sourceDescription:input.sourceDescription.trim(),confirmedByUser:true,status:"active",notes:(input.notes??"").trim()};
 const al=audit(record.uid,"openingBalance","create","Recorded opening balance for "+record.accountLabel+" ("+record.financialYear+"): ₹"+amount.toFixed(2)+" "+record.balanceType.toUpperCase()+".");
 await applyCloudBatch([
  {action:"create",table:"openingBalances",uid:record.uid,expectedRevision:0,record:record as any},
  {action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any}
 ]);
 return record;
}
export async function reverseCloudOpeningBalance(openingBalanceUid:string,reason:string):Promise<void>{
 if(reason.trim().length<5)throw new Error("Provide a reversal reason (minimum 5 characters).");
 const rows=await listAllCloudRecords<OpeningBalanceRecord>("openingBalances"),row=rows.find(x=>x.uid===openingBalanceUid);
 if(!row)throw new Error("Opening balance not found.");
 if(row.record.status==="reversed")throw new Error("Opening balance is already reversed.");
 const now=new Date().toISOString(),updated:OpeningBalanceRecord={...row.record,status:"reversed",reversalReason:reason.trim(),reversedAt:now,updatedAt:now};
 const al=audit(row.uid,"openingBalance","cancel","Reversed opening balance for "+row.record.accountLabel+": "+reason.trim()+".");
 await applyCloudBatch([
  {action:"update",table:"openingBalances",uid:row.uid,expectedRevision:row.revision,record:updated as any},
  {action:"create",table:"auditLogs",uid:al.uid,expectedRevision:0,record:al as any}
 ]);
}
