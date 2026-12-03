import { pool, type StoredBet, type PoolClient } from "@workspace/dih-db";
import { audit, transaction } from "./bet-service";
import { normalizePlayer, teamCode } from "./nfl-adapter";
import { decimalOdds, parlayResult } from "./math";
import { InputError } from "./season";
import { failureText, jobFailure, type JobFailure } from "./job-errors";
import { SourceUnavailableError, sourceRows, type SourceTrace } from "./settlement-source";
import { logger } from "./logger";
import { espnLoader } from "./espn-settlement";

type DataRow=Record<string,string>;
export const referenceGrade=(s:string|null)=>({hit:"win",miss:"loss",void:"void",pending:"pending"}[s||""]||s);
const numeric=(s:string|undefined)=>s!==undefined&&s.trim()!==""&&Number.isFinite(Number(s))?Number(s):null;
const tdFields=["rushing_tds","receiving_tds","special_teams_tds","fumble_recovery_tds"] as const;

export function gradeAnytime(stats:DataRow|undefined,snaps:DataRow|undefined,coverage:boolean) {
  if(!coverage)return {result:null,reason:"Complete final-game stats and snap coverage are not yet available."};
  const counts=["offense_snaps","defense_snaps","st_snaps"].map(k=>numeric(snaps?.[k]));
  if(snaps&&counts.some(x=>x===null))return {result:null,reason:"Snap counts contain missing or invalid values."};
  // An absent player can be DNP only after roster identity and both teams' complete snap coverage were established.
  if(!snaps||counts.every(x=>x===0)){
    if(stats&&tdFields.some(k=>(numeric(stats[k])||0)>0))return {result:null,reason:"Touchdown stats conflict with no snaps; review source data."};
    return {result:"void",reason:"Final game; no offense, defense, or special-teams snaps."};
  }
  if(!stats)return {result:null,reason:"Player took snaps, but their weekly stats row is unavailable; review required."};
  const tds=tdFields.map(k=>numeric(stats[k]));
  if(tds.some(x=>x===null||x<0))return {result:null,reason:"Required touchdown categories are unavailable; no grade inferred."};
  return {result:tds.some(x=>x!>0)?"win":"loss",reason:"Rush + receiving + special-teams + fumble recovery TDs; passing TDs excluded."};
}
export function gradeGame(b:Pick<StoredBet,"market_key"|"side"|"line_point">,away:number,home:number) {
  let margin:number;
  if(b.market_key==="h2h")margin=b.side==="home"?home-away:b.side==="away"?away-home:NaN;
  else if(b.market_key==="spreads"&&b.line_point!==null)margin=(b.side==="home"?home-away:b.side==="away"?away-home:NaN)+b.line_point;
  else if(b.market_key==="totals"&&b.line_point!==null)margin=(home+away-b.line_point)*(b.side==="over"?1:b.side==="under"?-1:NaN);
  else if(b.market_key==="team_totals"&&b.line_point!==null)margin=((b.side?.startsWith("home_")?home:away)-b.line_point)*(b.side?.endsWith("_over")?1:b.side?.endsWith("_under")?-1:NaN);
  else return null;
  return !Number.isFinite(margin)?null:margin===0?"push":margin>0?"win":"loss";
}
export function gradePlayerProp(b:Pick<StoredBet,"market_key"|"side"|"line_point">,stats:DataRow|undefined,snaps:DataRow|undefined,coverage:boolean) {
  if(!coverage||!stats||!snaps)return {result:null,reason:"Complete player stats and snap counts are not yet available."};
  const fields:Record<string,string[]>={player_pass_yds:["passing_yards"],player_pass_tds:["passing_tds"],player_rush_yds:["rushing_yards"],
    player_reception_yds:["receiving_yards"],player_receptions:["receptions"],player_rush_reception_yds:["rushing_yards","receiving_yards"],
    player_pass_attempts:["attempts"],player_pass_completions:["completions"],player_pass_interceptions:["passing_interceptions"]};
  const keys=fields[b.market_key],counts=["offense_snaps","defense_snaps","st_snaps"].map(k=>numeric(snaps[k]));
  if(counts.some(n=>n===null))return {result:null,reason:"Snap counts unavailable."};
  if(counts.every(n=>n===0))return {result:"void",reason:"Confirmed no snaps in the final game."};
  if(!keys||b.line_point==null)return {result:null,reason:"This statistic needs the final box score."};
  const values=keys.map(k=>numeric(stats[k]));
  if(values.some(n=>n===null))return {result:null,reason:"Required player statistic not published."};
  const total=values.reduce<number>((a,b)=>a+b!,0),margin=(total-b.line_point)*(b.side==="over"?1:b.side==="under"?-1:NaN);
  return {result:Number.isFinite(margin)?margin===0?"push":margin>0?"win":"loss":null,reason:`Final ${keys.join("+")}: ${total}.`};
}
export async function applyGrade(b:StoredBet,result:string,evidence:Record<string,unknown>,signal?:AbortSignal,client?:PoolClient) {
  const work=async(c:PoolClient)=>{
    signal?.throwIfAborted();
    const current=(await c.query<StoredBet>("SELECT * FROM bets WHERE id=$1 FOR UPDATE",[b.id])).rows[0];
    if(!current||current.deleted_at||current.record_excluded)return;
    if(current.settlement_review_status==="resolved"&&current.automatic_result===result)return;
    const reference=referenceGrade(current.reference_result);
    const disagreement=(reference&&reference!=="pending"&&reference!==result)||
      (current.result!=="pending"&&current.result!==result&&current.settlement_source?.startsWith("manual"));
    const status=disagreement?"mismatch":"matched";
    await c.query(`UPDATE bets SET automatic_result=$2,settlement_evidence=$3,settlement_review_status=$4 WHERE id=$1`,
      [b.id,result,JSON.stringify(evidence),status]);
    if(disagreement){
      if(current.automatic_result!==result||current.settlement_review_status!=="mismatch")
        await audit(c,b.id,"settlement_mismatch",{result:current.result,reference:current.reference_result},{automatic_result:result,evidence},
          "Automatic grade differs from the reference/manual grade. Admin review required; neither original nor active grade overwritten.","scheduler");
      return "review" as const;
    }
    if(current.result!==result||!current.settlement_source?.startsWith("nflverse")){
      await c.query("UPDATE bets SET result=$2,settled_at=now(),settlement_source=$3 WHERE id=$1",[b.id,result,evidence.source==="ESPN public final box score"?"ESPN automatic":"nflverse automatic"]);
      await audit(c,b.id,"automatic_settlement",current.result,{result,evidence},"NFL final-game statistics; reference_result preserved.","scheduler");
      signal?.throwIfAborted();
      return "graded" as const;
    }
    return "unchanged" as const;
  };
  return client?work(client):transaction(work);
}
export async function reviewSettlement(id:number,result:string,reason:string) {
  if(!reason.trim())throw new InputError("A public review reason is required.");
  await transaction(async c=>{
    const b=(await c.query<StoredBet>("SELECT * FROM bets WHERE id=$1 FOR UPDATE",[id])).rows[0];
    if(!b||b.settlement_review_status!=="mismatch")throw new InputError("This pick has no open settlement mismatch.",409);
    await c.query(`UPDATE bets SET result=$2,settled_at=CASE WHEN $2='pending' THEN NULL ELSE now() END,
      settlement_source='manual settlement review',settlement_review_status='resolved' WHERE id=$1`,[id,result]);
    await audit(c,id,"settlement_review",b.result,{result,automatic:b.automatic_result,reference:b.reference_result},reason.trim());
  });
  await settleParlays();
  return (await settlementReviews(true)).find(x=>x.bet_id===id)!;
}
export async function settlementReviews(includeResolved=false) {
  return (await pool.query(`SELECT b.id bet_id,coalesce(b.matched_player,b.player_name,b.selection) player,
    b.event_name game,b.reference_result,b.result current_result,b.automatic_result,
    b.settlement_review_status status,b.settlement_evidence evidence
    FROM bets b WHERE b.deleted_at IS NULL AND b.settlement_review_status=${includeResolved?"ANY(ARRAY['mismatch','resolved'])":"'mismatch'"}
    ORDER BY b.id`)).rows;
}
async function settleParlays(signal?:AbortSignal,onStep?:(step:string,pick:StoredBet)=>void) {
  const parents=(await pool.query<StoredBet>("SELECT * FROM bets WHERE result='pending' AND is_parlay AND NOT is_demo AND deleted_at IS NULL AND NOT record_excluded")).rows;
  for(const parent of parents){
    signal?.throwIfAborted();
    onStep?.("settle parlay and audit",parent);
    const legs=(await pool.query<StoredBet>("SELECT * FROM bets WHERE parent_bet_id=$1 AND deleted_at IS NULL ORDER BY id",[parent.id])).rows;
    if(legs.length<2||legs.some(l=>l.result==="pending"||l.settlement_review_status==="mismatch"))continue;
    const effective=legs.map(l=>({...l,result:l.record_excluded?"void":l.result}));
    const result=parlayResult(effective);
    await applyGrade(parent,result,{source:"settled legs",legs:effective.map(l=>({id:l.id,result:l.result})),overtime:"Included in final scores"},signal);
    const priced=effective.filter(l=>!["push","void"].includes(l.result));
    if(priced.every(l=>l.line_status==="found"&&l.verified_odds!==null)){
      const dec=priced.reduce((p,l)=>p*decimalOdds(l.verified_odds!),1);
      const odds=dec>=2?(dec-1)*100:dec>1?-100/(dec-1):null;
      await pool.query("UPDATE bets SET verified_odds=$2,line_status=CASE WHEN $2::float8 IS NULL THEN line_status ELSE 'found' END WHERE id=$1",[parent.id,odds]);
    }
  }
}
export interface SettlementSummary {
  graded:number; checked:number; waiting_stats:number; waiting_final:number; waiting_review:number;
  waiting:{pick_id:number;week:number|null;reason:string;kind:"stats"|"final"|"review"}[];
  errors:JobFailure[];
  timings?:{step:string;status:string;ms:number;attempt?:number;rows?:number}[];
}
export function settlementSummaryText(s:SettlementSummary) {
  const unavailable=s.waiting.some(w=>/source unavailable|has not been published/i.test(w.reason));
  return `${s.errors.length?"Failed":"Success"}: ${s.graded} graded, ${s.waiting_stats} waiting for stats, ${s.waiting_final} waiting for final games${s.waiting_review?`, ${s.waiting_review} awaiting review`:""} · ${s.checked} picks checked${unavailable?" · source unavailable, retry later":""}`;
}
type SeasonData={roster:DataRow[];stats:DataRow[];snaps:DataRow[]};
export interface SettlementDependencies {
  signal?:AbortSignal;
  loadBets?:()=>Promise<StoredBet[]>;
  loadSchedule?:()=>Promise<DataRow[]>;
  loadSeason?:(season:string)=>Promise<SeasonData>;
  apply?:typeof applyGrade;
  parlays?:()=>Promise<void>;
  progress?:(summary:SettlementSummary)=>Promise<void>;
  step?:(step:string,pick?:StoredBet)=>void;
  trace?:SourceTrace;
  week?:number;
  regrade?:boolean;
  fallback?:ReturnType<typeof espnLoader>;
}
export async function settleNFL(onPick:(id:number)=>Promise<void>,deps:SettlementDependencies={}) {
  const s:SettlementSummary={graded:0,checked:0,waiting_stats:0,waiting_final:0,waiting_review:0,waiting:[],errors:[]};
  s.timings=[];
  const trace:SourceTrace=async(step,detail)=>{
    s.timings!.push({step,...detail});
    logger.info({step,...detail},"Settlement step");
    await deps.trace?.(step,detail);
  };
  const started=Date.now();
  const fallback=deps.fallback||(deps.loadSeason?async()=>null:espnLoader({signal:deps.signal,trace}));
  let step="load eligible picks";
  deps.step?.(step);
  const bets=await (deps.loadBets||(async()=> (await pool.query<StoredBet>(`SELECT * FROM bets WHERE league='NFL' AND NOT is_demo
    AND deleted_at IS NULL AND NOT record_excluded AND NOT is_parlay
    AND ($1::boolean OR result='pending') AND ($2::integer IS NULL OR week=$2)
    AND schedule_game_id IS NOT NULL AND season::integer>=(SELECT backfill_floor FROM creators WHERE id=bets.creator_id) ORDER BY season,week,id`,[deps.regrade===true,deps.week??null])).rows))();
  await trace("load pending picks",{status:"complete",ms:Date.now()-started,rows:bets.length});
  if(!bets.length){await deps.progress?.(s);return s;}
  step="load final-game schedule";deps.step?.(step);
  let schedule:DataRow[];
  try{
    const ids=new Set(bets.map(b=>b.schedule_game_id));
    schedule=await (deps.loadSchedule||(()=>sourceRows("games.csv","https://github.com/nflverse/nfldata/raw/master/data/games.csv",r=>ids.has(r.game_id),{signal:deps.signal,trace})))();
  }catch(error){
    if(!(error instanceof SourceUnavailableError))throw error;
    s.checked=bets.length;s.waiting_stats=bets.length;
    s.waiting=bets.map(b=>({pick_id:b.id,week:b.week,kind:"stats" as const,reason:error.message}));
    await deps.progress?.(s);return s;
  }
  const seasons=new Map<string,Promise<SeasonData>>();
  const wait=(b:StoredBet,kind:"stats"|"final"|"review",reason:string)=>{
    s[kind==="stats"?"waiting_stats":kind==="final"?"waiting_final":"waiting_review"]++;
    s.waiting.push({pick_id:b.id,week:b.week,kind,reason});
  };
  let batch:{b:StoredBet;result:string;evidence:Record<string,unknown>}[]=[];
  const flush=async()=>{
    if(!batch.length)return;
    deps.signal?.throwIfAborted();
    const start=Date.now(),items=batch;
    const write=async(client?:PoolClient)=> {
      const outcomes=[];
      for(const item of items)outcomes.push(await (deps.apply||applyGrade)(item.b,item.result,item.evidence,deps.signal,client));
      return outcomes;
    };
    const outcomes=deps.apply?await write():await transaction(write);
    batch=[];
    for(let i=0;i<items.length;i++){
      if(outcomes[i]==="graded")s.graded++;
      if(outcomes[i]==="review")wait(items[i].b,"review","Automatic grade differs from the saved reference/manual grade.");
      await onPick(items[i].b.id);
    }
    await trace("write batch checkpoint",{status:"committed",ms:Date.now()-start,rows:items.length});
    await deps.progress?.(s);
  };
  for(const b of bets){
    deps.signal?.throwIfAborted();
    s.checked++;
    try{
      step="check game final";deps.step?.(step,b);
      if(b.commence_time&&+new Date(b.commence_time)>Date.now()){
        wait(b,"final","Game has not started; final-game evidence is required.");continue;
      }
      const game=schedule.find(g=>g.game_id===b.schedule_game_id&&g.season===b.season&&
        g.game_type===(b.season_type==="postseason"?"POST":"REG"));
      if(!game||numeric(game.home_score)===null||numeric(game.away_score)===null){
        wait(b,"final","Final-game scores are not available.");continue;
      }
      let result=gradeGame(b,Number(game.away_score),Number(game.home_score));
      let evidence:Record<string,unknown>={source:"nflverse",game_id:game.game_id,season:game.season,week:game.week,
        home_score:game.home_score,away_score:game.away_score,overtime:"Included; final game scores"};
      if(b.market_key.startsWith("player_")){
        step="load weekly roster, stats and snaps";deps.step?.(step,b);
        if(!seasons.has(b.season)){
          const loader=deps.loadSeason||(async(season:string)=>{
          const weeks=new Set(bets.filter(b=>b.season===season).map(b=>b.week));
          const keep=(r:DataRow)=>r.season===season&&weeks.has(Number(r.week));
          const options={signal:deps.signal,trace};
          const [roster,stats,snaps]=await Promise.all([
            sourceRows(`roster_weekly_${season}.csv`,`https://github.com/nflverse/nflverse-data/releases/download/weekly_rosters/roster_weekly_${season}.csv`,keep,options),
            sourceRows(`stats_player_week_${season}.csv`,`https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${season}.csv`,keep,options),
            sourceRows(`snap_counts_${season}.csv`,`https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_${season}.csv`,keep,options),
          ]);
          return {roster,stats,snaps};
          });
          seasons.set(b.season,loader(b.season));
        }
        const data=await seasons.get(b.season)!;
        deps.signal?.throwIfAborted();
        step="match stable weekly player identity";deps.step?.(step,b);
        const players=data.roster.filter(r=>r.season===b.season&&Number(r.week)===b.week&&teamCode(r.team)===b.matched_team&&
          normalizePlayer(r.full_name)===normalizePlayer(b.matched_player||b.player_name||""));
        if(players.length!==1||!players[0].gsis_id||!players[0].pfr_id){
          const alternative=await fallback(b,game);
          if(alternative){batch.push({b,result:alternative.result,evidence:{...evidence,...alternative.evidence}});continue;}
          wait(b,"review","Stable weekly roster identity missing or ambiguous.");continue;
        }
        step="check weekly stats and snap coverage";deps.step?.(step,b);
        const player=players[0],sameGame=(r:DataRow)=>r.game_id===game.game_id&&r.season===b.season;
        const statsRows=data.stats.filter(sameGame),snapRows=data.snaps.filter(sameGame);
        const coverage=[game.home_team,game.away_team].every(t=>
          statsRows.some(s=>teamCode(s.team)===teamCode(t))&&
          snapRows.filter(s=>teamCode(s.team)===teamCode(t)&&(numeric(s.offense_snaps)||0)>0).length>=11);
        const stat=statsRows.find(s=>s.player_id===player.gsis_id);
        const snap=snapRows.find(s=>s.pfr_player_id===player.pfr_id&&teamCode(s.team)===b.matched_team);
        const grade=b.market_key==="player_anytime_td"?gradeAnytime(stat,snap,coverage):gradePlayerProp(b,stat,snap,coverage);
        if(!grade.result){
          const alternative=await fallback(b,game);
          if(!alternative){wait(b,"stats",grade.reason);continue;}
          batch.push({b,result:alternative.result,evidence:{...evidence,...alternative.evidence}});
          continue;
        }
        result=grade.result;
        evidence={...evidence,player_id:player.gsis_id,pfr_id:player.pfr_id,
          stats:stat?Object.fromEntries(tdFields.map(k=>[k,stat[k]])):null,
          snaps:snap?{offense:snap.offense_snaps,defense:snap.defense_snaps,special_teams:snap.st_snaps}:null,
          coverage_complete:coverage,rule:grade.reason};
      }
      if(!result){wait(b,"review",`Unsupported NFL settlement market ${b.market_key}; manual review required.`);continue;}
      step="apply grade and audit";deps.step?.(step,b);
      deps.signal?.throwIfAborted();
      // Injected writers execute immediately so read-only rehearsals and error
      // fixtures retain per-pick diagnostics. Real writes commit in batches.
      if(deps.apply){
        const applied=await deps.apply(b,result,evidence,deps.signal);
        if(applied==="graded")s.graded++;
        if(applied==="review")wait(b,"review","Automatic grade differs from the saved reference/manual grade.");
        await onPick(b.id);
      }else batch.push({b,result,evidence});
    }catch(e){
      if(deps.signal?.aborted)throw e;
      if(e instanceof SourceUnavailableError)wait(b,"stats",e.message);
      else s.errors.push(jobFailure(e,step,b));
    }finally{if(s.checked%50===0){await flush();await deps.progress?.(s);}}
  }
  await flush();
  step="settle parlays";deps.step?.(step);
  deps.signal?.throwIfAborted();
  await (deps.parlays||(()=>settleParlays(deps.signal,deps.step)))();
  await trace("grade and write complete",{status:"complete",ms:Date.now()-started,rows:s.graded});
  await deps.progress?.(s);
  if(s.errors.length)throw new AggregateError(s.errors, s.errors.map(failureText).join("\n\n"));
  return s;
}
