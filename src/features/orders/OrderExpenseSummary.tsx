import React from 'react';
import type { ExpenseRecord, PurchaseOrder, SalesOrder } from '@/src/db/types';
import { formatINR } from '@/src/lib/format';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';

type Order = PurchaseOrder | SalesOrder;

export interface OrderExpenseSummary {
  linkedExpenseTotal: number;
  expenseCount: number;
  landedPurchaseCost?: number;
  indicativeSalesContribution?: number;
}

/**
 * Sums posted, directly linked manual/trip expenses. Lorry Hire vouchers are
 * excluded because their payable is tracked independently in transporter
 * settlement; counting a mirrored voucher as an expense would double count it.
 */
export function calculateOrderExpenseSummary(
  order: Order,
  expenses: ExpenseRecord[],
  orderType: 'purchase' | 'sales',
): OrderExpenseSummary {
  const linked = expenses.filter((expense) =>
    expense.status !== 'cancelled' &&
    expense.sourceType !== 'lorry_hire' &&
    (orderType === 'purchase'
      ? expense.linkedPurchaseOrderUid === order.uid
      : expense.linkedSalesOrderUid === order.uid),
  );
  const linkedExpenseTotal = Math.round(linked.reduce((sum, expense) => {
    const amount = Number(expense.amount);
    return sum + (Number.isFinite(amount) && amount > 0 ? amount : 0);
  }, 0) * 100) / 100;

  if (orderType === 'purchase') {
    return {
      linkedExpenseTotal,
      expenseCount: linked.length,
      landedPurchaseCost: Math.round((Number(order.totalAmount || 0) + linkedExpenseTotal) * 100) / 100,
    };
  }

  const salesOrder = order as SalesOrder;
  const estimatedCost = Number(salesOrder.estimatedPurchaseCost);
  const hasEstimatedCost = Number.isFinite(estimatedCost) && estimatedCost >= 0;
  const salesBase = salesOrder.transactionModel === 'commission_agency'
    ? Number(salesOrder.commissionAmount ?? 0)
    : Number(salesOrder.taxableValue ?? 0);
  const indicativeSalesContribution = hasEstimatedCost && Number.isFinite(salesBase)
    ? Math.round((salesBase - (salesOrder.transactionModel === 'commission_agency' ? 0 : estimatedCost) - linkedExpenseTotal) * 100) / 100
    : undefined;

  return {
    linkedExpenseTotal,
    expenseCount: linked.length,
    indicativeSalesContribution,
  };
}

export function OrderExpenseSummaryCard({
  order,
  expenses,
  orderType,
}: {
  order: Order;
  expenses: ExpenseRecord[];
  orderType: 'purchase' | 'sales';
}) {
  const summary = calculateOrderExpenseSummary(order, expenses, orderType);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Linked expense summary</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted-foreground">Posted linked expenses ({summary.expenseCount})</p>
          <p className="mt-1 font-mono text-base font-semibold">{formatINR(summary.linkedExpenseTotal)}</p>
        </div>
        {orderType === 'purchase' && summary.landedPurchaseCost !== undefined && (
          <div>
            <p className="text-xs text-muted-foreground">Purchase cost including linked expenses</p>
            <p className="mt-1 font-mono text-base font-semibold">{formatINR(summary.landedPurchaseCost)}</p>
          </div>
        )}
        {orderType === 'sales' && summary.indicativeSalesContribution !== undefined && (
          <div>
            <p className="text-xs text-muted-foreground">Indicative contribution after linked expenses</p>
            <p className="mt-1 font-mono text-base font-semibold">{formatINR(summary.indicativeSalesContribution)}</p>
          </div>
        )}
        <p className="self-center text-xs text-muted-foreground">
          Cancelled expenses are excluded. Lorry Hire vouchers are excluded to avoid double-counting transporter payables.
        </p>
      </CardContent>
    </Card>
  );
}
