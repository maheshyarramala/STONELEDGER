import { formatDocumentNumber } from '../lib/format';
import { createUid, db, DEFAULT_DOCUMENT_FORMATS, type StoneledgerDatabase } from './database';
import type {
  DocumentFormatConfig,
  DocumentSequenceHistoryEntry,
  DocumentSequenceType,
} from './types';

function makeSequenceKey(documentType: DocumentSequenceType, financialYear: string): string {
  return `${documentType}::${financialYear}`;
}

export function createDraftReference(prefix: string): string {
  const token =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 6).toUpperCase()
      : Math.random().toString(36).slice(2, 8).toUpperCase();
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `DRAFT-${prefix}-${datePart}-${token}`;
}

/**
 * Internal helper that allocates the next sequence value inside an ALREADY OPEN
 * Dexie rw transaction covering `documentSequences` and `documentSequenceHistory`.
 * Guarantees atomicity with document finalization and prevents number reuse.
 */
export async function allocateDocumentNumberUnsafe(
  documentType: DocumentSequenceType,
  financialYear: string,
  targetDb: StoneledgerDatabase,
  options?: { entityUid?: string; note?: string }
): Promise<{ number: string; sequenceValue: number; sequenceKey: string }> {
  const key = makeSequenceKey(documentType, financialYear);
  const existing = await targetDb.documentSequences.where('key').equals(key).first();
  const now = new Date().toISOString();

  let seqValue = 1;
  let formatted = '';

  if (!existing) {
    const defaults = DEFAULT_DOCUMENT_FORMATS[documentType];
    await targetDb.documentSequences.add({
      key,
      documentType,
      financialYear,
      prefix: defaults.prefix,
      padding: defaults.padding,
      includeFY: defaults.includeFY,
      separator: defaults.separator,
      currentValue: seqValue,
      updatedAt: now,
    });
    formatted = formatDocumentNumber({
      prefix: defaults.prefix,
      financialYear,
      sequence: seqValue,
      padding: defaults.padding,
      includeFY: defaults.includeFY,
      separator: defaults.separator,
    });
  } else {
    seqValue = existing.currentValue + 1;
    await targetDb.documentSequences.update(existing.id!, {
      currentValue: seqValue,
      updatedAt: now,
    });
    formatted = formatDocumentNumber({
      prefix: existing.prefix,
      financialYear,
      sequence: seqValue,
      padding: existing.padding,
      includeFY: existing.includeFY,
      separator: existing.separator,
    });
  }

  // Record append-only sequence history entry
  await targetDb.documentSequenceHistory.add({
    uid: createUid('seqh'),
    sequenceKey: key,
    documentType,
    financialYear,
    sequenceValue: seqValue,
    documentNumber: formatted,
    entityUid: options?.entityUid,
    event: 'allocated',
    note: options?.note ?? `Allocated ${formatted}`,
    timestamp: now,
  });

  return { number: formatted, sequenceValue: seqValue, sequenceKey: key };
}

/**
 * Records a lifecycle event (finalized / cancelled / format_updated) in sequence history.
 * Works both standalone and inside an existing rw transaction that includes documentSequenceHistory.
 */
export async function recordSequenceHistoryEvent(
  params: {
    documentType: DocumentSequenceType;
    financialYear: string;
    sequenceValue?: number;
    documentNumber: string;
    entityUid?: string;
    event: DocumentSequenceHistoryEntry['event'];
    note?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.documentSequenceHistory.add({
    uid: createUid('seqh'),
    sequenceKey: makeSequenceKey(params.documentType, params.financialYear),
    documentType: params.documentType,
    financialYear: params.financialYear,
    sequenceValue: params.sequenceValue ?? 0,
    documentNumber: params.documentNumber,
    entityUid: params.entityUid,
    event: params.event,
    note: params.note,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Atomically reserves and returns the next consecutive document number
 * scoped by (documentType, financialYear), recording numbering history.
 */
export async function getNextDocumentNumber(
  documentType: DocumentSequenceType,
  financialYear: string,
  targetDb: StoneledgerDatabase = db,
  options?: { entityUid?: string; note?: string }
): Promise<{ number: string; sequenceValue: number }> {
  return targetDb.transaction(
    'rw',
    [targetDb.documentSequences, targetDb.documentSequenceHistory],
    async () => {
      const result = await allocateDocumentNumberUnsafe(
        documentType,
        financialYear,
        targetDb,
        options
      );
      return { number: result.number, sequenceValue: result.sequenceValue };
    }
  );
}

/**
 * Non-mutating preview of the next document number.
 */
export async function peekNextDocumentNumber(
  documentType: DocumentSequenceType,
  financialYear: string,
  targetDb: StoneledgerDatabase = db
): Promise<string> {
  const key = makeSequenceKey(documentType, financialYear);
  const existing = await targetDb.documentSequences.where('key').equals(key).first();
  if (!existing) {
    const defaults = DEFAULT_DOCUMENT_FORMATS[documentType];
    return formatDocumentNumber({
      prefix: defaults.prefix,
      financialYear,
      sequence: 1,
      padding: defaults.padding,
      includeFY: defaults.includeFY,
      separator: defaults.separator,
    });
  }

  return formatDocumentNumber({
    prefix: existing.prefix,
    financialYear,
    sequence: existing.currentValue + 1,
    padding: existing.padding,
    includeFY: existing.includeFY,
    separator: existing.separator,
  });
}

/**
 * Updates numbering format (prefix/padding/separator) without rewinding currentValue.
 */
export async function updateDocumentSequenceFormat(
  documentType: DocumentSequenceType,
  financialYear: string,
  config: DocumentFormatConfig,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.documentSequences, targetDb.documentSequenceHistory],
    async () => {
      const key = makeSequenceKey(documentType, financialYear);
      const existing = await targetDb.documentSequences.where('key').equals(key).first();
      const now = new Date().toISOString();
      const prefix = config.prefix.trim().toUpperCase();
      const padding = Math.max(1, Math.min(8, config.padding));

      if (!existing) {
        await targetDb.documentSequences.add({
          key,
          documentType,
          financialYear,
          prefix,
          padding,
          includeFY: config.includeFY,
          separator: config.separator,
          currentValue: 0,
          updatedAt: now,
        });
      } else {
        await targetDb.documentSequences.update(existing.id!, {
          prefix,
          padding,
          includeFY: config.includeFY,
          separator: config.separator,
          updatedAt: now,
        });
      }

      await recordSequenceHistoryEvent(
        {
          documentType,
          financialYear,
          sequenceValue: existing?.currentValue ?? 0,
          documentNumber: `${prefix}${config.separator}${config.includeFY ? `${financialYear}${config.separator}` : ''}${'#'.repeat(padding)}`,
          event: 'format_updated',
          note: `Updated format for ${documentType} (${financialYear}); counter preserved at ${existing?.currentValue ?? 0}.`,
        },
        targetDb
      );
    }
  );
}
