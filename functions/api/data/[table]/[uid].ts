import { Env, currentUser, fail, json, readJson } from "../../_lib/auth";

const TABLES = new Set([
  "businessProfiles","customers","suppliers","products","purchaseOrders","salesOrders","orderFulfillments",
  "purchaseInvoices","salesInvoices","documentSnapshots","documentSequenceHistory","documentRelations",
  "transporters","vehicles","drivers","lorryHires","trips","dispatches","deliveryChallans","weighments",
  "ewayBills","ewayBillEvents","ewayBillExports","ewayBillResponses","payments","paymentAllocations",
  "paymentEvents","advances","advanceAllocations","expenseCategories","expenses","receipts","openingBalances",
  "financialAdjustments","financialSettings","documentSequences","auditLogs","settings"
]);

interface WriteBody { record: Record<string, unknown>; expectedRevision: number }

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const table = params.table ?? "";
  const uid = params.uid ?? "";
  if (!TABLES.has(table)) return fail("Unknown business record collection.", 404);
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) return fail("Invalid record identifier.", 400);
  const body = await readJson<WriteBody>(request);
  if (!body || !body.record || typeof body.record !== "object" || Array.isArray(body.record) ||
      !Number.isInteger(body.expectedRevision) || body.expectedRevision < 0) return fail("Invalid record payload or revision.", 400);
  if (body.record.uid !== uid) return fail("Record UID does not match the request.", 400);
  const payload = JSON.stringify(body.record);
  if (payload.length > 900_000) return fail("Record is too large. Store large attachments separately.", 413);
  const now = new Date().toISOString();
  let result;
  if (body.expectedRevision === 0) {
    result = await env.DB.prepare(
      "INSERT OR IGNORE INTO business_records(table_name,record_uid,payload_json,revision,created_at,updated_at) VALUES(?,?,?,1,?,?)"
    ).bind(table, uid, payload, now, now).run();
  } else {
    result = await env.DB.prepare(
      "UPDATE business_records SET payload_json = ?, revision = revision + 1, updated_at = ? WHERE table_name = ? AND record_uid = ? AND revision = ?"
    ).bind(payload, now, table, uid, body.expectedRevision).run();
  }
  if (!result.meta.changes) return fail("Record changed elsewhere or already exists. Refresh before saving.", 409);
  const revision = body.expectedRevision + 1;
  await env.DB.prepare(
    "INSERT INTO cloud_audit_log(id,actor_user_id,action,table_name,record_uid,details_json,created_at) VALUES(?,?,?,?,?,?,?)"
  ).bind(crypto.randomUUID(), user.id, body.expectedRevision === 0 ? "record_created" : "record_updated",
    table, uid, JSON.stringify({ revision }), now).run();
  return json({ success: true, uid, revision, updatedAt: now });
};
