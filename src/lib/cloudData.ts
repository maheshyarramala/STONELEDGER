/**
 * Authenticated StoneLedger cloud record client.
 *
 * This is deliberately a transport/repository foundation only. Existing ERP
 * services still use Dexie until each module is migrated with transaction-safe
 * cloud workflows and cross-device refresh handling.
 */

import type { TableName } from "../db/types";

export interface CloudRecord<T> {
  uid: string;
  record: T;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface CloudRecordPage<T> {
  table: TableName;
  records: CloudRecord<T>[];
  limit: number;
  offset: number;
  total: number;
  hasMore: boolean;
}

export type CloudBatchOperation =
  | { action: "create"; table: TableName; uid: string; record: { uid: string } & Record<string, unknown>; expectedRevision: 0 }
  | { action: "update"; table: TableName; uid: string; record: { uid: string } & Record<string, unknown>; expectedRevision: number }
  | { action: "delete"; table: TableName; uid: string; expectedRevision: number };

export class CloudDataError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = "CloudDataError";
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    ...init, credentials: "same-origin", cache: "no-store", headers,
  });
  const payload = await response.json().catch(() => null) as (T & { error?: string; code?: string }) | null;
  if (!response.ok) {
    throw new CloudDataError(
      payload?.error || (response.status === 401 ? "Your session has expired. Sign in again." : "Cloud request failed."),
      response.status, payload?.code,
    );
  }
  if (payload === null) throw new CloudDataError("The cloud returned an invalid response.", response.status);
  return payload;
}

function collectionPath(table: TableName): string {
  return `/api/data/${encodeURIComponent(table)}`;
}

function recordPath(table: TableName, uid: string): string {
  if (!uid || uid.length > 128 || !/^[A-Za-z0-9._:-]{1,128}$/.test(uid)) throw new Error("Invalid cloud record identifier.");
  return `${collectionPath(table)}/${encodeURIComponent(uid)}`;
}

export async function listCloudRecords<T>(
  table: TableName, options: { limit?: number; offset?: number } = {},
): Promise<CloudRecordPage<T>> {
  const limit = Math.min(500, Math.max(1, Math.floor(options.limit ?? 100)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  return requestJson<CloudRecordPage<T>>(`${collectionPath(table)}?limit=${limit}&offset=${offset}`);
}

export async function listAllCloudRecords<T>(table: TableName): Promise<CloudRecord<T>[]> {
  const records: CloudRecord<T>[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total) {
    const page = await listCloudRecords<T>(table, { limit: 500, offset });
    records.push(...page.records);
    total = page.total;
    offset += page.records.length;
    if (page.records.length === 0) break;
  }
  return records;
}

export async function getCloudRecord<T>(table: TableName, uid: string): Promise<CloudRecord<T>> {
  return requestJson<CloudRecord<T>>(recordPath(table, uid));
}

/** expectedRevision=0 creates; a positive revision updates only that version. */
export async function saveCloudRecord<T extends { uid: string }>(
  table: TableName, record: T, expectedRevision: number,
): Promise<{ success: true; uid: string; revision: number; updatedAt: string }> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error("Invalid expected cloud revision.");
  return requestJson(recordPath(table, record.uid), { method: "PUT", body: JSON.stringify({ record, expectedRevision }) });
}

/** Apply up to 40 changes atomically with optimistic revision checks and audit records. */
export async function applyCloudBatch(operations: CloudBatchOperation[]): Promise<{
  success: true; committedAt: string; results: Array<{ table: TableName; uid: string; action: string; revision: number | null }>;
}> {
  if (!operations.length || operations.length > 40) throw new Error("A cloud batch must contain 1–40 operations.");
  return requestJson("/api/data/batch", { method: "POST", body: JSON.stringify({ operations }) });
}

/** Deletion is revision-guarded so a stale screen cannot delete a newer edit. */
export async function deleteCloudRecord(
  table: TableName, uid: string, expectedRevision: number,
): Promise<{ success: true; uid: string; deletedRevision: number; deletedAt: string }> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new Error("A current cloud revision is required before deleting.");
  return requestJson(recordPath(table, uid), { method: "DELETE", body: JSON.stringify({ expectedRevision }) });
}
