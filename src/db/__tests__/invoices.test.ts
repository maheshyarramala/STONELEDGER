import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase, StoneledgerDatabase } from '../database';
import { saveBusinessProfile, saveCustomer, saveProduct, saveSupplier } from '../masters';
import { changeSalesOrderStatus, savePurchaseOrder, saveSalesOrder } from '../orders';
import {
  cancelSalesDocument,
  convertProformaToTaxInvoiceDraft,
  deleteSalesDocumentDraft,
  finalizeAdjustmentNote,
  finalizePurchaseInvoice,
  finalizeSalesInvoice,
  issueProformaInvoice,
  saveAdjustmentNoteDraft,
  savePurchaseInvoiceDraft,
  saveSalesInvoiceDraft,
} from '../invoices';
import { runDatabaseIntegrityCheck } from '../integrity';
import {
  generatePurchaseInvoiceRecordPdf,
  generateSalesDocumentPdf,
} from '@/src/lib/pdf/invoicePdf';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_b4_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

async function seedMasters() {
  const biz = await saveBusinessProfile(
    {
      legalName: 'StoneLedger Minerals Pvt Ltd',
      tradeName: 'StoneLedger Minerals',
      gstRegistrationType: 'regular',
      gstin: '37AABCS1429B1Z5',
      pan: 'AABCS1429B',
      address: {
        line1: 'Industrial Estate Plot 4',
        city: 'Kurnool',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '518001',
      },
      mobile: '9876543210',
      email: 'billing@stoneledger.example',
      bankDetails: {
        bankName: 'State Bank of India',
        accountNumber: '12345678901',
        ifsc: 'SBIN0001234',
        branch: 'Kurnool Main',
      },
      authorizedSignatory: 'Mahesh Babu',
      activeFinancialYear: '2026-27',
      defaultPlaceOfSupplyRule: 'delivery_location',
      invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    },
    testDb
  );

  const cust = await saveCustomer(
    {
      legalName: 'Kaveri Poultry Farms',
      tradeName: 'Kaveri Farms',
      gstin: '37AABCK1234F1Z2',
      contactPerson: 'Ravi',
      mobile: '9876500001',
      email: '',
      billingAddress: {
        line1: 'Farm Road 12',
        city: 'Vijayawada',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '520001',
      },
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
      factoryName: 'Deccan Limestone Works',
      legalName: 'Deccan Limestone Works Pvt Ltd',
      gstin: '37AABCD1234E1Z9',
      contactPerson: 'Suresh',
      phone: '9876500002',
      email: '',
      address: {
        line1: 'Quarry Sector 3',
        city: 'Kadapa',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '516001',
      },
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
      name: 'Fine Limestone Powder (Mesh 200)',
      limestoneVariety: 'Calcined',
      description: 'Poultry feed grade calcium carbonate rich limestone powder for layer farms.',
      hsnCode: '252100',
      unit: 'MT',
      gstRatePercent: 5,
      gstRateVerified: true,
      purchaseRate: 1800,
      sellingRate: 2400,
      isActive: true,
    },
    testDb
  );

  return { biz, cust, sup, prod };
}

describe('Bundle 4 — GST Invoices, Proformas, Purchase Bills, Notes & Migration', () => {
  it('migrates cleanly from v3 to v4 preserving existing masters, orders, and audit logs', async () => {
    const migName = `stoneledger_v3_mig_${Date.now()}_${Math.random()}`;
    const v3 = new Dexie(migName);
    v3.version(3).stores({
      businessProfiles: '++id, &uid, gstin, isActive, version, updatedAt',
      customers: '++id, &uid, legalName, tradeName, gstin, mobile, isActive, updatedAt',
      suppliers: '++id, &uid, factoryName, legalName, gstin, phone, isActive, updatedAt',
      products: '++id, &uid, name, limestoneVariety, hsnCode, isActive, updatedAt',
      purchaseOrders: '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, supplierUid, linkedSalesOrderUid, status, paymentStatus, updatedAt',
      salesOrders: '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, customerUid, billingPartyUid, shipToPartyUid, linkedPurchaseOrderUid, status, paymentStatus, updatedAt',
      orderFulfillments: '++id, &uid, &idempotencyKey, orderType, orderUid, orderNumber, eventType, eventDate, referenceNumber',
      purchaseInvoices: '++id, &uid, &invoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
      salesInvoices: '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, customerUid, salesOrderUid, status, updatedAt',
      transporters: '++id, &uid, name, gstin, transporterId, isActive',
      vehicles: '++id, &uid, &registrationNumber, transporterUid, isActive',
      drivers: '++id, &uid, name, mobile, isActive',
      trips: '++id, &uid, &tripNumber, financialYear, loadingDate, vehicleUid, driverUid, transporterUid, purchaseOrderUid, salesOrderUid, status',
      dispatches: '++id, &uid, &challanNumber, financialYear, dispatchDate, salesOrderUid, salesInvoiceUid, tripUid, status',
      weighments: '++id, &uid, slipNumber, weighmentDate, tripUid, dispatchUid, vehicleNumber',
      ewayBills: '++id, &uid, &localRefNumber, financialYear, sourceType, sourceUid, status, docNumber, docDate, portalEwbNumber',
      ewayBillEvents: '++id, &uid, ewayBillUid, eventType, createdAt',
      payments: '++id, &uid, &referenceNumber, financialYear, direction, partyType, partyUid, paymentDate',
      expenses: '++id, &uid, &expenseNumber, financialYear, expenseDate, category, linkedTripUid, linkedPurchaseOrderUid, linkedSalesOrderUid, linkedInvoiceUid',
      receipts: '++id, &uid, &receiptNumber, financialYear, paymentUid, customerUid, receiptDate',
      documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
      auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
      settings: '&key',
    });
    await v3.open();
    await v3.table('purchaseOrders').add({
      uid: 'po_legacy_v3',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
      orderNumber: 'SL-PO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-04-01',
      transactionModel: 'purchase_resale',
      supplierUid: 'sup_legacy',
      supplierNameSnapshot: 'Legacy Quarry',
      items: [],
      totalQuantity: 50,
      receivedQuantity: 0,
      remainingQuantity: 50,
      subtotal: 90000,
      discountTotal: 0,
      taxableValue: 90000,
      cgstTotal: 2250,
      sgstTotal: 2250,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 94500,
      status: 'confirmed',
      paymentStatus: 'unpaid',
      notes: 'Legacy PO',
    });
    await v3.table('salesInvoices').add({
      uid: 'si_legacy_v3',
      createdAt: '2026-04-02T00:00:00.000Z',
      updatedAt: '2026-04-02T00:00:00.000Z',
      invoiceNumber: 'SL-INV/2026-27/0001',
      financialYear: '2026-27',
      invoiceDate: '2026-04-02',
      documentKind: 'tax_invoice',
      transactionModel: 'purchase_resale',
      dispatchUids: [],
      businessSnapshot: {
        legalName: 'Legacy Biz',
        tradeName: 'Legacy Biz',
        gstin: '',
        pan: '',
        address: { line1: 'A', city: 'B', state: 'AP', stateCode: '37', pinCode: '500001' },
        mobile: '',
        email: '',
        bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
        authorizedSignatory: '',
      },
      customerUid: 'cust_legacy',
      billToSnapshot: {
        uid: 'cust_legacy',
        legalName: 'Legacy Farm',
        gstin: '',
        address: { line1: 'A', city: 'B', state: 'AP', stateCode: '37', pinCode: '500001' },
      },
      shipToSnapshot: {
        uid: 'cust_legacy',
        legalName: 'Legacy Farm',
        gstin: '',
        address: { line1: 'A', city: 'B', state: 'AP', stateCode: '37', pinCode: '500001' },
      },
      placeOfSupplyStateCode: '37',
      isInterState: false,
      reverseCharge: false,
      items: [],
      taxableValue: 50000,
      cgstTotal: 1250,
      sgstTotal: 1250,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 52500,
      receivedAmount: 0,
      balanceDue: 52500,
      status: 'finalized',
      notes: '',
    });
    v3.close();

    const v4 = new StoneledgerDatabase(migName);
    await initializeDatabase(v4);
    const legacyPo = await v4.purchaseOrders.where('uid').equals('po_legacy_v3').first();
    const legacySi = await v4.salesInvoices.where('uid').equals('si_legacy_v3').first();
    expect(legacyPo?.orderNumber).toBe('SL-PO/2026-27/0001');
    expect(legacySi?.supplyType).toBe('intra_state');
    expect(legacySi?.isImmutable).toBe(true);
    expect(legacySi?.taxTotal).toBe(2500);
    expect(v4.documentSnapshots).toBeDefined();
    expect(v4.documentSequenceHistory).toBeDefined();
    expect(v4.documentRelations).toBeDefined();
    await v4.delete();
  });

  it('keeps draft numbers separate, enforces partial SO invoicing, locks immutable snapshots, and preserves cancelled numbers', async () => {
    const { cust, prod } = await seedMasters();

    const so = await saveSalesOrder(
      {
        orderDate: '2026-04-10',
        transactionModel: 'purchase_resale',
        customerUid: cust.uid,
        lines: [
          {
            id: 'sol_1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 100,
            rate: 2400,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    await changeSalesOrderStatus(so.id!, 'confirmed', undefined, testDb);

    // 1. Draft does NOT consume final tax-invoice sequence
    const draft1 = await saveSalesInvoiceDraft(
      {
        documentKind: 'tax_invoice',
        invoiceDate: '2026-04-12',
        transactionModel: 'purchase_resale',
        salesOrderUid: so.uid,
        customerUid: cust.uid,
        placeOfSupplyStateCode: '37',
        lines: [
          {
            id: 'dl1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            sourceOrderLineId: 'sol_1',
            quantity: 60,
            rate: 2400,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    expect(draft1.invoiceNumber.startsWith('DRAFT-TI-')).toBe(true);
    const seqBefore = await testDb.documentSequences.where('key').equals('sales_invoice::2026-27').first();
    expect(seqBefore?.currentValue).toBe(0);

    // 2. Finalizing allocates SL-INV/2026-27/0001 and seals immutable snapshot
    const inv1 = await finalizeSalesInvoice(draft1.id!, testDb);
    expect(inv1.invoiceNumber).toBe('SL-INV/2026-27/0001');
    expect(inv1.isImmutable).toBe(true);
    expect(inv1.balanceDue).toBe(inv1.totalAmount);

    const snaps = await testDb.documentSnapshots.where('documentUid').equals(inv1.uid).toArray();
    expect(snaps).toHaveLength(1);

    // 3. Master profile edit must NOT alter finalized snapshot
    await saveBusinessProfile(
      {
        legalName: 'Renamed Business Corp',
        tradeName: 'Renamed Corp',
        gstRegistrationType: 'regular',
        gstin: '37AABCS1429B1Z5',
        pan: 'AABCS1429B',
        address: {
          line1: 'New Road 99',
          city: 'Guntur',
          state: 'Andhra Pradesh',
          stateCode: '37',
          pinCode: '522001',
        },
        mobile: '9876543210',
        email: '',
        bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
        authorizedSignatory: 'New Signatory',
        activeFinancialYear: '2026-27',
        defaultPlaceOfSupplyRule: 'delivery_location',
        invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
      },
      testDb
    );
    const reloadedInv1 = await testDb.salesInvoices.get(inv1.id!);
    expect(reloadedInv1?.businessSnapshot.legalName).toBe('StoneLedger Minerals Pvt Ltd');

    // 4. Over-invoicing beyond remaining 40 MT is blocked
    await expect(
      saveSalesInvoiceDraft(
        {
          documentKind: 'tax_invoice',
          invoiceDate: '2026-04-14',
          transactionModel: 'purchase_resale',
          salesOrderUid: so.uid,
          customerUid: cust.uid,
          placeOfSupplyStateCode: '37',
          lines: [
            {
              id: 'dl_over',
              productUid: prod.uid,
              productName: prod.name,
              hsnCode: prod.hsnCode,
              unit: 'MT',
              sourceOrderLineId: 'sol_1',
              quantity: 50,
              rate: 2400,
              gstRatePercent: 5,
            },
          ],
        },
        testDb
      )
    ).rejects.toThrow(/exceeds eligible remaining/);

    // 5. Finalized invoice cannot be deleted; cancelling preserves its number forever
    await expect(deleteSalesDocumentDraft(inv1.id!, testDb)).rejects.toThrow(/Cannot delete/);
    const cancelled = await cancelSalesDocument(inv1.id!, 'Issued in error for testing', testDb);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.invoiceNumber).toBe('SL-INV/2026-27/0001');

    // Next invoice gets 0002 (never reuses 0001)
    const draft2 = await saveSalesInvoiceDraft(
      {
        documentKind: 'tax_invoice',
        invoiceDate: '2026-04-15',
        transactionModel: 'purchase_resale',
        customerUid: cust.uid,
        placeOfSupplyStateCode: '37',
        lines: [
          {
            id: 'dl2',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 10,
            rate: 2400,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    const inv2 = await finalizeSalesInvoice(draft2.id!, testDb);
    expect(inv2.invoiceNumber).toBe('SL-INV/2026-27/0002');
  });

  it('handles proforma separation & conversion, purchase mismatch acknowledgement, and credit/debit notes', async () => {
    const { biz, cust, sup, prod } = await seedMasters();

    // Proforma uses SL-PRO and never consumes SL-INV
    const proforma = await saveSalesInvoiceDraft(
      {
        documentKind: 'proforma_invoice',
        invoiceDate: '2026-04-10',
        transactionModel: 'purchase_resale',
        customerUid: cust.uid,
        placeOfSupplyStateCode: '37',
        lines: [
          {
            id: 'pl1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 15,
            rate: 2400,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    expect(proforma.invoiceNumber).toBe('SL-PRO/2026-27/0001');
    expect(proforma.balanceDue).toBe(0);

    const issuedProforma = await issueProformaInvoice(proforma.id!, testDb);
    expect(issuedProforma.status).toBe('issued');
    expect(issuedProforma.balanceDue).toBe(0);

    // Tax invoice sequence still at 0!
    const tiSeq = await testDb.documentSequences.where('key').equals('sales_invoice::2026-27').first();
    expect(tiSeq?.currentValue).toBe(0);

    const { proforma: convertedPro, taxInvoiceDraft } = await convertProformaToTaxInvoiceDraft(
      issuedProforma.uid,
      { invoiceDate: '2026-04-11' },
      testDb
    );
    expect(convertedPro.status).toBe('converted');
    expect(taxInvoiceDraft.sourceProformaUid).toBe(proforma.uid);

    // Duplicate conversion blocked
    await expect(convertProformaToTaxInvoiceDraft(issuedProforma.uid, undefined, testDb)).rejects.toThrow(/already converted/);

    const finalizedInv = await finalizeSalesInvoice(taxInvoiceDraft.id!, testDb);
    expect(finalizedInv.invoiceNumber).toBe('SL-INV/2026-27/0001');

    // Credit Note linked to finalized invoice (partial)
    const cnDraft = await saveAdjustmentNoteDraft(
      {
        documentKind: 'credit_note',
        originalInvoiceUid: finalizedInv.uid,
        invoiceDate: '2026-04-13',
        adjustmentType: 'partial',
        adjustmentReason: 'Shortage of 2 MT at delivery weighbridge',
        lines: [
          {
            id: 'cnl1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 2,
            rate: 2400,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    const cnFinal = await finalizeAdjustmentNote(cnDraft.id!, testDb);
    expect(cnFinal.invoiceNumber).toBe('SL-CN/2026-27/0001');

    // Original invoice remains untouched
    const originalAfter = await testDb.salesInvoices.get(finalizedInv.id!);
    expect(originalAfter?.totalAmount).toBe(finalizedInv.totalAmount);

    // Credit exceeding original invoice value is blocked
    await expect(
      saveAdjustmentNoteDraft(
        {
          documentKind: 'credit_note',
          originalInvoiceUid: finalizedInv.uid,
          invoiceDate: '2026-04-14',
          adjustmentType: 'full',
          adjustmentReason: 'Excess credit attempt',
          lines: [
            {
              id: 'cnl_bad',
              productUid: prod.uid,
              productName: prod.name,
              hsnCode: prod.hsnCode,
              unit: 'MT',
              quantity: 20,
              rate: 2400,
              gstRatePercent: 5,
            },
          ],
        },
        testDb
      )
    ).rejects.toThrow(/exceeds original invoice value/);

    // Debit Note
    const dnDraft = await saveAdjustmentNoteDraft(
      {
        documentKind: 'debit_note',
        originalInvoiceUid: finalizedInv.uid,
        invoiceDate: '2026-04-15',
        adjustmentType: 'partial',
        adjustmentReason: 'Additional price differential agreed',
        lines: [
          {
            id: 'dnl1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 1,
            rate: 500,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    const dnFinal = await finalizeAdjustmentNote(dnDraft.id!, testDb);
    expect(dnFinal.invoiceNumber).toBe('SL-DN/2026-27/0001');

    // Purchase Invoice Record with PO mismatch detection & acknowledgement
    const po = await savePurchaseOrder(
      {
        orderDate: '2026-04-08',
        transactionModel: 'purchase_resale',
        supplierUid: sup.uid,
        lines: [
          {
            id: 'pol1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            quantity: 20,
            rate: 1800,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );

    const pi = await savePurchaseInvoiceDraft(
      {
        supplierInvoiceNumber: 'MILL/26-27/88',
        supplierInvoiceDate: '2026-04-10',
        invoiceDate: '2026-04-10',
        transactionModel: 'purchase_resale',
        purchaseOrderUid: po.uid,
        supplierUid: sup.uid,
        placeOfSupplyStateCode: '37',
        lines: [
          {
            id: 'pil1',
            productUid: prod.uid,
            productName: prod.name,
            hsnCode: prod.hsnCode,
            unit: 'MT',
            sourceOrderLineId: 'pol1',
            quantity: 20,
            rate: 1850, // Rs.50/MT higher than PO!
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );
    expect(pi.invoiceNumber).toBe('SL-PI/2026-27/0001');
    expect(pi.hasMismatch).toBe(true);
    await expect(finalizePurchaseInvoice(pi.id!, { acknowledgeMismatch: false }, testDb)).rejects.toThrow(/mismatch/);
    const piFinal = await finalizePurchaseInvoice(
      pi.id!,
      { acknowledgeMismatch: true, mismatchNote: 'Approved revised quarry rate' },
      testDb
    );
    expect(piFinal.status).toBe('finalized');
    expect(piFinal.mismatchAcknowledged).toBe(true);

    // Database integrity check stays healthy across all 38 tables
    const report = await runDatabaseIntegrityCheck(testDb);
    expect(report.totalTables).toBe(38);
    expect(report.status).toBe('healthy');

    // PDF generation (including multi-page verification)
    const tiPdf = await generateSalesDocumentPdf(finalizedInv, biz);
    const proPdf = await generateSalesDocumentPdf(convertedPro, biz);
    const cnPdf = await generateSalesDocumentPdf(cnFinal, biz);
    const dnPdf = await generateSalesDocumentPdf(dnFinal, biz);
    const piPdf = await generatePurchaseInvoiceRecordPdf(piFinal, biz);
    expect(tiPdf.byteLength).toBeGreaterThan(1000);
    expect(proPdf.byteLength).toBeGreaterThan(1000);
    expect(cnPdf.byteLength).toBeGreaterThan(1000);
    expect(dnPdf.byteLength).toBeGreaterThan(1000);
    expect(piPdf.byteLength).toBeGreaterThan(1000);

    // Multi-page PDF with 35 long-description items
    const manyItems = Array.from({ length: 35 }, (_, idx) => ({
      ...finalizedInv.items[0],
      id: `mp_${idx}`,
      productName: `Calcined Limestone Poultry Feed Grade Lot #${idx + 1} with Extra Long Specification Text`,
      description: 'Fine pulverized high-calcium carbonate limestone grade suitable for automated poultry layer feed mills across Andhra Pradesh.',
    }));
    const multiPageBytes = await generateSalesDocumentPdf(
      { ...finalizedInv, items: manyItems },
      biz
    );
    const loadedPdf = await PDFDocument.load(multiPageBytes);
    expect(loadedPdf.getPageCount()).toBeGreaterThan(1);
  });
});
