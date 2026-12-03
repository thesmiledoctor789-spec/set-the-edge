import { after, test } from "node:test";
import assert from "node:assert/strict";
import { pool, type StoredBet, type AutomationJob } from "@workspace/dih-db";
import { emptyReport, rowFromBet } from "./game-matching";
import { workerTick } from "./jobs-worker";
import { approveJob } from "./jobs-store";
import { applyGrade, reviewSettlement } from "./settlement";
import { enqueueEntry } from "./entry-queue";

let creatorId:number|undefined;
const jobs:number[]=[];const cachePaths:string[]=[];
const fixture=crypto.randomUUID();
test("durable automatic entry, shared closing cap/resume and reviewed mismatches never overwrite references",async()=>{
  creatorId=(await pool.query("INSERT INTO creators(name,slug) VALUES($1,$2) RETURNING id",[`Automation fixture ${fixture}`,`auto-${fixture}`])).rows[0].id;
  const eventId=`fixture-${fixture}`,post=`2026-09-13T07:13:${String(Math.floor(Math.random()*50)).padStart(2,"0")}.000Z`;
  const picks:StoredBet[]=[];
  for(const player of ["Travis Kelce","Patrick Mahomes"]){
    picks.push((await pool.query<StoredBet>(`INSERT INTO bets(creator_id,league,sport_key,season,season_type,week,posted_at,
      commence_time,event_name,player_name,matched_player,matched_team,selection,bet_type,market_key,side,line_status,result,
      reference_result,settlement_source,automation_status,import_key)
      VALUES($1,'NFL','americanfootball_nfl','2026','regular',1,$2,'2026-09-13T17:00Z','DEN @ KC',$3,$3,'KC',$3,
      'player_prop','player_anytime_td','yes','pending_lookup','win','hit','manual import','matching',$4) RETURNING *`,
      [creatorId,post,player,crypto.randomUUID()])).rows[0]);
  }
  // Crash-safe entry queue is committed alongside the picks; the report fixture isolates free source I/O.
  const client=await pool.connect();
  try{await enqueueEntry(client,picks.map(b=>b.id));}finally{client.release();}
  const report=emptyReport();report.rows=picks.map(b=>rowFromBet({...b,creator_name:"Fixture"}));report.status="ready";
  const entry=(await pool.query<AutomationJob>(`UPDATE automation_jobs SET state=$2 WHERE key LIKE $1 RETURNING *`,
    [`entry:${picks[0].id}:%`,JSON.stringify({ids:picks.map(b=>b.id),completed:[],report})])).rows[0];
  jobs.push(entry.id);
  let calls=0;
  const event={id:eventId,home_team:"Kansas City Chiefs",away_team:"Denver Broncos",commence_time:"2026-09-13T17:00:00Z",
    bookmakers:[{key:"draftkings",title:"DraftKings",markets:[{key:"player_anytime_td",outcomes:picks.map(b=>({name:"Yes",description:b.player_name!,price:200}))}]}]};
  const transport:typeof fetch=async input=>{
    calls++;
    const url=new URL(String(input)),isOdds=url.pathname.endsWith("/odds"),date=url.searchParams.get("date")!;
    // Track credential-FREE cache paths for fixture-only cleanup.
    url.searchParams.delete("apiKey");cachePaths.push(url.pathname+"?"+url.searchParams.toString());
    return new Response(JSON.stringify({timestamp:date,data:isOdds?event:[event]}),{headers:{"x-requests-last":isOdds?"10":"1"}});
  };
  await workerTick({jobId:entry.id,transport});
  let saved=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[entry.id])).rows[0];
  assert.equal(saved.status,"complete");assert.equal(saved.credits_used,11);assert.equal(calls,2);assert.equal(saved.processed,2);
  const verified=(await pool.query<StoredBet>("SELECT * FROM bets WHERE creator_id=$1 ORDER BY id",[creatorId])).rows;
  assert.ok(verified.every(b=>b.line_status==="found"&&b.automation_status==="verified"&&b.result==="win"&&b.reference_result==="hit"));
  const closing=(await pool.query<AutomationJob>(`INSERT INTO automation_jobs(key,kind,cap,state)
    VALUES($1,'closing',5,$2) RETURNING *`,[`fixture:${fixture}`,JSON.stringify({ids:picks.map(b=>b.id),completed:[],resume:true})])).rows[0];
  jobs.push(closing.id);
  await workerTick({jobId:closing.id,transport});
  saved=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[closing.id])).rows[0];
  assert.equal(saved.status,"awaiting_approval");assert.equal(saved.credits_used,0);assert.equal(calls,2);
  await approveJob(closing.id,10);
  await workerTick({jobId:closing.id,transport});
  saved=(await pool.query<AutomationJob>("SELECT * FROM automation_jobs WHERE id=$1",[closing.id])).rows[0];
  assert.equal(saved.status,"complete");assert.equal(saved.credits_used,10);assert.equal(calls,3);assert.equal(saved.processed,2);
  const closed=(await pool.query<StoredBet>("SELECT * FROM bets WHERE creator_id=$1 ORDER BY id",[creatorId])).rows;
  assert.ok(closed.every(b=>b.closing_odds===200&&b.clv_pct===0));
  await applyGrade(closed[0],"loss",{source:"fixture",rule:"test disagreement"});
  let b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1",[closed[0].id])).rows[0];
  assert.equal(b.result,"win");assert.equal(b.reference_result,"hit");assert.equal(b.automatic_result,"loss");assert.equal(b.settlement_review_status,"mismatch");
  await reviewSettlement(b.id,"win","Fixture: keep reviewed hand grade");
  await applyGrade(b,"loss",{source:"fixture",rule:"unchanged automatic result"});
  b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1",[b.id])).rows[0];
  assert.equal(b.result,"win");assert.equal(b.reference_result,"hit");assert.equal(b.settlement_review_status,"resolved");
});
after(async()=>{
  await pool.query("DELETE FROM automation_jobs WHERE id=ANY($1::int[])",[jobs]);
  if(creatorId){
    await pool.query("DELETE FROM automation_jobs WHERE kind='entry' AND EXISTS (SELECT 1 FROM bets WHERE creator_id=$1 AND (state->'ids') @> to_jsonb(ARRAY[bets.id]))",[creatorId]);
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE creator_id=$1)",[creatorId]);
    await pool.query("DELETE FROM bets WHERE creator_id=$1",[creatorId]);
    await pool.query("DELETE FROM creators WHERE id=$1",[creatorId]);
  }
  // Do not delete shared real cache paths: only fixture odds records contain our unique event id.
  await pool.query("DELETE FROM odds_cache WHERE endpoint LIKE $1",[`%fixture-${fixture}%`]);
  for(const path of cachePaths.filter(p=>!p.includes("/odds")))await pool.query("DELETE FROM odds_cache WHERE endpoint=$1 AND raw_json::text LIKE $2",[path,`%fixture-${fixture}%`]);
  await pool.end();
});
