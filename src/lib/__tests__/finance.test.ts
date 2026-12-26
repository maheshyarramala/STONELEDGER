import { describe, expect, it } from 'vitest';
import {
  buildCustomerLedger,
  buildSupplierLedger,
  computeAgeingBucket,
  computeFinancialReport,
  computeUnifiedExpenses,
  getSalesInvoiceAdjustedTotal,
  getSalesInvoiceAdjustedOutstanding,
  validateAdvanceAllocation,
  validatePaymentAllocation,
} from '../finance';
import type {
  Customer,
  ExpenseRecord,
  LorryHireRecord,
  OpeningBalanceRecord,
  PurchaseInvoice,
  SalesInvoice,
  SalesOrder,
  Supplier,
  Trip,
} from '@/src/db/types';

function makeCustomer(): Customer {
  return {
    uid: 'cust_1',
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
    legalName: 'Kaveri Poultry Farms',
    tradeName: 'Kaveri Farms',
    gstin: '37AABCK1234F1Z2',
    contactPerson: 'Ravi',
    mobile: '9876500001',
    email: '',
    billingAddress: { line1: 'Road 1', city: 'Vijayawada', state: 'Andhra Pradesh', stateCode: '37', pinCode: '520001' },
    deliveryAddresses: [],
    paymentTermsDays: 15,
    openingBalance: 0,
    openingBalanceType: 'dr',
    notes: '',
    isActive: true,
  };
}

function makeSupplier(): Supplier {
  return {
    uid: 'sup_1',
    createdAt: '2026-04-01T00:00:00Z',
    updatedAt: '2026-04-01T00:00:00Z',
    factoryName: 'Deccan Limestone Factory',
    legalName: 'Deccan Limestone Pvt Ltd',
    gstin: '37AABCD1234E1Z9',
    contactPerson: 'Suresh',
    phone: '9876500002',
    email: '',
    address: { line1: 'Quarry 2', city: 'Kadapa', state: 'Andhra Pradesh', stateCode: '37', pinCode: '516001' },
    locations: [],
    paymentTermsDays: 10,
    openingBalance: 0,
    openingBalanceType: 'cr',
    notes: '',
    isActive: true,
  };
}

function makeSalesInvoice(overrides: Partial<SalesInvoice>): SalesInvoice {
  return {
    uid: 'sinv_1',
    createdAt: '2026-04-10T00:00:00Z',
    updatedAt: '2026-04-10T00:00:00Z',
    invoiceNumber: 'SL-INV/2026-27/0001',
    financialYear: '2026-27',
    invoiceDate: '2026-04-10',
    dueDate: '2026-04-25',
    documentKind: 'tax_invoice',
    transactionModel: 'purchase_resale',
    dispatchUids: [],
    businessSnapshot: {
      legalName: 'StoneLedger',
      tradeName: 'StoneLedger',
      gstin: '',
      pan: '',
      address: { line1: '', city: '', state: 'Andhra Pradesh', stateCode: '37', pinCode: '518001' },
      mobile: '',
      email: '',
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
      authorizedSignatory: '',
    },
    customerUid: 'cust_1',
    billToSnapshot: {
      uid: 'cust_1',
      legalName: 'Kaveri Poultry Farms',
      gstin: '37AABCK1234F1Z2',
      address: { line1: '', city: '', state: 'Andhra Pradesh', stateCode: '37', pinCode: '520001' },
    },
    shipToSnapshot: {
      uid: 'cust_1',
      legalName: 'Kaveri Poultry Farms',
      gstin: '37AABCK1234F1Z2',
      address: { line1: '', city: '', state: 'Andhra Pradesh', stateCode: '37', pinCode: '520001' },
    },
    placeOfSupplyStateCode: '37',
    isInterState: false,
    reverseCharge: false,
    items: [
      {
        id: 'li1',
        productUid: 'prod_1',
        productName: 'Limestone Powder',
        description: '',
        hsnCode: '252100',
        unit: 'MT',
        quantity: 10,
        rate: 2000,
        grossAmount: 20000,
        discountAmount: 0,
        taxableValue: 20000,
        gstRatePercent: 5,
        cgstRate: 2.5,
        cgstAmount: 500,
        sgstRate: 2.5,
        sgstAmount: 500,
        igstRate: 0,
        igstAmount: 0,
        lineTotal: 21000,
      },
    ],
    taxableValue: 20000,
    cgstTotal: 500,
    sgstTotal: 500,
    igstTotal: 0,
    roundOff: 0,
    totalAmount: 21000,
    receivedAmount: 0,
    balanceDue: 21000,
    status: 'finalized',
    notes: '',
    ...overrides,
  };
}

function makePurchaseInvoice(overrides: Partial<PurchaseInvoice>): PurchaseInvoice {
  return {
    uid: 'pinv_1',
    createdAt: '2026-04-08T00:00:00Z',
    updatedAt: '2026-04-08T00:00:00Z',
    invoiceNumber: 'SL-PI/2026-27/0001',
    supplierInvoiceNumber: 'MILL-01',
    supplierInvoiceDate: '2026-04-08',
    financialYear: '2026-27',
    invoiceDate: '2026-04-08',
    dueDate: '2026-04-18',
    transactionModel: 'purchase_resale',
    supplierUid: 'sup_1',
    supplierSnapshot: {
      uid: 'sup_1',
      legalName: 'Deccan Limestone Pvt Ltd',
      tradeName: 'Deccan Limestone Factory',
      gstin: '37AABCD1234E1Z9',
      address: { line1: '', city: '', state: 'Andhra Pradesh', stateCode: '37', pinCode: '516001' },
    },
    placeOfSupplyStateCode: '37',
    isInterState: false,
    items: [],
    taxableValue: 15000,
    cgstTotal: 375,
    sgstTotal: 375,
    igstTotal: 0,
    roundOff: 0,
    totalAmount: 15750,
    paidAmount: 0,
    balanceDue: 15750,
    status: 'finalized',
    notes: '',
    ...overrides,
  };
}

describe('Bundle 6 Financial Calculation Engine', () => {
  it('updates and reverses transporter advance balances on Lorry Hire vouchers', async () => {
    const { applyLorryHireAdvance, reverseLorryHireAdvance } = await import('../finance');
    const hire = {
      uid: 'hire_adv', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
      voucherNumber: 'SL-LH/2026-27/0002', financialYear: '2026-27', hireDate: '2026-04-01',
      transporterUid: 'trans_1', transporterNameSnapshot: 'Balaji Carriers', vehicleNumberSnapshot: 'AP09XX1111',
      driverNameSnapshot: 'Raju', originLocation: 'Kadapa', destinationLocation: 'Guntur', quantity: 10, unit: 'MT',
      freightMethod: 'per_trip', freightRate: 10000, agreedFreight: 10000, loadingCharges: 0, unloadingCharges: 0,
      waitingCharges: 0, otherExpenses: 0, totalPayableBeforeTax: 10000, freightGstApplicable: false,
      freightGstAmount: 0, grandTotalPayable: 10000, advancePaid: 1000, balancePayable: 9000,
      paymentStatus: 'partial', status: 'confirmed', notes: '',
    } as LorryHireRecord;
    const adjusted = applyLorryHireAdvance(hire, 4000);
    expect(adjusted.advancePaid).toBe(5000);
    expect(adjusted.balancePayable).toBe(5000);
    expect(adjusted.paymentStatus).toBe('partial');
    const restored = reverseLorryHireAdvance(adjusted, 4000);
    expect(restored.advancePaid).toBe(1000);
    expect(restored.balancePayable).toBe(9000);
    expect(restored.paymentStatus).toBe('partial');
    expect(() => applyLorryHireAdvance(hire, 10000)).toThrow(/outstanding/);
  });

  it('only permits active Lorry Hire vouchers linked to the selected transporter', async () => {
    const { isLorryHireEligibleForTransporterPayment, getLorryHireOutstanding } = await import('../finance');
    const hire = {
      uid: 'hire_1', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
      voucherNumber: 'SL-LH/2026-27/0001', transporterUid: 'trans_1', status: 'confirmed',
      balancePayable: 8500, grandTotalPayable: 10000, totalPayableBeforeTax: 9500,
    } as any;
    expect(isLorryHireEligibleForTransporterPayment(hire, 'transporter_payment', 'trans_1')).toBe(true);
    expect(isLorryHireEligibleForTransporterPayment(hire, 'transporter_payment', 'trans_2')).toBe(false);
    expect(isLorryHireEligibleForTransporterPayment(hire, 'transport_advance', 'trans_1')).toBe(false);
    expect(isLorryHireEligibleForTransporterPayment({ ...hire, status: 'cancelled' }, 'transporter_payment', 'trans_1')).toBe(false);
    expect(getLorryHireOutstanding(hire)).toBe(8500);
  });

  it('only permits supplier-linked posted expenses for supplier payment settlement', async () => {
    const { isSupplierExpenseEligibleForPayment, getExpenseOutstanding } = await import('../finance');
    const base = {
      uid: 'exp_1', createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
      expenseNumber: 'SL-EXP/2026-27/0001', financialYear: '2026-27', expenseDate: '2026-04-01',
      category: 'office_expenses' as const, amount: 1200, paidAmount: 200, balanceDue: 1000,
      paymentMode: 'bank_transfer' as const, paidTo: 'Deccan Quarry', vendorUid: 'sup_1',
      vendorType: 'supplier' as const, status: 'posted' as const, notes: '',
    };
    expect(isSupplierExpenseEligibleForPayment(base, 'supplier_payment', 'sup_1')).toBe(true);
    expect(isSupplierExpenseEligibleForPayment(base, 'supplier_payment', 'sup_2')).toBe(false);
    expect(isSupplierExpenseEligibleForPayment(base, 'other_payment', 'sup_1')).toBe(false);
    expect(isSupplierExpenseEligibleForPayment({ ...base, status: 'cancelled' }, 'supplier_payment', 'sup_1')).toBe(false);
    expect(getExpenseOutstanding(base)).toBe(1000);
    expect(getExpenseOutstanding({ ...base, balanceDue: undefined })).toBe(1000);
  });

  it('validates payment allocations, blocks duplicates, and rejects over-allocation', () => {
    const ok = validatePaymentAllocation({
      paymentAmount: 60000,
      allocations: [
        { targetUid: 'a', targetNumber: 'INV-1', allocatedAmount: 50000, eligibleOutstanding: 50000 },
        { targetUid: 'b', targetNumber: 'INV-2', allocatedAmount: 10000, eligibleOutstanding: 30000 },
      ],
      allowUnallocatedAsAdvance: true,
    });
    expect(ok.ok).toBe(true);
    expect(ok.totalAllocated).toBe(60000);
    expect(ok.unallocatedAmount).toBe(0);

    const dup = validatePaymentAllocation({
      paymentAmount: 20000,
      allocations: [
        { targetUid: 'a', targetNumber: 'INV-1', allocatedAmount: 10000, eligibleOutstanding: 50000 },
        { targetUid: 'a', targetNumber: 'INV-1', allocatedAmount: 5000, eligibleOutstanding: 50000 },
      ],
    });
    expect(dup.ok).toBe(false);
    expect(dup.errors[0]).toMatch(/Duplicate allocation/);

    const over = validatePaymentAllocation({
      paymentAmount: 10000,
      allocations: [
        { targetUid: 'a', targetNumber: 'INV-1', allocatedAmount: 12000, eligibleOutstanding: 50000 },
      ],
    });
    expect(over.ok).toBe(false);
  });

  it('guards advance allocation limits', () => {
    expect(
      validateAdvanceAllocation({
        availableAdvance: 5000,
        allocatedAmount: 6000,
        targetOutstanding: 10000,
        targetNumber: 'INV-1',
      }).ok
    ).toBe(false);

    expect(
      validateAdvanceAllocation({
        availableAdvance: 10000,
        allocatedAmount: 8000,
        targetOutstanding: 5000,
        targetNumber: 'INV-1',
      }).ok
    ).toBe(false);

    expect(
      validateAdvanceAllocation({
        availableAdvance: 10000,
        allocatedAmount: 5000,
        targetOutstanding: 5000,
        targetNumber: 'INV-1',
      }).ok
    ).toBe(true);
  });

  it('computes ageing buckets accurately across all ranges', () => {
    expect(computeAgeingBucket('2026-05-10', '2026-05-01').bucket).toBe('not_due');
    expect(computeAgeingBucket('2026-04-20', '2026-05-01').bucket).toBe('1_30');
    expect(computeAgeingBucket('2026-03-15', '2026-05-01').bucket).toBe('31_60');
    expect(computeAgeingBucket('2026-02-10', '2026-05-01').bucket).toBe('61_90');
    expect(computeAgeingBucket('2026-01-01', '2026-05-01').bucket).toBe('90_plus');
  });

  it('builds customer and supplier ledgers excluding drafts/proformas/cancelled and honoring opening balances & notes', () => {
    const ob: OpeningBalanceRecord = {
      uid: 'ob_1',
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: '2026-04-01T00:00:00Z',
      uniqueKey: '2026-27::customer::cust_1',
      financialYear: '2026-27',
      accountType: 'customer',
      partyUid: 'cust_1',
      accountLabel: 'Kaveri Poultry Farms',
      effectiveDate: '2026-04-01',
      amount: 5000,
      balanceType: 'dr',
      sourceDescription: 'Confirmed prior FY closing',
      confirmedByUser: true,
      status: 'active',
      notes: '',
    };

    const ledger = buildCustomerLedger({
      customer: makeCustomer(),
      salesInvoices: [
        makeSalesInvoice({ uid: 'i1', invoiceNumber: 'TI-1', totalAmount: 21000, balanceDue: 21000 }),
        makeSalesInvoice({ uid: 'i_pro', invoiceNumber: 'PRO-1', documentKind: 'proforma_invoice', status: 'issued', totalAmount: 99999 }),
        makeSalesInvoice({ uid: 'i_dft', invoiceNumber: 'DFT-1', status: 'draft', totalAmount: 88888 }),
        makeSalesInvoice({ uid: 'i_cn', invoiceNumber: 'CN-1', documentKind: 'credit_note', originalInvoiceUid: 'i1', totalAmount: 1000, balanceDue: 0 }),
      ],
      payments: [],
      advances: [],
      advanceAllocations: [],
      openingBalances: [ob],
      adjustments: [],
      asOfDate: '2026-05-01',
    });

    // OB 5000 Dr + TI 21000 Dr - CN 1000 Cr = 25000 Dr
    expect(ledger.totalDebits).toBe(26000);
    expect(ledger.totalCredits).toBe(1000);
    expect(ledger.closingBalance).toBe(25000);
    expect(ledger.closingSide).toBe('Dr');

    const supLedger = buildSupplierLedger({
      supplier: makeSupplier(),
      purchaseInvoices: [makePurchaseInvoice({ totalAmount: 15750, balanceDue: 15750 })],
      payments: [],
      advances: [],
      advanceAllocations: [],
      openingBalances: [],
      adjustments: [],
      asOfDate: '2026-05-01',
    });
    expect(supLedger.closingBalance).toBe(15750);
    expect(supLedger.closingSide).toBe('Cr');
  });

  it('applies finalized credit and debit notes to customer receivable and ageing without mutating the original invoice', () => {
    const invoice = makeSalesInvoice({ uid: 'note_base', totalAmount: 21000, receivedAmount: 5000, balanceDue: 16000 });
    const credit = makeSalesInvoice({
      uid: 'cn_final', invoiceNumber: 'CN-001', documentKind: 'credit_note', originalInvoiceUid: invoice.uid,
      status: 'finalized', totalAmount: 3000, receivedAmount: 0, balanceDue: 0,
    });
    const debit = makeSalesInvoice({
      uid: 'dn_final', invoiceNumber: 'DN-001', documentKind: 'debit_note', originalInvoiceUid: invoice.uid,
      status: 'finalized', totalAmount: 1000, receivedAmount: 0, balanceDue: 0,
    });
    const draftCredit = makeSalesInvoice({
      uid: 'cn_draft', invoiceNumber: 'CN-DRAFT', documentKind: 'credit_note', originalInvoiceUid: invoice.uid,
      status: 'draft', totalAmount: 9000, receivedAmount: 0, balanceDue: 0,
    });
    const docs = [invoice, credit, debit, draftCredit];
    expect(getSalesInvoiceAdjustedTotal(invoice, docs)).toBe(19000);
    expect(getSalesInvoiceAdjustedOutstanding(invoice, docs)).toBe(14000);
    const ledger = buildCustomerLedger({
      customer: makeCustomer(), salesInvoices: docs, payments: [], advances: [], advanceAllocations: [],
      openingBalances: [], adjustments: [], asOfDate: '2026-05-01',
    });
    expect(ledger.closingBalance).toBe(19000);
    expect(ledger.outstandingInvoices).toHaveLength(1);
    expect(ledger.outstandingInvoices[0].balanceDue).toBe(14000);
    expect(ledger.outstandingInvoices[0].noteAdjustment).toBe(-2000);
    expect(invoice.balanceDue).toBe(16000);
  });

  it('filters customer and supplier statements by financial year and date range', () => {
    const customerLedger = buildCustomerLedger({
      customer: makeCustomer(),
      salesInvoices: [
        makeSalesInvoice({ uid: 'old_fy', invoiceNumber: 'OLD', financialYear: '2025-26', invoiceDate: '2026-03-20', totalAmount: 5000, balanceDue: 5000 }),
        makeSalesInvoice({ uid: 'before_range', invoiceNumber: 'BEFORE', invoiceDate: '2026-04-05', totalAmount: 7000, balanceDue: 7000 }),
        makeSalesInvoice({ uid: 'inside_range', invoiceNumber: 'INSIDE', invoiceDate: '2026-04-20', totalAmount: 9000, balanceDue: 9000 }),
        makeSalesInvoice({ uid: 'after_range', invoiceNumber: 'AFTER', invoiceDate: '2026-05-02', totalAmount: 11000, balanceDue: 11000 }),
      ],
      payments: [], advances: [], advanceAllocations: [], openingBalances: [], adjustments: [],
      asOfDate: '2026-04-30', financialYear: '2026-27', dateFrom: '2026-04-10', dateTo: '2026-04-30',
    });
    expect(customerLedger.entries.map((entry) => entry.reference)).toEqual(['INSIDE']);
    expect(customerLedger.closingBalance).toBe(9000);

    const supplierLedger = buildSupplierLedger({
      supplier: makeSupplier(),
      purchaseInvoices: [
        makePurchaseInvoice({ uid: 'old_supplier_fy', invoiceNumber: 'OLD-PI', financialYear: '2025-26', invoiceDate: '2026-03-20', totalAmount: 4000, balanceDue: 4000 }),
        makePurchaseInvoice({ uid: 'inside_supplier_range', invoiceNumber: 'IN-PI', invoiceDate: '2026-04-20', totalAmount: 8000, balanceDue: 8000 }),
        makePurchaseInvoice({ uid: 'after_supplier_range', invoiceNumber: 'AF-PI', invoiceDate: '2026-05-02', totalAmount: 12000, balanceDue: 12000 }),
      ],
      payments: [], advances: [], advanceAllocations: [], openingBalances: [], adjustments: [],
      asOfDate: '2026-04-30', financialYear: '2026-27', dateFrom: '2026-04-10', dateTo: '2026-04-30',
    });
    expect(supplierLedger.entries.map((entry) => entry.reference)).toEqual(['IN-PI (Bill: MILL-01)']);
    expect(supplierLedger.closingBalance).toBe(8000);
    expect(supplierLedger.closingSide).toBe('Cr');
  });

  it('deduplicates lorry freight across manual expenses, lorry hires, and trip sheets', () => {
    const lh: LorryHireRecord = {
      uid: 'lh_1',
      createdAt: '2026-04-10T00:00:00Z',
      updatedAt: '2026-04-10T00:00:00Z',
      voucherNumber: 'SL-LH/2026-27/0001',
      financialYear: '2026-27',
      hireDate: '2026-04-10',
      tripUid: 'trp_1',
      tripNumber: 'TRP-1',
      transporterNameSnapshot: 'Balaji Carriers',
      vehicleNumberSnapshot: 'AP09XX1111',
      driverNameSnapshot: 'Raju',
      originLocation: 'Kadapa',
      destinationLocation: 'Guntur',
      quantity: 20,
      unit: 'MT',
      freightMethod: 'per_trip',
      freightRate: 12000,
      agreedFreight: 12000,
      loadingCharges: 0,
      unloadingCharges: 0,
      waitingCharges: 0,
      otherExpenses: 0,
      totalPayableBeforeTax: 12000,
      freightGstApplicable: false,
      freightGstTreatment: 'none',
      freightGstAmount: 0,
      grandTotalPayable: 12000,
      advancePaid: 2000,
      balancePayable: 10000,
      status: 'confirmed',
      paymentStatus: 'partial',
      notes: '',
    };

    const tripWithLH: Trip = {
      uid: 'trp_1',
      createdAt: '2026-04-10T00:00:00Z',
      updatedAt: '2026-04-10T00:00:00Z',
      tripNumber: 'TRP-1',
      financialYear: '2026-27',
      loadingDate: '2026-04-10',
      transactionModel: 'purchase_resale',
      vehicleUid: 'veh_1',
      vehicleNumberSnapshot: 'AP09XX1111',
      loadingWeightMT: 20,
      emptyWeightMT: 10,
      grossWeightMT: 30,
      netWeightMT: 20,
      freightAmount: 12000,
      loadingExpenses: 0,
      unloadingExpenses: 0,
      otherExpenses: 0,
      totalTripExpenses: 12000,
      status: 'in_transit',
      notes: '',
    };

    const unvoucheredTrip: Trip = {
      ...tripWithLH,
      uid: 'trp_2',
      tripNumber: 'TRP-2',
      totalTripExpenses: 5000,
    };

    const manualExp: ExpenseRecord = {
      uid: 'exp_1',
      createdAt: '2026-04-11T00:00:00Z',
      updatedAt: '2026-04-11T00:00:00Z',
      expenseNumber: 'SL-EXP/2026-27/0001',
      financialYear: '2026-27',
      expenseDate: '2026-04-11',
      category: 'weighbridge_charges',
      description: 'Weighment fee',
      amountBeforeGst: 300,
      gstAmount: 0,
      amount: 300,
      paidAmount: 300,
      balanceDue: 0,
      paymentStatus: 'paid',
      paymentMode: 'cash',
      paidTo: 'Highway Bridge',
      sourceType: 'manual',
      status: 'posted',
      notes: '',
    };

    const unified = computeUnifiedExpenses({
      manualExpenses: [manualExp],
      lorryHires: [lh],
      trips: [tripWithLH, unvoucheredTrip],
    });

    // trp_1 must appear ONCE (from lh_1), trp_2 once (unvouchered), exp_1 once = 3 rows, total 17300
    expect(unified).toHaveLength(3);
    const total = unified.reduce((s, r) => s + r.totalAmount, 0);
    expect(total).toBe(17300);
  });

  it('computes P&L separating purchase_resale, commission_agency, and bill_to_ship_to while excluding GST', () => {
    const commissionOrder: SalesOrder = {
      uid: 'so_comm',
      createdAt: '2026-04-10T00:00:00Z',
      updatedAt: '2026-04-10T00:00:00Z',
      orderNumber: 'SL-SO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-04-10',
      transactionModel: 'commission_agency',
      customerUid: 'cust_1',
      billingPartyUid: 'cust_1',
      customerNameSnapshot: 'Kaveri',
      paymentTermsDays: 15,
      items: [],
      totalQuantity: 50,
      dispatchedQuantity: 0,
      remainingQuantity: 50,
      subtotal: 100000,
      discountTotal: 0,
      taxableValue: 100000, // underlying goods — MUST NOT enter revenue!
      cgstTotal: 2500,
      sgstTotal: 2500,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 105000,
      commissionAmount: 4000,
      status: 'confirmed',
      paymentStatus: 'unpaid',
      notes: '',
    };

    const report = computeFinancialReport({
      salesInvoices: [
        makeSalesInvoice({
          uid: 'si_resale',
          transactionModel: 'purchase_resale',
          taxableValue: 20000,
          cgstTotal: 500,
          sgstTotal: 500,
          totalAmount: 21000,
          receivedAmount: 10500,
          balanceDue: 10500,
        }),
        makeSalesInvoice({
          uid: 'si_btst',
          transactionModel: 'bill_to_ship_to',
          taxableValue: 30000,
          cgstTotal: 750,
          sgstTotal: 750,
          totalAmount: 31500,
          receivedAmount: 15750,
          balanceDue: 15750,
        }),
        makeSalesInvoice({
          uid: 'si_draft',
          status: 'draft',
          taxableValue: 500000,
          totalAmount: 525000,
        }),
      ],
      purchaseInvoices: [
        makePurchaseInvoice({
          uid: 'pi_resale',
          transactionModel: 'purchase_resale',
          taxableValue: 14000,
          cgstTotal: 350,
          sgstTotal: 350,
          totalAmount: 14700,
        }),
        makePurchaseInvoice({
          uid: 'pi_btst',
          transactionModel: 'bill_to_ship_to',
          taxableValue: 24000,
          cgstTotal: 600,
          sgstTotal: 600,
          totalAmount: 25200,
        }),
      ],
      purchaseOrders: [],
      salesOrders: [commissionOrder],
      trips: [],
      lorryHires: [],
      payments: [],
      advances: [],
      manualExpenses: [
        {
          uid: 'e1',
          createdAt: '2026-04-12T00:00:00Z',
          updatedAt: '2026-04-12T00:00:00Z',
          expenseNumber: 'SL-EXP/2026-27/0001',
          financialYear: '2026-27',
          expenseDate: '2026-04-12',
          category: 'office_expenses',
          description: 'Stationery',
          amountBeforeGst: 1000,
          gstAmount: 180,
          gstTreatment: 'taxable_itc_unverified',
          amount: 1180,
          paidAmount: 1180,
          balanceDue: 0,
          paymentStatus: 'paid',
          paymentMode: 'cash',
          paidTo: 'Shop',
          sourceType: 'manual',
          status: 'posted',
          notes: '',
        },
      ],
      customers: [makeCustomer()],
      suppliers: [makeSupplier()],
      transporters: [],
      openingBalances: [],
      adjustments: [],
      financialYear: '2026-27',
      asOfDate: '2026-05-01',
    });

    // Resale margin: 20k - 14k = 6k
    // Commission income: 4k (NOT 100k goods value!)
    // Bill-to/Ship-to margin: 30k - 24k = 6k
    // Expenses ex-GST: 1k (180 GST excluded!)
    // Estimated operating margin = 6k + 4k + 6k - 1k = 15k
    expect(report.profitAndLoss.resaleRevenueExGst).toBe(20000);
    expect(report.profitAndLoss.commissionIncomeExGst).toBe(4000);
    expect(report.profitAndLoss.billToShipToRevenueExGst).toBe(30000);
    expect(report.profitAndLoss.totalExpensesExGst).toBe(1000);
    expect(report.profitAndLoss.estimatedOperatingMargin).toBe(15000);
    // Realized margin is 50% collection ratio -> 7500
    expect(report.profitAndLoss.collectionRealizationRatio).toBeCloseTo(0.5, 4);
    expect(report.profitAndLoss.realizedOperatingMargin).toBe(7500);
    // GST kept separate
    expect(report.profitAndLoss.gstCollected).toBe(2500);
    expect(report.gstSummary.expenseGstUnverified).toBe(180);
  });
});
