// Free only: authenticate without printing credentials, run matching, export review.
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { pool } from "@workspace/dih-db";
import type { Report } from "../src/lib/verification-types";

async function main() {
  const origin=`https://${process.env.REPLIT_DEV_DOMAIN}`;
  const login=await fetch(`${origin}/api/dih/admin/session`,{
    method:"POST",headers:{"Content-Type":"application/json",Origin:origin},
    body:JSON.stringify({password:process.env.ADMIN_PASSWORD}),
  });
  assert.equal(login.status,200,"Admin login failed.");
  const cookie=login.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie,"No admin session.");
  const headers={Cookie:cookie,Origin:origin,"Content-Type":"application/json"};
  try{
    const before=Number((await pool.query("SELECT count(*) AS n FROM odds_cache")).rows[0].n);
    const response=await fetch(`${origin}/api/dih/admin/verification/dry-run`,{method:"POST",headers});
    if(!response.ok)throw new Error(`Dry run HTTP ${response.status}: ${await response.text()}`);
    const report=await response.json() as Report;
    assert.equal(report.errors.length,0,report.errors.join("; "));
    assert.equal(report.usage.spent,0);
    assert.equal(Number((await pool.query("SELECT count(*) AS n FROM odds_cache")).rows[0].n),before,"Dry run must not populate paid cache.");
    const jake=report.rows.filter(x=>x.creator==="Jake Venom");
    assert.equal(jake.length,230);assert.ok(jake.every(x=>x.verified_odds===null&&x.line_status==="pending_lookup"));
    assert.equal(jake.filter(x=>x.reference_result==="pending").length,2);
    const unauthorized=await fetch(`${origin}/api/dih/admin/verification`);
    assert.equal(unauthorized.status,401);
    const reread=await fetch(`${origin}/api/dih/admin/verification`,{headers});
    assert.equal((await reread.json() as Report).id,report.id);
    {
      const blocked=await fetch(`${origin}/api/dih/admin/verification/run`,{method:"POST",headers,body:JSON.stringify({
        run_id:report.id,action:"test",bet_id:jake.find(x=>!x.flags.length)!.bet_id,
        approved_credits:0,confirmation:"NOT APPROVED",
      })});
      assert.equal(blocked.status,400,"Missing explicit approval must fail closed before any paid call.");
    }
    const directory=resolve(process.cwd(),"../../generated-artifacts");
    await mkdir(directory,{recursive:true});
    const columns=["bet_id","creator","player","week","team","opponent","game","kickoff","posted_at","flags","excluded","reference_result","line_status"];
    const cell=(v:unknown)=>`"${String(v??"").replaceAll('"','""')}"`;
    const csv=[columns.join(","),...report.rows.map(r=>columns.map(k=>cell(k==="flags"?r.flags.join("; "):(r as unknown as Record<string,unknown>)[k])).join(","))].join("\r\n");
    await writeFile(resolve(directory,"nfl-matching-review.csv"),csv);
    await writeFile(resolve(directory,"nfl-matching-review.json"),JSON.stringify(report,null,2));
    console.log(JSON.stringify({rows:report.rows.length,matched:report.rows.filter(x=>x.game).length,excluded:report.rows.filter(x=>x.excluded).length,
      estimate:report.estimate,summary:report.summary,flagged:report.rows.filter(x=>x.flags.length).map(x=>({player:x.player,week:x.week,team:x.team,game:x.game,flags:x.flags,candidates:x.candidates})),
      usage:report.usage,sources:report.sources,paid_cache_entries:before},null,2));
  }finally{
    await fetch(`${origin}/api/dih/admin/session`,{method:"DELETE",headers});
  }
}
main().then(()=>pool.end()).catch(async e=>{console.error(e.message);await pool.end();process.exitCode=1;});
