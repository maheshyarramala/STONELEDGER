import { describe, expect, it } from 'vitest';
import {
  amountToWordsINR,
  calculateGstDocument,
  detectPurchaseOrderMismatches,
  resolvePlaceOfSupply,
} from '../gst';
import type { PurchaseOrder } from '@/src/db/types';

describe('Centralized GST Engine (Bundle 4)', () => {
  it('computes intra-state CGST + SGST accurately with HSN summary', () => {
    const result = calculateGstDocument({
      supplierStateCode: '37',
      placeOfSupplyStateCode: '37',
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Limestone Powder',
          hsnCode: '252100',
          unit: 'MT',
          quantity: 10,
          rate: 2500,
          gstRatePercent: 5,
        },
      ],
    });

    expect(result.validForFinalization).toBe(true);
    expect(result.supplyType).toBe('intra_state');
    expect(result.isInterState).toBe(false);
    expect(result.taxableValue).toBe(25000);
    expect(result.cgstTotal).toBe(625);
    expect(result.sgstTotal).toBe(625);
    expect(result.igstTotal).toBe(0);
    expect(result.totalAmount).toBe(26250);
    expect(result.hsnSummary).toHaveLength(1);
    expect(result.hsnSummary[0].totalTax).toBe(1250);
  });

  it('computes inter-state IGST accurately and respects state code comparison', () => {
    const result = calculateGstDocument({
      supplierStateCode: '37', // Andhra Pradesh
      placeOfSupplyStateCode: '29', // Karnataka
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Limestone Grit',
          hsnCode: '2521',
          unit: 'MT',
          quantity: 20,
          rate: 1800,
          gstRatePercent: 5,
        },
      ],
    });

    expect(result.supplyType).toBe('inter_state');
    expect(result.isInterState).toBe(true);
    expect(result.cgstTotal).toBe(0);
    expect(result.sgstTotal).toBe(0);
    expect(result.igstTotal).toBe(1800);
    expect(result.totalAmount).toBe(37800);
  });

  it('applies line and invoice-level discounts proportionally without double-counting', () => {
    const result = calculateGstDocument({
      supplierStateCode: '37',
      placeOfSupplyStateCode: '37',
      invoiceDiscountAmount: 1000,
      roundOffEnabled: true,
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Grade A',
          hsnCode: '2521',
          unit: 'MT',
          quantity: 10,
          rate: 1000, // gross 10000
          discountPercent: 10, // line disc 1000 -> net 9000
          gstRatePercent: 5,
        },
        {
          id: 'l2',
          productUid: 'p2',
          productName: 'Grade B',
          hsnCode: '2521',
          unit: 'MT',
          quantity: 10,
          rate: 1000, // gross 10000 -> net 10000
          gstRatePercent: 12,
        },
      ],
    });

    // Net before invoice discount = 19000; after 1000 invoice discount = 18000
    expect(result.subtotal).toBe(20000);
    expect(result.lineDiscountTotal).toBe(1000);
    expect(result.invoiceDiscountAmount).toBe(1000);
    expect(result.discountTotal).toBe(2000);
    expect(result.taxableValue).toBe(18000);
    const allocatedSum = result.items.reduce((s, i) => s + (i.orderDiscountShare ?? 0), 0);
    expect(allocatedSum).toBeCloseTo(1000, 2);
  });

  it('handles round-off enabled vs disabled cleanly', () => {
    const base = {
      supplierStateCode: '37',
      placeOfSupplyStateCode: '37',
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Fine Powder',
          hsnCode: '2521',
          unit: 'MT',
          quantity: 1.33,
          rate: 1011.25,
          gstRatePercent: 5,
        },
      ],
    };
    const rounded = calculateGstDocument({ ...base, roundOffEnabled: true });
    const exact = calculateGstDocument({ ...base, roundOffEnabled: false });

    expect(Number.isInteger(rounded.totalAmount)).toBe(true);
    expect(exact.roundOff).toBe(0);
    expect(rounded.totalAmount).toBeCloseTo(exact.totalAmount + rounded.roundOff, 2);
  });

  it('blocks finalization on missing GST rate, warns on missing HSN, and flags invalid state codes', () => {
    const badPos = resolvePlaceOfSupply('99', '');
    expect(badPos.valid).toBe(false);
    expect(badPos.errors).toHaveLength(2);

    const res = calculateGstDocument({
      supplierStateCode: '37',
      placeOfSupplyStateCode: '99',
      lines: [
        {
          id: 'l1',
          productUid: 'p1',
          productName: 'Unconfigured Limestone',
          hsnCode: '',
          unit: 'MT',
          quantity: 5,
          rate: 1200,
          gstRatePercent: null,
        },
      ],
    });

    expect(res.validForFinalization).toBe(false);
    expect(res.validationErrors.some((e) => e.includes('GST rate is not configured'))).toBe(true);
    expect(res.validationErrors.some((e) => e.includes('Invalid place of supply'))).toBe(true);
    expect(res.validationWarnings.some((w) => w.includes('HSN/SAC code is missing'))).toBe(true);
  });

  it('formats Indian currency amounts into ASCII-safe words', () => {
    expect(amountToWordsINR(0)).toBe('Rupees Zero Only');
    expect(amountToWordsINR(125450)).toBe('Rupees One Lakh Twenty Five Thousand Four Hundred Fifty Only');
    expect(amountToWordsINR(1025.5)).toBe('Rupees One Thousand Twenty Five and Fifty Paise Only');
  });

  it('detects PO vs Supplier Invoice mismatches (qty, rate, HSN, GST rate, totals)', () => {
    const po: PurchaseOrder = {
      uid: 'po_1',
      createdAt: '',
      updatedAt: '',
      orderNumber: 'SL-PO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-04-10',
      transactionModel: 'purchase_resale',
      supplierUid: 'sup_1',
      supplierNameSnapshot: 'Mill A',
      items: [
        {
          id: 'pol1',
          productUid: 'p1',
          productName: 'Limestone Powder',
          description: '',
          hsnCode: '252100',
          unit: 'MT',
          quantity: 10,
          dispatchedQuantity: 0,
          rate: 2000,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 20000,
          gstRatePercent: 5,
          cgstAmount: 500,
          sgstAmount: 500,
          igstAmount: 0,
          totalAmount: 21000,
        },
      ],
      totalQuantity: 10,
      receivedQuantity: 0,
      remainingQuantity: 10,
      subtotal: 20000,
      discountTotal: 0,
      taxableValue: 20000,
      cgstTotal: 500,
      sgstTotal: 500,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 21000,
      status: 'confirmed',
      paymentStatus: 'unpaid',
      notes: '',
    };

    const billCalc = calculateGstDocument({
      supplierStateCode: '37',
      placeOfSupplyStateCode: '37',
      lines: [
        {
          id: 'invl1',
          productUid: 'p1',
          productName: 'Limestone Powder',
          hsnCode: '252199', // HSN mismatch
          unit: 'MT',
          sourceOrderLineId: 'pol1',
          quantity: 12, // Qty mismatch (12 vs 10)
          rate: 2150, // Rate mismatch
          gstRatePercent: 12, // GST mismatch
        },
      ],
    });

    const mismatches = detectPurchaseOrderMismatches({
      purchaseOrder: po,
      invoiceItems: billCalc.items,
      invoiceTaxableValue: billCalc.taxableValue,
      invoiceTaxTotal: billCalc.taxTotal,
      invoiceTotalAmount: billCalc.totalAmount,
    });

    const fields = new Set(mismatches.map((m) => m.field));
    expect(fields.has('quantity')).toBe(true);
    expect(fields.has('rate')).toBe(true);
    expect(fields.has('hsn')).toBe(true);
    expect(fields.has('gst_rate')).toBe(true);
    expect(fields.has('taxable_value')).toBe(true);
    expect(fields.has('tax_amount')).toBe(true);
    expect(fields.has('total_amount')).toBe(true);
  });
});
