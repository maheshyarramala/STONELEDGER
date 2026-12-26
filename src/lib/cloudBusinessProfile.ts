import type { BusinessProfile, DocumentSequence, DocumentSequenceHistoryEntry } from "../db/types";
import type { SaveBusinessProfileInput } from "../db/masters";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";

type CloudSequence = DocumentSequence & { uid: string };
function makeUid(prefix: string): string { return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`; }

/** Save profile, settings, invoice numbering and audit history in one atomic D1 batch. */
export async function saveCloudBusinessProfile(input: SaveBusinessProfileInput): Promise<BusinessProfile> {
  const [profiles, settingsRows, sequenceRows] = await Promise.all([
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
    listAllCloudRecords<Record<string, unknown> & { key: string }>("settings"),
    listAllCloudRecords<CloudSequence>("documentSequences"),
  ]);
  const settingsRow = settingsRows.find((row) => row.uid === "app_settings" || row.record.key === "app_settings");
  if (!settingsRow) throw new Error("Cloud company settings are missing. Complete the verified cloud data migration before saving the business profile.");

  const now = new Date().toISOString();
  const activeProfiles = profiles.filter((row) => row.record.isActive);
  const previousActive = activeProfiles[0]?.record;
  const nextVersion = profiles.reduce((max, row) => Math.max(max, row.record.version ?? 1), 0) + 1;
  const saved: BusinessProfile = {
    uid: makeUid("biz"), createdAt: now, updatedAt: now,
    legalName: input.legalName.trim(), tradeName: (input.tradeName || input.legalName).trim(),
    gstRegistrationType: input.gstRegistrationType, gstin: input.gstin.trim().toUpperCase(),
    pan: input.pan.trim().toUpperCase(), address: { ...input.address }, mobile: input.mobile.trim(),
    email: input.email.trim(), bankDetails: { ...input.bankDetails }, logoDataUrl: input.logoDataUrl,
    authorizedSignatory: input.authorizedSignatory.trim(), signatureDataUrl: input.signatureDataUrl,
    activeFinancialYear: input.activeFinancialYear, defaultPlaceOfSupplyRule: input.defaultPlaceOfSupplyRule,
    defaultGstNote: input.defaultGstNote?.trim() ?? "", defaultInvoiceTerms: input.defaultInvoiceTerms?.trim() ?? "",
    version: nextVersion, invoiceNumberingFormat: { ...input.invoiceNumberingFormat },
    documentFormats: { ...(previousActive?.documentFormats ?? {}), sales_invoice: { ...input.invoiceNumberingFormat } },
    isActive: true,
  };

  const operations: CloudBatchOperation[] = [];
  for (const row of activeProfiles) operations.push({
    action: "update", table: "businessProfiles", uid: row.uid, expectedRevision: row.revision,
    record: { ...row.record, uid: row.uid, isActive: false, updatedAt: now },
  });
  operations.push({
    action: "create", table: "businessProfiles", uid: saved.uid, expectedRevision: 0,
    record: saved as BusinessProfile & Record<string, unknown>,
  });

  const settingsRecord = { ...settingsRow.record, uid: settingsRow.uid, activeFinancialYear: input.activeFinancialYear, updatedAt: now };
  operations.push({ action: "update", table: "settings", uid: settingsRow.uid, expectedRevision: settingsRow.revision, record: settingsRecord });

  const sequenceKey = `sales_invoice::${input.activeFinancialYear}`;
  const existingSequence = sequenceRows.find((row) => row.uid === sequenceKey || row.record.key === sequenceKey);
  const sequence: CloudSequence = {
    ...(existingSequence?.record ?? { key: sequenceKey, documentType: "sales_invoice", financialYear: input.activeFinancialYear, currentValue: 0 }),
    uid: existingSequence?.uid ?? sequenceKey, key: sequenceKey, documentType: "sales_invoice",
    financialYear: input.activeFinancialYear, prefix: input.invoiceNumberingFormat.prefix.trim().toUpperCase(),
    padding: Math.max(1, Math.min(8, input.invoiceNumberingFormat.padding)),
    includeFY: input.invoiceNumberingFormat.includeFY, separator: input.invoiceNumberingFormat.separator, updatedAt: now,
  } as CloudSequence;
  operations.push(existingSequence ? {
    action: "update", table: "documentSequences", uid: existingSequence.uid,
    expectedRevision: existingSequence.revision, record: sequence as CloudSequence & Record<string, unknown>,
  } : {
    action: "create", table: "documentSequences", uid: sequenceKey, expectedRevision: 0,
    record: sequence as CloudSequence & Record<string, unknown>,
  });

  const history: DocumentSequenceHistoryEntry = {
    uid: makeUid("seqh"), sequenceKey, documentType: "sales_invoice", financialYear: input.activeFinancialYear,
    sequenceValue: existingSequence?.record.currentValue ?? 0,
    documentNumber: `${sequence.prefix}${sequence.separator}${sequence.includeFY ? `${sequence.financialYear}${sequence.separator}` : ""}${"#".repeat(sequence.padding)}`,
    event: "format_updated", note: "Sales invoice numbering format updated from Business Profile.", timestamp: now,
  };
  operations.push({
    action: "create", table: "documentSequenceHistory", uid: history.uid, expectedRevision: 0,
    record: history as DocumentSequenceHistoryEntry & Record<string, unknown>,
  });

  const auditUid = makeUid("audit");
  operations.push({
    action: "create", table: "auditLogs", uid: auditUid, expectedRevision: 0,
    record: {
      uid: auditUid, timestamp: now, entityType: "businessProfile", entityUid: saved.uid,
      action: profiles.length ? "update" : "create",
      summary: profiles.length ? `Saved business profile revision v${nextVersion} for ${saved.legalName}` : `Created business profile for ${saved.legalName}`,
    },
  });
  await applyCloudBatch(operations);
  return saved;
}

export async function loadCloudBusinessProfile(financialYear: string): Promise<{
  profiles: CloudRecord<BusinessProfile>[];
  invoiceSequence?: CloudRecord<CloudSequence>;
}> {
  const [profiles, sequences] = await Promise.all([
    listAllCloudRecords<BusinessProfile>("businessProfiles"),
    listAllCloudRecords<CloudSequence>("documentSequences"),
  ]);
  profiles.sort((a, b) => (b.record.version ?? 1) - (a.record.version ?? 1));
  return { profiles, invoiceSequence: sequences.find((row) =>
    row.record.documentType === "sales_invoice" && row.record.financialYear === financialYear
  ) };
}
