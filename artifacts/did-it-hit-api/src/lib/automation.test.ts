import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeAnytime, gradeGame, referenceGrade } from "./settlement";
import { nextSettlement, nextInterval } from "./job-schedule";
import { recentPost, eventOddsPath } from "./automatic-odds";
import { espnSeason } from "./league-schedule";
import { cachedRequest, CreditLimitError, type CacheStore, type CreditContext } from "./historical-odds";

const snaps={offense_snaps:"25",defense_snaps:"0",st_snaps:"0"};
const zero={rushing_tds:"0",receiving_tds:"0",special_teams_tds:"0",fumble_recovery_tds:"0",passing_tds:"4"};
test("NFL anytime TD includes all four required categories, never passing TDs",()=>{
  assert.equal(gradeAnytime(zero,snaps,true).result,"loss");
  for(const key of ["rushing_tds","receiving_tds","special_teams_tds","fumble_recovery_tds"])
    assert.equal(gradeAnytime({...zero,[key]:"1"},snaps,true).result,"win");
  assert.equal(referenceGrade("hit"),"win");assert.equal(referenceGrade("miss"),"loss");
});
test("no snaps void requires coverage; missing stats with snaps and inconsistent TD evidence never grade",()=>{
  assert.equal(gradeAnytime(undefined,undefined,false).result,null);
  assert.equal(gradeAnytime(undefined,undefined,true).result,"void");
  assert.equal(gradeAnytime(undefined,snaps,true).result,null);
  assert.equal(gradeAnytime({...zero,rushing_tds:""},snaps,true).result,null);
  assert.equal(gradeAnytime({...zero,receiving_tds:"1"},undefined,true).result,null);
  assert.equal(gradeAnytime(zero,{...snaps,offense_snaps:"0",st_snaps:"1"},true).result,"loss");
});
test("NFL final game moneyline, spread and totals account for pushes and side",()=>{
  assert.equal(gradeGame({market_key:"h2h",side:"home",line_point:null},20,23),"win");
  assert.equal(gradeGame({market_key:"spreads",side:"home",line_point:-3},20,23),"push");
  assert.equal(gradeGame({market_key:"totals",side:"under",line_point:44},20,23),"win");
});
test("settlement schedule honors Central DST and extra Tuesday 6am",()=>{
  assert.equal(nextSettlement(new Date("2026-10-26T15:00:00Z")).toISOString(),"2026-10-27T11:00:00.000Z");
  assert.equal(nextSettlement(new Date("2026-10-27T11:01:00Z")).toISOString(),"2026-10-27T14:00:00.000Z");
  assert.equal(nextSettlement(new Date("2026-11-02T16:00:00Z")).toISOString(),"2026-11-03T12:00:00.000Z");
  assert.equal(nextInterval(5,new Date("2026-10-26T15:02:00Z")).toISOString(),"2026-10-26T15:05:00.000Z");
});
test("live threshold and authoritative cross-year season labels",()=>{
  const now=Date.parse("2026-10-26T15:00Z");
  assert.equal(recentPost(new Date(now-600000),now),true);
  assert.equal(recentPost(new Date(now-600001),now),false);
  assert.equal(recentPost(new Date(now+1),now),false);
  assert.equal(espnSeason("NBA",2026),"2025-26");
  assert.equal(espnSeason("NHL",2027),"2026-27");
  assert.equal(espnSeason("NFL",2026),"2026");
  assert.match(eventOddsPath("basketball_nba","game",["totals","h2h"],"2026-10-26T15:00:00.666Z"),/15%3A00%3A00Z/);
});
test("live snapshots share within a refresh but new hourly windows re-fetch; hard cap pauses before sending",async()=>{
  const entries=new Map<string,{body:unknown;usage:unknown}>();
  const store:CacheStore={get:async k=>entries.get(k)||null,set:async(k,_p,body,usage)=>{entries.set(k,{body,usage});}};
  let calls=0;
  const ctx:CreditContext={approved:1,usage:{spent:0,used:null,remaining:null,cache_hits:0},store,
    transport:async()=>{calls++;return new Response('{"id":"game"}',{headers:{"x-requests-last":"1"}});},cacheNamespace:"hour1"};
  await cachedRequest("/v4/sports/americanfootball_nfl/events?dateFormat=iso",1,ctx);
  await cachedRequest("/v4/sports/americanfootball_nfl/events?dateFormat=iso",1,ctx);
  assert.equal(calls,1);assert.equal(ctx.usage.spent,1);
  ctx.cacheNamespace="hour2";
  await assert.rejects(()=>cachedRequest("/v4/sports/americanfootball_nfl/events?dateFormat=iso",1,ctx),CreditLimitError);
  assert.equal(calls,1);
});
