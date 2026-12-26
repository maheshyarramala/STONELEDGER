import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase, StoneledgerDatabase } from '../database';
import { saveBusinessProfile, saveCustomer, saveProduct, saveSupplier } from '../masters';
import { savePurchaseOrder, saveSalesOrder } from '../orders';
import {
  deleteTrip,
  recordTripDeliveryFulfillment,
  saveDeliveryChallan,
  saveDispatch,
  saveDriver,
  saveLorryHire,
  saveTransporter,
  saveTrip,
  saveVehicle,
  saveWeighment,
  toggleTransporterActive,
  transitionTripStatus,
} from '../transport';
import { saveAndFinalizeSalesInvoice } from '../invoices';
import {
  createEwbFromDeliveryChallan,
  createEwbFromSalesInvoice,
  createManualEwbDraft,
  deleteEwayBill,
  exportEwayBillsToJson,
  importPortalResponseJson,
  runAndPersistEwbValidation,
  saveEwbPartA,
  saveEwbPartB,
  transitionEwbStatus,
} from '../ewayBills';
import {
  generateDeliveryChallanPdf,
  generateEwayBillSummaryPdf,
  generateLorryHireVoucherPdf,
  generateTripSheetPdf,
  generateWeighbridgeSlipPdf,
} from '@/src/lib/pdf/transportPdf';

let testDb: StoneledgerDatabase;

beforeEach(async () => {
  testDb = new StoneledgerDatabase(`stoneledger_b5_${Date.now()}_${Math.random()}`);
  await initializeDatabase(testDb);
});

afterEach(async () => {
  await testDb.delete();
});

async function seedMasters(db: StoneledgerDatabase) {
  const profile = await saveBusinessProfile(
    {
      legalName: 'Stoneledger Supply Co',
      tradeName: 'Stoneledger Supply',
      gstRegistrationType: 'regular',
      gstin: '37AABCU9603R1ZM',
      pan: 'AABCU9603R',
      address: {
        line1: 'Industrial Estate',
        city: 'Kurnool',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '518001',
      },
      mobile: '9876543210',
      email: 'ops@stoneledger.in',
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
      authorizedSignatory: 'Partner',
      activeFinancialYear: '2026-27',
      defaultPlaceOfSupplyRule: 'delivery_location',
      invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    },
    db
  );

  const supplier = await saveSupplier(
    {
      factoryName: 'Sri Sai Limestone Factory',
      legalName: 'Sri Sai Limestone Pvt Ltd',
      gstin: '37AABCU9603R1ZM',
      contactPerson: 'Venkat',
      phone: '9876500001',
      email: '',
      address: {
        line1: 'Quarry Road',
        city: 'Bethamcherla',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '518599',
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
      legalName: 'Deccan Poultry Farms',
      tradeName: 'Deccan Poultry',
      gstin: '36AABCU9603R1ZN',
      contactPerson: 'Ramesh',
      mobile: '9876500002',
      email: '',
      billingAddress: {
        line1: 'NH-44 Road',
        city: 'Mahabubnagar',
        state: 'Telangana',
        stateCode: '36',
        pinCode: '509001',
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
      name: 'Limestone Grit 2-4mm',
      limestoneVariety: 'Feed Grade',
      description: 'Calcium carbonate grit',
      hsnCode: '2521',
      unit: 'MT',
      gstRatePercent: 5,
      gstRateVerified: true,
      purchaseRate: 1000,
      sellingRate: 1500,
      isActive: true,
    },
    db
  );

  return { profile, supplier, buyer, product };
}

describe('Bundle 5 Transport, Lorry Hire, Trips, Weighbridge, Challans, E-Way Bill & PDFs', () => {
  it('manages transporters, vehicles (with duplicate protection), and drivers', async () => {
    const trns = await saveTransporter(
      {
        name: 'Balaji Roadways',
        gstin: '37AABCU9603R1ZM',
        transporterId: '37AABCU9603R1ZM',
        phone: '9848011111',
        state: 'Andhra Pradesh',
        stateCode: '37',
      },
      testDb
    );
    expect(trns.id).toBeDefined();

    await toggleTransporterActive(trns.id!, false, testDb);
    expect((await testDb.transporters.get(trns.id!))?.isActive).toBe(false);
    await toggleTransporterActive(trns.id!, true, testDb);

    const { vehicle, warning } = await saveVehicle(
      {
        registrationNumber: 'ap 21 tx-5566',
        vehicleType: '12-Wheeler Taurus',
        capacityMT: 25,
        transporterUid: trns.uid,
      },
      testDb
    );
    expect(vehicle.registrationNumber).toBe('AP21TX5566');
    expect(warning).toBeUndefined();

    await expect(
      saveVehicle({ registrationNumber: 'AP21TX5566' }, testDb)
    ).rejects.toThrow(/already exists/i);

    const driver = await saveDriver(
      {
        name: 'Srinivas Rao',
        mobile: '9848022222',
        drivingLicenceRef: 'AP02120200012345',
        transporterUid: trns.uid,
      },
      testDb
    );
    expect(driver.transporterNameSnapshot).toBe('Balaji Roadways');
  });

  it('syncs Lorry Hire freight to linked trip & SO margin ex-GST without double-counting', async () => {
    const { buyer, product } = await seedMasters(testDb);
    const trns = await saveTransporter({ name: 'Metro Carriers' }, testDb);
    const { vehicle } = await saveVehicle({ registrationNumber: 'AP21AA1111', transporterUid: trns.uid }, testDb);
    const driver = await saveDriver({ name: 'Prakash', mobile: '9999900001', transporterUid: trns.uid }, testDb);

    const so = await saveSalesOrder(
      {
        orderDate: '2026-11-10',
        transactionModel: 'purchase_resale',
        customerUid: buyer.uid,
        lines: [
          {
            id: 'l1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 25,
            rate: 1500,
            gstRatePercent: 5,
          },
        ],
        status: 'confirmed',
      },
      testDb
    );

    const trip = await saveTrip(
      {
        loadingDate: '2026-11-11',
        transactionModel: 'purchase_resale',
        salesOrderUid: so.uid,
        vehicleUid: vehicle.uid,
        driverUid: driver.uid,
        transporterUid: trns.uid,
        expectedQuantity: 25,
        loadedQuantity: 25,
        estimatedFreight: 15000,
      },
      testDb
    );

    const lh = await saveLorryHire(
      {
        hireDate: '2026-11-11',
        tripUid: trip.uid,
        transporterUid: trns.uid,
        vehicleUid: vehicle.uid,
        driverUid: driver.uid,
        originLocation: 'Bethamcherla',
        destinationLocation: 'Mahabubnagar',
        quantity: 25,
        unit: 'MT',
        freightMethod: 'per_tonne',
        freightRate: 700, // 17500
        loadingCharges: 500,
        unloadingCharges: 500,
        advancePaid: 5000,
        freightGstApplicable: true,
        freightGstTreatment: 'forward_charge',
        freightGstRatePercent: 12, // GST = 2100, payable = 20600
      },
      testDb
    );

    expect(lh.agreedFreight).toBe(17500);
    expect(lh.totalPayableBeforeTax).toBe(18500);
    expect(lh.freightGstAmount).toBe(2100);
    expect(lh.grandTotalPayable).toBe(20600);
    expect(lh.balancePayable).toBe(15600);

    const updatedTrip = await testDb.trips.get(trip.id!);
    // Trip expenses must exclude freight GST and replace estimatedFreight (no double-counting)
    expect(updatedTrip?.totalTripExpenses).toBe(18500);

    const updatedSo = await testDb.salesOrders.get(so.id!);
    expect(updatedSo?.estimatedAllocatedExpenses).toBe(18500);

    // Updating the lorry hire voucher updates totalTripExpenses cleanly (no additive drift)
    await saveLorryHire(
      {
        id: lh.id,
        hireDate: '2026-11-11',
        tripUid: trip.uid,
        transporterUid: trns.uid,
        vehicleUid: vehicle.uid,
        driverUid: driver.uid,
        originLocation: 'Bethamcherla',
        destinationLocation: 'Mahabubnagar',
        quantity: 25,
        unit: 'MT',
        freightMethod: 'per_tonne',
        freightRate: 720, // 18000
        loadingCharges: 500,
        unloadingCharges: 500,
        advancePaid: 5000,
      },
      testDb
    );
    expect((await testDb.trips.get(trip.id!))?.totalTripExpenses).toBe(19000);
    expect((await testDb.salesOrders.get(so.id!))?.estimatedAllocatedExpenses).toBe(19000);
  });

  it('supports multi-trip partial fulfillment (25+30+20 -> 25 remaining), idempotency, over-delivery guard, override & delete protection', async () => {
    const { supplier, buyer, product } = await seedMasters(testDb);

    const po = await savePurchaseOrder(
      {
        orderDate: '2026-11-01',
        transactionModel: 'purchase_resale',
        supplierUid: supplier.uid,
        lines: [
          {
            id: 'po_l1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 100,
            rate: 1000,
            gstRatePercent: 5,
          },
        ],
        status: 'confirmed',
      },
      testDb
    );

    const so = await saveSalesOrder(
      {
        orderDate: '2026-11-01',
        transactionModel: 'purchase_resale',
        customerUid: buyer.uid,
        lines: [
          {
            id: 'so_l1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 100,
            rate: 1500,
            gstRatePercent: 5,
          },
        ],
        status: 'confirmed',
      },
      testDb
    );

    const t1 = await saveTrip({ loadingDate: '2026-11-02', transactionModel: 'purchase_resale', purchaseOrderUid: po.uid, salesOrderUid: so.uid, vehicleNumberFallback: 'AP01A1001', loadedQuantity: 25 }, testDb);
    const t2 = await saveTrip({ loadingDate: '2026-11-03', transactionModel: 'purchase_resale', purchaseOrderUid: po.uid, salesOrderUid: so.uid, vehicleNumberFallback: 'AP01A1002', loadedQuantity: 30 }, testDb);
    const t3 = await saveTrip({ loadingDate: '2026-11-04', transactionModel: 'purchase_resale', purchaseOrderUid: po.uid, salesOrderUid: so.uid, vehicleNumberFallback: 'AP01A1003', loadedQuantity: 20 }, testDb);
    const t4 = await saveTrip({ loadingDate: '2026-11-05', transactionModel: 'purchase_resale', purchaseOrderUid: po.uid, salesOrderUid: so.uid, vehicleNumberFallback: 'AP01A1004', loadedQuantity: 30 }, testDb);

    await recordTripDeliveryFulfillment({ tripId: t1.id!, eventDate: '2026-11-02', deliveredQuantity: 25 }, testDb);
    await recordTripDeliveryFulfillment({ tripId: t2.id!, eventDate: '2026-11-03', deliveredQuantity: 30 }, testDb);
    await recordTripDeliveryFulfillment({ tripId: t3.id!, eventDate: '2026-11-04', deliveredQuantity: 20 }, testDb);

    const soAfter3 = await testDb.salesOrders.get(so.id!);
    expect(soAfter3?.dispatchedQuantity).toBe(75);
    expect(soAfter3?.remainingQuantity).toBe(25);
    expect(soAfter3?.status).toBe('partially_fulfilled');

    // Replaying same trip delivery with same idempotencyKey MUST throw and NOT double-count SO dispatched quantity
    await expect(
      recordTripDeliveryFulfillment({ tripId: t1.id!, eventDate: '2026-11-02', deliveredQuantity: 25 }, testDb)
    ).rejects.toThrow(/Duplicate delivery blocked/i);
    expect((await testDb.salesOrders.get(so.id!))?.dispatchedQuantity).toBe(75);

    // Over-delivery (30 MT when only 25 MT remains) must fail without override
    await expect(
      recordTripDeliveryFulfillment({ tripId: t4.id!, eventDate: '2026-11-05', deliveredQuantity: 30 }, testDb)
    ).rejects.toThrow(/exceeds remaining|override/i);

    // Authorized override succeeds and records audit
    await recordTripDeliveryFulfillment(
      {
        tripId: t4.id!,
        eventDate: '2026-11-05',
        deliveredQuantity: 30,
        overrideAuthorized: true,
        overrideReason: 'Customer accepted extra 5 MT from quarry surplus',
      },
      testDb
    );
    expect((await testDb.salesOrders.get(so.id!))?.dispatchedQuantity).toBe(105);

    // Cannot delete a trip with recorded order fulfillment
    await expect(deleteTrip(t1.id!, testDb)).rejects.toThrow(/Cannot delete Trip/i);

    // Lifecycle transition guard
    await expect(transitionTripStatus(t1.id!, 'in_transit', 'invalid jump', testDb)).rejects.toThrow(/Invalid trip status transition/i);
  });

  it('tracks weighbridge slips, official flag switching preserving history, and manual override audit', async () => {
    const trip = await saveTrip(
      {
        loadingDate: '2026-11-12',
        transactionModel: 'purchase_resale',
        vehicleNumberFallback: 'AP09ZZ9999',
        loadedQuantity: 0,
      },
      testDb
    );

    const w1 = await saveWeighment(
      {
        slipNumber: 'WB-001',
        weighmentDate: '2026-11-12',
        weighmentType: 'loading',
        tripUid: trip.uid,
        vehicleNumber: 'AP09ZZ9999',
        weighbridgeName: 'Quarry Weighbridge',
        grossWeightMT: 36.5,
        emptyWeightMT: 11.5,
        markAsOfficialLoading: true,
      },
      testDb
    );
    expect(w1.netWeightMT).toBe(25);
    expect((await testDb.trips.get(trip.id!))?.officialLoadingWeighmentUid).toBe(w1.uid);

    const w2 = await saveWeighment(
      {
        slipNumber: 'WB-002',
        weighmentDate: '2026-11-12',
        weighmentType: 'loading',
        tripUid: trip.uid,
        vehicleNumber: 'AP09ZZ9999',
        weighbridgeName: 'Highway Dharamkanta',
        grossWeightMT: 0,
        emptyWeightMT: 0,
        isManualNetWeight: true,
        manualNetWeight: 24.8,
        manualNetReason: 'Re-weighed at highway bridge; printed net slip verified',
        markAsOfficialLoading: true,
      },
      testDb
    );
    // Both slips remain in history; only w2 is official now
    expect(await testDb.weighments.where('tripUid').equals(trip.uid).count()).toBe(2);
    expect((await testDb.weighments.get(w1.id!))?.isOfficialLoading).toBe(false);
    expect((await testDb.weighments.get(w2.id!))?.isOfficialLoading).toBe(true);
    expect((await testDb.trips.get(trip.id!))?.loadedQuantity).toBe(24.8);
  });

  it('creates Delivery Challans and Dispatches with invoice warnings and relation links', async () => {
    const { buyer, product } = await seedMasters(testDb);
    const so = await saveSalesOrder(
      {
        orderDate: '2026-11-14',
        transactionModel: 'purchase_resale',
        customerUid: buyer.uid,
        lines: [
          {
            id: 'l1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            unit: 'MT',
            quantity: 25,
            rate: 1500,
            gstRatePercent: 5,
          },
        ],
        status: 'confirmed',
      },
      testDb
    );

    const dsp = await saveDispatch(
      {
        dispatchDate: '2026-11-14',
        salesOrderUid: so.uid,
        vehicleNumber: 'AP21BB2222',
        transporterName: 'Express Cargo',
        dispatchedQuantityMT: 25,
        status: 'prepared',
      },
      testDb
    );
    expect(dsp.invoiceRequirementWarning).toMatch(/No finalized Sales Invoice/i);

    const dc = await saveDeliveryChallan(
      {
        challanDate: '2026-11-14',
        reasonForMovement: 'Supply of Limestone',
        salesOrderUid: so.uid,
        dispatchUid: dsp.uid,
        customerUid: buyer.uid,
        consigneeName: buyer.legalName,
        consigneeGstin: buyer.gstin,
        deliveryAddress: buyer.billingAddress,
        transporterName: 'Express Cargo',
        vehicleNumber: 'AP21BB2222',
        items: [
          {
            id: 'dc_l1',
            productUid: product.uid,
            productName: product.name,
            hsnCode: product.hsnCode,
            quantity: 25,
            unit: 'MT',
          },
        ],
      },
      testDb
    );
    expect(dc.challanNumber).toMatch(/^SL-DC\/2026-27\//);
    expect((await testDb.dispatches.get(dsp.id!))?.deliveryChallanUid).toBe(dc.uid);

    // Creates EWB draft linked to Delivery Challan
    const ewb = await createEwbFromDeliveryChallan(dc.uid, testDb);
    expect(ewb.sourceType).toBe('delivery_challan');
    expect(ewb.docType).toBe('CHL');
    expect(ewb.sourceSnapshotJson).toContain(dc.challanNumber);
  });

  it('runs full E-Way Bill offline workflow: Part A/B, history, export != gov-generated, portal import & delete protection', async () => {
    await seedMasters(testDb);
    const ewb = await createManualEwbDraft(
      {
        docType: 'INV',
        docNumber: 'INV/26-27/005',
        docDate: '2026-11-15',
        fromGstin: '37AABCU9603R1ZM',
        fromTradeName: 'Stoneledger Supply',
        fromAddress: { line1: 'Plot 1', city: 'Kurnool', state: 'Andhra Pradesh', stateCode: '37', pinCode: '518001' },
        toGstin: '36AABCU9603R1ZN',
        toTradeName: 'Deccan Poultry',
        toAddress: { line1: 'NH-44', city: 'Mahabubnagar', state: 'Telangana', stateCode: '36', pinCode: '509001' },
        hsnCode: '2521',
        productName: 'Limestone Grit',
        quantity: 25,
        unit: 'MT',
        items: [
          {
            id: 'i1',
            productName: 'Limestone Grit',
            productDesc: 'Limestone Grit',
            hsnCode: '2521',
            quantity: 25,
            qtyUnit: 'MT',
            taxableAmount: 60000,
            cgstRate: 0,
            sgstRate: 0,
            igstRate: 5,
            cessRate: 0,
          },
        ],
        taxableValue: 60000,
        igstAmount: 3000,
        totalInvoiceValue: 63000,
      },
      testDb
    );

    const { record: afterA } = await saveEwbPartA(ewb.id!, { notes: 'Verified Part A' }, testDb);
    expect(afterA.validationErrors.length).toBeGreaterThan(0); // Missing Part B vehicle/transporter

    const { record: afterB1, report: r1 } = await saveEwbPartB(
      ewb.id!,
      {
        transMode: '1',
        vehicleNumber: 'AP09AA1111',
        vehicleType: 'R',
        transporterId: '37AABCU9603R1ZM',
        transporterName: 'Balaji Roadways',
        transDocNumber: 'LR-1',
        transDocDate: '2026-11-15',
        transDistanceKm: 190,
      },
      testDb
    );
    expect(r1.isValidLocally).toBe(true);
    expect(afterB1.status).toBe('ready_for_export');

    // Change vehicle -> tracked in partBHistory
    const { record: afterB2 } = await saveEwbPartB(
      ewb.id!,
      {
        transMode: '1',
        vehicleNumber: 'AP09BB2222',
        vehicleType: 'R',
        transporterId: '37AABCU9603R1ZM',
        transporterName: 'Balaji Roadways',
        transDocNumber: 'LR-2',
        transDocDate: '2026-11-15',
        transDistanceKm: 190,
        vehicleChangeReason: 'Breakdown replacement lorry',
      },
      testDb
    );
    expect(afterB2.partBHistory).toHaveLength(1);
    expect(afterB2.partBHistory?.[0]?.previousVehicleNumber).toBe('AP09AA1111');
    expect(afterB2.partBHistory?.[0]?.newVehicleNumber).toBe('AP09BB2222');

    // Explicit validation run
    const valReport = await runAndPersistEwbValidation(ewb.id!, testDb);
    expect(valReport.isValidLocally).toBe(true);

    // Export JSON -> status MUST be 'exported', NEVER 'government_ewb_generated'
    const exp = await exportEwayBillsToJson([ewb.id!], '37AABCU9603R1ZM', testDb);
    expect(exp.payloadErrors).toHaveLength(0);
    expect(exp.exportRecord.schemaVersion).toBe('1.0.1121');
    const afterExport = await testDb.ewayBills.get(ewb.id!);
    expect(afterExport?.status).toBe('exported');
    expect(afterExport?.exportCount).toBe(1);

    // Cannot manually mark government_ewb_generated without portal number
    await expect(
      transitionEwbStatus(ewb.id!, 'government_ewb_generated', 'fake attempt', testDb)
    ).rejects.toThrow(/without an imported government E-Way Bill number/i);

    // Import real portal response -> matches by docNo, updates status, preserves raw JSON
    const imp = await importPortalResponseJson(
      {
        sourceFileName: 'portal_resp.json',
        rawJson: JSON.stringify({
          results: [
            {
              ewayBillNo: '141008887766',
              ewayBillDate: '15/11/2026 03:00:00 PM',
              validUpto: '16/11/2026 11:59:00 PM',
              docNo: 'INV/26-27/005',
            },
          ],
        }),
      },
      testDb
    );
    expect(imp.matchedCount).toBe(1);
    expect(imp.unmatchedCount).toBe(0);

    const afterImport = await testDb.ewayBills.get(ewb.id!);
    expect(afterImport?.status).toBe('government_ewb_generated');
    expect(afterImport?.portalEwbNumber).toBe('141008887766');
    expect(afterImport?.portalAckNumber).toBeUndefined(); // Never fabricated

    // Delete protection once government reference exists
    await expect(deleteEwayBill(ewb.id!, testDb)).rejects.toThrow(/Cannot delete/i);

    // Events timeline recorded all steps
    const events = await testDb.ewayBillEvents.where('ewayBillUid').equals(ewb.uid).toArray();
    expect(events.length).toBeGreaterThanOrEqual(5);
  });

  it('generates valid offline A4 PDFs for all Bundle 5 document types', async () => {
    const { profile, buyer, product } = await seedMasters(testDb);
    const lh = await saveLorryHire(
      {
        hireDate: '2026-11-15',
        vehicleNumberFallback: 'AP09CC3333',
        originLocation: 'Bethamcherla',
        destinationLocation: 'Mahabubnagar',
        quantity: 25,
        unit: 'MT',
        freightMethod: 'per_trip',
        freightRate: 20000,
      },
      testDb
    );
    const trip = await saveTrip(
      {
        loadingDate: '2026-11-15',
        transactionModel: 'purchase_resale',
        vehicleNumberFallback: 'AP09CC3333',
        loadedQuantity: 25,
      },
      testDb
    );
    const wgh = await saveWeighment(
      {
        slipNumber: 'WB-PDF-1',
        weighmentDate: '2026-11-15',
        weighmentType: 'loading',
        tripUid: trip.uid,
        vehicleNumber: 'AP09CC3333',
        weighbridgeName: 'Main Bridge',
        grossWeightMT: 35,
        emptyWeightMT: 10,
      },
      testDb
    );
    const dc = await saveDeliveryChallan(
      {
        challanDate: '2026-11-15',
        reasonForMovement: 'Supply',
        consigneeName: buyer.legalName,
        deliveryAddress: buyer.billingAddress,
        transporterName: 'Direct',
        vehicleNumber: 'AP09CC3333',
        items: [{ id: '1', productUid: product.uid, productName: product.name, hsnCode: '2521', quantity: 25, unit: 'MT' }],
      },
      testDb
    );
    const ewb = await createEwbFromDeliveryChallan(dc.uid, testDb);

    const [p1, p2, p3, p4, p5] = await Promise.all([
      generateLorryHireVoucherPdf(lh, profile),
      generateTripSheetPdf(trip, [wgh], profile),
      generateWeighbridgeSlipPdf(wgh, profile),
      generateDeliveryChallanPdf(dc, profile),
      generateEwayBillSummaryPdf(ewb, profile),
    ]);

    for (const pdf of [p1, p2, p3, p4, p5]) {
      expect(pdf.byteLength).toBeGreaterThan(800);
      // Verify PDF magic header "%PDF-"
      expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
    }
  });

  it('posts invoice directly with vehicle number, auto-loads into E-Way Bill with distance, and embeds QR in PDF', async () => {
    const { profile, buyer, product } = await seedMasters(testDb);
    const transporter = await saveTransporter(
      {
        name: 'Sri Sai Roadlines',
        gstin: '37AAACS1234A1Z5',
        transporterId: '37AAACS1234A1Z5',
        contactPerson: 'Suresh',
        phone: '9876543210',
        address: 'NH-44 Bypass, Kurnool',
        notes: '',
        isActive: true,
      },
      testDb
    );
    expect(transporter.uid).toBeTruthy();

    const posted = await saveAndFinalizeSalesInvoice(
      {
        documentKind: 'tax_invoice',
        invoiceDate: '2026-12-16',
        transactionModel: 'purchase_resale',
        customerUid: buyer.uid,
        placeOfSupplyStateCode: buyer.billingAddress.stateCode,
        vehicleNumber: 'ap39 uc 3069',
        transporterName: 'Sri Sai Roadlines',
        lines: [
          {
            id: 'ln_1',
            productUid: product.uid,
            productName: product.name,
            description: 'Bulk loose',
            hsnCode: '25210010',
            unit: 'MT',
            quantity: 30,
            rate: 3000,
            discountPercent: 0,
            discountAmount: 0,
            gstRatePercent: 5,
          },
        ],
      },
      testDb
    );

    expect(posted.status).toBe('finalized');
    expect(posted.isImmutable).toBe(true);
    expect(posted.invoiceNumber).not.toMatch(/^DRAFT/i);
    expect(posted.vehicleNumber).toBe('AP39UC3069');
    expect(posted.transporterName).toBe('Sri Sai Roadlines');

    const ewbDraft = await createEwbFromSalesInvoice(posted.uid, testDb, { transDistanceKm: 350 });
    expect(ewbDraft.vehicleNumber).toBe('AP39UC3069');
    expect(ewbDraft.transporterName).toBe('Sri Sai Roadlines');
    expect(ewbDraft.transporterId).toBe('37AAACS1234A1Z5');
    expect(ewbDraft.transDistanceKm).toBe(350);
    expect(ewbDraft.portalEwbNumber).toBeUndefined();

    const draftPdf = await generateEwayBillSummaryPdf(ewbDraft, profile);
    expect(String.fromCharCode(...draftPdf.slice(0, 5))).toBe('%PDF-');
    // Embedded real QR PNG makes draft PDF substantially larger than text-only output
    expect(draftPdf.byteLength).toBeGreaterThan(6000);

    const importRes = await importPortalResponseJson(
      {
        rawJson: JSON.stringify({
          ewayBillNo: '162647331225',
          ewayBillDate: '2026-12-16',
          ackNo: '1126314251563951',
          ackDt: '2026-12-16',
          validUpto: '2026-12-19',
          irn: '4e4dc17c4507d140508320e1865d84fbd0e5ea455406075fcb8e910e5311f1000',
          cewbNo: '99887766',
          docNo: posted.invoiceNumber,
        }),
        sourceFileName: 'portal_resp.json',
      },
      testDb
    );
    expect(importRes.matchedCount).toBe(1);

    const updatedEwb = await testDb.ewayBills.get(ewbDraft.id!);
    expect(updatedEwb?.portalIrn).toBe(
      '4e4dc17c4507d140508320e1865d84fbd0e5ea455406075fcb8e910e5311f1000'
    );
    expect(updatedEwb?.cewbNumber).toBe('99887766');

    const importedPdf = await generateEwayBillSummaryPdf(updatedEwb!, profile);
    expect(String.fromCharCode(...importedPdf.slice(0, 5))).toBe('%PDF-');
    expect(importedPdf.byteLength).toBeGreaterThan(6000);
  });
});
