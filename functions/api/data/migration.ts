import { Env, currentUser, fail, json, readJson, sameOrigin } from "../_lib/auth";

const TABLES = new Set([
 "businessProfiles","customers","suppliers","products","purchaseOrders","salesOrders","orderFulfillments",
 "purchaseInvoices","salesInvoices","documentSnapshots","documentSequenceHistory","documentRelations",
 "transporters","vehicles","drivers","lorryHires","trips","dispatches","deliveryChallans","weighments",
 "ewayBills","ewayBillEvents","ewayBillExports","ewayBillResponses","payments","paymentAllocations",
 "paymentEvents","advances","advanceAllocations","expenseCategories","expenses","receipts","openingBalances",
 "financialAdjustments","financialSettings","documentSequences","auditLogs","settings"
]);
type MigrationBody = { migrationId:string; expectedCount:number; sourceDigest:string; records?:Array<{table:string;recordUid:string;record:Record<string,unknown>}> };

export const onRequestPost: PagesFunction<Env> = async ({request,env}) => {
 const user = await currentUser(request,env);
 if (!user) return fail("Sign in required.",401);
 if (!sameOrigin(request)) return fail("Request origin could not be verified.",403);
 const body = await readJson<MigrationBody>(request);
 if (!body || typeof body.migrationId!=="string" || !/^[a-f0-9-]{36}$/i.test(body.migrationId)) return fail("Invalid migration request.",400);
 const now = new Date().toISOString();
 if (new URL(request.url).searchParams.get("action")==="start") {
  if (!Number.isSafeInteger(body.expectedCount) || body.expectedCount<0 || body.expectedCount>100000 ||
      !/^[a-f0-9]{64}$/i.test(body.sourceDigest)) return fail("Invalid migration manifest.",400);
  const [existing,active] = await Promise.all([
   env.DB.prepare("SELECT COUNT(*) AS n FROM business_records").first<{n:number}>(),
   env.DB.prepare("SELECT id FROM cloud_migrations WHERE status='staging' LIMIT 1").first<{id:string}>()
  ]);
  if ((existing?.n??0)>0) return fail("Cloud database already contains business records. Import is allowed only into an empty cloud database.",409);
  if (active) return fail("A migration is already in progress. Resume it using its migration ID.",409);
  await env.DB.prepare("INSERT INTO cloud_migrations(id,status,expected_count,source_digest,created_at) VALUES(?,'staging',?,?,?)")
   .bind(body.migrationId,body.expectedCount,body.sourceDigest,now).run();
  return json({success:true,migrationId:body.migrationId,status:"staging"});
 }
 if (new URL(request.url).searchParams.get("action")==="chunk") {
  if (!Array.isArray(body.records) || body.records.length<1 || body.records.length>100) return fail("A chunk must contain 1–100 records.",400);
  const migration=await env.DB.prepare("SELECT status FROM cloud_migrations WHERE id=?").bind(body.migrationId).first<{status:string}>();
  if (!migration || migration.status!=="staging") return fail("Migration is not active.",409);
  const statements=[];
  for (const item of body.records) {
   if (!item || !TABLES.has(item.table) || typeof item.recordUid!=="string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(item.recordUid) ||
       !item.record || typeof item.record!=="object" || Array.isArray(item.record)) return fail("Invalid record in migration chunk.",400);
   const payload=JSON.stringify(item.record);
   if (payload.length>900000) return fail("A record exceeds the supported 900 KB limit.",413);
   statements.push(env.DB.prepare("INSERT OR IGNORE INTO cloud_migration_staging(migration_id,table_name,record_uid,payload_json,created_at) VALUES(?,?,?,?,?)")
    .bind(body.migrationId,item.table,item.recordUid,payload,now));
  }
  await env.DB.batch(statements);
  const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_migration_staging WHERE migration_id=?").bind(body.migrationId).first<{n:number}>();
  return json({success:true,stagedCount:count?.n??0});
 }
 if (new URL(request.url).searchParams.get("action")==="commit") {
  const migration=await env.DB.prepare("SELECT status,expected_count,source_digest FROM cloud_migrations WHERE id=?").bind(body.migrationId)
   .first<{status:string;expected_count:number;source_digest:string}>();
  if (!migration || migration.status!=="staging") return fail("Migration is not active.",409);
  const staged=await env.DB.prepare("SELECT COUNT(*) AS n FROM cloud_migration_staging WHERE migration_id=?").bind(body.migrationId).first<{n:number}>();
  if ((staged?.n??-1)!==migration.expected_count) return fail("Staged record count does not match the migration manifest.",409);
  const stagedRows=await env.DB.prepare("SELECT table_name,record_uid,payload_json FROM cloud_migration_staging WHERE migration_id=? ORDER BY table_name,record_uid").bind(body.migrationId).all<{table_name:string;record_uid:string;payload_json:string}>();
  const canonicalTables:Record<string,unknown[]>={};
  for (const table of TABLES) canonicalTables[table]=[];
  for (const row of stagedRows.results??[]) canonicalTables[row.table_name].push(JSON.parse(row.payload_json));
  const canonical=JSON.stringify({schemaVersion:6,tables:canonicalTables});
  const digestBytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(canonical));
  const actualDigest=Array.from(new Uint8Array(digestBytes)).map(x=>x.toString(16).padStart(2,"0")).join("");
  if (actualDigest!==migration.source_digest) return fail("The staged data digest does not match the original local snapshot. Cloud records were not imported.",409);
  const target=await env.DB.prepare("SELECT COUNT(*) AS n FROM business_records").first<{n:number}>();
  if ((target?.n??0)!==0) return fail("Cloud database is no longer empty. Nothing was imported.",409);
  await env.DB.batch([
   env.DB.prepare("INSERT INTO business_records(table_name,record_uid,payload_json,revision,created_at,updated_at) SELECT table_name,record_uid,payload_json,1,created_at,created_at FROM cloud_migration_staging WHERE migration_id=?").bind(body.migrationId),
   env.DB.prepare("UPDATE cloud_migrations SET status='completed',completed_at=? WHERE id=? AND status='staging'").bind(now,body.migrationId),
   env.DB.prepare("INSERT INTO cloud_audit_log(id,actor_user_id,action,details_json,created_at) VALUES(?,?, 'legacy_import_completed', ?, ?)").bind(crypto.randomUUID(),user.id,JSON.stringify({migrationId:body.migrationId,recordCount:staged?.n??0,sourceDigest:migration.source_digest}),now)
  ]);
  return json({success:true,status:"completed",importedCount:staged?.n??0});
 }
 return fail("Unknown migration action.",404);
};
