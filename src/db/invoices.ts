import { createUid, db, type StoneledgerDatabase } from './database';
import { recordAuditEvent } from './audit';
import { createBusinessSnapshot, getActiveBusinessProfile } from './masters';
import {
  allocateDocumentNumberUnsafe,
  createDraftReference,
  recordSequenceHistoryEvent,
} from './sequences';
import { getFinancialYear, roundCurrency, roundWeight } from '@/src/lib/format';
import {
  calculateGstDocument,
  detectPurchaseOrderMismatches,
  type GstLineInput,
} from '@/src/lib/gst';
import type {
  AddressBlock,
  BusinessProfile,
  BusinessSnapshot,
  Customer,
  DocumentRelation,
  DocumentRelationType,
  DocumentSnapshotRecord,
  InvoiceStatus,
  PartySnapshot,
  PurchaseInvoice,
  PurchaseMismatchItem,
  SalesInvoice,
  Supplier,
  TransactionModel,
} from './types';

function addDaysISO(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  const dt = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date();
  dt.setDate(dt.getDate() + Math.max(0, Math.round(days)));
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function cloneAddress(addr: AddressBlock): AddressBlock {
  return {
    label: addr.label,
    line1: addr.line1,
    line2: addr.line2,
    city: addr.city,
    district: addr.district,
    state: addr.state,
    stateCode: addr.stateCode,
    pinCode: addr.pinCode,
  };
}

export function buildPartySnapshotFromCustomer(
  customer: Customer,
  overrideAddress?: AddressBlock
): PartySnapshot {
  return {
    uid: customer.uid,
    legalName: customer.legalName,
    tradeName: customer.tradeName || customer.legalName,
    gstin: customer.gstin,
    address: cloneAddress(overrideAddress ?? customer.billingAddress),
    mobile: customer.mobile,
    email: customer.email,
  };
}

export function buildPartySnapshotFromSupplier(
  supplier: Supplier,
  overrideAddress?: AddressBlock
): PartySnapshot {
  return {
    uid: supplier.uid,
    legalName: supplier.legalName || supplier.factoryName,
    tradeName: supplier.factoryName,
    gstin: supplier.gstin,
    address: cloneAddress(overrideAddress ?? supplier.address),
    mobile: supplier.phone,
    email: supplier.email,
  };
}

function createEmptyBusinessFallback(): BusinessSnapshot {
  return {
    legalName: '',
    tradeName: '',
    gstin: '',
    pan: '',
    address: { line1: '', city: '', state: '', stateCode: '', pinCode: '' },
    mobile: '',
    email: '',
    bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
    authorizedSignatory: '',
  };
}

async function addRelationIfMissing(
  relation: Omit<DocumentRelation, 'id' | 'uid' | 'createdAt'>,
  targetDb: StoneledgerDatabase
): Promise<void> {
  const existing = await targetDb.documentRelations
    .where('sourceUid')
    .equals(relation.sourceUid)
    .toArray();
  const duplicate = existing.some(
    (r) =>
      r.targetUid === relation.targetUid &&
      r.relationType === relation.relationType
  );
  if (!duplicate) {
    await targetDb.documentRelations.add({
      uid: createUid('rel'),
      createdAt: new Date().toISOString(),
      ...relation,
    });
  }
}

async function sealSnapshotRecord(params: {
  documentType: DocumentSnapshotRecord['documentType'];
  documentUid: string;
  documentNumber: string;
  financialYear: string;
  businessSnapshot?: BusinessSnapshot;
  partySnapshot: PartySnapshot;
  shipToSnapshot?: PartySnapshot;
  payload: unknown;
}, targetDb: StoneledgerDatabase): Promise<DocumentSnapshotRecord> {
  const existingCount = await targetDb.documentSnapshots
    .where('documentUid')
    .equals(params.documentUid)
    .count();
  const record: DocumentSnapshotRecord = {
    uid: createUid('snap'),
    documentType: params.documentType,
    documentUid: params.documentUid,
    documentNumber: params.documentNumber,
    financialYear: params.financialYear,
    snapshotVersion: existingCount + 1,
    businessSnapshot: params.businessSnapshot ? structuredClone(params.businessSnapshot) : undefined,
    partySnapshot: structuredClone(params.partySnapshot),
    shipToSnapshot: params.shipToSnapshot ? structuredClone(params.shipToSnapshot) : undefined,
    documentPayloadJson: JSON.stringify(params.payload),
    sealedAt: new Date().toISOString(),
  };
  const id = await targetDb.documentSnapshots.add(record);
  record.id = id;
  return record;
}

/**
 * Computes how much of each Sales Order line has already been invoiced
 * across NON-cancelled Tax Invoices (drafts excluded if includeDrafts is false;
 * proforma invoices are NEVER counted as tax invoices).
 */
export async function getSalesOrderInvoicedQuantities(
  salesOrderUid: string,
  options?: { excludeInvoiceUid?: string; includeDrafts?: boolean },
  targetDb: StoneledgerDatabase = db
): Promise<Record<string, number>> {
  const linked = await targetDb.salesInvoices
    .where('salesOrderUid')
    .equals(salesOrderUid)
    .toArray();

  const totals: Record<string, number> = {};
  for (const inv of linked) {
    if (inv.documentKind !== 'tax_invoice') continue;
    if (inv.status === 'cancelled') continue;
    if (options?.excludeInvoiceUid && inv.uid === options.excludeInvoiceUid) continue;
    if (!options?.includeDrafts && inv.status === 'draft') continue;

    for (const item of inv.items) {
      const key = item.sourceOrderLineId || item.productUid;
      totals[key] = roundWeight((totals[key] ?? 0) + item.quantity);
    }
  }
  return totals;
}

/**
 * Computes how much of each Purchase Order line has already been recorded on
 * NON-cancelled Purchase Invoice Records.
 */
export async function getPurchaseOrderInvoicedQuantities(
  purchaseOrderUid: string,
  options?: { excludeInvoiceUid?: string },
  targetDb: StoneledgerDatabase = db
): Promise<Record<string, number>> {
  const linked = await targetDb.purchaseInvoices
    .where('purchaseOrderUid')
    .equals(purchaseOrderUid)
    .toArray();

  const totals: Record<string, number> = {};
  for (const inv of linked) {
    if (inv.status === 'cancelled') continue;
    if (options?.excludeInvoiceUid && inv.uid === options.excludeInvoiceUid) continue;
    for (const item of inv.items) {
      const key = item.sourceOrderLineId || item.productUid;
      totals[key] = roundWeight((totals[key] ?? 0) + item.quantity);
    }
  }
  return totals;
}

export async function getOriginalInvoiceAdjustedTotals(
  originalInvoiceUid: string,
  options?: { excludeNoteUid?: string },
  targetDb: StoneledgerDatabase = db
): Promise<{ creditTotal: number; debitTotal: number; notes: SalesInvoice[] }> {
  const linked = await targetDb.salesInvoices
    .where('originalInvoiceUid')
    .equals(originalInvoiceUid)
    .toArray();
  const notes = linked.filter(
    (n) =>
      (n.documentKind === 'credit_note' || n.documentKind === 'debit_note') &&
      n.status !== 'cancelled' &&
      (!options?.excludeNoteUid || n.uid !== options.excludeNoteUid)
  );
  const creditTotal = roundCurrency(
    notes
      .filter((n) => n.documentKind === 'credit_note')
      .reduce((sum, n) => sum + n.totalAmount, 0)
  );
  const debitTotal = roundCurrency(
    notes
      .filter((n) => n.documentKind === 'debit_note')
      .reduce((sum, n) => sum + n.totalAmount, 0)
  );
  return { creditTotal, debitTotal, notes };
}

function validateBusinessForFinalization(business: BusinessProfile | undefined): string[] {
  const errors: string[] = [];
  if (!business) {
    errors.push('Business Profile is not configured. Set it up before finalizing invoices.');
    return errors;
  }
  if (!business.legalName.trim()) {
    errors.push('Business legal name is missing in Business Profile.');
  }
  if (!business.address.stateCode.trim()) {
    errors.push('Business state code is missing in Business Profile.');
  }
  if (business.gstRegistrationType !== 'unregistered' && !business.gstin.trim()) {
    errors.push('Business GSTIN is missing for a registered business profile.');
  }
  return errors;
}

export interface SaveSalesInvoiceInput {
  id?: number;
  documentKind: 'tax_invoice' | 'proforma_invoice';
  invoiceDate: string;
  dueDate?: string;
  paymentTermsDays?: number;
  transactionModel: TransactionModel;
  salesOrderUid?: string;
  sourceProformaUid?: string;
  customerUid: string;
  billToPartyUid?: string;
  shipToPartyUid?: string;
  shipToAddressOverride?: AddressBlock;
  supplierUid?: string;
  placeOfSupplyStateCode: string;
  reverseCharge?: boolean;
  vehicleNumber?: string;
  transporterName?: string;
  lines: GstLineInput[];
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  roundOffEnabled?: boolean;
  termsAndConditions?: string;
  declaration?: string;
  notes?: string;
}

/**
 * Creates or updates a Draft Tax Invoice or Proforma Invoice.
 * - Tax Invoice drafts DO NOT consume final tax-invoice numbering.
 * - Proforma Invoices allocate from the separate `proforma_invoice` sequence only.
 */
export async function saveSalesInvoiceDraft(
  input: SaveSalesInvoiceInput,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  if (input.lines.length === 0) {
    throw new Error('Add at least one line item.');
  }

  const businessProfile = await getActiveBusinessProfile(targetDb);
  const customer = await targetDb.customers.where('uid').equals(input.customerUid).first();
  if (!customer) throw new Error('Selected customer was not found.');

  const billToCustomer =
    input.billToPartyUid && input.billToPartyUid !== customer.uid
      ? (await targetDb.customers.where('uid').equals(input.billToPartyUid).first()) ?? customer
      : customer;

  const shipToCustomer =
    input.shipToPartyUid && input.shipToPartyUid !== customer.uid
      ? (await targetDb.customers.where('uid').equals(input.shipToPartyUid).first()) ?? customer
      : customer;

  const salesOrder = input.salesOrderUid
    ? await targetDb.salesOrders.where('uid').equals(input.salesOrderUid).first()
    : undefined;
  const supplier = input.supplierUid
    ? await targetDb.suppliers.where('uid').equals(input.supplierUid).first()
    : undefined;

  const businessSnapshot = businessProfile
    ? createBusinessSnapshot(businessProfile)
    : createEmptyBusinessFallback();
  const billToSnapshot = buildPartySnapshotFromCustomer(billToCustomer);
  const shipToSnapshot = buildPartySnapshotFromCustomer(
    shipToCustomer,
    input.shipToAddressOverride ??
      salesOrder?.deliveryAddressSnapshot ??
      shipToCustomer.deliveryAddresses.find((l) => l.isDefault) ??
      shipToCustomer.billingAddress
  );

  const gstCalc = calculateGstDocument({
    supplierStateCode: businessSnapshot.address.stateCode,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode,
    lines: input.lines,
    invoiceDiscountPercent: input.invoiceDiscountPercent,
    invoiceDiscountAmount: input.invoiceDiscountAmount,
    roundOffEnabled: input.roundOffEnabled !== false,
    requireGstRateForAllLines: true,
  });

  const financialYear = getFinancialYear(input.invoiceDate);
  const termsDays = input.paymentTermsDays ?? salesOrder?.paymentTermsDays ?? customer.paymentTermsDays ?? 0;
  const dueDate = input.dueDate || addDaysISO(input.invoiceDate, termsDays);

  // Guard over-invoicing against Sales Order (tax invoices only)
  if (input.documentKind === 'tax_invoice' && salesOrder) {
    const existingRecord = input.id !== undefined ? await targetDb.salesInvoices.get(input.id) : undefined;
    const invoicedByLine = await getSalesOrderInvoicedQuantities(
      salesOrder.uid,
      { excludeInvoiceUid: existingRecord?.uid, includeDrafts: false },
      targetDb
    );
    for (const line of gstCalc.items) {
      if (!line.sourceOrderLineId) continue;
      const soLine = salesOrder.items.find((i) => i.id === line.sourceOrderLineId);
      if (!soLine) continue;
      const remaining = Math.max(0, roundWeight(soLine.quantity - (invoicedByLine[soLine.id] ?? 0)));
      if (line.quantity - remaining > 0.0005) {
        throw new Error(
          `${line.productName}: Invoiced quantity (${line.quantity}) exceeds eligible remaining SO quantity (${remaining}) on ${salesOrder.orderNumber}.`
        );
      }
    }
  }

  return targetDb.transaction(
    'rw',
    [
      targetDb.salesInvoices,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const now = new Date().toISOString();
      const warnings = [...gstCalc.validationErrors, ...gstCalc.validationWarnings];

      if (input.id !== undefined) {
        const existing = await targetDb.salesInvoices.get(input.id);
        if (!existing) throw new Error('Invoice record not found.');
        if (existing.isImmutable || existing.status === 'finalized' || existing.status === 'cancelled' || existing.status === 'converted') {
          throw new Error(
            `${existing.invoiceNumber} is immutable (${existing.status}) and cannot be edited. Use a Credit Note or Debit Note for adjustments.`
          );
        }

        const updated: SalesInvoice = {
          ...existing,
          updatedAt: now,
          invoiceDate: input.invoiceDate,
          financialYear,
          dueDate,
          paymentTermsDays: termsDays,
          transactionModel: input.transactionModel,
          salesOrderUid: salesOrder?.uid ?? input.salesOrderUid ?? '',
          salesOrderNumber: salesOrder?.orderNumber ?? existing.salesOrderNumber ?? '',
          supplierUid: supplier?.uid ?? input.supplierUid ?? '',
          supplierNameSnapshot: supplier?.factoryName ?? existing.supplierNameSnapshot ?? '',
          businessSnapshot,
          customerUid: customer.uid,
          billToSnapshot,
          shipToSnapshot,
          placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
          placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
          supplyType: gstCalc.supplyType,
          isInterState: gstCalc.isInterState,
          reverseCharge: Boolean(input.reverseCharge),
          vehicleNumber: input.vehicleNumber?.replace(/\s+/g, '').toUpperCase() || undefined,
          transporterName: input.transporterName?.trim() || undefined,
          items: gstCalc.items,
          subtotal: gstCalc.subtotal,
          lineDiscountTotal: gstCalc.lineDiscountTotal,
          invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
          invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
          discountTotal: gstCalc.discountTotal,
          taxableValue: gstCalc.taxableValue,
          cgstTotal: gstCalc.cgstTotal,
          sgstTotal: gstCalc.sgstTotal,
          igstTotal: gstCalc.igstTotal,
          taxTotal: gstCalc.taxTotal,
          roundOffEnabled: gstCalc.roundOffEnabled,
          roundOff: gstCalc.roundOff,
          totalAmount: gstCalc.totalAmount,
          amountInWords: gstCalc.amountInWords,
          balanceDue: input.documentKind === 'tax_invoice' ? gstCalc.totalAmount - existing.receivedAmount : 0,
          termsAndConditions: input.termsAndConditions?.trim() ?? '',
          declaration: input.declaration?.trim() ?? '',
          validationWarnings: warnings,
          notes: (input.notes ?? '').trim(),
        };

        await targetDb.salesInvoices.put(updated);
        await recordAuditEvent(
          {
            entityType: input.documentKind === 'proforma_invoice' ? 'proformaInvoice' : 'salesInvoice',
            entityUid: updated.uid,
            action: 'update',
            summary: `Updated ${input.documentKind === 'proforma_invoice' ? 'Proforma' : 'Draft Tax Invoice'} ${updated.invoiceNumber} (Rs.${updated.totalAmount})`,
          },
          targetDb
        );
        return updated;
      }

      // Create new record
      const isProforma = input.documentKind === 'proforma_invoice';
      const uid = createUid(isProforma ? 'pro' : 'sinv');
      let invoiceNumber = createDraftReference('TI');

      if (isProforma) {
        const allocated = await allocateDocumentNumberUnsafe(
          'proforma_invoice',
          financialYear,
          targetDb,
          { entityUid: uid, note: 'Allocated proforma invoice number (does not consume tax invoice sequence).' }
        );
        invoiceNumber = allocated.number;
      }

      const record: SalesInvoice = {
        uid,
        createdAt: now,
        updatedAt: now,
        invoiceNumber,
        financialYear,
        invoiceDate: input.invoiceDate,
        documentKind: input.documentKind,
        sourceProformaUid: input.sourceProformaUid,
        transactionModel: input.transactionModel,
        salesOrderUid: salesOrder?.uid ?? '',
        salesOrderNumber: salesOrder?.orderNumber ?? '',
        supplierUid: supplier?.uid ?? '',
        supplierNameSnapshot: supplier?.factoryName ?? '',
        dispatchUids: [],
        businessSnapshot,
        customerUid: customer.uid,
        billToSnapshot,
        shipToSnapshot,
        placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
        placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
        supplyType: gstCalc.supplyType,
        isInterState: gstCalc.isInterState,
        reverseCharge: Boolean(input.reverseCharge),
        vehicleNumber: input.vehicleNumber?.replace(/\s+/g, '').toUpperCase() || undefined,
        transporterName: input.transporterName?.trim() || undefined,
        items: gstCalc.items,
        subtotal: gstCalc.subtotal,
        lineDiscountTotal: gstCalc.lineDiscountTotal,
        invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
        invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
        discountTotal: gstCalc.discountTotal,
        taxableValue: gstCalc.taxableValue,
        cgstTotal: gstCalc.cgstTotal,
        sgstTotal: gstCalc.sgstTotal,
        igstTotal: gstCalc.igstTotal,
        taxTotal: gstCalc.taxTotal,
        roundOffEnabled: gstCalc.roundOffEnabled,
        roundOff: gstCalc.roundOff,
        totalAmount: gstCalc.totalAmount,
        amountInWords: gstCalc.amountInWords,
        receivedAmount: 0,
        balanceDue: 0, // Drafts & Proformas NEVER create receivable balances
        dueDate,
        paymentTermsDays: termsDays,
        termsAndConditions:
          input.termsAndConditions?.trim() ??
          businessProfile?.defaultInvoiceTerms ??
          '',
        declaration:
          input.declaration?.trim() ??
          businessProfile?.defaultGstNote ??
          '',
        validationWarnings: warnings,
        isImmutable: false,
        status: 'draft',
        notes: (input.notes ?? '').trim(),
      };

      const id = await targetDb.salesInvoices.add(record);
      record.id = id;

      if (salesOrder) {
        await addRelationIfMissing(
          {
            sourceType: 'sales_order',
            sourceUid: salesOrder.uid,
            sourceNumber: salesOrder.orderNumber,
            targetType: record.documentKind,
            targetUid: record.uid,
            targetNumber: record.invoiceNumber,
            relationType: isProforma ? 'order_to_proforma' : 'order_to_invoice',
          },
          targetDb
        );
      }

      await recordAuditEvent(
        {
          entityType: isProforma ? 'proformaInvoice' : 'salesInvoice',
          entityUid: record.uid,
          action: 'create',
          summary: isProforma
            ? `Created Proforma Invoice ${record.invoiceNumber} for ${billToSnapshot.legalName} (Rs.${record.totalAmount})`
            : `Created Draft Tax Invoice ${record.invoiceNumber} for ${billToSnapshot.legalName} (Rs.${record.totalAmount}) — final number not yet consumed`,
        },
        targetDb
      );

      return record;
    }
  );
}

/**
 * Finalizes a Draft Sales Tax Invoice inside a single atomic transaction:
 * - Validates business profile, GST state codes, explicit GST rates, and SO remaining qty.
 * - Allocates the next consecutive FY `sales_invoice` number.
 * - Freezes immutable snapshots in `documentSnapshots` and marks `isImmutable = true`.
 * - Activates receivable balance (`balanceDue = totalAmount`).
 */
export async function finalizeSalesInvoice(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  const businessProfile = await getActiveBusinessProfile(targetDb);
  const bizErrors = validateBusinessForFinalization(businessProfile);
  if (bizErrors.length > 0) {
    throw new Error(bizErrors.join(' '));
  }

  return targetDb.transaction(
    'rw',
    [
      targetDb.salesInvoices,
      targetDb.salesOrders,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentSnapshots,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const existing = await targetDb.salesInvoices.get(id);
      if (!existing) throw new Error('Invoice not found.');
      if (existing.documentKind !== 'tax_invoice') {
        throw new Error('Only Tax Invoices can be finalized through this action.');
      }
      if (existing.status !== 'draft' || existing.isImmutable) {
        throw new Error(`Invoice ${existing.invoiceNumber} is already ${existing.status}.`);
      }

      const businessSnapshot = createBusinessSnapshot(businessProfile!);
      const gstCheck = calculateGstDocument({
        supplierStateCode: businessSnapshot.address.stateCode,
        placeOfSupplyStateCode: existing.placeOfSupplyStateCode,
        lines: existing.items.map((item) => ({
          id: item.id,
          productUid: item.productUid,
          productName: item.productName,
          description: item.description,
          hsnCode: item.hsnCode,
          unit: item.unit,
          customUnitLabel: item.customUnitLabel,
          sourceOrderLineId: item.sourceOrderLineId,
          sourceProformaLineId: item.sourceProformaLineId,
          quantity: item.quantity,
          rate: item.rate,
          discountPercent: item.discountPercent,
          discountAmount: item.discountAmount,
          gstRatePercent: item.gstRateConfigured === false ? null : item.gstRatePercent,
        })),
        invoiceDiscountPercent: existing.invoiceDiscountPercent,
        invoiceDiscountAmount:
          (existing.invoiceDiscountPercent ?? 0) > 0 ? 0 : existing.invoiceDiscountAmount,
        roundOffEnabled: existing.roundOffEnabled !== false,
        requireGstRateForAllLines: true,
      });

      if (!gstCheck.validForFinalization) {
        throw new Error(`Cannot finalize invoice: ${gstCheck.validationErrors.join(' ')}`);
      }

      // Check remaining eligible quantity on linked SO inside the transaction
      if (existing.salesOrderUid) {
        const so = await targetDb.salesOrders.where('uid').equals(existing.salesOrderUid).first();
        if (so) {
          const invoicedByLine = await getSalesOrderInvoicedQuantities(
            so.uid,
            { excludeInvoiceUid: existing.uid, includeDrafts: false },
            targetDb
          );
          for (const line of gstCheck.items) {
            if (!line.sourceOrderLineId) continue;
            const soLine = so.items.find((i) => i.id === line.sourceOrderLineId);
            if (!soLine) continue;
            const remaining = Math.max(
              0,
              roundWeight(soLine.quantity - (invoicedByLine[soLine.id] ?? 0))
            );
            if (line.quantity - remaining > 0.0005) {
              throw new Error(
                `Over-invoicing blocked for ${line.productName}: requested ${line.quantity}, remaining eligible on ${so.orderNumber} is ${remaining}.`
              );
            }
          }
        }
      }

      const fy = getFinancialYear(existing.invoiceDate);
      const allocated = await allocateDocumentNumberUnsafe('sales_invoice', fy, targetDb, {
        entityUid: existing.uid,
        note: `Finalized Tax Invoice (replaced draft ref ${existing.invoiceNumber})`,
      });
      const now = new Date().toISOString();

      const finalized: SalesInvoice = {
        ...existing,
        invoiceNumber: allocated.number,
        financialYear: fy,
        updatedAt: now,
        finalizedAt: now,
        businessSnapshot,
        placeOfSupplyStateCode: gstCheck.placeOfSupplyStateCode,
        placeOfSupplyStateName: gstCheck.placeOfSupplyStateName,
        supplyType: gstCheck.supplyType,
        isInterState: gstCheck.isInterState,
        items: gstCheck.items,
        subtotal: gstCheck.subtotal,
        lineDiscountTotal: gstCheck.lineDiscountTotal,
        invoiceDiscountAmount: gstCheck.invoiceDiscountAmount,
        discountTotal: gstCheck.discountTotal,
        taxableValue: gstCheck.taxableValue,
        cgstTotal: gstCheck.cgstTotal,
        sgstTotal: gstCheck.sgstTotal,
        igstTotal: gstCheck.igstTotal,
        taxTotal: gstCheck.taxTotal,
        roundOff: gstCheck.roundOff,
        totalAmount: gstCheck.totalAmount,
        amountInWords: gstCheck.amountInWords,
        balanceDue: roundCurrency(gstCheck.totalAmount - (existing.receivedAmount ?? 0)),
        validationWarnings: gstCheck.validationWarnings,
        isImmutable: true,
        status: 'finalized',
      };

      const snap = await sealSnapshotRecord(
        {
          documentType: 'tax_invoice',
          documentUid: finalized.uid,
          documentNumber: finalized.invoiceNumber,
          financialYear: fy,
          businessSnapshot,
          partySnapshot: finalized.billToSnapshot,
          shipToSnapshot: finalized.shipToSnapshot,
          payload: finalized,
        },
        targetDb
      );
      finalized.businessSnapshotId = snap.uid;

      await targetDb.salesInvoices.put(finalized);

      // Update any source relations with the final invoice number
      const rels = await targetDb.documentRelations
        .where('targetUid')
        .equals(finalized.uid)
        .toArray();
      for (const rel of rels) {
        await targetDb.documentRelations.update(rel.id!, {
          targetNumber: finalized.invoiceNumber,
        });
      }

      await recordSequenceHistoryEvent(
        {
          documentType: 'sales_invoice',
          financialYear: fy,
          sequenceValue: allocated.sequenceValue,
          documentNumber: finalized.invoiceNumber,
          entityUid: finalized.uid,
          event: 'finalized',
          note: `Immutable snapshot ${snap.uid} sealed for ${finalized.billToSnapshot.legalName}`,
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: 'salesInvoice',
          entityUid: finalized.uid,
          action: 'finalize',
          summary: `Finalized Tax Invoice ${finalized.invoiceNumber} for ${finalized.billToSnapshot.legalName} (Taxable Rs.${finalized.taxableValue}, Total Rs.${finalized.totalAmount}). Snapshot locked.`,
        },
        targetDb
      );

      return finalized;
    }
  );
}

/**
 * Validates, saves, and immediately posts (finalizes) a Sales Tax Invoice in one flow.
 * Pre-validates business profile and GST calculations before writing so invalid submissions
 * never leave behind unintended draft records.
 */
export async function saveAndFinalizeSalesInvoice(
  input: SaveSalesInvoiceInput,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  if (input.documentKind !== 'tax_invoice') {
    throw new Error('Only Tax Invoices can be posted directly.');
  }
  if (input.lines.length === 0) {
    throw new Error('Add at least one line item.');
  }

  const businessProfile = await getActiveBusinessProfile(targetDb);
  const bizErrors = validateBusinessForFinalization(businessProfile);
  if (bizErrors.length > 0) {
    throw new Error(bizErrors.join(' '));
  }

  const preCheck = calculateGstDocument({
    supplierStateCode: businessProfile!.address.stateCode,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode,
    lines: input.lines,
    invoiceDiscountPercent: input.invoiceDiscountPercent,
    invoiceDiscountAmount:
      (input.invoiceDiscountPercent ?? 0) > 0 ? 0 : input.invoiceDiscountAmount,
    roundOffEnabled: input.roundOffEnabled !== false,
    requireGstRateForAllLines: true,
  });

  if (!preCheck.validForFinalization) {
    throw new Error(`Cannot post invoice: ${preCheck.validationErrors.join(' ')}`);
  }

  const saved = await saveSalesInvoiceDraft(input, targetDb);
  if (saved.id === undefined) {
    throw new Error('Failed to obtain saved invoice ID before posting.');
  }
  return finalizeSalesInvoice(saved.id, targetDb);
}

/**
 * Issues (locks for audit) a Proforma Invoice WITHOUT creating a receivable
 * and WITHOUT consuming final tax-invoice numbering.
 */
export async function issueProformaInvoice(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  const businessProfile = await getActiveBusinessProfile(targetDb);
  return targetDb.transaction(
    'rw',
    [targetDb.salesInvoices, targetDb.documentSnapshots, targetDb.documentSequenceHistory, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.salesInvoices.get(id);
      if (!existing) throw new Error('Proforma invoice not found.');
      if (existing.documentKind !== 'proforma_invoice') {
        throw new Error('Selected document is not a proforma invoice.');
      }
      if (existing.status === 'cancelled' || existing.status === 'converted') {
        throw new Error(`Proforma ${existing.invoiceNumber} is already ${existing.status}.`);
      }

      const now = new Date().toISOString();
      const bizSnap = businessProfile ? createBusinessSnapshot(businessProfile) : existing.businessSnapshot;
      const issued: SalesInvoice = {
        ...existing,
        businessSnapshot: bizSnap,
        updatedAt: now,
        finalizedAt: now,
        balanceDue: 0, // Proforma NEVER creates receivables
        isImmutable: true,
        status: 'issued',
      };

      const snap = await sealSnapshotRecord(
        {
          documentType: 'proforma_invoice',
          documentUid: issued.uid,
          documentNumber: issued.invoiceNumber,
          financialYear: issued.financialYear,
          businessSnapshot: bizSnap,
          partySnapshot: issued.billToSnapshot,
          shipToSnapshot: issued.shipToSnapshot,
          payload: issued,
        },
        targetDb
      );
      issued.businessSnapshotId = snap.uid;
      await targetDb.salesInvoices.put(issued);

      await recordSequenceHistoryEvent(
        {
          documentType: 'proforma_invoice',
          financialYear: issued.financialYear,
          documentNumber: issued.invoiceNumber,
          entityUid: issued.uid,
          event: 'finalized',
          note: 'Issued proforma invoice (not a tax invoice; no receivable created).',
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: 'proformaInvoice',
          entityUid: issued.uid,
          action: 'finalize',
          summary: `Issued Proforma Invoice ${issued.invoiceNumber} (not a tax invoice, no tax-invoice number consumed)`,
        },
        targetDb
      );
      return issued;
    }
  );
}

/**
 * Converts a Proforma Invoice into a Draft Tax Invoice while preserving the original
 * proforma permanently and blocking duplicate conversion or over-invoicing.
 */
export async function convertProformaToTaxInvoiceDraft(
  proformaUid: string,
  options?: { invoiceDate?: string },
  targetDb: StoneledgerDatabase = db
): Promise<{ proforma: SalesInvoice; taxInvoiceDraft: SalesInvoice }> {
  const businessProfile = await getActiveBusinessProfile(targetDb);
  return targetDb.transaction(
    'rw',
    [targetDb.salesInvoices, targetDb.salesOrders, targetDb.documentRelations, targetDb.auditLogs],
    async () => {
      const proforma = await targetDb.salesInvoices.where('uid').equals(proformaUid).first();
      if (!proforma) throw new Error('Proforma invoice not found.');
      if (proforma.documentKind !== 'proforma_invoice') {
        throw new Error('Only proforma invoices can be converted.');
      }
      if (proforma.status === 'cancelled') {
        throw new Error('Cancelled proforma invoices cannot be converted.');
      }
      if (proforma.convertedToInvoiceUid) {
        throw new Error(
          `Proforma ${proforma.invoiceNumber} was already converted to ${proforma.convertedToInvoiceNumber ?? proforma.convertedToInvoiceUid}.`
        );
      }

      // Check eligible SO remaining quantities before converting
      if (proforma.salesOrderUid) {
        const so = await targetDb.salesOrders.where('uid').equals(proforma.salesOrderUid).first();
        if (so) {
          const invoicedByLine = await getSalesOrderInvoicedQuantities(
            so.uid,
            { includeDrafts: false },
            targetDb
          );
          for (const line of proforma.items) {
            if (!line.sourceOrderLineId) continue;
            const soLine = so.items.find((i) => i.id === line.sourceOrderLineId);
            if (!soLine) continue;
            const remaining = Math.max(
              0,
              roundWeight(soLine.quantity - (invoicedByLine[soLine.id] ?? 0))
            );
            if (line.quantity - remaining > 0.0005) {
              throw new Error(
                `Cannot convert ${proforma.invoiceNumber}: ${line.productName} qty (${line.quantity}) exceeds remaining eligible qty (${remaining}) on ${so.orderNumber}.`
              );
            }
          }
        }
      }

      const now = new Date().toISOString();
      const invDate = options?.invoiceDate || new Date().toISOString().slice(0, 10);
      const fy = getFinancialYear(invDate);
      const draftNumber = createDraftReference('TI');

      const draft: SalesInvoice = {
        ...structuredClone(proforma),
        id: undefined,
        uid: createUid('sinv'),
        createdAt: now,
        updatedAt: now,
        invoiceNumber: draftNumber,
        financialYear: fy,
        invoiceDate: invDate,
        documentKind: 'tax_invoice',
        sourceProformaUid: proforma.uid,
        sourceProformaNumber: proforma.invoiceNumber,
        convertedToInvoiceUid: undefined,
        convertedToInvoiceNumber: undefined,
        convertedAt: undefined,
        businessSnapshot: businessProfile
          ? createBusinessSnapshot(businessProfile)
          : proforma.businessSnapshot,
        businessSnapshotId: undefined,
        receivedAmount: 0,
        balanceDue: 0, // Still a draft
        isImmutable: false,
        status: 'draft',
        finalizedAt: undefined,
        items: proforma.items.map((item) => ({
          ...item,
          id: createUid('li'),
          sourceProformaLineId: item.id,
        })),
      };

      const draftId = await targetDb.salesInvoices.add(draft);
      draft.id = draftId;

      const updatedProforma: SalesInvoice = {
        ...proforma,
        updatedAt: now,
        status: 'converted',
        isImmutable: true,
        convertedToInvoiceUid: draft.uid,
        convertedToInvoiceNumber: draft.invoiceNumber,
        convertedAt: now,
      };
      await targetDb.salesInvoices.put(updatedProforma);

      await addRelationIfMissing(
        {
          sourceType: 'proforma_invoice',
          sourceUid: proforma.uid,
          sourceNumber: proforma.invoiceNumber,
          targetType: 'tax_invoice',
          targetUid: draft.uid,
          targetNumber: draft.invoiceNumber,
          relationType: 'proforma_to_invoice',
        },
        targetDb
      );

      if (draft.salesOrderUid && draft.salesOrderNumber) {
        await addRelationIfMissing(
          {
            sourceType: 'sales_order',
            sourceUid: draft.salesOrderUid,
            sourceNumber: draft.salesOrderNumber,
            targetType: 'tax_invoice',
            targetUid: draft.uid,
            targetNumber: draft.invoiceNumber,
            relationType: 'order_to_invoice',
          },
          targetDb
        );
      }

      await recordAuditEvent(
        {
          entityType: 'proformaInvoice',
          entityUid: proforma.uid,
          action: 'update',
          summary: `Converted Proforma ${proforma.invoiceNumber} to Draft Tax Invoice ${draft.invoiceNumber} (original proforma preserved)`,
        },
        targetDb
      );
      await recordAuditEvent(
        {
          entityType: 'salesInvoice',
          entityUid: draft.uid,
          action: 'create',
          summary: `Created Draft Tax Invoice ${draft.invoiceNumber} from Proforma ${proforma.invoiceNumber}`,
        },
        targetDb
      );

      return { proforma: updatedProforma, taxInvoiceDraft: draft };
    }
  );
}

/**
 * Cancels a sales invoice, proforma, credit note, or debit note.
 * Preserves the assigned document number forever (never reused or deleted).
 */
export async function cancelSalesDocument(
  id: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a cancellation reason (minimum 5 characters).');
  }

  return targetDb.transaction(
    'rw',
    [targetDb.salesInvoices, targetDb.documentSequenceHistory, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.salesInvoices.get(id);
      if (!existing) throw new Error('Document not found.');
      if (existing.status === 'cancelled') {
        throw new Error('Document is already cancelled.');
      }

      const now = new Date().toISOString();
      const updated: SalesInvoice = {
        ...existing,
        status: 'cancelled',
        isImmutable: true,
        balanceDue: 0,
        cancelledAt: now,
        cancellationReason: reason.trim(),
        updatedAt: now,
      };
      await targetDb.salesInvoices.put(updated);

      const seqType =
        existing.documentKind === 'proforma_invoice'
          ? 'proforma_invoice'
          : existing.documentKind === 'credit_note'
          ? 'credit_note'
          : existing.documentKind === 'debit_note'
          ? 'debit_note'
          : 'sales_invoice';

      if (!existing.invoiceNumber.startsWith('DRAFT-')) {
        await recordSequenceHistoryEvent(
          {
            documentType: seqType,
            financialYear: existing.financialYear,
            documentNumber: existing.invoiceNumber,
            entityUid: existing.uid,
            event: 'cancelled',
            note: `Cancelled (${reason.trim()}). Number preserved and will not be reused.`,
          },
          targetDb
        );
      }

      await recordAuditEvent(
        {
          entityType:
            existing.documentKind === 'proforma_invoice'
              ? 'proformaInvoice'
              : existing.documentKind === 'credit_note'
              ? 'creditNote'
              : existing.documentKind === 'debit_note'
              ? 'debitNote'
              : 'salesInvoice',
          entityUid: existing.uid,
          action: 'cancel',
          summary: `Cancelled ${existing.invoiceNumber}: ${reason.trim()} (document number preserved)`,
        },
        targetDb
      );

      return updated;
    }
  );
}

/**
 * Deletes only unfinalized, unreferenced draft records.
 * Finalized, issued, converted, and cancelled documents cannot be deleted.
 */
export async function deleteSalesDocumentDraft(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.salesInvoices, targetDb.documentRelations, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.salesInvoices.get(id);
      if (!existing) throw new Error('Document not found.');
      if (existing.status !== 'draft' || existing.isImmutable) {
        throw new Error(
          `Cannot delete ${existing.invoiceNumber}. Only unfinalized drafts can be deleted; cancel it instead to preserve numbering.`
        );
      }

      const refNotes = await targetDb.salesInvoices
        .where('originalInvoiceUid')
        .equals(existing.uid)
        .count();
      if (refNotes > 0) {
        throw new Error(
          `Cannot delete ${existing.invoiceNumber} because ${refNotes} adjustment note(s) reference it.`
        );
      }

      await targetDb.salesInvoices.delete(id);
      const rels = await targetDb.documentRelations
        .where('targetUid')
        .equals(existing.uid)
        .toArray();
      for (const rel of rels) {
        if (rel.id !== undefined) await targetDb.documentRelations.delete(rel.id);
      }

      await recordAuditEvent(
        {
          entityType: existing.documentKind,
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted draft ${existing.invoiceNumber}`,
        },
        targetDb
      );
    }
  );
}

/* ============================================================================
 * PURCHASE INVOICE RECORDS (Supplier Bills — NEVER StoneLedger Sales Invoices)
 * ============================================================================ */

export interface SavePurchaseInvoiceInput {
  id?: number;
  supplierInvoiceNumber: string;
  supplierInvoiceDate: string;
  invoiceDate: string;
  dueDate?: string;
  paymentTermsDays?: number;
  transactionModel: TransactionModel;
  purchaseOrderUid?: string;
  supplierUid: string;
  placeOfSupplyStateCode: string;
  lines: GstLineInput[];
  invoiceDiscountPercent?: number;
  invoiceDiscountAmount?: number;
  roundOffEnabled?: boolean;
  notes?: string;
  entrySource?: 'from_po' | 'manual';
}

export async function savePurchaseInvoiceDraft(
  input: SavePurchaseInvoiceInput,
  targetDb: StoneledgerDatabase = db
): Promise<PurchaseInvoice> {
  if (!input.supplierInvoiceNumber.trim()) {
    throw new Error("Supplier's original invoice number is required.");
  }
  if (input.lines.length === 0) {
    throw new Error('Add at least one purchase item line.');
  }

  const businessProfile = await getActiveBusinessProfile(targetDb);
  const supplier = await targetDb.suppliers.where('uid').equals(input.supplierUid).first();
  if (!supplier) throw new Error('Selected supplier / factory was not found.');

  const po = input.purchaseOrderUid
    ? await targetDb.purchaseOrders.where('uid').equals(input.purchaseOrderUid).first()
    : undefined;

  const gstCalc = calculateGstDocument({
    supplierStateCode: supplier.address.stateCode,
    placeOfSupplyStateCode: input.placeOfSupplyStateCode || businessProfile?.address.stateCode || supplier.address.stateCode,
    lines: input.lines,
    invoiceDiscountPercent: input.invoiceDiscountPercent,
    invoiceDiscountAmount: input.invoiceDiscountAmount,
    roundOffEnabled: input.roundOffEnabled !== false,
    requireGstRateForAllLines: true,
  });

  const existingRecord = input.id !== undefined ? await targetDb.purchaseInvoices.get(input.id) : undefined;
  let mismatches: PurchaseMismatchItem[] = [];
  if (po) {
    const prevInvoiced = await getPurchaseOrderInvoicedQuantities(
      po.uid,
      { excludeInvoiceUid: existingRecord?.uid },
      targetDb
    );
    mismatches = detectPurchaseOrderMismatches({
      purchaseOrder: po,
      invoiceItems: gstCalc.items,
      invoiceTaxableValue: gstCalc.taxableValue,
      invoiceTaxTotal: gstCalc.taxTotal,
      invoiceTotalAmount: gstCalc.totalAmount,
      previouslyInvoicedByLineId: prevInvoiced,
    });
  }

  const financialYear = getFinancialYear(input.invoiceDate);
  const termsDays = input.paymentTermsDays ?? po?.paymentTermsDays ?? supplier.paymentTermsDays ?? 0;
  const dueDate = input.dueDate || addDaysISO(input.invoiceDate, termsDays);
  const businessSnapshot = businessProfile ? createBusinessSnapshot(businessProfile) : undefined;
  const supplierSnapshot = buildPartySnapshotFromSupplier(supplier);

  return targetDb.transaction(
    'rw',
    [
      targetDb.purchaseInvoices,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const now = new Date().toISOString();
      const warnings = [...gstCalc.validationErrors, ...gstCalc.validationWarnings];

      if (input.id !== undefined) {
        const existing = await targetDb.purchaseInvoices.get(input.id);
        if (!existing) throw new Error('Purchase invoice record not found.');
        if (existing.isImmutable || existing.status === 'finalized' || existing.status === 'cancelled') {
          throw new Error(`Purchase invoice record ${existing.invoiceNumber} is locked (${existing.status}) and cannot be modified.`);
        }

        const updated: PurchaseInvoice = {
          ...existing,
          updatedAt: now,
          supplierInvoiceNumber: input.supplierInvoiceNumber.trim(),
          supplierInvoiceDate: input.supplierInvoiceDate,
          financialYear,
          invoiceDate: input.invoiceDate,
          dueDate,
          paymentTermsDays: termsDays,
          transactionModel: input.transactionModel,
          purchaseOrderUid: po?.uid ?? '',
          purchaseOrderNumber: po?.orderNumber ?? '',
          entrySource: input.entrySource ?? (po ? 'from_po' : 'manual'),
          supplierUid: supplier.uid,
          supplierSnapshot,
          businessSnapshot,
          placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
          placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
          supplyType: gstCalc.supplyType,
          isInterState: gstCalc.isInterState,
          items: gstCalc.items,
          subtotal: gstCalc.subtotal,
          lineDiscountTotal: gstCalc.lineDiscountTotal,
          invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
          invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
          discountTotal: gstCalc.discountTotal,
          taxableValue: gstCalc.taxableValue,
          cgstTotal: gstCalc.cgstTotal,
          sgstTotal: gstCalc.sgstTotal,
          igstTotal: gstCalc.igstTotal,
          taxTotal: gstCalc.taxTotal,
          roundOffEnabled: gstCalc.roundOffEnabled,
          roundOff: gstCalc.roundOff,
          totalAmount: gstCalc.totalAmount,
          balanceDue: 0,
          mismatches,
          hasMismatch: mismatches.length > 0,
          validationWarnings: warnings,
          notes: (input.notes ?? '').trim(),
        };

        await targetDb.purchaseInvoices.put(updated);
        await recordAuditEvent(
          {
            entityType: 'purchaseInvoice',
            entityUid: updated.uid,
            action: 'update',
            summary: `Updated Purchase Invoice Record ${updated.invoiceNumber} (Supplier Bill: ${updated.supplierInvoiceNumber})${mismatches.length ? ` — ${mismatches.length} mismatch(es)` : ''}`,
          },
          targetDb
        );
        return updated;
      }

      const uid = createUid('pinv');
      const allocated = await allocateDocumentNumberUnsafe('purchase_invoice', financialYear, targetDb, {
        entityUid: uid,
        note: `Internal reference for supplier bill ${input.supplierInvoiceNumber.trim()}`,
      });

      const record: PurchaseInvoice = {
        uid,
        createdAt: now,
        updatedAt: now,
        invoiceNumber: allocated.number,
        supplierInvoiceNumber: input.supplierInvoiceNumber.trim(),
        supplierInvoiceDate: input.supplierInvoiceDate,
        financialYear,
        invoiceDate: input.invoiceDate,
        dueDate,
        paymentTermsDays: termsDays,
        transactionModel: input.transactionModel,
        purchaseOrderUid: po?.uid ?? '',
        purchaseOrderNumber: po?.orderNumber ?? '',
        entrySource: input.entrySource ?? (po ? 'from_po' : 'manual'),
        supplierUid: supplier.uid,
        supplierSnapshot,
        businessSnapshot,
        placeOfSupplyStateCode: gstCalc.placeOfSupplyStateCode,
        placeOfSupplyStateName: gstCalc.placeOfSupplyStateName,
        supplyType: gstCalc.supplyType,
        isInterState: gstCalc.isInterState,
        items: gstCalc.items,
        subtotal: gstCalc.subtotal,
        lineDiscountTotal: gstCalc.lineDiscountTotal,
        invoiceDiscountPercent: input.invoiceDiscountPercent ?? 0,
        invoiceDiscountAmount: gstCalc.invoiceDiscountAmount,
        discountTotal: gstCalc.discountTotal,
        taxableValue: gstCalc.taxableValue,
        cgstTotal: gstCalc.cgstTotal,
        sgstTotal: gstCalc.sgstTotal,
        igstTotal: gstCalc.igstTotal,
        taxTotal: gstCalc.taxTotal,
        roundOffEnabled: gstCalc.roundOffEnabled,
        roundOff: gstCalc.roundOff,
        totalAmount: gstCalc.totalAmount,
        paidAmount: 0,
        balanceDue: 0, // Payable activates upon finalization
        mismatches,
        hasMismatch: mismatches.length > 0,
        mismatchAcknowledged: false,
        validationWarnings: warnings,
        isImmutable: false,
        status: 'draft',
        notes: (input.notes ?? '').trim(),
      };

      const id = await targetDb.purchaseInvoices.add(record);
      record.id = id;

      if (po) {
        await addRelationIfMissing(
          {
            sourceType: 'purchase_order',
            sourceUid: po.uid,
            sourceNumber: po.orderNumber,
            targetType: 'purchase_invoice',
            targetUid: record.uid,
            targetNumber: record.invoiceNumber,
            relationType: 'po_to_purchase_invoice',
          },
          targetDb
        );
      }

      await recordAuditEvent(
        {
          entityType: 'purchaseInvoice',
          entityUid: record.uid,
          action: 'create',
          summary: `Recorded draft supplier bill ${record.supplierInvoiceNumber} as ${record.invoiceNumber} (Rs.${record.totalAmount})${mismatches.length ? ` — ${mismatches.length} mismatch(es) vs PO` : ''}`,
        },
        targetDb
      );

      return record;
    }
  );
}

export async function finalizePurchaseInvoice(
  id: number,
  options?: { acknowledgeMismatch?: boolean; mismatchNote?: string },
  targetDb: StoneledgerDatabase = db
): Promise<PurchaseInvoice> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.purchaseInvoices,
      targetDb.documentSnapshots,
      targetDb.documentSequenceHistory,
      targetDb.auditLogs,
    ],
    async () => {
      const existing = await targetDb.purchaseInvoices.get(id);
      if (!existing) throw new Error('Purchase invoice record not found.');
      if (existing.status !== 'draft' || existing.isImmutable) {
        throw new Error(`Purchase invoice ${existing.invoiceNumber} is already ${existing.status}.`);
      }

      const missingRates = existing.items.filter((i) => i.gstRateConfigured === false);
      if (missingRates.length > 0) {
        throw new Error(
          `Cannot finalize: missing GST rate on ${missingRates.map((i) => i.productName).join(', ')}.`
        );
      }

      if (existing.hasMismatch && !options?.acknowledgeMismatch) {
        throw new Error(
          `This supplier bill has ${existing.mismatches?.length ?? 0} mismatch(es) against the linked PO. Review and acknowledge the mismatch before finalizing.`
        );
      }

      const now = new Date().toISOString();
      const finalized: PurchaseInvoice = {
        ...existing,
        updatedAt: now,
        finalizedAt: now,
        balanceDue: roundCurrency(existing.totalAmount - (existing.paidAmount ?? 0)),
        mismatchAcknowledged: Boolean(existing.hasMismatch && options?.acknowledgeMismatch),
        mismatchNote: options?.mismatchNote?.trim(),
        isImmutable: true,
        status: 'finalized',
      };

      await sealSnapshotRecord(
        {
          documentType: 'purchase_invoice',
          documentUid: finalized.uid,
          documentNumber: finalized.invoiceNumber,
          financialYear: finalized.financialYear,
          businessSnapshot: finalized.businessSnapshot,
          partySnapshot: finalized.supplierSnapshot,
          payload: finalized,
        },
        targetDb
      );

      await targetDb.purchaseInvoices.put(finalized);

      await recordSequenceHistoryEvent(
        {
          documentType: 'purchase_invoice',
          financialYear: finalized.financialYear,
          documentNumber: finalized.invoiceNumber,
          entityUid: finalized.uid,
          event: 'finalized',
          note: `Supplier bill ${finalized.supplierInvoiceNumber} finalized${finalized.hasMismatch ? ` (mismatch acknowledged: ${finalized.mismatchNote || 'yes'})` : ''}.`,
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: 'purchaseInvoice',
          entityUid: finalized.uid,
          action: 'finalize',
          summary: `Finalized Purchase Invoice Record ${finalized.invoiceNumber} (Supplier Bill: ${finalized.supplierInvoiceNumber}, Total Rs.${finalized.totalAmount})`,
        },
        targetDb
      );

      return finalized;
    }
  );
}

export async function cancelPurchaseInvoice(
  id: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<PurchaseInvoice> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a cancellation reason (minimum 5 characters).');
  }
  return targetDb.transaction(
    'rw',
    [targetDb.purchaseInvoices, targetDb.documentSequenceHistory, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.purchaseInvoices.get(id);
      if (!existing) throw new Error('Purchase invoice record not found.');
      if (existing.status === 'cancelled') throw new Error('Already cancelled.');

      const now = new Date().toISOString();
      const updated: PurchaseInvoice = {
        ...existing,
        status: 'cancelled',
        isImmutable: true,
        balanceDue: 0,
        cancelledAt: now,
        cancellationReason: reason.trim(),
        updatedAt: now,
      };
      await targetDb.purchaseInvoices.put(updated);

      await recordSequenceHistoryEvent(
        {
          documentType: 'purchase_invoice',
          financialYear: existing.financialYear,
          documentNumber: existing.invoiceNumber,
          entityUid: existing.uid,
          event: 'cancelled',
          note: `Cancelled (${reason.trim()}). Number preserved.`,
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: 'purchaseInvoice',
          entityUid: existing.uid,
          action: 'cancel',
          summary: `Cancelled Purchase Invoice Record ${existing.invoiceNumber}: ${reason.trim()}`,
        },
        targetDb
      );
      return updated;
    }
  );
}

/* ============================================================================
 * CREDIT NOTES & DEBIT NOTES (Linked Adjustments — Never Mutate Original)
 * ============================================================================ */

export interface SaveAdjustmentNoteInput {
  id?: number;
  documentKind: 'credit_note' | 'debit_note';
  originalInvoiceUid: string;
  invoiceDate: string;
  adjustmentType: 'partial' | 'full';
  adjustmentReason: string;
  lines: GstLineInput[];
  roundOffEnabled?: boolean;
  notes?: string;
}

export async function saveAdjustmentNoteDraft(
  input: SaveAdjustmentNoteInput,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  if (!input.originalInvoiceUid) {
    throw new Error('Link an original finalized tax invoice.');
  }
  if (!input.adjustmentReason || input.adjustmentReason.trim().length < 5) {
    throw new Error('Enter a clear reason for issuing this note (minimum 5 characters).');
  }
  if (input.lines.length === 0) {
    throw new Error('Add at least one adjustment line item.');
  }

  const original = await targetDb.salesInvoices
    .where('uid')
    .equals(input.originalInvoiceUid)
    .first();
  if (!original) {
    throw new Error('Referenced original invoice was not found.');
  }
  if (original.documentKind !== 'tax_invoice') {
    throw new Error('Credit and Debit Notes can only be linked to a Tax Invoice (not a Proforma or another note).');
  }
  if (original.status === 'draft' || original.status === 'cancelled') {
    throw new Error(`Cannot issue a note against a ${original.status} invoice (${original.invoiceNumber}).`);
  }

  const businessProfile = await getActiveBusinessProfile(targetDb);
  const businessSnapshot = original.businessSnapshot ?? (businessProfile ? createBusinessSnapshot(businessProfile) : createEmptyBusinessFallback());

  const gstCalc = calculateGstDocument({
    supplierStateCode: businessSnapshot.address.stateCode,
    placeOfSupplyStateCode: original.placeOfSupplyStateCode,
    lines: input.lines,
    roundOffEnabled: input.roundOffEnabled !== false,
    requireGstRateForAllLines: true,
  });

  if (gstCalc.totalAmount <= 0) {
    throw new Error('Adjustment note total must be greater than zero.');
  }

  const existingRecord = input.id !== undefined ? await targetDb.salesInvoices.get(input.id) : undefined;
  const adjusted = await getOriginalInvoiceAdjustedTotals(
    original.uid,
    { excludeNoteUid: existingRecord?.uid },
    targetDb
  );

  if (input.documentKind === 'credit_note') {
    const cumulative = roundCurrency(adjusted.creditTotal + gstCalc.totalAmount);
    if (cumulative - original.totalAmount > 1) {
      throw new Error(
        `Credit note exceeds original invoice value. Original: Rs.${original.totalAmount.toFixed(2)}, existing credits: Rs.${adjusted.creditTotal.toFixed(2)}, this note: Rs.${gstCalc.totalAmount.toFixed(2)}.`
      );
    }
  }

  const fy = getFinancialYear(input.invoiceDate);

  return targetDb.transaction(
    'rw',
    [targetDb.salesInvoices, targetDb.documentRelations, targetDb.auditLogs],
    async () => {
      const now = new Date().toISOString();
      const warnings = [...gstCalc.validationErrors, ...gstCalc.validationWarnings];
      const prefix = input.documentKind === 'credit_note' ? 'CN' : 'DN';

      if (input.id !== undefined) {
        const existing = await targetDb.salesInvoices.get(input.id);
        if (!existing) throw new Error('Note not found.');
        if (existing.isImmutable || existing.status !== 'draft') {
          throw new Error(`${existing.invoiceNumber} is immutable and cannot be edited.`);
        }

        const updated: SalesInvoice = {
          ...existing,
          updatedAt: now,
          invoiceDate: input.invoiceDate,
          financialYear: fy,
          originalInvoiceUid: original.uid,
          originalInvoiceNumber: original.invoiceNumber,
          adjustmentType: input.adjustmentType,
          adjustmentReason: input.adjustmentReason.trim(),
          items: gstCalc.items,
          subtotal: gstCalc.subtotal,
          lineDiscountTotal: gstCalc.lineDiscountTotal,
          discountTotal: gstCalc.discountTotal,
          taxableValue: gstCalc.taxableValue,
          cgstTotal: gstCalc.cgstTotal,
          sgstTotal: gstCalc.sgstTotal,
          igstTotal: gstCalc.igstTotal,
          taxTotal: gstCalc.taxTotal,
          roundOffEnabled: gstCalc.roundOffEnabled,
          roundOff: gstCalc.roundOff,
          totalAmount: gstCalc.totalAmount,
          amountInWords: gstCalc.amountInWords,
          validationWarnings: warnings,
          notes: (input.notes ?? '').trim(),
        };
        await targetDb.salesInvoices.put(updated);
        return updated;
      }

      const record: SalesInvoice = {
        uid: createUid(input.documentKind === 'credit_note' ? 'cn' : 'dn'),
        createdAt: now,
        updatedAt: now,
        invoiceNumber: createDraftReference(prefix),
        financialYear: fy,
        invoiceDate: input.invoiceDate,
        documentKind: input.documentKind,
        originalInvoiceUid: original.uid,
        originalInvoiceNumber: original.invoiceNumber,
        transactionModel: original.transactionModel,
        salesOrderUid: original.salesOrderUid,
        salesOrderNumber: original.salesOrderNumber,
        dispatchUids: [],
        businessSnapshot,
        customerUid: original.customerUid,
        billToSnapshot: structuredClone(original.billToSnapshot),
        shipToSnapshot: structuredClone(original.shipToSnapshot),
        placeOfSupplyStateCode: original.placeOfSupplyStateCode,
        placeOfSupplyStateName: original.placeOfSupplyStateName,
        supplyType: original.supplyType,
        isInterState: original.isInterState,
        reverseCharge: original.reverseCharge,
        items: gstCalc.items,
        subtotal: gstCalc.subtotal,
        lineDiscountTotal: gstCalc.lineDiscountTotal,
        discountTotal: gstCalc.discountTotal,
        taxableValue: gstCalc.taxableValue,
        cgstTotal: gstCalc.cgstTotal,
        sgstTotal: gstCalc.sgstTotal,
        igstTotal: gstCalc.igstTotal,
        taxTotal: gstCalc.taxTotal,
        roundOffEnabled: gstCalc.roundOffEnabled,
        roundOff: gstCalc.roundOff,
        totalAmount: gstCalc.totalAmount,
        amountInWords: gstCalc.amountInWords,
        receivedAmount: 0,
        balanceDue: 0,
        adjustmentType: input.adjustmentType,
        adjustmentReason: input.adjustmentReason.trim(),
        validationWarnings: warnings,
        isImmutable: false,
        status: 'draft',
        notes: (input.notes ?? '').trim(),
      };

      const id = await targetDb.salesInvoices.add(record);
      record.id = id;

      const relType: DocumentRelationType =
        input.documentKind === 'credit_note' ? 'invoice_to_credit_note' : 'invoice_to_debit_note';
      await addRelationIfMissing(
        {
          sourceType: 'tax_invoice',
          sourceUid: original.uid,
          sourceNumber: original.invoiceNumber,
          targetType: input.documentKind,
          targetUid: record.uid,
          targetNumber: record.invoiceNumber,
          relationType: relType,
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: input.documentKind === 'credit_note' ? 'creditNote' : 'debitNote',
          entityUid: record.uid,
          action: 'create',
          summary: `Created draft ${input.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} ${record.invoiceNumber} linked to ${original.invoiceNumber} (Rs.${record.totalAmount})`,
        },
        targetDb
      );

      return record;
    }
  );
}

export async function finalizeAdjustmentNote(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<SalesInvoice> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.salesInvoices,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentSnapshots,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const existing = await targetDb.salesInvoices.get(id);
      if (!existing) throw new Error('Adjustment note not found.');
      if (existing.documentKind !== 'credit_note' && existing.documentKind !== 'debit_note') {
        throw new Error('Selected document is not a credit or debit note.');
      }
      if (existing.status !== 'draft' || existing.isImmutable) {
        throw new Error(`${existing.invoiceNumber} is already ${existing.status}.`);
      }
      if (!existing.originalInvoiceUid) {
        throw new Error('Original invoice reference is missing.');
      }

      const original = await targetDb.salesInvoices
        .where('uid')
        .equals(existing.originalInvoiceUid)
        .first();
      if (!original || original.documentKind !== 'tax_invoice' || original.status === 'cancelled') {
        throw new Error('Referenced original tax invoice is missing or cancelled.');
      }

      const missingRates = existing.items.filter((i) => i.gstRateConfigured === false);
      if (missingRates.length > 0) {
        throw new Error(
          `Cannot finalize note: missing GST rate on ${missingRates.map((i) => i.productName).join(', ')}.`
        );
      }

      const seqType = existing.documentKind === 'credit_note' ? 'credit_note' : 'debit_note';
      const fy = getFinancialYear(existing.invoiceDate);
      const allocated = await allocateDocumentNumberUnsafe(seqType, fy, targetDb, {
        entityUid: existing.uid,
        note: `Finalized ${seqType} linked to ${original.invoiceNumber}`,
      });
      const now = new Date().toISOString();

      const finalized: SalesInvoice = {
        ...existing,
        invoiceNumber: allocated.number,
        financialYear: fy,
        updatedAt: now,
        finalizedAt: now,
        isImmutable: true,
        status: 'finalized',
      };

      const snap = await sealSnapshotRecord(
        {
          documentType: existing.documentKind,
          documentUid: finalized.uid,
          documentNumber: finalized.invoiceNumber,
          financialYear: fy,
          businessSnapshot: finalized.businessSnapshot,
          partySnapshot: finalized.billToSnapshot,
          shipToSnapshot: finalized.shipToSnapshot,
          payload: finalized,
        },
        targetDb
      );
      finalized.businessSnapshotId = snap.uid;
      await targetDb.salesInvoices.put(finalized);

      const rels = await targetDb.documentRelations
        .where('targetUid')
        .equals(finalized.uid)
        .toArray();
      for (const rel of rels) {
        await targetDb.documentRelations.update(rel.id!, {
          targetNumber: finalized.invoiceNumber,
        });
      }

      await recordSequenceHistoryEvent(
        {
          documentType: seqType,
          financialYear: fy,
          sequenceValue: allocated.sequenceValue,
          documentNumber: finalized.invoiceNumber,
          entityUid: finalized.uid,
          event: 'finalized',
          note: `Linked to ${original.invoiceNumber}. Original invoice remained unchanged.`,
        },
        targetDb
      );

      await recordAuditEvent(
        {
          entityType: existing.documentKind === 'credit_note' ? 'creditNote' : 'debitNote',
          entityUid: finalized.uid,
          action: 'finalize',
          summary: `Finalized ${existing.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} ${finalized.invoiceNumber} against ${original.invoiceNumber} (Rs.${finalized.totalAmount})`,
        },
        targetDb
      );

      return finalized;
    }
  );
}

export function getDocumentStatusLabel(status: InvoiceStatus): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'issued':
      return 'Issued';
    case 'converted':
      return 'Converted';
    case 'finalized':
      return 'Finalized';
    case 'partially_paid':
      return 'Partially Paid';
    case 'paid':
      return 'Paid';
    case 'cancelled':
      return 'Cancelled';
    default:
      return status;
  }
}
