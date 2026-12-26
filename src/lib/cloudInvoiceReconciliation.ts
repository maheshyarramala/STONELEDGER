import type { AdvanceAllocationRecord, AdvanceRecord, ExpenseRecord, LorryHireRecord, PaymentAllocationRecord, PaymentEventRecord, PaymentRecord, PurchaseInvoice, SalesInvoice } from "../db/types";

export type InvoiceReconciliationIssue = {
  id: string;
  severity: "error" | "warning";
  documentType: "sales_invoice" | "purchase_invoice" | "payment" | "expense" | "lorry_hire";
  documentUid: string;
  documentNumber: string;
  message: string;
  amount?: number;
};

const money = (value: number | undefined) => Math.round((Number(value) || 0) * 100) / 100;
const activePayment = (payment: PaymentRecord) => payment.status !== "reversed" && payment.status !== "cancelled";

export function reconcileCloudInvoices(input: {
  salesInvoices: SalesInvoice[];
  purchaseInvoices: PurchaseInvoice[];
  payments: PaymentRecord[];
  advanceAllocations: AdvanceAllocationRecord[];
  advances: AdvanceRecord[];
  paymentAllocations?: PaymentAllocationRecord[];
  expenses?: ExpenseRecord[];
  lorryHires?: LorryHireRecord[];
}): InvoiceReconciliationIssue[] {
  const issues: InvoiceReconciliationIssue[] = [];
  const invoices = new Map<string, { type: "sales_invoice" | "purchase_invoice"; uid: string; number: string; partyUid: string; total: number; paid: number; balance: number; adjustedByNotes: boolean; status: string }>();
  const salesByUid = new Map(input.salesInvoices.map((invoice) => [invoice.uid, invoice]));
  const noteTotals = new Map<string, { credit: number; debit: number }>();
  for (const note of input.salesInvoices) {
    if (note.documentKind !== "credit_note" && note.documentKind !== "debit_note") continue;
    if (note.status === "draft" || note.status === "cancelled") continue;
    const original = note.originalInvoiceUid ? salesByUid.get(note.originalInvoiceUid) : undefined;
    if (!original || original.documentKind !== "tax_invoice" || original.status === "draft" || original.status === "cancelled") {
      issues.push({ id: "note-orphan:" + note.uid, severity: "error", documentType: "sales_invoice", documentUid: note.uid, documentNumber: note.invoiceNumber, amount: money(note.totalAmount), message: "Posted credit/debit note does not reference an active original Tax Invoice." });
      continue;
    }
    if (note.customerUid !== original.customerUid) {
      issues.push({ id: "note-party:" + note.uid, severity: "error", documentType: "sales_invoice", documentUid: note.uid, documentNumber: note.invoiceNumber, amount: money(note.totalAmount), message: "Adjustment note customer does not match its original Tax Invoice." });
    }
    if (!Number.isFinite(note.totalAmount) || note.totalAmount <= 0) {
      issues.push({ id: "note-amount:" + note.uid, severity: "error", documentType: "sales_invoice", documentUid: note.uid, documentNumber: note.invoiceNumber, amount: money(note.totalAmount), message: "Posted adjustment note must have a positive amount." });
      continue;
    }
    const totals = noteTotals.get(original.uid) ?? { credit: 0, debit: 0 };
    if (note.documentKind === "credit_note") totals.credit = money(totals.credit + note.totalAmount);
    else totals.debit = money(totals.debit + note.totalAmount);
    noteTotals.set(original.uid, totals);
  }
  for (const invoice of input.salesInvoices) {
    if (invoice.documentKind !== "tax_invoice" || invoice.status === "draft" || invoice.status === "cancelled") continue;
    const notes = noteTotals.get(invoice.uid) ?? { credit: 0, debit: 0 };
    const adjustedTotal = money(invoice.totalAmount + notes.debit - notes.credit);
    if (adjustedTotal < -0.01) {
      issues.push({ id: "note-overadjusted:" + invoice.uid, severity: "error", documentType: "sales_invoice", documentUid: invoice.uid, documentNumber: invoice.invoiceNumber, amount: money(Math.abs(adjustedTotal)), message: "Posted credit notes exceed the original invoice value after debit-note adjustments." });
    }
    invoices.set(invoice.uid, { type: "sales_invoice", uid: invoice.uid, number: invoice.invoiceNumber, partyUid: invoice.customerUid, total: Math.max(0, adjustedTotal), paid: money(invoice.receivedAmount), balance: money(invoice.balanceDue), adjustedByNotes: Math.abs(notes.credit - notes.debit) > 0.01, status: invoice.status });
  }
  for (const invoice of input.purchaseInvoices) {
    if (invoice.status === "draft" || invoice.status === "cancelled") continue;
    invoices.set(invoice.uid, { type: "purchase_invoice", uid: invoice.uid, number: invoice.invoiceNumber, partyUid: invoice.supplierUid, total: money(invoice.totalAmount), paid: money(invoice.paidAmount), balance: money(invoice.balanceDue), adjustedByNotes: false, status: invoice.status });
  }

  const settled = new Map<string, number>();
  const add = (uid: string, amount: number) => settled.set(uid, money((settled.get(uid) ?? 0) + amount));
  for (const payment of input.payments) {
    if (!activePayment(payment)) continue;
    const allocations = payment.allocations ?? [];
    const seen = new Set<string>();
    const totalAllocated = money(allocations.reduce((sum, allocation) => sum + money(allocation.allocatedAmount), 0));
    if (totalAllocated > money(payment.amount) + 0.01) {
      issues.push({ id: "payment-overallocated:" + payment.uid, severity: "error", documentType: "payment", documentUid: payment.uid, documentNumber: payment.referenceNumber, amount: money(totalAllocated - payment.amount), message: "Active invoice allocations exceed this payment's amount." });
    }
    for (const allocation of allocations) {
      const target = invoices.get(allocation.invoiceUid);
      const type = allocation.targetType ?? (payment.partyType === "supplier" ? "purchase_invoice" : payment.partyType === "customer" ? "sales_invoice" : undefined);
      const key = type + ":" + allocation.invoiceUid;
      if (seen.has(key)) {
        issues.push({ id: "duplicate:" + payment.uid + ":" + key, severity: "error", documentType: "payment", documentUid: payment.uid, documentNumber: payment.referenceNumber, amount: money(allocation.allocatedAmount), message: "The same invoice appears more than once in this payment's allocation list." });
        continue;
      }
      seen.add(key);
      if (!target || !type || target.type !== type) {
        issues.push({ id: "orphan:" + payment.uid + ":" + allocation.invoiceUid, severity: "error", documentType: "payment", documentUid: payment.uid, documentNumber: payment.referenceNumber, amount: money(allocation.allocatedAmount), message: "Allocation points to an invoice that is missing, cancelled, or of the wrong document type." });
        continue;
      }
      const expectedParty = type === "sales_invoice" ? "customer" : "supplier";
      if (payment.partyType !== expectedParty || payment.partyUid !== target.partyUid) {
        issues.push({ id: "party:" + payment.uid + ":" + allocation.invoiceUid, severity: "error", documentType: "payment", documentUid: payment.uid, documentNumber: payment.referenceNumber, amount: money(allocation.allocatedAmount), message: "Payment party does not match the invoice customer or supplier." });
      }
      add(target.uid, money(allocation.allocatedAmount));
    }
  }

  const activeAdvances = new Map(input.advances.map((advance) => [advance.uid, advance]));
  const advanceRowsByUid = new Map<string, AdvanceAllocationRecord[]>();
  const advanceTargetGroups = new Map<string, AdvanceAllocationRecord[]>();
  for (const allocation of input.advanceAllocations) {
    if (allocation.status === "reversed") {
      if (!allocation.reversedAt || !allocation.reversalReason?.trim()) issues.push({ id: "advance-allocation-reversal-audit:" + allocation.uid, severity: "warning", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Reversed advance allocation is missing its reversal timestamp or reason." });
      continue;
    }
    const advance = activeAdvances.get(allocation.advanceUid);
    if (!advance || advance.status === "reversed" || advance.status === "cancelled") {
      issues.push({ id: "advance-source:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: !advance ? "Active advance allocation references a missing advance." : "Active advance allocation remains linked to a reversed or cancelled advance." });
      if (advance && (advance.status === "reversed" || advance.status === "cancelled")) issues.push({ id: "advance-terminal-active-allocations:" + advance.uid, severity: "error", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber ?? allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Reversed or cancelled advance still has active allocation rows." });
      continue;
    }
    if (!Number.isFinite(Number(allocation.allocatedAmount)) || Number(allocation.allocatedAmount) <= 0) {
      issues.push({ id: "advance-allocation-amount:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Active advance allocation must have a finite positive amount." });
      continue;
    }
    if ((allocation.partyType && advance.partyType !== allocation.partyType) || advance.partyUid !== allocation.partyUid || (advance.advanceNumber && advance.advanceNumber !== allocation.advanceNumber)) {
      issues.push({ id: "advance-allocation-source-party:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Advance allocation party or reference does not match its parent advance." });
    }
    advanceRowsByUid.set(advance.uid, [...(advanceRowsByUid.get(advance.uid) ?? []), allocation]);
    const duplicateKey = advance.uid + ":" + allocation.targetType + ":" + allocation.targetUid;
    advanceTargetGroups.set(duplicateKey, [...(advanceTargetGroups.get(duplicateKey) ?? []), allocation]);
    if (allocation.targetType === "sales_invoice" || allocation.targetType === "purchase_invoice") {
      const target = invoices.get(allocation.targetUid);
      if (!target || target.type !== allocation.targetType) {
        issues.push({ id: "advance-orphan:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Advance allocation references a missing, cancelled or incompatible invoice." });
        continue;
      }
      const expectedParty = target.type === "sales_invoice" ? "customer" : "supplier";
      const expectedDirection = target.type === "sales_invoice" ? "received" : "paid";
      if (advance.partyUid !== target.partyUid || (advance.direction && (advance.partyType !== expectedParty || advance.direction !== expectedDirection)) || (allocation.partyType && (allocation.partyType !== expectedParty || allocation.partyUid !== target.partyUid))) {
        issues.push({ id: "advance-party:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Advance type, direction or party does not match the invoice party." });
      }
      add(target.uid, money(allocation.allocatedAmount));
    }
  }
  for (const [key, rows] of advanceTargetGroups) {
    if (rows.length < 2) continue;
    const first = rows[0];
    issues.push({ id: "advance-duplicate-allocation:" + key, severity: "error", documentType: "payment", documentUid: first.uid, documentNumber: first.advanceNumber, amount: money(rows.reduce((sum, row) => sum + Number(row.allocatedAmount || 0), 0)), message: "Multiple active allocations link the same advance to the same target document." });
  }
  for (const advance of input.advances.filter((row) => row.partyType !== "transporter")) {
    // Older imported advances may predate the normalized amount/direction fields.
    // Keep those records readable; strict balance checks apply once all fields exist.
    if (!Number.isFinite(Number(advance.originalAmount)) || !Number.isFinite(Number(advance.adjustedAmount)) || !Number.isFinite(Number(advance.availableBalance)) || !advance.direction) continue;
    const rows = advanceRowsByUid.get(advance.uid) ?? [];
    const allocated = money(rows.reduce((sum, row) => sum + Number(row.allocatedAmount || 0), 0));
    const expectedAvailable = money(Math.max(0, advance.originalAmount - allocated));
    if (advance.status === "reversed" || advance.status === "cancelled") {
      if (allocated > 0.01) issues.push({ id: "advance-terminal-active-allocations:" + advance.uid, severity: "error", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber, amount: allocated, message: "Reversed or cancelled advance still has active allocation rows." });
      continue;
    }
    if (!Number.isFinite(Number(advance.originalAmount)) || advance.originalAmount <= 0) issues.push({ id: "advance-original-amount:" + advance.uid, severity: "error", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber, amount: money(advance.originalAmount), message: "Advance original amount must be finite and positive." });
    if (allocated > money(advance.originalAmount) + 0.01) issues.push({ id: "advance-overallocated:" + advance.uid, severity: "error", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber, amount: money(allocated - advance.originalAmount), message: "Active allocations exceed the advance original amount." });
    const drift = Math.max(Math.abs(money(advance.adjustedAmount) - allocated), Math.abs(money(advance.availableBalance) - expectedAvailable));
    if (drift > 0.01) issues.push({ id: "advance-balance-drift:" + advance.uid, severity: "warning", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber, amount: money(drift), message: "Advance adjusted and available balances do not match its active allocation rows." });
    const expectedStatus = expectedAvailable <= 0.01 ? "fully_adjusted" : allocated > 0.01 ? "partially_adjusted" : "open";
    if (advance.status !== expectedStatus) issues.push({ id: "advance-status-drift:" + advance.uid, severity: "warning", documentType: "payment", documentUid: advance.uid, documentNumber: advance.advanceNumber, amount: money(expectedAvailable), message: "Advance status does not match its active allocation balance." });
  }

  if (input.paymentAllocations || input.expenses || input.lorryHires) {
    const paymentByUid = new Map(input.payments.map((payment) => [payment.uid, payment]));
    const allocationTotals = new Map<string, number>();
    for (const allocation of input.paymentAllocations ?? []) {
      if (allocation.targetType !== "sales_invoice" && allocation.targetType !== "purchase_invoice") continue;
      const payment = paymentByUid.get(allocation.paymentUid);
      if (allocation.status === "reversed") {
        if (!allocation.reversedAt || !allocation.reversalReason?.trim()) {
          issues.push({ id: "invoice-allocation-reversal-audit:" + allocation.uid, severity: "warning", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.paymentRefNumber, amount: money(allocation.allocatedAmount), message: "Reversed invoice allocation is missing its reversal timestamp or reason." });
        }
        continue;
      }
      if (!payment || !activePayment(payment)) {
        issues.push({ id: "invoice-allocation-source:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.paymentRefNumber, amount: money(allocation.allocatedAmount), message: !payment ? "Active invoice allocation references a missing payment." : "Active invoice allocation remains linked to a reversed or cancelled payment." });
        continue;
      }
      const target = invoices.get(allocation.targetUid);
      if (!target || target.type !== allocation.targetType) {
        issues.push({ id: "invoice-allocation-target:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.paymentRefNumber, amount: money(allocation.allocatedAmount), message: "Active invoice allocation references a missing, cancelled or incompatible invoice." });
        continue;
      }
      const expectedParty = target.type === "sales_invoice" ? "customer" : "supplier";
      if (payment.partyType !== expectedParty || payment.partyUid !== target.partyUid || allocation.partyType !== expectedParty || allocation.partyUid !== target.partyUid) {
        issues.push({ id: "invoice-allocation-party:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.paymentRefNumber, amount: money(allocation.allocatedAmount), message: "Invoice allocation party does not match its payment and invoice." });
      }
      if (!Number.isFinite(Number(allocation.allocatedAmount)) || Number(allocation.allocatedAmount) <= 0) {
        issues.push({ id: "invoice-allocation-amount:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.paymentRefNumber, amount: money(allocation.allocatedAmount), message: "Active invoice allocation must have a finite positive amount." });
        continue;
      }
      allocationTotals.set(payment.uid, money((allocationTotals.get(payment.uid) ?? 0) + allocation.allocatedAmount));
    }
    for (const [paymentUid, total] of allocationTotals) {
      const payment = paymentByUid.get(paymentUid)!;
      if (total > money(payment.amount) + 0.01) {
        issues.push({ id: "invoice-allocation-overpayment:" + paymentUid, severity: "error", documentType: "payment", documentUid: paymentUid, documentNumber: payment.referenceNumber, amount: money(total - payment.amount), message: "Active invoice allocation rows exceed the parent payment amount." });
      }
    }
  }

  if (input.paymentAllocations || input.expenses || input.lorryHires) {
    const paymentByUid = new Map(input.payments.map((payment) => [payment.uid, payment]));
    const expenseByUid = new Map((input.expenses ?? []).map((expense) => [expense.uid, expense]));
    const hireByUid = new Map((input.lorryHires ?? []).map((hire) => [hire.uid, hire]));
    const expenseTotals = new Map<string, number>();
    const paymentTotals = new Map<string, number>();
    for (const allocation of input.paymentAllocations) {
      if (allocation.status === "reversed") {
        if (allocation.targetType === "expense" && (!allocation.reversedAt || !allocation.reversalReason?.trim())) {
          issues.push({ id: "expense-allocation-reversal-audit:" + allocation.uid, severity: "warning", documentType: "expense", documentUid: allocation.uid, documentNumber: allocation.targetNumber, amount: money(allocation.allocatedAmount), message: "Reversed expense allocation is missing its reversal timestamp or reason." });
        }
        continue;
      }
      if (!Number.isFinite(Number(allocation.allocatedAmount)) || Number(allocation.allocatedAmount) <= 0) {
        if (allocation.targetType === "expense") issues.push({ id: "expense-allocation-amount:" + allocation.uid, severity: "error", documentType: "expense", documentUid: allocation.uid, documentNumber: allocation.targetNumber, amount: money(allocation.allocatedAmount), message: "Active expense allocation must have a finite positive amount." });
        continue;
      }
      paymentTotals.set(allocation.paymentUid, money((paymentTotals.get(allocation.paymentUid) ?? 0) + Number(allocation.allocatedAmount)));
      if (allocation.targetType !== "expense") continue;
      const payment = paymentByUid.get(allocation.paymentUid);
      if (!payment || !activePayment(payment)) {
        issues.push({ id: "expense-allocation-source:" + allocation.uid, severity: "error", documentType: "expense", documentUid: allocation.uid, documentNumber: allocation.targetNumber, amount: money(allocation.allocatedAmount), message: !payment ? "Active expense allocation references a missing payment." : "Active expense allocation remains linked to a reversed or cancelled payment." });
        continue;
      }
      if (allocation.paymentRefNumber !== payment.referenceNumber) {
        issues.push({ id: "expense-allocation-reference:" + allocation.uid, severity: "error", documentType: "expense", documentUid: allocation.uid, documentNumber: payment.referenceNumber, amount: money(allocation.allocatedAmount), message: "Expense allocation reference does not match its parent payment." });
      }
      const expense = expenseByUid.get(allocation.targetUid);
      if (!expense || expense.status === "cancelled") {
        issues.push({ id: "expense-allocation-target:" + allocation.uid, severity: "error", documentType: "expense", documentUid: allocation.uid, documentNumber: allocation.targetNumber, amount: money(allocation.allocatedAmount), message: !expense ? "Active expense allocation references a missing expense." : "Active expense allocation references a cancelled expense." });
        continue;
      }
      if (payment.partyType !== "supplier" || payment.paymentType !== "supplier_payment" || allocation.partyType !== "supplier" || allocation.partyUid !== payment.partyUid || expense.vendorType !== "supplier" || expense.vendorUid !== payment.partyUid) {
        issues.push({ id: "expense-allocation-party:" + allocation.uid, severity: "error", documentType: "expense", documentUid: allocation.uid, documentNumber: expense.expenseNumber, amount: money(allocation.allocatedAmount), message: "Expense allocation must link a supplier payment to an expense recorded against that same supplier." });
      }
      if (allocation.targetNumber !== expense.expenseNumber) {
        issues.push({ id: "expense-allocation-document-reference:" + allocation.uid, severity: "warning", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: money(allocation.allocatedAmount), message: "Expense allocation document number does not match its expense record." });
      }
      expenseTotals.set(expense.uid, money((expenseTotals.get(expense.uid) ?? 0) + Number(allocation.allocatedAmount)));
    }
    for (const [paymentUid, allocated] of paymentTotals) {
      const payment = paymentByUid.get(paymentUid);
      if (payment && activePayment(payment) && allocated > money(payment.amount) + 0.01) {
        issues.push({ id: "payment-allocation-overallocated:" + paymentUid, severity: "error", documentType: "payment", documentUid: paymentUid, documentNumber: payment.referenceNumber, amount: money(allocated - payment.amount), message: "Active normalized allocations across invoices, expenses and Lorry Hire exceed the parent payment amount." });
      }
    }
    for (const expense of input.expenses ?? []) {
      if (expense.status === "cancelled") continue;
      const allocated = money(expenseTotals.get(expense.uid) ?? 0);
      const recordedPaid = money(expense.paidAmount);
      const total = money(expense.amount);
      const recordedBalance = money(expense.balanceDue ?? Math.max(0, total - recordedPaid));
      if (allocated > total + 0.01) {
        issues.push({ id: "expense-overallocated:" + expense.uid, severity: "error", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: money(allocated - total), message: "Active payment allocation rows exceed the expense total." });
      }
      if (Math.abs(recordedPaid - allocated) > 0.01) {
        issues.push({ id: "expense-paid-drift:" + expense.uid, severity: "warning", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: money(Math.abs(recordedPaid - allocated)), message: "Expense paid amount does not match its active supplier payment allocation rows." });
      }
      const expectedBalance = money(Math.max(0, total - recordedPaid));
      if (Math.abs(recordedBalance - expectedBalance) > 0.01) {
        issues.push({ id: "expense-balance-drift:" + expense.uid, severity: "warning", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: money(Math.abs(recordedBalance - expectedBalance)), message: "Expense outstanding balance does not match its total less recorded payments." });
      }
      if (expense.sourceType === "lorry_hire") {
        const hire = expense.sourceUid ? hireByUid.get(expense.sourceUid) : undefined;
        if (!hire || hire.status === "cancelled") {
          issues.push({ id: "lorry-hire-expense-source:" + expense.uid, severity: "error", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: total, message: "Lorry Hire-linked expense references a missing or cancelled Lorry Hire voucher." });
        } else if (expense.linkedTransporterUid && hire.transporterUid && expense.linkedTransporterUid !== hire.transporterUid) {
          issues.push({ id: "lorry-hire-expense-party:" + expense.uid, severity: "error", documentType: "expense", documentUid: expense.uid, documentNumber: expense.expenseNumber, amount: total, message: "Lorry Hire-linked expense transporter does not match its source voucher." });
        }
      }
    }
  }

  for (const invoice of invoices.values()) {
    const recordedPaid = money(invoice.paid);
    const allocatedPaid = money(settled.get(invoice.uid) ?? 0);
    if (allocatedPaid > invoice.total + 0.01) {
      const excess = money(allocatedPaid - invoice.total);
      issues.push({
        id: invoice.type === "sales_invoice" && invoice.adjustedByNotes ? "credit-balance-after-note:" + invoice.uid : "invoice-overpaid:" + invoice.uid,
        severity: invoice.type === "sales_invoice" && invoice.adjustedByNotes ? "warning" : "error",
        documentType: invoice.type,
        documentUid: invoice.uid,
        documentNumber: invoice.number,
        amount: excess,
        message: invoice.type === "sales_invoice" && invoice.adjustedByNotes
          ? "Receipts and advances exceed the receivable after credit/debit notes; the excess is a customer credit balance to review for refund or advance treatment."
          : "Recorded active payment and advance allocations exceed the invoice total.",
      });
    }
    if (Math.abs(recordedPaid - allocatedPaid) > 0.01) {
      issues.push({ id: "balance-drift:" + invoice.uid, severity: "warning", documentType: invoice.type, documentUid: invoice.uid, documentNumber: invoice.number, amount: money(Math.abs(recordedPaid - allocatedPaid)), message: "Invoice paid amount does not match its active payment and advance allocations." });
    }
    const expectedOutstanding = money(Math.max(0, invoice.total - recordedPaid));
    if (Math.abs(invoice.balance - expectedOutstanding) > 0.01) {
      issues.push({ id: "outstanding-drift:" + invoice.uid, severity: "warning", documentType: invoice.type, documentUid: invoice.uid, documentNumber: invoice.number, amount: money(Math.abs(invoice.balance - expectedOutstanding)), message: "Stored invoice outstanding balance does not match the adjusted total less receipts and advances." });
    }
  }
  return issues.sort((a, b) => (a.severity === b.severity ? (a.documentNumber ?? "").localeCompare(b.documentNumber ?? "") : a.severity === "error" ? -1 : 1));
}

export type TransporterSettlementIssue = { id: string; severity: "error" | "warning"; documentType: "lorry_hire" | "advance" | "payment"; documentUid: string; documentNumber: string; message: string; amount?: number; };
export function reconcileCloudTransporterSettlements(input: { lorryHires: LorryHireRecord[]; payments: PaymentRecord[]; paymentAllocations: PaymentAllocationRecord[]; advances: AdvanceRecord[]; advanceAllocations: AdvanceAllocationRecord[]; paymentEvents?: PaymentEventRecord[]; }): TransporterSettlementIssue[] {
 const issues: TransporterSettlementIssue[] = [];
 const payments = new Map(input.payments.map(x => [x.uid,x]));
 const advances = new Map(input.advances.map(x => [x.uid,x]));
 const activePayment = (x: PaymentRecord | undefined) => !!x && x.status !== "reversed" && x.status !== "cancelled";
 const activeAdvance = (x: AdvanceRecord | undefined) => !!x && x.status !== "reversed" && x.status !== "cancelled";
 const money = (x:number) => Math.round((Number(x)||0)*100)/100;
 const activePayoutRows = input.paymentAllocations.filter(x => x.status === "active" && x.targetType === "lorry_hire");
 const activeAdvanceRows = input.advanceAllocations.filter(x => x.status === "active" && x.targetType === "lorry_hire");
 const payouts = activePayoutRows.filter(x => activePayment(payments.get(x.paymentUid)));
 const adjustments = activeAdvanceRows.filter(x => activeAdvance(advances.get(x.advanceUid)));
 for (const a of activePayoutRows) {
  const source = payments.get(a.paymentUid);
  if (!source || !activePayment(source)) {
   issues.push({id:"transporter-payout-source:"+a.uid,severity:"error",documentType:"payment",documentUid:a.uid,documentNumber:a.paymentRefNumber,amount:money(a.allocatedAmount),message:!source?"Active payout allocation references a missing payment record.":"Active payout allocation references a reversed or cancelled payment."});
  } else if (a.paymentRefNumber !== source.referenceNumber) {
   issues.push({id:"transporter-payout-reference:"+a.uid,severity:"error",documentType:"payment",documentUid:a.uid,documentNumber:source.referenceNumber,amount:money(a.allocatedAmount),message:"Payout allocation reference number does not match its parent transporter payment."});
  }
  if (!Number.isFinite(Number(a.allocatedAmount)) || Number(a.allocatedAmount) <= 0) {
   issues.push({id:"transporter-payout-amount:"+a.uid,severity:"error",documentType:"payment",documentUid:a.uid,documentNumber:a.paymentRefNumber,amount:money(a.allocatedAmount),message:"Active payout allocation must have a finite positive amount."});
  }
 }
 for (const a of activeAdvanceRows) {
  const source = advances.get(a.advanceUid);
  if (!source || !activeAdvance(source)) {
   issues.push({id:"transporter-advance-source:"+a.uid,severity:"error",documentType:"advance",documentUid:a.uid,documentNumber:a.advanceNumber,amount:money(a.allocatedAmount),message:!source?"Active advance allocation references a missing advance record.":"Active advance allocation references a reversed or cancelled advance."});
  }
  if (!Number.isFinite(Number(a.allocatedAmount)) || Number(a.allocatedAmount) <= 0) {
   issues.push({id:"transporter-advance-amount:"+a.uid,severity:"error",documentType:"advance",documentUid:a.uid,documentNumber:a.advanceNumber,amount:money(a.allocatedAmount),message:"Active advance allocation must have a finite positive amount."});
  }
 }
 const duplicateGroups = <T extends { uid:string; targetUid:string; allocatedAmount:number }>(rows:T[], sourceUid:(row:T)=>string, kind:string, documentType:"payment"|"advance", number:(row:T)=>string) => {
  const groups = new Map<string,T[]>();
  for (const row of rows) {
   const key=sourceUid(row)+"::"+row.targetUid;
   groups.set(key,[...(groups.get(key)??[]),row]);
  }
  for (const group of groups.values()) {
   if(group.length<2) continue;
   const first=group[0];
   issues.push({id:"transporter-duplicate-allocation:"+kind+":"+sourceUid(first)+":"+first.targetUid,severity:"error",documentType,documentUid:first.uid,documentNumber:number(first),amount:money(group.reduce((sum,row)=>sum+Number(row.allocatedAmount||0),0)),message:"Multiple active "+kind+" allocations link the same settlement source to the same Lorry Hire voucher."});
  }
 };
 duplicateGroups(payouts,row=>row.paymentUid,"payout","payment",row=>row.paymentRefNumber);
 duplicateGroups(adjustments,row=>row.advanceUid,"advance","advance",row=>row.advanceNumber);

 const transporterPayments = input.payments.filter(x=>x.partyType==="transporter"&&x.paymentType==="transporter_payment");
 const eventsByPayment = new Map<string,PaymentEventRecord[]>();
 for(const event of input.paymentEvents??[]) eventsByPayment.set(event.paymentUid,[...(eventsByPayment.get(event.paymentUid)??[]),event]);
 const externalReference = (payment:PaymentRecord) => {
  if(payment.mode==="cheque") return String(payment.chequeNumber??payment.bankOrUpiRef??"").trim();
  if(payment.mode==="upi") return String(payment.upiRef??payment.bankOrUpiRef??"").trim();
  if(payment.mode==="bank_transfer") return String(payment.bankOrUpiRef??"").trim();
  if(payment.mode==="other") return String(payment.bankOrUpiRef??payment.upiRef??"").trim();
  return "";
 };
 const referenceGroups = new Map<string,PaymentRecord[]>();
 for(const event of input.paymentEvents??[]){
  if(!payments.has(event.paymentUid)){
   issues.push({id:"transporter-payment-event-orphan:"+event.uid,severity:"warning",documentType:"payment",documentUid:event.paymentUid,documentNumber:event.paymentRefNumber,message:"Payment event history references a payment record that is not present in the cloud workspace."});
  }
 }
 for(const payment of transporterPayments.filter(activePayment)){
  if(payment.mode!=="cash"&&!externalReference(payment)){
   issues.push({id:"transporter-payment-reference-missing:"+payment.uid,severity:"warning",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,amount:money(payment.amount),message:"Non-cash transporter payment is missing its bank, UPI or cheque reference."});
  }
  const reference=externalReference(payment);
  if(reference){
   const key=payment.mode+":"+reference.toLowerCase().replace(/\s+/g,"");
   referenceGroups.set(key,[...(referenceGroups.get(key)??[]),payment]);
  }
  const events=eventsByPayment.get(payment.uid)??[];
  if(events.length===0){
   issues.push({id:"transporter-payment-events-missing:"+payment.uid,severity:"warning",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,amount:money(payment.amount),message:"No payment event history is available for this transporter payment; it may be a legacy record."});
  } else {
   if(!events.some(x=>x.eventType==="created")) issues.push({id:"transporter-payment-created-event-missing:"+payment.uid,severity:"warning",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,message:"Payment event history has no creation event."});
   for(const event of events){
    if(event.paymentRefNumber!==payment.referenceNumber) issues.push({id:"transporter-payment-event-reference:"+event.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,message:"Payment event reference number does not match its parent payment."});
    if(event.eventType==="created"&&event.amount!==undefined&&Math.abs(money(event.amount)-money(payment.amount))>.01) issues.push({id:"transporter-payment-created-event-amount:"+event.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,amount:money(Math.abs(event.amount-payment.amount)),message:"Payment creation event amount does not match the recorded payment amount."});
    if(event.eventType==="reversed"||event.eventType==="cancelled") issues.push({id:"transporter-payment-active-terminal-event:"+event.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,message:"Active transporter payment has a reversal or cancellation event in its history."});
   }
  }
 }
 for(const group of referenceGroups.values()){
  if(group.length<2) continue;
  const first=group[0];
  issues.push({id:"transporter-payment-reference-duplicate:"+first.mode+":"+externalReference(first).toLowerCase().replace(/\s+/g,""),severity:"warning",documentType:"payment",documentUid:first.uid,documentNumber:first.referenceNumber,amount:money(group.reduce((sum,p)=>sum+p.amount,0)),message:"The same external bank, UPI or cheque reference is recorded on multiple active transporter payments."});
 }
 for(const payment of transporterPayments.filter(x=>!activePayment(x))){
  const events=eventsByPayment.get(payment.uid)??[];
  const expectedTerminal=payment.status==="reversed"?"reversed":payment.status==="cancelled"?"cancelled":undefined;
  const terminalEvents=events.filter(x=>x.eventType==="reversed"||x.eventType==="cancelled");
  if(!terminalEvents.some(x=>x.eventType===expectedTerminal)){
   issues.push({id:"transporter-payment-terminal-event-missing:"+payment.uid,severity:"warning",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,message:"Reversed or cancelled transporter payment has no matching terminal event in its history."});
  }
  if(terminalEvents.some(x=>x.eventType!==expectedTerminal)){
   issues.push({id:"transporter-payment-terminal-event-mismatch:"+payment.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,message:"Payment terminal event does not match the payment's current reversed or cancelled status."});
  }
 }

 for (const payment of input.payments.filter(x=>x.partyType==="transporter"&&x.paymentType==="transporter_payment"&&activePayment(x))) {
  const linked=input.paymentAllocations.filter(x=>x.paymentUid===payment.uid&&x.status==="active");
  const allocated=money(linked.reduce((sum,row)=>sum+Number(row.allocatedAmount||0),0));
  const amount=money(payment.amount);
  if(allocated>amount+.01) issues.push({id:"transporter-payment-overallocated:"+payment.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,amount:money(allocated-amount),message:"Active voucher allocations exceed the transporter payment amount."});
  if(allocated<amount-.01) issues.push({id:"transporter-payment-underallocated:"+payment.uid,severity:"error",documentType:"payment",documentUid:payment.uid,documentNumber:payment.referenceNumber,amount:money(amount-allocated),message:"Transporter payment is not fully allocated to Lorry Hire vouchers."});
 }
 for (const a of payouts) {
  const p=payments.get(a.paymentUid)!; const h=input.lorryHires.find(x=>x.uid===a.targetUid);
  if(!h||h.status!=="confirmed"){issues.push({id:"transporter-payout-target:"+a.uid,severity:"error",documentType:"payment",documentUid:a.uid,documentNumber:a.paymentRefNumber,amount:money(a.allocatedAmount),message:"Active transporter payout points to a missing or non-confirmed Lorry Hire voucher."});continue;}
  if(p.partyType!=="transporter"||p.paymentType!=="transporter_payment"||p.partyUid!==h.transporterUid||a.partyType!=="transporter"||a.partyUid!==h.transporterUid)issues.push({id:"transporter-payout-party:"+a.uid,severity:"error",documentType:"payment",documentUid:a.uid,documentNumber:a.paymentRefNumber,amount:money(a.allocatedAmount),message:"Transporter payout party or payment type does not match the voucher transporter."});
 }
 for (const a of adjustments) {
  const adv=advances.get(a.advanceUid)!; const h=input.lorryHires.find(x=>x.uid===a.targetUid);
  if(!h||h.status!=="confirmed"){issues.push({id:"transporter-advance-target:"+a.uid,severity:"error",documentType:"advance",documentUid:a.uid,documentNumber:a.advanceNumber,amount:money(a.allocatedAmount),message:"Active transporter advance adjustment points to a missing or non-confirmed Lorry Hire voucher."});continue;}
  if(adv.partyType!=="transporter"||adv.direction!=="paid"||adv.partyUid!==h.transporterUid||a.partyType!=="transporter"||a.partyUid!==h.transporterUid)issues.push({id:"transporter-advance-party:"+a.uid,severity:"error",documentType:"advance",documentUid:a.uid,documentNumber:a.advanceNumber,amount:money(a.allocatedAmount),message:"Transporter advance party or direction does not match the voucher transporter."});
 }
 for(const h of input.lorryHires.filter(x=>x.status==="confirmed")){
  const total=money(h.grandTotalPayable??h.totalPayableBeforeTax);
  const paid=money(payouts.filter(x=>x.targetUid===h.uid).reduce((s,x)=>s+x.allocatedAmount,0));
  const adjusted=money(adjustments.filter(x=>x.targetUid===h.uid).reduce((s,x)=>s+x.allocatedAmount,0));
  const expected=money(Math.max(0,total-paid-adjusted)),recordedAdvance=money(h.advancePaid??0),recordedBalance=money(h.balancePayable??total);
  if(Math.abs(recordedAdvance-adjusted)>.01)issues.push({id:"transporter-advance-drift:"+h.uid,severity:"error",documentType:"lorry_hire",documentUid:h.uid,documentNumber:h.voucherNumber,amount:money(Math.abs(recordedAdvance-adjusted)),message:"Voucher advancePaid does not match its active transporter advance allocations."});
  if(paid+adjusted>total+.01)issues.push({id:"transporter-over-settled:"+h.uid,severity:"error",documentType:"lorry_hire",documentUid:h.uid,documentNumber:h.voucherNumber,amount:money(paid+adjusted-total),message:"Active transporter payouts and advance adjustments exceed the voucher total."});
  if(Math.abs(recordedBalance-expected)>.01)issues.push({id:"transporter-balance-drift:"+h.uid,severity:"warning",documentType:"lorry_hire",documentUid:h.uid,documentNumber:h.voucherNumber,amount:money(Math.abs(recordedBalance-expected)),message:"Stored Lorry Hire balance does not match active payout and advance allocation rows."});
 }
 for(const adv of input.advances.filter(x=>x.partyType==="transporter"&&x.direction==="paid"&&activeAdvance(x))){
  const allocated=money(input.advanceAllocations.filter(x=>x.advanceUid===adv.uid&&x.status!=="reversed").reduce((s,x)=>s+x.allocatedAmount,0));
  const available=money(Math.max(0,adv.originalAmount-allocated));
  const drift=Math.max(Math.abs(money(adv.adjustedAmount)-allocated),Math.abs(money(adv.availableBalance)-available));
  if(allocated>money(adv.originalAmount)+.01)issues.push({id:"transporter-advance-overallocated:"+adv.uid,severity:"error",documentType:"advance",documentUid:adv.uid,documentNumber:adv.advanceNumber,amount:money(allocated-adv.originalAmount),message:"Active adjustments exceed the transporter advance original amount."});
  if(drift>.01)issues.push({id:"transporter-advance-balance-drift:"+adv.uid,severity:"warning",documentType:"advance",documentUid:adv.uid,documentNumber:adv.advanceNumber,amount:money(drift),message:"Transporter advance adjusted or available balance does not match its active allocation rows."});
 }
 return issues.sort((a,b)=>a.severity===b.severity?(a.documentNumber ?? "").localeCompare(b.documentNumber ?? ""):a.severity==="error"?-1:1);
}
