import { pool, type AutomationJob } from "@workspace/dih-db";
import { nextInterval, nextSettlement } from "./job-schedule";
import { creditLimits } from "./verification-limits";
import { InputError } from "./season";
import { settlementReviews } from "./settlement";
import { JOB_TIMEOUT_MS } from "./job-errors";

export async function initializeJobs() {
  await pool.query(`INSERT INTO automation_jobs(key,kind,cap,next_run) VALUES
    ('scheduled:closing','closing',1100,$1),('scheduled:settlement','settlement',0,$2),
    ('scheduled:movement','movement',1200,NULL) ON CONFLICT(key) DO NOTHING`,
    [nextInterval(5),nextSettlement()]);
  // Another replica may still be working. Only recover runs beyond the deadline.
  await recoverExpiredJobs();
  await pool.query(`UPDATE automation_jobs SET status='queued',next_run=now(),failures=0,error=NULL,
    state=state || jsonb_build_object('bounded_sources_recovered',true,'previous_timeout_error',error)
    WHERE key='scheduled:settlement' AND status='failed'
    AND coalesce((state->>'bounded_sources_recovered')::boolean,false)=false
    AND error LIKE '%15-minute execution limit%'`);
  // One-time, narrowly scoped repair of the old "missing coverage is a crash"
  // classification. Preserve the previous diagnostic; do not reset real errors.
  await pool.query(`UPDATE automation_jobs SET status='queued',next_run=now(),failures=0,error=NULL,
    state=state || jsonb_build_object('waiting_is_not_failure_recovered',true,'previous_missing_data_error',error)
    WHERE key='scheduled:settlement' AND status='failed'
    AND coalesce((state->>'waiting_is_not_failure_recovered')::boolean,false)=false
    AND (error LIKE '%Complete final-game stats and snap coverage are not yet available%'
      OR error LIKE '%Player took snaps, but their weekly stats row is unavailable%')`);
}
export async function recoverExpiredJobs() {
  const expired=(await pool.query<AutomationJob>(`UPDATE automation_jobs SET status='failed',
    failures=failures+1,next_run=CASE WHEN kind='settlement' THEN $1::timestamptz ELSE NULL END,
    error=CASE WHEN kind='settlement' THEN 'Job exceeded the 15-minute execution limit. Free settlement lock released; committed grades retained.'
      ELSE 'Job exceeded the 15-minute execution limit. Worker lock released; paid reservations retained. Review paid jobs before resuming.' END,
    state=(state-'run_token') || '{"summary":"Failed: exceeded 15-minute execution limit"}'::jsonb
    WHERE status='running' AND last_run<now()-($2::text||' milliseconds')::interval RETURNING *`,
    [nextSettlement(),JOB_TIMEOUT_MS])).rows;
  for(const job of expired){
    const state=job.state as {lock_pid?:number;lock_tag?:string};
    // Only the dedicated connection belonging to this exact expired execution,
    // never an arbitrary backend or a lock from a newer run.
    if(state.lock_pid&&state.lock_tag)await pool.query(`SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity WHERE pid=$1 AND application_name=$2 AND pid<>pg_backend_pid()`,
      [state.lock_pid,state.lock_tag]);
  }
  return expired.map(j=>j.id);
}
export async function saveJob(job:AutomationJob) {
  const token=(job.state as {run_token?:string})?.run_token;
  const saved=await pool.query(`UPDATE automation_jobs SET status=$2,next_run=$3,last_run=$4,
    processed=$5,credits_used=$6,cap=$7,estimate=$8,failures=$9,error=$10,state=$11
    WHERE id=$1 AND ($12::text IS NULL OR state->>'run_token'=$12) RETURNING id`,
    [job.id,job.status,job.next_run,job.last_run,job.processed,job.credits_used,job.cap,job.estimate,job.failures,job.error,JSON.stringify(job.state),token??null]);
  if(!saved.rowCount)throw new Error(`Job ${job.id} execution lease expired; stale worker cannot save.`);
}
export const movementEnabled=async()=>Boolean((await pool.query("SELECT value FROM settings WHERE key='movement_enabled'")).rows[0]?.value);
export async function movementEstimate() {
  const groups=(await pool.query(`SELECT event_id,sport_key,commence_time,count(DISTINCT market_key)::int markets
    FROM bets WHERE deleted_at IS NULL AND NOT is_demo AND NOT is_parlay AND NOT record_excluded
    AND result='pending' AND line_status='found' AND event_id IS NOT NULL AND commence_time>now()
    GROUP BY event_id,sport_key,commence_time`)).rows;
  return {hourly:groups.reduce((p,g)=>p+g.markets,0),
    weekly:groups.reduce((p,g)=>p+g.markets*Math.ceil(Math.min(168,Math.max(0,(+g.commence_time-Date.now())/3600000))),0)};
}
export async function jobsState() {
  await recoverExpiredJobs();
  const jobs=(await pool.query("SELECT id,kind,status,last_run,next_run,processed,credits_used,cap,failures,error,estimate,state->>'summary' summary FROM automation_jobs ORDER BY id DESC LIMIT 150")).rows;
  const estimate=await movementEstimate();
  return {jobs,reviews:await settlementReviews(),alerts:jobs.filter(j=>j.status==="failed"&&j.failures>=2).map(j=>`${j.kind} job ${j.id} failed ${j.failures} consecutive times: ${j.error||"No diagnostic was recorded by the previous worker."}`),
    movement_enabled:await movementEnabled(),movement_weekly_estimate:estimate.weekly,movement_hourly_estimate:estimate.hourly,
    movement_estimate_note:"Projection for currently known open picks only, one live credit per game/market/US region per hourly refresh, through kickoff (maximum next 7 days). New picks increase this estimate; cache hits cost zero. Each run obeys the saved opening cap."};
}
export async function approveJob(id:number,cap:number) {
  const lock=await pool.connect();
  try{
    if(!(await lock.query("SELECT pg_try_advisory_lock(761239) ok")).rows[0].ok)throw new InputError("Wait for the active worker.",409);
    const job=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[id])).rows[0];
    if(!job||!["awaiting_approval","paused","failed"].includes(job.status))throw new InputError("Choose a paused or failed job.",409);
    if(job.kind==="settlement")throw new InputError("Settlement uses no odds credits; use Settle now.");
    const limits=await creditLimits(),max=job.kind==="closing"?limits.closing:limits.opening;
    if(!Number.isSafeInteger(cap)||cap<job.credits_used||cap>max)throw new InputError(`Cumulative approval must be between ${job.credits_used} and saved hard cap ${max}.`);
    job.cap=cap;job.status="queued";job.next_run=new Date();job.error=null;
    // A paused run resumes the same cycle; it never silently resets its spend.
    job.state={...(job.state as object),resume:true};
    await saveJob(job);return job;
  }finally{await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
}
export async function queueSettlement(regrade=false) {
  await recoverExpiredJobs();
  const result=await pool.query<AutomationJob>(`UPDATE automation_jobs SET status='queued',next_run=now(),
    state=state || jsonb_build_object('regrade',$1::boolean)
    WHERE key='scheduled:settlement' AND status<>'running' RETURNING *`,[regrade]);
  if(!result.rows[0])throw new InputError("Settlement is already running.",409);
  return result.rows[0];
}
export async function setMovement(enabled:boolean) {
  await pool.query("INSERT INTO settings(key,value) VALUES('movement_enabled',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(enabled)]);
  await pool.query(`UPDATE automation_jobs SET next_run=CASE WHEN $1 THEN now() ELSE NULL END,
    status=CASE WHEN status='running' THEN status WHEN $1 THEN 'queued' ELSE 'disabled' END WHERE key='scheduled:movement'`,[enabled]);
  return jobsState();
}
