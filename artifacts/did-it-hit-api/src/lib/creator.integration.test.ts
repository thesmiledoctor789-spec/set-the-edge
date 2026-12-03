import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/dih-db";
import app from "../app";
import { createSession, deleteSession } from "./creator-auth";
import { validateLivePick } from "./creator-entry";
import { metrics } from "./math";
import { gradePlayerProp, gradeGame } from "./settlement";
import { parseCsv, previewImport } from "./csv-import";

const tag=crypto.randomUUID(),uid=`creator-test-${tag}`,email=`${tag}@example.test`;
let creator=0,pick=0,sid="",base="";
const server=app.listen(0);
const ready=new Promise<void>(resolve=>server.once("listening",()=>{base=`http://127.0.0.1:${(server.address() as {port:number}).port}/api/dih`;resolve();}));
const request=(path:string,method="GET",body?:unknown,logged=false)=>fetch(base+path,{method,
  headers:{...(logged?{cookie:`sid=${sid}`}:{ }),...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined});
test("private picks are hidden everywhere, creator owns immutable picks, revocation is immediate",async()=>{
  await ready;
  creator=(await pool.query("INSERT INTO creators(name,slug,creator_access_enabled) VALUES($1,$2,true) RETURNING id",["Fixture creator",tag])).rows[0].id;
  await pool.query("INSERT INTO users(id,email) VALUES($1,$2)",[uid,email]);
  await pool.query("INSERT INTO creator_emails(email,creator_id) VALUES($1,$2)",[email,creator]);
  sid=await createSession({user:{id:uid,email,firstName:"Fixture",lastName:null,profileImageUrl:null},access_token:"unit-fixture",expires_at:Math.floor(Date.now()/1000)+3600});
  pick=(await pool.query(`INSERT INTO bets(creator_id,league,sport_key,season,season_type,week,bet_type,market_key,selection,
    posted_at,commence_time,release_at,entry_origin,units,verified_odds,line_status)
    VALUES($1,'NFL','americanfootball_nfl','2026','regular',10,'player_prop','player_anytime_td','Secret fixture',
    now(),now()+interval '2 hours',now()+interval '1 hour','live',2,120,'found') RETURNING id`,[creator])).rows[0].id;
  for(const path of [`/bets/${pick}`,`/share/bets/${pick}`])assert.equal((await request(path)).status,404);
  assert.equal((await (await request(`/bets?creator_id=${creator}`)).json() as any[]).length,0);
  const profile=await (await request(`/creators/${tag}`)).json() as any;
  assert.equal(profile.metrics.bets,0);assert.equal(profile.bets.length,0);
  const board=await (await request("/leaderboard")).json() as any[];
  assert.equal(board.find((r:any)=>r.creator.id===creator).metrics.bets,0);
  assert.ok(!(await (await request("/creators")).text()).includes(email));
  const own=await (await request("/creator/workspace","GET",undefined,true)).json() as any;
  assert.equal(own.creator.id,creator);assert.equal(own.picks[0].id,pick);
  assert.equal((await request(`/creator/workspace?creator_id=${creator+100000}`,"GET",undefined,true)).status,403);
  for(const method of ["PATCH","DELETE"])assert.equal((await request(`/admin/bets/${pick}`,method,{result:"win",reason:"not authorized"},true)).status,401);
  assert.equal((await request(`/creator/picks/${pick}`,"PATCH",{result:"win"},true)).status,404);
  assert.equal((await request("/creator/profile","PATCH",{creator_id:creator+100000,name:"Wrong"},true)).status,403);
  assert.equal((await request("/creator/profile","PATCH",{name:"New fixture",bio:"cannot edit",verified_submitter:true},true)).status,200);
  const row=(await pool.query("SELECT bio,verified_submitter FROM creators WHERE id=$1",[creator])).rows[0];
  assert.equal(row.bio,"");assert.equal(row.verified_submitter,false);
  await pool.query("UPDATE creators SET creator_access_enabled=false WHERE id=$1",[creator]);
  assert.equal((await request("/creator/profile","PATCH",{name:"Denied"},true)).status,403);
  await pool.query("UPDATE bets SET commence_time=now()-interval '1 minute' WHERE id=$1",[pick]);
  assert.equal((await request(`/bets/${pick}`)).status,200); // defensive kickoff release
  assert.equal((await (await request(`/bets?creator_id=${creator}`)).json() as any[]).length,1);
  assert.equal((await (await request(`/creators/${tag}?history=imported`)).json() as any).metrics.bets,0);
});
test("release, units, official and sized accounting, generic prop and team-total grading",()=>{
  const kickoff=new Date(Date.now()+3600000).toISOString();
  const input={game_id:"fixture",market_key:"player_anytime_td",side:"yes",book:"draftkings",odds_taken:120,units:2,release_at:new Date(kickoff)};
  validateLivePick(input,kickoff);
  assert.throws(()=>validateLivePick({...input,release_at:new Date(+new Date(kickoff)+1)},kickoff),/kickoff/);
  assert.throws(()=>validateLivePick({...input,units:1.11},kickoff),/one decimal/);
  assert.throws(()=>validateLivePick(input,new Date(Date.now()-1).toISOString()),/kicked off/);
  const rows=[{result:"win",verified_odds:150,line_status:"found",units:2},{result:"loss",verified_odds:110,line_status:"found",units:.5}];
  assert.equal(metrics(rows).profit,.5);assert.equal(metrics(rows).sized_profit,2.5);assert.equal(metrics(rows).sized_roi,100);
  assert.equal(gradeGame({market_key:"team_totals",side:"home_under",line_point:24.5},10,24),"win");
  assert.equal(gradePlayerProp({market_key:"player_pass_interceptions",side:"over",line_point:1.5},
    {passing_interceptions:"2"},{offense_snaps:"50",defense_snaps:"0",st_snaps:"0"},true).result,"win");
});
test("backlog CSV supports new columns and scoped season exception",async()=>{
  const text="creator,league,season,week,posted_at,game,player,market,line,side,book,odds_taken,units,result\nNew fixture,NFL,2024,1,2024-09-05T12:00:00Z,BAL @ KC,Travis Kelce,receptions,4.5,over,draftkings,+120,2,win";
  const parsed=parseCsv(text)[0];
  assert.equal(parsed.units,"2");assert.equal(parsed.market_key,"player_receptions");assert.equal(parsed.reference_result,"win");
  assert.equal((await previewImport({file_name:"fixture.csv",csv_text:text})).invalid,1);
  await pool.query("UPDATE creators SET backfill_floor=2024 WHERE id=$1",[creator]);
  assert.equal((await previewImport({file_name:"fixture.csv",csv_text:text})).ready,1);
});
after(async()=>{
  await deleteSession(sid);
  await pool.query("DELETE FROM bet_audit_log WHERE bet_id=$1",[pick]);
  await pool.query("DELETE FROM bets WHERE creator_id=$1",[creator]);
  await pool.query("DELETE FROM creators WHERE id=$1",[creator]);
  await pool.query("DELETE FROM users WHERE id=$1",[uid]);
  await new Promise<void>(resolve=>server.close(()=>resolve()));
  await pool.end();
});
