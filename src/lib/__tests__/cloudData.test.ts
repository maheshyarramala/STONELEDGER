import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CloudDataError,
  applyCloudBatch,
  deleteCloudRecord,
  fetchCloudStatus,
  getCloudRecord,
  listAllCloudRecords,
  listCloudRecords,
  runExclusive,
  saveCloudRecord,
  subscribeCloudAuthExpired,
  subscribeCloudDataChanges,
} from "../cloudData";
import {
  loadCloudAppSettings,
  loadCloudDatabaseHealth,
  saveCloudAppSettings,
  saveCloudFinancialAdjustment,
  updateCloudDocumentSequenceFormat,
} from "../cloudWorkspace";
import { onRequestGet as listHandler } from "../../../functions/api/data/[table]";
import {
  onRequestDelete as deleteHandler,
  onRequestGet as getOneHandler,
  onRequestPut as putHandler,
} from "../../../functions/api/data/[table]/[uid]";
import { onRequestPost as batchHandler } from "../../../functions/api/data/batch";
import { onRequestGet as statusHandler } from "../../../functions/api/data/status";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("cloudData centralized client", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fetchCloudStatus validates and returns migration metadata", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        total: 35,
        tables: { customers: 5, settings: 1 },
        migrationCompleted: true,
        completedMigrations: 1,
      })
    );

    const status = await fetchCloudStatus();
    expect(status.total).toBe(35);
    expect(status.tables.customers).toBe(5);
    expect(status.migrationCompleted).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/data/status",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" })
    );
  });

  it("fetchCloudStatus rejects malformed status responses", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    await expect(fetchCloudStatus()).rejects.toMatchObject({
      name: "CloudDataError",
      code: "INVALID_RESPONSE",
    });
  });

  it("listCloudRecords clamps limits and forwards order=desc", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      jsonResponse({
        table: "auditLogs",
        records: [],
        limit: 500,
        offset: 0,
        total: 0,
        hasMore: false,
      })
    );

    await listCloudRecords("auditLogs", { limit: 9999, offset: -10, order: "desc" });
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "/api/data/auditLogs?limit=500&offset=0&order=desc",
      expect.any(Object)
    );
  });

  it("listAllCloudRecords iterates through multiple pages until total is reached", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          table: "customers",
          records: [
            { uid: "c1", record: { uid: "c1" }, revision: 1, createdAt: "t1", updatedAt: "t1" },
            { uid: "c2", record: { uid: "c2" }, revision: 1, createdAt: "t2", updatedAt: "t2" },
          ],
          limit: 500,
          offset: 0,
          total: 3,
          hasMore: true,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          table: "customers",
          records: [
            { uid: "c3", record: { uid: "c3" }, revision: 1, createdAt: "t3", updatedAt: "t3" },
          ],
          limit: 500,
          offset: 2,
          total: 3,
          hasMore: false,
        })
      );
    globalThis.fetch = fetchMock;

    const all = await listAllCloudRecords<{ uid: string }>("customers");
    expect(all.map((r) => r.uid)).toEqual(["c1", "c2", "c3"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/data/customers?limit=500&offset=2&order=asc",
      expect.any(Object)
    );
  });

  it("notifies change listeners only after confirmed writes and not on errors", async () => {
    const changes: string[][] = [];
    const unsubscribe = subscribeCloudDataChanges((tables) => changes.push(tables));

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({ success: true, uid: "c1", revision: 1, updatedAt: "2026-12-26T00:00:00Z" })
    );
    await saveCloudRecord("customers", { uid: "c1", legalName: "Alpha" }, 0);
    expect(changes).toEqual([["customers"]]);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({ error: "Conflict", code: "REVISION_CONFLICT" }, 409)
    );
    await expect(
      saveCloudRecord("customers", { uid: "c1", legalName: "Beta" }, 1)
    ).rejects.toMatchObject({
      status: 409,
      code: "REVISION_CONFLICT",
    });
    expect(changes).toEqual([["customers"]]);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        committedAt: "2026-12-26T00:00:00Z",
        results: [
          { table: "customers", uid: "c1", action: "update", revision: 2 },
          { table: "auditLogs", uid: "a1", action: "create", revision: 1 },
        ],
      })
    );
    await applyCloudBatch([
      {
        action: "update",
        table: "customers",
        uid: "c1",
        expectedRevision: 1,
        record: { uid: "c1", legalName: "Gamma" },
      },
      {
        action: "create",
        table: "auditLogs",
        uid: "a1",
        expectedRevision: 0,
        record: { uid: "a1", summary: "Updated" },
      },
    ]);
    expect(changes[1]).toEqual(["customers", "auditLogs"]);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        uid: "c1",
        deletedRevision: 2,
        deletedAt: "2026-12-26T00:00:00Z",
      })
    );
    await deleteCloudRecord("customers", "c1", 2);
    expect(changes[2]).toEqual(["customers"]);

    unsubscribe();
  });

  it("fires auth-expired subscribers on HTTP 401 and wraps network failures cleanly", async () => {
    const expired = vi.fn();
    const unsub = subscribeCloudAuthExpired(expired);

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: "Sign in required." }, 401));
    await expect(getCloudRecord("customers", "c1")).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(1);

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(fetchCloudStatus()).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
    });

    unsub();
  });

  it("runExclusive prevents duplicate concurrent submissions and unlocks on failure", async () => {
    let resolveFirst!: (val: string) => void;
    const firstPromise = runExclusive(
      "invoice:save",
      () => new Promise<string>((resolve) => { resolveFirst = resolve; })
    );

    await expect(runExclusive("invoice:save", async () => "second")).rejects.toMatchObject({
      status: 409,
      code: "DUPLICATE_SUBMIT",
    });

    resolveFirst("first");
    expect(await firstPromise).toBe("first");

    await expect(
      runExclusive("invoice:save", async () => {
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");

    expect(await runExclusive("invoice:save", async () => "recovered")).toBe("recovered");
  });

  it("rejects invalid UIDs and batch sizes before hitting the network", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    await expect(getCloudRecord("customers", "bad/uid")).rejects.toThrow(/Invalid cloud record/);
    await expect(deleteCloudRecord("customers", "c1", 0)).rejects.toThrow(/current cloud revision/);
    await expect(applyCloudBatch([])).rejects.toThrow(/1–40/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("cloudWorkspace operations", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("loadCloudAppSettings falls back to in-memory defaults only on 404, never on network failure", async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ error: "Not found" }, 404));
    const missing = await loadCloudAppSettings();
    expect(missing.existsInCloud).toBe(false);
    expect(missing.revision).toBe(0);

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError("offline"));
    await expect(loadCloudAppSettings()).rejects.toBeInstanceOf(CloudDataError);
  });

  it("saveCloudAppSettings writes settings + audit log atomically", async () => {
    const defaults = (await (async () => {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(jsonResponse({ error: "Not found" }, 404));
      return loadCloudAppSettings();
    })()).settings;

    const fetchMock = vi.fn().mockResolvedValueOnce(
      jsonResponse({
        success: true,
        committedAt: "2026-12-26T00:00:00Z",
        results: [
          { table: "settings", uid: "app_settings", action: "create", revision: 1 },
          { table: "auditLogs", uid: "a1", action: "create", revision: 1 },
        ],
      })
    );
    globalThis.fetch = fetchMock;

    const saved = await saveCloudAppSettings(defaults, 0, "Initialized workspace");
    expect(saved.revision).toBe(1);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.operations).toHaveLength(2);
    expect(body.operations[0].table).toBe("settings");
    expect(body.operations[1].table).toBe("auditLogs");
  });

  it("saveCloudFinancialAdjustment allocates sequence, history, adjustment, and audit atomically", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          table: "documentSequences",
          records: [
            {
              uid: "financial_adjustment::2026-27",
              revision: 2,
              createdAt: "t",
              updatedAt: "t",
              record: {
                key: "financial_adjustment::2026-27",
                documentType: "financial_adjustment",
                financialYear: "2026-27",
                prefix: "SL-ADJ",
                currentValue: 4,
                padding: 4,
                separator: "/",
                includeFY: true,
              },
            },
          ],
          limit: 500,
          offset: 0,
          total: 1,
          hasMore: false,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          committedAt: "2026-12-26T00:00:00Z",
          results: [],
        })
      );
    globalThis.fetch = fetchMock;

    const adj = await saveCloudFinancialAdjustment({
      adjustmentDate: "2026-12-26",
      partyType: "customer",
      partyUid: "cust_1",
      partyNameSnapshot: "Alpha Minerals",
      adjustmentType: "credit",
      amount: 1250.5,
      reason: "Quality rebate",
    });

    expect(adj.adjustmentNumber).toBe("SL-ADJ/2026-27/0005");
    expect(adj.financialYear).toBe("2026-27");
    expect(adj.status).toBe("posted");
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(body.operations.map((o: { table: string }) => o.table)).toEqual([
      "documentSequences",
      "documentSequenceHistory",
      "financialAdjustments",
      "auditLogs",
    ]);
  });

  it("updateCloudDocumentSequenceFormat preserves currentValue while updating format", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({
          table: "documentSequences",
          records: [
            {
              uid: "sales_invoice::2026-27",
              revision: 3,
              createdAt: "t",
              updatedAt: "t",
              record: {
                key: "sales_invoice::2026-27",
                documentType: "sales_invoice",
                financialYear: "2026-27",
                prefix: "SL-INV",
                currentValue: 19,
                padding: 4,
                separator: "/",
                includeFY: true,
              },
            },
          ],
          limit: 500,
          offset: 0,
          total: 1,
          hasMore: false,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ success: true, committedAt: "t", results: [] })
      );
    globalThis.fetch = fetchMock;

    const updated = await updateCloudDocumentSequenceFormat("sales_invoice", "2026-27", {
      prefix: "MAA",
      padding: 3,
      separator: "-",
      includeFY: true,
    });
    expect(updated.currentValue).toBe(19);
    expect(updated.prefix).toBe("MAA");
    expect(updated.padding).toBe(3);
  });

  it("loadCloudDatabaseHealth flags missing settings and invalid sequence counters", async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ total: 10, tables: { customers: 10, settings: 0 } })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          table: "documentSequences",
          records: [
            {
              uid: "bad::2026-27",
              revision: 1,
              createdAt: "t",
              updatedAt: "t",
              record: { currentValue: -2 },
            },
          ],
          limit: 500,
          offset: 0,
          total: 1,
          hasMore: false,
        })
      );

    const report = await loadCloudDatabaseHealth();
    expect(report.status).toBe("attention");
    expect(report.totalTables).toBe(38);
    expect(report.warnings).toHaveLength(2);
  });
});

describe("Cloudflare Pages Functions security & validation guards", () => {
  async function sha256Hex(value: string): Promise<string> {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  const VALID_HEX_TOKEN = "a".repeat(64);

  function makeFakeEnv(options: {
    authenticated?: boolean;
    batchError?: Error;
    batchChanges?: number;
    statusRows?: Array<{ table_name: string; count: number }>;
    migrationCompleted?: number;
  }) {
    const capturedSql: string[] = [];
    const env = {
      DB: {
        prepare(sql: string) {
          capturedSql.push(sql);
          return {
            bind(..._args: unknown[]) {
              return {
                sql,
                async run() {
                  return { meta: { changes: 1 } };
                },
                async first() {
                  if (sql.includes("FROM auth_sessions")) {
                    if (!options.authenticated) return null;
                    return { id: 1, username: "owner", email: "owner@example.com", session_id: "s_1" };
                  }
                  if (sql.includes("FROM cloud_migrations")) {
                    return { completed: options.migrationCompleted ?? 1 };
                  }
                  if (sql.includes("SELECT COUNT(*)")) {
                    return { total: 0 };
                  }
                  return null;
                },
                async all() {
                  if (sql.includes("GROUP BY table_name")) {
                    return { results: options.statusRows ?? [] };
                  }
                  return { results: [] };
                },
              };
            },
            async first() {
              if (sql.includes("FROM cloud_migrations")) {
                return { completed: options.migrationCompleted ?? 1 };
              }
              return null;
            },
            async all() {
              if (sql.includes("GROUP BY table_name")) {
                return { results: options.statusRows ?? [] };
              }
              return { results: [] };
            },
          };
        },
        async batch(stmts: unknown[]) {
          if (options.batchError) throw options.batchError;
          return stmts.map(() => ({ meta: { changes: options.batchChanges ?? 1 } }));
        },
      },
    } as unknown as Parameters<typeof listHandler>[0]["env"];
    return { env, capturedSql };
  }

  function makeRequest(url: string, init: RequestInit = {}, withSession = false): Request {
    const headers = new Headers(init.headers);
    if (withSession) headers.set("Cookie", `stoneledger_session=${VALID_HEX_TOKEN}`);
    return new Request(url, { ...init, headers });
  }

  it("rejects unauthenticated access across status, list, get, put, delete, and batch", async () => {
    const { env } = makeFakeEnv({ authenticated: false });
    const origin = "https://stoneledger.example";

    expect(
      (await statusHandler({ request: makeRequest(`${origin}/api/data/status`), env, params: {} } as never)).status
    ).toBe(401);
    expect(
      (await listHandler({ request: makeRequest(`${origin}/api/data/customers`), env, params: { table: "customers" } } as never)).status
    ).toBe(401);
    expect(
      (await getOneHandler({ request: makeRequest(`${origin}/api/data/customers/c1`), env, params: { table: "customers", uid: "c1" } } as never)).status
    ).toBe(401);
    expect(
      (
        await putHandler({
          request: makeRequest(`${origin}/api/data/customers/c1`, {
            method: "PUT",
            headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({ record: { uid: "c1" }, expectedRevision: 0 }),
          }),
          env,
          params: { table: "customers", uid: "c1" },
        } as never)
      ).status
    ).toBe(401);
    expect(
      (
        await deleteHandler({
          request: makeRequest(`${origin}/api/data/customers/c1`, {
            method: "DELETE",
            headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({ expectedRevision: 1 }),
          }),
          env,
          params: { table: "customers", uid: "c1" },
        } as never)
      ).status
    ).toBe(401);
    expect(
      (
        await batchHandler({
          request: makeRequest(`${origin}/api/data/batch`, {
            method: "POST",
            headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({ operations: [] }),
          }),
          env,
          params: {},
        } as never)
      ).status
    ).toBe(401);
  });

  it("rejects cross-origin mutating requests with 403", async () => {
    const { env } = makeFakeEnv({ authenticated: true });
    const origin = "https://stoneledger.example";

    const res = await batchHandler({
      request: makeRequest(
        `${origin}/api/data/batch`,
        {
          method: "POST",
          headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
          body: JSON.stringify({ operations: [] }),
        },
        true
      ),
      env,
      params: {},
    } as never);
    expect(res.status).toBe(403);
  });

  it("rejects unknown collections with 404 and supports safe order=desc parameter", async () => {
    await sha256Hex("valid-test-token");
    const { env, capturedSql } = makeFakeEnv({ authenticated: true });
    const origin = "https://stoneledger.example";

    const bad = await listHandler({
      request: makeRequest(`${origin}/api/data/not_a_table`, {}, true),
      env,
      params: { table: "not_a_table" },
    } as never);
    expect(bad.status).toBe(404);

    const ok = await listHandler({
      request: makeRequest(`${origin}/api/data/auditLogs?limit=25&offset=0&order=desc`, {}, true),
      env,
      params: { table: "auditLogs" },
    } as never);
    expect(ok.status).toBe(200);
    expect(capturedSql.some((s) => s.includes("ORDER BY created_at DESC"))).toBe(true);
  });

  it("maps UNIQUE constraint failures to 409 UNIQUE_CONFLICT without leaking SQL details", async () => {
    const { env } = makeFakeEnv({
      authenticated: true,
      batchError: new Error("UNIQUE constraint failed: business_records.slip_no"),
    });
    const origin = "https://stoneledger.example";

    const res = await putHandler({
      request: makeRequest(
        `${origin}/api/data/weighments/w1`,
        {
          method: "PUT",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({ record: { uid: "w1", slipNumber: "S-1" }, expectedRevision: 0 }),
        },
        true
      ),
      env,
      params: { table: "weighments", uid: "w1" },
    } as never);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code?: string; error?: string };
    expect(body.code).toBe("UNIQUE_CONFLICT");
    expect(body.error).not.toContain("business_records.slip_no");
  });

  it("returns migrationCompleted on /api/data/status", async () => {
    const { env } = makeFakeEnv({
      authenticated: true,
      statusRows: [
        { table_name: "customers", count: 12 },
        { table_name: "settings", count: 1 },
      ],
      migrationCompleted: 1,
    });
    const res = await statusHandler({
      request: makeRequest("https://stoneledger.example/api/data/status", {}, true),
      env,
      params: {},
    } as never);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      total: 13,
      tables: { customers: 12, settings: 1 },
      migrationCompleted: true,
      completedMigrations: 1,
    });
  });

  it("returns 409 REVISION_CONFLICT when batch assertion rolls back", async () => {
    const { env } = makeFakeEnv({
      authenticated: true,
      batchError: new Error("CHECK constraint failed: assertion = 1"),
    });
    const origin = "https://stoneledger.example";
    const res = await batchHandler({
      request: makeRequest(
        `${origin}/api/data/batch`,
        {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({
            operations: [
              {
                action: "update",
                table: "customers",
                uid: "c1",
                expectedRevision: 1,
                record: { uid: "c1", legalName: "Stale Edit" },
              },
            ],
          }),
        },
        true
      ),
      env,
      params: {},
    } as never);
    expect(res.status).toBe(409);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe("REVISION_CONFLICT");
  });
});
