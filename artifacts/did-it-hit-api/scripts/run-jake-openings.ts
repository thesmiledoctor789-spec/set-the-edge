// User-authorized opening-only run. Never starts closing lines or raises caps.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool, type StoredBet } from "@workspace/dih-db";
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
  try{
    const previous=await request("");
    assert.notEqual(previous.status,"running","A verification action is already running; no new action started.");
    assert.ok(!(previous.action==="all"&&["paused","failed"].includes(previous.status)),"Existing bulk run needs an explicit resume, not a new allowance.");
    const r=await request("/dry-run",undefined,"POST");
    assert.equal(r.rows.length,230);
    assert.ok(r.rows.every(x=>x.creator==="Jake Venom"),"Refusing a batch containing another creator.");
    assert.ok(r.key_configured);assert.ok((r.caps?.opening??0)>=1200);
    const before=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=ANY($1::int[]) ORDER BY id",[r.rows.map(x=>x.bet_id)])).rows;
    const immutable=before.map(b=>[b.id,b.result,b.reference_result,b.closing_odds,b.clv_pct]);
    console.log(JSON.stringify({starting:true,picks:r.rows.length,already_found:r.summary.found,held:r.rows.filter(x=>!x.reviewed&&x.flags.includes("ambiguous player match")).length,cap:1200,estimate:r.estimate}));
    await request("/run",{run_id:r.id,action:"all",approved_credits:1200,confirmation:"APPROVE PAID LOOKUP"});
    let report:Report,last="";
    do{
      await new Promise(resolve=>setTimeout(resolve,4000));
      report=await request("");
      const progress=JSON.stringify({status:report.status,progress:report.progress,usage:report.usage,summary:report.summary});
      if(progress!==last){console.log(progress);last=progress;}
    }while(report.status==="running");
    const after=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=ANY($1::int[]) ORDER BY id",[r.rows.map(x=>x.bet_id)])).rows;
    assert.deepEqual(after.map(b=>[b.id,b.result,b.reference_result,b.closing_odds,b.clv_pct]),immutable,"Hand grades and closing fields must remain unchanged.");
    assert.ok(report.usage.spent<=1200,"Hard cap exceeded.");
    assert.equal(report.action,"all");
    const rows=after.map(b=>({
      bet_id:b.id,week:b.week,player:b.player_name,game:b.event_name,status:b.line_status,
      odds:b.verified_odds,book:b.verified_book,posted_at:b.posted_at.toISOString(),
      snapshot:b.verified_snapshot_time?.toISOString()??null,
      snapshot_offset_minutes:b.verified_snapshot_time?(+b.verified_snapshot_time-+b.posted_at)/60000:null,
      flags:b.matching_flags,reason:b.line_reason,excluded:b.record_excluded,reference_result:b.reference_result,
    }));
    const weekly=Array.from({length:7},(_,i)=>{
      const entries=rows.filter(x=>x.week===i+1);
      return {week:i+1,total:entries.length,found:entries.filter(x=>x.status==="found").length,
        not_found:entries.filter(x=>x.status==="not_found").length,pending:entries.filter(x=>!["found","not_found"].includes(x.status)).length,
        flagged:entries.filter(x=>x.flags.length>0).length};
    });
    const summary={run_id:report.id,status:report.status,cap:report.approved_cap,usage:report.usage,errors:report.errors,weekly,
      not_found:rows.filter(x=>x.status==="not_found"),pending:rows.filter(x=>!["found","not_found"].includes(x.status)),
      outliers:rows.filter(x=>x.odds!==null&&(x.odds< -150||x.odds>1500)),
      snapshot_gaps:rows.filter(x=>x.snapshot_offset_minutes!==null&&Math.abs(x.snapshot_offset_minutes)>15),
      flagged:rows.filter(x=>x.flags.length),rows};
    const directory=resolve(process.cwd(),"../../generated-artifacts");await mkdir(directory,{recursive:true});
    await writeFile(resolve(directory,"jake-opening-lines-report.json"),JSON.stringify(summary,null,2));
    const cell=(v:unknown)=>`"${String(v??"").replaceAll('"','""')}"`;
    const writeCsv=async(name:string,data:typeof rows)=>{
      const columns=Object.keys(rows[0]);
      await writeFile(resolve(directory,name),[columns.join(","),...data.map(row=>columns.map(k=>cell(k==="flags"?row.flags.join("; "):(row as Record<string,unknown>)[k])).join(","))].join("\r\n"));
    };
    await writeCsv("jake-opening-lines-all-230.csv",rows);
    await writeCsv("jake-opening-lines-not-found.csv",summary.not_found);
    await writeCsv("jake-opening-lines-sanity-outliers.csv",summary.outliers);
    await writeCsv("jake-opening-lines-snapshot-gaps.csv",summary.snapshot_gaps);
    const {rows:_rows,...printable}=summary;console.log("FINAL_REPORT\n"+JSON.stringify(printable,null,2));
  }finally{
    await fetch(`${origin}/api/dih/admin/session`,{method:"DELETE",headers});
  }
}
main().then(()=>pool.end()).catch(async error=>{console.error(error.message);await pool.end();process.exitCode=1;});
