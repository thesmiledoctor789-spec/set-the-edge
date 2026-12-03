import { pool, type StoredBet } from "@workspace/dih-db";
import { audit, transaction } from "./bet-service";
import { estimateReport, eventsPath, latestReport, matchEligible, oddsPath, saveReport } from "./game-matching";
import { cachedRequest, CreditLimitError, parsePrices, preferredPrice, type CreditContext, type OddsEvent, type Snapshot } from "./historical-odds";
import { oddsKey } from "./odds-key";
import { creditLimits } from "./verification-limits";
import { leagueAdapters } from "./nfl-adapter";
import { leagueConfigs } from "./records";
import { InputError } from "./season";
import { decimalOdds } from "./math";
import type { MatchRow, Report } from "./verification-types";

export interface RunInput {run_id:number;action:"test"|"all"|"closing";bet_id?:number;approved_credits:number;resume?:boolean;confirmation:"APPROVE PAID LOOKUP"}
function eventMatches(event:OddsEvent,row:MatchRow) {
  const adapter=leagueAdapters.NFL;
  const [away,home]=(row.game||"").split(" @ ");
  return event.away_team===adapter.teams[away]&&event.home_team===adapter.teams[home]&&row.kickoff&&
    Math.abs(+new Date(event.commence_time)-+new Date(row.kickoff))<=21600000;
}
async function updateLine(row:MatchRow,event:OddsEvent,snapshot:Snapshot<OddsEvent>,player:string,hours:number,preferred:string[]) {
  const parsed=parsePrices(snapshot.data,player);
  if(parsed.ambiguous){if(!row.flags.includes("ambiguous odds player"))row.flags.push("ambiguous odds player");return false;}
  const price=preferredPrice(parsed.prices,preferred);if(!price)return false;
  if(price.fuzzy){if(!row.flags.includes("fuzzy odds player; review required"))row.flags.push("fuzzy odds player; review required");return false;}
  const requested=+new Date(row.posted_at)+hours*3600000;
  if(!Number.isFinite(+new Date(snapshot.timestamp))||+new Date(snapshot.timestamp)>requested||!row.kickoff||+new Date(snapshot.timestamp)>=+new Date(row.kickoff))
    throw new InputError("Provider snapshot is invalid or at/after kickoff; price was not applied.",502);
  if(hours)row.flags.push(`line taken ${hours} hours after post`);
  await transaction(async c=>{
    const b=(await c.query("SELECT * FROM bets WHERE id=$1 FOR UPDATE",[row.bet_id])).rows[0];
    if(!b||b.deleted_at||b.record_excluded)throw new InputError("Pick is deleted or excluded; price was not applied.",409);
    await c.query(`UPDATE bets SET event_id=$2,verified_odds=$3,verified_book=$4,verified_snapshot_time=$5,
      line_status='found',line_reason=NULL,matching_flags=$6 WHERE id=$1`,
      [row.bet_id,event.id,price.odds,price.book,snapshot.timestamp,row.flags]);
    await audit(c,row.bet_id,"verified_line",{odds:b.verified_odds,book:b.verified_book},{odds:price.odds,book:price.book,snapshot:snapshot.timestamp,event:event.id},"Historical Odds API snapshot; original hand grade preserved.");
  });
  row.verified_odds=price.odds;row.verified_book=price.book;row.snapshot_time=snapshot.timestamp;row.line_status="found";return true;
}
export async function lookupRow(row:MatchRow,ctx:CreditContext,preferred:string[]) {
  if(row.line_status==="found")return;
  const canonical=(await pool.query("SELECT matched_player FROM bets WHERE id=$1",[row.bet_id])).rows[0]?.matched_player||row.player;
  const data=await cachedRequest<Snapshot<OddsEvent[]>>(eventsPath(row.posted_at),1,ctx);
  if(!Array.isArray(data.data))throw new InputError("Invalid historical events response.",502);
  let events:OddsEvent[];
  if(row.game){
    events=data.data.filter(e=>eventMatches(e,row));
    if(events.length!==1){row.flags.push(events.length?"ambiguous provider event":"provider event not found");await notFound(row,"provider event not found");return;}
    if(+new Date(events[0].commence_time)<=+new Date(row.posted_at)){
      row.excluded=true;row.flags.push("game started before post");
      await transaction(async c=>{
        await c.query("UPDATE bets SET record_excluded=true,matching_flags=$2 WHERE id=$1",[row.bet_id,row.flags]);
        await audit(c,row.bet_id,"record_excluded",false,true,"Provider kickoff is before the post; grade retained but removed from the record.");
      });
      return;
    }
  } else if(!row.team)events=data.data; // player fallback, validated against free schedule before applying
  else {await notFound(row,"no game this week");return;}
  const fallback=!row.game;
  const source=fallback?await leagueAdapters.NFL.load(row.season):null;
  const config=fallback?(await leagueConfigs()).find(x=>x.code==="NFL")!:null;
  let sawMarket=false;
  for(const event of events){
    let fallbackGame;
    if(fallback){
      fallbackGame=source!.games.find(g=>g.season===row.season&&g.week===row.week&&g.type==="regular"&&g.kickoff&&
        leagueAdapters.NFL.teams[g.away]===event.away_team&&leagueAdapters.NFL.teams[g.home]===event.home_team&&Math.abs(+new Date(g.kickoff)-+new Date(event.commence_time))<=21600000);
      if(!fallbackGame?.kickoff||Number(fallbackGame.season)<Number(config!.earliest_season)||+new Date(fallbackGame.kickoff)<+new Date(config!.earliest_season_start_date)||+new Date(fallbackGame.kickoff)<=+new Date(row.posted_at)||+new Date(event.commence_time)<=+new Date(row.posted_at))continue;
    }
    // event id is known before pricing; persist it for shared closing estimates/cache.
    if(!fallback)await pool.query("UPDATE bets SET event_id=$2 WHERE id=$1",[row.bet_id,event.id]);
    for(let hour=0;hour<=12;hour++){
      const date=new Date(+new Date(row.posted_at)+hour*3600000).toISOString();
      const kickoff=fallbackGame?.kickoff||row.kickoff;
      if(!kickoff||+new Date(date)>=Math.min(+new Date(kickoff),+new Date(event.commence_time)))break;
      const snapshot=await cachedRequest<Snapshot<OddsEvent>>(oddsPath(event.id,date),10,ctx);
      if(snapshot.data?.id!==event.id)throw new InputError("Historical snapshot event does not match the requested game.",502);
      const parsed=parsePrices(snapshot.data,canonical);sawMarket ||= parsed.marketPresent;
      if(fallback){
        if(parsed.prices.length&&!parsed.ambiguous&&!parsed.prices.some(p=>p.fuzzy)){
          row.game=`${fallbackGame!.away} @ ${fallbackGame!.home}`;row.kickoff=kickoff;
          row.flags.push("player found via event fallback; team unresolved");
          await transaction(async c=>{
            await c.query("UPDATE bets SET event_name=$2,commence_time=$3,schedule_game_id=$4,event_id=$5 WHERE id=$1",[row.bet_id,row.game,kickoff,fallbackGame!.id,event.id]);
            await audit(c,row.bet_id,"fallback_game",null,{game:row.game,kickoff,event:event.id},"Player found in historical event outcomes; schedule season/week validated; roster team unresolved.");
          });
        }else if(parsed.marketPresent)break;
        else continue;
      }
      if(await updateLine(row,event,snapshot,canonical,hour,preferred))return;
      if(parsed.marketPresent){
        const reason=parsed.prices.some(p=>p.fuzzy)?"fuzzy odds player; review required":parsed.ambiguous?"ambiguous odds player":"player not offered at post time";
        await notFound(row,reason);return;
      }
    }
    if(!fallback)break;
  }
  await notFound(row,sawMarket?"player not offered at post time":"market unavailable within 12 hours or before kickoff");
}
async function notFound(row:MatchRow,reason:string) {
  row.line_status="not_found";if(!row.flags.includes(reason))row.flags.push(reason);
  await transaction(async c=>{
    const b=(await c.query("SELECT line_status,line_reason FROM bets WHERE id=$1 FOR UPDATE",[row.bet_id])).rows[0];
    await c.query("UPDATE bets SET line_status='not_found',line_reason=$2,matching_flags=$3 WHERE id=$1",[row.bet_id,reason,row.flags]);
    if(b?.line_status!=="not_found"||b?.line_reason!==reason)
      await audit(c,row.bet_id,"line_lookup",b,{status:"not_found",reason},"Historical line unavailable; original result unchanged; excluded from units.");
  });
}
export async function closingRow(row:MatchRow,ctx:CreditContext,preferred:string[]) {
  if(!row.kickoff||row.line_status!=="found"||row.verified_odds===null)return;
  const b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1",[row.bet_id])).rows[0];
  if(!b.event_id)return;
  const date=new Date(+new Date(row.kickoff)-300000).toISOString();
  const snap=await cachedRequest<Snapshot<OddsEvent>>(oddsPath(b.event_id,date),10,ctx);
  if(snap.data?.id!==b.event_id||!Number.isFinite(+new Date(snap.timestamp))||+new Date(snap.timestamp)>+new Date(date))throw new InputError("Invalid closing snapshot.",502);
  // Compare same book where possible; disclose a different-book comparison.
  const parsed=parsePrices(snap.data,b.matched_player||row.player),price=preferredPrice(parsed.prices,[row.verified_book!,...preferred]);
  if(!price||price.fuzzy||parsed.ambiguous){row.flags.push("closing price unavailable");return;}
  if(price.book!==row.verified_book)row.flags.push(`closing comparison book: ${price.book}`);
  row.closing_odds=price.odds;row.clv_pct=(decimalOdds(row.verified_odds)/decimalOdds(price.odds)-1)*100;
  await transaction(async c=>{
    await c.query("UPDATE bets SET closing_odds=$2,clv_pct=$3,matching_flags=$4 WHERE id=$1",[row.bet_id,row.closing_odds,row.clv_pct,row.flags]);
    if(b.closing_odds!==row.closing_odds)await audit(c,row.bet_id,"closing_line",b.closing_odds,{odds:price.odds,book:price.book,snapshot:snap.timestamp,clv_pct:row.clv_pct},"Historical closing snapshot at five minutes before scheduled kickoff; CLV=(entry decimal / closing decimal - 1) × 100.");
  });
}
export async function startVerification(input:RunInput) {
  if(!oddsKey())throw new InputError("Configure ODDS_API_KEY securely before paid lookups. No paid requests were made.",503);
  const lock=await pool.connect();
  let acquired=false;
  try{
    acquired=(await lock.query("SELECT pg_try_advisory_lock(761239) AS ok")).rows[0].ok;
    if(!acquired)throw new InputError("A verification action is already running.",409);
    const r=await latestReport();
    if(!r.id||r.id!==input.run_id||r.status==="empty")throw new InputError("Run a fresh dry run before approval.",409);
    if(input.confirmation!=="APPROVE PAID LOOKUP")throw new InputError("Explicit paid lookup approval is required.");
    const caps=await creditLimits(),hardCap=input.action==="closing"?caps.closing:caps.opening;
    if(!Number.isSafeInteger(input.approved_credits)||input.approved_credits<0||input.approved_credits>hardCap)
      throw new InputError(`Approval exceeds the saved hard cap (${hardCap}). Raise the cap explicitly in admin settings first.`);
    if(input.resume && (r.action!==input.action||!["paused","failed"].includes(r.status)))
      throw new InputError("Only a paused or failed run of the same action can be resumed.",409);
    if(input.resume && input.approved_credits<r.usage.spent)
      throw new InputError("Resume cap cannot be lower than credits already spent in this run.");
    let rows=r.rows.filter(matchEligible);
    if(input.action==="test"){rows=rows.filter(x=>x.bet_id===(input.resume?r.test_bet_id:input.bet_id));if(rows.length!==1)throw new InputError("Choose one eligible pick for the test.");}
    if(input.action==="closing")rows=rows.filter(x=>x.line_status==="found");
    if(!rows.length)throw new InputError("No eligible picks for this action.");
    const preferred=(await pool.query("SELECT value FROM settings WHERE key='preferred_books'")).rows[0]?.value||["draftkings","fanduel","betmgm","caesars"];
    if(!input.resume){
      r.usage={spent:0,used:null,remaining:null,cache_hits:0};r.progress={completed:0,total:rows.length};r.completed_ids=[];
    }
    r.completed_ids ||= [];
    rows=rows.filter(x=>!r.completed_ids!.includes(x.bet_id));
    // Review tables are flagged-first, but paid execution must not let a
    // speculative multi-event fallback consume the budget before known games.
    rows.sort((a,b)=>Number(Boolean(b.game&&b.team))-Number(Boolean(a.game&&a.team))||a.week-b.week||a.bet_id-b.bet_id);
    if(input.action==="test"&&!input.resume)r.test_bet_id=input.bet_id;
    r.status="running";r.action=input.action;r.approved_cap=input.approved_credits;r.caps=caps;r.errors=[];
    await saveReport(r);
    const ctx:CreditContext={approved:input.approved_credits,usage:r.usage,onProgress:()=>saveReport(r)};
    // Keep the session lock until all shared-cache work is finished.
    void (async()=>{
      try{
        for(const row of rows){
          // Re-check mutable exclusion/deletion under the lock before any request.
          const live=(await pool.query("SELECT deleted_at,record_excluded FROM bets WHERE id=$1",[row.bet_id])).rows[0];
          if(!live||live.deleted_at||live.record_excluded){r.progress.completed++;r.completed_ids!.push(row.bet_id);continue;}
          if(input.action==="closing")await closingRow(row,ctx,preferred);else await lookupRow(row,ctx,preferred);
          r.progress.completed++;r.completed_ids!.push(row.bet_id);await saveReport(r);
        }
        r.status="complete";
      }catch(e){r.status=e instanceof CreditLimitError?"paused":"failed";r.errors.push((e as Error).message);}
      finally{try{await estimateReport(r);await saveReport(r);}finally{await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}}
    })();
    return r;
  }catch(e){if(acquired)await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();throw e;}
}
export async function cachedDetails(betId:number) {
  const b=(await pool.query<StoredBet>("SELECT * FROM bets WHERE id=$1",[betId])).rows[0];
  if(!b)throw new InputError("Pick not found.",404);
  const snapshots=(await pool.query(`SELECT endpoint,raw_json,usage,fetched_at FROM odds_cache
    WHERE endpoint LIKE $1 OR endpoint=$2 ORDER BY fetched_at`,[b.event_id?`%/events/${b.event_id}/odds?%`:"",eventsPath(b.posted_at.toISOString())])).rows;
  return {snapshots,prices:snapshots.map(s=>({endpoint:s.endpoint,...parsePrices(s.raw_json.response?.data||{},b.matched_player||b.player_name||b.selection)}))};
}
