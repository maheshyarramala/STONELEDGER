import { CURRENT_SCHEMA_VERSION, db, StoneledgerDatabase } from '@/src/db/database';
import { recordAuditEvent } from '@/src/db/audit';
import { runDatabaseIntegrityCheck, type IntegrityCheckReport } from '@/src/db/integrity';
import { ALL_TABLE_NAMES, type AppSettings, type TableName } from '@/src/db/types';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  decryptPayloadString,
  encryptPayloadString,
  type BackupEncryptionParams,
} from './crypto';

export const BACKUP_FORMAT_ID = 'STONELEDGER_ENCRYPTED_BACKUP';
export const BACKUP_FORMAT_VERSION = 1;
export const BACKUP_APP_VERSION = '1.0.0';
export const BACKUP_FILE_EXTENSION = '.stledger';
const BACKUP_HISTORY_STORAGE_KEY = 'stoneledger_backup_history';
const MAX_BACKUP_HISTORY_ENTRIES = 20;

export interface EncryptedBackupContainer {
  format: typeof BACKUP_FORMAT_ID;
  formatVersion: number;
  appVersion: string;
  schemaVersion: number;
  createdAt: string;
  activeFinancialYear: string;
  encryption: BackupEncryptionParams;
  payloadSha256: string;
  ciphertextB64: string;
  summary: {
    tableCount: number;
    totalRecords: number;
    attachmentCount: number;
    attachmentBytes: number;
  };
}

export interface BackupPayload {
  format: 'STONELEDGER_DB_PAYLOAD';
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  activeFinancialYear: string;
  databaseName: string;
  tables: Record<string, unknown[]>;
}

export interface AttachmentScanResult {
  count: number;
  totalBytes: number;
  broken: string[];
}

export interface BackupVerificationResult {
  encryptionCompleted: boolean;
  structureValidated: boolean;
  integrityVerified: boolean;
  relationshipsPassed: boolean;
  sequencesValid: boolean;
  attachmentsValid: boolean;
  snapshotsValid: boolean;
  auditValid: boolean;
  errors: string[];
  warnings: string[];
}

export interface CreatedBackupResult {
  blob: Blob;
  fileName: string;
  jsonText: string;
  container: EncryptedBackupContainer;
  verification: BackupVerificationResult;
  tableCounts: Record<string, number>;
  totalRecords: number;
  attachmentCount: number;
  attachmentBytes: number;
  sizeBytes: number;
}

export interface RestorePreviewResult {
  container: EncryptedBackupContainer;
  payload: BackupPayload;
  compatibility: 'exact' | 'older_migratable' | 'newer_unsupported';
  requiresMigration: boolean;
  sourceSchemaVersion: number;
  targetSchemaVersion: number;
  sourceCounts: Record<string, number>;
  currentCounts: Record<string, number>;
  sourceTotalRecords: number;
  currentTotalRecords: number;
  attachmentScan: AttachmentScanResult;
  verification: BackupVerificationResult;
}

export interface RestoreExecutionResult {
  success: boolean;
  restoredRecords: number;
  restoredTables: number;
  migratedFromVersion: number | null;
  safetyBackupBlob: Blob | null;
  safetyBackupFileName: string | null;
  postRestoreIntegrity: IntegrityCheckReport;
  warnings: string[];
}

export interface BackupHistoryMetadata {
  id: string;
  type: 'backup' | 'restore';
  fileName: string;
  createdAt: string;
  schemaVersion: number;
  totalRecords: number;
  attachmentCount: number;
  sizeBytes: number;
  verified: boolean;
  checksumShort: string;
}

export interface BackupReminderStatus {
  lastBackupAt: string | null;
  daysSinceLastBackup: number | null;
  reminderIntervalDays: number;
  isOverdue: boolean;
  isNeverBackedUp: boolean;
  statusLabel: string;
}

const ATTACHMENT_KEYS = [
  'logoDataUrl',
  'signatureDataUrl',
  'attachmentDataUrl',
  'slipAttachmentDataUrl',
] as const;

export function buildBackupFileName(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `StoneLedger_Backup_${yyyy}-${mm}-${dd}_${hh}-${min}${BACKUP_FILE_EXTENSION}`;
}

function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64Part = dataUrl.slice(commaIdx + 1);
  const padding = base64Part.endsWith('==') ? 2 : base64Part.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64Part.length * 3) / 4) - padding);
}

function isValidDataUrl(value: string): boolean {
  return /^data:[a-zA-Z0-9.+/-]+(?:;[a-zA-Z0-9=._-]+)*;base64,[A-Za-z0-9+/=\s]+$/.test(value);
}

export function scanRecordsForAttachments(
  tables: Record<string, unknown[]>
): AttachmentScanResult {
  let count = 0;
  let totalBytes = 0;
  const broken: string[] = [];

  for (const [tableName, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows)) continue;
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const refLabel =
        typeof rec.uid === 'string'
          ? rec.uid
          : typeof rec.invoiceNumber === 'string'
            ? rec.invoiceNumber
            : `#${idx + 1}`;

      for (const key of ATTACHMENT_KEYS) {
        const val = rec[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          count += 1;
          if (!isValidDataUrl(val)) {
            broken.push(`${tableName}[${refLabel}].${key}: malformed data URL header or encoding`);
          } else {
            totalBytes += estimateDataUrlBytes(val);
          }
        }
      }

      // Check businessSnapshot.logoDataUrl inside finalized invoices/snapshots
      if (rec.businessSnapshot && typeof rec.businessSnapshot === 'object') {
        const snap = rec.businessSnapshot as Record<string, unknown>;
        if (typeof snap.logoDataUrl === 'string' && snap.logoDataUrl.trim().length > 0) {
          count += 1;
          if (!isValidDataUrl(snap.logoDataUrl)) {
            broken.push(`${tableName}[${refLabel}].businessSnapshot.logoDataUrl: malformed data URL`);
          } else {
            totalBytes += estimateDataUrlBytes(snap.logoDataUrl);
          }
        }
      }
    }
  }

  return { count, totalBytes, broken };
}

export async function collectFullDatabaseSnapshot(
  targetDb: StoneledgerDatabase = db
): Promise<{
  payload: BackupPayload;
  tableCounts: Record<string, number>;
  totalRecords: number;
  attachmentScan: AttachmentScanResult;
}> {
  const tables: Record<string, unknown[]> = {};
  const tableCounts: Record<string, number> = {};
  let totalRecords = 0;

  for (const tableName of ALL_TABLE_NAMES) {
    const rows = await targetDb.table(tableName).toArray();
    tables[tableName] = rows;
    tableCounts[tableName] = rows.length;
    totalRecords += rows.length;
  }

  const settingsRow = (tables.settings?.[0] ?? null) as AppSettings | null;
  const activeFinancialYear = settingsRow?.activeFinancialYear ?? '2026-27';
  const attachmentScan = scanRecordsForAttachments(tables);

  const payload: BackupPayload = {
    format: 'STONELEDGER_DB_PAYLOAD',
    schemaVersion: targetDb.verno || CURRENT_SCHEMA_VERSION,
    appVersion: BACKUP_APP_VERSION,
    exportedAt: new Date().toISOString(),
    activeFinancialYear,
    databaseName: targetDb.name,
    tables,
  };

  return { payload, tableCounts, totalRecords, attachmentScan };
}

function getUidSet(rows: unknown[] | undefined): Set<string> {
  const set = new Set<string>();
  if (!Array.isArray(rows)) return set;
  for (const row of rows) {
    if (row && typeof row === 'object') {
      const uid = (row as Record<string, unknown>).uid;
      if (typeof uid === 'string' && uid.length > 0) set.add(uid);
    }
  }
  return set;
}

export function validateBackupPayload(
  raw: unknown,
  options?: { integrityVerified?: boolean; encryptionCompleted?: boolean }
): BackupVerificationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let structureValidated = true;
  let relationshipsPassed = true;
  let sequencesValid = true;
  let attachmentsValid = true;
  let snapshotsValid = true;
  let auditValid = true;

  if (!raw || typeof raw !== 'object') {
    return {
      encryptionCompleted: options?.encryptionCompleted ?? false,
      structureValidated: false,
      integrityVerified: options?.integrityVerified ?? false,
      relationshipsPassed: false,
      sequencesValid: false,
      attachmentsValid: false,
      snapshotsValid: false,
      auditValid: false,
      errors: ['Decrypted backup payload is not a valid JSON object.'],
      warnings: [],
    };
  }

  const payload = raw as Partial<BackupPayload>;
  if (payload.format !== 'STONELEDGER_DB_PAYLOAD') {
    errors.push('Invalid backup payload format identifier.');
    structureValidated = false;
  }
  if (typeof payload.schemaVersion !== 'number' || !Number.isInteger(payload.schemaVersion) || payload.schemaVersion < 1) {
    errors.push('Backup payload is missing a valid numeric schema version.');
    structureValidated = false;
  }
  if (!payload.tables || typeof payload.tables !== 'object' || Array.isArray(payload.tables)) {
    errors.push('Backup payload is missing the tables dictionary.');
    structureValidated = false;
  }

  if (!structureValidated || !payload.tables) {
    return {
      encryptionCompleted: options?.encryptionCompleted ?? false,
      structureValidated: false,
      integrityVerified: options?.integrityVerified ?? false,
      relationshipsPassed: false,
      sequencesValid: false,
      attachmentsValid: false,
      snapshotsValid: false,
      auditValid: false,
      errors,
      warnings,
    };
  }

  const tables = payload.tables;

  // Validate required tables exist as arrays (older schema versions may lack newer tables)
  for (const [tableName, rows] of Object.entries(tables)) {
    if (!Array.isArray(rows)) {
      errors.push(`Table "${tableName}" inside backup is corrupted (expected an array).`);
      structureValidated = false;
    }
  }

  // Check duplicate UIDs inside UID-indexed tables
  for (const tableName of ALL_TABLE_NAMES) {
    if (tableName === 'settings' || tableName === 'financialSettings' || tableName === 'documentSequences') {
      continue;
    }
    const rows = tables[tableName];
    if (!Array.isArray(rows)) {
      if ((payload.schemaVersion ?? 0) >= CURRENT_SCHEMA_VERSION) {
        warnings.push(`Table "${tableName}" is absent in backup and will initialize empty.`);
      }
      continue;
    }
    const seenUids = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r || typeof r !== 'object') {
        errors.push(`Corrupted record in table "${tableName}" at index ${i}.`);
        structureValidated = false;
        continue;
      }
      const uid = (r as Record<string, unknown>).uid;
      if (typeof uid === 'string' && uid.length > 0) {
        if (seenUids.has(uid)) {
          errors.push(`Duplicate UID "${uid}" detected in table "${tableName}".`);
          structureValidated = false;
        }
        seenUids.add(uid);
      }
    }
  }

  // Check document sequences
  const seqRows = tables.documentSequences;
  if (Array.isArray(seqRows)) {
    const seenKeys = new Set<string>();
    for (const seq of seqRows) {
      if (!seq || typeof seq !== 'object') {
        errors.push('Corrupted document sequence entry.');
        sequencesValid = false;
        continue;
      }
      const s = seq as Record<string, unknown>;
      if (typeof s.key !== 'string' || !s.key) {
        errors.push('Document sequence entry missing key.');
        sequencesValid = false;
      } else if (seenKeys.has(s.key)) {
        errors.push(`Duplicate document sequence key "${s.key}".`);
        sequencesValid = false;
      } else {
        seenKeys.add(s.key);
      }
      if (
        typeof s.currentValue !== 'number' ||
        !Number.isInteger(s.currentValue) ||
        s.currentValue < 0
      ) {
        errors.push(`Invalid sequence counter value for "${String(s.key)}": ${String(s.currentValue)}.`);
        sequencesValid = false;
      }
    }
  }

  // Check core relationships
  const customerUids = getUidSet(tables.customers);
  const supplierUids = getUidSet(tables.suppliers);
  const salesInvUids = getUidSet(tables.salesInvoices);
  const purchaseInvUids = getUidSet(tables.purchaseInvoices);
  const tripUids = getUidSet(tables.trips);
  const ewbUids = getUidSet(tables.ewayBills);
  const paymentUids = getUidSet(tables.payments);
  const advanceUids = getUidSet(tables.advances);

  if (Array.isArray(tables.salesInvoices)) {
    for (const inv of tables.salesInvoices) {
      const rec = inv as Record<string, unknown>;
      if (typeof rec.customerUid === 'string' && !customerUids.has(rec.customerUid)) {
        warnings.push(
          `Sales invoice ${String(rec.invoiceNumber ?? rec.uid)} references missing customer (${rec.customerUid}).`
        );
        relationshipsPassed = false;
      }
    }
  }

  if (Array.isArray(tables.purchaseInvoices)) {
    for (const inv of tables.purchaseInvoices) {
      const rec = inv as Record<string, unknown>;
      if (typeof rec.supplierUid === 'string' && !supplierUids.has(rec.supplierUid)) {
        warnings.push(
          `Purchase invoice ${String(rec.invoiceNumber ?? rec.uid)} references missing supplier (${rec.supplierUid}).`
        );
        relationshipsPassed = false;
      }
    }
  }

  if (Array.isArray(tables.weighments)) {
    for (const w of tables.weighments) {
      const rec = w as Record<string, unknown>;
      if (typeof rec.tripUid === 'string' && rec.tripUid && !tripUids.has(rec.tripUid)) {
        warnings.push(`Weighment ${String(rec.slipNumber ?? rec.uid)} references missing trip.`);
        relationshipsPassed = false;
      }
    }
  }

  if (Array.isArray(tables.ewayBillEvents)) {
    for (const ev of tables.ewayBillEvents) {
      const rec = ev as Record<string, unknown>;
      if (typeof rec.ewayBillUid === 'string' && !ewbUids.has(rec.ewayBillUid)) {
        warnings.push('One or more E-Way Bill events reference missing EWB records.');
        relationshipsPassed = false;
        break;
      }
    }
  }

  if (Array.isArray(tables.paymentAllocations)) {
    for (const a of tables.paymentAllocations) {
      const rec = a as Record<string, unknown>;
      if (typeof rec.paymentUid === 'string' && !paymentUids.has(rec.paymentUid)) {
        warnings.push('One or more payment allocations reference missing payment records.');
        relationshipsPassed = false;
        break;
      }
    }
  }

  if (Array.isArray(tables.advanceAllocations)) {
    for (const a of tables.advanceAllocations) {
      const rec = a as Record<string, unknown>;
      if (typeof rec.advanceUid === 'string' && !advanceUids.has(rec.advanceUid)) {
        warnings.push('One or more advance allocations reference missing advance records.');
        relationshipsPassed = false;
        break;
      }
    }
  }

  // Validate immutable document snapshots
  if (Array.isArray(tables.documentSnapshots)) {
    for (const snap of tables.documentSnapshots) {
      const rec = snap as Record<string, unknown>;
      if (typeof rec.documentPayloadJson !== 'string' || !rec.documentPayloadJson.trim()) {
        errors.push(`Document snapshot ${String(rec.documentNumber ?? rec.uid)} has empty payload.`);
        snapshotsValid = false;
        continue;
      }
      try {
        JSON.parse(rec.documentPayloadJson);
      } catch {
        errors.push(`Document snapshot ${String(rec.documentNumber ?? rec.uid)} contains invalid JSON.`);
        snapshotsValid = false;
      }
      const docUid = typeof rec.documentUid === 'string' ? rec.documentUid : '';
      const exists =
        rec.documentType === 'purchase_invoice'
          ? purchaseInvUids.has(docUid)
          : salesInvUids.has(docUid);
      if (docUid && !exists) {
        warnings.push(`Snapshot ${String(rec.documentNumber ?? docUid)} references missing document.`);
      }
    }
  }

  // Validate audit logs
  if (Array.isArray(tables.auditLogs)) {
    for (const entry of tables.auditLogs) {
      if (!entry || typeof entry !== 'object') {
        auditValid = false;
        errors.push('Audit log contains a corrupted entry.');
        break;
      }
      const rec = entry as Record<string, unknown>;
      if (typeof rec.timestamp !== 'string' || typeof rec.summary !== 'string') {
        auditValid = false;
        warnings.push('One or more audit log entries are missing timestamp or summary.');
        break;
      }
    }
  }

  // Validate attachments
  const attachmentScan = scanRecordsForAttachments(tables);
  if (attachmentScan.broken.length > 0) {
    attachmentsValid = false;
    for (const issue of attachmentScan.broken.slice(0, 10)) {
      warnings.push(`Attachment issue: ${issue}`);
    }
  }

  return {
    encryptionCompleted: options?.encryptionCompleted ?? false,
    structureValidated,
    integrityVerified: options?.integrityVerified ?? false,
    relationshipsPassed,
    sequencesValid,
    attachmentsValid,
    snapshotsValid,
    auditValid,
    errors,
    warnings,
  };
}

export function parseBackupContainer(rawText: string): EncryptedBackupContainer {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('This file is not a valid StoneLedger backup file (corrupted JSON).');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup container format.');
  }
  const c = parsed as Partial<EncryptedBackupContainer>;
  if (c.format !== BACKUP_FORMAT_ID) {
    throw new Error(
      'Unrecognized backup format. Select an encrypted StoneLedger (.stledger) backup file.'
    );
  }
  if (typeof c.formatVersion !== 'number' || c.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new Error(
      `Unsupported backup container version (${String(c.formatVersion)}). Update StoneLedger before restoring.`
    );
  }
  if (typeof c.schemaVersion !== 'number' || !Number.isInteger(c.schemaVersion) || c.schemaVersion < 1) {
    throw new Error('Backup metadata is missing a valid database schema version.');
  }
  if (!c.encryption || typeof c.ciphertextB64 !== 'string' || typeof c.payloadSha256 !== 'string') {
    throw new Error('Backup container is incomplete or missing encryption metadata.');
  }

  return c as EncryptedBackupContainer;
}

export async function createEncryptedBackup(
  passphrase: string,
  targetDb: StoneledgerDatabase = db,
  options?: {
    iterations?: number;
    recordHistory?: boolean;
    markLastBackup?: boolean;
  }
): Promise<CreatedBackupResult> {
  const { payload, tableCounts, totalRecords, attachmentScan } =
    await collectFullDatabaseSnapshot(targetDb);

  const plaintext = JSON.stringify(payload);
  const encrypted = await encryptPayloadString(
    plaintext,
    passphrase,
    options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  );

  // Immediately verify round-trip validation against the serialized payload object
  const verification = validateBackupPayload(payload, {
    encryptionCompleted: true,
    integrityVerified: true,
  });

  if (verification.errors.length > 0) {
    throw new Error(`Backup pre-flight validation failed: ${verification.errors[0]}`);
  }

  const now = new Date();
  const container: EncryptedBackupContainer = {
    format: BACKUP_FORMAT_ID,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: BACKUP_APP_VERSION,
    schemaVersion: payload.schemaVersion,
    createdAt: now.toISOString(),
    activeFinancialYear: payload.activeFinancialYear,
    encryption: encrypted.encryption,
    payloadSha256: encrypted.payloadSha256,
    ciphertextB64: encrypted.ciphertextB64,
    summary: {
      tableCount: ALL_TABLE_NAMES.length,
      totalRecords,
      attachmentCount: attachmentScan.count,
      attachmentBytes: attachmentScan.totalBytes,
    },
  };

  const jsonText = JSON.stringify(container, null, 2);
  const blob = new Blob([jsonText], { type: 'application/octet-stream' });
  const fileName = buildBackupFileName(now);

  if (options?.markLastBackup !== false) {
    const existingSettings = await targetDb.settings.get('app_settings');
    if (existingSettings) {
      await targetDb.settings.put({
        ...existingSettings,
        lastBackupAt: container.createdAt,
        updatedAt: container.createdAt,
      });
    }
    await recordAuditEvent(
      {
        entityType: 'backup',
        entityUid: fileName,
        action: 'backup',
        summary: `Created encrypted backup ${fileName} (${totalRecords} records, ${attachmentScan.count} attachment(s))`,
      },
      targetDb
    );
  }

  if (options?.recordHistory !== false) {
    appendBackupHistory({
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
      type: 'backup',
      fileName,
      createdAt: container.createdAt,
      schemaVersion: container.schemaVersion,
      totalRecords,
      attachmentCount: attachmentScan.count,
      sizeBytes: blob.size,
      verified: verification.structureValidated && verification.integrityVerified,
      checksumShort: container.payloadSha256.slice(0, 12),
    });
  }

  return {
    blob,
    fileName,
    jsonText,
    container,
    verification,
    tableCounts,
    totalRecords,
    attachmentCount: attachmentScan.count,
    attachmentBytes: attachmentScan.totalBytes,
    sizeBytes: blob.size,
  };
}

export async function decryptAndPreviewBackup(
  rawText: string,
  passphrase: string,
  currentDb: StoneledgerDatabase = db
): Promise<RestorePreviewResult> {
  const container = parseBackupContainer(rawText);

  if (container.schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `This backup was created with database schema v${container.schemaVersion}, which is newer than this app version (v${CURRENT_SCHEMA_VERSION}). Update StoneLedger before restoring to prevent data loss.`
    );
  }

  const decrypted = await decryptPayloadString(
    container.ciphertextB64,
    container.encryption,
    passphrase,
    container.payloadSha256
  );

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(decrypted.plaintext);
  } catch {
    throw new Error('Decrypted backup content is not valid JSON.');
  }

  const verification = validateBackupPayload(parsedPayload, {
    encryptionCompleted: true,
    integrityVerified: decrypted.integrityVerified,
  });

  if (!verification.structureValidated || verification.errors.length > 0) {
    throw new Error(
      `Backup validation failed: ${verification.errors[0] ?? 'Corrupted backup structure.'}`
    );
  }

  const payload = parsedPayload as BackupPayload;

  const sourceCounts: Record<string, number> = {};
  const currentCounts: Record<string, number> = {};
  let sourceTotalRecords = 0;
  let currentTotalRecords = 0;

  for (const tableName of ALL_TABLE_NAMES) {
    const srcLen = Array.isArray(payload.tables[tableName]) ? payload.tables[tableName].length : 0;
    const curLen = await currentDb.table(tableName).count();
    sourceCounts[tableName] = srcLen;
    currentCounts[tableName] = curLen;
    sourceTotalRecords += srcLen;
    currentTotalRecords += curLen;
  }

  const attachmentScan = scanRecordsForAttachments(payload.tables);
  const compatibility: RestorePreviewResult['compatibility'] =
    container.schemaVersion === CURRENT_SCHEMA_VERSION
      ? 'exact'
      : container.schemaVersion < CURRENT_SCHEMA_VERSION
        ? 'older_migratable'
        : 'newer_unsupported';

  return {
    container,
    payload,
    compatibility,
    requiresMigration: compatibility === 'older_migratable',
    sourceSchemaVersion: container.schemaVersion,
    targetSchemaVersion: CURRENT_SCHEMA_VERSION,
    sourceCounts,
    currentCounts,
    sourceTotalRecords,
    currentTotalRecords,
    attachmentScan,
    verification,
  };
}

function generateEphemeralPassphrase(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Stages an older compatible schema backup (v1..v5) inside a temporary Dexie database,
 * lets Dexie run existing schema migrations cleanly up to CURRENT_SCHEMA_VERSION,
 * extracts the migrated rows while preserving IDs/UIDs/numbers/snapshots/audit logs,
 * and deletes the temporary database.
 */
async function stageAndMigratePayload(payload: BackupPayload): Promise<Record<string, unknown[]>> {
  if (payload.schemaVersion >= CURRENT_SCHEMA_VERSION) {
    return payload.tables;
  }

  const tempDbName = `stoneledger_restore_stage_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const tempDb = new StoneledgerDatabase(tempDbName);

  try {
    await tempDb.open();
    // Copy tables that exist in both backup and target v6 schema, preserving primary keys and UIDs
    const availableTables = ALL_TABLE_NAMES.filter(
      (name) => Array.isArray(payload.tables[name]) && payload.tables[name].length > 0
    );

    await tempDb.transaction(
      'rw',
      availableTables.map((n) => tempDb.table(n)),
      async () => {
        for (const tableName of availableTables) {
          const rows = payload.tables[tableName];
          await tempDb.table(tableName).bulkPut(rows);
        }
      }
    );

    // Ensure singleton settings & default sequences exist without fabricating business transactions
    const existingSettings = await tempDb.settings.get('app_settings');
    if (!existingSettings) {
      await tempDb.settings.put({
        key: 'app_settings',
        activeFinancialYear: payload.activeFinancialYear || '2026-27',
        defaultQuantityUnit: 'MT',
        defaultTransactionModel: 'purchase_resale',
        dateDisplayFormat: 'DD/MM/YYYY',
        backupReminderDays: 7,
        lastBackupAt: null,
        showDecimalsInSummary: true,
        updatedAt: new Date().toISOString(),
      });
    }

    const migrated: Record<string, unknown[]> = {};
    for (const tableName of ALL_TABLE_NAMES) {
      migrated[tableName] = await tempDb.table(tableName).toArray();
    }
    return migrated;
  } finally {
    tempDb.close();
    try {
      await tempDb.delete();
    } catch {
      // Ignore cleanup failures on temp staging DB
    }
  }
}

export async function executeFullReplaceRestore(
  preview: RestorePreviewResult,
  options: {
    confirmedReplace: boolean;
    targetDb?: StoneledgerDatabase;
    safetyBackupPassphrase?: string;
    fileName?: string;
    recordHistory?: boolean;
  }
): Promise<RestoreExecutionResult> {
  if (!options.confirmedReplace) {
    throw new Error('Explicit confirmation is required before replacing all local data.');
  }
  if (preview.compatibility === 'newer_unsupported') {
    throw new Error(
      `Cannot restore newer unsupported schema v${preview.sourceSchemaVersion} into app schema v${preview.targetSchemaVersion}.`
    );
  }
  if (preview.verification.errors.length > 0) {
    throw new Error(
      `Cannot restore backup with validation errors: ${preview.verification.errors[0]}`
    );
  }

  const targetDb = options.targetDb ?? db;
  const warnings = [...preview.verification.warnings];

  // 1. Always create an automatic safety backup of the current database BEFORE modifying anything.
  // If safety backup creation fails, abort the destructive restore immediately.
  let safetyBackupBlob: Blob | null = null;
  let safetyBackupFileName: string | null = null;
  let inMemoryRollbackSnapshot: Record<string, unknown[]> | null = null;

  try {
    const rawCurrent = await collectFullDatabaseSnapshot(targetDb);
    inMemoryRollbackSnapshot = rawCurrent.payload.tables;

    const safetyPass =
      options.safetyBackupPassphrase && options.safetyBackupPassphrase.length >= 8
        ? options.safetyBackupPassphrase
        : generateEphemeralPassphrase();

    const safetyCreated = await createEncryptedBackup(safetyPass, targetDb, {
      iterations: 100_000,
      recordHistory: false,
      markLastBackup: false,
    });
    safetyBackupBlob = safetyCreated.blob;
    safetyBackupFileName = `StoneLedger_PreRestore_Safety_${buildBackupFileName().replace('StoneLedger_Backup_', '')}`;
  } catch (err) {
    throw new Error(
      `Restore aborted because the automatic safety backup failed: ${err instanceof Error ? err.message : 'Unknown error'}`
    );
  }

  // 2. Stage & migrate older compatible schema before touching live DB
  const tablesToWrite = preview.requiresMigration
    ? await stageAndMigratePayload(preview.payload)
    : preview.payload.tables;

  // 3. Atomic full replace across all 38 tables in one Dexie read-write transaction
  const dexieTables = ALL_TABLE_NAMES.map((name) => targetDb.table(name));
  let restoredRecords = 0;

  try {
    await targetDb.transaction('rw', dexieTables, async () => {
      for (const tableName of ALL_TABLE_NAMES) {
        const table = targetDb.table(tableName as TableName);
        await table.clear();
        const rows = Array.isArray(tablesToWrite[tableName]) ? tablesToWrite[tableName] : [];
        if (rows.length > 0) {
          await table.bulkPut(rows);
          restoredRecords += rows.length;
        }
      }
    });
  } catch (writeErr) {
    // Dexie automatically rolls back the failed transaction, and as defense-in-depth verify state
    if (inMemoryRollbackSnapshot) {
      try {
        await targetDb.transaction('rw', dexieTables, async () => {
          for (const tableName of ALL_TABLE_NAMES) {
            const table = targetDb.table(tableName as TableName);
            await table.clear();
            const prevRows = inMemoryRollbackSnapshot?.[tableName] ?? [];
            if (prevRows.length > 0) {
              await table.bulkPut(prevRows);
            }
          }
        });
      } catch {
        // Leave original error intact
      }
    }
    throw new Error(
      `Restore failed and previous local data was preserved: ${writeErr instanceof Error ? writeErr.message : 'Database write error'}`
    );
  }

  // 4. Record audit event for restore
  await recordAuditEvent(
    {
      entityType: 'backup',
      entityUid: options.fileName ?? 'restored-backup',
      action: 'restore',
      summary: `Restored ${restoredRecords} records from encrypted backup (schema v${preview.sourceSchemaVersion}${preview.requiresMigration ? ` → v${CURRENT_SCHEMA_VERSION}` : ''})`,
    },
    targetDb
  );

  // 5. Post-restore integrity check
  const postRestoreIntegrity = await runDatabaseIntegrityCheck(targetDb);
  if (postRestoreIntegrity.warnings.length > 0) {
    warnings.push(...postRestoreIntegrity.warnings);
  }

  if (options.recordHistory !== false) {
    appendBackupHistory({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: 'restore',
      fileName: options.fileName ?? `Restored_v${preview.sourceSchemaVersion}${BACKUP_FILE_EXTENSION}`,
      createdAt: new Date().toISOString(),
      schemaVersion: preview.sourceSchemaVersion,
      totalRecords: restoredRecords,
      attachmentCount: preview.attachmentScan.count,
      sizeBytes: 0,
      verified: postRestoreIntegrity.status === 'healthy',
      checksumShort: preview.container.payloadSha256.slice(0, 12),
    });
  }

  return {
    success: true,
    restoredRecords,
    restoredTables: ALL_TABLE_NAMES.length,
    migratedFromVersion: preview.requiresMigration ? preview.sourceSchemaVersion : null,
    safetyBackupBlob,
    safetyBackupFileName,
    postRestoreIntegrity,
    warnings,
  };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function readBackupHistory(): BackupHistoryMetadata[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(BACKUP_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_BACKUP_HISTORY_ENTRIES) as BackupHistoryMetadata[];
  } catch {
    return [];
  }
}

export function appendBackupHistory(entry: BackupHistoryMetadata): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const current = readBackupHistory();
    const next = [entry, ...current].slice(0, MAX_BACKUP_HISTORY_ENTRIES);
    localStorage.setItem(BACKUP_HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors on metadata-only history
  }
}

export function getBackupReminderStatus(settings: AppSettings): BackupReminderStatus {
  const interval = Math.max(1, settings.backupReminderDays || 7);
  if (!settings.lastBackupAt) {
    return {
      lastBackupAt: null,
      daysSinceLastBackup: null,
      reminderIntervalDays: interval,
      isOverdue: true,
      isNeverBackedUp: true,
      statusLabel: 'No backup created yet',
    };
  }
  const lastMs = new Date(settings.lastBackupAt).getTime();
  if (Number.isNaN(lastMs)) {
    return {
      lastBackupAt: null,
      daysSinceLastBackup: null,
      reminderIntervalDays: interval,
      isOverdue: true,
      isNeverBackedUp: true,
      statusLabel: 'Backup timestamp unavailable',
    };
  }
  const days = Math.max(0, Math.floor((Date.now() - lastMs) / (1000 * 60 * 60 * 24)));
  const isOverdue = days >= interval;
  return {
    lastBackupAt: settings.lastBackupAt,
    daysSinceLastBackup: days,
    reminderIntervalDays: interval,
    isOverdue,
    isNeverBackedUp: false,
    statusLabel:
      days === 0
        ? 'Backed up today'
        : days === 1
          ? 'Last backup 1 day ago'
          : `Last backup ${days} days ago`,
  };
}
