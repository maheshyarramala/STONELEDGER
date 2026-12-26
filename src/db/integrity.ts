import { db, type StoneledgerDatabase } from './database';
import { ALL_TABLE_NAMES, type TableName } from './types';

export interface TableHealthEntry {
  tableName: TableName;
  recordCount: number;
}

export interface IntegrityCheckReport {
  checkedAt: string;
  totalTables: number;
  totalRecords: number;
  tables: TableHealthEntry[];
  warnings: string[];
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
  storagePersisted: boolean | null;
  attachmentCount: number;
  attachmentTotalBytes: number;
  brokenAttachments: string[];
  status: 'healthy' | 'attention';
}

export async function getAllTableCounts(
  targetDb: StoneledgerDatabase = db
): Promise<TableHealthEntry[]> {
  const counts: TableHealthEntry[] = [];
  for (const tableName of ALL_TABLE_NAMES) {
    const count = await targetDb.table(tableName).count();
    counts.push({ tableName, recordCount: count });
  }
  return counts;
}

export async function runDatabaseIntegrityCheck(
  targetDb: StoneledgerDatabase = db
): Promise<IntegrityCheckReport> {
  const tables = await getAllTableCounts(targetDb);
  const totalRecords = tables.reduce((sum, entry) => sum + entry.recordCount, 0);
  const warnings: string[] = [];

  // Check singleton settings
  const settings = await targetDb.settings.get('app_settings');
  if (!settings) {
    warnings.push('Default application settings record is missing. Re-open or save settings to restore.');
  }

  // Check for negative document sequence values
  const sequences = await targetDb.documentSequences.toArray();
  for (const seq of sequences) {
    if (seq.currentValue < 0 || !Number.isInteger(seq.currentValue)) {
      warnings.push(`Document sequence "${seq.key}" has an invalid counter value (${seq.currentValue}).`);
    }
  }

  // Check sales invoice links to customers
  const customers = await targetDb.customers.toArray();
  const customerUids = new Set(customers.map((c) => c.uid));
  const salesInvoices = await targetDb.salesInvoices.toArray();
  for (const inv of salesInvoices) {
    if (!customerUids.has(inv.customerUid)) {
      warnings.push(`Sales invoice ${inv.invoiceNumber} references missing customer record (${inv.customerUid}).`);
    }
  }

  // Check purchase invoice links to suppliers
  const suppliers = await targetDb.suppliers.toArray();
  const supplierUids = new Set(suppliers.map((s) => s.uid));
  const purchaseInvoices = await targetDb.purchaseInvoices.toArray();
  for (const inv of purchaseInvoices) {
    if (!supplierUids.has(inv.supplierUid)) {
      warnings.push(
        `Purchase invoice ${inv.invoiceNumber} references missing supplier record (${inv.supplierUid}).`
      );
    }
  }

  // Check EWB event links to EWB records
  const ewbRecords = await targetDb.ewayBills.toArray();
  const ewbUids = new Set(ewbRecords.map((e) => e.uid));
  const ewbEvents = await targetDb.ewayBillEvents.toArray();
  const orphanEvents = ewbEvents.filter((evt) => !ewbUids.has(evt.ewayBillUid)).length;
  if (orphanEvents > 0) {
    warnings.push(`${orphanEvents} E-Way Bill history event(s) reference removed E-Way Bill records.`);
  }

  // Check order fulfillment links
  const [purchaseOrders, salesOrders, fulfillments, snapshots, relations] = await Promise.all([
    targetDb.purchaseOrders.toArray(),
    targetDb.salesOrders.toArray(),
    targetDb.orderFulfillments.toArray(),
    targetDb.documentSnapshots.toArray(),
    targetDb.documentRelations.toArray(),
  ]);
  const poUids = new Set(purchaseOrders.map((o) => o.uid));
  const soUids = new Set(salesOrders.map((o) => o.uid));
  for (const f of fulfillments) {
    const exists = f.orderType === 'purchase' ? poUids.has(f.orderUid) : soUids.has(f.orderUid);
    if (!exists) {
      warnings.push(
        `Fulfillment record ${f.referenceNumber} references missing ${f.orderType} order (${f.orderNumber}).`
      );
    }
  }

  // Check credit/debit notes reference existing original invoices
  const siUids = new Set(salesInvoices.map((inv) => inv.uid));
  const piUids = new Set(purchaseInvoices.map((inv) => inv.uid));
  for (const inv of salesInvoices) {
    if ((inv.documentKind === 'credit_note' || inv.documentKind === 'debit_note') && inv.originalInvoiceUid) {
      if (!siUids.has(inv.originalInvoiceUid)) {
        warnings.push(
          `${inv.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} ${inv.invoiceNumber} references missing original invoice (${inv.originalInvoiceNumber ?? inv.originalInvoiceUid}).`
        );
      }
    }
  }

  // Check immutable snapshot links
  for (const snap of snapshots) {
    const exists =
      snap.documentType === 'purchase_invoice'
        ? piUids.has(snap.documentUid)
        : siUids.has(snap.documentUid);
    if (!exists) {
      warnings.push(
        `Document snapshot for ${snap.documentNumber} references a missing ${snap.documentType} record.`
      );
    }
  }

  // Check document relation endpoints exist across orders, invoices, transport, challans, and EWBs
  const [trips, dispatches, deliveryChallans, weighments, lorryHires, ewbResponses] =
    await Promise.all([
      targetDb.trips.toArray(),
      targetDb.dispatches.toArray(),
      targetDb.deliveryChallans.toArray(),
      targetDb.weighments.toArray(),
      targetDb.lorryHires.toArray(),
      targetDb.ewayBillResponses.toArray(),
    ]);

  const tripUids = new Set(trips.map((t) => t.uid));
  const dispatchUids = new Set(dispatches.map((d) => d.uid));
  const challanUids = new Set(deliveryChallans.map((c) => c.uid));

  const orphanWeighments = weighments.filter((w) => w.tripUid && !tripUids.has(w.tripUid)).length;
  if (orphanWeighments > 0) {
    warnings.push(`${orphanWeighments} weighment record(s) reference missing trip records.`);
  }

  const orphanLorryHires = lorryHires.filter((lh) => lh.tripUid && !tripUids.has(lh.tripUid)).length;
  if (orphanLorryHires > 0) {
    warnings.push(`${orphanLorryHires} lorry hire record(s) reference missing trip records.`);
  }

  const orphanResp = ewbResponses.filter(
    (r) => r.ewayBillUid && !ewbUids.has(r.ewayBillUid)
  ).length;
  if (orphanResp > 0) {
    warnings.push(`${orphanResp} imported EWB portal response(s) reference missing EWB records.`);
  }

  const allDocUids = new Set([
    ...poUids,
    ...soUids,
    ...siUids,
    ...piUids,
    ...tripUids,
    ...dispatchUids,
    ...challanUids,
    ...ewbUids,
    ...weighments.map((w) => w.uid),
    ...lorryHires.map((lh) => lh.uid),
  ]);
  const orphanRelations = relations.filter(
    (rel) => !allDocUids.has(rel.sourceUid) || !allDocUids.has(rel.targetUid)
  ).length;
  if (orphanRelations > 0) {
    warnings.push(`${orphanRelations} document relation link(s) reference missing source or target records.`);
  }

  // Check Bundle 6 financial referential integrity
  const [payments, paymentAllocations, paymentEvents, advances, advanceAllocations, receipts, expenses] =
    await Promise.all([
      targetDb.payments.toArray(),
      targetDb.paymentAllocations.toArray(),
      targetDb.paymentEvents.toArray(),
      targetDb.advances.toArray(),
      targetDb.advanceAllocations.toArray(),
      targetDb.receipts.toArray(),
      targetDb.expenses.toArray(),
    ]);

  const paymentUids = new Set(payments.map((p) => p.uid));
  const advanceUids = new Set(advances.map((a) => a.uid));
  const lhUids = new Set(lorryHires.map((lh) => lh.uid));
  const expUids = new Set(expenses.map((e) => e.uid));

  const orphanPayAllocs = paymentAllocations.filter((a) => {
    if (!paymentUids.has(a.paymentUid)) return true;
    if (a.targetType === 'sales_invoice') return !siUids.has(a.targetUid);
    if (a.targetType === 'purchase_invoice') return !piUids.has(a.targetUid);
    if (a.targetType === 'lorry_hire') return !lhUids.has(a.targetUid);
    if (a.targetType === 'expense') return !expUids.has(a.targetUid);
    return false;
  }).length;
  if (orphanPayAllocs > 0) {
    warnings.push(`${orphanPayAllocs} payment allocation(s) reference missing payment or target document records.`);
  }

  const orphanPayEvents = paymentEvents.filter((ev) => !paymentUids.has(ev.paymentUid)).length;
  if (orphanPayEvents > 0) {
    warnings.push(`${orphanPayEvents} payment history event(s) reference missing payment records.`);
  }

  const orphanAdvAllocs = advanceAllocations.filter((a) => !advanceUids.has(a.advanceUid)).length;
  if (orphanAdvAllocs > 0) {
    warnings.push(`${orphanAdvAllocs} advance allocation(s) reference missing advance records.`);
  }

  const orphanReceipts = receipts.filter((r) => !paymentUids.has(r.paymentUid)).length;
  if (orphanReceipts > 0) {
    warnings.push(`${orphanReceipts} customer receipt(s) reference missing payment records.`);
  }

  // Attachment integrity & size check (inline data URLs across profile, transport, dispatches, payments, expenses)
  const [businessProfiles] = await Promise.all([targetDb.businessProfiles.toArray()]);
  const attachmentFields = [
    { name: 'businessProfiles', rows: businessProfiles, keys: ['logoDataUrl', 'signatureDataUrl'] },
    { name: 'lorryHires', rows: lorryHires, keys: ['attachmentDataUrl'] },
    { name: 'dispatches', rows: dispatches, keys: ['attachmentDataUrl'] },
    { name: 'weighments', rows: weighments, keys: ['slipAttachmentDataUrl'] },
    { name: 'payments', rows: payments, keys: ['attachmentDataUrl'] },
    { name: 'expenses', rows: expenses, keys: ['attachmentDataUrl'] },
  ];
  let attachmentCount = 0;
  let attachmentTotalBytes = 0;
  const brokenAttachments: string[] = [];
  const dataUrlRegex = /^data:[a-zA-Z0-9.+/-]+(?:;[a-zA-Z0-9=._-]+)*;base64,[A-Za-z0-9+/=\s]+$/;

  for (const group of attachmentFields) {
    for (const row of group.rows) {
      const rec = row as unknown as Record<string, unknown>;
      for (const key of group.keys) {
        const val = rec[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          attachmentCount += 1;
          if (!dataUrlRegex.test(val)) {
            brokenAttachments.push(`${group.name}[${String(rec.uid ?? '')}].${key}`);
          } else {
            const commaIdx = val.indexOf(',');
            const b64 = commaIdx === -1 ? '' : val.slice(commaIdx + 1);
            const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
            attachmentTotalBytes += Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
          }
        }
      }
    }
  }
  if (brokenAttachments.length > 0) {
    warnings.push(`${brokenAttachments.length} embedded attachment(s) have invalid data URL formatting.`);
  }

  // Storage estimate & persistence check (browser API, safe fallback in Node/tests)
  let storageUsageBytes: number | null = null;
  let storageQuotaBytes: number | null = null;
  let storagePersisted: boolean | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage) {
    if (typeof navigator.storage.estimate === 'function') {
      try {
        const estimate = await navigator.storage.estimate();
        storageUsageBytes = estimate.usage ?? null;
        storageQuotaBytes = estimate.quota ?? null;
      } catch {
        storageUsageBytes = null;
        storageQuotaBytes = null;
      }
    }
    if (typeof navigator.storage.persisted === 'function') {
      try {
        storagePersisted = await navigator.storage.persisted();
      } catch {
        storagePersisted = null;
      }
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    totalTables: tables.length,
    totalRecords,
    tables,
    warnings,
    storageUsageBytes,
    storageQuotaBytes,
    storagePersisted,
    attachmentCount,
    attachmentTotalBytes,
    brokenAttachments,
    status: warnings.length === 0 ? 'healthy' : 'attention',
  };
}

export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.persist !== 'function'
  ) {
    return { supported: false, persisted: false };
  }
  try {
    const persisted = await navigator.storage.persist();
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: false };
  }
}
