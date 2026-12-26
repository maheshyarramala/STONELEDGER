import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase, StoneledgerDatabase } from '../database';
import { saveBusinessProfile, saveCustomer, saveProduct, saveSupplier } from '../masters';
import {
  changePurchaseOrderStatus,
  changeSalesOrderStatus,
  deletePurchaseOrder,
  deleteSalesOrder,
  recordPurchaseReceipt,
  recordSalesDelivery,
  savePurchaseOrder,
  saveSalesOrder,
} from '../orders';
import {
  generatePurchaseOrderPdf,
  generatePurchaseSummaryPdf,
  generateSalesOrderPdf,
  generateSalesSummaryPdf,
} from '@/src/lib/pdf/orderPdf';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_b3_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

async function seedMasters(db: StoneledgerDatabase) {
  const profile = await saveBusinessProfile(
    {
      legalName: 'Stoneledger Test Co',
      tradeName: 'Stoneledger Test Co',
      gstRegistrationType: 'regular',
      gstin: '37AABCU9603R1ZM',
      pan: 'AABCU9603R',
      address: {
        line1: 'Plot 1',
        city: 'Guntur',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '522001',
      },
      mobile: '9876543210',
      email: 'test@example.in',
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
      authorizedSignatory: 'Manager',
      activeFinancialYear: '2026-27',
      defaultPlaceOfSupplyRule: 'delivery_location',
      invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    },
    db
  );

  const supplier = await saveSupplier(
    {
      factoryName: 'Quarry Factory A',
      legalName: 'Quarry Factory A Pvt Ltd',
      gstin: '37AABCU9603R1ZM',
      contactPerson: 'Suresh',
      phone: '9876500001',
      email: '',
      address: {
        line1: 'Quarry Road',
        city: 'Piduguralla',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '522413',
      },
      locations: [],
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'cr',
      notes: '',
      isActive: true,
    },
    db
  );

  const buyer = await saveCustomer(
    {
      legalName: 'Poultry Farm A',
      tradeName: 'Poultry Farm A',
      gstin: '',
      contactPerson: 'Ramesh',
      mobile: '9876500002',
      email: '',
      billingAddress: {
        line1: 'HQ Road',
        city: 'Eluru',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '534001',
      },
      deliveryAddresses: [
        {
          id: 'site_1',
          label: 'Farm Shed 1',
          line1: 'Village Road',
          city: 'Nalgonda',
          state: 'Telangana',
          stateCode: '36',
          pinCode: '508001',
          isDefault: true,
        },
      ],
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'dr',
      notes: '',
      isActive: true,
    },
    db
  );

  const shipToCustomer = await saveCustomer(
    {
      legalName: 'Consignee Hatchery B',
      tradeName: 'Consignee Hatchery B',
      gstin: '',
      contactPerson: 'Kiran',
      mobile: '9876500003',
      email: '',
      billingAddress: {
        line1: 'Hatchery Lane',
        city: 'Warangal',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '506001',
      },
      deliveryAddresses: [],
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'dr',
      notes: '',
      isActive: true,
    },
    db
  );

  const product = await saveProduct(
    {
      name: 'Limestone Grit',
      limestoneVariety: '2-4 mm',
      description: 'Feed grade grit',
      hsnCode: '2521',
      unit: 'MT',
      gstRatePercent: 5,
      gstRateVerified: true,
      purchaseRate: 1000,
      sellingRate: 1400,
      isActive: true,
    },
    db
  );

  return { profile, supplier, buyer, shipToCustomer, product };
}

describe('Bundle 3 Orders, Partial Deliveries, Overrides, Migration & PDFs', () => {
  it('migrates v2 database to v3 preserving existing orders without data loss', async () => {
    const migName = `stoneledger_v2_v3_${Date.now()}_${Math.random()}`;
    const v2 = new Dexie(migName);
    v2.version(2).stores({
      businessProfiles: '++id, &uid, gstin, isActive, version, updatedAt',
      purchaseOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, supplierUid, status, paymentStatus, updatedAt',
      salesOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, customerUid, billingPartyUid, status, paymentStatus, updatedAt',
      settings: '&key',
      documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
      auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
    });
    await v2.open();
    await v2.table('purchaseOrders').add({
      uid: 'po_legacy',
      createdAt: '2026-04-02T00:00:00.000Z',
      updatedAt: '2026-04-02T00:00:00.000Z',
      orderNumber: 'SL-PO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-04-02',
      transactionModel: 'purchase_resale',
      supplierUid: 'sup_1',
      supplierNameSnapshot: 'Legacy Factory',
      items: [],
      totalQuantity: 50,
      receivedQuantity: 10,
      remainingQuantity: 40,
      subtotal: 50000,
      discountTotal: 0,
      taxableValue: 50000,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 50000,
      status: 'partially_fulfilled',
      paymentStatus: 'unpaid',
      notes: '',
    });
    v2.close();

    const v3 = new StoneledgerDatabase(migName);
    await initializeDatabase(v3);

    const migrated = await v3.purchaseOrders.where('uid').equals('po_legacy').first();
    expect(migrated).toBeDefined();
    expect(migrated?.totalQuantity).toBe(50);
    expect(migrated?.shortQuantity).toBe(0);
    expect(migrated?.cancelledQuantity).toBe(0);
    expect(v3.orderFulfillments).toBeDefined();

    await v3.delete();
  });

  it('handles full PO lifecycle with partial receipts, duplicate guard, and delete protection', async () => {
    const { profile, supplier, product } = await seedMasters(testDb);

    const po = await savePurchaseOrder(
      {
        orderDate: '2026-12-25',
        transactionModel: 'purchase_resale',
        supplierUid: supplier.uid,
        lines: [
          {
            id: 'line_po_1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 100,
            rate: 1050, // Overrides master rate 1000 without mutating product master
            masterRateSnapshot: 1000,
            gstRatePercent: 5,
          },
        ],
        status: 'draft',
      },
      testDb
    );

    expect(po.orderNumber).toBe('SL-PO/2026-27/0001');
    const savedProd = await testDb.products.where('uid').equals(product.uid).first();
    expect(savedProd?.purchaseRate).toBe(1000);

    await changePurchaseOrderStatus(po.id!, 'confirmed', undefined, testDb);

    // Partial receipt 1
    const r1 = await recordPurchaseReceipt(
      {
        orderUid: po.uid,
        idempotencyKey: 'idem_po_trip_1',
        eventDate: '2026-12-26',
        referenceNumber: 'WB-01',
        vehicleNumber: 'AP39AB1234',
        lineAllocations: [{ lineItemId: 'line_po_1', quantity: 40 }],
      },
      testDb
    );
    expect(r1.order.remainingQuantity).toBe(60);
    expect(r1.order.status).toBe('partially_fulfilled');

    // Duplicate receipt blocked
    await expect(
      recordPurchaseReceipt(
        {
          orderUid: po.uid,
          idempotencyKey: 'idem_po_trip_1',
          eventDate: '2026-12-26',
          referenceNumber: 'WB-01',
          vehicleNumber: 'AP39AB1234',
          lineAllocations: [{ lineItemId: 'line_po_1', quantity: 40 }],
        },
        testDb
      )
    ).rejects.toThrow(/Duplicate receipt blocked/);

    // Cannot delete confirmed/partially received PO
    await expect(deletePurchaseOrder(po.id!, testDb)).rejects.toThrow(/Cannot delete/);

    // Generate real PO & Summary PDFs
    const poPdf = await generatePurchaseOrderPdf(r1.order, profile);
    const poSummaryPdf = await generatePurchaseSummaryPdf([r1.order], profile);
    expect(poPdf.byteLength).toBeGreaterThan(500);
    expect(poSummaryPdf.byteLength).toBeGreaterThan(500);
  });

  it('tracks 100 MT SO -> 25 + 30 + 20 = 25 remaining, prevents over-delivery, supports override & audit', async () => {
    const { profile, buyer, shipToCustomer, product } = await seedMasters(testDb);

    const so = await saveSalesOrder(
      {
        orderDate: '2026-12-25',
        transactionModel: 'bill_to_ship_to',
        customerUid: buyer.uid,
        billingPartyUid: buyer.uid,
        shipToPartyUid: shipToCustomer.uid,
        lines: [
          {
            id: 'line_so_1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 100,
            rate: 1400,
            gstRatePercent: 5,
          },
        ],
        status: 'confirmed',
      },
      testDb
    );

    expect(so.billingPartyNameSnapshot).toBe('Poultry Farm A');
    expect(so.shipToNameSnapshot).toBe('Consignee Hatchery B');
    // AP business -> Telangana ship-to = IGST
    expect(so.isInterState).toBe(true);

    await recordSalesDelivery(
      {
        orderUid: so.uid,
        idempotencyKey: 'trip_1',
        eventDate: '2026-12-26',
        referenceNumber: 'DC-1',
        vehicleNumber: 'AP39AA1111',
        lineAllocations: [{ lineItemId: 'line_so_1', quantity: 25 }],
      },
      testDb
    );
    await recordSalesDelivery(
      {
        orderUid: so.uid,
        idempotencyKey: 'trip_2',
        eventDate: '2026-12-27',
        referenceNumber: 'DC-2',
        vehicleNumber: 'AP39AA2222',
        lineAllocations: [{ lineItemId: 'line_so_1', quantity: 30 }],
      },
      testDb
    );
    const t3 = await recordSalesDelivery(
      {
        orderUid: so.uid,
        idempotencyKey: 'trip_3',
        eventDate: '2026-12-28',
        referenceNumber: 'DC-3',
        vehicleNumber: 'AP39AA3333',
        lineAllocations: [{ lineItemId: 'line_so_1', quantity: 20 }],
      },
      testDb
    );
    expect(t3.order.remainingQuantity).toBe(25);
    expect(t3.order.dispatchedQuantity).toBe(75);
    expect(t3.order.status).toBe('partially_fulfilled');

    // Over-delivery without override is blocked
    await expect(
      recordSalesDelivery(
        {
          orderUid: so.uid,
          idempotencyKey: 'trip_4_over',
          eventDate: '2026-12-29',
          referenceNumber: 'DC-4',
          vehicleNumber: 'AP39AA4444',
          lineAllocations: [{ lineItemId: 'line_so_1', quantity: 28 }],
        },
        testDb
      )
    ).rejects.toThrow(/exceeds remaining balance/);

    // Controlled override succeeds and writes explicit audit entry
    const t4 = await recordSalesDelivery(
      {
        orderUid: so.uid,
        idempotencyKey: 'trip_4_override',
        eventDate: '2026-12-29',
        referenceNumber: 'DC-4',
        vehicleNumber: 'AP39AA4444',
        lineAllocations: [{ lineItemId: 'line_so_1', quantity: 28 }],
        overrideAuthorized: true,
        overrideReason: 'Accepted weighbridge excess of 3 MT',
      },
      testDb
    );
    expect(t4.order.remainingQuantity).toBe(0);
    expect(t4.order.status).toBe('fulfilled');

    const audit = await testDb.auditLogs.where('entityUid').equals(so.uid).toArray();
    expect(audit.some((a) => a.summary.includes('[OVERRIDE:'))).toBe(true);

    // Real SO, Confirmation, and Summary PDFs
    const soPdf = await generateSalesOrderPdf(t4.order, { title: 'Sales Order', businessFallback: profile });
    const confPdf = await generateSalesOrderPdf(t4.order, { title: 'Order Confirmation', businessFallback: profile });
    const sumPdf = await generateSalesSummaryPdf([t4.order], profile);
    expect(soPdf.byteLength).toBeGreaterThan(500);
    expect(confPdf.byteLength).toBeGreaterThan(500);
    expect(sumPdf.byteLength).toBeGreaterThan(500);

    // Draft SO can be deleted; confirmed/cancelled protected
    const draftSo = await saveSalesOrder(
      {
        orderDate: '2026-12-25',
        transactionModel: 'commission_agency',
        customerUid: buyer.uid,
        commissionConfig: { mode: 'per_mt', rate: 60, principalName: 'Principal Factory' },
        lines: [
          {
            id: 'line_c1',
            productUid: product.uid,
            productName: product.name,
            unit: 'MT',
            quantity: 30,
            rate: 1400,
            gstRatePercent: 5,
          },
        ],
        status: 'draft',
      },
      testDb
    );
    expect(draftSo.commissionAmount).toBe(1800);
    await deleteSalesOrder(draftSo.id!, testDb);
    await expect(changeSalesOrderStatus(so.id!, 'cancelled', 'No', testDb)).rejects.toThrow(
      /cancellation reason/
    );
  });
});
