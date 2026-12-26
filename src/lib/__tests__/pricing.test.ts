import { describe, expect, it } from 'vitest';
import {
  calculateCommissionIncome,
  calculateEstimatedMargin,
  calculateOrderTotals,
  determineInterState,
} from '../pricing';

describe('pricing & margin engine', () => {
  it('calculates multi-line totals with line + order discounts without double-counting (CGST/SGST)', () => {
    const res = calculateOrderTotals({
      isInterState: false,
      orderDiscountPercent: 10,
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Fine Limestone Powder',
          unit: 'MT',
          quantity: 10,
          rate: 1000,
          discountPercent: 10, // 10,000 -> 9,000
          gstRatePercent: 5,
        },
        {
          id: 'l2',
          productUid: 'p2',
          productName: 'Coarse Limestone Grit',
          unit: 'MT',
          quantity: 5,
          rate: 2000,
          discountAmount: 1000, // 10,000 -> 9,000
          gstRatePercent: 5,
        },
      ],
    });

    // Gross = 20,000; Line discs = 2,000; Taxable before order disc = 18,000
    // Order disc 10% = 1,800 (NOT 2,000!); Final taxable = 16,200
    expect(res.subtotal).toBe(20000);
    expect(res.lineDiscountTotal).toBe(2000);
    expect(res.orderDiscountAmount).toBe(1800);
    expect(res.discountTotal).toBe(3800);
    expect(res.taxableValue).toBe(16200);
    expect(res.cgstTotal).toBe(405);
    expect(res.sgstTotal).toBe(405);
    expect(res.igstTotal).toBe(0);
    expect(res.totalAmount).toBe(17010);
  });

  it('computes IGST for inter-state orders and keeps GST separate from margin', () => {
    expect(determineInterState('37', '36')).toBe(true);
    expect(determineInterState('37', '37')).toBe(false);

    const totals = calculateOrderTotals({
      isInterState: true,
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Grit',
          unit: 'MT',
          quantity: 20.5,
          rate: 1200,
          gstRatePercent: 5,
        },
      ],
    });

    expect(totals.taxableValue).toBe(24600);
    expect(totals.cgstTotal).toBe(0);
    expect(totals.sgstTotal).toBe(0);
    expect(totals.igstTotal).toBe(1230);
    expect(totals.totalAmount).toBe(25830);

    // Resale margin strictly uses ex-GST values
    const resale = calculateEstimatedMargin({
      transactionModel: 'purchase_resale',
      salesTaxableValue: 24600,
      purchaseTaxableCost: 20000,
      allocatedExpenses: 1500,
    });
    expect(resale.estimatedMargin).toBe(3100);
  });

  it('excludes underlying goods value from agent revenue on commission/agency deals', () => {
    const commissionIncome = calculateCommissionIncome({
      mode: 'per_mt',
      rate: 75,
      quantity: 40,
      taxableValue: 60000,
    });
    expect(commissionIncome).toBe(3000);

    const margin = calculateEstimatedMargin({
      transactionModel: 'commission_agency',
      salesTaxableValue: 60000,
      purchaseTaxableCost: 52000,
      commissionIncome,
      allocatedExpenses: 500,
    });
    expect(margin.recognizedRevenueExGst).toBe(3000);
    expect(margin.estimatedMargin).toBe(2500);
  });
});
