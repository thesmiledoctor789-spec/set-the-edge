import type { PoolClient } from "@workspace/dih-db";

/** Enqueue in the SAME transaction as saving picks: a crash cannot lose work. */
export async function enqueueEntry(client:PoolClient, ids:number[]) {
  if(!ids.length)return;
  await client.query(`UPDATE bets SET automation_status='matching',line_status='pending_lookup',
    verified_odds=NULL,verified_book=NULL,verified_snapshot_time=NULL
    WHERE id=ANY($1::int[]) AND NOT is_demo AND NOT is_parlay`,[ids]);
  await client.query(`UPDATE bets SET automation_status='matching',line_status='pending_lookup',verified_odds=NULL
    WHERE id IN (SELECT parent_bet_id FROM bets WHERE id=ANY($1::int[]))`,[ids]);
  await client.query(`INSERT INTO automation_jobs(key,kind,cap,state)
    VALUES($1,'entry',300,$2)`,[`entry:${ids[0]}:${crypto.randomUUID()}`,JSON.stringify({ids,completed:[]})]);
}
