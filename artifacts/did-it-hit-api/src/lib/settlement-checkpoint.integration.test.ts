import { test, after } from "node:test";
import assert from "node:assert/strict";
import { pool, type StoredBet } from "@workspace/dih-db";
import { settleNFL } from "./settlement";

let creator:number|undefined;
test("50-pick checkpoint survives interruption and pending-only resume grades the rest",async()=>{
  const tag=crypto.randomUUID();
  creator=(await pool.query("INSERT INTO creators(name,slug) VALUES($1,$2) RETURNING id",["Settlement checkpoint fixture",tag])).rows[0].id;
  const bets=(await pool.query<StoredBet>(`INSERT INTO bets(creator_id,league,sport_key,season,season_type,week,posted_at,
    commence_time,event_name,selection,bet_type,market_key,side,line_status,result,schedule_game_id)
    SELECT $1,'NFL','americanfootball_nfl','2026','regular',1,'2026-09-12T12:00Z',
      '2026-09-13T17:00Z','DEN @ KC','KC Moneyline','game_line','h2h','home','pending_lookup','pending','fixture-game'
      FROM generate_series(1,51) RETURNING *`,[creator])).rows;
  const loadSchedule=async()=>[{game_id:"fixture-game",season:"2026",game_type:"REG",home_team:"KC",away_team:"DEN",home_score:"24",away_score:"20"}];
  await assert.rejects(settleNFL(async()=>{},{
    loadBets:async()=>bets,loadSchedule,parlays:async()=>{},
    progress:async s=>{if(s.graded===50)throw new Error("fixture interrupted after checkpoint");},
  }),/fixture interrupted/);
  const pending=(await pool.query<StoredBet>("SELECT * FROM bets WHERE creator_id=$1 AND result='pending'",[creator])).rows;
  assert.equal(pending.length,1);
  const result=await settleNFL(async()=>{},{loadBets:async()=>pending,loadSchedule,parlays:async()=>{}});
  assert.equal(result.graded,1);
  assert.equal((await pool.query("SELECT count(*)::int n FROM bets WHERE creator_id=$1 AND result='win'",[creator])).rows[0].n,51);
});
after(async()=>{
  if(creator){
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE creator_id=$1)",[creator]);
    await pool.query("DELETE FROM bets WHERE creator_id=$1",[creator]);
    await pool.query("DELETE FROM creators WHERE id=$1",[creator]);
  }
  await pool.end();
});
