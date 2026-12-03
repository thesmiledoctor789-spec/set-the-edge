// Explicit user approval: alias, cache-only openings, audited no-bet exclusion,
// short-odds review confirmation, then closing lines capped at 1,100 credits.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool, type StoredBet } from "@workspace/dih-db";
import { audit, transaction } from "../src/lib/bet-service";
import { metrics } from "../src/lib/math";
import type { Report } from "../src/lib/verification-types";

async function main(){
  const origin=`https://${process.env.REPLIT_DEV_DOMAIN}`;
  const login=await fetch(`${origin}/api/dih/admin/session`,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
  assert.equal(login.status,200,"Admin login failed.");
  const cookie=login.headers.get("set-cookie")?.split(";")[0];assert.ok(cookie);
  const headers={Cookie:cookie,Origin:origin,"Content-Type":"application/json"};
  const request=async(path:string,body?:unknown,method=body?"POST":"GET")=>{
    const response=await fetch(`${origin}/api/dih/admin/verification${path}`,{method,headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(90000)});
    const data=await response.json();
    if(!response.ok)throw new Error(`Admin request failed (${response.status}): ${data.error||"unknown"}`);
    return data as Report;
  };
  const wait=async()=>{
    let report:Report,last="";
    do{
      await new Promise(resolve=>setTimeout(resolve,4000));
      report=await request("");
      const progress=JSON.stringify({action:report.action,status:report.status,progress:report.progress,usage:report.usage,summary:report.summary});
      if(progress!==last){console.log(progress);last=progress;}
    }while(report.status==="running");
    return report;
  };
  try{
    const previous=await request("");
    assert.notEqual(previous.status,"running");
    assert.ok(!(previous.action==="closing"&&["paused","failed"].includes(previous.status)),"An existing closing run requires explicit resume, not a new allowance.");
    assert.equal(previous.rows.length,230);
    assert.ok(previous.rows.every(x=>x.creator==="Jake Venom"));
    const ids=previous.rows.map(x=>x.bet_id);
    const before=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=ANY($1::int[]) ORDER BY id",[ids])).rows;
    const grades=before.map(b=>[b.id,b.result,b.reference_result]);
    const held=previous.rows.filter(x=>x.player==="DeVonta Smith"&&x.week>=1&&x.week<=4);
    assert.equal(held.length,4);
    let report=previous;
    const prepared=held.every(x=>x.reviewed&&x.team==="PHI")&&before.some(b=>b.player_name==="Kenneth Gainwell"&&b.week===2&&b.record_excluded);
    if(!prepared){
    // One confirmed correction saves the identity alias and resolves all weeks.
    report=await request("/correct",{bet_id:held[0].bet_id,player:"DeVonta Smith",team:"PHI",reason:"Admin confirmed DeVonta Smith is the PHI WR; save alias for future picks."});
    assert.ok(report.rows.filter(x=>held.some(h=>h.bet_id===x.bet_id)).every(x=>x.reviewed&&x.team==="PHI"&&!x.flags.includes("ambiguous player match")));
    const lock=await pool.connect();
    try{
      assert.ok((await lock.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok,"Verification is busy.");
      await transaction(async c=>{
        const gainwell=before.filter(b=>b.player_name==="Kenneth Gainwell"&&b.week===2);
        assert.equal(gainwell.length,1);const b=gainwell[0];
        const flags=[...new Set([...b.matching_flags,"admin excluded: not offered at post time"])];
        await c.query("UPDATE bets SET record_excluded=true,line_reason=$2,matching_flags=$3 WHERE id=$1",[b.id,"not offered at post time",flags]);
        await audit(c,b.id,"record_excluded",{excluded:b.record_excluded,result:b.result},{excluded:true,reason:"not offered at post time",record_effect:"no bet; excluded from wins/losses and monetary metrics"},"not offered at post time");
        const outliers=before.filter(x=>x.verified_odds!==null&&(x.verified_odds< -150||x.verified_odds>1500));
        assert.equal(outliers.length,16);
        for(const pick of outliers){
          // Clear only price-sanity review holds, never unrelated match warnings.
          const kept=pick.matching_flags.filter(f=>!/short.?odds|odds outlier|sanity outlier|odds sanity|price outlier/i.test(f));
          await c.query("UPDATE bets SET matching_flags=$2 WHERE id=$1",[pick.id,kept]);
          await audit(c,pick.id,"odds_review",{odds:pick.verified_odds,flags:pick.matching_flags},{odds:pick.verified_odds,flags:kept,confirmed:true},"Admin verified short odds are correct for lead RBs; no price change.");
        }
      });
    }finally{await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
    }
    // Rebuild the report to prove explicit no-bet exclusions survive matching.
    report=await request("/dry-run",undefined,"POST");
    assert.equal(report.rows.filter(x=>x.player==="Kenneth Gainwell"&&x.week===2&&x.excluded).length,1);
    assert.equal(report.rows.filter(x=>x.excluded).length,1);
    await request("/run",{run_id:report.id,action:"all",approved_credits:0,confirmation:"APPROVE PAID LOOKUP"});
    const opening=await wait();
    assert.equal(opening.status,"complete","Cache-only openings did not finish; no paid opening retry authorized.");
    assert.equal(opening.usage.spent,0);
    const processedHeld=opening.rows.filter(x=>held.some(h=>h.bet_id===x.bet_id));
    assert.ok(processedHeld.every(x=>["found","not_found"].includes(x.line_status)));
    assert.ok(processedHeld.filter(x=>x.line_status==="not_found").every(x=>x.flags.includes("player not offered at post time")));
    assert.equal(opening.rows.filter(x=>!x.excluded&&x.line_status==="found").length,228);
    assert.ok((opening.caps?.closing??0)>=1100);
    console.log(JSON.stringify({alias_confirmed:true,held_picks_priced:processedHeld.filter(x=>x.line_status==="found").length,held_not_offered:processedHeld.filter(x=>x.line_status==="not_found").map(x=>({week:x.week,player:x.player})),opening_credits:opening.usage.spent,opening_cache_hits:opening.usage.cache_hits,closing_cap:1100,closing_estimate:opening.estimate.closing_credits}));
    await request("/run",{run_id:opening.id,action:"closing",approved_credits:1100,confirmation:"APPROVE PAID LOOKUP"});
    const closing=await wait();
    assert.ok(closing.usage.spent<=1100);
    const after=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=ANY($1::int[]) ORDER BY week,id",[ids])).rows;
    assert.deepEqual([...after].sort((a,b)=>a.id-b.id).map(b=>[b.id,b.result,b.reference_result]),grades,"Original grades changed.");
    assert.equal(after.filter(x=>x.record_excluded).length,1);
    const newlyExcludedLosses=before.filter(b=>b.player_name==="Kenneth Gainwell"&&b.week===2&&!b.record_excluded&&b.result==="loss").length;
    assert.equal(metrics(after).losses,metrics(before).losses-newlyExcludedLosses,"Excluded pick must no longer count as a loss.");
    const columns=["bet_id","week","player","game","odds","book","closing_odds","clv_pct","reference_result","excluded"];
    const rows=after.map(b=>({bet_id:b.id,week:b.week,player:b.player_name,game:b.event_name,odds:b.verified_odds,book:b.verified_book,closing_odds:b.closing_odds,clv_pct:b.clv_pct,reference_result:b.reference_result,excluded:b.record_excluded}));
    const cell=(v:unknown)=>`"${String(v??"").replaceAll('"','""')}"`;
    const directory=resolve(process.cwd(),"../../generated-artifacts");await mkdir(directory,{recursive:true});
    const csv=[columns.join(","),...rows.map(row=>columns.map(k=>cell((row as Record<string,unknown>)[k])).join(","))].join("\r\n");
    await writeFile(resolve(directory,"jake-venom-verified-dataset.csv"),csv);
    const summary={status:closing.status,run_id:closing.id,rows:rows.length,opening_found:rows.filter(x=>x.odds!==null&&!x.excluded).length,
      closing_found:rows.filter(x=>x.closing_odds!==null&&!x.excluded).length,excluded:rows.filter(x=>x.excluded),
      closing_missing:rows.filter(x=>!x.excluded&&x.closing_odds===null),opening_credits:opening.usage.spent,opening_cache_hits:opening.usage.cache_hits,
      closing_cap:1100,closing_usage:closing.usage,errors:closing.errors,
      four_held:rows.filter(x=>held.some(h=>h.bet_id===x.bet_id)),metrics:metrics(after),
      closing_flags:closing.rows.filter(x=>x.flags.some(f=>f.startsWith("closing"))).map(x=>({id:x.bet_id,player:x.player,week:x.week,flags:x.flags})),
      clv_sample:rows.filter(x=>!x.excluded&&x.clv_pct!==null).length};
    await writeFile(resolve(directory,"jake-venom-final-verification-summary.json"),JSON.stringify(summary,null,2));
    console.log("FINAL_REPORT\n"+JSON.stringify(summary,null,2));
  }finally{
    await fetch(`${origin}/api/dih/admin/session`,{method:"DELETE",headers});
  }
}
main().then(()=>pool.end()).catch(async error=>{console.error(error.message);await pool.end();process.exitCode=1;});
