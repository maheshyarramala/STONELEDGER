import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createUid,
  initializeDatabase,
  StoneledgerDatabase,
} from '../database';
import {
  createBusinessSnapshot,
  deleteCustomer,
  deleteProduct,
  deleteSupplier,
  getActiveBusinessProfile,
  saveBusinessProfile,
  saveCustomer,
  saveProduct,
  saveSupplier,
  toggleCustomerActive,
  toggleProductActive,
  toggleSupplierActive,
} from '../masters';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_b2_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

describe('Bundle 2 Masters CRUD, Revisions, Migration & Delete Protection', () => {
  it('migrates a v1 database to v2 without losing existing records', async () => {
    const migDbName = `stoneledger_mig_${Date.now()}_${Math.random()}`;
    const v1 = new Dexie(migDbName);
    v1.version(1).stores({
      businessProfiles: '++id, &uid, gstin, isActive, updatedAt',
      products: '++id, &uid, name, hsnCode, isActive, updatedAt',
      settings: '&key',
      documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
      auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
    });
    await v1.open();
    await v1.table('businessProfiles').add({
      uid: 'biz_legacy',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
      legalName: 'Legacy Limestone Traders',
      tradeName: 'Legacy Limestone Traders',
      gstin: '37AABCU9603R1ZM',
      pan: 'AABCU9603R',
      address: {
        line1: 'Main Road',
        city: 'Guntur',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '522001',
      },
      mobile: '9876543210',
      email: '',
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
      authorizedSignatory: 'Owner',
      activeFinancialYear: '2026-27',
      invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
      documentFormats: {},
      isActive: true,
    });
    await v1.table('products').add({
      uid: 'prd_legacy',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-01T00:00:00.000Z',
      name: 'Legacy Grit',
      limestoneVariety: 'Coarse',
      description: '',
      hsnCode: '',
      unit: 'MT',
      gstRatePercent: null,
      purchaseRate: 1000,
      sellingRate: 1200,
      isActive: true,
    });
    v1.close();

    const v2 = new StoneledgerDatabase(migDbName);
    await initializeDatabase(v2);

    const migratedProfile = await v2.businessProfiles.where('uid').equals('biz_legacy').first();
    expect(migratedProfile).toBeDefined();
    expect(migratedProfile?.legalName).toBe('Legacy Limestone Traders');
    expect(migratedProfile?.gstRegistrationType).toBe('regular');
    expect(migratedProfile?.version).toBe(1);
    expect(migratedProfile?.defaultPlaceOfSupplyRule).toBe('delivery_location');

    const migratedProduct = await v2.products.where('uid').equals('prd_legacy').first();
    expect(migratedProduct).toBeDefined();
    expect(migratedProduct?.gstRateVerified).toBe(false);

    await v2.delete();
  });

  it('versions Business Profile updates and preserves immutable document snapshots', async () => {
    const v1 = await saveBusinessProfile(
      {
        legalName: 'Alpha Minerals',
        tradeName: 'Alpha Minerals',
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
        email: 'a@example.in',
        bankDetails: {
          bankName: 'SBI',
          accountNumber: '111222333',
          ifsc: 'SBIN0001234',
          branch: 'Main',
        },
        authorizedSignatory: 'Director A',
        activeFinancialYear: '2026-27',
        defaultPlaceOfSupplyRule: 'delivery_location',
        invoiceNumberingFormat: { prefix: 'AM-INV', padding: 4, includeFY: true, separator: '/' },
      },
      testDb
    );

    const snapshotAtV1 = createBusinessSnapshot(v1);

    const v2 = await saveBusinessProfile(
      {
        legalName: 'Alpha Minerals Pvt Ltd',
        tradeName: 'Alpha Minerals',
        gstRegistrationType: 'regular',
        gstin: '37AABCU9603R1ZM',
        pan: 'AABCU9603R',
        address: {
          line1: 'Plot 99',
          city: 'Vijayawada',
          state: 'Andhra Pradesh',
          stateCode: '37',
          pinCode: '520001',
        },
        mobile: '9876543211',
        email: 'b@example.in',
        bankDetails: {
          bankName: 'HDFC',
          accountNumber: '999888777',
          ifsc: 'HDFC0001234',
          branch: 'Benz Circle',
        },
        authorizedSignatory: 'Director B',
        activeFinancialYear: '2026-27',
        defaultPlaceOfSupplyRule: 'customer_billing',
        invoiceNumberingFormat: { prefix: 'AM-INV', padding: 4, includeFY: true, separator: '/' },
      },
      testDb
    );

    expect(v1.version).toBe(1);
    expect(v2.version).toBe(2);

    const allRevisions = await testDb.businessProfiles.toArray();
    expect(allRevisions).toHaveLength(2);
    expect(allRevisions.filter((r) => r.isActive)).toHaveLength(1);

    const active = await getActiveBusinessProfile(testDb);
    expect(active?.legalName).toBe('Alpha Minerals Pvt Ltd');

    // Earlier snapshot remains completely unchanged
    expect(snapshotAtV1.legalName).toBe('Alpha Minerals');
    expect(snapshotAtV1.address.city).toBe('Guntur');
    expect(snapshotAtV1.bankDetails.bankName).toBe('SBI');

    // Audit trail recorded both create and update
    const logs = await testDb.auditLogs.toArray();
    expect(logs.some((l) => l.entityType === 'businessProfile' && l.action === 'create')).toBe(true);
    expect(logs.some((l) => l.entityType === 'businessProfile' && l.action === 'update')).toBe(true);
  });

  it('supports Customer CRUD with multiple delivery locations and delete protection', async () => {
    const cust = await saveCustomer(
      {
        legalName: 'Sunrise Poultry Farm',
        tradeName: 'Sunrise Hatcheries',
        gstin: '',
        contactPerson: 'Venkat',
        mobile: '9876500001',
        email: '',
        billingAddress: {
          line1: 'Main Office',
          city: 'Eluru',
          state: 'Andhra Pradesh',
          stateCode: '37',
          pinCode: '534001',
        },
        deliveryAddresses: [
          {
            id: 'loc_a',
            label: 'Shed A',
            line1: 'Road 1',
            city: 'Eluru',
            state: 'Andhra Pradesh',
            stateCode: '37',
            pinCode: '534002',
            isDefault: false,
          },
          {
            id: 'loc_b',
            label: 'Shed B',
            line1: 'Road 2',
            city: 'Tadepalligudem',
            state: 'Andhra Pradesh',
            stateCode: '37',
            pinCode: '534101',
            isDefault: false,
          },
        ],
        paymentTermsDays: 15,
        openingBalance: 12000,
        openingBalanceType: 'dr',
        notes: 'Unload before 6 PM',
        isActive: true,
      },
      testDb
    );

    // Automatically promotes first site as default when none flagged
    expect(cust.deliveryAddresses[0].isDefault).toBe(true);
    expect(cust.deliveryAddresses[1].isDefault).toBe(false);

    const toggled = await toggleCustomerActive(cust.id!, testDb);
    expect(toggled).toBe(false);

    // Link a sales order to verify delete protection
    await testDb.salesOrders.add({
      uid: createUid('so'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      orderNumber: 'SL-SO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-12-25',
      transactionModel: 'purchase_resale',
      customerUid: cust.uid,
      billingPartyUid: cust.uid,
      customerNameSnapshot: cust.legalName,
      items: [],
      totalQuantity: 10,
      dispatchedQuantity: 0,
      remainingQuantity: 10,
      subtotal: 0,
      discountTotal: 0,
      taxableValue: 0,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 0,
      paymentTermsDays: 15,
      status: 'draft',
      paymentStatus: 'unpaid',
      notes: '',
    });

    await expect(deleteCustomer(cust.id!, testDb)).rejects.toThrow(/Cannot delete/);
  });

  it('supports Supplier CRUD with locations, bank details, and delete protection', async () => {
    const sup = await saveSupplier(
      {
        factoryName: 'Deccan Limestone Plant',
        legalName: 'Deccan Minerals LLP',
        gstin: '36AABCU9603R1ZM',
        contactPerson: 'Kiran',
        phone: '9848011223',
        email: '',
        address: {
          line1: 'Quarry Sector 4',
          city: 'Nalgonda',
          state: 'Telangana',
          stateCode: '36',
          pinCode: '508001',
        },
        locations: [
          {
            id: 'sl_1',
            label: 'Plant Gate 1',
            line1: 'Quarry Sector 4',
            city: 'Nalgonda',
            state: 'Telangana',
            stateCode: '36',
            pinCode: '508001',
            isDefault: true,
          },
        ],
        bankDetails: {
          bankName: 'ICICI Bank',
          accountNumber: '0011223344',
          ifsc: 'ICIC0000123',
          branch: 'Nalgonda',
        },
        paymentTermsDays: 7,
        openingBalance: 50000,
        openingBalanceType: 'cr',
        notes: '',
        isActive: true,
      },
      testDb
    );

    expect(sup.bankDetails?.bankName).toBe('ICICI Bank');
    expect(await toggleSupplierActive(sup.id!, testDb)).toBe(false);

    // Safe delete when unreferenced
    await deleteSupplier(sup.id!, testDb);
    expect(await testDb.suppliers.count()).toBe(0);
  });

  it('supports Product CRUD with uninvented HSN/GST rate and relational delete protection', async () => {
    const prod = await saveProduct(
      {
        name: 'Feed Grade Limestone Grit',
        limestoneVariety: '2-4 mm',
        description: 'Poultry layer feed supplement',
        hsnCode: '',
        unit: 'MT',
        gstRatePercent: null,
        gstRateVerified: false,
        purchaseRate: 1150,
        sellingRate: 1400,
        isActive: true,
      },
      testDb
    );

    expect(prod.hsnCode).toBe('');
    expect(prod.gstRatePercent).toBeNull();
    expect(await toggleProductActive(prod.id!, testDb)).toBe(false);

    // Reference product inside a purchase order line item
    await testDb.purchaseOrders.add({
      uid: createUid('po'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      orderNumber: 'SL-PO/2026-27/0001',
      financialYear: '2026-27',
      orderDate: '2026-12-25',
      transactionModel: 'purchase_resale',
      supplierUid: 'sup_any',
      supplierNameSnapshot: 'Any Supplier',
      items: [
        {
          id: 'item_1',
          productUid: prod.uid,
          productName: prod.name,
          description: '',
          hsnCode: '',
          unit: 'MT',
          quantity: 20,
          dispatchedQuantity: 0,
          rate: 1150,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 23000,
          gstRatePercent: 0,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 0,
          totalAmount: 23000,
        },
      ],
      totalQuantity: 20,
      receivedQuantity: 0,
      remainingQuantity: 20,
      subtotal: 23000,
      discountTotal: 0,
      taxableValue: 23000,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 23000,
      status: 'draft',
      paymentStatus: 'unpaid',
      notes: '',
    });

    await expect(deleteProduct(prod.id!, testDb)).rejects.toThrow(/Cannot delete/);
  });
});
