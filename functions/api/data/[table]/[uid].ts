import { Env, currentUser, fail, json, readJson, sameOrigin } from "../../_lib/auth";

const TABLES = new Set([
  "businessProfiles","customers","suppliers","products","purchaseOrders","salesOrders","orderFulfillments",
  "purchaseInvoices","salesInvoices","documentSnapshots","documentSequenceHistory","documentRelations",
  "transporters","vehicles","drivers","lorryHires","trips","dispatches","deliveryChallans","weighments",
  "ewayBills","ewayBillEvents","ewayBillExports","ewayBillResponses","payments","paymentAllocations",
  "paymentEvents","advances","advanceAllocations","expenseCategories","expenses","receipts","openingBalances",
  "financialAdjustments","financialSettings","documentSequences","auditLogs","settings"
]);

interface WriteBody { record: Record<string, unknown>; expectedRevision: number }
interface DeleteBody { expectedRevision: number }
interface RecordRow { record_uid: string; payload_json: string; revision: number; created_at: string; updated_at: string }

function validTarget(table: string, uid: string): boolean {
  return TABLES.has(table) && /^[A-Za-z0-9._:-]{1,128}$/.test(uid);
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const table = params.table ?? "";
  const uid = params.uid ?? "";
  if (!validTarget(table, uid)) return fail("Invalid record collection or identifier.", 400);
  const row = await env.DB.prepare(
    "SELECT record_uid, payload_json, revision, created_at, updated_at FROM business_records WHERE table_name = ? AND record_uid = ?"
  ).bind(table, uid).first<RecordRow>();
  if (!row) return fail("Record not found.", 404);
  return json({ table, uid: row.record_uid, record: JSON.parse(row.payload_json), revision: row.revision,
    createdAt: row.created_at, updatedAt: row.updated_at });
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected.", 403);
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const table = params.table ?? "";
  const uid = params.uid ?? "";
  if (!validTarget(table, uid)) return fail("Invalid record collection or identifier.", 400);
  const body = await readJson<WriteBody>(request);
  if (!body || !body.record || typeof body.record !== "object" || Array.isArray(body.record) ||
      !Number.isInteger(body.expectedRevision) || body.expectedRevision < 0) return fail("Invalid record payload or revision.", 400);
  if (body.record.uid !== uid) return fail("Record UID does not match the request.", 400);
  const payload = JSON.stringify(body.record);
  if (new TextEncoder().encode(payload).byteLength > 900_000) return fail("Record is too large. Store large attachments separately.", 413);
  const now = new Date().toISOString();
  const write = body.expectedRevision === 0
    ? env.DB.prepare(
        "INSERT OR IGNORE INTO business_records(table_name,record_uid,payload_json,revision,created_at,updated_at) VALUES(?,?,?,1,?,?)"
      ).bind(table, uid, payload, now, now)
    : env.DB.prepare(
        "UPDATE business_records SET payload_json = ?, revision = revision + 1, updated_at = ? WHERE table_name = ? AND record_uid = ? AND revision = ?"
      ).bind(payload, now, table, uid, body.expectedRevision);
  const audit = env.DB.prepare(
    "INSERT INTO cloud_audit_log(id,actor_user_id,action,table_name,record_uid,details_json,created_at) SELECT ?,?,?,?,?,?,? WHERE changes() = 1"
  ).bind(crypto.randomUUID(), user.id, body.expectedRevision === 0 ? "record_created" : "record_updated",
    table, uid, JSON.stringify({ revision: body.expectedRevision + 1 }), now);
  let results: D1Result[];
  try {
    results = await env.DB.batch([write, audit]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint/i.test(msg)) {
      return json(
        { error: "A duplicate document number, slip number, voucher, or key already exists in the cloud database.", code: "UNIQUE_CONFLICT" },
        409
      );
    }
    throw err;
  }
  if (!results[0]?.meta.changes) return fail("Record changed elsewhere or already exists. Refresh before saving.", 409);
  return json({ success: true, uid, revision: body.expectedRevision + 1, updatedAt: now });
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected.", 403);
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const table = params.table ?? "";
  const uid = params.uid ?? "";
  if (!validTarget(table, uid)) return fail("Invalid record collection or identifier.", 400);
  const body = await readJson<DeleteBody>(request);
  if (!body || !Number.isInteger(body.expectedRevision) || body.expectedRevision < 1) {
    return fail("A valid expected revision is required to delete a record.", 400);
  }
  const now = new Date().toISOString();
  const audit = env.DB.prepare(
    "INSERT INTO cloud_audit_log(id,actor_user_id,action,table_name,record_uid,details_json,created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM business_records WHERE table_name = ? AND record_uid = ? AND revision = ?)"
  ).bind(crypto.randomUUID(), user.id, "record_deleted", table, uid,
    JSON.stringify({ deletedRevision: body.expectedRevision }), now, table, uid, body.expectedRevision);
  const remove = env.DB.prepare(
    "DELETE FROM business_records WHERE table_name = ? AND record_uid = ? AND revision = ?"
  ).bind(table, uid, body.expectedRevision);
  const results = await env.DB.batch([audit, remove]);
  if (!results[1]?.meta.changes) return fail("Record changed elsewhere or no longer exists. Refresh before deleting.", 409);
  return json({ success: true, uid, deletedRevision: body.expectedRevision, deletedAt: now });
};
