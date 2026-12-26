import { Env, currentUser, fail, json, readJson, sameOrigin } from "../_lib/auth";

const TABLES = new Set([
  "businessProfiles","customers","suppliers","products","purchaseOrders","salesOrders","orderFulfillments",
  "purchaseInvoices","salesInvoices","documentSnapshots","documentSequenceHistory","documentRelations",
  "transporters","vehicles","drivers","lorryHires","trips","dispatches","deliveryChallans","weighments",
  "ewayBills","ewayBillEvents","ewayBillExports","ewayBillResponses","payments","paymentAllocations",
  "paymentEvents","advances","advanceAllocations","expenseCategories","expenses","receipts","openingBalances",
  "financialAdjustments","financialSettings","documentSequences","auditLogs","settings"
]);

type Operation =
  | { action: "create"; table: string; uid: string; record: Record<string, unknown>; expectedRevision: 0 }
  | { action: "update"; table: string; uid: string; record: Record<string, unknown>; expectedRevision: number }
  | { action: "delete"; table: string; uid: string; expectedRevision: number };
interface BatchBody { operations: Operation[] }

function valid(op: Operation): boolean {
  if (!TABLES.has(op.table) || !/^[A-Za-z0-9._:-]{1,128}$/.test(op.uid)) return false;
  if (op.action === "create") return op.expectedRevision === 0 && !!op.record && op.record.uid === op.uid;
  if (op.action === "update") return Number.isInteger(op.expectedRevision) && op.expectedRevision > 0 && !!op.record && op.record.uid === op.uid;
  return op.action === "delete" && Number.isInteger(op.expectedRevision) && op.expectedRevision > 0;
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!sameOrigin(request)) return fail("Cross-origin request rejected.", 403);
  const user = await currentUser(request, env);
  if (!user) return fail("Sign in required.", 401);
  const body = await readJson<BatchBody>(request);
  if (!body || !Array.isArray(body.operations) || body.operations.length < 1 || body.operations.length > 40) {
    return fail("Provide between 1 and 40 cloud operations.", 400);
  }
  const seen = new Set<string>();
  let totalBytes = 0;
  for (const op of body.operations) {
    if (!valid(op)) return fail("One or more cloud operations are invalid.", 400);
    const key = op.table + ":" + op.uid;
    if (seen.has(key)) return fail("A record can only be changed once in a batch.", 400);
    seen.add(key);
    if ("record" in op) {
      totalBytes += new TextEncoder().encode(JSON.stringify(op.record)).byteLength;
      if (totalBytes > 700_000) return fail("Batch payload is too large.", 413);
    }
  }

  const now = new Date().toISOString();
  const statements: D1PreparedStatement[] = [];
  const results = body.operations.map((op) => ({
    table: op.table, uid: op.uid, action: op.action,
    revision: op.action === "create" ? 1 : op.action === "update" ? op.expectedRevision + 1 : null
  }));

  for (const op of body.operations) {
    const assertion = op.action === "create"
      ? env.DB.prepare(
          "INSERT INTO cloud_write_assertions(assertion) SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM business_records WHERE table_name=? AND record_uid=?) THEN 1 ELSE 0 END"
        ).bind(op.table, op.uid)
      : env.DB.prepare(
          "INSERT INTO cloud_write_assertions(assertion) SELECT CASE WHEN EXISTS (SELECT 1 FROM business_records WHERE table_name=? AND record_uid=? AND revision=?) THEN 1 ELSE 0 END"
        ).bind(op.table, op.uid, op.expectedRevision);
    statements.push(assertion);

    if (op.action === "create") {
      statements.push(env.DB.prepare(
        "INSERT INTO business_records(table_name,record_uid,payload_json,revision,created_at,updated_at) VALUES(?,?,?,1,?,?)"
      ).bind(op.table, op.uid, JSON.stringify(op.record), now, now));
    } else if (op.action === "update") {
      statements.push(env.DB.prepare(
        "UPDATE business_records SET payload_json=?,revision=revision+1,updated_at=? WHERE table_name=? AND record_uid=? AND revision=?"
      ).bind(JSON.stringify(op.record), now, op.table, op.uid, op.expectedRevision));
    } else {
      statements.push(env.DB.prepare(
        "DELETE FROM business_records WHERE table_name=? AND record_uid=? AND revision=?"
      ).bind(op.table, op.uid, op.expectedRevision));
    }

    statements.push(env.DB.prepare(
      "INSERT INTO cloud_audit_log(id,actor_user_id,action,table_name,record_uid,details_json,created_at) VALUES(?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), user.id, "record_" + (op.action === "delete" ? "deleted" : op.action === "create" ? "created" : "updated"),
      op.table, op.uid, JSON.stringify({ revision: op.action === "create" ? 1 : op.action === "update" ? op.expectedRevision + 1 : op.expectedRevision }), now));
    statements.push(env.DB.prepare("DELETE FROM cloud_write_assertions"));
  }

  try {
    await env.DB.batch(statements);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint/i.test(msg)) {
      return json(
        { error: "A duplicate document number, slip number, voucher, or idempotency key already exists in the cloud database.", code: "UNIQUE_CONFLICT" },
        409
      );
    }
    return json(
      { error: "Cloud batch was not applied. A record may have changed on another device; refresh and retry.", code: "REVISION_CONFLICT" },
      409
    );
  }
  return json({ success: true, committedAt: now, results });
};
