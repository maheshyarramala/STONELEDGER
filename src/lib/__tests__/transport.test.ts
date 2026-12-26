import { describe, expect, it } from 'vitest';
import {
  calculateFreightBreakdown,
  calculateWeighbridgeNet,
  canTransitionDispatchStatus,
  canTransitionTripStatus,
  getExpiryStatus,
  validateVehicleRegistration,
} from '@/src/lib/transport';
import { validateEwayBillRecord } from '@/src/lib/ewb/validation';
import {
  buildNicBulkExportPayload,
  estimateRule138ValidityDays,
  EWB_SCHEMA_VERSION,
  EWB_VALIDITY_RULE_VERSION,
  parsePortalResponseJson,
  validateNicPayloadEnvelope,
} from '@/src/lib/ewb/schemaAdapter';
import type { EwayBillRecord } from '@/src/db/types';

function makeValidEwb(overrides: Partial<EwayBillRecord> = {}): EwayBillRecord {
  const now = new Date().toISOString();
  return {
    uid: 'ewb_test_1',
    createdAt: now,
    updatedAt: now,
    localRefNumber: 'SL-EWB/2026-27/0001',
    financialYear: '2026-27',
    schemaVersion: EWB_SCHEMA_VERSION,
    sourceType: 'standalone',
    status: 'local_draft',
    supplyType: 'O',
    subSupplyType: '1',
    subSupplyDesc: '',
    reasonForTransport: 'Supply',
    transactionType: 1,
    docType: 'INV',
    docNumber: 'INV/26-27/001',
    docDate: '2026-11-15',
    fromGstin: '37AABCU9603R1ZM',
    fromTradeName: 'Stoneledger Supply',
    fromAddress: {
      line1: 'Plot 12, Industrial Area',
      city: 'Kurnool',
      state: 'Andhra Pradesh',
      stateCode: '37',
      pinCode: '518001',
    },
    toGstin: '36AABCU9603R1ZN',
    toTradeName: 'Deccan Poultry Farm',
    toAddress: {
      line1: 'NH-44 Farm Road',
      city: 'Mahabubnagar',
      state: 'Telangana',
      stateCode: '36',
      pinCode: '509001',
    },
    hsnCode: '2521',
    productName: 'Limestone Grit 2-4mm',
    productDescription: 'Feed grade limestone grit',
    quantity: 25,
    unit: 'MT',
    items: [
      {
        id: 'line_1',
        productName: 'Limestone Grit 2-4mm',
        productDesc: 'Feed grade limestone grit',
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
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 3000,
    cessAmount: 0,
    otherValue: 0,
    totalInvoiceValue: 63000,
    transMode: '1',
    transDistanceKm: 185,
    transporterId: '37AABCU9603R1ZM',
    transporterName: 'Sri Balaji Roadways',
    vehicleNumber: 'AP09AB1234',
    vehicleType: 'R',
    transDocNumber: 'LR-101',
    transDocDate: '2026-11-15',
    partBHistory: [],
    validationErrors: [],
    validationWarnings: [],
    portalCheckNotes: [],
    exportCount: 0,
    validityRuleVersion: EWB_VALIDITY_RULE_VERSION,
    notes: '',
    ...overrides,
  };
}

describe('Transport & Freight Engine (Bundle 5)', () => {
  it('validates Indian, BH-series, and unusual vehicle registrations without false rejections', () => {
    expect(validateVehicleRegistration('ap 09 ab-1234')).toEqual({
      valid: true,
      normalized: 'AP09AB1234',
    });
    expect(validateVehicleRegistration('22BH1234AA').valid).toBe(true);

    const unusual = validateVehicleRegistration('OLDTRK99');
    expect(unusual.valid).toBe(true);
    expect(unusual.warning).toBeDefined();

    expect(validateVehicleRegistration('A1').valid).toBe(false);
    expect(validateVehicleRegistration('AP@09#1234').valid).toBe(false);
  });

  it('handles optional expiry dates without inventing missing dates', () => {
    expect(getExpiryStatus(undefined).status).toBe('not_recorded');
    expect(getExpiryStatus('').status).toBe('not_recorded');

    const past = new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 10);
    expect(getExpiryStatus(past).status).toBe('expired');

    const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    expect(getExpiryStatus(soon, 30).status).toBe('expiring_soon');

    const later = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
    expect(getExpiryStatus(later, 30).status).toBe('valid');
  });

  it('enforces valid trip and dispatch lifecycle transitions', () => {
    expect(canTransitionTripStatus('planned', 'assigned')).toBe(true);
    expect(canTransitionTripStatus('completed', 'in_transit')).toBe(false);
    expect(canTransitionTripStatus('cancelled', 'loaded')).toBe(false);
    expect(canTransitionTripStatus('delivered', 'completed')).toBe(true);

    expect(canTransitionDispatchStatus('prepared', 'dispatched')).toBe(true);
    expect(canTransitionDispatchStatus('delivered', 'in_transit')).toBe(false);
    expect(canTransitionDispatchStatus('cancelled', 'dispatched')).toBe(false);
  });

  it('calculates per-trip, per-tonne (with KG normalization), per-km, and opt-in freight GST accurately', () => {
    const perTrip = calculateFreightBreakdown({
      method: 'per_trip',
      rate: 22000,
      loadingCharges: 800,
      unloadingCharges: 700,
      waitingCharges: 500,
      advancePaid: 10000,
    });
    expect(perTrip.agreedFreight).toBe(22000);
    expect(perTrip.totalPayableBeforeTax).toBe(24000);
    expect(perTrip.freightGstAmount).toBe(0);
    expect(perTrip.grandTotalPayable).toBe(24000);
    expect(perTrip.balancePayable).toBe(14000);
    expect(perTrip.paymentStatus).toBe('partial');

    // KG -> MT normalization
    const perTonneFromKg = calculateFreightBreakdown({
      method: 'per_tonne',
      rate: 800,
      quantity: 25500,
      unit: 'KG',
    });
    expect(perTonneFromKg.agreedFreight).toBe(20400);

    // Per km
    const perKm = calculateFreightBreakdown({
      method: 'per_km',
      rate: 75,
      distanceKm: 200,
    });
    expect(perKm.agreedFreight).toBe(15000);

    // RCM: GST computed for record, NOT added to transporter balance
    const rcm = calculateFreightBreakdown({
      method: 'per_trip',
      rate: 20000,
      freightGstApplicable: true,
      freightGstTreatment: 'rcm',
      freightGstRatePercent: 5,
    });
    expect(rcm.freightGstAmount).toBe(1000);
    expect(rcm.grandTotalPayable).toBe(20000);

    // Forward charge: GST added to transporter payable
    const fwd = calculateFreightBreakdown({
      method: 'per_trip',
      rate: 20000,
      freightGstApplicable: true,
      freightGstTreatment: 'forward_charge',
      freightGstRatePercent: 12,
    });
    expect(fwd.freightGstAmount).toBe(2400);
    expect(fwd.grandTotalPayable).toBe(22400);

    // Enabled GST without explicit rate warns and stays 0
    const missingRate = calculateFreightBreakdown({
      method: 'per_trip',
      rate: 20000,
      freightGstApplicable: true,
      freightGstTreatment: 'forward_charge',
      freightGstRatePercent: null,
    });
    expect(missingRate.freightGstAmount).toBe(0);
    expect(missingRate.warnings.length).toBeGreaterThan(0);
  });

  it('computes decimal-safe weighbridge Net = Gross - Tare and enforces override audit', () => {
    const ok = calculateWeighbridgeNet({ grossWeight: 38.455, tareWeight: 12.125 });
    expect(ok.ok).toBe(true);
    expect(ok.netWeight).toBe(26.33);

    const neg = calculateWeighbridgeNet({ grossWeight: 10.5, tareWeight: 12.0 });
    expect(neg.ok).toBe(false);
    expect(neg.errors[0]).toMatch(/negative/i);

    const manualNoReason = calculateWeighbridgeNet({
      grossWeight: 0,
      tareWeight: 0,
      isManualNetWeight: true,
      manualNetWeight: 24.5,
      manualNetReason: 'ok',
    });
    expect(manualNoReason.ok).toBe(false);

    const manualOk = calculateWeighbridgeNet({
      grossWeight: 0,
      tareWeight: 0,
      isManualNetWeight: true,
      manualNetWeight: 24.5,
      manualNetReason: 'Direct quarry net slip verified by supervisor',
    });
    expect(manualOk.ok).toBe(true);
    expect(manualOk.netWeight).toBe(24.5);
    expect(manualOk.isManualNetWeight).toBe(true);
  });
});

describe('E-Way Bill Offline Validation & NIC 1.0.1121 Schema Adapter (Bundle 5)', () => {
  it('passes 3-tier validation for a complete inter-state EWB draft and lists portal-only checks', () => {
    const report = validateEwayBillRecord(makeValidEwb());
    expect(report.isValidLocally).toBe(true);
    expect(report.partAComplete).toBe(true);
    expect(report.partBComplete).toBe(true);
    expect(report.structuralErrors).toHaveLength(0);
    expect(report.portalChecks.length).toBeGreaterThan(0);
  });

  it('flags missing HSN, GSTIN/state mismatch, simultaneous CGST+IGST, and tax total mismatch', () => {
    const bad = makeValidEwb({
      fromGstin: '29AABCU9603R1ZM', // state 29 != 37
      cgstAmount: 1000,
      igstAmount: 3000,
      totalInvoiceValue: 99999,
      items: [
        {
          id: 'i1',
          productName: 'Limestone Powder',
          productDesc: 'Limestone Powder',
          hsnCode: '',
          quantity: 10,
          qtyUnit: 'MT',
          taxableAmount: 60000,
          cgstRate: 0,
          sgstRate: 0,
          igstRate: 5,
          cessRate: 0,
        },
      ],
    });
    const report = validateEwayBillRecord(bad);
    expect(report.isValidLocally).toBe(false);
    expect(report.structuralErrors.some((e) => e.includes('state code'))).toBe(true);
    expect(report.structuralErrors.some((e) => e.includes('HSN code is missing'))).toBe(true);
    expect(report.structuralErrors.some((e) => e.includes('simultaneously'))).toBe(true);
    expect(report.structuralErrors.some((e) => e.includes('does not match'))).toBe(true);
  });

  it('distinguishes Part A complete from Part B pending when vehicle is blank but transporterId is present', () => {
    const partAOnly = makeValidEwb({ vehicleNumber: '', transporterId: '37AABCU9603R1ZM' });
    const report = validateEwayBillRecord(partAOnly);
    expect(report.partAComplete).toBe(true);
    expect(report.partBComplete).toBe(false);
    expect(report.isValidLocally).toBe(true);
    expect(report.businessWarnings.some((w) => w.includes('Part B pending'))).toBe(true);
  });

  it('maps records to NIC Bulk JSON schema 1.0.1121 envelope with DD/MM/YYYY dates and state codes', () => {
    const { envelope, errors } = buildNicBulkExportPayload([makeValidEwb()]);
    expect(errors).toHaveLength(0);
    expect(envelope.version).toBe('1.0.1121');
    expect(envelope.billLists).toHaveLength(1);
    const b = envelope.billLists[0];
    expect(b.docDate).toBe('15/11/2026');
    expect(b.fromStateCode).toBe(37);
    expect(b.actFromStateCode).toBe(37);
    expect(b.toStateCode).toBe(36);
    expect(b.actToStateCode).toBe(36);
    expect(b.itemList[0].hsnCode).toBe(2521);
    expect(b.itemList[0].qtyUnit).toBe('MTS');
    expect(validateNicPayloadEnvelope(envelope)).toHaveLength(0);
  });

  it('parses real portal response JSON strictly without fabricating missing fields', () => {
    const validResp = parsePortalResponseJson(
      JSON.stringify({
        results: [
          {
            ewayBillNo: '141009998877',
            ewayBillDate: '15/11/2026 02:15:00 PM',
            validUpto: '16/11/2026 11:59:00 PM',
            docNo: 'INV/26-27/001',
          },
        ],
      })
    );
    expect(validResp.ok).toBe(true);
    expect(validResp.items[0].ewbNumber).toBe('141009998877');
    expect(validResp.items[0].ackNumber).toBeUndefined(); // NEVER fabricated

    expect(parsePortalResponseJson('{bad json').ok).toBe(false);
    expect(parsePortalResponseJson('').ok).toBe(false);
  });

  it('estimates Rule 138 validity days only when distance is supplied', () => {
    expect(estimateRule138ValidityDays({ distanceKm: 0, vehicleType: 'R' }).days).toBeNull();
    expect(estimateRule138ValidityDays({ distanceKm: 185, vehicleType: 'R' }).days).toBe(1);
    expect(estimateRule138ValidityDays({ distanceKm: 450, vehicleType: 'R' }).days).toBe(3);
    expect(estimateRule138ValidityDays({ distanceKm: 45, vehicleType: 'O' }).days).toBe(3);
  });
});
