import React from "react";
import { ALL_TABLE_NAMES, type TableName } from "../../db/types";
import { db } from "../../db/database";

type Status = { total:number; tables:Record<string,number> };
type LocalSnapshot = { tables:Record<string,unknown[]>; total:number; digest:string };

async function digestText(value:string):Promise<string>{
 const bytes=new TextEncoder().encode(value);
 const hash=await crypto.subtle.digest("SHA-256",bytes);
 return Array.from(new Uint8Array(hash)).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function readLocalSnapshot():Promise<LocalSnapshot>{
 await db.open();
 const tables:Record<string,unknown[]>={}; let total=0;
 for(const name of ALL_TABLE_NAMES){
  const rows=await db.table(name).toArray() as unknown[];
  rows.sort((a,b)=>{const x=String((a as Record<string,unknown>).uid??(a as Record<string,unknown>).key),y=String((b as Record<string,unknown>).uid??(b as Record<string,unknown>).key);return x<y?-1:x>y?1:0;});
  tables[name]=rows; total+=rows.length;
  for(const row of rows){
   const value=row as Record<string,unknown>;
   if(typeof value.uid!=="string" && typeof value.key!=="string") throw new Error("Record in "+name+" has neither a UID nor a key. Stop migration and inspect this local database.");
  }
 }
 const canonical=JSON.stringify({schemaVersion:6,tables});
 return {tables,total,digest:await digestText(canonical)};
}
async function cloudStatus():Promise<Status>{
 const response=await fetch("/api/data/status",{credentials:"same-origin"});
 const data=await response.json() as Status & {error?:string};
 if(!response.ok) throw new Error(data.error||"Unable to inspect cloud database.");
 return data;
}
export function CloudMigrationWizard({
  onComplete,
  onSkip,
}: {
  onComplete?: () => void;
  onSkip?: () => void;
} = {}) {
 const [busy,setBusy]=React.useState(false),[error,setError]=React.useState(""),[message,setMessage]=React.useState("");
 const [local,setLocal]=React.useState<LocalSnapshot|null>(null),[cloud,setCloud]=React.useState<Status|null>(null);
 const [progress,setProgress]=React.useState(0),[complete,setComplete]=React.useState(false);
 const [confirmed,setConfirmed]=React.useState(false);
 const refresh=React.useCallback(async()=>{
  setError("");setMessage("");
  try{const [snapshot,status]=await Promise.all([readLocalSnapshot(),cloudStatus()]);setLocal(snapshot);setCloud(status);}
  catch(e){setError(e instanceof Error?e.message:"Could not inspect the databases.");}
 },[]);
 React.useEffect(()=>{void refresh();},[refresh]);
 async function migrate(){
  if(!local||!cloud||!confirmed)return;
  setBusy(true);setError("");setMessage("");setProgress(0);
  try{
   if(cloud.total>0) throw new Error("The cloud database already contains records. Automatic import is disabled to prevent overwriting cloud data.");
   const storedId=localStorage.getItem("stoneledger_migration_id");
   const storedDigest=localStorage.getItem("stoneledger_migration_digest");
   let migrationId:string;
   if(storedId && storedDigest===local.digest){migrationId=storedId;}
   else if(storedId){throw new Error("A previous migration was started with a different local data snapshot. Do not change local records during migration. Contact support before restarting.");}
   else{
    migrationId=crypto.randomUUID();
    const start=await fetch("/api/data/migration?action=start",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({migrationId,expectedCount:local.total,sourceDigest:local.digest})});
    const result=await start.json() as {error?:string};if(!start.ok)throw new Error(result.error||"Could not start migration.");
    localStorage.setItem("stoneledger_migration_id",migrationId);localStorage.setItem("stoneledger_migration_digest",local.digest);
   }
   const items:Array<{table:string;recordUid:string;record:Record<string,unknown>}>= [];
   for(const table of ALL_TABLE_NAMES){
    for(const raw of local.tables[table]){
     const record=raw as Record<string,unknown>;
     items.push({table,recordUid:String(record.uid??record.key),record});
    }
   }
   let chunk:Array<{table:string;recordUid:string;record:Record<string,unknown>}>=[],bytes=0,sent=0;
   const send=async()=>{
    if(!chunk.length)return;
    const response=await fetch("/api/data/migration?action=chunk",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({migrationId,records:chunk})});
    const result=await response.json() as {error?:string};if(!response.ok)throw new Error(result.error||"A migration chunk failed.");
    sent+=chunk.length;setProgress(local.total?Math.round(sent/local.total*100):100);chunk=[];bytes=0;
   };
   for(const item of items){
    const size=new TextEncoder().encode(JSON.stringify(item)).byteLength;
    if(size>850000)throw new Error("One record is too large for safe cloud migration. Create a separate encrypted backup and reduce large embedded attachments before retrying.");
    if(chunk.length>=40 || bytes+size>650000) await send();
    chunk.push(item);bytes+=size;
   }
   await send();
   const commit=await fetch("/api/data/migration?action=commit",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({migrationId})});
   const result=await commit.json() as {error?:string;importedCount?:number};if(!commit.ok)throw new Error(result.error||"Cloud migration verification failed.");
   setComplete(true);setMessage("Cloud copy completed and verified: "+(result.importedCount??0)+" records. Your original browser database has not been deleted or modified.");
   localStorage.removeItem("stoneledger_migration_id");localStorage.removeItem("stoneledger_migration_digest");
   await refresh();
  }catch(e){setError(e instanceof Error?e.message:"Migration failed. Existing local records remain intact.");}
  finally{setBusy(false);}
 }
 return <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900"><section className="mx-auto max-w-3xl space-y-5">
  <header className="rounded-2xl bg-[#0F2442] p-7 text-white"><div className="text-xs font-semibold uppercase tracking-[.18em] text-blue-200">StoneLedger · Cloud migration</div><h1 className="mt-2 text-2xl font-bold">Move existing records to the shared cloud database</h1><p className="mt-2 text-sm leading-6 text-blue-100">This copies your local records to D1. It does not delete or alter the original IndexedDB data.</p></header>
  <div className="grid gap-4 sm:grid-cols-2"><Stat label="Local records ready" value={local?.total??"—"}/><Stat label="Cloud records currently stored" value={cloud?.total??"—"}/></div>
  <section className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Collections included ({ALL_TABLE_NAMES.length})</h2><div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">{ALL_TABLE_NAMES.map((name:TableName)=><div key={name} className="flex justify-between gap-2"><span className="truncate text-slate-600">{name}</span><span className="font-mono text-slate-900">{local?.tables[name]?.length??"—"}</span></div>)}</div></section>
  <section className="rounded-xl border border-amber-200 bg-amber-50 p-5"><h2 className="font-semibold text-amber-950">Before you start</h2><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-900"><li>Keep this browser open and do not edit local business records during migration.</li><li>Import is permitted only when the cloud database is empty.</li><li>Large embedded attachments may exceed a record-size limit; the migration will stop without deleting local data.</li><li>After migration, both devices share the same Cloudflare D1 records in real time.</li></ul><label className="mt-4 flex items-start gap-3 text-sm font-medium text-amber-950"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} className="mt-1"/>I have an independent encrypted backup and will not edit local records while the migration runs.</label></section>
  {busy&&<section className="rounded-xl border border-slate-200 bg-white p-5"><div className="flex justify-between text-sm"><span>Copying records</span><span>{progress}%</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full bg-blue-700 transition-all" style={{width:progress+"%"}}/></div></section>}
  {error&&<p role="alert" className="rounded-lg bg-rose-50 p-4 text-sm text-rose-800">{error}</p>}
  {message&&<p role="status" className="rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">{message}</p>}
  <div className="flex flex-wrap gap-3">
   <button disabled={busy} onClick={()=>void refresh()} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold">Refresh counts</button>
   <button disabled={busy||!local||!cloud||!confirmed||cloud.total>0||complete} onClick={()=>void migrate()} className="rounded-lg bg-[#0F2442] px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy?"Migrating…":"Start verified cloud copy"}</button>
   {(complete || (cloud && cloud.total>0)) && onComplete && <button type="button" onClick={onComplete} className="rounded-lg bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white">Open Cloud Workspace</button>}
   {onSkip && !complete && (!cloud || cloud.total===0) && <button type="button" disabled={busy} onClick={onSkip} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold">Start with empty cloud DB</button>}
   <button disabled={busy} onClick={async()=>{await fetch("/api/auth/logout",{method:"POST",credentials:"same-origin"});window.location.reload();}} className="ml-auto rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold">Sign out</button>
  </div>
 </section></main>;
}
function Stat({label,value}:{label:string;value:number|string}){return <div className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-2xl font-bold text-[#0F2442]">{value}</p></div>;}
