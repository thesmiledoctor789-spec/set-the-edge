import { pool, type AutomationJob, type StoredBet } from "@workspace/dih-db";
import { dryRun, estimateReport, matchEligible } from "./game-matching";
import { lookupRow } from "./line-verification";
import { CreditLimitError, type CreditContext, type Snapshot, type OddsEvent } from "./historical-odds";
import { applyClosing, captureSnapshot, eventOddsPath, liveOpening, preferredBooks, recentPost, selectPrice } from "./automatic-odds";
import { cachedRequest } from "./historical-odds";
import { initializeJobs, movementEnabled, saveJob, recoverExpiredJobs } from "./jobs-store";
import { nextInterval, nextSettlement } from "./job-schedule";
import { settleNFL, settlementSummaryText } from "./settlement";
import { failureText, jobFailure, JOB_TIMEOUT_MS, runAnchor } from "./job-errors";
import { randomUUID } from "node:crypto";
import { decimalOdds } from "./math";
import { creditLimits } from "./verification-limits";
import type { Report } from "./verification-types";
import { logger } from "./logger";

interface State {ids?:number[];completed?:number[];report?:Report;resume?:boolean;usage?:CreditContext["usage"];cycle?:string;closed?:Record<string,Snapshot<OddsEvent>>;run_token?:string;summary?:string;lock_pid?:number;lock_tag?:string;step?:string;pick?:{id:number;player_name?:string|null}}
async function entry(job:AutomationJob,ctx:CreditContext,state:State,signal:AbortSignal) {
  signal.throwIfAborted();state.step="entry matching";
  const ids=state.ids||[];
  if(!state.report){
    state.report=await dryRun({ids,lockHeld:true});
    const rows=state.report.rows;
    const live=rows.filter(r=>recentPost(new Date(r.posted_at)));
    const historic=rows.filter(r=>!recentPost(new Date(r.posted_at))&&matchEligible(r));
    // Estimate initial grouped calls; the hard cap also bounds any market-absent retries.
    const historicalReport={...state.report,rows:historic};
    await estimateReport(historicalReport);
    job.estimate=historicalReport.estimate.base_credits+
      new Set(live.map(r=>r.game)).size+Number(live.length>0);
    job.state=state as unknown as Record<string,unknown>;
    await saveJob(job);
    if(job.estimate>job.cap)throw new CreditLimitError(job.cap);
  }
  // Approval remains cumulative, even if interrupted after some picks.
  const preferred=await preferredBooks();
  for(const row of state.report.rows){
    signal.throwIfAborted();
    if(state.completed?.includes(row.bet_id))continue;
    const b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1 AND deleted_at IS NULL",[row.bet_id])).rows[0];
    if(!b||b.record_excluded){state.completed!.push(row.bet_id);continue;}
    state.pick={id:b.id,player_name:b.player_name};state.step="verify entry line";
    try{
      if(+b.posted_at>Date.now())throw new Error("posted_at is in the future; no odds requests made.");
      if(!matchEligible(row)||(!row.team&&b.league==="NFL"&&b.market_key==="player_anytime_td")||!row.kickoff)throw new Error(row.flags.join("; ")||"Game matching requires review.");
      if(recentPost(b.posted_at))await liveOpening(b,{...ctx,cacheNamespace:`entry:${job.id}:${state.cycle}`},preferred);
      else if(b.league==="NFL"&&b.market_key==="player_anytime_td")await lookupRow(row,ctx,preferred);
      else await historicalOpening(b,ctx,preferred);
      const found=(await pool.query("SELECT line_status,matching_flags FROM bets WHERE id=$1",[b.id])).rows[0];
      await pool.query("UPDATE bets SET automation_status=$2 WHERE id=$1",[b.id,found.line_status==="found"&&!found.matching_flags.length?"verified":"flagged"]);
    }catch(e){
      signal.throwIfAborted();
      if(e instanceof CreditLimitError)throw e;
      // A provider/transport failure must surface as a failed JOB, not a quiet flagged success.
      const message=jobFailure(e,state.step,b).message;
      if(message.includes("Odds API")||message.includes("HTTP"))throw e;
      await pool.query("UPDATE bets SET automation_status='flagged',line_reason=$2 WHERE id=$1",[b.id,message]);
    }
    state.completed!.push(row.bet_id);job.processed++;job.state=state as unknown as Record<string,unknown>;await saveJob(job);
  }
  // Leagues without a free schedule adapter must remain visibly flagged, never falsely verified.
  await pool.query("UPDATE bets SET automation_status='flagged',line_reason=coalesce(line_reason,'Schedule or player matching requires review') WHERE id=ANY($1::int[]) AND automation_status='matching'",[ids]);
  const parents=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id IN (SELECT parent_bet_id FROM bets WHERE id=ANY($1::int[]))",[ids])).rows;
  for(const parent of parents){
    const legs=(await pool.query<StoredBet>("SELECT * FROM bets WHERE parent_bet_id=$1 AND deleted_at IS NULL",[parent.id])).rows;
    if(legs.length>=2&&legs.every(l=>l.line_status==="found"&&l.verified_odds!==null)){
      const dec=legs.reduce((p,l)=>p*decimalOdds(l.verified_odds!),1);
      await pool.query("UPDATE bets SET line_status='found',automation_status='verified',verified_odds=$2 WHERE id=$1",[parent.id,dec>=2?(dec-1)*100:-100/(dec-1)]);
    }else await pool.query("UPDATE bets SET automation_status='flagged' WHERE id=$1",[parent.id]);
  }
}
async function historicalOpening(b:StoredBet,ctx:CreditContext,preferred:string[]) {
  const date=b.posted_at.toISOString();
  const path=`/v4/historical/sports/${b.sport_key}/events?date=${encodeURIComponent(date.replace(/\.\d{3}Z$/,"Z"))}`;
  // Historical context has no live namespace; sharing remains compatible with existing paid cache.
  const historical={...ctx,cacheNamespace:undefined};
  const events=await cachedRequest<Snapshot<OddsEvent[]>>(path,1,historical);
  const [away,home]=(b.event_name||"").split(" @ ");
  const {NFL_TEAMS}=await import("./nfl-adapter");
  const matches=events.data.filter(e=>e.away_team===(NFL_TEAMS[away]||away)&&e.home_team===(NFL_TEAMS[home]||home)&&
    b.commence_time&&Math.abs(+new Date(e.commence_time)-+b.commence_time)<21600000);
  if(matches.length!==1)throw new Error("Historical game matching requires review.");
  const event=matches[0];
  let snap:Snapshot<OddsEvent>|undefined,price:ReturnType<typeof selectPrice>,hour=0;
  for(;hour<=12;hour++){
    const requested=new Date(+b.posted_at+hour*3600000).toISOString();
    if(!b.commence_time||+new Date(requested)>=Math.min(+b.commence_time,+new Date(event.commence_time)))break;
    snap=await cachedRequest<Snapshot<OddsEvent>>(eventOddsPath(b.sport_key,event.id,[b.market_key],requested),10,historical);
    if(snap.data.id!==event.id||!Number.isFinite(+new Date(snap.timestamp))||+new Date(snap.timestamp)>+new Date(requested)||
      +new Date(snap.timestamp)>=+b.commence_time)throw new Error("Invalid historical opening snapshot.");
    price=selectPrice(snap.data,b,preferred);
    if(price||snap.data.bookmakers?.some(book=>book.markets.some(m=>m.key===b.market_key)))break;
  }
  if(!price||!snap)throw new Error("Selection not offered at post time, or market unavailable before kickoff; review required.");
  const {transaction,audit}=await import("./bet-service");
  const selected=price,snapshot=snap;
  await transaction(async c=>{
    await c.query(`UPDATE bets SET event_id=$2,verified_odds=$3,verified_book=$4,verified_snapshot_time=$5,line_status='found',line_reason=NULL,
      matching_flags=CASE WHEN $6>0 THEN array_append(matching_flags,$7) ELSE matching_flags END
      WHERE id=$1 AND NOT record_excluded AND deleted_at IS NULL`,
      [b.id,event.id,selected.odds,selected.book,snapshot.timestamp,hour,`line taken ${hour} hours after post`]);
    await audit(c,b.id,"verified_line",null,{...selected,snapshot:snapshot.timestamp},"Automatic historical opening lookup.","scheduler");
  });
}
async function closing(job:AutomationJob,ctx:CreditContext,state:State,signal:AbortSignal) {
  const bets=(await pool.query<StoredBet>(`SELECT * FROM bets WHERE NOT is_demo AND NOT is_parlay AND NOT record_excluded AND deleted_at IS NULL
    AND line_status='found' AND verified_odds IS NOT NULL AND closing_odds IS NULL AND event_id IS NOT NULL
    AND commence_time<=now()+interval '10 minutes' AND season::text>=(SELECT backfill_floor::text FROM creators WHERE id=bets.creator_id)
    AND ($1::int[] IS NULL OR id=ANY($1::int[])) ORDER BY commence_time,id`,[state.ids||null])).rows;
  const groups=groupGames(bets),preferred=await preferredBooks();
  // Retain the first captured closing snapshot for each game; late picks reuse it without another provider call.
  state.closed ||= {};
  for(const [key,rows] of groups){
    signal.throwIfAborted();state.step="capture closing snapshot";state.pick={id:rows[0].id,player_name:rows[0].player_name};
    const first=rows[0],historical=+first.commence_time!<=Date.now();
    let snap=state.closed[key];
    if(!snap){
      const markets=[...new Set(rows.map(b=>b.market_key))];
      snap=await captureSnapshot(first,markets,{...ctx,cacheNamespace:historical?undefined:`closing:${key}`},historical,[...preferred,...rows.map(b=>b.verified_book!).filter(Boolean)]);
      state.closed[key]=snap;job.state=state as unknown as Record<string,unknown>;await saveJob(job);
    }
    for(const b of rows){signal.throwIfAborted();state.pick={id:b.id,player_name:b.player_name};state.step="apply closing line";if(state.completed!.includes(b.id))continue;await applyClosing(b,snap,preferred);state.completed!.push(b.id);job.processed++;await saveJob(job);}
  }
}
function groupGames(bets:StoredBet[]) {
  const groups=new Map<string,StoredBet[]>();
  for(const b of bets){const key=`${b.sport_key}|${b.event_id}|${b.commence_time?.toISOString()}`;groups.set(key,[...(groups.get(key)||[]),b]);}
  return groups;
}
async function movement(job:AutomationJob,ctx:CreditContext,state:State,signal:AbortSignal) {
  if(!await movementEnabled())return;
  const bets=(await pool.query<StoredBet>(`SELECT * FROM bets WHERE NOT is_demo AND NOT is_parlay AND NOT record_excluded AND deleted_at IS NULL
    AND result='pending' AND line_status='found' AND event_id IS NOT NULL AND commence_time>now() ORDER BY commence_time,id`)).rows;
  const preferred=await preferredBooks();
  for(const [key,rows] of groupGames(bets)){
    signal.throwIfAborted();state.step="refresh movement snapshot";state.pick={id:rows[0].id,player_name:rows[0].player_name};
    if(!await movementEnabled())return; // disabling stops further paid work
    const first=rows[0],markets=[...new Set(rows.map(b=>b.market_key))];
    const refreshContext={...ctx,cacheNamespace:`movement:${state.cycle}:${key}`};
    const event=await cachedRequest<OddsEvent>(eventOddsPath(first.sport_key,first.event_id!,markets),markets.length,refreshContext);
    if(event.id!==first.event_id||+new Date(event.commence_time)<=Date.now())continue;
    const at=new Date(refreshContext.capturedAt||Date.now());
    for(const b of rows){
      if(state.completed!.includes(b.id))continue;
      const price=selectPrice(event,b,[b.verified_book!,...preferred]);
      if(price)await pool.query(`UPDATE bets SET current_odds=$2,current_book=$3,current_snapshot_time=$4,movement_pct=$5 WHERE id=$1`,
        [b.id,price.odds,price.book,at,(decimalOdds(b.verified_odds!)/decimalOdds(price.odds)-1)*100]);
      state.completed!.push(b.id);job.processed++;
    }
    await saveJob(job);
  }
}
export async function workerTick(test?:{jobId:number;transport:typeof fetch}) {
  await recoverExpiredJobs();
  const job=(await pool.query<AutomationJob>(`SELECT * FROM automation_jobs
    WHERE next_run<=now() AND status NOT IN ('running','awaiting_approval','paused','disabled')
    ${test?"AND id=$1":""}
    ORDER BY CASE kind WHEN 'entry' THEN 0 ELSE 1 END,next_run,id LIMIT 1`,test?[test.jobId]:[])).rows[0];
  if(!job)return;
  const previousLastRun=job.last_run;
  const previousFailures=job.failures;
  // Settlement never holds the global paid-odds lock. Its slow free feeds cannot
  // prevent entry/closing work, and multiple replicas claim each row atomically.
  const lock=await pool.connect();let acquired=false,claimed=false;
  const lockKey=job.kind==="settlement"?761240:761239;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const controller=new AbortController();
  const onLockError=()=>controller.abort(new Error("Worker lock connection was lost."));
  lock?.on("error",onLockError);
  try{
    if(lock){
      acquired=(await lock.query("SELECT pg_try_advisory_lock($1) ok",[lockKey])).rows[0].ok;
      if(!acquired){
        // A paid worker on another replica must not starve free settlement.
        if(!test&&job.kind!=="settlement"){
          const free=(await pool.query("SELECT id FROM automation_jobs WHERE kind='settlement' AND next_run<=now() AND status NOT IN ('running','awaiting_approval','paused','disabled') LIMIT 1")).rows[0];
          if(free)await workerTick({jobId:free.id,transport:fetch});
        }
        return;
      }
    }
    const state=(job.state||{}) as State;
    state.step=undefined;state.pick=undefined;
    state.run_token=randomUUID();
    state.lock_pid=lock?(await lock.query("SELECT pg_backend_pid() pid")).rows[0].pid:undefined;
    state.lock_tag=lock?`automation-job:${job.id}:${state.run_token}`:undefined;
    if(lock)await lock.query("SELECT set_config('application_name',$1,false)",[state.lock_tag]);
    const claim=await pool.query(`UPDATE automation_jobs SET status='running',last_run=now(),error=NULL,
      state=$2 WHERE id=$1 AND status NOT IN ('running','awaiting_approval','paused','disabled') AND next_run<=now()
      RETURNING last_run`,[job.id,JSON.stringify(state)]);
    if(!claim.rowCount)return;
    claimed=true;job.state=state as unknown as Record<string,unknown>;
    job.last_run=claim.rows[0].last_run;
    if(job.kind==="entry"&&!state.resume&&!previousLastRun)job.cap=Math.min(300,(await creditLimits()).opening);
    if(job.kind!=="settlement"){
      const limits=await creditLimits();
      job.cap=Math.min(job.cap,job.kind==="closing"?limits.closing:limits.opening);
    }
    const isResume=job.kind!=="settlement"&&(state.resume||job.kind==="entry"||job.status==="failed");
    if(!isResume){
      const caps=await creditLimits();job.cap=job.kind==="closing"?caps.closing:job.kind==="movement"?caps.opening:0;
      job.processed=0;job.credits_used=0;
      state.completed=[];state.usage=undefined;state.cycle=new Date().toISOString();
    }
    state.completed ||= [];state.cycle ||= new Date().toISOString();state.resume=false;
    const usage=state.usage||{spent:job.credits_used,used:null,remaining:null,cache_hits:0};state.usage=usage;
    job.state=state as unknown as Record<string,unknown>;job.status="running";job.error=null;
    state.summary=undefined;
    const ctx:CreditContext={approved:job.cap,usage,transport:async(input,init)=>{
      controller.signal.throwIfAborted();
      return (test?.transport||fetch)(input,{...init,signal:AbortSignal.any([controller.signal,...(init?.signal?[init.signal]:[])])});
    },onProgress:async()=>{controller.signal.throwIfAborted();job.credits_used=usage.spent;await saveJob(job);}};
    await saveJob(job);
    let step=job.kind,pick:StoredBet|undefined;
    try{
      const execute=async()=>{
        if(job.kind==="entry")await entry(job,ctx,state,controller.signal);
        if(job.kind==="closing")await closing(job,ctx,state,controller.signal);
        if(job.kind==="movement")await movement(job,ctx,state,controller.signal);
        if(job.kind==="settlement")await settleNFL(async id=>{controller.signal.throwIfAborted();state.completed!.push(id);},{
          signal:controller.signal,regrade:(state as State&{regrade?:boolean}).regrade===true,
          step:(s,b)=>{step=s;pick=b;state.step=s;state.pick=b?{id:b.id,player_name:b.player_name}:undefined;},
          trace:async(s,detail)=>{state.step=s;state.summary=`${s}: ${detail.status} (${detail.ms}ms)`;Object.assign(state,{source_step:detail});await saveJob(job);},
          progress:async summary=>{
            controller.signal.throwIfAborted();
            state.summary=settlementSummaryText(summary);
            job.processed=summary.graded;
            Object.assign(state,{settlement:summary});
            await saveJob(job);
          },
        });
      };
      await Promise.race([execute(),new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>{const error=new Error("Job exceeded the 15-minute execution limit.");controller.abort(error);reject(error);},JOB_TIMEOUT_MS);
        timer.unref();
      })]);
      job.status="complete";job.failures=0;
      delete (state as State&{regrade?:boolean}).regrade;
      delete (state as State&{last_error?:unknown}).last_error;
      const anchor=runAnchor(job.last_run!);
      job.next_run=job.kind==="entry"?null:job.kind==="settlement"?nextSettlement(anchor):job.kind==="movement"?
        await movementEnabled()?nextInterval(60,anchor):null:nextInterval(5,anchor);
    }catch(e){
      const detail=jobFailure(e,state.step||step,state.pick||pick);
      job.error=failureText(detail);
      Object.assign(state,{last_error:detail});
      logger.error({err:e,job_id:job.id,kind:job.kind,...detail},"Automation job failed");
      if(e instanceof CreditLimitError){
        job.status="awaiting_approval";job.next_run=null;
        if(state.ids)await pool.query("UPDATE bets SET automation_status='awaiting_approval' WHERE id=ANY($1::int[]) AND automation_status='matching'",[state.ids]);
      }else{
        job.failures++;job.status="failed";
        const anchor=runAnchor(job.last_run!);
        job.next_run=job.kind==="entry"&&job.failures>=2?null:job.kind==="settlement"?nextSettlement(anchor):nextInterval(5,anchor);
      }
    }finally{if(timer)clearTimeout(timer);job.credits_used=usage.spent;await saveJob(job);}
  }catch(error){
    const context=job.state as State;
    const detail=jobFailure(error,context.step||"claim, initialize or persist job",context.pick);
    logger.error({err:error,job_id:job.id,...detail},"Automation worker setup/persistence failed");
    if(claimed){
      job.status="failed";job.failures=previousFailures+1;job.error=failureText(detail);
      job.next_run=job.kind==="settlement"?nextSettlement(runAnchor(job.last_run!)):null;
      // This still checks the token; a watchdog's newer state cannot be overwritten.
      await saveJob(job);
    }else throw error;
  }finally{
    if(lock){
      try{if(acquired){await lock.query("SELECT pg_advisory_unlock($1)",[lockKey]);await lock.query("RESET application_name");}lock.removeListener("error",onLockError);lock.release();}
      catch{lock.removeListener("error",onLockError);lock.release(true);}
    }
  }
}
export async function startJobScheduler() {
  await initializeJobs();
  const timer=setInterval(()=>void workerTick().catch(err=>logger.error({err},"Job dispatcher failed")),30000);
  timer.unref();
}
