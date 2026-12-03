import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSeason, type LeagueConfig } from "./season";
import { profit, metrics, decimalOdds, parlayOdds, parlayResult } from "./math";
const configs:Record<string,LeagueConfig>={
  NFL:{code:"NFL",sport_key:"americanfootball_nfl",earliest_season:"2026",earliest_season_start_date:"2026-09-09",season_start_month:9,season_end_month:2},
  NBA:{code:"NBA",sport_key:"basketball_nba",earliest_season:"2026-27",earliest_season_start_date:"2026-10-20",season_start_month:10,season_end_month:6},
  NHL:{code:"NHL",sport_key:"icehockey_nhl",earliest_season:"2026-27",earliest_season_start_date:"2026-09-29",season_start_month:9,season_end_month:6},
};
function validate(league:string,season:string,date:string,type="regular") {
  return validateSeason({league,season,season_type:type,commence_time:date,posted_at:new Date(+new Date(date)-3600_000)},configs[league]!);
}
test("NBA March 2026 is excluded even when relabeled 2026-27",()=>{
  assert.throws(()=>validate("NBA","2026-27","2026-03-20T00:00:00Z"),/only seasons starting in 2026/);
});
test("NBA and NHL March 2027 belong to 2026-27",()=>{
  for(const league of ["NBA","NHL"]) assert.equal(validate(league,"2026-27","2027-03-20T00:00:00Z").season,"2026-27");
});
test("NFL Jan/Feb 2027 playoffs belong to 2026, not 2027",()=>{
  assert.equal(validate("NFL","2026","2027-02-14T23:00:00Z","postseason").season,"2026");
  assert.throws(()=>validate("NFL","2027","2027-01-17T23:00:00Z","postseason"),/belongs to season 2026/);
});
test("NHL 2025-26 and games before earliest opening dates are excluded",()=>{
  assert.throws(()=>validate("NHL","2025-26","2026-04-20T00:00:00Z","postseason"),/only seasons starting/);
  assert.throws(()=>validate("NBA","2026-27","2026-10-01T00:00:00Z"),/only seasons starting/);
});
test("bad labels, off-season, early posts and contradictory season types rejected",()=>{
  assert.throws(()=>validate("NBA","2026","2027-03-20T00:00:00Z"),/belongs to season/);
  assert.throws(()=>validate("NBA","2026-27","2027-08-20T00:00:00Z"),/outside/);
  assert.throws(()=>validate("NFL","2026","2026-10-20T00:00:00Z","postseason"),/postseason games/);
  assert.throws(()=>validateSeason({league:"NFL",season:"2026",season_type:"regular",posted_at:"2026-10-20T00:00:00Z",commence_time:"2026-10-19T00:00:00Z"},configs.NFL!),/before/);
});
test("verified flat-unit arithmetic excludes pending and unverified market prices",()=>{
  assert.equal(profit("win",150,2),3);
  assert.equal(profit("loss",-110),-1);
  assert.equal(profit("void",150,2),0);
  assert.equal(profit("push",-120),0);
  assert.equal(profit("pending",110),0);
  assert.ok(Math.abs(profit("win",-110)-100/110)<1e-10);
  const m=metrics(["win","loss","void","push","pending"].map(result=>({result,verified_odds:result==="win"?100:-110,line_status:"found"})));
  assert.equal(m.profit,0); assert.equal(m.staked,3); assert.equal(m.hit_rate,50);
  for (const line_status of ["manual","pending_lookup","not_found",undefined]) {
    const unverified=metrics([{result:"win",verified_odds:500,line_status}]);
    assert.equal(unverified.profit,0); assert.equal(unverified.priced_bets,0);
    assert.equal(unverified.staked,0);
  }
});
test("parlay decimal multiplication, dropped push/void legs and result",()=>{
  const legs=[{result:"win",verified_odds:-110},{result:"win",verified_odds:150},{result:"void",verified_odds:200}];
  assert.ok(Math.abs(decimalOdds(parlayOdds(legs))-decimalOdds(-110)*decimalOdds(150))<1e-10);
  assert.equal(parlayResult(legs),"win");
  assert.equal(parlayResult([...legs,{result:"loss",verified_odds:-110}]),"loss");
  assert.equal(parlayResult([{result:"push",verified_odds:-110},{result:"void",verified_odds:150}]),"push");
  assert.equal(parlayResult([{result:"void",verified_odds:-110}]),"void");
});
