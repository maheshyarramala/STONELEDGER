import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_DOCUMENT_FORMATS,
  initializeDatabase,
  StoneledgerDatabase,
} from '../database';
import { ALL_TABLE_NAMES, type DocumentSequenceType } from '../types';
import { MIN_PBKDF2_ITERATIONS } from '@/src/lib/backup/crypto';
import {
  createEncryptedBackup,
  decryptAndPreviewBackup,
  executeFullReplaceRestore,
  validateBackupPayload,
} from '@/src/lib/backup';

const PASS = 'VerifyRoundTrip#2026';
const SAFETY_PASS = 'SafetyBackupKey#2026';
const SAMPLE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_ADDR = {
  line1: 'Plot 12, Industrial Area',
  city: 'Hyderabad',
  state: 'Telangana',
  stateCode: '36',
  pinCode: '500001',
};
const SAMPLE_BANK = {
  bankName: 'State Bank',
  accountNumber: '123456789012',
  ifsc: 'SBIN0001234',
  branch: 'Main',
};
const NOW = '2026-08-10T11:30:45.123Z';

function uniqueDb(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

async function seedAll38Tables(targetDb: StoneledgerDatabase): Promise<Record<string, number>> {
  const bSnap = {
    legalName: 'AllTables Minerals Pvt Ltd',
    tradeName: 'AllTables Minerals',
    gstin: '36AABCA1234A1Z5',
    pan: 'AABCA1234A',
    address: SAMPLE_ADDR,
    mobile: '9000000001',
    email: 'owner@example.invalid',
    bankDetails: SAMPLE_BANK,
    logoDataUrl: SAMPLE_PNG,
    authorizedSignatory: 'Managing Director',
  };
  const cSnap = {
    uid: 'cust_all_1',
    legalName: 'Alpha Poultry Farm',
    gstin: '36BBBBB1111B1Z2',
    address: SAMPLE_ADDR,
  };
  const sSnap = {
    uid: 'sup_all_1',
    legalName: 'Quarry Plant One',
    gstin: '36CCCCC2222C1Z3',
    address: SAMPLE_ADDR,
  };

  await targetDb.businessProfiles.put({
    id: 7,
    uid: 'bp_all_1',
    ...bSnap,
    signatureDataUrl: SAMPLE_PNG,
    activeFinancialYear: '2026-27',
    invoiceNumberingFormat: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
    documentFormats: {},
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.customers.put({
    id: 11,
    uid: 'cust_all_1',
    legalName: 'Alpha Poultry Farm',
    tradeName: 'Alpha Farm',
    gstin: '36BBBBB1111B1Z2',
    contactPerson: 'Manager',
    mobile: '9000000002',
    email: 'alpha@example.invalid',
    billingAddress: SAMPLE_ADDR,
    deliveryAddresses: [],
    paymentTermsDays: 15,
    openingBalance: 12345.67,
    openingBalanceType: 'dr',
    notes: 'Precision decimal check',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.suppliers.put({
    id: 13,
    uid: 'sup_all_1',
    factoryName: 'Quarry Plant One',
    legalName: 'Quarry Plant One LLP',
    gstin: '36CCCCC2222C1Z3',
    contactPerson: 'Plant Head',
    phone: '9000000003',
    email: 'quarry@example.invalid',
    address: SAMPLE_ADDR,
    locations: [],
    paymentTermsDays: 10,
    openingBalance: 5432.15,
    openingBalanceType: 'cr',
    notes: '',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.products.put({
    id: 17,
    uid: 'prod_all_1',
    name: 'Limestone Powder',
    limestoneVariety: 'Layer Grade',
    description: 'Fine calcium grit',
    hsnCode: '2521',
    unit: 'MT',
    gstRatePercent: 5,
    gstRateVerified: true,
    purchaseRate: 1150.25,
    sellingRate: 1475.75,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.purchaseOrders.put({
    id: 19,
    uid: 'po_all_1',
    orderNumber: 'SL-PO/2026-27/0001',
    financialYear: '2026-27',
    orderDate: '2026-08-01',
    transactionModel: 'purchase_resale',
    supplierUid: 'sup_all_1',
    supplierNameSnapshot: 'Quarry Plant One',
    items: [],
    totalQuantity: 25.375,
    receivedQuantity: 10.125,
    remainingQuantity: 15.25,
    subtotal: 29187.59,
    discountTotal: 0,
    taxableValue: 29187.59,
    cgstTotal: 729.69,
    sgstTotal: 729.69,
    igstTotal: 0,
    roundOff: 0.03,
    totalAmount: 30647,
    status: 'partially_fulfilled',
    paymentStatus: 'unpaid',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.salesOrders.put({
    id: 23,
    uid: 'so_all_1',
    orderNumber: 'SL-SO/2026-27/0001',
    financialYear: '2026-27',
    orderDate: '2026-08-02',
    transactionModel: 'purchase_resale',
    customerUid: 'cust_all_1',
    billingPartyUid: 'cust_all_1',
    customerNameSnapshot: 'Alpha Poultry Farm',
    items: [],
    totalQuantity: 25.375,
    dispatchedQuantity: 10.125,
    remainingQuantity: 15.25,
    subtotal: 37447.16,
    discountTotal: 0,
    taxableValue: 37447.16,
    cgstTotal: 936.18,
    sgstTotal: 936.18,
    igstTotal: 0,
    roundOff: -0.52,
    totalAmount: 39319,
    paymentTermsDays: 15,
    status: 'partially_fulfilled',
    paymentStatus: 'partial',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.orderFulfillments.put({
    id: 29,
    uid: 'ful_all_1',
    orderType: 'sales',
    orderUid: 'so_all_1',
    orderNumber: 'SL-SO/2026-27/0001',
    idempotencyKey: 'idem_ful_1',
    eventType: 'delivery',
    eventDate: '2026-08-03',
    referenceNumber: 'REF-1',
    vehicleNumber: 'TS09AB1234',
    totalQuantity: 10.125,
    shortQuantity: 0,
    cancelledQuantity: 0,
    unit: 'MT',
    normalizedMT: 10.125,
    overrideAuthorized: false,
    lineAllocations: [],
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.purchaseInvoices.put({
    id: 31,
    uid: 'pi_all_1',
    invoiceNumber: 'SL-PI/2026-27/0001',
    supplierInvoiceNumber: 'QPO/26/88',
    financialYear: '2026-27',
    invoiceDate: '2026-08-04',
    transactionModel: 'purchase_resale',
    purchaseOrderUid: 'po_all_1',
    supplierUid: 'sup_all_1',
    supplierSnapshot: sSnap,
    placeOfSupplyStateCode: '36',
    isInterState: false,
    items: [],
    taxableValue: 11646.28,
    cgstTotal: 291.16,
    sgstTotal: 291.16,
    igstTotal: 0,
    roundOff: 0.4,
    totalAmount: 12229,
    paidAmount: 2000,
    balanceDue: 10229,
    isImmutable: true,
    status: 'partially_paid',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.salesInvoices.put({
    id: 37,
    uid: 'si_all_1',
    invoiceNumber: 'SL-INV/2026-27/0001',
    financialYear: '2026-27',
    invoiceDate: '2026-08-05',
    documentKind: 'tax_invoice',
    transactionModel: 'purchase_resale',
    salesOrderUid: 'so_all_1',
    dispatchUids: ['disp_all_1'],
    businessSnapshot: bSnap,
    customerUid: 'cust_all_1',
    billToSnapshot: cSnap,
    shipToSnapshot: cSnap,
    placeOfSupplyStateCode: '36',
    isInterState: false,
    reverseCharge: false,
    items: [],
    taxableValue: 14941.97,
    cgstTotal: 373.55,
    sgstTotal: 373.55,
    igstTotal: 0,
    roundOff: -0.07,
    totalAmount: 15689,
    receivedAmount: 5000,
    balanceDue: 10689,
    isImmutable: true,
    status: 'partially_paid',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.documentSnapshots.put({
    id: 41,
    uid: 'snap_all_1',
    documentType: 'tax_invoice',
    documentUid: 'si_all_1',
    documentNumber: 'SL-INV/2026-27/0001',
    financialYear: '2026-27',
    snapshotVersion: 1,
    businessSnapshot: bSnap,
    partySnapshot: cSnap,
    documentPayloadJson: JSON.stringify({ totalAmount: 15689, date: '2026-08-05' }),
    sealedAt: NOW,
  });

  await targetDb.documentSequenceHistory.put({
    id: 43,
    uid: 'seqh_all_1',
    sequenceKey: 'sales_invoice::2026-27',
    documentType: 'sales_invoice',
    financialYear: '2026-27',
    sequenceValue: 1,
    documentNumber: 'SL-INV/2026-27/0001',
    entityUid: 'si_all_1',
    event: 'finalized',
    timestamp: NOW,
  });

  await targetDb.documentRelations.put({
    id: 47,
    uid: 'rel_all_1',
    sourceType: 'sales_order',
    sourceUid: 'so_all_1',
    sourceNumber: 'SL-SO/2026-27/0001',
    targetType: 'sales_invoice',
    targetUid: 'si_all_1',
    targetNumber: 'SL-INV/2026-27/0001',
    relationType: 'order_to_invoice',
    createdAt: NOW,
  });

  await targetDb.transporters.put({
    id: 53,
    uid: 'tr_all_1',
    name: 'Fast Wheels Transport',
    gstin: '36DDDDD3333D1Z4',
    transporterId: '36DDDDD3333D1Z4',
    contactPerson: 'Owner',
    phone: '9000000004',
    address: 'Ring Rd',
    notes: '',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.vehicles.put({
    id: 59,
    uid: 'veh_all_1',
    registrationNumber: 'TS09AB1234',
    vehicleType: 'Tipper',
    capacityMT: 25,
    ownerName: 'Fast Wheels',
    ownerPhone: '9000000004',
    transporterUid: 'tr_all_1',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.drivers.put({
    id: 61,
    uid: 'drv_all_1',
    name: 'Driver One',
    mobile: '9000000005',
    drivingLicenceRef: 'TS09-2020-001',
    transporterUid: 'tr_all_1',
    notes: '',
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.trips.put({
    id: 67,
    uid: 'trip_all_1',
    tripNumber: 'SL-TRP/2026-27/0001',
    financialYear: '2026-27',
    loadingDate: '2026-08-03',
    transactionModel: 'purchase_resale',
    purchaseOrderUid: 'po_all_1',
    salesOrderUid: 'so_all_1',
    vehicleUid: 'veh_all_1',
    vehicleNumberSnapshot: 'TS09AB1234',
    driverUid: 'drv_all_1',
    transporterUid: 'tr_all_1',
    loadingWeightMT: 10.125,
    emptyWeightMT: 11.2,
    grossWeightMT: 21.325,
    netWeightMT: 10.125,
    freightAmount: 4500.5,
    loadingExpenses: 300,
    unloadingExpenses: 250,
    otherExpenses: 0,
    totalTripExpenses: 5050.5,
    status: 'delivered',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.lorryHires.put({
    id: 71,
    uid: 'lh_all_1',
    voucherNumber: 'SL-LHV/2026-27/0001',
    financialYear: '2026-27',
    hireDate: '2026-08-03',
    tripUid: 'trip_all_1',
    transporterUid: 'tr_all_1',
    transporterNameSnapshot: 'Fast Wheels Transport',
    vehicleUid: 'veh_all_1',
    vehicleNumberSnapshot: 'TS09AB1234',
    driverUid: 'drv_all_1',
    driverNameSnapshot: 'Driver One',
    originLocation: 'Tandur',
    destinationLocation: 'Hyderabad',
    quantity: 10.125,
    unit: 'MT',
    freightMethod: 'per_trip',
    freightRate: 4500.5,
    agreedFreight: 4500.5,
    loadingCharges: 300,
    unloadingCharges: 250,
    waitingCharges: 0,
    otherExpenses: 0,
    totalPayableBeforeTax: 5050.5,
    freightGstApplicable: false,
    freightGstAmount: 0,
    grandTotalPayable: 5050.5,
    advancePaid: 1000,
    balancePayable: 4050.5,
    paymentStatus: 'partial',
    attachmentName: 'lh.png',
    attachmentDataUrl: SAMPLE_PNG,
    notes: '',
    status: 'confirmed',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.dispatches.put({
    id: 73,
    uid: 'disp_all_1',
    challanNumber: 'SL-DC/2026-27/0001',
    financialYear: '2026-27',
    dispatchDate: '2026-08-03',
    salesOrderUid: 'so_all_1',
    salesInvoiceUid: 'si_all_1',
    tripUid: 'trip_all_1',
    vehicleNumber: 'TS09AB1234',
    dispatchedQuantityMT: 10.125,
    receivedQuantityMT: 10.125,
    shortQuantityMT: 0,
    rejectedQuantityMT: 0,
    status: 'delivered',
    attachmentName: 'pod.png',
    attachmentDataUrl: SAMPLE_PNG,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.deliveryChallans.put({
    id: 79,
    uid: 'dc_all_1',
    challanNumber: 'SL-DC/2026-27/0002',
    financialYear: '2026-27',
    challanDate: '2026-08-03',
    reasonForMovement: 'Supply',
    salesOrderUid: 'so_all_1',
    dispatchUid: 'disp_all_1',
    tripUid: 'trip_all_1',
    consignorName: 'AllTables Minerals',
    consignorAddress: SAMPLE_ADDR,
    consigneeName: 'Alpha Poultry Farm',
    deliveryAddress: SAMPLE_ADDR,
    transporterName: 'Fast Wheels Transport',
    vehicleNumber: 'TS09AB1234',
    items: [],
    totalQuantity: 10.125,
    unit: 'MT',
    remarks: '',
    status: 'delivered',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.weighments.put({
    id: 83,
    uid: 'wg_all_1',
    slipNumber: 'WB-99',
    weighmentDate: '2026-08-03',
    tripUid: 'trip_all_1',
    dispatchUid: 'disp_all_1',
    vehicleNumber: 'TS09AB1234',
    weighbridgeName: 'Highway Bridge',
    emptyWeightMT: 11.2,
    grossWeightMT: 21.325,
    netWeightMT: 10.125,
    slipAttachmentName: 'slip.png',
    slipAttachmentDataUrl: SAMPLE_PNG,
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.ewayBills.put({
    id: 89,
    uid: 'ewb_all_1',
    localRefNumber: 'SL-EWB/2026-27/0001',
    financialYear: '2026-27',
    schemaVersion: '1.0.0421',
    sourceType: 'sales_invoice',
    sourceUid: 'si_all_1',
    status: 'local_draft',
    supplyType: 'O',
    subSupplyType: '1',
    docType: 'INV',
    docNumber: 'SL-INV/2026-27/0001',
    docDate: '05/08/2026',
    fromGstin: '36AABCA1234A1Z5',
    fromTradeName: 'AllTables Minerals',
    fromAddress: SAMPLE_ADDR,
    toGstin: '36BBBBB1111B1Z2',
    toTradeName: 'Alpha Poultry Farm',
    toAddress: SAMPLE_ADDR,
    hsnCode: '2521',
    productName: 'Limestone',
    productDescription: 'Powder',
    quantity: 10.125,
    unit: 'MTS',
    taxableValue: 14941.97,
    cgstAmount: 373.55,
    sgstAmount: 373.55,
    igstAmount: 0,
    totalInvoiceValue: 15689,
    transMode: '1',
    transDistanceKm: 130,
    transporterId: '36DDDDD3333D1Z4',
    transporterName: 'Fast Wheels Transport',
    vehicleNumber: 'TS09AB1234',
    vehicleType: 'R',
    transDocNumber: '',
    transDocDate: '',
    validationErrors: [],
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.ewayBillEvents.put({
    id: 97,
    uid: 'ewbe_all_1',
    ewayBillUid: 'ewb_all_1',
    eventType: 'draft_created',
    summary: 'Draft created',
    actor: 'owner',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.ewayBillExports.put({
    id: 101,
    uid: 'ewbx_all_1',
    exportRef: 'EXP-1',
    schemaVersion: '1.0.0421',
    exportMode: 'single',
    recordUids: ['ewb_all_1'],
    localRefNumbers: ['SL-EWB/2026-27/0001'],
    fileName: 'ewb.json',
    payloadJson: '{}',
    exportedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.ewayBillResponses.put({
    id: 103,
    uid: 'ewbr_all_1',
    ewayBillUid: 'ewb_all_1',
    localRefNumber: 'SL-EWB/2026-27/0001',
    importStatus: 'matched',
    rawJson: '{}',
    importedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.payments.put({
    id: 107,
    uid: 'pay_all_1',
    referenceNumber: 'SL-REC/2026-27/0001',
    financialYear: '2026-27',
    paymentType: 'customer_receipt',
    direction: 'received_from_customer',
    partyType: 'customer',
    partyUid: 'cust_all_1',
    partyNameSnapshot: 'Alpha Poultry Farm',
    paymentDate: '2026-08-06',
    mode: 'bank_transfer',
    amount: 5000,
    allocatedAmount: 5000,
    unallocatedAmount: 0,
    allocations: [{ invoiceUid: 'si_all_1', invoiceNumber: 'SL-INV/2026-27/0001', allocatedAmount: 5000 }],
    attachmentName: 'utr.png',
    attachmentDataUrl: SAMPLE_PNG,
    status: 'posted',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.paymentAllocations.put({
    id: 109,
    uid: 'palloc_all_1',
    paymentUid: 'pay_all_1',
    paymentRefNumber: 'SL-REC/2026-27/0001',
    partyType: 'customer',
    partyUid: 'cust_all_1',
    targetType: 'sales_invoice',
    targetUid: 'si_all_1',
    targetNumber: 'SL-INV/2026-27/0001',
    allocatedAmount: 5000,
    allocationDate: '2026-08-06',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.paymentEvents.put({
    id: 113,
    uid: 'pevt_all_1',
    paymentUid: 'pay_all_1',
    paymentRefNumber: 'SL-REC/2026-27/0001',
    eventType: 'created',
    summary: 'Payment created',
    actor: 'owner',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.advances.put({
    id: 127,
    uid: 'adv_all_1',
    advanceNumber: 'SL-ADV/2026-27/0001',
    financialYear: '2026-27',
    partyType: 'customer',
    partyUid: 'cust_all_1',
    partyNameSnapshot: 'Alpha Poultry Farm',
    advanceDate: '2026-08-01',
    direction: 'received',
    mode: 'upi',
    originalAmount: 2500.5,
    adjustedAmount: 500.25,
    availableBalance: 2000.25,
    status: 'partially_adjusted',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.advanceAllocations.put({
    id: 131,
    uid: 'aalloc_all_1',
    advanceUid: 'adv_all_1',
    advanceNumber: 'SL-ADV/2026-27/0001',
    partyType: 'customer',
    partyUid: 'cust_all_1',
    targetType: 'sales_invoice',
    targetUid: 'si_all_1',
    targetNumber: 'SL-INV/2026-27/0001',
    allocatedAmount: 500.25,
    allocationDate: '2026-08-05',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.expenseCategories.put({
    id: 137,
    uid: 'ecat_all_1',
    slug: 'weighbridge_custom',
    label: 'Weighbridge Custom',
    isSystem: false,
    isTransportCategory: true,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.expenses.put({
    id: 139,
    uid: 'exp_all_1',
    expenseNumber: 'SL-EXP/2026-27/0001',
    financialYear: '2026-27',
    expenseDate: '2026-08-03',
    category: 'weighbridge_custom',
    amount: 275.5,
    paymentMode: 'cash',
    paidTo: 'Highway Bridge',
    attachmentName: 'bill.png',
    attachmentDataUrl: SAMPLE_PNG,
    status: 'posted',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.receipts.put({
    id: 149,
    uid: 'rcpt_all_1',
    receiptNumber: 'SL-REC/2026-27/0001',
    financialYear: '2026-27',
    paymentUid: 'pay_all_1',
    customerUid: 'cust_all_1',
    customerNameSnapshot: 'Alpha Poultry Farm',
    receiptDate: '2026-08-06',
    amount: 5000,
    mode: 'bank_transfer',
    businessSnapshot: bSnap,
    status: 'issued',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.openingBalances.put({
    id: 151,
    uid: 'ob_all_1',
    uniqueKey: '2026-27::customer::cust_all_1',
    financialYear: '2026-27',
    accountType: 'customer',
    partyUid: 'cust_all_1',
    accountLabel: 'Alpha Poultry Farm',
    effectiveDate: '2026-04-01',
    amount: 12345.67,
    balanceType: 'dr',
    sourceDescription: 'Prior FY closing',
    confirmedByUser: true,
    status: 'active',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.financialAdjustments.put({
    id: 157,
    uid: 'fadj_all_1',
    adjustmentNumber: 'SL-ADJ/2026-27/0001',
    financialYear: '2026-27',
    adjustmentDate: '2026-08-07',
    partyType: 'customer',
    partyUid: 'cust_all_1',
    partyNameSnapshot: 'Alpha Poultry Farm',
    adjustmentType: 'credit',
    amount: 100.25,
    reason: 'Rounding settlement',
    status: 'posted',
    notes: '',
    createdAt: NOW,
    updatedAt: NOW,
  });

  await targetDb.auditLogs.put({
    id: 163,
    uid: 'aud_all_1',
    timestamp: NOW,
    entityType: 'salesInvoice',
    entityUid: 'si_all_1',
    action: 'finalize',
    summary: 'Finalized invoice SL-INV/2026-27/0001',
  });

  // Update all 17 document sequences to non-zero values
  const seqTypes = Object.keys(DEFAULT_DOCUMENT_FORMATS) as DocumentSequenceType[];
  let seqVal = 1;
  for (const docType of seqTypes) {
    const key = `${docType}::2026-27`;
    const row = await targetDb.documentSequences.where('key').equals(key).first();
    if (row && row.id !== undefined) {
      await targetDb.documentSequences.update(row.id, { currentValue: seqVal++ });
    }
  }

  const counts: Record<string, number> = {};
  for (const t of ALL_TABLE_NAMES) {
    counts[t] = await targetDb.table(t).count();
  }
  return counts;
}

describe('Bundle 7 Final Production Verification — All 38 Tables & Recovery Safety', () => {
  let srcDb: StoneledgerDatabase;
  let dstDb: StoneledgerDatabase;

  beforeEach(async () => {
    srcDb = new StoneledgerDatabase(uniqueDb('sl_ver_src'));
    dstDb = new StoneledgerDatabase(uniqueDb('sl_ver_dst'));
    await initializeDatabase(srcDb);
    await initializeDatabase(dstDb);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    srcDb.close();
    dstDb.close();
    await srcDb.delete();
    await dstDb.delete();
  });

  it('round-trips all 38 tables, all 17 sequences, primary IDs, decimals, dates, attachments, snapshots, and audit logs with zero secret leaks', async () => {
    const srcCounts = await seedAll38Tables(srcDb);
    for (const tableName of ALL_TABLE_NAMES) {
      expect(srcCounts[tableName], `table ${tableName} must be seeded`).toBeGreaterThan(0);
    }
    expect(srcCounts.documentSequences).toBe(17);

    const backup = await createEncryptedBackup(PASS, srcDb, {
      iterations: MIN_PBKDF2_ITERATIONS,
      recordHistory: false,
      markLastBackup: true,
    });

    // No plaintext passphrase or sensitive strings in encrypted container
    expect(backup.jsonText).not.toContain(PASS);
    expect(backup.jsonText).not.toContain('Alpha Poultry Farm');
    expect(backup.jsonText).not.toContain('123456789012');

    const preview = await decryptAndPreviewBackup(backup.jsonText, PASS, dstDb);
    expect(preview.verification.structureValidated).toBe(true);
    expect(preview.verification.integrityVerified).toBe(true);
    expect(preview.verification.relationshipsPassed).toBe(true);
    expect(preview.verification.sequencesValid).toBe(true);
    expect(preview.verification.attachmentsValid).toBe(true);
    expect(preview.verification.snapshotsValid).toBe(true);
    expect(preview.verification.auditValid).toBe(true);

    const result = await executeFullReplaceRestore(preview, {
      confirmedReplace: true,
      targetDb: dstDb,
      safetyBackupPassphrase: SAFETY_PASS,
      fileName: backup.fileName,
      recordHistory: false,
    });

    expect(result.success).toBe(true);
    expect(result.postRestoreIntegrity.status).toBe('healthy');
    expect(result.postRestoreIntegrity.totalTables).toBe(38);

    // Every single table count matches source (auditLogs gets +1 for the restore audit event)
    for (const tableName of ALL_TABLE_NAMES) {
      const dstCount = await dstDb.table(tableName).count();
      if (tableName === 'auditLogs') {
        expect(dstCount).toBe(srcCounts[tableName] + 1);
      } else {
        expect(dstCount, `restored count mismatch for ${tableName}`).toBe(srcCounts[tableName]);
      }
    }

    // Verify exact primary IDs, decimals, dates, binary attachments, snapshots, and sequences
    const cust = await dstDb.customers.get(11);
    expect(cust?.uid).toBe('cust_all_1');
    expect(cust?.openingBalance).toBe(12345.67);

    const po = await dstDb.purchaseOrders.get(19);
    expect(po?.totalQuantity).toBe(25.375);
    expect(po?.orderDate).toBe('2026-08-01');

    const si = await dstDb.salesInvoices.get(37);
    expect(si?.taxableValue).toBe(14941.97);
    expect(si?.roundOff).toBe(-0.07);
    expect(si?.businessSnapshot.logoDataUrl).toBe(SAMPLE_PNG);

    const bp = await dstDb.businessProfiles.get(7);
    expect(bp?.logoDataUrl).toBe(SAMPLE_PNG);
    expect(bp?.signatureDataUrl).toBe(SAMPLE_PNG);

    const lh = await dstDb.lorryHires.get(71);
    expect(lh?.attachmentDataUrl).toBe(SAMPLE_PNG);

    const disp = await dstDb.dispatches.get(73);
    expect(disp?.attachmentDataUrl).toBe(SAMPLE_PNG);

    const wg = await dstDb.weighments.get(83);
    expect(wg?.slipAttachmentDataUrl).toBe(SAMPLE_PNG);

    const pay = await dstDb.payments.get(107);
    expect(pay?.attachmentDataUrl).toBe(SAMPLE_PNG);

    const exp = await dstDb.expenses.get(139);
    expect(exp?.attachmentDataUrl).toBe(SAMPLE_PNG);

    const snap = await dstDb.documentSnapshots.get(41);
    expect(JSON.parse(snap!.documentPayloadJson).totalAmount).toBe(15689);

    const seqRows = await dstDb.documentSequences.toArray();
    expect(seqRows.length).toBe(17);
    const values = seqRows.map((s) => s.currentValue).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: 17 }, (_, i) => i + 1));

    // Confirm no passphrase stored in settings or auditLogs
    const settingsText = JSON.stringify(await dstDb.settings.toArray());
    const auditText = JSON.stringify(await dstDb.auditLogs.toArray());
    expect(settingsText).not.toContain(PASS);
    expect(settingsText).not.toContain(SAFETY_PASS);
    expect(auditText).not.toContain(PASS);
    expect(auditText).not.toContain(SAFETY_PASS);
  });

  it('produces a decryptable, restorable pre-restore safety backup and recovers cleanly from simulated mid-restore write failure', async () => {
    // Seed existing data in dstDb BEFORE restore
    await dstDb.customers.put({
      id: 1,
      uid: 'cust_keep',
      legalName: 'Existing Safe Farm',
      tradeName: 'Safe Farm',
      gstin: '36EEEEE5555E1Z1',
      contactPerson: 'Keeper',
      mobile: '9111111111',
      email: 'keep@example.invalid',
      billingAddress: SAMPLE_ADDR,
      deliveryAddresses: [],
      paymentTermsDays: 7,
      openingBalance: 9999.99,
      openingBalanceType: 'dr',
      notes: 'Must survive failure',
      isActive: true,
      createdAt: NOW,
      updatedAt: NOW,
    });

    // Seed replacement data in srcDb
    await seedAll38Tables(srcDb);
    const incomingBackup = await createEncryptedBackup(PASS, srcDb, {
      iterations: MIN_PBKDF2_ITERATIONS,
      recordHistory: false,
      markLastBackup: false,
    });
    const preview = await decryptAndPreviewBackup(incomingBackup.jsonText, PASS, dstDb);

    // 1. Trigger a real IndexedDB ConstraintError mid-restore on salesInvoices
    // (after earlier tables like businessProfiles/customers/suppliers have already been cleared & rewritten inside the rw transaction)
    const failingPreview = structuredClone(preview);
    const firstInv = (failingPreview.payload.tables.salesInvoices[0] as Record<string, unknown>);
    failingPreview.payload.tables.salesInvoices.push({
      ...firstInv,
      id: 999,
      uid: 'si_dup_trigger',
      // Same unique &invoiceNumber forces real IndexedDB ConstraintError inside the rw transaction!
    });

    await expect(
      executeFullReplaceRestore(failingPreview, {
        confirmedReplace: true,
        targetDb: dstDb,
        safetyBackupPassphrase: SAFETY_PASS,
        recordHistory: false,
      })
    ).rejects.toThrow(/previous local data was preserved/i);

    // Verify dstDb still contains ONLY the original pre-restore customer (no partial replacement)
    expect(await dstDb.customers.count()).toBe(1);
    expect((await dstDb.customers.get(1))?.legalName).toBe('Existing Safe Farm');
    expect(await dstDb.salesInvoices.count()).toBe(0);
    expect(await dstDb.suppliers.count()).toBe(0);

    // 2. Now run real restore, then restore the returned pre-restore safety backup into a clean DB to prove recoverability!
    const realRestore = await executeFullReplaceRestore(preview, {
      confirmedReplace: true,
      targetDb: dstDb,
      safetyBackupPassphrase: SAFETY_PASS,
      recordHistory: false,
    });
    expect(realRestore.safetyBackupBlob).toBeTruthy();
    expect(await dstDb.customers.count()).toBe(1);
    expect((await dstDb.customers.get(11))?.legalName).toBe('Alpha Poultry Farm');

    const safetyText = await realRestore.safetyBackupBlob!.text();
    const safetyPreview = await decryptAndPreviewBackup(safetyText, SAFETY_PASS, dstDb);
    expect(safetyPreview.sourceSchemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(safetyPreview.sourceCounts.customers).toBe(1);

    const recovered = await executeFullReplaceRestore(safetyPreview, {
      confirmedReplace: true,
      targetDb: dstDb,
      safetyBackupPassphrase: SAFETY_PASS,
      recordHistory: false,
    });
    expect(recovered.success).toBe(true);
    expect((await dstDb.customers.get(1))?.legalName).toBe('Existing Safe Farm');
    expect(await dstDb.salesInvoices.count()).toBe(0);
  });

  it('rejects invalid payload structures and flags corrupted attachments', () => {
    const bad = validateBackupPayload({ format: 'WRONG', schemaVersion: 0, tables: 'nope' });
    expect(bad.structureValidated).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);

    const corruptAttachment = validateBackupPayload(
      {
        format: 'STONELEDGER_DB_PAYLOAD',
        schemaVersion: CURRENT_SCHEMA_VERSION,
        appVersion: '1.0.0',
        exportedAt: NOW,
        activeFinancialYear: '2026-27',
        databaseName: 'stoneledger_erp_db',
        tables: {
          expenses: [{ uid: 'e1', attachmentDataUrl: 'corrupted-not-data-url' }],
        },
      },
      { encryptionCompleted: true, integrityVerified: true }
    );
    expect(corruptAttachment.attachmentsValid).toBe(false);
    expect(corruptAttachment.warnings.some((w) => w.includes('Attachment issue'))).toBe(true);
  });
});
