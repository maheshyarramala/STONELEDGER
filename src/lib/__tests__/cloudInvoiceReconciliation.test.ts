import { describe, expect, it } from "vitest";
import { reconcileCloudInvoices, reconcileCloudTransporterSettlements } from "../cloudInvoiceReconciliation";
import { validateExpenseEditAgainstAllocations, validateExpenseCanBeCancelled } from "../cloudExpenses";
import type { SaveCloudExpenseInput } from "../cloudExpenses";
import type { PaymentRecord, PaymentEventRecord, PaymentAllocationRecord, PurchaseInvoice, SalesInvoice, AdvanceRecord, AdvanceAllocationRecord, ExpenseRecord, LorryHireRecord } from "@/src/db/types";

const sales = (overrides: Partial<SalesInvoice> = {}) => ({
  uid: "si-1", invoiceNumber: "SI-001", documentKind: "tax_invoice", status: "finalized",
  customerUid: "cust-1", totalAmount: 1000, receivedAmount: 600, balanceDue: 400, ...overrides,
} as SalesInvoice);
const purchase = (overrides: Partial<PurchaseInvoice> = {}) => ({
  uid: "pi-1", invoiceNumber: "PI-001", status: "finalized",
  supplierUid: "sup-1", totalAmount: 1000, paidAmount: 400, balanceDue: 600, ...overrides,
} as PurchaseInvoice);
const payment = (overrides: Partial<PaymentRecord> = {}) => ({
  uid: "pay-1", referenceNumber: "PV-001", status: "posted", partyType: "supplier",
  partyUid: "sup-1", amount: 400, allocations: [{ invoiceUid: "pi-1", invoiceNumber: "PI-001", targetType: "purchase_invoice", allocatedAmount: 400 }],
  ...overrides,
} as PaymentRecord);

describe("cloud invoice reconciliation", () => {
  it("matches invoice paid totals against active payment allocations", () => {
    expect(reconcileCloudInvoices({ salesInvoices: [], purchaseInvoices: [purchase()], payments: [payment()], advanceAllocations: [], advances: [] })).toEqual([]);
  });

  it("flags payment-to-invoice party mismatch and orphaned allocations", () => {
    const issues = reconcileCloudInvoices({
      salesInvoices: [sales({ receivedAmount: 700 })], purchaseInvoices: [],
      payments: [payment({ partyType: "supplier", partyUid: "sup-2", allocations: [
        { invoiceUid: "si-1", invoiceNumber: "SI-001", targetType: "sales_invoice", allocatedAmount: 600 },
        { invoiceUid: "missing", invoiceNumber: "MISSING", targetType: "sales_invoice", allocatedAmount: 100 },
      ] })],
      advanceAllocations: [], advances: [],
    });
    expect(issues.some((issue) => issue.id.startsWith("party:"))).toBe(true);
    expect(issues.some((issue) => issue.id.startsWith("orphan:"))).toBe(true);
    expect(issues.some((issue) => issue.id.startsWith("balance-drift:"))).toBe(true);
  });

  it("detects duplicate invoice lines and allocations exceeding payment or invoice totals", () => {
    const issues = reconcileCloudInvoices({
      salesInvoices: [], purchaseInvoices: [purchase({ paidAmount: 1100, totalAmount: 1000 })],
      payments: [payment({ amount: 2000, allocations: [
        { invoiceUid: "pi-1", invoiceNumber: "PI-001", targetType: "purchase_invoice", allocatedAmount: 1100 },
        { invoiceUid: "pi-1", invoiceNumber: "PI-001", targetType: "purchase_invoice", allocatedAmount: 1100 },
      ] })],
      advanceAllocations: [], advances: [],
    });
    expect(issues.some((issue) => issue.id.startsWith("duplicate:"))).toBe(true);
    expect(issues.some((issue) => issue.id.startsWith("payment-overallocated:"))).toBe(true);
    expect(issues.some((issue) => issue.id.startsWith("invoice-overpaid:"))).toBe(true);
  });

  it("reconciles finalized credit and debit notes against the adjusted receivable", () => {
    const original = sales({ balanceDue: 200 });
    const credit = sales({
      uid: "cn-1", invoiceNumber: "CN-001", documentKind: "credit_note", originalInvoiceUid: original.uid,
      totalAmount: 250, receivedAmount: 0, balanceDue: 0,
    });
    const debit = sales({
      uid: "dn-1", invoiceNumber: "DN-001", documentKind: "debit_note", originalInvoiceUid: original.uid,
      totalAmount: 50, receivedAmount: 0, balanceDue: 0,
    });
    const receipt = payment({
      uid: "receipt-1", referenceNumber: "REC-001", partyType: "customer", partyUid: "cust-1",
      paymentType: "customer_receipt", amount: 600,
      allocations: [{ invoiceUid: original.uid, invoiceNumber: original.invoiceNumber, targetType: "sales_invoice", allocatedAmount: 600 }],
    });
    expect(reconcileCloudInvoices({
      salesInvoices: [original, credit, debit], purchaseInvoices: [], payments: [receipt],
      advanceAllocations: [], advances: [],
    })).toEqual([]);
  });

  it("flags invalid adjustment-note links, customer mismatches and excessive credit notes", () => {
    const original = sales({ balanceDue: 0, receivedAmount: 0 });
    const wrongParty = sales({
      uid: "cn-party", invoiceNumber: "CN-PARTY", documentKind: "credit_note", originalInvoiceUid: original.uid,
      customerUid: "cust-2", totalAmount: 100,
    });
    const excess = sales({
      uid: "cn-excess", invoiceNumber: "CN-EXCESS", documentKind: "credit_note", originalInvoiceUid: original.uid,
      totalAmount: 1000,
    });
    const orphan = sales({
      uid: "cn-orphan", invoiceNumber: "CN-ORPHAN", documentKind: "debit_note", originalInvoiceUid: "missing",
      totalAmount: 100,
    });
    const issues = reconcileCloudInvoices({
      salesInvoices: [original, wrongParty, excess, orphan], purchaseInvoices: [],
      payments: [], advanceAllocations: [], advances: [],
    });
    expect(issues.some((issue) => issue.id === "note-party:cn-party")).toBe(true);
    expect(issues.some((issue) => issue.id === "note-overadjusted:si-1")).toBe(true);
    expect(issues.some((issue) => issue.id === "note-orphan:cn-orphan")).toBe(true);
  });

  it("reports collections exceeding a credit-note-adjusted receivable as customer credit", () => {
    const original = sales({ receivedAmount: 900, balanceDue: 0 });
    const credit = sales({
      uid: "cn-credit-balance", invoiceNumber: "CN-CREDIT-BALANCE", documentKind: "credit_note",
      originalInvoiceUid: original.uid, totalAmount: 200,
    });
    const receipt = payment({
      uid: "receipt-credit-balance", partyType: "customer", partyUid: "cust-1",
      paymentType: "customer_receipt", amount: 900,
      allocations: [{ invoiceUid: original.uid, invoiceNumber: original.invoiceNumber, targetType: "sales_invoice", allocatedAmount: 900 }],
    });
    const issues = reconcileCloudInvoices({
      salesInvoices: [original, credit], purchaseInvoices: [], payments: [receipt],
      advanceAllocations: [], advances: [],
    });
    expect(issues.some((issue) => issue.id === "credit-balance-after-note:si-1" && issue.severity === "warning" && issue.amount === 100)).toBe(true);
    expect(issues.some((issue) => issue.id === "invoice-overpaid:si-1")).toBe(false);
  });

  it("detects stored sales invoice balance drift after adjustment notes", () => {
    const original = sales({ receivedAmount: 600, balanceDue: 200 });
    const credit = sales({
      uid: "cn-drift", invoiceNumber: "CN-DRIFT", documentKind: "credit_note", originalInvoiceUid: original.uid,
      totalAmount: 250,
    });
    const receipt = payment({
      uid: "receipt-drift", partyType: "customer", partyUid: "cust-1", paymentType: "customer_receipt",
      amount: 600, allocations: [{ invoiceUid: original.uid, invoiceNumber: original.invoiceNumber, targetType: "sales_invoice", allocatedAmount: 600 }],
    });
    const issues = reconcileCloudInvoices({
      salesInvoices: [original, credit], purchaseInvoices: [], payments: [receipt],
      advanceAllocations: [], advances: [],
    });
    expect(issues.some((issue) => issue.id === "outstanding-drift:si-1" && issue.amount === 50)).toBe(true);
  });


  it("reconciles Lorry Hire balances against active payout and advance allocation rows", () => {
    const hire = { uid:"lh-1", voucherNumber:"LHV-001", status:"confirmed", transporterUid:"tr-1", grandTotalPayable:1000, advancePaid:200, balancePayable:300 } as any;
    const payout = { uid:"pay-t", referenceNumber:"TPV-001", status:"posted", partyType:"transporter", paymentType:"transporter_payment", partyUid:"tr-1", amount:500, mode:"cash" } as PaymentRecord;
    const advance = { uid:"adv-t", advanceNumber:"ADV-T", status:"partially_adjusted", partyType:"transporter", direction:"paid", partyUid:"tr-1", originalAmount:500, adjustedAmount:200, availableBalance:300 } as AdvanceRecord;
    const issues = reconcileCloudTransporterSettlements({ lorryHires:[hire], payments:[payout], paymentAllocations:[{uid:"pa-1",paymentUid:"pay-t",paymentRefNumber:"TPV-001",targetType:"lorry_hire",targetUid:"lh-1",partyType:"transporter",partyUid:"tr-1",allocatedAmount:500,status:"active"} as any], advances:[advance], advanceAllocations:[{uid:"aa-t",advanceUid:"adv-t",advanceNumber:"ADV-T",targetType:"lorry_hire",targetUid:"lh-1",partyType:"transporter",partyUid:"tr-1",allocatedAmount:200,status:"active"} as any], paymentEvents:[{uid:"evt-created",paymentUid:"pay-t",paymentRefNumber:"TPV-001",eventType:"created",amount:500,summary:"Created",actor:"StoneLedger"} as PaymentEventRecord] });
    expect(issues).toEqual([]);
  });
  it("flags transporter payout party mismatches and voucher settlement drift", () => {
    const hire = {uid:"lh-2",voucherNumber:"LHV-002",status:"confirmed",transporterUid:"tr-1",grandTotalPayable:1000,advancePaid:0,balancePayable:500} as any;
    const payout = {uid:"pay-wrong",referenceNumber:"TPV-002",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-2"} as PaymentRecord;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[hire],payments:[payout],paymentAllocations:[{uid:"pa-wrong",paymentUid:"pay-wrong",paymentRefNumber:"TPV-002",targetType:"lorry_hire",targetUid:"lh-2",partyType:"transporter",partyUid:"tr-2",allocatedAmount:700,status:"active"} as any],advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-payout-party:pa-wrong")).toBe(true);
    expect(issues.some(x=>x.id==="transporter-balance-drift:lh-2")).toBe(true);
  });
  it("checks transporter advance adjusted and available balances against active allocations", () => {
    const advance = {uid:"adv-drift",advanceNumber:"ADV-D",status:"partially_adjusted",partyType:"transporter",direction:"paid",partyUid:"tr-1",originalAmount:500,adjustedAmount:300,availableBalance:200} as AdvanceRecord;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[],paymentAllocations:[],advances:[advance],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-advance-balance-drift:adv-drift")).toBe(true);
  });

  it("includes active advances and ignores reversed payments, advances and cancelled invoices", () => {
    const advance = { uid: "adv-1", status: "open", partyType: "supplier", partyUid: "sup-1" } as AdvanceRecord;
    const allocation = { uid: "aa-1", advanceUid: "adv-1", advanceNumber: "ADV-1", partyUid: "sup-1", targetType: "purchase_invoice", targetUid: "pi-1", allocatedAmount: 400, status: "active" } as AdvanceAllocationRecord;
    expect(reconcileCloudInvoices({
      salesInvoices: [], purchaseInvoices: [purchase({ paidAmount: 400 })],
      payments: [payment({ status: "reversed" })], advanceAllocations: [allocation], advances: [advance],
    })).toEqual([]);
    expect(reconcileCloudInvoices({
      salesInvoices: [], purchaseInvoices: [purchase({ status: "cancelled" })],
      payments: [], advanceAllocations: [allocation], advances: [advance],
    }).some((issue) => issue.id.startsWith("advance-orphan:"))).toBe(true);
  });

  it("flags active transporter payout allocations with missing or inactive source payments", () => {
    const missingSource = {uid:"pa-missing-source",paymentUid:"missing-payment",paymentRefNumber:"TPV-M",targetType:"lorry_hire",targetUid:"lh-3",partyType:"transporter",partyUid:"tr-1",allocatedAmount:100,status:"active"} as any;
    const reversedSource = {uid:"pa-reversed-source",paymentUid:"pay-reversed",paymentRefNumber:"TPV-R",targetType:"lorry_hire",targetUid:"lh-3",partyType:"transporter",partyUid:"tr-1",allocatedAmount:100,status:"active"} as any;
    const reversedPayment = {uid:"pay-reversed",referenceNumber:"TPV-R",status:"reversed",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1"} as PaymentRecord;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[reversedPayment],paymentAllocations:[missingSource,reversedSource],advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-payout-source:pa-missing-source")).toBe(true);
    expect(issues.some(x=>x.id==="transporter-payout-source:pa-reversed-source")).toBe(true);
  });

  it("flags active transporter advance allocations with missing sources and invalid amounts", () => {
    const missing = {uid:"aa-missing-source",advanceUid:"missing-advance",advanceNumber:"ADV-M",targetType:"lorry_hire",targetUid:"lh-4",partyType:"transporter",partyUid:"tr-1",allocatedAmount:100,status:"active"} as any;
    const invalid = {uid:"aa-invalid-amount",advanceUid:"adv-valid",advanceNumber:"ADV-V",targetType:"lorry_hire",targetUid:"lh-4",partyType:"transporter",partyUid:"tr-1",allocatedAmount:0,status:"active"} as any;
    const advance = {uid:"adv-valid",advanceNumber:"ADV-V",status:"open",partyType:"transporter",direction:"paid",partyUid:"tr-1",originalAmount:100,adjustedAmount:0,availableBalance:100} as AdvanceRecord;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[],paymentAllocations:[],advances:[advance],advanceAllocations:[missing,invalid]});
    expect(issues.some(x=>x.id==="transporter-advance-source:aa-missing-source")).toBe(true);
    expect(issues.some(x=>x.id==="transporter-advance-amount:aa-invalid-amount")).toBe(true);
  });

  it("flags duplicate active payout and advance allocations for the same voucher", () => {
    const hire = {uid:"lh-dup",voucherNumber:"LHV-DUP",status:"confirmed",transporterUid:"tr-1",grandTotalPayable:1000,advancePaid:200,balancePayable:300} as any;
    const payout = {uid:"pay-dup",referenceNumber:"TPV-DUP",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:500} as PaymentRecord;
    const advance = {uid:"adv-dup",advanceNumber:"ADV-DUP",status:"partially_adjusted",partyType:"transporter",direction:"paid",partyUid:"tr-1",originalAmount:300,adjustedAmount:200,availableBalance:100} as AdvanceRecord;
    const paymentAllocations = ["pa-dup-1","pa-dup-2"].map(uid=>({uid,paymentUid:"pay-dup",paymentRefNumber:"TPV-DUP",targetType:"lorry_hire",targetUid:hire.uid,partyType:"transporter",partyUid:"tr-1",allocatedAmount:250,status:"active"} as any));
    const advanceAllocations = ["aa-dup-1","aa-dup-2"].map(uid=>({uid,advanceUid:"adv-dup",advanceNumber:"ADV-DUP",targetType:"lorry_hire",targetUid:hire.uid,partyType:"transporter",partyUid:"tr-1",allocatedAmount:100,status:"active"} as any));
    const issues = reconcileCloudTransporterSettlements({lorryHires:[hire],payments:[payout],paymentAllocations,advances:[advance],advanceAllocations});
    expect(issues.some(x=>x.id==="transporter-duplicate-allocation:payout:pay-dup:lh-dup")).toBe(true);
    expect(issues.some(x=>x.id==="transporter-duplicate-allocation:advance:adv-dup:lh-dup")).toBe(true);
  });

  it("requires transporter payout allocations to reconcile exactly to the payment amount", () => {
    const over = {uid:"pay-over",referenceNumber:"TPV-OVER",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:400} as PaymentRecord;
    const under = {uid:"pay-under",referenceNumber:"TPV-UNDER",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:500} as PaymentRecord;
    const rows = [
      {uid:"pa-over",paymentUid:over.uid,paymentRefNumber:over.referenceNumber,targetType:"lorry_hire",targetUid:"lh-over",partyType:"transporter",partyUid:"tr-1",allocatedAmount:450,status:"active"},
      {uid:"pa-under",paymentUid:under.uid,paymentRefNumber:under.referenceNumber,targetType:"lorry_hire",targetUid:"lh-under",partyType:"transporter",partyUid:"tr-1",allocatedAmount:450,status:"active"},
    ] as any[];
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[over,under],paymentAllocations:rows,advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-payment-overallocated:pay-over"&&x.amount===50)).toBe(true);
    expect(issues.some(x=>x.id==="transporter-payment-underallocated:pay-under"&&x.amount===50)).toBe(true);
  });

  it("ignores reversed duplicate allocations when checking duplicate settlement links", () => {
    const payment = {uid:"pay-reversed-duplicate",referenceNumber:"TPV-RD",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:300} as PaymentRecord;
    const rows = [
      {uid:"pa-active",paymentUid:payment.uid,paymentRefNumber:payment.referenceNumber,targetType:"lorry_hire",targetUid:"lh-rd",partyType:"transporter",partyUid:"tr-1",allocatedAmount:300,status:"active"},
      {uid:"pa-reversed",paymentUid:payment.uid,paymentRefNumber:payment.referenceNumber,targetType:"lorry_hire",targetUid:"lh-rd",partyType:"transporter",partyUid:"tr-1",allocatedAmount:100,status:"reversed"},
    ] as any[];
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[payment],paymentAllocations:rows,advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id.startsWith("transporter-duplicate-allocation:"))).toBe(false);
    expect(issues.some(x=>x.id==="transporter-payment-overallocated:"+payment.uid)).toBe(false);
    expect(issues.some(x=>x.id==="transporter-payment-underallocated:"+payment.uid)).toBe(false);
  });

  it("flags missing non-cash references and duplicate external transporter payment references", () => {
    const one = {uid:"pay-ref-1",referenceNumber:"TPV-REF-1",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:200,mode:"upi",upiRef:"UPI-123"} as PaymentRecord;
    const two = {uid:"pay-ref-2",referenceNumber:"TPV-REF-2",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:300,mode:"upi",upiRef:"upi-123"} as PaymentRecord;
    const missing = {uid:"pay-ref-missing",referenceNumber:"TPV-REF-3",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:100,mode:"bank_transfer"} as PaymentRecord;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[one,two,missing],paymentAllocations:[],advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-payment-reference-duplicate:upi:upi-123")).toBe(true);
    expect(issues.some(x=>x.id==="transporter-payment-reference-missing:pay-ref-missing")).toBe(true);
  });

  it("checks transporter payment creation event amount and reference consistency", () => {
    const payment = {uid:"pay-event",referenceNumber:"TPV-EVENT",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:750,mode:"bank_transfer",bankOrUpiRef:"NEFT-777"} as PaymentRecord;
    const events = [
      {uid:"evt-event-created",paymentUid:payment.uid,paymentRefNumber:"TPV-EVENT",eventType:"created",amount:700,summary:"Created",actor:"StoneLedger"},
      {uid:"evt-event-wrong-ref",paymentUid:payment.uid,paymentRefNumber:"TPV-OLD",eventType:"allocated",amount:50,summary:"Allocated",actor:"StoneLedger"},
    ] as PaymentEventRecord[];
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[payment],paymentAllocations:[],advances:[],advanceAllocations:[],paymentEvents:events});
    expect(issues.some(x=>x.id==="transporter-payment-created-event-amount:evt-event-created"&&x.amount===50)).toBe(true);
    expect(issues.some(x=>x.id==="transporter-payment-event-reference:evt-event-wrong-ref")).toBe(true);
  });

  it("flags active transporter payments with reversal events and missing event history", () => {
    const active = {uid:"pay-active-event",referenceNumber:"TPV-ACTIVE",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:100,mode:"cash"} as PaymentRecord;
    const events = [{uid:"evt-reversed-active",paymentUid:active.uid,paymentRefNumber:active.referenceNumber,eventType:"reversed",amount:100,summary:"Reversed",actor:"StoneLedger"}] as PaymentEventRecord[];
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[active],paymentAllocations:[],advances:[],advanceAllocations:[],paymentEvents:events});
    expect(issues.some(x=>x.id==="transporter-payment-active-terminal-event:evt-reversed-active")).toBe(true);
    const legacyIssues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[active],paymentAllocations:[],advances:[],advanceAllocations:[]});
    expect(legacyIssues.some(x=>x.id==="transporter-payment-events-missing:"+active.uid&&x.severity==="warning")).toBe(true);
  });


  it("flags payout allocation references that do not match their parent payment", () => {
    const payment = {uid:"pay-ref-mismatch",referenceNumber:"TPV-CANONICAL",status:"posted",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:250} as PaymentRecord;
    const allocation = {uid:"pa-ref-mismatch",paymentUid:payment.uid,paymentRefNumber:"TPV-STALE",targetType:"lorry_hire",targetUid:"lh-ref",partyType:"transporter",partyUid:"tr-1",allocatedAmount:250,status:"active"} as any;
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[payment],paymentAllocations:[allocation],advances:[],advanceAllocations:[]});
    expect(issues.some(x=>x.id==="transporter-payout-reference:"+allocation.uid)).toBe(true);
  });

  it("flags orphan payment events and terminal event status mismatches", () => {
    const payment = {uid:"pay-terminal",referenceNumber:"TPV-TERMINAL",status:"reversed",partyType:"transporter",paymentType:"transporter_payment",partyUid:"tr-1",amount:100,mode:"cash"} as PaymentRecord;
    const events = [
      {uid:"evt-terminal-wrong",paymentUid:payment.uid,paymentRefNumber:payment.referenceNumber,eventType:"cancelled",amount:100,summary:"Cancelled",actor:"StoneLedger"},
      {uid:"evt-orphan",paymentUid:"missing-payment",paymentRefNumber:"TPV-ORPHAN",eventType:"created",summary:"Created",actor:"StoneLedger"},
    ] as PaymentEventRecord[];
    const issues = reconcileCloudTransporterSettlements({lorryHires:[],payments:[payment],paymentAllocations:[],advances:[],advanceAllocations:[],paymentEvents:events});
    expect(issues.some(x=>x.id==="transporter-payment-terminal-event-mismatch:"+payment.uid)).toBe(true);
    expect(issues.some(x=>x.id==="transporter-payment-event-orphan:evt-orphan")).toBe(true);
  });

  it("detects active invoice allocation rows linked to reversed payments", () => {
    const reversed = payment({ uid: "pay-row-reversed", status: "reversed", referenceNumber: "PAY-REV" });
    const allocation = { uid: "pa-row-reversed", paymentUid: reversed.uid, paymentRefNumber: reversed.referenceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", targetNumber: "SI-001", allocatedAmount: 100, allocationDate: "2026-12-01", status: "active" } as PaymentAllocationRecord;
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [], payments: [reversed], advanceAllocations: [], advances: [], paymentAllocations: [allocation] });
    expect(issues.some((issue) => issue.id === "invoice-allocation-source:" + allocation.uid && issue.severity === "error")).toBe(true);
  });

  it("validates invoice allocation targets, parties, amounts and parent payment totals", () => {
    const active = payment({ uid: "pay-row-active", status: "posted", referenceNumber: "PAY-ACT", amount: 100 });
    const rows = [
      { uid: "pa-row-valid", paymentUid: active.uid, paymentRefNumber: active.referenceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", targetNumber: "SI-001", allocatedAmount: 70, allocationDate: "2026-12-01", status: "active" },
      { uid: "pa-row-wrong-party", paymentUid: active.uid, paymentRefNumber: active.referenceNumber, partyType: "customer", partyUid: "cust-2", targetType: "sales_invoice", targetUid: "si-1", targetNumber: "SI-001", allocatedAmount: 50, allocationDate: "2026-12-01", status: "active" },
    ] as PaymentAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [], payments: [active], advanceAllocations: [], advances: [], paymentAllocations: rows });
    expect(issues.some((issue) => issue.id === "invoice-allocation-party:" + rows[1].uid)).toBe(true);
    expect(issues.some((issue) => issue.id === "invoice-allocation-overpayment:" + active.uid && issue.amount === 20)).toBe(true);
  });

  it("warns when reversed invoice allocations lack reversal audit details", () => {
    const active = payment({ uid: "pay-row-audit", status: "posted", referenceNumber: "PAY-AUDIT", amount: 100 });
    const allocation = { uid: "pa-row-audit", paymentUid: active.uid, paymentRefNumber: active.referenceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", targetNumber: "SI-001", allocatedAmount: 100, allocationDate: "2026-12-01", status: "reversed" } as PaymentAllocationRecord;
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [], payments: [active], advanceAllocations: [], advances: [], paymentAllocations: [allocation] });
    expect(issues.some((issue) => issue.id === "invoice-allocation-reversal-audit:" + allocation.uid && issue.severity === "warning")).toBe(true);
  });

  it("reconciles customer and supplier advance balances against active invoice allocations", () => {
    const customerAdvance = { uid: "adv-cust", advanceNumber: "ADV-C", partyType: "customer", partyUid: "cust-1", direction: "received", originalAmount: 500, adjustedAmount: 200, availableBalance: 300, status: "partially_adjusted" } as AdvanceRecord;
    const supplierAdvance = { uid: "adv-sup", advanceNumber: "ADV-S", partyType: "supplier", partyUid: "sup-1", direction: "paid", originalAmount: 400, adjustedAmount: 100, availableBalance: 300, status: "partially_adjusted" } as AdvanceRecord;
    const allocations = [
      { uid: "aa-cust", advanceUid: customerAdvance.uid, advanceNumber: customerAdvance.advanceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", allocatedAmount: 200, status: "active" },
      { uid: "aa-sup", advanceUid: supplierAdvance.uid, advanceNumber: supplierAdvance.advanceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "purchase_invoice", targetUid: "pi-1", allocatedAmount: 100, status: "active" },
    ] as AdvanceAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [sales({ receivedAmount: 200, balanceDue: 800 })], purchaseInvoices: [purchase({ paidAmount: 100, balanceDue: 900 })], payments: [], advances: [customerAdvance, supplierAdvance], advanceAllocations: allocations });
    expect(issues.filter(x => x.id.startsWith("advance-"))).toEqual([]);
  });

  it("flags advance allocation party, direction, target and duplicate mismatches", () => {
    const advance = { uid: "adv-invalid", advanceNumber: "ADV-I", partyType: "customer", partyUid: "cust-1", direction: "paid", originalAmount: 500, adjustedAmount: 200, availableBalance: 300, status: "partially_adjusted" } as AdvanceRecord;
    const rows = [
      { uid: "aa-invalid-1", advanceUid: advance.uid, advanceNumber: advance.advanceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "sales_invoice", targetUid: "si-1", allocatedAmount: 100, status: "active" },
      { uid: "aa-invalid-2", advanceUid: advance.uid, advanceNumber: advance.advanceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", allocatedAmount: 100, status: "active" },
      { uid: "aa-invalid-3", advanceUid: advance.uid, advanceNumber: advance.advanceNumber, partyType: "customer", partyUid: "cust-1", targetType: "purchase_invoice", targetUid: "pi-1", allocatedAmount: 100, status: "active" },
      { uid: "aa-invalid-4", advanceUid: advance.uid, advanceNumber: advance.advanceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "missing", allocatedAmount: 100, status: "active" },
    ] as AdvanceAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [purchase()], payments: [], advances: [advance], advanceAllocations: rows });
    expect(issues.some(x => x.id === "advance-allocation-source-party:aa-invalid-1")).toBe(true);
    expect(issues.some(x => x.id === "advance-party:aa-invalid-1")).toBe(true);
    expect(issues.some(x => x.id === "advance-party:aa-invalid-3")).toBe(true);
    expect(issues.some(x => x.id === "advance-orphan:aa-invalid-4")).toBe(true);
    expect(issues.some(x => x.id === "advance-duplicate-allocation:adv-invalid:sales_invoice:si-1")).toBe(true);
  });

  it("detects advance over-allocation, stale balances and active rows on terminal advances", () => {
    const over = { uid: "adv-over", advanceNumber: "ADV-O", partyType: "supplier", partyUid: "sup-1", direction: "paid", originalAmount: 100, adjustedAmount: 140, availableBalance: 0, status: "fully_adjusted" } as AdvanceRecord;
    const terminal = { uid: "adv-terminal", advanceNumber: "ADV-T", partyType: "customer", partyUid: "cust-1", direction: "received", originalAmount: 100, adjustedAmount: 100, availableBalance: 0, status: "reversed" } as AdvanceRecord;
    const rows = [
      { uid: "aa-over-1", advanceUid: over.uid, advanceNumber: over.advanceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "purchase_invoice", targetUid: "pi-1", allocatedAmount: 100, status: "active" },
      { uid: "aa-over-2", advanceUid: over.uid, advanceNumber: over.advanceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "purchase_invoice", targetUid: "pi-2", allocatedAmount: 50, status: "active" },
      { uid: "aa-terminal", advanceUid: terminal.uid, advanceNumber: terminal.advanceNumber, partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", allocatedAmount: 100, status: "active" },
    ] as AdvanceAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [purchase()], payments: [], advances: [over, terminal], advanceAllocations: rows });
    expect(issues.some(x => x.id === "advance-overallocated:" + over.uid)).toBe(true);
    expect(issues.some(x => x.id === "advance-balance-drift:" + over.uid)).toBe(true);
    expect(issues.some(x => x.id === "advance-terminal-active-allocations:" + terminal.uid)).toBe(true);
  });

  it("warns for reversed advance allocations without reversal audit details", () => {
    const row = { uid: "aa-reversed-audit", advanceUid: "adv-old", advanceNumber: "ADV-OLD", partyType: "customer", partyUid: "cust-1", targetType: "sales_invoice", targetUid: "si-1", allocatedAmount: 50, status: "reversed" } as AdvanceAllocationRecord;
    const issues = reconcileCloudInvoices({ salesInvoices: [sales()], purchaseInvoices: [], payments: [], advances: [], advanceAllocations: [row] });
    expect(issues.some(x => x.id === "advance-allocation-reversal-audit:" + row.uid && x.severity === "warning")).toBe(true);
  });

  it("reconciles supplier expense payments and Lorry Hire-linked expense sources", () => {
    const expense = { uid: "exp-1", expenseNumber: "EXP-001", amount: 1000, paidAmount: 250, balanceDue: 750, paymentStatus: "partial", vendorType: "supplier", vendorUid: "sup-1", sourceType: "lorry_hire", sourceUid: "lh-exp-1", linkedTransporterUid: "tr-1", status: "posted" } as ExpenseRecord;
    const hire = { uid: "lh-exp-1", voucherNumber: "LHV-EXP-1", transporterUid: "tr-1", status: "confirmed" } as LorryHireRecord;
    const supplierPayment = payment({ uid: "pay-exp", referenceNumber: "SPV-EXP", partyType: "supplier", partyUid: "sup-1", paymentType: "supplier_payment", amount: 250, allocations: [] });
    const allocation = { uid: "pa-exp", paymentUid: supplierPayment.uid, paymentRefNumber: supplierPayment.referenceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 250, status: "active" } as PaymentAllocationRecord;
    const issues = reconcileCloudInvoices({ salesInvoices: [], purchaseInvoices: [], payments: [supplierPayment], advanceAllocations: [], advances: [], paymentAllocations: [allocation], expenses: [expense], lorryHires: [hire] });
    expect(issues.filter(x => x.id.startsWith("expense-") || x.id.startsWith("lorry-hire-expense-") || x.id.startsWith("payment-allocation-"))).toEqual([]);
  });

  it("flags supplier expense allocations with wrong payment party, missing source and cancelled targets", () => {
    const expense = { uid: "exp-wrong", expenseNumber: "EXP-W", amount: 500, paidAmount: 0, balanceDue: 500, vendorType: "supplier", vendorUid: "sup-1", status: "posted" } as ExpenseRecord;
    const wrongPayment = payment({ uid: "pay-wrong-exp", referenceNumber: "SPV-W", partyType: "supplier", partyUid: "sup-2", paymentType: "supplier_payment", amount: 200, allocations: [] });
    const cancelled = { ...expense, uid: "exp-cancelled", expenseNumber: "EXP-C", status: "cancelled" } as ExpenseRecord;
    const rows = [
      { uid: "pa-wrong-party", paymentUid: wrongPayment.uid, paymentRefNumber: wrongPayment.referenceNumber, partyType: "supplier", partyUid: "sup-2", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 100, status: "active" },
      { uid: "pa-missing-source", paymentUid: "missing-payment", paymentRefNumber: "SPV-M", partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 50, status: "active" },
      { uid: "pa-cancelled", paymentUid: wrongPayment.uid, paymentRefNumber: wrongPayment.referenceNumber, partyType: "supplier", partyUid: "sup-2", targetType: "expense", targetUid: cancelled.uid, targetNumber: cancelled.expenseNumber, allocatedAmount: 25, status: "active" },
    ] as PaymentAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [], purchaseInvoices: [], payments: [wrongPayment], advanceAllocations: [], advances: [], paymentAllocations: rows, expenses: [expense, cancelled] });
    expect(issues.some(x => x.id === "expense-allocation-party:pa-wrong-party")).toBe(true);
    expect(issues.some(x => x.id === "expense-allocation-source:pa-missing-source")).toBe(true);
    expect(issues.some(x => x.id === "expense-allocation-target:pa-cancelled")).toBe(true);
  });

  it("detects expense allocation overpayment, paid/balance drift and missing reversal audit", () => {
    const expense = { uid: "exp-drift", expenseNumber: "EXP-D", amount: 100, paidAmount: 150, balanceDue: 10, vendorType: "supplier", vendorUid: "sup-1", status: "posted" } as ExpenseRecord;
    const pay = payment({ uid: "pay-drift", referenceNumber: "SPV-D", partyType: "supplier", partyUid: "sup-1", paymentType: "supplier_payment", amount: 150, allocations: [] });
    const rows = [
      { uid: "pa-drift-1", paymentUid: pay.uid, paymentRefNumber: pay.referenceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 100, status: "active" },
      { uid: "pa-drift-2", paymentUid: pay.uid, paymentRefNumber: pay.referenceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 50, status: "active" },
      { uid: "pa-reversed-exp", paymentUid: pay.uid, paymentRefNumber: pay.referenceNumber, partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: expense.uid, targetNumber: expense.expenseNumber, allocatedAmount: 10, status: "reversed" },
    ] as PaymentAllocationRecord[];
    const issues = reconcileCloudInvoices({ salesInvoices: [], purchaseInvoices: [], payments: [pay], advanceAllocations: [], advances: [], paymentAllocations: rows, expenses: [expense] });
    expect(issues.some(x => x.id === "expense-overallocated:" + expense.uid)).toBe(true);
    expect(issues.some(x => x.id === "expense-balance-drift:" + expense.uid)).toBe(true);
    expect(issues.some(x => x.id === "expense-allocation-reversal-audit:pa-reversed-exp")).toBe(true);
  });

  it("flags Lorry Hire-linked expenses whose source voucher or transporter does not match", () => {
    const expense = { uid: "exp-lh-invalid", expenseNumber: "EXP-LH", amount: 300, paidAmount: 0, balanceDue: 300, sourceType: "lorry_hire", sourceUid: "lh-source", linkedTransporterUid: "tr-wrong", status: "posted" } as ExpenseRecord;
    const hire = { uid: "lh-source", voucherNumber: "LHV-SOURCE", transporterUid: "tr-right", status: "confirmed" } as LorryHireRecord;
    const issues = reconcileCloudInvoices({ salesInvoices: [], purchaseInvoices: [], payments: [], advanceAllocations: [], advances: [], expenses: [expense], lorryHires: [hire] });
    expect(issues.some(x => x.id === "lorry-hire-expense-party:" + expense.uid)).toBe(true);
  });

  it("prevents editing an expense total or paid amount while supplier allocations are active", () => {
    const current = { uid: "exp-protected", expenseNumber: "EXP-P", amount: 500, paidAmount: 200, vendorUid: "sup-1", vendorType: "supplier", status: "posted" } as ExpenseRecord;
    const input = { expenseDate: "2026-12-26", category: "loading", categoryLabel: "Loading", description: "Updated description", amountBeforeGst: 500, gstTreatment: "none", paidAmount: 200, paymentMode: "bank_transfer", paidTo: "Supplier" } as SaveCloudExpenseInput;
    const allocation = { uid: "pa-protected", paymentUid: "pay-1", paymentRefNumber: "SPV-1", partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: current.uid, targetNumber: current.expenseNumber, allocatedAmount: 200, status: "active" } as PaymentAllocationRecord;
    expect(() => validateExpenseEditAgainstAllocations(current, { ...input, amountBeforeGst: 600 }, [allocation])).toThrow(/active supplier payment allocations/i);
    expect(() => validateExpenseEditAgainstAllocations(current, { ...input, paidAmount: 150 }, [allocation])).toThrow(/paid amount is controlled/i);
    expect(() => validateExpenseEditAgainstAllocations(current, input, [allocation])).not.toThrow();
  });

  it("blocks cancellation while an expense has active payment allocations but allows reversal-first cancellation", () => {
    const active = { uid: "pa-active", paymentUid: "pay-1", paymentRefNumber: "SPV-1", partyType: "supplier", partyUid: "sup-1", targetType: "expense", targetUid: "exp-1", targetNumber: "EXP-1", allocatedAmount: 100, status: "active" } as PaymentAllocationRecord;
    const reversed = { ...active, uid: "pa-reversed", status: "reversed", reversedAt: "2026-12-26T10:00:00.000Z", reversalReason: "Payment corrected" } as PaymentAllocationRecord;
    expect(() => validateExpenseCanBeCancelled([active])).toThrow(/reverse or reallocate/i);
    expect(() => validateExpenseCanBeCancelled([reversed])).not.toThrow();
    expect(() => validateExpenseCanBeCancelled([])).not.toThrow();
  });
});
