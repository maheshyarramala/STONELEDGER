import { createUid, db, type StoneledgerDatabase } from './database';
import type { AuditLogEntry } from './types';

export interface RecordAuditParams {
  entityType: string;
  entityUid: string;
  action: AuditLogEntry['action'];
  summary: string;
  details?: string;
}

export async function recordAuditEvent(
  params: RecordAuditParams,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.auditLogs.add({
    uid: createUid('aud'),
    timestamp: new Date().toISOString(),
    entityType: params.entityType,
    entityUid: params.entityUid,
    action: params.action,
    summary: params.summary,
    details: params.details,
  });
}
