import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { candidates, easternKickoff, matchGame, NFL_TEAMS, normalizePlayer, type Game } from "./nfl-adapter";
import { cachedRequest, parsePrices, preferredPrice, type CacheStore, type CreditContext, type OddsEvent, type Snapshot } from "./historical-odds";
import { metrics, trend } from "./math";
import { resolveAlias } from "./player-alias";
import { providerDate, eventsPath, adminExcluded } from "./game-matching";

test("explicit admin no-bet exclusions survive free matching without treating all warnings as exclusions",()=>{
  assert.equal(adminExcluded(["admin excluded: not offered at post time","player not found in weekly roster"]),true);
  assert.equal(adminExcluded(["player not offered at post time"]),false);
  assert.equal(adminExcluded(["game started before post"]),false);
});

test("historical timestamp uses canonical whole-second UTC and never rounds forward",()=>{
  assert.equal(providerDate("2026-09-13T08:20:00.999Z"),"2026-09-13T08:20:00Z");
  assert.equal(eventsPath("2026-09-13T08:20:00.000Z"),eventsPath("2026-09-13T08:20:00Z"));
});

test("confirmed aliases resolve stable identity across trades without choosing a same-name player",()=>{
  const roster=[
    {season:"2026",week:"1",gsis_id:"receiver",full_name:"DeVonta Smith",team:"PHI",position:"WR"},
    {season:"2026",week:"1",gsis_id:"defender",full_name:"Devonta Smith",team:"CAR",position:"DB"},
    {season:"2026",week:"2",gsis_id:"receiver",full_name:"DeVonta Smith",team:"BUF",position:"WR"},
  ];
  assert.equal(resolveAlias({player_id:"receiver"},"2026",1,roster)?.team,"PHI");
  assert.equal(resolveAlias({player_id:"receiver"},"2026",2,roster)?.team,"BUF");
  assert.equal(resolveAlias({player_id:"receiver"},"2026",3,roster),undefined);
});

test("credit cap pauses before transmission and resume retains cumulative spend and cache",async()=>{
  const entries=new Map<string,{body:unknown;usage:unknown}>();
  const store:CacheStore={get:async k=>entries.get(k)||null,set:async(k,_p,body,usage)=>{entries.set(k,{body,usage});}};
  let calls=0;
  const transport:typeof fetch=async()=>{calls++;return new Response('{"ok":true}',{headers:{"x-requests-last":"10"}});};
  const ctx:CreditContext={approved:10,usage:{spent:0,used:null,remaining:null,cache_hits:0},store,transport};
  await cachedRequest("/first",10,ctx);
  await assert.rejects(()=>cachedRequest("/second",10,ctx),/cap reached/);
  assert.equal(calls,1);assert.equal(ctx.usage.spent,10);
  await cachedRequest("/first",10,ctx);
  assert.equal(calls,1);assert.equal(ctx.usage.spent,10);
  ctx.approved=20;
  await cachedRequest("/second",10,ctx);
  assert.equal(calls,2);assert.equal(ctx.usage.spent,20);
});

test("player normalization handles punctuation, accents, suffixes and mixed case",()=>{
  for(const [a,b] of [
    ["D'Andre Swift","D’Andre Swift"],["Amon-Ra St. Brown","Amonra St Brown"],
    ["Kenneth Walker III","Kenneth Walker"],["Deebo Samuel Sr.","Deebo Samuel"],
    ["Ceedee Lamb","CeeDee Lamb"],["A.J. Barner","AJ Barner"],["DJ Moore","D.J. Moore"],
    ["Odell Beckham Jr.","Odell Beckham"],["José Player IV","Jose Player"],
  ])assert.equal(normalizePlayer(a),normalizePlayer(b));
  assert.equal(Object.keys(NFL_TEAMS).length,32);
});
test("weekly roster uses the team's trade week, exact before fuzzy, and flags ambiguous candidates",()=>{
  const roster=[
    {season:"2026",week:"3",team:"NYJ",full_name:"Trade Player",position:"WR"},
    {season:"2026",week:"4",team:"BUF",full_name:"Trade Player",position:"WR"},
    {season:"2025",week:"4",team:"KC",full_name:"Trade Player",position:"WR"},
    {season:"2026",week:"4",team:"SEA",full_name:"Trade Players",position:"WR"},
  ];
  assert.equal(candidates("Trade Player","2026",3,roster)[0].team,"NYJ");
  assert.equal(candidates("Trade Player","2026",4,roster)[0].team,"BUF");
  assert.equal(candidates("Trade Player","2026",4,roster).length,1);
  assert.ok(candidates("Trade Playe","2026",4,roster)[0].score>=.85);
  const same=[{...roster[1],position:"DB",team:"KC"},roster[1]];
  assert.equal(candidates("Trade Player","2026",4,same)[0].team,"BUF");
  assert.equal(candidates("Trade Player","2026",4,same).length,2);
});
test("Eastern kickoff respects DST; prior starts excluded and byes flagged",()=>{
  assert.equal(easternKickoff("2026-09-13","13:00"),"2026-09-13T17:00:00.000Z");
  assert.equal(easternKickoff("2026-12-13","13:00"),"2026-12-13T18:00:00.000Z");
  assert.equal(easternKickoff("2026-10-11","09:30"),"2026-10-11T13:30:00.000Z");
  const games:Game[]=[{id:"2026_01_BUF_KC",season:"2026",week:1,type:"regular",away:"BUF",home:"KC",kickoff:"2026-09-10T00:00:00Z"}];
  const late=matchGame("BUF",1,"regular","2026-09-13T08:20:00Z",games);
  assert.equal(late.excluded,true);assert.deepEqual(late.flags,["game started before post"]);
  assert.deepEqual(matchGame("BUF",2,"regular","2026-09-13T08:20:00Z",games).flags,["no game this week"]);
  assert.equal(matchGame("BUF",1,"regular","2026-09-09T08:20:00Z",games).excluded,false);
  assert.equal(matchGame("BUF",1,"postseason","2026-09-09T08:20:00Z",games).game,null);
});
test("saved odds fixture parses Yes only and obeys preferred book ordering",async()=>{
  const fixture=JSON.parse(await readFile(new URL("./fixtures/anytime-td.json",import.meta.url),"utf8")) as Snapshot<OddsEvent>;
  const parsed=parsePrices(fixture.data,"D'Andre Swift");
  assert.equal(parsed.marketPresent,true);assert.equal(parsed.prices.length,2);
  assert.equal(preferredPrice(parsed.prices,["draftkings","fanduel"])?.odds,150);
  assert.equal(parsePrices(fixture.data,"Ceedee Lamb").prices[0].odds,110);
  assert.equal(parsePrices(fixture.data,"Not Listed").prices.length,0);
  assert.equal(parsePrices({...fixture.data,bookmakers:[]},"Not Listed").marketPresent,false);
});
test("cache hit uses zero credits, shares requests, and enforces approval before transport",async()=>{
  const entries=new Map<string,{body:unknown;usage:unknown}>();let calls=0;
  const store:CacheStore={get:async k=>entries.get(k)||null,set:async(k,_path,body,usage)=>{entries.set(k,{body,usage});}};
  const transport:typeof fetch=async()=>{
    calls++;return new Response(JSON.stringify({timestamp:"2026-09-13T08:20:00Z",data:[]}),{headers:{"x-requests-last":"10","x-requests-used":"42","x-requests-remaining":"958"}});
  };
  const context=(approved:number):CreditContext=>({approved,usage:{spent:0,used:null,remaining:null,cache_hits:0}});
  const path="/v4/historical/sports/americanfootball_nfl/events/fixture/odds?date=fixture";
  const first=context(10);await cachedRequest(path,10,first,store,transport);
  assert.equal(first.usage.spent,10);assert.equal(first.usage.used,42);assert.equal(first.usage.remaining,958);
  const rerun=context(0);await cachedRequest(path,10,rerun,store,transport);
  await cachedRequest(path,10,rerun,store,transport);
  assert.equal(calls,1);assert.equal(rerun.usage.spent,0);assert.equal(rerun.usage.cache_hits,2);
  await assert.rejects(()=>cachedRequest(path+"other",10,context(0),store,transport),/Credit cap/);assert.equal(calls,1);
  const failed:typeof fetch=async()=>{calls++;return new Response('{"message":"not available"}',{status:404,headers:{"x-requests-last":"0"}});};
  const firstFailure=context(10);await assert.rejects(()=>cachedRequest(path+"failed",10,firstFailure,store,failed),/HTTP 404/);
  const cachedFailure=context(0);await assert.rejects(()=>cachedRequest(path+"failed",10,cachedFailure,store,failed),/Cached/);
  assert.equal(calls,2);assert.equal(cachedFailure.usage.spent,0);
  const uncertain:typeof fetch=async()=>{calls++;throw new Error("fixture timeout");};
  await assert.rejects(()=>cachedRequest(path+"timeout",10,context(10),store,uncertain),/transport failed/);
  await assert.rejects(()=>cachedRequest(path+"timeout",10,context(0),store,uncertain),/Cached/);
  assert.equal(calls,3,"Uncertain transport must never be retried and charged twice.");
});
test("excluded hand grades stay visible in source but count in no record or money metrics",()=>{
  const source=[{result:"win",verified_odds:150,line_status:"found",record_excluded:true,posted_at:"2026-09-13T00:00:00Z"}];
  const m=metrics(source);
  assert.equal(source.length,1);assert.equal(m.bets,0);assert.equal(m.wins,0);assert.equal(m.profit,0);assert.equal(m.priced_bets,0);
  assert.equal(trend(source).length,0);
});
