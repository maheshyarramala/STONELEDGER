import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase, StoneledgerDatabase } from '../database';
import { saveBusinessProfile, saveCustomer, saveProduct, saveSupplier } from '../masters';
import { finalizePurchaseInvoice, finalizeSalesInvoice, savePurchaseInvoiceDraft, saveSalesInvoiceDraft } from '../invoices';
import { saveLorryHire, saveTransporter, saveVehicle } from '../transport';
import {
  applyAdvanceToTarget,
  cancelExpense,
  reallocatePayment,
  recordPayment,
  reverseAdvanceAllocation,
  reverseOpeningBalance,
  reversePayment,
  saveExpense,
  saveFinancialAdjustment,
  saveOpeningBalance,
} from '../finance';
import { runDatabaseIntegrityCheck } from '../integrity';
import { computeFinancialReport, buildCustomerLedger } from '@/src/lib/finance';
import {
  generateAdvanceStatementPdf,
  generateCustomerReceiptPdf,
  generateExpenseReportPdf,
  generateExpenseVoucherPdf,
  generateGstSummaryPdf,
  generateOutstandingReportPdf,
  generatePartyLedgerPdf,
  generatePaymentVoucherPdf,
  generateProfitAndLossPdf,
  generatePurchaseReportPdf,
  generateSalesReportPdf,
} from '@/src/lib/pdf/financePdf';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_b6_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

function hasPdfHeader(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.slice(0, 5));
  return head === '%PDF-';
}

async function seedBusinessContext() {
  const biz = await saveBusinessProfile(
    {
      legalName: 'StoneLedger Minerals Pvt Ltd',
      tradeName: 'StoneLedger Minerals',
      gstRegistrationType: 'regular',
      gstin: '37AABCS1429B1Z5',
      pan: 'AABCS1429B',
      address: { line1: 'Plot 4', city: 'Kurnool', state: 'Andhra Pradesh', stateCode: '37', pinCode: '518001' },
      mobile: '9876543210',
      email: 'accounts@stoneledger.example',
      bankDetails: { bankName: 'SBI', accountNumber: '12345678901', ifsc: 'SBIN0001234', branch: 'Kurnool' },
      authorizedSignatory: 'Mahesh',
      activeFinancialYear: '2026-27',
      defaultPlaceOfSupplyRule: 'delivery_location',
      invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    },
    testDb
  );

  const cust = await saveCustomer(
    {
      legalName: 'Sri Lakshmi Poultry Farm',
      tradeName: 'Lakshmi Farm',
      gstin: '37AABCL1234F1Z2',
      contactPerson: 'Raju',
      mobile: '9000011111',
      email: '',
      billingAddress: { line1: 'Farm 1', city: 'Guntur', state: 'Andhra Pradesh', stateCode: '37', pinCode: '522001' },
      deliveryAddresses: [],
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'dr',
      notes: '',
      isActive: true,
    },
    testDb
  );

  const sup = await saveSupplier(
    {
      factoryName: 'Deccan Quarry',
      legalName: 'Deccan Quarry Pvt Ltd',
      gstin: '37AABCD1234E1Z9',
      contactPerson: 'Suresh',
      phone: '9000022222',
      email: '',
      address: { line1: 'Quarry Rd', city: 'Kadapa', state: 'Andhra Pradesh', stateCode: '37', pinCode: '516001' },
      locations: [],
      paymentTermsDays: 10,
      openingBalance: 0,
      openingBalanceType: 'cr',
      notes: '',
      isActive: true,
    },
    testDb
  );

  const prod = await saveProduct(
    {
      name: 'Limestone Powder',
      limestoneVariety: 'Calcined',
      description: '',
      hsnCode: '252100',
      unit: 'MT',
      gstRatePercent: 0, // Use 0% so exact invoice totals match 50k / 30k / 20k easily
      gstRateVerified: true,
      purchaseRate: 1500,
      sellingRate: 2000,
      isActive: true,
    },
    testDb
  );

  const trans = await saveTransporter(
    {
      name: 'Balaji Roadlines',
      contactPerson: 'Venkat',
      phone: '9000033333',
      gstin: '',
      transporterId: '',
      address: '',
      notes: '',
      isActive: true,
    },
    testDb
  );

  const { vehicle: veh } = await saveVehicle(
    {
      registrationNumber: 'AP09AB1234',
      vehicleType: 'Tipper',
      capacityMT: 25,
      transporterUid: trans.uid,
      notes: '',
      isActive: true,
    },
    testDb
  );

  return { biz, cust, sup, prod, trans, veh };
}

describe('Bundle 6 — Payments, Receipts, Advances, Expenses, Opening Balances & PDFs', () => {
  it('handles multi-invoice receipt allocation (50k/30k/20k <- 60k -> 50k/10k/0), reallocation, reversal, and advance locking', async () => {
    const { biz, cust, prod } = await seedBusinessContext();

    const makeFinalInv = async (amt: number, date: string) => {
      const draft = await saveSalesInvoiceDraft(
        {
          documentKind: 'tax_invoice',
          invoiceDate: date,
          transactionModel: 'purchase_resale',
          customerUid: cust.uid,
          placeOfSupplyStateCode: '37',
          lines: [
            {
              id: `l_${amt}`,
              productUid: prod.uid,
              productName: prod.name,
              hsnCode: prod.hsnCode,
              unit: 'MT',
              quantity: 1,
              rate: amt,
              gstRatePercent: 0,
            },
          ],
        },
        testDb
      );
      return finalizeSalesInvoice(draft.id!, testDb);
    };

    const inv50 = await makeFinalInv(50000, '2026-04-05');
    const inv30 = await makeFinalInv(30000, '2026-04-06');
    const inv20 = await makeFinalInv(20000, '2026-04-07');

    // Receive 60,000 -> allocate 50,000 to inv50 and 10,000 to inv30 (inv20 untouched)
    const { payment, receipt } = await recordPayment(
      {
        paymentDate: '2026-04-10',
        paymentType: 'customer_receipt',
        partyType: 'customer',
        partyUid: cust.uid,
        mode: 'bank_transfer',
        amount: 60000,
        bankOrUpiRef: 'UTR60000',
        allocations: [
          { targetType: 'sales_invoice', targetUid: inv50.uid, allocatedAmount: 50000 },
          { targetType: 'sales_invoice', targetUid: inv30.uid, allocatedAmount: 10000 },
        ],
      },
      testDb
    );

    expect(receipt).toBeDefined();
    expect(receipt?.amount).toBe(60000);
    expect((await testDb.salesInvoices.get(inv50.id!))?.balanceDue).toBe(0);
    expect((await testDb.salesInvoices.get(inv30.id!))?.balanceDue).toBe(20000);
    expect((await testDb.salesInvoices.get(inv20.id!))?.balanceDue).toBe(20000);

    // Reallocate: move 20k to inv20 and 40k to inv50
    await reallocatePayment(
      payment.id!,
      [
        { targetType: 'sales_invoice', targetUid: inv50.uid, allocatedAmount: 40000 },
        { targetType: 'sales_invoice', targetUid: inv20.uid, allocatedAmount: 20000 },
      ],
      'Adjusted per customer advice note',
      testDb
    );
    expect((await testDb.salesInvoices.get(inv50.id!))?.balanceDue).toBe(10000);
    expect((await testDb.salesInvoices.get(inv30.id!))?.balanceDue).toBe(30000);
    expect((await testDb.salesInvoices.get(inv20.id!))?.balanceDue).toBe(0);

    // Reverse receipt -> restores ALL balances cleanly
    await reversePayment(payment.id!, 'Bank NEFT bounce reversal', testDb);
    expect((await testDb.salesInvoices.get(inv50.id!))?.balanceDue).toBe(50000);
    expect((await testDb.salesInvoices.get(inv30.id!))?.balanceDue).toBe(30000);
    expect((await testDb.salesInvoices.get(inv20.id!))?.balanceDue).toBe(20000);
    expect((await testDb.receipts.get(receipt!.id!))?.status).toBe('reversed');

    // Customer Advance + partial adjustment + block parent reversal until adjustment reversed
    const advPay = await recordPayment(
      {
        paymentDate: '2026-04-12',
        paymentType: 'customer_advance',
        partyType: 'customer',
        partyUid: cust.uid,
        mode: 'upi',
        amount: 25000,
        keepUnallocatedAsAdvance: true,
      },
      testDb
    );
    expect(advPay.advance).toBeDefined();
    const alloc = await applyAdvanceToTarget(
      {
        advanceUid: advPay.advance!.uid,
        targetType: 'sales_invoice',
        targetUid: inv20.uid,
        allocatedAmount: 10000,
        allocationDate: '2026-04-13',
      },
      testDb
    );
    expect((await testDb.advances.get(advPay.advance!.id!))?.availableBalance).toBe(15000);
    await expect(reversePayment(advPay.payment.id!, 'Try prematurely reversing', testDb)).rejects.toThrow(/already has/);

    await reverseAdvanceAllocation(alloc.id!, 'Undo advance adjustment test', testDb);
    expect((await testDb.advances.get(advPay.advance!.id!))?.availableBalance).toBe(25000);
    await reversePayment(advPay.payment.id!, 'Now safe to reverse advance', testDb);
    expect((await testDb.advances.get(advPay.advance!.id!))?.status).toBe('reversed');

    // Receipt PDF smoke test
    const rcptPdf = await generateCustomerReceiptPdf(receipt!, biz);
    expect(hasPdfHeader(rcptPdf)).toBe(true);
  });

  it('settles supplier bills & Bundle 5 lorry hires, guards duplicate freight/refs, confirms opening balances, and generates all 11 PDFs', async () => {
    const { biz, cust, sup, prod, trans, veh } = await seedBusinessContext();

    // Purchase invoice & supplier payment
    const piDraft = await savePurchaseInvoiceDraft(
      {
        supplierInvoiceNumber: 'DQ-101',
        supplierInvoiceDate: '2026-04-04',
        invoiceDate: '2026-04-04',
        transactionModel: 'purchase_resale',
        supplierUid: sup.uid,
        placeOfSupplyStateCode: '37',
        lines: [{ id: 'pl1', productUid: prod.uid, productName: prod.name, hsnCode: prod.hsnCode, unit: 'MT', quantity: 10, rate: 1500, gstRatePercent: 0 }],
      },
      testDb
    );
    const pi = await finalizePurchaseInvoice(piDraft.id!, { acknowledgeMismatch: true }, testDb);
    const supPay = await recordPayment(
      {
        paymentDate: '2026-04-09',
        paymentType: 'supplier_payment',
        partyType: 'supplier',
        partyUid: sup.uid,
        mode: 'bank_transfer',
        amount: 10000,
        allocations: [{ targetType: 'purchase_invoice', targetUid: pi.uid, allocatedAmount: 10000 }],
      },
      testDb
    );
    expect((await testDb.purchaseInvoices.get(pi.id!))?.balanceDue).toBe(5000);

    // Lorry hire (Bundle 5) & Transporter payment
    const lh = await saveLorryHire(
      {
        hireDate: '2026-04-06',
        transporterUid: trans.uid,
        vehicleUid: veh.uid,
        originLocation: 'Kadapa Quarry',
        destinationLocation: 'Guntur Farm',
        quantity: 10,
        unit: 'MT',
        freightMethod: 'per_trip',
        freightRate: 8000,
        advancePaid: 2000,
      },
      testDb
    );
    const transPay = await recordPayment(
      {
        paymentDate: '2026-04-10',
        paymentType: 'transporter_payment',
        partyType: 'transporter',
        partyUid: trans.uid,
        mode: 'cash',
        amount: 6000,
        allocations: [{ targetType: 'lorry_hire', targetUid: lh.uid, allocatedAmount: 6000 }],
      },
      testDb
    );
    expect((await testDb.lorryHires.get(lh.id!))?.balancePayable).toBe(0);

    // Expense CRUD + duplicate ref guard + cancel
    const exp = await saveExpense(
      {
        expenseDate: '2026-04-08',
        category: 'loading',
        description: 'Factory loading labour',
        amountBeforeGst: 1200,
        gstTreatment: 'none',
        paymentMode: 'cash',
        paidTo: 'Quarry Gang',
        referenceNumber: 'EXP-REF-1',
      },
      testDb
    );
    await expect(
      saveExpense(
        {
          expenseDate: '2026-04-08',
          category: 'unloading',
          description: 'Duplicate ref test',
          amountBeforeGst: 500,
          paymentMode: 'cash',
          paidTo: 'Gang',
          referenceNumber: 'EXP-REF-1',
        },
        testDb
      )
    ).rejects.toThrow(/Duplicate expense reference/);

    const expToCancel = await saveExpense(
      {
        expenseDate: '2026-04-09',
        category: 'office_expenses',
        description: 'Wrong entry',
        amountBeforeGst: 200,
        paymentMode: 'cash',
        paidTo: 'Shop',
      },
      testDb
    );
    await cancelExpense(expToCancel.id!, 'Entered twice by mistake', testDb);
    expect((await testDb.expenses.get(expToCancel.id!))?.status).toBe('cancelled');

    // Opening balance requires confirmation & blocks duplicates
    await expect(
      saveOpeningBalance(
        {
          financialYear: '2026-27',
          accountType: 'customer',
          partyUid: cust.uid,
          accountLabel: cust.legalName,
          effectiveDate: '2026-04-01',
          amount: 5000,
          balanceType: 'dr',
          sourceDescription: 'Prior year balance',
          confirmedByUser: false,
        },
        testDb
      )
    ).rejects.toThrow(/confirm/);

    const ob = await saveOpeningBalance(
      {
        financialYear: '2026-27',
        accountType: 'customer',
        partyUid: cust.uid,
        accountLabel: cust.legalName,
        effectiveDate: '2026-04-01',
        amount: 5000,
        balanceType: 'dr',
        sourceDescription: 'Prior year balance verified',
        confirmedByUser: true,
      },
      testDb
    );
    await expect(
      saveOpeningBalance(
        {
          financialYear: '2026-27',
          accountType: 'customer',
          partyUid: cust.uid,
          accountLabel: cust.legalName,
          effectiveDate: '2026-04-01',
          amount: 6000,
          balanceType: 'dr',
          sourceDescription: 'Duplicate attempt',
          confirmedByUser: true,
        },
        testDb
      )
    ).rejects.toThrow(/already exists/);
    await reverseOpeningBalance(ob.id!, 'Reversed during reconciliation', testDb);

    await saveFinancialAdjustment(
      {
        adjustmentDate: '2026-04-11',
        partyType: 'customer',
        partyUid: cust.uid,
        partyNameSnapshot: cust.legalName,
        adjustmentType: 'credit',
        amount: 250,
        reason: 'Early settlement rebate',
      },
      testDb
    );

    // Integrity check healthy across all 38 tables
    const integrity = await runDatabaseIntegrityCheck(testDb);
    expect(integrity.totalTables).toBe(38);
    expect(integrity.status).toBe('healthy');

    // Compute report & smoke test ALL remaining PDF generators
    const report = computeFinancialReport({
      salesInvoices: await testDb.salesInvoices.toArray(),
      purchaseInvoices: await testDb.purchaseInvoices.toArray(),
      purchaseOrders: await testDb.purchaseOrders.toArray(),
      salesOrders: await testDb.salesOrders.toArray(),
      trips: await testDb.trips.toArray(),
      lorryHires: await testDb.lorryHires.toArray(),
      payments: await testDb.payments.toArray(),
      advances: await testDb.advances.toArray(),
      manualExpenses: await testDb.expenses.toArray(),
      customers: await testDb.customers.toArray(),
      suppliers: await testDb.suppliers.toArray(),
      transporters: await testDb.transporters.toArray(),
      openingBalances: await testDb.openingBalances.toArray(),
      adjustments: await testDb.financialAdjustments.toArray(),
      financialYear: '2026-27',
      asOfDate: '2026-05-01',
    });

    const ledger = buildCustomerLedger({
      customer: cust,
      salesInvoices: await testDb.salesInvoices.toArray(),
      payments: await testDb.payments.toArray(),
      advances: await testDb.advances.toArray(),
      advanceAllocations: await testDb.advanceAllocations.toArray(),
      openingBalances: await testDb.openingBalances.toArray(),
      adjustments: await testDb.financialAdjustments.toArray(),
      asOfDate: '2026-05-01',
    });

    const pdfs = await Promise.all([
      generatePaymentVoucherPdf(supPay.payment, 'SUPPLIER PAYMENT VOUCHER', biz),
      generatePaymentVoucherPdf(transPay.payment, 'TRANSPORTER PAYMENT VOUCHER', biz),
      generateExpenseVoucherPdf(exp, biz),
      generatePartyLedgerPdf(ledger, 'FY 2026-27', biz),
      generateAdvanceStatementPdf(await testDb.advances.toArray(), biz),
      generateOutstandingReportPdf('CUSTOMER OUTSTANDING', [], report.receivablesPayables.customerAgeing, '2026-05-01', biz),
      generateSalesReportPdf(report, 'FY 2026-27', biz),
      generatePurchaseReportPdf(report, 'FY 2026-27', biz),
      generateExpenseReportPdf(report, 'FY 2026-27', biz),
      generateProfitAndLossPdf(report, 'FY 2026-27', biz),
      generateGstSummaryPdf(report, 'FY 2026-27', biz),
    ]);
    for (const bytes of pdfs) {
      expect(hasPdfHeader(bytes)).toBe(true);
      expect(bytes.byteLength).toBeGreaterThan(800);
    }
  });
});
