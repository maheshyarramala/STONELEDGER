import { describe, expect, it } from "vitest";
import { validateInvoiceAllocationParty } from "../cloudFinance";

describe("cloud invoice allocation party validation", () => {
  it("allows a customer receipt for the matching customer's sales invoice", () => {
    expect(() => validateInvoiceAllocationParty({
      targetType: "sales_invoice", paymentType: "customer_receipt",
      partyType: "customer", partyUid: "customer-1", invoicePartyUid: "customer-1",
    })).not.toThrow();
  });

  it("allows a customer advance to be allocated to that customer's sales invoice", () => {
    expect(() => validateInvoiceAllocationParty({
      targetType: "sales_invoice", paymentType: "customer_advance",
      partyType: "customer", partyUid: "customer-1", invoicePartyUid: "customer-1",
    })).not.toThrow();
  });

  it("rejects a supplier payment, refund or another customer's receipt against a sales invoice", () => {
    for (const input of [
      { targetType: "sales_invoice" as const, paymentType: "supplier_payment" as const, partyType: "supplier" as const, partyUid: "customer-1", invoicePartyUid: "customer-1" },
      { targetType: "sales_invoice" as const, paymentType: "refund_to_customer" as const, partyType: "customer" as const, partyUid: "customer-1", invoicePartyUid: "customer-1" },
      { targetType: "sales_invoice" as const, paymentType: "customer_receipt" as const, partyType: "customer" as const, partyUid: "customer-2", invoicePartyUid: "customer-1" },
    ]) expect(() => validateInvoiceAllocationParty(input)).toThrow();
  });

  it("allows a supplier payment for the matching supplier's purchase invoice", () => {
    expect(() => validateInvoiceAllocationParty({
      targetType: "purchase_invoice", paymentType: "supplier_payment",
      partyType: "supplier", partyUid: "supplier-1", invoicePartyUid: "supplier-1",
    })).not.toThrow();
  });

  it("allows a supplier advance to be allocated to that supplier's purchase invoice", () => {
    expect(() => validateInvoiceAllocationParty({
      targetType: "purchase_invoice", paymentType: "supplier_advance",
      partyType: "supplier", partyUid: "supplier-1", invoicePartyUid: "supplier-1",
    })).not.toThrow();
  });

  it("rejects a customer receipt, refund or another supplier's payment against a purchase invoice", () => {
    for (const input of [
      { targetType: "purchase_invoice" as const, paymentType: "customer_receipt" as const, partyType: "customer" as const, partyUid: "supplier-1", invoicePartyUid: "supplier-1" },
      { targetType: "purchase_invoice" as const, paymentType: "refund_from_supplier" as const, partyType: "supplier" as const, partyUid: "supplier-1", invoicePartyUid: "supplier-1" },
      { targetType: "purchase_invoice" as const, paymentType: "supplier_payment" as const, partyType: "supplier" as const, partyUid: "supplier-2", invoicePartyUid: "supplier-1" },
    ]) expect(() => validateInvoiceAllocationParty(input)).toThrow();
  });
});
