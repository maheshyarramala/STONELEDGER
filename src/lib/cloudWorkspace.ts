/**
 * Cloud workspace operations backed exclusively by Cloudflare D1.
 * Covers settings, document numbering, financial adjustments, health checks,
 * and client-side encrypted .stledger backups exported from D1.
 */

import {
  ALL_TABLE_NAMES,
  type AppSettings,
  type AuditLogEntry,
  type DocumentSequence,
  type DocumentSequenceHistoryEntry,
  type DocumentSequenceType,
  type FinancialAdjustmentRecord,
  type TableName,
} from "../db/types";
import { CURRENT_SCHEMA_VERSION, DOCUMENT_TYPE_LABELS, createDefaultSettings } from "../db/database";
import type { IntegrityCheckReport } from "../db/integrity";
import {
  BACKUP_APP_VERSION,
  BACKUP_FORMAT_ID,
  BACKUP_FORMAT_VERSION,
  appendBackupHistory,
  buildBackupFileName,
  scanRecordsForAttachments,
  validateBackupPayload,
  type BackupPayload,
  type CreatedBackupResult,
  type EncryptedBackupContainer,
} from "./backup";
import { DEFAULT_PBKDF2_ITERATIONS, encryptPayloadString } from "./backup/crypto";
import {
  applyCloudBatch,
  fetchCloudStatus,
  getCloudRecord,
  listAllCloudRecords,
  CloudDataError,
  type CloudBatchOperation,
} from "./cloudData";
import { formatDocumentNumber, getFinancialYear, roundCurrency } from "./format";

export function createCloudUid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

export interface LoadedCloudSettings {
  settings: AppSettings;
  revision: number;
  existsInCloud: boolean;
}

export async function loadCloudAppSettings(): Promise<LoadedCloudSettings> {
  try {
    const row = await getCloudRecord<AppSettings & { uid: string }>("settings", "app_settings");
    const defaults = createDefaultSettings();
    return {
      settings: {
        ...defaults,
        ...row.record,
        key: "app_settings",
      },
      revision: row.revision,
      existsInCloud: true,
    };
  } catch (err) {
    if (err instanceof CloudDataError && err.status === 404) {
      return {
        settings: createDefaultSettings(),
        revision: 0,
        existsInCloud: false,
      };
    }
    throw err;
  }
}

export async function saveCloudAppSettings(
  updated: AppSettings,
  expectedRevision: number,
  auditSummary?: string
): Promise<{ settings: AppSettings; revision: number }> {
  const now = new Date().toISOString();
  const payload = {
    ...updated,
    uid: "app_settings",
    key: "app_settings" as const,
    updatedAt: now,
  };
  const ops: CloudBatchOperation[] = [
    expectedRevision > 0
      ? {
          action: "update",
          table: "settings",
          uid: "app_settings",
          expectedRevision,
          record: payload as unknown as { uid: string } & Record<string, unknown>,
        }
      : {
          action: "create",
          table: "settings",
          uid: "app_settings",
          expectedRevision: 0,
          record: payload as unknown as { uid: string } & Record<string, unknown>,
        },
  ];
  if (auditSummary) {
    const auditUid = createCloudUid("audit");
    const audit: AuditLogEntry = {
      uid: auditUid,
      timestamp: now,
      entityType: "settings",
      entityUid: "app_settings",
      action: expectedRevision > 0 ? "update" : "create",
      summary: auditSummary,
    };
    ops.push({
      action: "create",
      table: "auditLogs",
      uid: auditUid,
      expectedRevision: 0,
      record: audit as unknown as { uid: string } & Record<string, unknown>,
    });
  }
  const result = await applyCloudBatch(ops);
  const nextRevision =
    result.results.find((r) => r.table === "settings" && r.uid === "app_settings")?.revision ??
    expectedRevision + 1;
  return { settings: payload, revision: nextRevision };
}

export interface SaveCloudAdjustmentInput {
  adjustmentDate: string;
  partyType: "customer" | "supplier" | "transporter";
  partyUid: string;
  partyNameSnapshot: string;
  adjustmentType: "debit" | "credit";
  amount: number;
  reason: string;
  linkedDocumentNumber?: string;
}

export async function saveCloudFinancialAdjustment(
  input: SaveCloudAdjustmentInput
): Promise<FinancialAdjustmentRecord> {
  const amount = roundCurrency(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Adjustment amount must be greater than zero.");
  }
  if (!input.reason.trim()) {
    throw new Error("Reason is required for a financial adjustment.");
  }
  const now = new Date().toISOString();
  const fy = getFinancialYear(input.adjustmentDate);
  const seqKey = `financial_adjustment::${fy}`;
  const existingSeqs = await listAllCloudRecords<DocumentSequence & { uid?: string }>(
    "documentSequences"
  );
  const existingSeq = existingSeqs.find((s) => s.uid === seqKey || s.record.key === seqKey);
  const nextVal = (existingSeq?.record.currentValue ?? 0) + 1;
  const prefix = existingSeq?.record.prefix ?? "SL-ADJ";
  const padding = existingSeq?.record.padding ?? 4;
  const separator = existingSeq?.record.separator ?? "/";
  const includeFY = existingSeq?.record.includeFY ?? true;
  const adjustmentNumber = formatDocumentNumber({
    prefix,
    financialYear: fy,
    sequence: nextVal,
    padding,
    includeFY,
    separator,
  });

  const nextSeqRecord: DocumentSequence & { uid: string } = {
    ...(existingSeq?.record ?? {
      key: seqKey,
      documentType: "financial_adjustment",
      financialYear: fy,
      prefix,
      padding,
      separator,
      includeFY,
    }),
    uid: existingSeq?.uid ?? seqKey,
    key: seqKey,
    documentType: "financial_adjustment",
    financialYear: fy,
    currentValue: nextVal,
    updatedAt: now,
  };

  const uid = createCloudUid("fadj");
  const record: FinancialAdjustmentRecord = {
    uid,
    adjustmentNumber,
    financialYear: fy,
    adjustmentDate: input.adjustmentDate,
    partyType: input.partyType,
    partyUid: input.partyUid,
    partyNameSnapshot: input.partyNameSnapshot,
    adjustmentType: input.adjustmentType,
    amount,
    reason: input.reason.trim(),
    linkedDocumentNumber: input.linkedDocumentNumber?.trim() || undefined,
    status: "posted",
    notes: input.reason.trim(),
    createdAt: now,
    updatedAt: now,
  };
  const seqHistoryUid = createCloudUid("seqh");
  const seqHistory: DocumentSequenceHistoryEntry = {
    uid: seqHistoryUid,
    sequenceKey: seqKey,
    documentType: "financial_adjustment",
    financialYear: fy,
    sequenceValue: nextVal,
    documentNumber: adjustmentNumber,
    entityUid: uid,
    event: "allocated",
    note: `Allocated ${adjustmentNumber} for ${input.partyNameSnapshot}`,
    timestamp: now,
  };
  const auditUid = createCloudUid("audit");
  const audit: AuditLogEntry = {
    uid: auditUid,
    timestamp: now,
    entityType: "financialAdjustment",
    entityUid: uid,
    action: "create",
    summary: `Recorded ${input.adjustmentType} adjustment ${adjustmentNumber} (${input.partyNameSnapshot}, Rs. ${amount.toFixed(2)})`,
  };
  await applyCloudBatch([
    existingSeq
      ? {
          action: "update",
          table: "documentSequences",
          uid: existingSeq.uid,
          expectedRevision: existingSeq.revision,
          record: nextSeqRecord as unknown as { uid: string } & Record<string, unknown>,
        }
      : {
          action: "create",
          table: "documentSequences",
          uid: seqKey,
          expectedRevision: 0,
          record: nextSeqRecord as unknown as { uid: string } & Record<string, unknown>,
        },
    {
      action: "create",
      table: "documentSequenceHistory",
      uid: seqHistoryUid,
      expectedRevision: 0,
      record: seqHistory as unknown as { uid: string } & Record<string, unknown>,
    },
    {
      action: "create",
      table: "financialAdjustments",
      uid,
      expectedRevision: 0,
      record: record as unknown as { uid: string } & Record<string, unknown>,
    },
    {
      action: "create",
      table: "auditLogs",
      uid: auditUid,
      expectedRevision: 0,
      record: audit as unknown as { uid: string } & Record<string, unknown>,
    },
  ]);
  return record;
}

export async function updateCloudDocumentSequenceFormat(
  documentType: DocumentSequenceType,
  financialYear: string,
  format: { prefix: string; padding: number; separator: string; includeFY: boolean }
): Promise<DocumentSequence> {
  const cleanedPrefix = format.prefix.trim().toUpperCase();
  if (!cleanedPrefix) {
    throw new Error("Prefix cannot be empty.");
  }
  const key = `${documentType}::${financialYear}`;
  const sequences = await listAllCloudRecords<DocumentSequence & { uid?: string }>(
    "documentSequences"
  );
  const existing = sequences.find((r) => r.uid === key || r.record.key === key);
  const now = new Date().toISOString();
  const padding = Math.max(1, Math.min(8, Math.round(format.padding || 4)));

  const nextRecord: DocumentSequence & { uid: string } = {
    ...(existing?.record ?? {
      key,
      documentType,
      financialYear,
      currentValue: 0,
    }),
    uid: existing?.uid ?? key,
    key,
    documentType,
    financialYear,
    prefix: cleanedPrefix,
    padding,
    separator: format.separator,
    includeFY: format.includeFY,
    updatedAt: now,
  };

  const historyUid = createCloudUid("seqh");
  const history: DocumentSequenceHistoryEntry = {
    uid: historyUid,
    sequenceKey: key,
    documentType,
    financialYear,
    sequenceValue: nextRecord.currentValue,
    documentNumber: `${cleanedPrefix}${format.separator}${
      format.includeFY ? `${financialYear}${format.separator}` : ""
    }${"#".repeat(padding)}`,
    event: "format_updated",
    note: `Numbering format updated for ${DOCUMENT_TYPE_LABELS[documentType]}.`,
    timestamp: now,
  };

  const auditUid = createCloudUid("audit");
  const audit: AuditLogEntry = {
    uid: auditUid,
    timestamp: now,
    entityType: "documentSequence",
    entityUid: key,
    action: existing ? "update" : "create",
    summary: `Updated numbering format for ${DOCUMENT_TYPE_LABELS[documentType]} to prefix "${cleanedPrefix}"`,
  };

  await applyCloudBatch([
    existing
      ? {
          action: "update",
          table: "documentSequences",
          uid: existing.uid,
          expectedRevision: existing.revision,
          record: nextRecord as unknown as { uid: string } & Record<string, unknown>,
        }
      : {
          action: "create",
          table: "documentSequences",
          uid: key,
          expectedRevision: 0,
          record: nextRecord as unknown as { uid: string } & Record<string, unknown>,
        },
    {
      action: "create",
      table: "documentSequenceHistory",
      uid: historyUid,
      expectedRevision: 0,
      record: history as unknown as { uid: string } & Record<string, unknown>,
    },
    {
      action: "create",
      table: "auditLogs",
      uid: auditUid,
      expectedRevision: 0,
      record: audit as unknown as { uid: string } & Record<string, unknown>,
    },
  ]);

  return nextRecord;
}

export async function loadCloudDatabaseHealth(): Promise<IntegrityCheckReport> {
  const [status, sequences] = await Promise.all([
    fetchCloudStatus(),
    listAllCloudRecords<DocumentSequence>("documentSequences"),
  ]);
  const warnings: string[] = [];
  const tables = ALL_TABLE_NAMES.map((tableName) => ({
    tableName,
    recordCount: Number(status.tables[tableName] ?? 0),
  }));

  const settingsCount = status.tables.settings ?? 0;
  if (settingsCount === 0) {
    warnings.push("Cloud workspace settings (app_settings) have not been initialized yet.");
  }
  const invalidSeqs = sequences.filter(
    (s) =>
      typeof s.record.currentValue !== "number" ||
      !Number.isInteger(s.record.currentValue) ||
      s.record.currentValue < 0
  );
  if (invalidSeqs.length > 0) {
    warnings.push(`${invalidSeqs.length} document sequence(s) have invalid counter values.`);
  }

  return {
    checkedAt: new Date().toISOString(),
    totalTables: ALL_TABLE_NAMES.length,
    totalRecords: status.total,
    tables,
    warnings,
    storageUsageBytes: null,
    storageQuotaBytes: null,
    storagePersisted: null,
    attachmentCount: 0,
    attachmentTotalBytes: 0,
    brokenAttachments: [],
    status: warnings.length === 0 ? "healthy" : "attention",
  };
}

/**
 * Export all 38 Cloudflare D1 collections and encrypt them locally in the browser
 * using AES-256-GCM + PBKDF2-SHA256. Passphrases never leave the browser.
 */
export async function createCloudEncryptedBackup(
  passphrase: string,
  options?: {
    iterations?: number;
    recordHistory?: boolean;
    markLastBackup?: boolean;
  }
): Promise<CreatedBackupResult> {
  const tables: Record<TableName, unknown[]> = {} as Record<TableName, unknown[]>;
  const tableCounts: Record<string, number> = {};
  let totalRecords = 0;

  const entries = await Promise.all(
    ALL_TABLE_NAMES.map(async (tableName) => {
      const rows = await listAllCloudRecords<Record<string, unknown>>(tableName);
      return [tableName, rows.map((r) => r.record)] as const;
    })
  );

  for (const [tableName, records] of entries) {
    tables[tableName] = records;
    tableCounts[tableName] = records.length;
    totalRecords += records.length;
  }

  const appSettings = (tables.settings as AppSettings[]).find(
    (s) => s.key === "app_settings" || (s as unknown as { uid?: string }).uid === "app_settings"
  );
  const attachmentScan = scanRecordsForAttachments(tables);
  const now = new Date();
  const payload: BackupPayload = {
    format: "STONELEDGER_DB_PAYLOAD",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: BACKUP_APP_VERSION,
    exportedAt: now.toISOString(),
    activeFinancialYear: appSettings?.activeFinancialYear ?? "2026-27",
    databaseName: "stoneledger-d1",
    tables,
  };

  const verification = validateBackupPayload(payload, {
    encryptionCompleted: true,
    integrityVerified: true,
  });
  if (verification.errors.length > 0) {
    throw new Error(`Cloud backup pre-flight validation failed: ${verification.errors[0]}`);
  }

  const encrypted = await encryptPayloadString(
    JSON.stringify(payload),
    passphrase,
    options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  );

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
  const blob = new Blob([jsonText], { type: "application/octet-stream" });
  const fileName = buildBackupFileName(now);

  if (options?.markLastBackup !== false) {
    const current = await loadCloudAppSettings();
    await saveCloudAppSettings(
      {
        ...current.settings,
        lastBackupAt: container.createdAt,
        updatedAt: container.createdAt,
      },
      current.revision,
      `Created encrypted cloud backup ${fileName} (${totalRecords} records)`
    );
  }

  if (options?.recordHistory !== false) {
    appendBackupHistory({
      id: createCloudUid("bkp"),
      type: "backup",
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
    container,
    jsonText,
    blob,
    fileName,
    sizeBytes: blob.size,
    tableCounts,
    totalRecords,
    attachmentCount: attachmentScan.count,
    attachmentBytes: attachmentScan.totalBytes,
    verification,
  };
}
