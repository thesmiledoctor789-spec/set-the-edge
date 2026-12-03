import { pool } from "@workspace/dih-db";
import { readFile, writeFile, unlink } from "node:fs/promises";
const path="/tmp/receipts-automation-ui-fixture.json";
const browserState="/tmp/receipts-automation-browser-state.json";
async function main(){
  if(process.argv[2]==="auth"){
    const origin=`https://${process.env.REPLIT_DEV_DOMAIN}`;
    const res=await fetch(`${origin}/api/dih/admin/session`,{method:"POST",headers:{"content-type":"application/json",origin},body:JSON.stringify({password:process.env.ADMIN_PASSWORD})});
    if(!res.ok)throw new Error(`Fixture sign-in failed: ${res.status}`);
    const header=res.headers.getSetCookie()[0],pair=header?.split(";")[0],split=pair?.indexOf("=");
    if(!pair||split<1)throw new Error("Fixture sign-in did not issue a session.");
    const cookies=[{name:pair.slice(0,split),value:pair.slice(split+1),domain:new URL(origin).hostname,path:"/api/dih",httpOnly:true,secure:true,sameSite:"Strict",expires:Math.floor(Date.now()/1000)+3600}];
    await writeFile(browserState,JSON.stringify({cookies,origins:[]}),{mode:0o600});
    console.log("Restricted browser storage state prepared; no password or session value logged.");return;
  }
  if(process.argv[2]==="cleanup"){
    const {creatorId,betId,jobId}=JSON.parse(await readFile(path,"utf8"));
    const job=(await pool.query("SELECT state FROM automation_jobs WHERE id=$1",[jobId])).rows[0];
    if(job?.state?.report?.id)await pool.query("DELETE FROM verification_runs WHERE id=$1 AND report->'rows'='[]'::jsonb",[job.state.report.id]);
    await pool.query("DELETE FROM automation_jobs WHERE id=$1",[jobId]);
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id=$1",[betId]);
    await pool.query("DELETE FROM bets WHERE id=$1",[betId]);
    await pool.query("DELETE FROM creators WHERE id=$1",[creatorId]);
    try{
      const {cookies}=JSON.parse(await readFile(browserState,"utf8")),origin=`https://${process.env.REPLIT_DEV_DOMAIN}`;
      await fetch(`${origin}/api/dih/admin/session`,{method:"DELETE",headers:{origin,cookie:cookies.map((c:{name:string;value:string})=>`${c.name}=${c.value}`).join("; ")}});
      await unlink(browserState);
    }catch{/* no fixture session to revoke */}
    await unlink(path);
    console.log("Only isolated UI fixtures removed.");return;
  }
  const creatorId=(await pool.query("INSERT INTO creators(name,slug,is_demo) VALUES('Automation UI fixture',$1,true) RETURNING id",[`auto-ui-${crypto.randomUUID()}`])).rows[0].id;
  const betId=(await pool.query(`INSERT INTO bets(creator_id,league,sport_key,season,season_type,event_name,commence_time,posted_at,
    bet_type,market_key,selection,player_name,is_demo,result,reference_result,automatic_result,settlement_review_status,settlement_evidence,automation_status)
    VALUES($1,'NFL','americanfootball_nfl','2026','regular','UI fixture only','2026-09-13T17:00Z','2026-09-13T08:20Z',
    'player_prop','player_anytime_td','UI fixture TD','UI fixture player',true,'loss','miss','win','mismatch',
    '{"source":"isolated browser fixture","note":"Not a real pick"}','flagged') RETURNING id`,[creatorId])).rows[0].id;
  const jobId=(await pool.query(`INSERT INTO automation_jobs(key,kind,status,cap,estimate,failures,error,next_run,state)
    VALUES($1,'entry','awaiting_approval',300,301,2,'Isolated UI fixture error',NULL,'{"ids":[],"completed":[]}') RETURNING id`,
    [`ui-fixture:${crypto.randomUUID()}`])).rows[0].id;
  await writeFile(path,JSON.stringify({creatorId,betId,jobId}));
  console.log(JSON.stringify({creatorId,betId,jobId}));
}
main().then(()=>pool.end()).catch(async e=>{console.error(e.message);await pool.end();process.exitCode=1;});
