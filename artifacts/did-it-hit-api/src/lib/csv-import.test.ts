import { after, test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "@workspace/dih-db";
import { parseCsv, csvColumns, previewImport, commitImport } from "./csv-import";
import { betDetail, filteredBets } from "./records";
import { metrics, trend } from "./math";
import { updatePick } from "./bet-service";

const name=`Import verification ${Date.now()}`;
const line=(player:string,result="hit",date="2026-09-13T04:20:00-04:00",season="2026")=>
  [name,"NFL",season,"regular","1",date,player,"player_prop","player_anytime_td","yes",result].join(",");
const csv=(...rows:string[])=>csvColumns.join(",")+"\r\n"+rows.join("\r\n");
const batches:number[]=[];
test("CSV quoting, BOM and malformed-file handling",()=>{
  const rows=parseCsv("\uFEFF"+csv(line('"Player, Jr."')));
  assert.equal(rows[0]!.player,"Player, Jr.");
  assert.throws(()=>parseCsv(csv(line('"unclosed'))),/unterminated/);
  assert.throws(()=>parseCsv("wrong,headers\n1,2"),/headers/);
});
test("CSV legacy price and stake columns are silently ignored, even when invalid",async()=>{
  const data={file_name:"legacy.csv",csv_text:csvColumns.join(",")+",claimed_odds,claimed_units\n"+line("Legacy Player")+",not-a-price,not-a-stake"};
  const preview=await previewImport(data);
  assert.equal(preview.ready,1);
  assert.deepEqual(preview.rows[0]!.errors,[]);
  assert.ok(!("claimed_odds" in preview.rows[0]!));
  assert.ok(!("claimed_units" in preview.rows[0]!));
});
test("preview, per-row skips, immutable reference grades, atomic import and repeat safety",async()=>{
  const data={file_name:"verification.csv",csv_text:csv(line("One"),line("One"),line("Bad","hit","2026-02-30T00:00:00Z"),line("Earlier","miss","2025-09-13T12:00:00Z","2025"))};
  let preview=await previewImport(data);
  assert.equal(preview.total,4);assert.equal(preview.ready,1);assert.equal(preview.duplicates,1);assert.equal(preview.invalid,2);
  assert.equal(preview.rows[0]!.posted_at_utc,"2026-09-13T08:20:00.000Z");
  assert.equal(preview.weeks[0]!.total,4);
  await assert.rejects(()=>commitImport(data),/Fix or explicitly skip/);
  assert.equal((await pool.query("SELECT id FROM creators WHERE name=$1",[name])).rowCount,0);
  const corrected={...data,skip_rows:[3,4]};
  const batch=await commitImport(corrected);batches.push(batch.id);
  assert.equal(batch.rows_imported,1);assert.equal(batch.rows_skipped,3);assert.equal(batch.imported_by,"admin");
  preview=await previewImport(corrected);assert.equal(preview.ready,0);assert.equal(preview.duplicates,2);
  const repeat=await commitImport(corrected);batches.push(repeat.id);assert.equal(repeat.rows_imported,0);
  const creator=(await pool.query("SELECT id FROM creators WHERE name=$1",[name])).rows[0];
  const records=await filteredBets({creator_id:creator.id});
  assert.equal(records.length,1);
  const pick=records[0]!;
  assert.equal(pick.verified_odds,null);assert.equal(pick.event_name,null);assert.equal(pick.commence_time,null);assert.equal(pick.line_status,"pending_lookup");
  assert.equal(pick.reference_result,"hit");assert.equal(pick.result,"win");assert.equal(pick.settlement_source,"manual import");
  const stats=metrics(records);
  assert.equal(stats.wins,1);assert.equal(stats.staked,0);assert.equal(stats.profit,0);assert.equal(stats.priced_settled,0);assert.equal(stats.awaiting_lines,1);
  assert.deepEqual(trend(records),[]);
  assert.equal((await betDetail(pick.id)).bet.profit,null);
  await assert.rejects(()=>updatePick(pick.id,{result:"loss"}),/public reason/);
  await updatePick(pick.id,{result:"loss",reason:"Review original hand grade"});
  const detail=await betDetail(pick.id);assert.equal(detail.bet.reference_result,"hit");assert.equal(detail.bet.result,"loss");
  assert.ok(detail.audit.some(a=>a.reason==="Review original hand grade"));
  await assert.rejects(()=>updatePick(pick.id,{verified_odds:150,reason:"Attempt manual line bypass"}),/Imported picks/);
  const mixed=metrics([...records,{...pick,import_key:null,line_status:"found",verified_odds:150,result:"win"}]);
  assert.equal(mixed.wins,2);assert.equal(mixed.profit,1.5);assert.equal(mixed.staked,1);assert.equal(mixed.roi,150);
});
after(async()=>{
  const creators=(await pool.query("SELECT id FROM creators WHERE name=$1",[name])).rows;
  for(const c of creators){
    await pool.query("DELETE FROM automation_jobs WHERE kind='entry' AND EXISTS (SELECT 1 FROM bets WHERE creator_id=$1 AND (state->'ids') @> to_jsonb(ARRAY[bets.id]))",[c.id]);
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE creator_id=$1)",[c.id]);
    await pool.query("DELETE FROM bets WHERE creator_id=$1",[c.id]);
    await pool.query("DELETE FROM creators WHERE id=$1",[c.id]);
  }
  if(batches.length)await pool.query("DELETE FROM import_batches WHERE id=ANY($1::int[])",[batches]);
  await pool.end();
});
