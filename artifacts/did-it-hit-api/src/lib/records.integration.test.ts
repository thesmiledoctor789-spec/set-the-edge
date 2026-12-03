import { after, test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/dih-db";
import type { BetInput } from "@workspace/dih-api-zod";
import { createPick, updatePick, deletePick } from "./bet-service";
import { betDetail, filteredBets } from "./records";

let creatorId:number;
const base:Omit<BetInput,"creator_id">={
  league:"NFL",season:"2026",season_type:"regular",event_name:"Integration test matchup",
  commence_time:"2026-10-01T20:00:00Z",posted_at:"2026-10-01T12:00:00Z",
  bet_type:"spread",market_key:"spreads",selection:"Test -3.5",line_point:-3.5,verified_odds:-110,
};
test("database: transactional entry, locked edits, grading, parlay legs, filters and retained audit",async ()=>{
  creatorId=(await pool.query("INSERT INTO creators(name,slug) VALUES($1,$2) RETURNING id",["Integration temporary creator",`integration-${Date.now()}`])).rows[0].id;
  const input={...base,creator_id:creatorId};
  await assert.rejects(()=>createPick({...input,league:"NBA",season:"2026-27",commence_time:"2026-03-20T20:00:00Z",posted_at:"2026-03-20T12:00:00Z"}),/only seasons starting/);
  const id=await createPick(input);
  assert.equal((await betDetail(id)).bet.line_status,"pending_lookup");
  assert.equal((await betDetail(id)).bet.automation_status,"matching");
  await assert.rejects(()=>updatePick(id,{notes:"Locked edit without reason"}),/public reason/);
  await assert.rejects(()=>updatePick(id,{league:"NBA",season:"2026-27",commence_time:"2026-03-20T20:00:00Z",posted_at:"2026-03-20T12:00:00Z",reason:"Test bypass attempt"}),/only seasons starting/);
  await updatePick(id,{result:"win",reason:"Integration test grade"});
  const receipt=await betDetail(id);
  assert.equal(receipt.bet.profit,null,"An unverified new pick must not contribute monetary returns.");
  assert.ok(receipt.audit.some(a=>a.field==="result"&&a.reason==="Integration test grade"));
  await deletePick(id,"Integration removal test");
  assert.ok((await betDetail(id)).bet.deleted_at);
  assert.ok(!(await filteredBets({creator_id:creatorId})).some(b=>b.id===id));
  const leg1={...base,result:"pending" as const};
  const leg2={...base,league:"NBA" as const,season:"2026-27",commence_time:"2026-10-21T20:00:00Z",verified_odds:150};
  const before=(await pool.query("SELECT count(*)::int AS n FROM bets WHERE creator_id=$1",[creatorId])).rows[0].n;
  await assert.rejects(()=>createPick({...input,bet_type:"parlay",legs:[leg1,{...leg2,commence_time:"2026-03-21T20:00:00Z"}]}));
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM bets WHERE creator_id=$1",[creatorId])).rows[0].n,before);
  const parlay=await createPick({...input,bet_type:"parlay",legs:[leg1,leg2]});
  let detail=await betDetail(parlay);
  assert.equal(detail.legs.length,2);
  // Simulate independently verified fixture prices, not manual overrides.
  for(const leg of detail.legs)await pool.query("UPDATE bets SET verified_odds=$2,line_status='found',automation_status='verified' WHERE id=$1",
    [leg.id,leg.league==="NBA"?150:-110]);
  await pool.query("UPDATE bets SET line_status='found' WHERE id=$1",[parlay]);
  const nbaMatch=await filteredBets({creator_id:creatorId,league:"NBA",season:"2026-27",season_type:"regular"});
  assert.equal(nbaMatch.length,1);
  assert.equal(nbaMatch[0]!.id,parlay);
  await assert.rejects(()=>updatePick(detail.legs[0]!.id,{season:"2025",reason:"Try season bypass"}),/belongs to season/);
  await updatePick(detail.legs[0]!.id,{result:"push",reason:"Integration leg pushes"});
  await updatePick(detail.legs[1]!.id,{result:"win",reason:"Integration leg wins"});
  detail=await betDetail(parlay);
  assert.equal(detail.bet.result,"win");assert.equal(detail.bet.verified_odds,150);
  assert.equal(detail.bet.profit,1.5);
  assert.ok(detail.audit.some(a=>a.changed_by==="system"&&a.field==="verified_odds"));
  await deletePick(parlay,"Integration parlay removal");
});
after(async ()=>{
  if (creatorId) {
    await pool.query("DELETE FROM automation_jobs WHERE kind='entry' AND EXISTS (SELECT 1 FROM bets WHERE creator_id=$1 AND (state->'ids') @> to_jsonb(ARRAY[bets.id]))",[creatorId]);
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE creator_id=$1)",[creatorId]);
    await pool.query("DELETE FROM bets WHERE creator_id=$1",[creatorId]);
    await pool.query("DELETE FROM creators WHERE id=$1",[creatorId]);
  }
  await pool.end();
});
