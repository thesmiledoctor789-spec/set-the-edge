import test from "node:test";
import assert from "node:assert/strict";
import type { StoredBet } from "@workspace/dih-db";
import { settleNFL, settlementSummaryText, type SettlementDependencies } from "./settlement";
import { SourceNotPublishedError } from "./nfl-adapter";
import { failureText, jobFailure, runAnchor } from "./job-errors";
import { nextInterval, nextSettlement } from "./job-schedule";

function pick(id:number,week:number):StoredBet {
  return {id,season:"2026",season_type:"regular",week,schedule_game_id:`game${week}`,
    player_name:"Test Receiver",matched_player:"Test Receiver",matched_team:"KC",
    market_key:"player_anytime_td",result:"pending"} as StoredBet;
}
function fixtures(bets:StoredBet[]):SettlementDependencies {
  return {
    loadBets:async()=>bets,
    loadSchedule:async()=>[7,8,9].map(week=>({
      game_id:`game${week}`,season:"2026",game_type:"REG",week:String(week),
      home_team:"KC",away_team:"DEN",home_score:week===9?"":"24",away_score:week===9?"":"20",
    })),
    loadSeason:async()=>({
      roster:[7,8].map(week=>({season:"2026",week:String(week),team:"KC",full_name:"Test Receiver",gsis_id:"gsis1",pfr_id:"pfr1"})),
      stats:["KC","DEN"].map(team=>({game_id:"game7",season:"2026",team,player_id:team==="KC"?"gsis1":"other",
        rushing_tds:"0",receiving_tds:"1",special_teams_tds:"0",fumble_recovery_tds:"0"})),
      snaps:["KC","DEN"].flatMap(team=>Array.from({length:11},(_,i)=>({
        game_id:"game7",season:"2026",team,pfr_player_id:team==="KC"&&i===0?"pfr1":`${team}${i}`,
        offense_snaps:"20",defense_snaps:"0",st_snaps:"0",
      }))),
    }),
    apply:async()=>"graded",
    parlays:async()=>{},
  };
}
test("unpublished Week 8 does not block Week 7; nonfinal MNF remains pending",async()=>{
  const deps=fixtures([pick(8,8),pick(7,7),pick(9,9)]);
  const graded:number[]=[];
  const result=await settleNFL(async id=>{graded.push(id);},deps);
  assert.deepEqual(graded,[7]);
  assert.equal(result.graded,1);
  assert.equal(result.waiting_stats,1);
  assert.equal(result.waiting_final,1);
  assert.equal(result.errors.length,0);
  assert.match(settlementSummaryText(result),/^Success: 1 graded, 1 waiting for stats, 1 waiting for final games/);
});
test("future pending game cannot grade even if a source contains scores",async()=>{
  const b={...pick(10,7),commence_time:new Date("2080-11-02T01:15:00Z")};
  const deps=fixtures([b]);
  deps.apply=async()=>{throw new Error("Future game must not be graded");};
  const result=await settleNFL(async()=>{},deps);
  assert.equal(result.waiting_final,1);
  assert.equal(result.graded,0);
});
test("missing release is waiting, not failure; transport crashes retain context and continue other picks",async()=>{
  const absent=fixtures([pick(1,7)]);
  absent.loadSeason=async()=>{throw new SourceNotPublishedError("Weekly stats not published");};
  const waiting=await settleNFL(async()=>{},absent);
  assert.equal(waiting.waiting_stats,1);
  assert.equal(waiting.errors.length,0);

  const deps=fixtures([pick(2,7),pick(3,7)]);
  deps.apply=async b=>{if(b.id===2)throw new Error("database write fixture");return "graded";};
  const processed:number[]=[];
  await assert.rejects(settleNFL(async id=>{processed.push(id);},deps),error=>{
    assert.ok(error instanceof AggregateError);
    assert.match(error.message,/apply grade and audit · Pick 2 \(Test Receiver\): database write fixture/);
    assert.match(error.message,/job-reliability.test.ts/);
    return true;
  });
  assert.deepEqual(processed,[3]);
});
test("unknown thrown values always have a useful message and stack",()=>{
  for(const value of [null,undefined,"HTTP unavailable",{message:"object failure"}]){
    const failure=jobFailure(value,"load weekly stats",{id:173,player_name:"Rashee Rice"});
    assert.ok(failure.message.length>0);
    assert.ok(failure.stack.includes(failure.message));
    assert.match(failureText(failure),/load weekly stats · Pick 173 \(Rashee Rice\)/);
  }
});
test("Nov 1 fall-back schedules strictly after both UTC occurrences of 1:55am Central",()=>{
  for(const instant of ["2026-11-01T06:55:00Z","2026-11-01T07:55:00Z"]){
    const last=new Date(instant);
    const next=nextInterval(5,last);
    assert.ok(+next>+last);
    assert.equal(nextSettlement(last).toISOString(),"2026-11-01T15:00:00.000Z");
  }
  assert.equal(nextInterval(5,new Date("2026-11-01T06:55:00Z")).toISOString(),"2026-11-01T07:00:00.000Z");
  assert.equal(nextInterval(5,new Date("2026-11-01T07:55:00Z")).toISOString(),"2026-11-01T08:00:00.000Z");
  const last=new Date("2026-11-02T04:51:00Z");
  const behind=new Date("2026-11-02T04:49:00Z");
  assert.equal(nextInterval(5,runAnchor(last,behind)).toISOString(),"2026-11-02T04:55:00.000Z");
});
