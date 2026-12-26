import { describe, expect, it } from "vitest";
import { reconcileCloudInvoices } from "../cloudInvoiceReconciliation";
import type { PaymentRecord, PurchaseInvoice, SalesInvoice, AdvanceRecord, AdvanceAllocationRecord } from "@/src/db/types";

const sales = (overrides: Partial<SalesInvoice> = {}) => ({
  uid: "si-1", invoiceNumber: "SI-001", documentKind: "tax_invoice", status: "finalized",
  customerUid: "cust-1", totalAmount: 1000, receivedAmount: 600, ...overrides,
} as SalesInvoice);
const purchase = (overrides: Partial<PurchaseInvoice> = {}) => ({
  uid: "pi-1", invoiceNumber: "PI-001", status: "finalized",
  supplierUid: "sup-1", totalAmount: 1000, paidAmount: 400, ...overrides,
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
});
