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
  const rawLimit = Number(url.searchParams.get("limit") ?? 100);
  const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(1, Math.floor(rawLimit))) : 100;
  const rawOffset = Number(url.searchParams.get("offset") ?? 0);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  const orderDir = (url.searchParams.get("order") ?? "asc").toLowerCase() === "desc" ? "DESC" : "ASC";
  const sql =
    orderDir === "DESC"
      ? "SELECT record_uid, payload_json, revision, created_at, updated_at FROM business_records WHERE table_name = ? ORDER BY created_at DESC, record_uid DESC LIMIT ? OFFSET ?"
      : "SELECT record_uid, payload_json, revision, created_at, updated_at FROM business_records WHERE table_name = ? ORDER BY created_at ASC, record_uid ASC LIMIT ? OFFSET ?";
  const [rows, count] = await Promise.all([
    env.DB.prepare(sql).bind(table, limit, offset).all<RecordRow>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM business_records WHERE table_name = ?")
      .bind(table).first<{ total: number }>(),
  ]);
  const records = (rows.results ?? []).map((row) => ({
    uid: row.record_uid, record: JSON.parse(row.payload_json), revision: row.revision,
    createdAt: row.created_at, updatedAt: row.updated_at
  }));
  const total = Number(count?.total ?? 0);
  return json({ table, records, limit, offset, total, hasMore: offset + records.length < total });
};

interface RecordRow { record_uid: string; payload_json: string; revision: number; created_at: string; updated_at: string }
