// Explicitly authorized one-pick test only. No bulk or closing lookup.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pool } from "@workspace/dih-db";
import type { Report } from "../src/lib/verification-types";
import { eventsPath } from "../src/lib/game-matching";

async function main(){
  const origin=`https://${process.env.REPLIT_DEV_DOMAIN}`;
  const login=await fetch(`${origin}/api/dih/admin/session`,{method:"POST",headers:{"Content-Type":"application/json",Origin:origin},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
  assert.equal(login.status,200,"Admin login failed.");
  const cookie=login.headers.get("set-cookie")?.split(";")[0];assert.ok(cookie);
  const headers={Cookie:cookie,Origin:origin,"Content-Type":"application/json"};
  const request=async(path:string,body?:unknown,method=body?"POST":"GET")=>{
    const response=await fetch(`${origin}/api/dih/admin/verification${path}`,{method,headers,body:body?JSON.stringify(body):undefined});
    const data=await response.json();
    if(!response.ok)throw new Error(`Admin request failed (${response.status}): ${data.error||"unknown"}`);
    return data;
  };
  try{
    const r=await request("/dry-run",undefined,"POST") as Report;
    const picks=r.rows.filter(x=>x.player==="Travis Kelce"&&x.week===1&&x.game==="DEN @ KC");
    assert.equal(picks.length,1,"Expected exactly one Travis Kelce Week 1 DEN @ KC pick.");
    const pick=picks[0];assert.equal(pick.excluded,false);assert.equal(pick.flags.length,0);
    assert.ok(r.key_configured,"Provider key is not configured.");
    assert.equal(r.caps?.opening,1200);assert.equal(r.caps?.closing,1100);
    // Confirm that even explicit approval cannot bypass the saved cap.
    const rejected=await fetch(`${origin}/api/dih/admin/verification/run`,{method:"POST",headers,body:JSON.stringify({
      run_id:r.id,action:"all",approved_credits:14957,confirmation:"APPROVE PAID LOOKUP",
    })});
    assert.equal(rejected.status,400,"Oversized approval must be rejected before requests.");
    const original=(await pool.query("SELECT result,reference_result FROM bets WHERE id=$1",[pick.bet_id])).rows[0];
    await request("/run",{run_id:r.id,action:"test",bet_id:pick.bet_id,approved_credits:11,confirmation:"APPROVE PAID LOOKUP"});
    let report:Report;
    do{
      await new Promise(resolve=>setTimeout(resolve,1000));
      report=await request("") as Report;
    }while(report.status==="running");
    const details=await request(`/cache/${pick.bet_id}`);
    const events=(await pool.query("SELECT endpoint,raw_json,usage FROM odds_cache WHERE endpoint=$1",
      [eventsPath(pick.posted_at)])).rows;
    const output={pick:report.rows.find(x=>x.bet_id===pick.bet_id),status:report.status,cap:report.approved_cap,usage:report.usage,errors:report.errors,events_response:events,...details};
    const directory=resolve(process.cwd(),"../../generated-artifacts");await mkdir(directory,{recursive:true});
    await writeFile(resolve(directory,"travis-kelce-week1-raw.json"),JSON.stringify(output,null,2));
    assert.deepEqual((await pool.query("SELECT result,reference_result FROM bets WHERE id=$1",[pick.bet_id])).rows[0],original);
    assert.ok(report.usage.spent<=11);
    console.log(JSON.stringify({pick:output.pick,status:report.status,usage:report.usage,errors:report.errors,prices:details.prices,events_http_status:events.map(x=>x.raw_json.http_status)},null,2));
  }finally{
    await fetch(`${origin}/api/dih/admin/session`,{method:"DELETE",headers});
  }
}
main().then(()=>pool.end()).catch(async error=>{console.error(error.message);await pool.end();process.exitCode=1;});
