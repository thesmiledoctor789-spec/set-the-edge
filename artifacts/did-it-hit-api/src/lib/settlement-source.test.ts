import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceRequest, SourceUnavailableError, cachedSource, sourceRows } from "./settlement-source";
import { espnAnytime } from "./espn-settlement";
import type { StoredBet } from "@workspace/dih-db";

test("free feed failures get two retries and become source unavailable",async()=>{
  let attempts=0;
  await assert.rejects(sourceRequest("https://example.test/source.csv",r=>r.text(),{
    backoffMs:0,transport:async()=>{attempts++;throw new Error("network unavailable");},
  }),SourceUnavailableError);
  assert.equal(attempts,3);
});
test("source requests pass a bounded abort signal through body consumption",async()=>{
  let attempts=0;
  await assert.rejects(sourceRequest("https://example.test/stall.csv",r=>r.text(),{
    backoffMs:0,timeoutMs:10,transport:async(_url,init)=>{
      attempts++;
      return new Response(new ReadableStream({start(controller){
        init!.signal!.addEventListener("abort",()=>controller.error(new Error("timeout")));
      }}));
    },
  }),SourceUnavailableError);
  assert.equal(attempts,3);
});
test("ETag revalidation reuses file; filtered CSV retains only requested weeks",async()=>{
  const url=`https://example.test/${crypto.randomUUID()}.csv`;
  let requests=0;
  const transport:typeof fetch=async(_url,init)=>{
    requests++;
    if(requests>1){assert.equal((init?.headers as Record<string,string>)["If-None-Match"],"version1");return new Response(null,{status:304});}
    return new Response('season,week,full_name,notes\n2026,8,Other Player,old week\n2026,9,"St. Brown","long\nnote"\n',{headers:{etag:"version1"}});
  };
  await cachedSource("fixture.csv",url,0,{transport});
  const rows=await sourceRows("fixture.csv",url,r=>r.week==="9",{transport});
  assert.equal(requests,2);assert.equal(rows.length,1);
  assert.equal(rows[0].full_name,"St. Brown");assert.equal(rows[0].notes,"long\nnote");
});
test("ESPN fallback requires a final matching game and never treats absence as DNP",()=>{
  const b={matched_team:"KC",matched_player:"Test Player",market_key:"player_anytime_td"} as StoredBet;
  const game={home_team:"KC",away_team:"DEN",home_score:"7",away_score:"0",espn:"123"};
  const box={
    header:{competitions:[{status:{type:{completed:true}},competitors:[
      {homeAway:"home",score:"7",team:{abbreviation:"KC"}},{homeAway:"away",score:"0",team:{abbreviation:"DEN"}},
    ]}]},
    boxscore:{players:[{team:{abbreviation:"KC"},statistics:[{name:"receiving",labels:["TD"],athletes:[{athlete:{id:"1",displayName:"Test Player"},stats:["1"]}]}]}]},
  };
  assert.equal(espnAnytime(b,game,box)?.result,"win");
  box.header.competitions[0].status.type.completed=false;
  assert.equal(espnAnytime(b,game,box),null);
  box.header.competitions[0].status.type.completed=true;
  assert.equal(espnAnytime({...b,matched_player:"Absent Player"},game,box),null);
});
