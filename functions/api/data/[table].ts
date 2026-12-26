import { Env, currentUser, fail, json } from "../_lib/auth";

const TABLES = new Set([
  "businessProfiles","customers","suppliers","products","purchaseOrders","salesOrders","orderFulfillments",
  "purchaseInvoices","salesInvoices","documentSnapshots","documentSequenceHistory","documentRelations",
  "transporters","vehicles","drivers","lorryHires","trips","dispatches","deliveryChallans","weighments",
  "ewayBills","ewayBillEvents","ewayBillExports","ewayBillResponses","payments","paymentAllocations",
  "paymentEvents","advances","advanceAllocations","expenseCategories","expenses","receipts","openingBalances",
  "financialAdjustments","financialSettings","documentSequences","auditLogs","settings"
]);

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const table = params.table ?? "";
  if (!TABLES.has(table)) return fail("Unknown business record collection.", 404);
  const url = new URL(request.url);
  const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
  const rows = await env.DB.prepare(
    "SELECT record_uid, payload_json, revision, created_at, updated_at FROM business_records WHERE table_name = ? ORDER BY created_at, record_uid LIMIT ? OFFSET ?"
  ).bind(table, limit, offset).all<RecordRow>();
  return json({ table, records: (rows.results ?? []).map((row) => ({
    uid: row.record_uid, record: JSON.parse(row.payload_json), revision: row.revision,
    createdAt: row.created_at, updatedAt: row.updated_at
  })), limit, offset });
};

interface RecordRow { record_uid: string; payload_json: string; revision: number; created_at: string; updated_at: string }
