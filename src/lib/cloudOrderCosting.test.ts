import { describe, expect, it } from "vitest";
import type { ExpenseRecord, PurchaseInvoice, PurchaseOrder, SalesInvoice, SalesOrder } from "../db/types";
import { calculatePurchaseOrderCosting, calculateSalesOrderCosting } from "./cloudOrderCosting";

const po = { uid: "po-1", totalAmount: 1000, estimatedAllocatedExpenses: 100 } as PurchaseOrder;
const so = { uid: "so-1", linkedPurchaseOrderUid: "po-1", estimatedPurchaseCost: 800, estimatedAllocatedExpenses: 80, transactionModel: "purchase_resale", totalAmount: 1500 } as SalesOrder;
const purchase = (uid: string, totalAmount: number, status = "finalized") => ({ uid, purchaseOrderUid: "po-1", totalAmount, status } as PurchaseInvoice);
const sale = (uid: string, totalAmount: number, kind = "tax_invoice", status = "finalized", originalInvoiceUid?: string) => ({ uid, salesOrderUid: "so-1", totalAmount, documentKind: kind, status, originalInvoiceUid } as SalesInvoice);
const expense = (uid: string, amount: number, extra: Partial<ExpenseRecord> = {}) => ({ uid, amount, status: "posted", linkedPurchaseOrderUid: "po-1", ...extra } as ExpenseRecord);

describe("cloud order costing", () => {
  it("separates posted purchase cost from remaining estimate and direct expenses", () => {
    const result = calculatePurchaseOrderCosting(po, [purchase("pi-1", 700), purchase("pi-draft", 500, "draft")], [
      expense("freight", 40), expense("hire-mirror", 200, { sourceType: "lorry_hire" }),
    ]);
    expect(result.postedPurchaseCost).toBe(700);
    expect(result.estimatedPurchaseCost).toBe(300);
    expect(result.directExpenses).toBe(40);
    expect(result.estimatedExpenses).toBe(60);
    expect(result.purchaseInvoiceCount).toBe(1);
    expect(result.coverage).toBe("partial");
  });

  it("ignores cancelled purchase invoices and expenses", () => {
    const result = calculatePurchaseOrderCosting(po, [purchase("pi-cancel", 900, "cancelled")], [
      expense("cancelled-expense", 30, { status: "cancelled" }),
    ]);
    expect(result.postedPurchaseCost).toBe(0);
    expect(result.directExpenses).toBe(0);
    expect(result.coverage).toBe("no_actual_cost");
  });

  it("recognizes posted tax invoices less posted credit notes, not proformas", () => {
    const result = calculateSalesOrderCosting(so, [
      sale("inv-1", 1500), sale("pro-1", 600, "proforma_invoice"),
      sale("cn-1", 100, "credit_note", "finalized", "inv-1"),
      sale("cn-draft", 50, "credit_note", "draft", "inv-1"),
    ], [purchase("pi-1", 800)], []);
    expect(result.invoicedRevenue).toBe(1400);
    expect(result.postedPurchaseCost).toBe(800);
    expect(result.actualContribution).toBe(600);
    expect(result.coverage).toBe("complete");
  });

  it("uses estimated purchase cost when linked PO has no posted bill", () => {
    const result = calculateSalesOrderCosting(so, [sale("inv-1", 1500)], [], []);
    expect(result.postedPurchaseCost).toBe(0);
    expect(result.estimatedPurchaseCost).toBe(800);
    expect(result.actualContribution).toBeNull();
    expect(result.estimatedContribution).toBe(620);
    expect(result.coverage).toBe("partial");
  });

  it("uses commission as recognized revenue for commission agency orders", () => {
    const agency = { ...so, transactionModel: "commission_agency", commissionAmount: 250 } as SalesOrder;
    const result = calculateSalesOrderCosting(agency, [], [purchase("pi-1", 100)], []);
    expect(result.invoicedRevenue).toBe(0);
    expect(result.estimatedContribution).toBe(150);
  });

  it("excludes Lorry Hire mirror expenses from sales order costs", () => {
    const result = calculateSalesOrderCosting(so, [sale("inv-1", 1500)], [purchase("pi-1", 800)], [
      expense("sales-expense", 20, { linkedPurchaseOrderUid: undefined, linkedSalesOrderUid: "so-1" }),
      expense("hire-mirror", 200, { linkedPurchaseOrderUid: undefined, linkedSalesOrderUid: "so-1", sourceType: "lorry_hire" }),
    ]);
    expect(result.directExpenses).toBe(20);
    expect(result.actualContribution).toBe(680);
  });
});
