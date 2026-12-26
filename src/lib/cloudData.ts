/**
 * Centralized authenticated StoneLedger Cloudflare D1 data client.
 *
 * Cloudflare D1 is the single authoritative operational database.
 * There is intentionally NO offline transaction queue and NO silent fallback
 * to browser IndexedDB when a cloud request fails.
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

export interface CloudDatabaseStatus {
  total: number;
  tables: Record<string, number>;
  migrationCompleted?: boolean;
  completedMigrations?: number;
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

type CloudChangeListener = (tables: TableName[]) => void;
const changeListeners = new Set<CloudChangeListener>();
const authExpiredListeners = new Set<() => void>();
const inFlightKeys = new Set<string>();

/** Subscribe to confirmed cloud write events so summaries, ledgers, and reports stay fresh. */
export function subscribeCloudDataChanges(listener: CloudChangeListener): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

/** Notify active views that one or more cloud collections changed after a confirmed write. */
export function notifyCloudDataChanged(tables: TableName[]): void {
  if (tables.length === 0) return;
  const unique = Array.from(new Set(tables));
  for (const listener of changeListeners) {
    try {
      listener(unique);
    } catch {
      // Listener errors must never break a confirmed cloud mutation.
    }
  }
}

/** Register a global handler invoked when any protected cloud endpoint returns HTTP 401. */
export function subscribeCloudAuthExpired(listener: () => void): () => void {
  authExpiredListeners.add(listener);
  return () => {
    authExpiredListeners.delete(listener);
  };
}

/** Guard an async write against accidental double-clicks or duplicate concurrent submissions. */
export async function runExclusive<T>(key: string, action: () => Promise<T>): Promise<T> {
  if (inFlightKeys.has(key)) {
    throw new CloudDataError("This action is already being saved. Please wait a moment.", 409, "DUPLICATE_SUBMIT");
  }
  inFlightKeys.add(key);
  try {
    return await action();
  } finally {
    inFlightKeys.delete(key);
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
  } catch {
    throw new CloudDataError(
      "Unable to reach StoneLedger Cloud. Check your internet connection and retry.",
      0,
      "NETWORK_ERROR"
    );
  }
  const payload = (await response.json().catch(() => null)) as
    | (T & { error?: string; code?: string })
    | null;
  if (!response.ok) {
    if (response.status === 401) {
      for (const listener of authExpiredListeners) {
        try {
          listener();
        } catch {
          // ignore
        }
      }
    }
    throw new CloudDataError(
      payload?.error ||
        (response.status === 401
          ? "Your session has expired. Sign in again."
          : "Cloud request failed."),
      response.status,
      payload?.code
    );
  }
  if (payload === null) {
    throw new CloudDataError("The cloud returned an invalid response.", response.status, "INVALID_JSON");
  }
  return payload;
}

function collectionPath(table: TableName): string {
  return `/api/data/${encodeURIComponent(table)}`;
}

function recordPath(table: TableName, uid: string): string {
  if (!uid || uid.length > 128 || !/^[A-Za-z0-9._:-]{1,128}$/.test(uid)) {
    throw new Error("Invalid cloud record identifier.");
  }
  return `${collectionPath(table)}/${encodeURIComponent(uid)}`;
}

export async function fetchCloudStatus(): Promise<CloudDatabaseStatus> {
  const data = await requestJson<CloudDatabaseStatus>("/api/data/status");
  if (typeof data.total !== "number" || !data.tables || typeof data.tables !== "object") {
    throw new CloudDataError("Cloud status response was incomplete.", 502, "INVALID_RESPONSE");
  }
  return data;
}

export async function listCloudRecords<T>(
  table: TableName,
  options: { limit?: number; offset?: number; order?: "asc" | "desc" } = {}
): Promise<CloudRecordPage<T>> {
  const limit = Math.min(500, Math.max(1, Math.floor(options.limit ?? 100)));
  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const order = options.order === "desc" ? "desc" : "asc";
  const page = await requestJson<CloudRecordPage<T>>(
    `${collectionPath(table)}?limit=${limit}&offset=${offset}&order=${order}`
  );
  if (!Array.isArray(page.records) || typeof page.total !== "number") {
    throw new CloudDataError(`Invalid cloud page returned for ${table}.`, 502, "INVALID_RESPONSE");
  }
  return page;
}

export async function listAllCloudRecords<T>(
  table: TableName,
  options: { order?: "asc" | "desc" } = {}
): Promise<CloudRecord<T>[]> {
  const records: CloudRecord<T>[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total) {
    const page = await listCloudRecords<T>(table, {
      limit: 500,
      offset,
      order: options.order,
    });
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
  table: TableName,
  record: T,
  expectedRevision: number
): Promise<{ success: true; uid: string; revision: number; updatedAt: string }> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new Error("Invalid expected cloud revision.");
  }
  const result = await requestJson<{ success: true; uid: string; revision: number; updatedAt: string }>(
    recordPath(table, record.uid),
    { method: "PUT", body: JSON.stringify({ record, expectedRevision }) }
  );
  notifyCloudDataChanged([table]);
  return result;
}

/** Apply up to 40 changes atomically with optimistic revision checks and audit records. */
export async function applyCloudBatch(operations: CloudBatchOperation[]): Promise<{
  success: true;
  committedAt: string;
  results: Array<{ table: TableName; uid: string; action: string; revision: number | null }>;
}> {
  if (!operations.length || operations.length > 40) {
    throw new Error("A cloud batch must contain 1–40 operations.");
  }
  const result = await requestJson<{
    success: true;
    committedAt: string;
    results: Array<{ table: TableName; uid: string; action: string; revision: number | null }>;
  }>("/api/data/batch", { method: "POST", body: JSON.stringify({ operations }) });
  notifyCloudDataChanged(operations.map((op) => op.table));
  return result;
}

/** Deletion is revision-guarded so a stale screen cannot delete a newer edit. */
export async function deleteCloudRecord(
  table: TableName,
  uid: string,
  expectedRevision: number
): Promise<{ success: true; uid: string; deletedRevision: number; deletedAt: string }> {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) {
    throw new Error("A current cloud revision is required before deleting.");
  }
  const result = await requestJson<{
    success: true;
    uid: string;
    deletedRevision: number;
    deletedAt: string;
  }>(recordPath(table, uid), { method: "DELETE", body: JSON.stringify({ expectedRevision }) });
  notifyCloudDataChanged([table]);
  return result;
}
