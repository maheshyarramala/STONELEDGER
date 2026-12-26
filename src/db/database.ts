import Dexie, { type Table } from 'dexie';
import { getFinancialYear } from '../lib/format';
import type {
  AdvanceAllocationRecord,
  AdvanceRecord,
  AppSettings,
  AuditLogEntry,
  BusinessProfile,
  Customer,
  DeliveryChallan,
  Dispatch,
  DocumentFormatConfig,
  DocumentRelation,
  DocumentSequence,
  DocumentSequenceHistoryEntry,
  DocumentSequenceType,
  DocumentSnapshotRecord,
  Driver,
  EwayBillEvent,
  EwayBillExportRecord,
  EwayBillImportedResponse,
  EwayBillRecord,
  ExpenseCategoryRecord,
  ExpenseRecord,
  FinancialAdjustmentRecord,
  FinancialReportSettings,
  LorryHireRecord,
  OpeningBalanceRecord,
  OrderFulfillment,
  PaymentAllocationRecord,
  PaymentEventRecord,
  PaymentRecord,
  Product,
  PurchaseInvoice,
  PurchaseOrder,
  ReceiptRecord,
  SalesInvoice,
  SalesOrder,
  Supplier,
  Transporter,
  Trip,
  Vehicle,
  Weighment,
} from './types';

export const DEFAULT_DOCUMENT_FORMATS: Record<DocumentSequenceType, DocumentFormatConfig> = {
  sales_invoice: { prefix: 'SL-INV', padding: 4, includeFY: true, separator: '/' },
  purchase_invoice: { prefix: 'SL-PI', padding: 4, includeFY: true, separator: '/' },
  proforma_invoice: { prefix: 'SL-PRO', padding: 4, includeFY: true, separator: '/' },
  sales_order: { prefix: 'SL-SO', padding: 4, includeFY: true, separator: '/' },
  purchase_order: { prefix: 'SL-PO', padding: 4, includeFY: true, separator: '/' },
  delivery_challan: { prefix: 'SL-DC', padding: 4, includeFY: true, separator: '/' },
  credit_note: { prefix: 'SL-CN', padding: 4, includeFY: true, separator: '/' },
  debit_note: { prefix: 'SL-DN', padding: 4, includeFY: true, separator: '/' },
  payment_receipt: { prefix: 'SL-REC', padding: 4, includeFY: true, separator: '/' },
  lorry_hire_voucher: { prefix: 'SL-LHV', padding: 4, includeFY: true, separator: '/' },
  trip_sheet: { prefix: 'SL-TRP', padding: 4, includeFY: true, separator: '/' },
  ewb_draft: { prefix: 'SL-EWB', padding: 4, includeFY: true, separator: '/' },
  supplier_payment_voucher: { prefix: 'SL-SPV', padding: 4, includeFY: true, separator: '/' },
  transporter_payment_voucher: { prefix: 'SL-TPV', padding: 4, includeFY: true, separator: '/' },
  expense_voucher: { prefix: 'SL-EXP', padding: 4, includeFY: true, separator: '/' },
  advance_voucher: { prefix: 'SL-ADV', padding: 4, includeFY: true, separator: '/' },
  financial_adjustment: { prefix: 'SL-ADJ', padding: 4, includeFY: true, separator: '/' },
};

export const DOCUMENT_TYPE_LABELS: Record<DocumentSequenceType, string> = {
  sales_invoice: 'Tax Invoice',
  purchase_invoice: 'Purchase Invoice Record',
  proforma_invoice: 'Proforma Invoice',
  sales_order: 'Sales Order',
  purchase_order: 'Purchase Order',
  delivery_challan: 'Delivery Challan',
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
  payment_receipt: 'Payment Receipt',
  lorry_hire_voucher: 'Lorry Hire Voucher',
  trip_sheet: 'Transport Trip Sheet',
  ewb_draft: 'E-Way Bill Draft Ref',
  supplier_payment_voucher: 'Supplier Payment Voucher',
  transporter_payment_voucher: 'Transporter Payment Voucher',
  expense_voucher: 'Expense Voucher',
  advance_voucher: 'Advance Voucher',
  financial_adjustment: 'Financial Adjustment',
};

export class StoneledgerDatabase extends Dexie {
  businessProfiles!: Table<BusinessProfile, number>;
  customers!: Table<Customer, number>;
  suppliers!: Table<Supplier, number>;
  products!: Table<Product, number>;
  purchaseOrders!: Table<PurchaseOrder, number>;
  salesOrders!: Table<SalesOrder, number>;
  orderFulfillments!: Table<OrderFulfillment, number>;
  purchaseInvoices!: Table<PurchaseInvoice, number>;
  salesInvoices!: Table<SalesInvoice, number>;
  documentSnapshots!: Table<DocumentSnapshotRecord, number>;
  documentSequenceHistory!: Table<DocumentSequenceHistoryEntry, number>;
  documentRelations!: Table<DocumentRelation, number>;
  transporters!: Table<Transporter, number>;
  vehicles!: Table<Vehicle, number>;
  drivers!: Table<Driver, number>;
  lorryHires!: Table<LorryHireRecord, number>;
  trips!: Table<Trip, number>;
  dispatches!: Table<Dispatch, number>;
  deliveryChallans!: Table<DeliveryChallan, number>;
  weighments!: Table<Weighment, number>;
  ewayBills!: Table<EwayBillRecord, number>;
  ewayBillEvents!: Table<EwayBillEvent, number>;
  ewayBillExports!: Table<EwayBillExportRecord, number>;
  ewayBillResponses!: Table<EwayBillImportedResponse, number>;
  payments!: Table<PaymentRecord, number>;
  paymentAllocations!: Table<PaymentAllocationRecord, number>;
  paymentEvents!: Table<PaymentEventRecord, number>;
  advances!: Table<AdvanceRecord, number>;
  advanceAllocations!: Table<AdvanceAllocationRecord, number>;
  expenseCategories!: Table<ExpenseCategoryRecord, number>;
  expenses!: Table<ExpenseRecord, number>;
  receipts!: Table<ReceiptRecord, number>;
  openingBalances!: Table<OpeningBalanceRecord, number>;
  financialAdjustments!: Table<FinancialAdjustmentRecord, number>;
  financialSettings!: Table<FinancialReportSettings, string>;
  documentSequences!: Table<DocumentSequence, number>;
  auditLogs!: Table<AuditLogEntry, number>;
  settings!: Table<AppSettings, string>;

  constructor(databaseName: string = 'stoneledger_erp_db') {
    super(databaseName);

    this.version(1).stores({
      businessProfiles: '++id, &uid, gstin, isActive, updatedAt',
      customers: '++id, &uid, legalName, tradeName, gstin, isActive, updatedAt',
      suppliers: '++id, &uid, factoryName, legalName, gstin, isActive, updatedAt',
      products: '++id, &uid, name, hsnCode, isActive, updatedAt',
      purchaseOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, supplierUid, status, paymentStatus, updatedAt',
      salesOrders:
        '++id, &uid, &orderNumber, financialYear, orderDate, customerUid, billingPartyUid, status, paymentStatus, updatedAt',
      purchaseInvoices:
        '++id, &uid, &invoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
      salesInvoices:
        '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, customerUid, salesOrderUid, status, updatedAt',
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

    // Schema v2 (Bundle 2): Adds master metadata defaults & extra indexes while preserving all v1 records
    this.version(2)
      .stores({
        businessProfiles: '++id, &uid, gstin, isActive, version, updatedAt',
        customers: '++id, &uid, legalName, tradeName, gstin, mobile, isActive, updatedAt',
        suppliers: '++id, &uid, factoryName, legalName, gstin, phone, isActive, updatedAt',
        products: '++id, &uid, name, limestoneVariety, hsnCode, isActive, updatedAt',
        purchaseOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, supplierUid, status, paymentStatus, updatedAt',
        salesOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, customerUid, billingPartyUid, status, paymentStatus, updatedAt',
        purchaseInvoices:
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
        salesInvoices:
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, customerUid, salesOrderUid, status, updatedAt',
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
      })
      .upgrade(async (tx) => {
        await tx
          .table('businessProfiles')
          .toCollection()
          .modify((profile: BusinessProfile) => {
            if (!profile.gstRegistrationType) {
              profile.gstRegistrationType = profile.gstin?.trim() ? 'regular' : 'unregistered';
            }
            if (!profile.defaultPlaceOfSupplyRule) {
              profile.defaultPlaceOfSupplyRule = 'delivery_location';
            }
            if (typeof profile.version !== 'number') {
              profile.version = 1;
            }
          });

        await tx
          .table('products')
          .toCollection()
          .modify((product: Product) => {
            if (typeof product.gstRateVerified !== 'boolean') {
              product.gstRateVerified = false;
            }
          });
      });

    // Schema v3 (Bundle 3): Adds orderFulfillments table and enhanced order indexes/defaults
    this.version(3)
      .stores({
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
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
        salesInvoices:
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, customerUid, salesOrderUid, status, updatedAt',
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
      })
      .upgrade(async (tx) => {
        await tx
          .table('purchaseOrders')
          .toCollection()
          .modify((po: PurchaseOrder) => {
            if (typeof po.shortQuantity !== 'number') po.shortQuantity = 0;
            if (typeof po.cancelledQuantity !== 'number') po.cancelledQuantity = 0;
            if (typeof po.orderDiscountPercent !== 'number') po.orderDiscountPercent = 0;
            if (typeof po.orderDiscountAmount !== 'number') po.orderDiscountAmount = 0;
            if (typeof po.estimatedAllocatedExpenses !== 'number') po.estimatedAllocatedExpenses = 0;
          });

        await tx
          .table('salesOrders')
          .toCollection()
          .modify((so: SalesOrder) => {
            if (typeof so.shortQuantity !== 'number') so.shortQuantity = 0;
            if (typeof so.cancelledQuantity !== 'number') so.cancelledQuantity = 0;
            if (typeof so.orderDiscountPercent !== 'number') so.orderDiscountPercent = 0;
            if (typeof so.orderDiscountAmount !== 'number') so.orderDiscountAmount = 0;
            if (typeof so.estimatedAllocatedExpenses !== 'number') so.estimatedAllocatedExpenses = 0;
          });
      });

    // Schema v4 (Bundle 4): Adds immutable documentSnapshots, documentSequenceHistory,
    // documentRelations, and enhanced invoice/proforma/note indexes while preserving all v1-v3 records.
    this.version(4)
      .stores({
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
      })
      .upgrade(async (tx) => {
        await tx
          .table('salesInvoices')
          .toCollection()
          .modify((inv: SalesInvoice) => {
            if (!inv.supplyType) {
              inv.supplyType = inv.isInterState ? 'inter_state' : 'intra_state';
            }
            if (typeof inv.isImmutable !== 'boolean') {
              inv.isImmutable = inv.status !== 'draft';
            }
            if (typeof inv.roundOffEnabled !== 'boolean') {
              inv.roundOffEnabled = true;
            }
            if (typeof inv.taxTotal !== 'number') {
              inv.taxTotal = (inv.cgstTotal ?? 0) + (inv.sgstTotal ?? 0) + (inv.igstTotal ?? 0);
            }
          });

        await tx
          .table('purchaseInvoices')
          .toCollection()
          .modify((inv: PurchaseInvoice) => {
            if (!inv.supplyType) {
              inv.supplyType = inv.isInterState ? 'inter_state' : 'intra_state';
            }
            if (typeof inv.isImmutable !== 'boolean') {
              inv.isImmutable = inv.status !== 'draft';
            }
            if (typeof inv.hasMismatch !== 'boolean') {
              inv.hasMismatch = false;
            }
            if (!inv.entrySource) {
              inv.entrySource = inv.purchaseOrderUid ? 'from_po' : 'manual';
            }
            if (typeof inv.taxTotal !== 'number') {
              inv.taxTotal = (inv.cgstTotal ?? 0) + (inv.sgstTotal ?? 0) + (inv.igstTotal ?? 0);
            }
          });
      });

    // Schema v5 (Bundle 5): Adds lorryHires, deliveryChallans, ewayBillExports, ewayBillResponses,
    // removes boolean indexes (hasMismatch/isActive) for strict IndexedDB browser compatibility,
    // and preserves all v1-v4 records with safe non-fabricated defaults.
    this.version(5)
      .stores({
        businessProfiles: '++id, &uid, gstin, version, updatedAt',
        customers: '++id, &uid, legalName, tradeName, gstin, mobile, updatedAt',
        suppliers: '++id, &uid, factoryName, legalName, gstin, phone, updatedAt',
        products: '++id, &uid, name, limestoneVariety, hsnCode, updatedAt',
        purchaseOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, supplierUid, linkedSalesOrderUid, status, paymentStatus, updatedAt',
        salesOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, customerUid, billingPartyUid, shipToPartyUid, linkedPurchaseOrderUid, status, paymentStatus, updatedAt',
        orderFulfillments:
          '++id, &uid, &idempotencyKey, orderType, orderUid, orderNumber, eventType, eventDate, referenceNumber',
        purchaseInvoices:
          '++id, &uid, &invoiceNumber, supplierInvoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
        salesInvoices:
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, originalInvoiceUid, sourceProformaUid, customerUid, salesOrderUid, status, updatedAt',
        documentSnapshots:
          '++id, &uid, documentType, documentUid, documentNumber, financialYear, sealedAt',
        documentSequenceHistory:
          '++id, &uid, sequenceKey, documentType, financialYear, sequenceValue, documentNumber, entityUid, event, timestamp',
        documentRelations:
          '++id, &uid, sourceType, sourceUid, targetType, targetUid, relationType, createdAt',
        transporters: '++id, &uid, name, gstin, transporterId, phone, updatedAt',
        vehicles: '++id, &uid, &registrationNumber, transporterUid, vehicleType, updatedAt',
        drivers: '++id, &uid, name, mobile, transporterUid, updatedAt',
        lorryHires:
          '++id, &uid, &voucherNumber, financialYear, hireDate, tripUid, transporterUid, vehicleUid, driverUid, paymentStatus, status, updatedAt',
        trips:
          '++id, &uid, &tripNumber, financialYear, loadingDate, vehicleUid, driverUid, transporterUid, purchaseOrderUid, salesOrderUid, status, updatedAt',
        dispatches:
          '++id, &uid, &challanNumber, financialYear, dispatchDate, salesOrderUid, purchaseOrderUid, salesInvoiceUid, deliveryChallanUid, tripUid, ewayBillUid, status, updatedAt',
        deliveryChallans:
          '++id, &uid, &challanNumber, financialYear, challanDate, salesOrderUid, dispatchUid, tripUid, salesInvoiceUid, ewayBillUid, customerUid, status, updatedAt',
        weighments:
          '++id, &uid, slipNumber, weighmentDate, weighmentType, tripUid, dispatchUid, vehicleNumber, updatedAt',
        ewayBills:
          '++id, &uid, &localRefNumber, financialYear, sourceType, sourceUid, tripUid, dispatchUid, status, docNumber, docDate, portalEwbNumber, updatedAt',
        ewayBillEvents: '++id, &uid, ewayBillUid, eventType, createdAt',
        ewayBillExports: '++id, &uid, &exportRef, schemaVersion, exportMode, exportedAt',
        ewayBillResponses:
          '++id, &uid, ewayBillUid, localRefNumber, parsedEwbNumber, importStatus, importedAt',
        payments:
          '++id, &uid, &referenceNumber, financialYear, direction, partyType, partyUid, paymentDate',
        expenses:
          '++id, &uid, &expenseNumber, financialYear, expenseDate, category, linkedTripUid, linkedPurchaseOrderUid, linkedSalesOrderUid, linkedInvoiceUid',
        receipts: '++id, &uid, &receiptNumber, financialYear, paymentUid, customerUid, receiptDate',
        documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
        auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
        settings: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('trips')
          .toCollection()
          .modify((trip: Trip) => {
            if (!trip.unit) trip.unit = 'MT';
            if (typeof trip.estimatedFreight !== 'number') {
              trip.estimatedFreight = trip.freightAmount ?? 0;
            }
            if (typeof trip.waitingCharges !== 'number') {
              trip.waitingCharges = 0;
            }
            if (!Array.isArray(trip.statusHistory)) {
              trip.statusHistory = [
                {
                  fromStatus: 'created',
                  toStatus: trip.status,
                  timestamp: trip.createdAt || new Date().toISOString(),
                  note: 'Migrated from schema v4',
                },
              ];
            }
          });

        await tx
          .table('weighments')
          .toCollection()
          .modify((w: Weighment) => {
            if (!w.weighmentType) w.weighmentType = 'loading';
            if (!w.unit) w.unit = 'MT';
            if (typeof w.isManualNetWeight !== 'boolean') w.isManualNetWeight = false;
            if (typeof w.isEstimated !== 'boolean') w.isEstimated = false;
          });

        await tx
          .table('dispatches')
          .toCollection()
          .modify((d: Dispatch) => {
            if (!d.unit) d.unit = 'MT';
            if (typeof d.returnedQuantityMT !== 'number') d.returnedQuantityMT = 0;
          });

        await tx
          .table('ewayBills')
          .toCollection()
          .modify((e: EwayBillRecord) => {
            if (!Array.isArray(e.partBHistory)) e.partBHistory = [];
            if (!Array.isArray(e.validationWarnings)) e.validationWarnings = [];
            if (!Array.isArray(e.portalCheckNotes)) e.portalCheckNotes = [];
            if (typeof e.exportCount !== 'number') e.exportCount = e.lastExportedAt ? 1 : 0;
            if (!Array.isArray(e.items) || e.items.length === 0) {
              const rateTotal = e.taxableValue > 0 ? ((e.cgstAmount + e.sgstAmount + e.igstAmount) / e.taxableValue) * 100 : 0;
              e.items = [
                {
                  id: 'line_1',
                  productName: e.productName || '',
                  productDesc: e.productDescription || '',
                  hsnCode: e.hsnCode || '',
                  quantity: e.quantity || 0,
                  qtyUnit: e.unit || 'MT',
                  taxableAmount: e.taxableValue || 0,
                  cgstRate: e.igstAmount > 0 ? 0 : Math.round((rateTotal / 2) * 100) / 100,
                  sgstRate: e.igstAmount > 0 ? 0 : Math.round((rateTotal / 2) * 100) / 100,
                  igstRate: e.igstAmount > 0 ? Math.round(rateTotal * 100) / 100 : 0,
                  cessRate: 0,
                },
              ];
            }
          });
      });

    // Schema v6 (Bundle 6): Adds paymentAllocations, paymentEvents, advances,
    // advanceAllocations, expenseCategories, openingBalances, financialAdjustments,
    // and financialSettings while preserving all v1-v5 records and zero fabricated balances.
    this.version(6)
      .stores({
        businessProfiles: '++id, &uid, gstin, version, updatedAt',
        customers: '++id, &uid, legalName, tradeName, gstin, mobile, updatedAt',
        suppliers: '++id, &uid, factoryName, legalName, gstin, phone, updatedAt',
        products: '++id, &uid, name, limestoneVariety, hsnCode, updatedAt',
        purchaseOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, supplierUid, linkedSalesOrderUid, status, paymentStatus, updatedAt',
        salesOrders:
          '++id, &uid, &orderNumber, financialYear, orderDate, transactionModel, customerUid, billingPartyUid, shipToPartyUid, linkedPurchaseOrderUid, status, paymentStatus, updatedAt',
        orderFulfillments:
          '++id, &uid, &idempotencyKey, orderType, orderUid, orderNumber, eventType, eventDate, referenceNumber',
        purchaseInvoices:
          '++id, &uid, &invoiceNumber, supplierInvoiceNumber, financialYear, invoiceDate, supplierUid, purchaseOrderUid, status, updatedAt',
        salesInvoices:
          '++id, &uid, &invoiceNumber, financialYear, invoiceDate, documentKind, originalInvoiceUid, sourceProformaUid, customerUid, salesOrderUid, status, updatedAt',
        documentSnapshots:
          '++id, &uid, documentType, documentUid, documentNumber, financialYear, sealedAt',
        documentSequenceHistory:
          '++id, &uid, sequenceKey, documentType, financialYear, sequenceValue, documentNumber, entityUid, event, timestamp',
        documentRelations:
          '++id, &uid, sourceType, sourceUid, targetType, targetUid, relationType, createdAt',
        transporters: '++id, &uid, name, gstin, transporterId, phone, updatedAt',
        vehicles: '++id, &uid, &registrationNumber, transporterUid, vehicleType, updatedAt',
        drivers: '++id, &uid, name, mobile, transporterUid, updatedAt',
        lorryHires:
          '++id, &uid, &voucherNumber, financialYear, hireDate, tripUid, transporterUid, vehicleUid, driverUid, paymentStatus, status, updatedAt',
        trips:
          '++id, &uid, &tripNumber, financialYear, loadingDate, vehicleUid, driverUid, transporterUid, purchaseOrderUid, salesOrderUid, status, updatedAt',
        dispatches:
          '++id, &uid, &challanNumber, financialYear, dispatchDate, salesOrderUid, purchaseOrderUid, salesInvoiceUid, deliveryChallanUid, tripUid, ewayBillUid, status, updatedAt',
        deliveryChallans:
          '++id, &uid, &challanNumber, financialYear, challanDate, salesOrderUid, dispatchUid, tripUid, salesInvoiceUid, ewayBillUid, customerUid, status, updatedAt',
        weighments:
          '++id, &uid, slipNumber, weighmentDate, weighmentType, tripUid, dispatchUid, vehicleNumber, updatedAt',
        ewayBills:
          '++id, &uid, &localRefNumber, financialYear, sourceType, sourceUid, tripUid, dispatchUid, status, docNumber, docDate, portalEwbNumber, updatedAt',
        ewayBillEvents: '++id, &uid, ewayBillUid, eventType, createdAt',
        ewayBillExports: '++id, &uid, &exportRef, schemaVersion, exportMode, exportedAt',
        ewayBillResponses:
          '++id, &uid, ewayBillUid, localRefNumber, parsedEwbNumber, importStatus, importedAt',
        payments:
          '++id, &uid, &referenceNumber, financialYear, paymentType, direction, partyType, partyUid, paymentDate, status, updatedAt',
        paymentAllocations:
          '++id, &uid, paymentUid, partyType, partyUid, targetType, targetUid, allocationDate, status',
        paymentEvents: '++id, &uid, paymentUid, eventType, createdAt',
        advances:
          '++id, &uid, &advanceNumber, financialYear, partyType, partyUid, advanceDate, status, updatedAt',
        advanceAllocations:
          '++id, &uid, advanceUid, partyType, partyUid, targetType, targetUid, allocationDate, status',
        expenseCategories: '++id, &uid, &slug, label, updatedAt',
        expenses:
          '++id, &uid, &expenseNumber, financialYear, expenseDate, category, sourceType, sourceUid, vendorUid, linkedTripUid, linkedPurchaseOrderUid, linkedSalesOrderUid, linkedInvoiceUid, linkedTransporterUid, paymentStatus, status, updatedAt',
        receipts:
          '++id, &uid, &receiptNumber, financialYear, paymentUid, customerUid, receiptDate, status',
        openingBalances:
          '++id, &uid, &uniqueKey, financialYear, accountType, partyUid, effectiveDate, status, updatedAt',
        financialAdjustments:
          '++id, &uid, &adjustmentNumber, financialYear, partyType, partyUid, adjustmentDate, adjustmentType, status, updatedAt',
        financialSettings: '&key',
        documentSequences: '++id, &key, [documentType+financialYear], documentType, financialYear',
        auditLogs: '++id, &uid, timestamp, entityType, entityUid, action',
        settings: '&key',
      })
      .upgrade(async (tx) => {
        await tx
          .table('payments')
          .toCollection()
          .modify((p: PaymentRecord) => {
            if (!p.currency) p.currency = 'INR';
            if (!p.status) p.status = 'posted';
            if (!p.paymentType) {
              p.paymentType =
                p.direction === 'received_from_customer'
                  ? 'customer_receipt'
                  : p.direction === 'paid_to_transporter'
                    ? 'transporter_payment'
                    : 'supplier_payment';
            }
            const allocSum = (p.allocations ?? []).reduce((s, a) => s + (a.allocatedAmount ?? 0), 0);
            if (typeof p.allocatedAmount !== 'number') p.allocatedAmount = allocSum;
            if (typeof p.unallocatedAmount !== 'number') {
              p.unallocatedAmount = Math.max(0, Math.round((p.amount - allocSum) * 100) / 100);
            }
          });

        await tx
          .table('expenses')
          .toCollection()
          .modify((e: ExpenseRecord) => {
            if (!e.status) e.status = 'posted';
            if (!e.sourceType) e.sourceType = 'manual';
            if (typeof e.amountBeforeGst !== 'number') e.amountBeforeGst = e.amount ?? 0;
            if (typeof e.gstAmount !== 'number') e.gstAmount = 0;
            if (!e.gstTreatment) e.gstTreatment = 'none';
            if (typeof e.paidAmount !== 'number') e.paidAmount = e.amount ?? 0;
            if (typeof e.balanceDue !== 'number') e.balanceDue = 0;
            if (!e.paymentStatus) e.paymentStatus = 'paid';
          });

        await tx
          .table('receipts')
          .toCollection()
          .modify((r: ReceiptRecord) => {
            if (!r.status) r.status = 'issued';
          });
      });
  }
}

export const CURRENT_SCHEMA_VERSION = 6;

export const db = new StoneledgerDatabase();

export function createUid(prefix: string = 'id'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${random}`;
}

export function createDefaultSettings(): AppSettings {
  return {
    key: 'app_settings',
    activeFinancialYear: getFinancialYear(),
    defaultQuantityUnit: 'MT',
    defaultTransactionModel: 'purchase_resale',
    dateDisplayFormat: 'DD/MM/YYYY',
    backupReminderDays: 7,
    lastBackupAt: null,
    showDecimalsInSummary: true,
    updatedAt: new Date().toISOString(),
  };
}

let initializationPromise: Promise<void> | null = null;

/**
 * Ensures singleton default settings and baseline document sequences exist
 * for the active financial year without overwriting user data.
 */
export async function initializeDatabase(targetDb: StoneledgerDatabase = db): Promise<void> {
  if (targetDb === db && initializationPromise) {
    return initializationPromise;
  }

  const run = async () => {
    await targetDb.open();

    await targetDb.transaction(
      'rw',
      [targetDb.settings, targetDb.financialSettings, targetDb.documentSequences],
      async () => {
        let existingSettings = await targetDb.settings.get('app_settings');
        if (!existingSettings) {
          existingSettings = createDefaultSettings();
          await targetDb.settings.put(existingSettings);
        }

        const existingFinSettings = await targetDb.financialSettings.get('financial_settings');
        if (!existingFinSettings) {
          await targetDb.financialSettings.put({
            key: 'financial_settings',
            defaultAgeingAsOfMode: 'today',
            includeUnverifiedItcInSummary: true,
            defaultExpenseGstNote:
              'GST recorded on expenses/purchases is for management tracking only. Verify ITC eligibility on the GST portal before claiming.',
            updatedAt: new Date().toISOString(),
          });
        }

        const fy = existingSettings.activeFinancialYear || getFinancialYear();
        const now = new Date().toISOString();

        for (const [docType, fmt] of Object.entries(DEFAULT_DOCUMENT_FORMATS) as Array<
          [DocumentSequenceType, DocumentFormatConfig]
        >) {
          const key = `${docType}::${fy}`;
          const existingSeq = await targetDb.documentSequences.where('key').equals(key).first();
          if (!existingSeq) {
            await targetDb.documentSequences.add({
              key,
              documentType: docType,
              financialYear: fy,
              prefix: fmt.prefix,
              padding: fmt.padding,
              includeFY: fmt.includeFY,
              separator: fmt.separator,
              currentValue: 0,
              updatedAt: now,
            });
          }
        }
      }
    );
  };

  if (targetDb === db) {
    initializationPromise = run().catch((err) => {
      initializationPromise = null;
      throw err;
    });
    return initializationPromise;
  }

  return run();
}
