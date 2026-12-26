import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createUid,
  initializeDatabase,
  StoneledgerDatabase,
} from '../database';
import { recordAuditEvent } from '../audit';
import { runDatabaseIntegrityCheck } from '../integrity';
import {
  getNextDocumentNumber,
  peekNextDocumentNumber,
  updateDocumentSequenceFormat,
} from '../sequences';
import { ALL_TABLE_NAMES } from '../types';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_test_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

describe('StoneledgerDatabase (Bundles 1–6)', () => {
  it('provisions all 38 required IndexedDB tables and default settings', async () => {
    expect(ALL_TABLE_NAMES).toHaveLength(38);
    for (const tableName of ALL_TABLE_NAMES) {
      expect(testDb.table(tableName)).toBeDefined();
    }

    const settings = await testDb.settings.get('app_settings');
    expect(settings).toBeDefined();
    expect(settings?.defaultQuantityUnit).toBe('MT');
    expect(settings?.defaultTransactionModel).toBe('purchase_resale');

    const sequences = await testDb.documentSequences.toArray();
    expect(sequences.length).toBe(17);

    const finSettings = await testDb.financialSettings.get('financial_settings');
    expect(finSettings).toBeDefined();
  });

  it('allocates atomic consecutive document numbers scoped by financial year', async () => {
    const peek1 = await peekNextDocumentNumber('sales_invoice', '2026-27', testDb);
    expect(peek1).toBe('SL-INV/2026-27/0001');

    const first = await getNextDocumentNumber('sales_invoice', '2026-27', testDb);
    const second = await getNextDocumentNumber('sales_invoice', '2026-27', testDb);
    const nextFy = await getNextDocumentNumber('sales_invoice', '2027-28', testDb);

    expect(first.number).toBe('SL-INV/2026-27/0001');
    expect(second.number).toBe('SL-INV/2026-27/0002');
    expect(nextFy.number).toBe('SL-INV/2027-28/0001');

    // Parallel allocation must never produce duplicates
    const batch = await Promise.all([
      getNextDocumentNumber('sales_invoice', '2026-27', testDb),
      getNextDocumentNumber('sales_invoice', '2026-27', testDb),
      getNextDocumentNumber('sales_invoice', '2026-27', testDb),
    ]);
    const unique = new Set(batch.map((b) => b.number));
    expect(unique.size).toBe(3);
  });

  it('updates sequence format without rewinding counter', async () => {
    await getNextDocumentNumber('purchase_order', '2026-27', testDb);
    await getNextDocumentNumber('purchase_order', '2026-27', testDb);

    await updateDocumentSequenceFormat('purchase_order', '2026-27', {
      prefix: 'PO',
      padding: 5,
      includeFY: true,
      separator: '-',
    }, testDb);

    const next = await getNextDocumentNumber('purchase_order', '2026-27', testDb);
    expect(next.sequenceValue).toBe(3);
    expect(next.number).toBe('PO-2026-27-00003');
  });

  it('records append-only audit logs and runs database integrity checks', async () => {
    await recordAuditEvent(
      {
        entityType: 'settings',
        entityUid: 'app_settings',
        action: 'update',
        summary: 'Updated FY settings',
      },
      testDb
    );

    const logs = await testDb.auditLogs.toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0].summary).toBe('Updated FY settings');

    const healthyReport = await runDatabaseIntegrityCheck(testDb);
    expect(healthyReport.totalTables).toBe(38);
    expect(healthyReport.status).toBe('healthy');
    expect(healthyReport.warnings).toHaveLength(0);

    // Insert an orphan sales invoice to verify integrity check detects broken links
    await testDb.salesInvoices.add({
      uid: createUid('sinv'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      invoiceNumber: 'SL-INV/2026-27/9999',
      financialYear: '2026-27',
      invoiceDate: '2026-12-25',
      documentKind: 'tax_invoice',
      transactionModel: 'purchase_resale',
      dispatchUids: [],
      businessSnapshot: {
        legalName: 'Test Biz',
        tradeName: 'Test Biz',
        gstin: '',
        pan: '',
        address: { line1: 'Line 1', city: 'City', state: 'Andhra Pradesh', stateCode: '37', pinCode: '500001' },
        mobile: '',
        email: '',
        bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
        authorizedSignatory: '',
      },
      customerUid: 'missing_cust_uid',
      billToSnapshot: {
        uid: 'missing_cust_uid',
        legalName: 'Missing Farm',
        gstin: '',
        address: { line1: 'Line 1', city: 'City', state: 'Andhra Pradesh', stateCode: '37', pinCode: '500001' },
      },
      shipToSnapshot: {
        uid: 'missing_cust_uid',
        legalName: 'Missing Farm',
        gstin: '',
        address: { line1: 'Line 1', city: 'City', state: 'Andhra Pradesh', stateCode: '37', pinCode: '500001' },
      },
      placeOfSupplyStateCode: '37',
      isInterState: false,
      reverseCharge: false,
      items: [],
      taxableValue: 0,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 0,
      receivedAmount: 0,
      balanceDue: 0,
      status: 'draft',
      notes: '',
    });

    const flaggedReport = await runDatabaseIntegrityCheck(testDb);
    expect(flaggedReport.status).toBe('attention');
    expect(flaggedReport.warnings.length).toBeGreaterThan(0);
  });

  it('migrates v4 database cleanly to v5 preserving existing records and populating safe defaults', async () => {
    const Dexie = (await import('dexie')).default;
    const migName = `stoneledger_v4_mig_${Date.now()}_${Math.random()}`;
    const v4Db = new Dexie(migName);
    v4Db.version(4).stores({
      businessProfiles: '++id, &uid, gstin, isActive, version, updatedAt',
      customers: '++id, &uid, legalName, tradeName, gstin, mobile, isActive, updatedAt',
      suppliers: '++id, &uid, factoryName, legalName, gstin, phone, isActive, updatedAt',
      products: '++id, &uid, name, limestoneVariety, hsnCode, isActive, updatedAt',
      purchaseOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, supplierUid, linkedSalesOrderUid, status, paymentStatus, updatedAt',
      salesOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, customerUid, billingPartyUid, shipToPartyUid, linkedPurchaseOrderUid, status, paymentStatus, updatedAt',
      orderFulfillments:
        '++id, &uid, &idempotencyKey, orderType, orderUid, orderNumber, eventType, eventDate, referenceNumber',
      purchaseInvoices:
        '++id, &uid, &invoiceNumber, supplierInvoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, hasMismatch, updatedAt',
      salesInvoices:
        '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, originalInvoiceUid, sourceProformaUid, customerUid, salesOrderUid, status, updatedAt',
      documentSnapshots:
        '++id, &uid, documentType, documentUid, documentNumber, financialYear, sealedAt',
      documentSequenceHistory:
        '++id, &uid, sequenceKey, documentType, financialYear, sequenceValue, documentNumber, entityUid, event, timestamp',
      documentRelations:
        '++id, &uid, sourceType, sourceUid, targetType, targetUid, relationType, createdAt',
      transporters: '++id, &uid, name, gstin, transporterId, isActive',
      vehicles: '++id, &uid, &registrationNumber, transporterUid, isActive',
      drivers: '++id, &uid, name, mobile, isActive',
      trips:
        '++id, &uid, &tripNumber, financialYear, loadingDate, vehicleUid, driverUid, transporterUid, purchaseOrderUid, salesOrderUid, status',
      dispatches:
        '++id, &uid, &challanNumber, financialYear, dispatchDate, salesOrderUid, salesInvoiceUid, tripUid, status',
      weighments: '++id, &uid, slipNumber, weighmentDate, tripUid, dispatchUid, vehicleNumber',
      ewayBills:
        '++id, &uid, &localRefNumber, financialYear, sourceType, sourceUid, status, docNumber, docDate, portalEwbNumber',
      ewayBillEvents: '++id, &uid, ewayBillUid, eventType, createdAt',
      payments:
        '++id, &uid, &referenceNumber, financialYear, direction, partyType, partyUid, paymentDate',
      expenses:
        '++id, &uid, &expenseNumber, financialYear, expenseDate, category, linkedTripUid, linkedPurchaseOrderUid, linkedSalesOrderUid, linkedInvoiceUid',
      receipts: '++id, &uid, &receiptNumber, financialYear, paymentUid, customerUid, receiptDate',
      documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
      auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
      settings: '&key',
    });

    await v4Db.open();
    const now = new Date().toISOString();
    await v4Db.table('trips').add({
      uid: 'trp_v4_1',
      createdAt: now,
      updatedAt: now,
      tripNumber: 'SL-TRP/2026-27/0001',
      financialYear: '2026-27',
      loadingDate: '2026-10-01',
      transactionModel: 'purchase_resale',
      vehicleNumberSnapshot: 'AP09AB1234',
      loadingWeightMT: 25,
      emptyWeightMT: 10,
      grossWeightMT: 35,
      netWeightMT: 25,
      freightAmount: 18000,
      loadingExpenses: 500,
      unloadingExpenses: 500,
      otherExpenses: 0,
      totalTripExpenses: 19000,
      status: 'in_transit',
      notes: 'Legacy v4 trip',
    });
    await v4Db.table('weighments').add({
      uid: 'wgh_v4_1',
      createdAt: now,
      updatedAt: now,
      slipNumber: 'WB-OLD-01',
      weighmentDate: '2026-10-01',
      tripUid: 'trp_v4_1',
      vehicleNumber: 'AP09AB1234',
      weighbridgeName: 'Highway Bridge',
      emptyWeightMT: 10,
      grossWeightMT: 35,
      netWeightMT: 25,
      notes: '',
    });
    await v4Db.table('ewayBills').add({
      uid: 'ewb_v4_1',
      createdAt: now,
      updatedAt: now,
      localRefNumber: 'SL-EWB/2026-27/0001',
      financialYear: '2026-27',
      schemaVersion: '1.0.1121',
      sourceType: 'standalone',
      status: 'local_draft',
      supplyType: 'O',
      subSupplyType: '1',
      docType: 'INV',
      docNumber: 'INV-100',
      docDate: '2026-10-01',
      fromGstin: '37AABCU9603R1ZM',
      fromTradeName: 'Supplier',
      fromAddress: { line1: 'L1', city: 'Kurnool', state: 'Andhra Pradesh', stateCode: '37', pinCode: '518001' },
      toGstin: 'URP',
      toTradeName: 'Farm',
      toAddress: { line1: 'L2', city: 'Anantapur', state: 'Andhra Pradesh', stateCode: '37', pinCode: '515001' },
      hsnCode: '2521',
      productName: 'Limestone Powder',
      quantity: 25,
      unit: 'MT',
      taxableValue: 60000,
      cgstAmount: 1500,
      sgstAmount: 1500,
      igstAmount: 0,
      cessAmount: 0,
      otherValue: 0,
      totalInvoiceValue: 63000,
      transMode: '1',
      transDistanceKm: 120,
      transporterId: '',
      transporterName: '',
      vehicleNumber: 'AP09AB1234',
      vehicleType: 'R',
      transDocNumber: '',
      transDocDate: '2026-10-01',
      validationErrors: [],
      notes: '',
    });
    v4Db.close();

    const upgradedDb = new StoneledgerDatabase(migName);
    await upgradedDb.open();

    const trip = await upgradedDb.trips.where('uid').equals('trp_v4_1').first();
    expect(trip).toBeDefined();
    expect(trip?.unit).toBe('MT');
    expect(trip?.estimatedFreight).toBe(18000);
    expect(trip?.waitingCharges).toBe(0);
    expect(trip?.statusHistory?.length).toBe(1);

    const wgh = await upgradedDb.weighments.where('uid').equals('wgh_v4_1').first();
    expect(wgh).toBeDefined();
    expect(wgh?.weighmentType).toBe('loading');
    expect(wgh?.isManualNetWeight).toBe(false);
    expect(wgh?.isEstimated).toBe(false);

    const ewb = await upgradedDb.ewayBills.where('uid').equals('ewb_v4_1').first();
    expect(ewb).toBeDefined();
    expect(ewb?.partBHistory).toEqual([]);
    expect(ewb?.exportCount).toBe(0);
    expect(ewb?.items).toHaveLength(1);
    expect(ewb?.items?.[0]?.hsnCode).toBe('2521');
    expect(ewb?.items?.[0]?.cgstRate).toBeCloseTo(2.5, 2);

    // New v5 tables exist and are empty
    expect(await upgradedDb.lorryHires.count()).toBe(0);
    expect(await upgradedDb.deliveryChallans.count()).toBe(0);
    expect(await upgradedDb.ewayBillExports.count()).toBe(0);
    expect(await upgradedDb.ewayBillResponses.count()).toBe(0);

    await upgradedDb.delete();
  });

  it('migrates v5 database cleanly to v6 with non-destructive defaults and zero fabricated opening balances', async () => {
    const Dexie = (await import('dexie')).default;
    const migName = `stoneledger_v5_mig_${Date.now()}_${Math.random()}`;
    const v5Db = new Dexie(migName);
    v5Db.version(5).stores({
      businessProfiles: '++id, &uid, gstin, version, updatedAt',
      customers: '++id, &uid, legalName, tradeName, gstin, mobile, updatedAt',
      suppliers: '++id, &uid, factoryName, legalName, gstin, phone, updatedAt',
      products: '++id, &uid, name, limestoneVariety, hsnCode, updatedAt',
      purchaseOrders: '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, supplierUid, linkedSalesOrderUid, status, paymentStatus, updatedAt',
      salesOrders: '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, customerUid, billingPartyUid, shipToPartyUid, linkedPurchaseOrderUid, status, paymentStatus, updatedAt',
      orderFulfillments: '++id, &uid, &idempotencyKey, orderType, orderUid, orderNumber, eventType, eventDate, referenceNumber',
      purchaseInvoices: '++id, &uid, &invoiceNumber, supplierInvoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
      salesInvoices: '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, originalInvoiceUid, sourceProformaUid, customerUid, salesOrderUid, status, updatedAt',
      documentSnapshots: '++id, &uid, documentType, documentUid, documentNumber, financialYear, sealedAt',
      documentSequenceHistory: '++id, &uid, sequenceKey, documentType, financialYear, sequenceValue, documentNumber, entityUid, event, timestamp',
      documentRelations: '++id, &uid, sourceType, sourceUid, targetType, targetUid, relationType, createdAt',
      transporters: '++id, &uid, name, gstin, transporterId, updatedAt',
      vehicles: '++id, &uid, &registrationNumber, transporterUid, updatedAt',
      drivers: '++id, &uid, name, mobile, updatedAt',
      trips: '++id, &uid, &tripNumber, financialYear, loadingDate, vehicleUid, driverUid, transporterUid, purchaseOrderUid, salesOrderUid, status, updatedAt',
      lorryHires: '++id, &uid, &voucherNumber, financialYear, hireDate, tripUid, transporterUid, vehicleUid, status, paymentStatus',
      dispatches: '++id, &uid, &challanNumber, financialYear, dispatchDate, salesOrderUid, salesInvoiceUid, tripUid, status',
      deliveryChallans: '++id, &uid, &challanNumber, financialYear, challanDate, tripUid, dispatchUid, salesOrderUid, salesInvoiceUid, status',
      weighments: '++id, &uid, slipNumber, weighmentDate, tripUid, dispatchUid, vehicleNumber, weighmentType',
      ewayBills: '++id, &uid, &localRefNumber, financialYear, sourceType, sourceUid, status, docNumber, docDate, portalEwbNumber',
      ewayBillEvents: '++id, &uid, ewayBillUid, eventType, createdAt',
      ewayBillExports: '++id, &uid, exportRef, schemaVersion, exportedAt',
      ewayBillResponses: '++id, &uid, ewayBillUid, portalEwbNumber, importedAt',
      payments: '++id, &uid, &referenceNumber, financialYear, direction, partyType, partyUid, paymentDate',
      expenses: '++id, &uid, &expenseNumber, financialYear, expenseDate, category, linkedTripUid, linkedPurchaseOrderUid, linkedSalesOrderUid, linkedInvoiceUid',
      receipts: '++id, &uid, &receiptNumber, financialYear, paymentUid, customerUid, receiptDate',
      documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
      auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
      settings: '&key',
    });

    await v5Db.open();
    const now = new Date().toISOString();
    await v5Db.table('payments').add({
      uid: 'pay_v5_1',
      createdAt: now,
      updatedAt: now,
      referenceNumber: 'SL-RCPT/2026-27/0001',
      financialYear: '2026-27',
      direction: 'received_from_customer',
      partyType: 'customer',
      partyUid: 'cust_1',
      partyNameSnapshot: 'Legacy Farm',
      paymentDate: '2026-08-01',
      mode: 'upi',
      amount: 25000,
      allocations: [],
      notes: 'Legacy v5 receipt',
    });
    await v5Db.table('expenses').add({
      uid: 'exp_v5_1',
      createdAt: now,
      updatedAt: now,
      expenseNumber: 'SL-EXP/2026-27/0001',
      financialYear: '2026-27',
      expenseDate: '2026-08-02',
      category: 'loading',
      description: 'Legacy loading charge',
      amount: 1500,
      paymentMode: 'cash',
      paidTo: 'Quarry Labour',
      notes: '',
    });
    await v5Db.table('receipts').add({
      uid: 'rcpt_v5_1',
      createdAt: now,
      updatedAt: now,
      receiptNumber: 'SL-RCPT/2026-27/0001',
      financialYear: '2026-27',
      paymentUid: 'pay_v5_1',
      customerUid: 'cust_1',
      customerNameSnapshot: 'Legacy Farm',
      receiptDate: '2026-08-01',
      amount: 25000,
      mode: 'upi',
      referenceNumber: 'UPI123',
      businessSnapshot: {
        legalName: 'Biz',
        tradeName: 'Biz',
        gstin: '',
        pan: '',
        address: { line1: '', city: '', state: '', stateCode: '', pinCode: '' },
        mobile: '',
        email: '',
        bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
        authorizedSignatory: '',
      },
      notes: '',
    });
    v5Db.close();

    const upgradedDb = new StoneledgerDatabase(migName);
    await initializeDatabase(upgradedDb);

    const pay = await upgradedDb.payments.where('uid').equals('pay_v5_1').first();
    expect(pay).toBeDefined();
    expect(pay?.status).toBe('posted');
    expect(pay?.unallocatedAmount).toBe(25000);
    expect(pay?.paymentType).toBe('customer_receipt');

    const exp = await upgradedDb.expenses.where('uid').equals('exp_v5_1').first();
    expect(exp).toBeDefined();
    expect(exp?.status).toBe('posted');
    expect(exp?.amountBeforeGst).toBe(1500);
    expect(exp?.gstAmount).toBe(0);
    expect(exp?.paidAmount).toBe(1500);
    expect(exp?.sourceType).toBe('manual');

    const rcpt = await upgradedDb.receipts.where('uid').equals('rcpt_v5_1').first();
    expect(rcpt).toBeDefined();
    expect(rcpt?.status).toBe('issued');

    // Never fabricate opening balances during migration
    expect(await upgradedDb.openingBalances.count()).toBe(0);
    expect(await upgradedDb.paymentAllocations.count()).toBe(0);
    expect(await upgradedDb.advances.count()).toBe(0);
    expect(await upgradedDb.financialSettings.get('financial_settings')).toBeDefined();

    await upgradedDb.delete();
  });
});
