import type { ExpenseRecord, PurchaseInvoice, PurchaseOrder, SalesInvoice, SalesOrder } from "../db/types";

export interface OrderCostingSummary {
  orderType: "purchase" | "sales";
  orderUid: string;
  invoicedRevenue: number;
  postedPurchaseCost: number;
  directExpenses: number;
  estimatedPurchaseCost: number;
  estimatedExpenses: number;
  actualContribution: number | null;
  estimatedContribution: number | null;
  invoiceCount: number;
  purchaseInvoiceCount: number;
  expenseCount: number;
  coverage: "complete" | "partial" | "no_actual_cost";
  notes: string[];
}

const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const active = (status: string | undefined) => status !== "draft" && status !== "cancelled";

export function calculatePurchaseOrderCosting(
  order: PurchaseOrder,
  invoices: PurchaseInvoice[],
  expenses: ExpenseRecord[],
): OrderCostingSummary {
  const bills = invoices.filter((invoice) => invoice.purchaseOrderUid === order.uid && active(invoice.status));
  const direct = expenses.filter((expense) => expense.linkedPurchaseOrderUid === order.uid &&
    expense.status !== "cancelled" && expense.sourceType !== "lorry_hire");
  const postedPurchaseCost = money(bills.reduce((sum, invoice) => sum + money(invoice.totalAmount), 0));
  const directExpenses = money(direct.reduce((sum, expense) => sum + money(expense.amount), 0));
  const estimatedPurchaseCost = money(Math.max(0, order.totalAmount - postedPurchaseCost));
  const estimatedExpenses = money(Math.max(0, (order.estimatedAllocatedExpenses || 0) - directExpenses));
  const notes: string[] = [];
  if (!bills.length) notes.push("No posted supplier invoice is linked to this purchase order.");
  if (bills.length && Math.abs(postedPurchaseCost - order.totalAmount) > 0.01) notes.push("Supplier invoice totals differ from the purchase order value; review invoice mismatches.");
  if (expenses.some((expense) => expense.linkedPurchaseOrderUid === order.uid && expense.sourceType === "lorry_hire" && expense.status !== "cancelled")) {
    notes.push("Lorry Hire source expenses are excluded to avoid double-counting transporter vouchers.");
  }
  return {
    orderType: "purchase", orderUid: order.uid, invoicedRevenue: 0, postedPurchaseCost, directExpenses,
    estimatedPurchaseCost, estimatedExpenses, actualContribution: null, estimatedContribution: null,
    invoiceCount: 0, purchaseInvoiceCount: bills.length, expenseCount: direct.length,
    coverage: bills.length ? (estimatedPurchaseCost <= 0.01 && estimatedExpenses <= 0.01 ? "complete" : "partial") : "no_actual_cost",
    notes,
  };
}

export function calculateSalesOrderCosting(
  order: SalesOrder,
  salesInvoices: SalesInvoice[],
  purchaseInvoices: PurchaseInvoice[],
  expenses: ExpenseRecord[],
): OrderCostingSummary {
  const postedSales = salesInvoices.filter((invoice) => invoice.documentKind === "tax_invoice" &&
    invoice.salesOrderUid === order.uid && active(invoice.status));
  const postedNotes = salesInvoices.filter((invoice) =>
    (invoice.documentKind === "credit_note" || invoice.documentKind === "debit_note") &&
    active(invoice.status) && postedSales.some((sale) => sale.uid === invoice.originalInvoiceUid));
  const invoicedRevenue = money(postedSales.reduce((sum, invoice) => sum + money(invoice.totalAmount), 0) +
    postedNotes.reduce((sum, note) => sum + (note.documentKind === "debit_note" ? money(note.totalAmount) : -money(note.totalAmount)), 0));
  const linkedPurchaseInvoices = order.linkedPurchaseOrderUid
    ? purchaseInvoices.filter((invoice) => invoice.purchaseOrderUid === order.linkedPurchaseOrderUid && active(invoice.status))
    : [];
  const postedPurchaseCost = money(linkedPurchaseInvoices.reduce((sum, invoice) => sum + money(invoice.totalAmount), 0));
  const direct = expenses.filter((expense) => expense.linkedSalesOrderUid === order.uid &&
    expense.status !== "cancelled" && expense.sourceType !== "lorry_hire");
  const directExpenses = money(direct.reduce((sum, expense) => sum + money(expense.amount), 0));
  const estimatedPurchaseCost = postedPurchaseCost > 0 ? 0 : money(order.estimatedPurchaseCost || 0);
  const estimatedExpenses = money(Math.max(0, (order.estimatedAllocatedExpenses || 0) - directExpenses));
  const commissionModel = order.transactionModel === "commission_agency";
  const recognizedRevenue = commissionModel ? money(order.commissionAmount || 0) : invoicedRevenue;
  const hasSales = postedSales.length > 0 || (commissionModel && money(order.commissionAmount) > 0);
  const hasCost = postedPurchaseCost > 0 || estimatedPurchaseCost > 0 || directExpenses > 0 || estimatedExpenses > 0;
  const notes: string[] = [];
  if (!postedSales.length && !commissionModel) notes.push("No posted Tax Invoice is linked to this sales order; Proforma Invoices are not counted as revenue.");
  if (!order.linkedPurchaseOrderUid && !estimatedPurchaseCost) notes.push("No linked purchase order or estimated purchase cost is available; contribution is not calculated.");
  if (order.linkedPurchaseOrderUid && !linkedPurchaseInvoices.length) notes.push("The linked purchase order has no posted supplier invoice yet; estimated purchase cost is used when available.");
  if (salesInvoices.some((invoice) => invoice.documentKind === "credit_note" && invoice.originalInvoiceUid && postedSales.some((sale) => sale.uid === invoice.originalInvoiceUid) && active(invoice.status))) {
    notes.push("Posted credit/debit notes are applied to recognized invoice revenue.");
  }
  if (expenses.some((expense) => expense.linkedSalesOrderUid === order.uid && expense.sourceType === "lorry_hire" && expense.status !== "cancelled")) {
    notes.push("Lorry Hire source expenses are excluded to avoid double-counting transporter vouchers.");
  }
  const actualContribution = hasSales && postedPurchaseCost > 0
    ? money(recognizedRevenue - postedPurchaseCost - directExpenses) : null;
  const estimatedContribution = hasSales && (postedPurchaseCost > 0 || estimatedPurchaseCost > 0)
    ? money(recognizedRevenue - (postedPurchaseCost || estimatedPurchaseCost) - directExpenses - estimatedExpenses) : null;
  return {
    orderType: "sales", orderUid: order.uid, invoicedRevenue, postedPurchaseCost, directExpenses,
    estimatedPurchaseCost, estimatedExpenses, actualContribution, estimatedContribution,
    invoiceCount: postedSales.length, purchaseInvoiceCount: linkedPurchaseInvoices.length, expenseCount: direct.length,
    coverage: !hasCost ? "no_actual_cost" : postedPurchaseCost > 0 && estimatedExpenses <= 0.01 ? "complete" : "partial",
    notes,
  };
}
