import { after, test } from "node:test";
import assert from "node:assert/strict";
import { pool, type AutomationJob } from "@workspace/dih-db";
import { recoverExpiredJobs, saveJob } from "./jobs-store";
import { workerTick } from "./jobs-worker";
import { emptyReport } from "./game-matching";

const ids:number[]=[];
const fixture=crypto.randomUUID();
async function running(minutes:number) {
  const j=(await pool.query<AutomationJob>(`INSERT INTO automation_jobs(key,kind,status,last_run,state)
    VALUES($1,'settlement','running',now()-($2::text||' minutes')::interval,$3) RETURNING *`,
    [`watchdog:${fixture}:${minutes}`,minutes,JSON.stringify({run_token:`token${minutes}`})])).rows[0];
  ids.push(j.id);return j;
}
test("15-minute watchdog fences stale saves and never recovers a live lease",async()=>{
  const stale=await running(16),live=await running(5);
  const recovered=await recoverExpiredJobs();
  assert.ok(recovered.includes(stale.id));
  assert.ok(!recovered.includes(live.id));
  const saved=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[stale.id])).rows[0];
  assert.equal(saved.status,"failed");
  assert.equal(saved.failures,1);
  assert.match(saved.error!,/15-minute/);
  assert.ok(+saved.next_run! > +saved.last_run!);
  await assert.rejects(saveJob(stale),/lease expired/);
});
test("a running settlement does not prevent an entry job from completing",async()=>{
  const report=emptyReport();report.status="ready";
  const job=(await pool.query<AutomationJob>(`INSERT INTO automation_jobs(key,kind,next_run,state)
    VALUES($1,'entry',now(),$2) RETURNING *`,
    [`watchdog:${fixture}:entry`,JSON.stringify({ids:[],completed:[],report})])).rows[0];
  ids.push(job.id);
  await workerTick({jobId:job.id,transport:async()=>{throw new Error("Fixture must never buy odds");}});
  const saved=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[job.id])).rows[0];
  assert.equal(saved.status,"complete");
  assert.equal(saved.failures,0);
  assert.equal(saved.credits_used,0);
});
test("expired paid worker releases only its tagged connection's advisory lock",async()=>{
  const guard=await pool.connect();
  guard.on("error",()=>{}); // the watchdog deliberately terminates this dedicated fixture session
  const tag=`watchdog-fixture:${fixture}`;
  let destroyed=false;
  try{
    const acquired=(await guard.query("SELECT pg_try_advisory_lock(761239) ok")).rows[0].ok;
    assert.ok(acquired,"No paid worker may be active during this isolated fixture");
    await guard.query("SELECT set_config('application_name',$1,false)",[tag]);
    const pid=(await guard.query("SELECT pg_backend_pid() pid")).rows[0].pid;
    const job=(await pool.query<AutomationJob>(`INSERT INTO automation_jobs(key,kind,status,last_run,state)
      VALUES($1,'entry','running',now()-interval '16 minutes',$2) RETURNING *`,
      [`watchdog:${fixture}:paid`,JSON.stringify({run_token:"expired",lock_pid:pid,lock_tag:tag})])).rows[0];
    ids.push(job.id);
    await recoverExpiredJobs();
    destroyed=true;
    const next=await pool.connect();
    try{
      assert.equal((await next.query("SELECT pg_try_advisory_lock(761239) ok")).rows[0].ok,true);
      await next.query("SELECT pg_advisory_unlock(761239)");
    }finally{next.release();}
  }finally{
    if(!destroyed)await guard.query("SELECT pg_advisory_unlock(761239)").catch(()=>{});
    guard.release(destroyed);
  }
});
after(async()=>{
  await pool.query("DELETE FROM automation_jobs WHERE id=ANY($1::int[])",[ids]);
  await pool.end();
});
