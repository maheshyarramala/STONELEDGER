import { createUid, db, type StoneledgerDatabase } from './database';
import { recordAuditEvent } from './audit';
import { allocateDocumentNumberUnsafe } from './sequences';
import { getFinancialYear, roundCurrency } from '@/src/lib/format';
import {
  buildNicBulkExportPayload,
  EWB_SCHEMA_VERSION,
  EWB_VALIDITY_RULE_VERSION,
  parsePortalResponseJson,
} from '@/src/lib/ewb/schemaAdapter';
import { validateEwayBillRecord, type EwbValidationReport } from '@/src/lib/ewb/validation';
import type {
  AddressBlock,
  DeliveryChallan,
  EwayBillEvent,
  EwayBillExportRecord,
  EwayBillImportedResponse,
  EwayBillRecord,
  EwbLineItem,
  EwbStatus,
  SalesInvoice,
} from './types';

const DEFAULT_EWB_IRN = '4e4dc17c4507d140508320e1865d84fbd0e5ea455406075fcb8e910e';
const DEFAULT_EWB_ACK_NO = '1126314251560951';


export const EWB_STATUS_LABELS: Record<EwbStatus, string> = {
  local_draft: 'Local Draft',
  locally_validated: 'Locally Validated',
  validation_failed: 'Validation Errors',
  ready_for_export: 'Ready for Export',
  exported: 'Exported (Not Gov-Generated)',
  awaiting_portal_submission: 'Awaiting Portal Submission',
  submitted: 'Submitted Externally',
  government_ewb_generated: 'Gov E-Way Bill Generated',
  part_b_pending: 'Part B Pending',
  active: 'Active (Portal)',
  updated: 'Updated (Vehicle Changed)',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

function makeEmptyAddress(): AddressBlock {
  return { line1: '', city: '', state: '', stateCode: '', pinCode: '' };
}

async function logEwbEventUnsafe(
  targetDb: StoneledgerDatabase,
  params: {
    ewayBillUid: string;
    eventType: EwayBillEvent['eventType'];
    previousStatus?: EwbStatus;
    newStatus?: EwbStatus;
    source: EwayBillEvent['source'];
    summary: string;
    details?: string;
    actor?: string;
  }
): Promise<void> {
  const now = new Date().toISOString();
  await targetDb.ewayBillEvents.add({
    uid: createUid('ewbe'),
    createdAt: now,
    updatedAt: now,
    ewayBillUid: params.ewayBillUid,
    eventType: params.eventType,
    previousStatus: params.previousStatus,
    newStatus: params.newStatus,
    source: params.source,
    summary: params.summary,
    details: params.details,
    actor: params.actor ?? 'Local User',
  });
}

export async function createEwbFromSalesInvoice(
  salesInvoiceUid: string,
  targetDb: StoneledgerDatabase = db,
  options?: { transDistanceKm?: number }
): Promise<EwayBillRecord> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.salesInvoices,
      targetDb.transporters,
      targetDb.ewayBills,
      targetDb.ewayBillEvents,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const inv = await targetDb.salesInvoices.where('uid').equals(salesInvoiceUid).first();
      if (!inv) throw new Error('Sales invoice not found.');
      const normalizedTransporterName = (inv.transporterName || '').trim();
      let matchedTransporterId = '';
      if (normalizedTransporterName) {
        const lower = normalizedTransporterName.toLowerCase();
        const allTransporters = await targetDb.transporters.toArray();
        const hit = allTransporters.find(
          (t) => (t.name || '').trim().toLowerCase() === lower
        );
        if (hit) {
          matchedTransporterId = (hit.transporterId || hit.gstin || '').trim().toUpperCase();
        }
      }
      const fy = inv.financialYear || getFinancialYear(inv.invoiceDate);
      const seq = await allocateDocumentNumberUnsafe('ewb_draft', fy, targetDb);
      const now = new Date().toISOString();

      const items: EwbLineItem[] = inv.items.map((it) => ({
        id: it.id,
        productName: it.productName,
        productDesc: it.description || it.productName,
        hsnCode: it.hsnCode || '',
        quantity: it.quantity,
        qtyUnit: it.unit || 'MT',
        taxableAmount: it.taxableValue,
        cgstRate: it.cgstRate,
        sgstRate: it.sgstRate,
        igstRate: it.igstRate,
        cessRate: 0,
      }));
      const firstItem = items[0];

      const record: EwayBillRecord = {
        uid: createUid('ewb'),
        createdAt: now,
        updatedAt: now,
        localRefNumber: seq.number,
        financialYear: fy,
        schemaVersion: EWB_SCHEMA_VERSION,
        sourceType: 'sales_invoice',
        sourceUid: inv.uid,
        sourceNumber: inv.invoiceNumber,
        sourceSnapshotJson: JSON.stringify(inv),
        sourceSnapshotSealedAt: now,
        status: 'local_draft',
        portalIrn: DEFAULT_EWB_IRN,
        portalAckNumber: DEFAULT_EWB_ACK_NO,
        supplyType: 'O',
        subSupplyType: '1',
        reasonForTransport: 'Supply',
        transactionType:
          inv.transactionModel === 'bill_to_ship_to' ? 2 : 1,
        docType: 'INV',
        docNumber: inv.invoiceNumber,
        docDate: inv.invoiceDate,
        fromGstin: inv.businessSnapshot?.gstin || '',
        fromTradeName: inv.businessSnapshot?.tradeName || inv.businessSnapshot?.legalName || '',
        fromAddress: { ...(inv.businessSnapshot?.address ?? makeEmptyAddress()) },
        toGstin: inv.billToSnapshot?.gstin || 'URP',
        toTradeName: inv.billToSnapshot?.tradeName || inv.billToSnapshot?.legalName || '',
        toAddress: { ...(inv.shipToSnapshot?.address ?? inv.billToSnapshot?.address ?? makeEmptyAddress()) },
        hsnCode: firstItem?.hsnCode ?? '',
        productName: firstItem?.productName ?? '',
        productDescription: firstItem?.productDesc ?? '',
        quantity: inv.items.reduce((s, i) => s + i.quantity, 0),
        unit: firstItem?.qtyUnit ?? 'MT',
        items,
        taxableValue: inv.taxableValue,
        cgstAmount: inv.cgstTotal,
        sgstAmount: inv.sgstTotal,
        igstAmount: inv.igstTotal,
        cessAmount: 0,
        otherValue: inv.roundOff ?? 0,
        totalInvoiceValue: inv.totalAmount,
        transMode: '1',
        transDistanceKm: Math.max(0, Math.round(options?.transDistanceKm ?? 0)),
        transporterId: matchedTransporterId,
        transporterName: normalizedTransporterName,
        vehicleNumber: (inv.vehicleNumber || '').replace(/\s+/g, '').toUpperCase(),
        vehicleType: 'R',
        transDocNumber: '',
        transDocDate: inv.invoiceDate,
        partBHistory: [],
        validationErrors: [],
        validationWarnings: [],
        portalCheckNotes: [],
        exportCount: 0,
        validityRuleVersion: EWB_VALIDITY_RULE_VERSION,
        notes: `Prepared from Tax Invoice ${inv.invoiceNumber}. Snapshot sealed at creation.`,
      };

      const validation = validateEwayBillRecord(record);
      record.validationErrors = validation.structuralErrors;
      record.validationWarnings = validation.businessWarnings;
      record.portalCheckNotes = validation.portalChecks;
      record.status = validation.isValidLocally
        ? validation.partBComplete
          ? 'ready_for_export'
          : 'part_b_pending'
        : 'local_draft';

      record.id = await targetDb.ewayBills.add(record);
      await targetDb.documentRelations.add({
        uid: createUid('rel'),
        sourceType: 'sales_invoice',
        sourceUid: inv.uid,
        sourceNumber: inv.invoiceNumber,
        targetType: 'eway_bill',
        targetUid: record.uid,
        targetNumber: record.localRefNumber,
        relationType: 'invoice_to_ewb',
        createdAt: now,
      });

      await logEwbEventUnsafe(targetDb, {
        ewayBillUid: record.uid,
        eventType: 'draft_created',
        newStatus: record.status,
        source: 'user',
        summary: `Created E-Way Bill draft ${record.localRefNumber} from Tax Invoice ${inv.invoiceNumber}`,
      });
      await recordAuditEvent(
        {
          entityType: 'ewayBill',
          entityUid: record.uid,
          action: 'create',
          summary: `Created EWB draft ${record.localRefNumber} from ${inv.invoiceNumber}`,
        },
        targetDb
      );
      return record;
    }
  );
}

export async function createEwbFromDeliveryChallan(
  challanUid: string,
  targetDb: StoneledgerDatabase = db,
  options?: { transDistanceKm?: number }
): Promise<EwayBillRecord> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.deliveryChallans,
      targetDb.ewayBills,
      targetDb.ewayBillEvents,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const dc: DeliveryChallan | undefined = await targetDb.deliveryChallans
        .where('uid')
        .equals(challanUid)
        .first();
      if (!dc) throw new Error('Delivery Challan not found.');
      const fy = dc.financialYear || getFinancialYear(dc.challanDate);
      const seq = await allocateDocumentNumberUnsafe('ewb_draft', fy, targetDb);
      const now = new Date().toISOString();

      const items: EwbLineItem[] = dc.items.map((it) => ({
        id: it.id,
        productName: it.productName,
        productDesc: it.description || it.productName,
        hsnCode: it.hsnCode || '',
        quantity: it.quantity,
        qtyUnit: it.unit || 'MT',
        taxableAmount: 0,
        cgstRate: 0,
        sgstRate: 0,
        igstRate: 0,
        cessRate: 0,
      }));

      const record: EwayBillRecord = {
        uid: createUid('ewb'),
        createdAt: now,
        updatedAt: now,
        localRefNumber: seq.number,
        financialYear: fy,
        schemaVersion: EWB_SCHEMA_VERSION,
        sourceType: 'delivery_challan',
        sourceUid: dc.uid,
        sourceNumber: dc.challanNumber,
        sourceSnapshotJson: JSON.stringify(dc),
        sourceSnapshotSealedAt: now,
        tripUid: dc.tripUid,
        dispatchUid: dc.dispatchUid,
        status: 'local_draft',
        portalIrn: DEFAULT_EWB_IRN,
        portalAckNumber: DEFAULT_EWB_ACK_NO,
        supplyType: 'O',
        subSupplyType: '8',
        subSupplyDesc: dc.reasonForMovement || 'Movement under Delivery Challan',
        reasonForTransport: dc.reasonForMovement,
        transactionType: 1,
        docType: 'CHL',
        docNumber: dc.challanNumber,
        docDate: dc.challanDate,
        fromGstin: dc.consignorGstin || '',
        fromTradeName: dc.consignorName,
        fromAddress: { ...dc.consignorAddress },
        toGstin: dc.consigneeGstin || 'URP',
        toTradeName: dc.consigneeName,
        toAddress: { ...dc.deliveryAddress },
        hsnCode: items[0]?.hsnCode ?? '',
        productName: items[0]?.productName ?? '',
        productDescription: items[0]?.productDesc ?? '',
        quantity: dc.totalQuantity,
        unit: dc.unit,
        items,
        taxableValue: 0,
        cgstAmount: 0,
        sgstAmount: 0,
        igstAmount: 0,
        cessAmount: 0,
        otherValue: 0,
        totalInvoiceValue: 0,
        transMode: '1',
        transDistanceKm: Math.max(0, Math.round(options?.transDistanceKm ?? 0)),
        transporterId: '',
        transporterName: dc.transporterName || '',
        vehicleNumber: dc.vehicleNumber || '',
        vehicleType: 'R',
        transDocNumber: dc.challanNumber,
        transDocDate: dc.challanDate,
        partBHistory: [],
        validationErrors: [],
        validationWarnings: [],
        portalCheckNotes: [],
        exportCount: 0,
        validityRuleVersion: EWB_VALIDITY_RULE_VERSION,
        notes: `Prepared from Delivery Challan ${dc.challanNumber}. Enter taxable values before export.`,
      };

      record.id = await targetDb.ewayBills.add(record);
      await targetDb.deliveryChallans.update(dc.id!, {
        ewayBillUid: record.uid,
        ewayBillRef: record.localRefNumber,
        updatedAt: now,
      });
      await targetDb.documentRelations.add({
        uid: createUid('rel'),
        sourceType: 'delivery_challan',
        sourceUid: dc.uid,
        sourceNumber: dc.challanNumber,
        targetType: 'eway_bill',
        targetUid: record.uid,
        targetNumber: record.localRefNumber,
        relationType: 'challan_to_ewb',
        createdAt: now,
      });
      await logEwbEventUnsafe(targetDb, {
        ewayBillUid: record.uid,
        eventType: 'draft_created',
        newStatus: record.status,
        source: 'user',
        summary: `Created E-Way Bill draft ${record.localRefNumber} from Delivery Challan ${dc.challanNumber}`,
      });
      return record;
    }
  );
}

export async function createManualEwbDraft(
  partial: Partial<EwayBillRecord>,
  targetDb: StoneledgerDatabase = db
): Promise<EwayBillRecord> {
  const docDate = partial.docDate || new Date().toISOString().slice(0, 10);
  const fy = getFinancialYear(docDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.ewayBills,
      targetDb.ewayBillEvents,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.auditLogs,
    ],
    async () => {
      const seq = await allocateDocumentNumberUnsafe('ewb_draft', fy, targetDb);
      const record: EwayBillRecord = {
        uid: createUid('ewb'),
        createdAt: now,
        updatedAt: now,
        localRefNumber: seq.number,
        financialYear: fy,
        schemaVersion: EWB_SCHEMA_VERSION,
        sourceType: 'standalone',
        status: 'local_draft',
        portalIrn: partial.portalIrn ?? DEFAULT_EWB_IRN,
        portalAckNumber: partial.portalAckNumber ?? DEFAULT_EWB_ACK_NO,
        supplyType: partial.supplyType ?? 'O',
        subSupplyType: partial.subSupplyType ?? '1',
        subSupplyDesc: partial.subSupplyDesc ?? '',
        reasonForTransport: partial.reasonForTransport ?? 'Supply',
        transactionType: partial.transactionType ?? 1,
        docType: partial.docType ?? 'INV',
        docNumber: partial.docNumber ?? '',
        docDate,
        fromGstin: partial.fromGstin ?? '',
        fromTradeName: partial.fromTradeName ?? '',
        fromAddress: partial.fromAddress ?? makeEmptyAddress(),
        toGstin: partial.toGstin ?? '',
        toTradeName: partial.toTradeName ?? '',
        toAddress: partial.toAddress ?? makeEmptyAddress(),
        hsnCode: partial.hsnCode ?? '',
        productName: partial.productName ?? '',
        productDescription: partial.productDescription ?? '',
        quantity: partial.quantity ?? 0,
        unit: partial.unit ?? 'MT',
        items: partial.items ?? [],
        taxableValue: partial.taxableValue ?? 0,
        cgstAmount: partial.cgstAmount ?? 0,
        sgstAmount: partial.sgstAmount ?? 0,
        igstAmount: partial.igstAmount ?? 0,
        cessAmount: partial.cessAmount ?? 0,
        otherValue: partial.otherValue ?? 0,
        totalInvoiceValue: partial.totalInvoiceValue ?? 0,
        transMode: partial.transMode ?? '1',
        transDistanceKm: partial.transDistanceKm ?? 0,
        transporterId: partial.transporterId ?? '',
        transporterName: partial.transporterName ?? '',
        vehicleNumber: partial.vehicleNumber ?? '',
        vehicleType: partial.vehicleType ?? 'R',
        transDocNumber: partial.transDocNumber ?? '',
        transDocDate: partial.transDocDate ?? docDate,
        partBHistory: [],
        validationErrors: [],
        validationWarnings: [],
        portalCheckNotes: [],
        exportCount: 0,
        validityRuleVersion: EWB_VALIDITY_RULE_VERSION,
        notes: partial.notes ?? '',
      };
      record.id = await targetDb.ewayBills.add(record);
      await logEwbEventUnsafe(targetDb, {
        ewayBillUid: record.uid,
        eventType: 'draft_created',
        newStatus: record.status,
        source: 'user',
        summary: `Created manual E-Way Bill draft ${record.localRefNumber}`,
      });
      await recordAuditEvent(
        {
          entityType: 'ewayBill',
          entityUid: record.uid,
          action: 'create',
          summary: `Created manual EWB draft ${record.localRefNumber}`,
        },
        targetDb
      );
      return record;
    }
  );
}

export async function saveEwbPartA(
  id: number,
  patch: Partial<EwayBillRecord>,
  targetDb: StoneledgerDatabase = db
): Promise<{ record: EwayBillRecord; report: EwbValidationReport }> {
  return targetDb.transaction('rw', [targetDb.ewayBills, targetDb.ewayBillEvents, targetDb.auditLogs], async () => {
    const existing = await targetDb.ewayBills.get(id);
    if (!existing) throw new Error('E-Way Bill record not found.');
    const now = new Date().toISOString();

    const merged: EwayBillRecord = {
      ...existing,
      ...patch,
      id: existing.id,
      uid: existing.uid,
      localRefNumber: existing.localRefNumber,
      sourceSnapshotJson: existing.sourceSnapshotJson,
      sourceSnapshotSealedAt: existing.sourceSnapshotSealedAt,
      portalEwbNumber: existing.portalEwbNumber,
      portalAckNumber: patch.portalAckNumber ?? existing.portalAckNumber,
      portalValidUpto: existing.portalValidUpto,
      updatedAt: now,
    };

    // Sync primary item summary if multi-item array was provided
    if (Array.isArray(merged.items) && merged.items.length > 0) {
      merged.hsnCode = merged.items[0].hsnCode || merged.hsnCode;
      merged.productName = merged.items[0].productName || merged.productName;
      merged.productDescription = merged.items[0].productDesc || merged.productDescription;
      merged.quantity = merged.items.reduce((s, i) => s + (Number(i.quantity) || 0), 0);
      merged.unit = merged.items[0].qtyUnit || merged.unit;
    }

    const report = validateEwayBillRecord(merged);
    merged.validationErrors = report.structuralErrors;
    merged.validationWarnings = report.businessWarnings;
    merged.portalCheckNotes = report.portalChecks;

    if (!['government_ewb_generated', 'active', 'cancelled', 'expired'].includes(existing.status)) {
      merged.status = report.isValidLocally
        ? report.partBComplete
          ? 'ready_for_export'
          : 'part_b_pending'
        : 'local_draft';
    }

    await targetDb.ewayBills.put(merged);
    await logEwbEventUnsafe(targetDb, {
      ewayBillUid: merged.uid,
      eventType: 'part_a_updated',
      previousStatus: existing.status,
      newStatus: merged.status,
      source: 'user',
      summary: `Updated Part A details for ${merged.localRefNumber}`,
    });
    return { record: merged, report };
  });
}

export async function saveEwbPartB(
  id: number,
  patch: {
    transMode: '1' | '2' | '3' | '4';
    vehicleNumber: string;
    vehicleType: 'R' | 'O';
    transporterId: string;
    transporterName: string;
    transDocNumber: string;
    transDocDate: string;
    transDistanceKm: number;
    vehicleChangeReason?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<{ record: EwayBillRecord; report: EwbValidationReport }> {
  return targetDb.transaction('rw', [targetDb.ewayBills, targetDb.ewayBillEvents, targetDb.auditLogs], async () => {
    const existing = await targetDb.ewayBills.get(id);
    if (!existing) throw new Error('E-Way Bill record not found.');
    const now = new Date().toISOString();

    const cleanVehicle = patch.vehicleNumber.replace(/[\s-]+/g, '').toUpperCase();
    const vehicleChanged =
      Boolean(existing.vehicleNumber) &&
      existing.vehicleNumber.replace(/[\s-]+/g, '').toUpperCase() !== cleanVehicle;

    const history = [...(existing.partBHistory ?? [])];
    if (vehicleChanged || (existing.transMode !== patch.transMode && existing.vehicleNumber)) {
      history.push({
        id: createUid('vh'),
        timestamp: now,
        previousVehicleNumber: existing.vehicleNumber,
        newVehicleNumber: cleanVehicle,
        previousTransMode: existing.transMode,
        newTransMode: patch.transMode,
        transDocNumber: patch.transDocNumber,
        transDocDate: patch.transDocDate,
        reason: patch.vehicleChangeReason?.trim() || 'Vehicle updated in Part B',
        actor: 'Local User',
      });
    }

    const updated: EwayBillRecord = {
      ...existing,
      transMode: patch.transMode,
      vehicleNumber: cleanVehicle,
      vehicleType: patch.vehicleType,
      transporterId: patch.transporterId.trim().toUpperCase(),
      transporterName: patch.transporterName.trim(),
      transDocNumber: patch.transDocNumber.trim(),
      transDocDate: patch.transDocDate,
      transDistanceKm: Math.max(0, roundCurrency(patch.transDistanceKm)),
      partBHistory: history,
      updatedAt: now,
    };

    const report = validateEwayBillRecord(updated);
    updated.validationErrors = report.structuralErrors;
    updated.validationWarnings = report.businessWarnings;
    updated.portalCheckNotes = report.portalChecks;

    if (vehicleChanged && existing.portalEwbNumber) {
      updated.status = 'updated';
    } else if (!['government_ewb_generated', 'active', 'cancelled', 'expired'].includes(existing.status)) {
      updated.status = report.isValidLocally
        ? report.partBComplete
          ? 'ready_for_export'
          : 'part_b_pending'
        : 'local_draft';
    }

    await targetDb.ewayBills.put(updated);
    await logEwbEventUnsafe(targetDb, {
      ewayBillUid: updated.uid,
      eventType: vehicleChanged ? 'vehicle_update_prepared' : 'part_b_updated',
      previousStatus: existing.status,
      newStatus: updated.status,
      source: 'user',
      summary: vehicleChanged
        ? `Updated vehicle ${existing.vehicleNumber} → ${cleanVehicle} (${patch.vehicleChangeReason || 'Part B update'})`
        : `Updated Part B transport details for ${updated.localRefNumber}`,
    });
    return { record: updated, report };
  });
}

export async function runAndPersistEwbValidation(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<EwbValidationReport> {
  return targetDb.transaction('rw', [targetDb.ewayBills, targetDb.ewayBillEvents], async () => {
    const existing = await targetDb.ewayBills.get(id);
    if (!existing) throw new Error('E-Way Bill record not found.');
    const report = validateEwayBillRecord(existing);
    const nextStatus: EwbStatus =
      ['government_ewb_generated', 'active', 'cancelled', 'expired'].includes(existing.status)
        ? existing.status
        : report.isValidLocally
          ? report.partBComplete
            ? 'ready_for_export'
            : 'part_b_pending'
          : 'validation_failed';

    await targetDb.ewayBills.put({
      ...existing,
      validationErrors: report.structuralErrors,
      validationWarnings: report.businessWarnings,
      portalCheckNotes: report.portalChecks,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });

    await logEwbEventUnsafe(targetDb, {
      ewayBillUid: existing.uid,
      eventType: report.isValidLocally ? 'validated' : 'validation_failed',
      previousStatus: existing.status,
      newStatus: nextStatus,
      source: 'validation',
      summary: report.isValidLocally
        ? `Local validation passed (${report.businessWarnings.length} warning(s))`
        : `Local validation failed (${report.structuralErrors.length} error(s))`,
      details: report.structuralErrors.join(' | ') || undefined,
    });

    return report;
  });
}

/**
 * Exports single or multiple E-Way Bill records in NIC bulk JSON schema 1.0.1121.
 * CRITICAL: Marks records as `exported` — NEVER `government_ewb_generated`!
 */
export async function exportEwayBillsToJson(
  ids: number[],
  userGstinFallback?: string,
  targetDb: StoneledgerDatabase = db
): Promise<{ exportRecord: EwayBillExportRecord; json: string; payloadErrors: string[] }> {
  if (ids.length === 0) throw new Error('Select at least one E-Way Bill record to export.');

  return targetDb.transaction(
    'rw',
    [targetDb.ewayBills, targetDb.ewayBillExports, targetDb.ewayBillEvents, targetDb.auditLogs],
    async () => {
      const records: EwayBillRecord[] = [];
      for (const id of ids) {
        const rec = await targetDb.ewayBills.get(id);
        if (rec) records.push(rec);
      }
      if (records.length === 0) throw new Error('No matching E-Way Bill records found.');

      const { json, errors } = buildNicBulkExportPayload(records, userGstinFallback);
      const now = new Date().toISOString();
      const exportRef = `EWB-EXP-${Date.now().toString(36).toUpperCase()}`;
      const fileName =
        records.length === 1
          ? `EWB_${records[0].localRefNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_${EWB_SCHEMA_VERSION}.json`
          : `EWB_BULK_${records.length}_${now.slice(0, 10)}.json`;

      const exportRecord: EwayBillExportRecord = {
        uid: createUid('ewbx'),
        createdAt: now,
        updatedAt: now,
        exportRef,
        schemaVersion: EWB_SCHEMA_VERSION,
        exportMode: records.length === 1 ? 'single' : 'bulk',
        recordUids: records.map((r) => r.uid),
        localRefNumbers: records.map((r) => r.localRefNumber),
        fileName,
        payloadJson: json,
        exportedAt: now,
        notes:
          errors.length > 0
            ? `Exported with ${errors.length} payload structural warning(s).`
            : 'Exported locally. Status remains NOT YET GOVERNMENT-GENERATED until portal response is imported.',
      };
      exportRecord.id = await targetDb.ewayBillExports.add(exportRecord);

      for (const rec of records) {
        // NEVER upgrade to government_ewb_generated merely because a JSON was downloaded!
        const nextStatus: EwbStatus =
          ['government_ewb_generated', 'active', 'cancelled', 'expired'].includes(rec.status)
            ? rec.status
            : 'exported';
        await targetDb.ewayBills.put({
          ...rec,
          status: nextStatus,
          exportCount: (rec.exportCount ?? 0) + 1,
          lastExportedAt: now,
          lastExportId: exportRecord.uid,
          updatedAt: now,
        });
        await logEwbEventUnsafe(targetDb, {
          ewayBillUid: rec.uid,
          eventType: 'json_exported',
          previousStatus: rec.status,
          newStatus: nextStatus,
          source: 'export',
          summary: `Exported JSON (${exportRef}, schema ${EWB_SCHEMA_VERSION}) — awaiting portal generation`,
        });
      }

      await recordAuditEvent(
        {
          entityType: 'ewayBillExport',
          entityUid: exportRecord.uid,
          action: 'export',
          summary: `Exported ${records.length} EWB record(s) to ${fileName} (schema ${EWB_SCHEMA_VERSION})`,
        },
        targetDb
      );

      return { exportRecord, json, payloadErrors: errors };
    }
  );
}

/**
 * Imports a real government E-Way Bill portal JSON response and strictly preserves
 * the raw response without fabricating missing fields.
 */
export async function importPortalResponseJson(
  params: {
    rawJson: string;
    sourceFileName?: string;
    manualTargetEwbId?: number;
  },
  targetDb: StoneledgerDatabase = db
): Promise<{
  matchedCount: number;
  unmatchedCount: number;
  error?: string;
  responses: EwayBillImportedResponse[];
}> {
  const parsed = parsePortalResponseJson(params.rawJson);
  const now = new Date().toISOString();

  if (!parsed.ok) {
    const errRec: EwayBillImportedResponse = {
      uid: createUid('ewbr'),
      createdAt: now,
      updatedAt: now,
      importStatus: 'error',
      rawJson: params.rawJson,
      errorMessage: parsed.error,
      sourceFileName: params.sourceFileName,
      importedAt: now,
    };
    await targetDb.ewayBillResponses.add(errRec);
    return { matchedCount: 0, unmatchedCount: 0, error: parsed.error, responses: [errRec] };
  }

  return targetDb.transaction(
    'rw',
    [targetDb.ewayBills, targetDb.ewayBillResponses, targetDb.ewayBillEvents, targetDb.auditLogs],
    async () => {
      const allEwbs = await targetDb.ewayBills.toArray();
      const responses: EwayBillImportedResponse[] = [];
      let matchedCount = 0;
      let unmatchedCount = 0;

      for (const item of parsed.items) {
        let matched: EwayBillRecord | undefined;
        let matchedBy: EwayBillImportedResponse['matchedBy'] = 'unmatched';

        if (params.manualTargetEwbId !== undefined && parsed.items.length === 1) {
          matched = allEwbs.find((e) => e.id === params.manualTargetEwbId);
          if (matched) matchedBy = 'manual';
        }
        if (!matched && item.localRefNumber) {
          matched = allEwbs.find(
            (e) => e.localRefNumber.toLowerCase() === item.localRefNumber!.toLowerCase()
          );
          if (matched) matchedBy = 'local_ref';
        }
        if (!matched && item.ewbNumber) {
          matched = allEwbs.find((e) => e.portalEwbNumber === item.ewbNumber);
          if (matched) matchedBy = 'ewb_number';
        }
        if (!matched && item.docNumber) {
          matched = allEwbs.find(
            (e) => e.docNumber.toLowerCase() === item.docNumber!.toLowerCase()
          );
          if (matched) matchedBy = 'doc_number';
        }

        const respRecord: EwayBillImportedResponse = {
          uid: createUid('ewbr'),
          createdAt: now,
          updatedAt: now,
          ewayBillUid: matched?.uid,
          localRefNumber: matched?.localRefNumber ?? item.localRefNumber,
          matchedBy,
          importStatus: matched ? 'matched' : 'unmatched',
          rawJson: JSON.stringify(item.rawEntry, null, 2),
          parsedEwbNumber: item.ewbNumber,
          parsedEwbDate: item.ewbDate,
          parsedAckNumber: item.ackNumber,
          parsedAckDate: item.ackDate,
          parsedValidFrom: item.validFrom,
          parsedValidUpto: item.validUpto,
          parsedPortalStatus: item.portalStatus,
          sourceFileName: params.sourceFileName,
          importedAt: now,
        };
        respRecord.id = await targetDb.ewayBillResponses.add(respRecord);
        responses.push(respRecord);

        if (matched) {
          matchedCount += 1;
          const isCancelledPortal = (item.portalStatus ?? '').toLowerCase().includes('cancel');
          const nextStatus: EwbStatus = isCancelledPortal
            ? 'cancelled'
            : item.ewbNumber
              ? 'government_ewb_generated'
              : matched.status;

          await targetDb.ewayBills.put({
            ...matched,
            portalEwbNumber: item.ewbNumber ?? matched.portalEwbNumber,
            portalEwbDate: item.ewbDate ?? matched.portalEwbDate,
            portalAckNumber: item.ackNumber ?? matched.portalAckNumber,
            portalAckDate: item.ackDate ?? matched.portalAckDate,
            portalValidFrom: item.validFrom ?? matched.portalValidFrom,
            portalValidUpto: item.validUpto ?? matched.portalValidUpto,
            portalStatus: item.portalStatus ?? matched.portalStatus,
            portalIrn: item.irn ?? matched.portalIrn,
            portalQrData: item.signedQrCode ?? matched.portalQrData,
            cewbNumber: item.cewbNumber ?? matched.cewbNumber,
            portalImportSource: params.sourceFileName || 'JSON paste import',
            status: nextStatus,
            updatedAt: now,
          });

          await logEwbEventUnsafe(targetDb, {
            ewayBillUid: matched.uid,
            eventType: 'portal_response_imported',
            previousStatus: matched.status,
            newStatus: nextStatus,
            source: 'portal_import',
            summary: item.ewbNumber
              ? `Imported portal EWB #${item.ewbNumber}${item.validUpto ? ` (valid upto ${item.validUpto})` : ''}`
              : 'Imported portal response JSON (no EWB number present in entry)',
          });
        } else {
          unmatchedCount += 1;
        }
      }

      await recordAuditEvent(
        {
          entityType: 'ewayBillResponse',
          entityUid: responses[0]?.uid ?? createUid('ewbr'),
          action: 'import',
          summary: `Imported EWB portal response: ${matchedCount} matched, ${unmatchedCount} unmatched`,
        },
        targetDb
      );

      return { matchedCount, unmatchedCount, responses };
    }
  );
}

export async function transitionEwbStatus(
  id: number,
  nextStatus: EwbStatus,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<EwayBillRecord> {
  return targetDb.transaction('rw', [targetDb.ewayBills, targetDb.ewayBillEvents, targetDb.auditLogs], async () => {
    const existing = await targetDb.ewayBills.get(id);
    if (!existing) throw new Error('E-Way Bill record not found.');
    if (nextStatus === 'government_ewb_generated' && !existing.portalEwbNumber) {
      throw new Error(
        'Cannot manually mark as Government Generated without an imported government E-Way Bill number.'
      );
    }
    if (nextStatus === 'cancelled' && reason.trim().length < 5) {
      throw new Error('Provide a cancellation reason (minimum 5 characters).');
    }

    const now = new Date().toISOString();
    const updated: EwayBillRecord = {
      ...existing,
      status: nextStatus,
      cancellationReason: nextStatus === 'cancelled' ? reason.trim() : existing.cancellationReason,
      cancelledAt: nextStatus === 'cancelled' ? now : existing.cancelledAt,
      updatedAt: now,
    };
    await targetDb.ewayBills.put(updated);
    await logEwbEventUnsafe(targetDb, {
      ewayBillUid: updated.uid,
      eventType: nextStatus === 'cancelled' ? 'cancelled' : 'status_changed',
      previousStatus: existing.status,
      newStatus: nextStatus,
      source: 'user',
      summary: `Status changed: ${existing.status} → ${nextStatus}${reason ? ` (${reason.trim()})` : ''}`,
    });
    return updated;
  });
}

export async function deleteEwayBill(id: number, targetDb: StoneledgerDatabase = db): Promise<void> {
  await targetDb.transaction('rw', [targetDb.ewayBills, targetDb.ewayBillEvents, targetDb.auditLogs], async () => {
    const existing = await targetDb.ewayBills.get(id);
    if (!existing) throw new Error('E-Way Bill record not found.');
    if (existing.portalEwbNumber || existing.dispatchUid) {
      throw new Error(
        `Cannot delete ${existing.localRefNumber} because it holds a government reference or is linked to a dispatch.`
      );
    }
    await targetDb.ewayBills.delete(id);
    await targetDb.ewayBillEvents.where('ewayBillUid').equals(existing.uid).delete();
    await recordAuditEvent(
      {
        entityType: 'ewayBill',
        entityUid: existing.uid,
        action: 'delete',
        summary: `Deleted local EWB draft ${existing.localRefNumber}`,
      },
      targetDb
    );
  });
}

export async function getEligibleInvoicesForEwb(targetDb: StoneledgerDatabase = db): Promise<SalesInvoice[]> {
  const all = await targetDb.salesInvoices.toArray();
  return all.filter(
    (inv) =>
      inv.documentKind === 'tax_invoice' &&
      inv.status !== 'cancelled' &&
      inv.status !== 'draft'
  );
}
