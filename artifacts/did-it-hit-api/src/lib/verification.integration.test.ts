import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pool, type StoredBet } from "@workspace/dih-db";
import { rowFromBet } from "./game-matching";
import { lookupRow, closingRow } from "./line-verification";
import type { CacheStore, CreditContext } from "./historical-odds";
import { updatePick } from "./bet-service";
import { metrics } from "./math";

let creatorId:number|null=null;
test("fixture-only historical verification shares event snapshots, preserves hand grades, closes separately and reruns for zero",async()=>{
  const name=`Verification test ${crypto.randomUUID()}`;
  creatorId=(await pool.query("INSERT INTO creators(name,slug) VALUES($1,$2) RETURNING id",[name,`verify-${crypto.randomUUID()}`])).rows[0].id;
  const base=JSON.parse(await readFile(new URL("./fixtures/anytime-td.json",import.meta.url),"utf8"));
  const rows=[];
  for(const player of ["D'Andre Swift","Ceedee Lamb"]){
    const b=(await pool.query<StoredBet>(`INSERT INTO bets(creator_id,league,sport_key,season,season_type,week,posted_at,
      player_name,selection,bet_type,market_key,side,result,reference_result,settlement_source,line_status,
      event_name,commence_time,matched_player,matched_team,import_key,locked)
      VALUES($1,'NFL','americanfootball_nfl','2026','regular',1,'2026-09-13T08:20:00Z',$2,$2,'player_prop','player_anytime_td','yes',
      'win','hit','manual import','pending_lookup','BUF @ KC','2026-09-13T17:00:00Z',$2,'BUF',$3,true) RETURNING *`,
      [creatorId,player,crypto.randomUUID()])).rows[0];
    rows.push(rowFromBet({...b,creator_name:name}));
  }
  const entries=new Map<string,{body:unknown;usage:unknown}>();let calls=0;
  const store:CacheStore={get:async k=>entries.get(k)||null,set:async(k,_p,body,usage)=>{entries.set(k,{body,usage});}};
  const transport:typeof fetch=async url=>{
    calls++;
    const u=new URL(String(url)),isOdds=u.pathname.endsWith("/odds");
    let body;
    if(!isOdds)body={timestamp:base.timestamp,data:[base.data]};
    else if(u.searchParams.get("date")==="2026-09-13T16:55:00Z"){
      body=structuredClone(base);body.timestamp="2026-09-13T16:55:00Z";
      for(const book of body.data.bookmakers)for(const market of book.markets)for(const outcome of market.outcomes)if(outcome.name==="Yes")outcome.price=100;
    }else body=base;
    return new Response(JSON.stringify(body),{headers:{"x-requests-last":isOdds?"10":"1","x-requests-used":String(isOdds?11:1),"x-requests-remaining":"900"}});
  };
  const ctx=(approved:number):CreditContext=>({approved,usage:{spent:0,used:null,remaining:null,cache_hits:0},store,transport});
  const opening=ctx(11);
  for(const row of rows)await lookupRow(row,opening,["draftkings","fanduel"]);
  assert.equal(calls,2);assert.equal(opening.usage.spent,11);assert.equal(opening.usage.cache_hits,2);
  assert.equal(rows[0].verified_odds,150);assert.equal(rows[1].verified_odds,115);
  const beforeClosing=(await pool.query<StoredBet>("SELECT * FROM bets WHERE creator_id=$1 ORDER BY id",[creatorId])).rows;
  assert.ok(beforeClosing.every(b=>b.reference_result==="hit"&&b.result==="win"&&b.settlement_source==="manual import"&&b.closing_odds===null));
  assert.equal(metrics(beforeClosing).priced_bets,2);
  await assert.rejects(()=>updatePick(beforeClosing[0].id,{verified_odds:200,reason:"Should not overwrite verified price"}),/Imported picks/);
  const close=ctx(10);
  for(const row of rows)await closingRow(row,close,["draftkings"]);
  assert.equal(calls,3);assert.equal(close.usage.spent,10);assert.equal(close.usage.cache_hits,1);
  assert.equal(rows[0].closing_odds,100);assert.equal(rows[0].clv_pct,25);
  const rerun=ctx(0);
  for(const row of rows){await lookupRow(row,rerun,["draftkings"]);await closingRow(row,rerun,["draftkings"]);}
  assert.equal(calls,3);assert.equal(rerun.usage.spent,0);
  assert.ok((await pool.query("SELECT reference_result FROM bets WHERE creator_id=$1",[creatorId])).rows.every(b=>b.reference_result==="hit"));
  // An existing market missing only this player must never trigger +1h requests.
  const originalPlayer=rows[0].player;
  await pool.query("UPDATE bets SET matched_player='Absent Player',line_status='pending_lookup',verified_odds=NULL WHERE id=$1",[rows[0].bet_id]);
  rows[0].line_status="pending_lookup";rows[0].verified_odds=null;
  const noPlayer=ctx(0);const before=calls;
  await lookupRow(rows[0],noPlayer,["draftkings"]);
  assert.equal(calls,before);assert.equal(rows[0].line_status,"not_found");
  assert.ok(rows[0].flags.includes("player not offered at post time"));
  // Only a wholly absent market authorizes hourly steps; cached steps are shared.
  await pool.query("UPDATE bets SET matched_player=$2,line_status='pending_lookup' WHERE id=$1",[rows[0].bet_id,originalPlayer]);
  rows[0].line_status="pending_lookup";
  const retryEntries=new Map<string,{body:unknown;usage:unknown}>();const dates:string[]=[];
  const retryStore:CacheStore={get:async k=>retryEntries.get(k)||null,set:async(k,_p,body,usage)=>{retryEntries.set(k,{body,usage});}};
  const retryTransport:typeof fetch=async url=>{
    const u=new URL(String(url)),isOdds=u.pathname.endsWith("/odds"),date=u.searchParams.get("date")!;
    const body=structuredClone(base);
    if(isOdds){
      dates.push(date);body.timestamp=date;
      if(dates.length===1)body.data.bookmakers=[];
    } else body.data=[base.data];
    return new Response(JSON.stringify(body),{headers:{"x-requests-last":isOdds?"10":"1"}});
  };
  const retryCtx:CreditContext={approved:21,usage:{spent:0,used:null,remaining:null,cache_hits:0},store:retryStore,transport:retryTransport};
  await lookupRow(rows[0],retryCtx,["draftkings"]);
  assert.deepEqual(dates,["2026-09-13T08:20:00Z","2026-09-13T09:20:00Z"]);
  assert.equal(retryCtx.usage.spent,21);assert.equal(rows[0].line_status,"found");
  assert.ok(rows[0].flags.includes("line taken 1 hours after post"));
});
after(async()=>{
  if(creatorId){
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN(SELECT id FROM bets WHERE creator_id=$1)",[creatorId]);
    await pool.query("DELETE FROM bets WHERE creator_id=$1",[creatorId]);await pool.query("DELETE FROM creators WHERE id=$1",[creatorId]);
  }
  await pool.end();
});
