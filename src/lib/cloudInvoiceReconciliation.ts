import type { AdvanceAllocationRecord, AdvanceRecord, PaymentRecord, PurchaseInvoice, SalesInvoice } from "../db/types";

export type InvoiceReconciliationIssue = {
  id: string;
  severity: "error" | "warning";
  documentType: "sales_invoice" | "purchase_invoice" | "payment";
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
}): InvoiceReconciliationIssue[] {
  const issues: InvoiceReconciliationIssue[] = [];
  const invoices = new Map<string, { type: "sales_invoice" | "purchase_invoice"; uid: string; number: string; partyUid: string; total: number; paid: number; status: string }>();
  for (const invoice of input.salesInvoices) {
    if (invoice.documentKind !== "tax_invoice" || invoice.status === "draft" || invoice.status === "cancelled") continue;
    invoices.set(invoice.uid, { type: "sales_invoice", uid: invoice.uid, number: invoice.invoiceNumber, partyUid: invoice.customerUid, total: money(invoice.totalAmount), paid: money(invoice.receivedAmount), status: invoice.status });
  }
  for (const invoice of input.purchaseInvoices) {
    if (invoice.status === "draft" || invoice.status === "cancelled") continue;
    invoices.set(invoice.uid, { type: "purchase_invoice", uid: invoice.uid, number: invoice.invoiceNumber, partyUid: invoice.supplierUid, total: money(invoice.totalAmount), paid: money(invoice.paidAmount), status: invoice.status });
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

  const activeAdvances = new Map(input.advances.filter((advance) => advance.status !== "reversed" && advance.status !== "cancelled").map((advance) => [advance.uid, advance]));
  for (const allocation of input.advanceAllocations) {
    if (allocation.status === "reversed") continue;
    const advance = activeAdvances.get(allocation.advanceUid);
    const target = invoices.get(allocation.targetUid);
    if (!advance || !target || target.type !== allocation.targetType) {
      issues.push({ id: "advance-orphan:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Advance adjustment points to a missing, cancelled, or incompatible invoice." });
      continue;
    }
    const expectedParty = target.type === "sales_invoice" ? "customer" : "supplier";
    if (advance.partyType !== expectedParty || advance.partyUid !== target.partyUid || allocation.partyUid !== target.partyUid) {
      issues.push({ id: "advance-party:" + allocation.uid, severity: "error", documentType: "payment", documentUid: allocation.uid, documentNumber: allocation.advanceNumber, amount: money(allocation.allocatedAmount), message: "Advance party does not match the invoice party." });
    }
    add(target.uid, money(allocation.allocatedAmount));
  }

  for (const invoice of invoices.values()) {
    const recordedPaid = money(invoice.paid);
    const allocatedPaid = money(settled.get(invoice.uid) ?? 0);
    if (allocatedPaid > invoice.total + 0.01) {
      issues.push({ id: "invoice-overpaid:" + invoice.uid, severity: "error", documentType: invoice.type, documentUid: invoice.uid, documentNumber: invoice.number, amount: money(allocatedPaid - invoice.total), message: "Recorded active payment and advance allocations exceed the invoice total." });
    }
    if (Math.abs(recordedPaid - allocatedPaid) > 0.01) {
      issues.push({ id: "balance-drift:" + invoice.uid, severity: "warning", documentType: invoice.type, documentUid: invoice.uid, documentNumber: invoice.number, amount: money(Math.abs(recordedPaid - allocatedPaid)), message: "Invoice paid amount does not match its active payment and advance allocations." });
    }
  }
  return issues.sort((a, b) => (a.severity === b.severity ? a.documentNumber.localeCompare(b.documentNumber) : a.severity === "error" ? -1 : 1));
}
