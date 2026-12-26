import { describe, expect, it } from 'vitest';
import type { ExpenseRecord, PurchaseOrder, SalesOrder } from '@/src/db/types';
import { calculateOrderExpenseSummary } from './OrderExpenseSummary';

const expense = (overrides: Partial<ExpenseRecord> = {}) => ({
  uid: 'exp-1',
  expenseNumber: 'EXP-001',
  amount: 125,
  status: 'posted',
  sourceType: 'manual',
  linkedPurchaseOrderUid: 'po-1',
  linkedSalesOrderUid: 'so-1',
  ...overrides,
} as ExpenseRecord);

const purchaseOrder = (overrides: Partial<PurchaseOrder> = ({
  uid: 'po-1',
  totalAmount: 1000,
} as Partial<PurchaseOrder>)) => ({ ...overrides } as PurchaseOrder);

const salesOrder = (overrides: Partial<SalesOrder> = ({
  uid: 'so-1',
  transactionModel: 'purchase_resale',
  taxableValue: 1800,
  estimatedPurchaseCost: 1200,
} as Partial<SalesOrder>)) => ({ ...overrides } as SalesOrder);

describe('order-linked expense summary', () => {
  it('adds only active expenses linked to the selected purchase order', () => {
    const summary = calculateOrderExpenseSummary(purchaseOrder(), [
      expense({ uid: 'a', amount: 125 }),
      expense({ uid: 'b', amount: 75, linkedPurchaseOrderUid: 'po-other' }),
      expense({ uid: 'c', amount: 40, status: 'cancelled' }),
      expense({ uid: 'd', amount: 500, sourceType: 'lorry_hire' }),
    ], 'purchase');

    expect(summary).toEqual({
      linkedExpenseTotal: 125,
      expenseCount: 1,
      landedPurchaseCost: 1125,
    });
  });

  it('calculates sales contribution after estimated purchase cost and direct linked expenses', () => {
    const summary = calculateOrderExpenseSummary(salesOrder(), [
      expense({ amount: 100, linkedSalesOrderUid: 'so-1' }),
      expense({ amount: 50, linkedSalesOrderUid: 'so-other' }),
    ], 'sales');

    expect(summary).toEqual({
      linkedExpenseTotal: 100,
      expenseCount: 1,
      indicativeSalesContribution: 500,
    });
  });

  it('does not label a sales contribution as calculable when purchase cost is missing', () => {
    const summary = calculateOrderExpenseSummary(salesOrder({ estimatedPurchaseCost: undefined }), [
      expense({ amount: 100 }),
    ], 'sales');

    expect(summary.indicativeSalesContribution).toBeUndefined();
    expect(summary.linkedExpenseTotal).toBe(125);
  });

  it('uses commission income rather than gross order taxable value for agency contribution', () => {
    const summary = calculateOrderExpenseSummary(salesOrder({
      transactionModel: 'commission_agency',
      commissionAmount: 300,
      estimatedPurchaseCost: undefined,
    }), [expense({ amount: 80 })], 'sales');

    expect(summary.indicativeSalesContribution).toBe(220);
  });
});
