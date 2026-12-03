import { pool, type StoredBet } from "@workspace/dih-db";
import { audit, transaction } from "./bet-service";
import { leagueAdapters, matchGame, normalizePlayer } from "./nfl-adapter";
import { InputError } from "./season";
import { leagueConfigs } from "./records";
import type { Candidate, MatchRow, Report } from "./verification-types";
import { oddsKey } from "./odds-key";
import { creditLimits } from "./verification-limits";
import { resolveAlias } from "./player-alias";
import { matchLeagueSchedule } from "./league-schedule";

export function emptyReport():Report {
  return {id:null,status:"empty",rows:[],estimate:{posted_times:0,event_groups:0,base_credits:0,max_credits:0,closing_credits:0,fallback_groups:0},
    usage:{spent:0,used:null,remaining:null,cache_hits:0},progress:{completed:0,total:0},
    summary:{found:0,not_found:0,flagged:0},sources:{roster:"",schedule:""},errors:[],key_configured:Boolean(oddsKey())};
}
export async function latestReport():Promise<Report> {
  const r=(await pool.query("SELECT id,status,report FROM verification_runs ORDER BY id DESC LIMIT 1")).rows[0];
  if(r?.status==="running"){
    const check=await pool.connect();
    try{
      if((await check.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok){
        try{
          // A restarted worker must never resume spending without another approval.
          r.status="failed";r.report.status="failed";
          r.report.errors=[...(r.report.errors||[]),"Verification worker interrupted. Cached responses are preserved; review usage before approving another run."];
          await check.query("UPDATE verification_runs SET status='failed',report=$2 WHERE id=$1 AND status='running'",[r.id,JSON.stringify(r.report)]);
        }finally{await check.query("SELECT pg_advisory_unlock(761239)");}
      }
    }finally{check.release();}
  }
  return {...(r?{...r.report,id:r.id,status:r.status}:emptyReport()),key_configured:Boolean(oddsKey()),caps:await creditLimits()};
}
export async function saveReport(r:Report) {
  refreshSummary(r);
  await pool.query("UPDATE verification_runs SET status=$2,report=$3,updated_at=now() WHERE id=$1",[r.id,r.status,JSON.stringify(r)]);
}
export function refreshSummary(r:Report) {
  r.summary={found:r.rows.filter(x=>x.line_status==="found").length,not_found:r.rows.filter(x=>x.line_status==="not_found").length,flagged:r.rows.filter(x=>x.flags.length).length};
  r.rows.sort((a,b)=>Number(Boolean(b.flags.length))-Number(Boolean(a.flags.length))||a.week-b.week||a.player.localeCompare(b.player));
}
export function matchEligible(x:MatchRow) {
  return !x.excluded &&
    !x.flags.some(f=>["source unavailable","kickoff unavailable","ambiguous game","no game this week","game outside allowed season"].includes(f)) &&
    (x.reviewed||!x.flags.some(f=>["fuzzy player match","ambiguous player match"].includes(f)));
}
export const adminExcluded=(flags:string[])=>flags.some(f=>f.startsWith("admin excluded: "));
export function rowFromBet(b:StoredBet&{creator_name:string}):MatchRow {
  return {bet_id:b.id,creator:b.creator_name,player:b.player_name||b.selection,week:b.week!,season:b.season,
    posted_at:b.posted_at.toISOString(),reference_result:b.reference_result,result:b.result,team:b.matched_team,
    opponent:b.matched_opponent,game:b.event_name,kickoff:b.commence_time?.toISOString()||null,
    flags:b.matching_flags,excluded:b.record_excluded,reviewed:b.matching_reviewed,
    candidates:b.matching_candidates as Candidate[],line_status:b.line_status,verified_odds:b.verified_odds,
    verified_book:b.verified_book,snapshot_time:b.verified_snapshot_time?.toISOString()||null,closing_odds:b.closing_odds,clv_pct:b.clv_pct};
}
export async function estimateReport(r:Report) {
  const eligible=r.rows.filter(matchEligible);
  const posts=new Set(eligible.filter(x=>x.line_status!=="found").map(x=>x.posted_at));
  const groups=new Set(eligible.filter(x=>x.game&&x.kickoff&&x.line_status!=="found").map(x=>x.posted_at+"|"+x.game));
  const fallback=new Set(eligible.filter(x=>!x.team&&x.line_status!=="found").map(x=>x.posted_at));
  // Cache-aware estimate for reruns: event ids, retries and snapshots are accounted for
  // after event discovery. Initial game groups are a schedule-based estimate, not invented ids.
  const cached=(await pool.query("SELECT endpoint FROM odds_cache")).rows.map(x=>x.endpoint as string);
  let eventCost=0,groupCost=0;
  for(const p of posts)if(!cached.includes(eventsPath(p)))eventCost++;
  for(const key of groups){
    const [p,game]=key.split("|");
    const row=r.rows.find(x=>x.posted_at===p&&x.game===game)!;
    const b=(await pool.query("SELECT event_id FROM bets WHERE id=$1",[row.bet_id])).rows[0];
    if(!b?.event_id||!cached.includes(oddsPath(b.event_id,p)))groupCost+=10;
  }
  // Fallback can search all events in that snapshot (conservative NFL maximum 16/week).
  const base=eventCost+groupCost;
  let closing=0;
  for(const game of new Set(eligible.filter(x=>x.game&&x.kickoff).map(x=>x.game+"|"+x.kickoff))){
    const x=eligible.find(x=>x.game+"|"+x.kickoff===game)!;
    const b=(await pool.query("SELECT event_id FROM bets WHERE id=$1",[x.bet_id])).rows[0];
    const date=new Date(+new Date(x.kickoff!)-300000).toISOString();
    if(!b?.event_id||!cached.includes(oddsPath(b.event_id,date)))closing+=10;
  }
  r.estimate={posted_times:posts.size,event_groups:groups.size,base_credits:base,
    max_credits:eventCost+groupCost*13+fallback.size*16*10*13,closing_credits:closing,fallback_groups:fallback.size};
}
// Historical endpoints reject fractional seconds. Floor, never round forward
// past the requested snapshot, and use one canonical cache key for each second.
export const providerDate=(date:string)=>new Date(date).toISOString().replace(/\.\d{3}Z$/,"Z");
export const eventsPath=(date:string)=>`/v4/historical/sports/americanfootball_nfl/events?date=${encodeURIComponent(providerDate(date))}`;
export const oddsPath=(event:string,date:string)=>`/v4/historical/sports/americanfootball_nfl/events/${encodeURIComponent(event)}/odds?date=${encodeURIComponent(providerDate(date))}&regions=us&markets=player_anytime_td&oddsFormat=american`;

export async function dryRun(options?:{ids:number[];lockHeld?:boolean}) {
  // Same global session lock as paid work prevents a dry run invalidating an active plan.
  const lock=await pool.connect();
  try{
    if(!options?.lockHeld&&!(await lock.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok)throw new InputError("A verification action is already running.",409);
    const r=emptyReport();r.status="ready";r.caps=await creditLimits();
    const aliases=(await pool.query("SELECT * FROM player_aliases")).rows;
    const bets=(await pool.query<StoredBet&{creator_name:string;backfill_floor:number}>(
      `SELECT b.*,c.name creator_name,c.backfill_floor FROM bets b JOIN creators c ON c.id=b.creator_id
       WHERE b.deleted_at IS NULL AND NOT b.is_demo AND NOT b.is_parlay
       AND ${options?"b.id=ANY($1::int[])":"b.parent_bet_id IS NULL AND b.import_key IS NOT NULL AND b.line_status IN ('pending_lookup','found','not_found')"}
       ORDER BY b.id`,options?[options.ids]:[])).rows;
    const configs=await leagueConfigs();
    const data=new Map<string,Awaited<ReturnType<(typeof leagueAdapters)[string]["load"]>>>();
    const unavailable=new Set<string>();
    for(const b of bets){
      if(Number(b.season)<b.backfill_floor){const row=rowFromBet(b);row.flags.push("game outside allowed season");row.excluded=true;r.rows.push(row);continue;}
      const adapter=leagueAdapters[b.league],config=configs.find(c=>c.code===b.league);
      if(!adapter){
        const row=rowFromBet(b);
        try{
          const game=await matchLeagueSchedule(b);
          row.game=game.name;row.kickoff=game.kickoff;
          row.flags=b.matching_flags.filter(f=>f.startsWith("admin excluded: "));
          row.excluded=adminExcluded(row.flags)||+new Date(game.kickoff)<=+b.posted_at;
          if(row.excluded&&!adminExcluded(row.flags))row.flags.push("game started before post");
          await pool.query("UPDATE bets SET event_name=$2,commence_time=$3,schedule_game_id=$4,matching_flags=$5,record_excluded=$6 WHERE id=$1",
            [b.id,game.name,game.kickoff,game.id,row.flags,row.excluded]);
        }catch(e){row.flags.push((e as Error).message);row.kickoff=null;}
        r.rows.push(row);continue;
      }
      const key=b.league+b.season;
      if(!data.has(key)&&!unavailable.has(key))try{data.set(key,await adapter.load(b.season,b.backfill_floor));}catch(e){r.errors.push((e as Error).message);unavailable.add(key);}
      if(unavailable.has(key)){const row=rowFromBet(b);row.flags=[...new Set([...row.flags,"source unavailable"])];r.rows.push(row);continue;}
      const source=data.get(key)!;r.sources=source.sources;
      if(!b.player_name){
        const row=rowFromBet(b);
        const [away,home]=(b.event_name||"").split(" @ ");
        const game=source.games.find(g=>g.season===b.season&&g.type===b.season_type&&
          (g.away===away||adapter.teams[g.away]===away)&&(g.home===home||adapter.teams[g.home]===home)&&
          g.kickoff&&(b.commence_time?Math.abs(+new Date(g.kickoff)-+b.commence_time)<21600000:g.week===b.week));
        row.flags=b.matching_flags.filter(f=>f.startsWith("admin excluded: "));
        if(!game?.kickoff){row.flags.push("Game schedule match requires review");row.kickoff=null;}
        else{
          row.week=game.week;row.game=`${game.away} @ ${game.home}`;row.kickoff=game.kickoff;
          row.excluded=adminExcluded(row.flags)||+new Date(game.kickoff)<=+b.posted_at;
          if(row.excluded&&!adminExcluded(row.flags))row.flags.push("game started before post");
          await pool.query(`UPDATE bets SET week=$2,schedule_game_id=$3,event_name=$4,commence_time=$5,
            matching_flags=$6,record_excluded=$7 WHERE id=$1`,[b.id,game.week,game.id,row.game,game.kickoff,row.flags,row.excluded]);
        }
        r.rows.push(row);continue;
      }
      if(b.week==null&&b.commence_time){
        const game=source.games.find(g=>g.kickoff&&Math.abs(+new Date(g.kickoff)-+b.commence_time!)<21600000&&g.type===b.season_type);
        if(game){b.week=game.week;await pool.query("UPDATE bets SET week=$2 WHERE id=$1",[b.id,b.week]);}
      }
      const row=rowFromBet(b);
      row.flags=b.matching_flags.filter(f=>!["fuzzy player match","ambiguous player match","player not found in weekly roster","ambiguous game","no game this week","kickoff unavailable","game started before post","game outside allowed season"].includes(f));row.excluded=adminExcluded(row.flags);
      row.candidates=adapter.candidates(row.player,b.season,b.week!,source.roster,b.season_type);
      const alias=aliases.find(a=>a.league===b.league&&a.alias===normalizePlayer(row.player));
      const aliased=resolveAlias(alias,b.season,b.week!,source.roster);
      // Stable player identity, NOT a permanent team override: use the pick's weekly roster.
      const corrected=aliased || (b.matching_reviewed?source.roster.find(x=>x.season===b.season&&Number(x.week)===b.week&&x.team===b.matched_team&&normalizePlayer(x.full_name)===normalizePlayer(b.matched_player||"")):null);
      if(aliased)row.reviewed=true;
      const chosen=corrected?{player:corrected.full_name,team:corrected.team,position:corrected.position,score:1}:b.matching_reviewed?undefined:row.candidates[0];
      if(!chosen){row.flags.push("player not found in weekly roster");row.team=null;row.game=null;row.kickoff=null;row.opponent=null;}
      else {
        row.team=chosen.team;
        if(chosen.score<1)row.flags.push("fuzzy player match");
        if(row.candidates.length>1&&!corrected)row.flags.push("ambiguous player match");
        const match=matchGame(chosen.team,b.week!,b.season_type,b.posted_at.toISOString(),source.games);
        row.flags.push(...match.flags);row.excluded ||= match.excluded;
        row.game=match.game?`${match.game.away} @ ${match.game.home}`:null;
        row.kickoff=match.game?.kickoff||null;
        row.opponent=match.game?(match.game.home===row.team?match.game.away:match.game.home):null;
        if(match.game&&(!config||Number(match.game.season)<b.backfill_floor||match.game.season!==b.season || match.game.type!==b.season_type)){
          row.flags.push("game outside allowed season");row.excluded=true;
        }
      }
      await transaction(async c=>{
        await c.query(`UPDATE bets SET matched_player=$2,matched_team=$3,matched_opponent=$4,event_name=$5,
          commence_time=$6,schedule_game_id=$7,matching_flags=$8,matching_candidates=$9,record_excluded=$10,matching_reviewed=$11 WHERE id=$1`,
          [b.id,chosen?.player||null,row.team,row.opponent,row.game,row.kickoff,
            source.games.find(g=>g.week===b.week&&g.type===b.season_type&&(g.home===row.team||g.away===row.team))?.id||null,
            row.flags,JSON.stringify(row.candidates),row.excluded,row.reviewed]);
        if(JSON.stringify([b.matched_team,b.event_name,b.record_excluded,b.matching_flags])!==JSON.stringify([row.team,row.game,row.excluded,row.flags]))
          await audit(c,b.id,"game_matching",{team:b.matched_team,game:b.event_name,excluded:b.record_excluded},
            {team:row.team,game:row.game,kickoff:row.kickoff,flags:row.flags,excluded:row.excluded},"Free nflverse weekly roster and schedule matching; original hand grade unchanged.");
      });
      r.rows.push(row);
    }
    r.errors=[...new Set(r.errors)];await estimateReport(r);refreshSummary(r);
    const saved=(await pool.query("INSERT INTO verification_runs(report) VALUES($1) RETURNING id",[JSON.stringify(r)])).rows[0];r.id=saved.id;await saveReport(r);return r;
  }finally{if(!options?.lockHeld)await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
}
export async function correctMatch(input:{bet_id:number;player:string;team:string;reason:string}) {
  if(!input.reason.trim())throw new InputError("A public correction reason is required.");
  const lock=await pool.connect();
  try{
    if(!(await lock.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok)throw new InputError("Wait for the active verification action.",409);
    const b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1 AND deleted_at IS NULL",[input.bet_id])).rows[0];
    if(!b||b.line_status==="found")throw new InputError("Choose an unverified imported pick.");
    const adapter=leagueAdapters[b.league];if(!adapter)throw new InputError("League adapter unavailable.");
    const source=await adapter.load(b.season);
    // Allow correcting to ANY player on this week's roster, not just fuzzy candidates.
    const valid=source.roster.find(x=>x.season===b.season&&Number(x.week)===b.week&&normalizePlayer(x.full_name)===normalizePlayer(input.player)&&x.team===input.team);
    if(!valid)throw new InputError("That player/team is not in this week's roster.");
    if(!valid.gsis_id)throw new InputError("The roster has no stable player identity; an alias cannot safely be saved.");
    await transaction(async c=>{
      await c.query(`INSERT INTO player_aliases(league,alias,player_id,player_name,position,reason)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(league,alias) DO UPDATE SET
        player_id=EXCLUDED.player_id,player_name=EXCLUDED.player_name,position=EXCLUDED.position,reason=EXCLUDED.reason,updated_at=now()`,
        [b.league,normalizePlayer(b.player_name||b.selection),valid.gsis_id,valid.full_name,valid.position,input.reason]);
      await c.query("UPDATE bets SET matched_player=$2,matched_team=$3,matching_reviewed=true WHERE id=$1",[b.id,valid.full_name,input.team]);
      await audit(c,b.id,"matching_correction",{player:b.matched_player,team:b.matched_team},{player:valid.full_name,team:input.team},input.reason);
      // Reviewed automatic entries continue within their ORIGINAL batch budget,
      // never by creating another automatically approved 300-credit allowance.
      const job=(await c.query("SELECT * FROM automation_jobs WHERE kind='entry' AND state->'ids' @> $1::jsonb ORDER BY id DESC LIMIT 1",[JSON.stringify([b.id])])).rows[0];
      if(job){
        const state=job.state;
        const wasCompleted=(state.completed||[]).includes(b.id);
        state.completed=(state.completed||[]).filter((id:number)=>id!==b.id);
        delete state.report;
        state.resume=true;
        const requiresApproval=["paused","awaiting_approval"].includes(job.status)||job.credits_used>=job.cap;
        await c.query(`UPDATE automation_jobs SET state=$2,status=$3,next_run=$4,error=NULL,processed=GREATEST(0,processed-$5) WHERE id=$1`,
          [job.id,JSON.stringify(state),requiresApproval?"awaiting_approval":"queued",requiresApproval?null:new Date(),wasCompleted?1:0]);
        await c.query("UPDATE bets SET automation_status=$2 WHERE id=$1",[b.id,requiresApproval?"awaiting_approval":"matching"]);
      }
    });
  }finally{await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
  return dryRun();
}
