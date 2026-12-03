import { pool, type StoredBet } from "@workspace/dih-db";
import type { LivePickInput } from "@workspace/dih-api-zod";
import { nflAdapter, normalizePlayer } from "./nfl-adapter";
import { InputError } from "./season";
import { audit, transaction } from "./bet-service";
import { liveEventsPath, eventOddsPath, selectPrice, preferredBooks } from "./automatic-odds";
import { cachedRequest, type CreditContext, type OddsEvent } from "./historical-odds";
import { NFL_TEAMS } from "./nfl-adapter";

export const entryMarkets=Object.entries({
  player_anytime_td:"Anytime TD",player_pass_yds:"Pass Yds",player_pass_tds:"Pass TDs",
  player_rush_yds:"Rush Yds",player_reception_yds:"Rec Yds",player_receptions:"Receptions",
  player_rush_reception_yds:"Rush + Rec Yds",player_pass_attempts:"Pass Attempts",
  player_pass_completions:"Completions",player_pass_interceptions:"Interceptions",
  player_reception_longest:"Longest Reception",spreads:"Spread",totals:"Total",h2h:"Moneyline",team_totals:"Team Total",
}).map(([key,label])=>({key,label}));
export const entryBooks=Object.entries({draftkings:"DraftKings",fanduel:"FanDuel",betmgm:"BetMGM",williamhill_us:"Caesars",
  espnbet:"ESPN BET / theScore Bet",fanatics:"Fanatics",betrivers:"BetRivers",hardrockbet:"Hard Rock",
  pick6:"DraftKings Pick6",prizepicks:"PrizePicks",underdog:"Underdog Fantasy"}).map(([key,label])=>({key,label}));
export async function entryData() {
  const date=new Date(),season=String(date.getUTCMonth()<3?date.getUTCFullYear()-1:date.getUTCFullYear());
  const data=await nflAdapter.load(season);
  const games=data.games.filter(g=>g.kickoff).map(g=>({...g,kickoff:g.kickoff!,started:+new Date(g.kickoff!)<=Date.now()}));
  const current=games.filter(g=>!g.started).sort((a,b)=>+new Date(a.kickoff)-+new Date(b.kickoff))[0];
  return {...data,games,season,current_week:current?.week||18};
}
export async function entryRoster(gameId:string) {
  const data=await entryData(),game=data.games.find(g=>g.id===gameId);
  if(!game)throw new InputError("Game not found.",404);
  const eligible=data.roster.filter(r=>Number(r.week)<=game.week);
  // Use the latest published weekly roster as a whole. Taking each player's
  // last-ever row would incorrectly retain players already released/traded.
  const latestWeek=Math.max(...eligible.map(r=>Number(r.week)));
  const latest=new Map<string,Record<string,string>>();
  for(const r of eligible.filter(r=>Number(r.week)===latestWeek))latest.set(r.gsis_id||r.full_name,r);
  const players=[...latest.values()].filter(r=>[game.home,game.away].includes(r.team))
    .map(r=>({name:r.full_name,team:r.team,position:r.position}));
  return players.sort((a,b)=>Number(["QB","RB","WR","TE"].includes(b.position))-Number(["QB","RB","WR","TE"].includes(a.position))||a.name.localeCompare(b.name));
}
export function validateLivePick(input:LivePickInput,kickoff:string,now=Date.now()) {
  if(+new Date(kickoff)<=now)throw new InputError("This game has already kicked off.");
  if(!Number.isFinite(+new Date(input.release_at))||+new Date(input.release_at)>+new Date(kickoff))throw new InputError("Goes public must be no later than kickoff.");
  if(!Number.isFinite(input.units)||input.units<.1||input.units>10||Math.abs(input.units*10-Math.round(input.units*10))>1e-8)throw new InputError("Units must be 0.1–10, with one decimal place.");
  if(!Number.isInteger(input.odds_taken)||Math.abs(input.odds_taken)<100||Math.abs(input.odds_taken)>1e6)throw new InputError("Enter valid American odds.");
  if(!entryMarkets.some(m=>m.key===input.market_key)||!entryBooks.some(b=>b.key===input.book))throw new InputError("Choose a supported market and book.");
  const side=input.side.toLowerCase();
  if(input.market_key==="player_anytime_td"&&side!=="yes")throw new InputError("Anytime TD uses Yes.");
  if(["spreads","h2h"].includes(input.market_key)&&!["home","away"].includes(side))throw new InputError("Choose a team.");
  if(!["h2h","spreads","player_anytime_td","team_totals"].includes(input.market_key)&&!["over","under"].includes(side))throw new InputError("Choose Over or Under.");
  if(input.market_key==="team_totals"&&!/^(home|away)_(over|under)$/.test(side))throw new InputError("Choose a team and Over/Under.");
  if(!["h2h","player_anytime_td"].includes(input.market_key)&&!Number.isFinite(input.line_point))throw new InputError("A numeric line is required.");
}
export async function postLivePick(creatorId:number,input:LivePickInput,actor:string,grant?:{userId:string;email:string}) {
  const data=await entryData(),game=data.games.find(g=>g.id===input.game_id);
  if(!game)throw new InputError("Select a scheduled NFL game.");
  validateLivePick(input,game.kickoff);
  const player=input.market_key.startsWith("player_")?(await entryRoster(game.id)).find(p=>normalizePlayer(p.name)===normalizePlayer(input.player_name||"")):undefined;
  if(input.market_key.startsWith("player_")&&!player)throw new InputError("Choose a player on one of this game's current rosters.");
  const posted=new Date(),side=input.side.toLowerCase();
  const selection=[player?.name||`${game.away} @ ${game.home}`,entryMarkets.find(m=>m.key===input.market_key)!.label,side,input.line_point].filter(v=>v!==undefined).join(" ");
  const base={creator_id:creatorId,league:"NFL",sport_key:"americanfootball_nfl",season:game.season,season_type:game.type,
    week:game.week,posted_at:posted,commence_time:new Date(game.kickoff),event_name:`${game.away} @ ${game.home}`,
    market_key:input.market_key,side,line_point:input.line_point??null,selection,
    player_name:player?.name??null,matched_player:player?.name??null,matched_team:player?.team??null, event_id:null} as StoredBet;
  // Live quotes share the paid-job lock and fail-closed provider cache. No hidden retry.
  const lock=await pool.connect();
  let quote:ReturnType<typeof selectPrice>,event:OddsEvent|undefined,quoteTime:string|undefined,reason:string|undefined;
  const ctx:CreditContext={approved:3,usage:{spent:0,used:null,remaining:null,cache_hits:0},cacheNamespace:`creator-live:${Math.floor(Date.now()/15000)}`};
  try {
    if(!(await lock.query("SELECT pg_try_advisory_lock(761239) ok")).rows[0].ok)throw new InputError("Odds verification is busy. Please retry shortly.",409);
    const events=await cachedRequest<OddsEvent[]>(liveEventsPath(base.sport_key),1,ctx);
    event=events.find(e=>e.away_team===(NFL_TEAMS[game.away]||game.away)&&e.home_team===(NFL_TEAMS[game.home]||game.home)&&Math.abs(+new Date(e.commence_time)-+base.commence_time!)<60000);
    if(!event)reason="No live provider event is currently offered.";
    else {
      const books=[...new Set([input.book,...await preferredBooks()])].slice(0,10);
      const path=eventOddsPath(base.sport_key,event.id,[input.market_key]).replace("regions=us",`bookmakers=${books.map(encodeURIComponent).join(",")}`);
      const odds=await cachedRequest<OddsEvent>(path,1,ctx);
      const selected={...odds,bookmakers:odds.bookmakers?.filter(b=>b.key===input.book)};
      quote=selectPrice(selected,base,[input.book],true)||selectPrice(odds,base,await preferredBooks(),true);
      quoteTime=ctx.capturedAt;
      if(!quote)reason="Selected market is not currently offered; price remains unverified.";
    }
  } finally {await lock.query("SELECT pg_advisory_unlock(761239)");lock.release();}
  validateLivePick(input,game.kickoff); // A request that spans kickoff cannot post.
  const adjusted=quote?.point!=null&&base.line_point!=null&&quote.point!==base.line_point;
  const flags=adjusted?["line adjusted to market"]:[];
  const state=!quote?"unverified":quote.book!==input.book?"unverified book":
    Math.abs(quote.odds-input.odds_taken)<=10?"verified":"price differs from market";
  if(state==="price differs from market")flags.push(state);
  return transaction(async c=>{
    const owner=(await c.query("SELECT active,creator_access_enabled FROM creators WHERE id=$1 FOR SHARE",[creatorId])).rows[0];
    if(!owner?.active)throw new InputError("Creator access is no longer active.",403);
    if(grant&&(!owner.creator_access_enabled||!(await c.query("SELECT 1 FROM creator_emails WHERE creator_id=$1 AND email=$2 AND user_id=$3",[creatorId,grant.email,grant.userId])).rowCount))
      throw new InputError("Creator access was revoked. No pick was posted.",403);
    const record=(await c.query(`INSERT INTO bets
      (creator_id,league,sport_key,season,season_type,week,event_name,commence_time,posted_at,release_at,entry_origin,
      bet_type,market_key,selection,player_name,matched_player,matched_team,matched_opponent,schedule_game_id,event_id,
      side,line_point,units,odds_taken,taken_book,verified_odds,verified_point,verified_book,verified_snapshot_time,
      price_verification,line_status,line_reason,automation_status,matching_flags,locked)
      VALUES($1,'NFL','americanfootball_nfl',$2,$3,$4,$5,$6,$7,$8,'live',$9,$10,$11,$12,$12,$13,$14,$15,$16,
      $17,$18,$19,$20,$21,$22,$29,$23,$24,$25,$26,$27,'ready',$28,true) RETURNING id`,
      [creatorId,game.season,game.type,game.week,base.event_name,base.commence_time,posted,new Date(Math.max(+posted,+new Date(input.release_at))),
        input.market_key.startsWith("player_")?"player_prop":({h2h:"moneyline",spreads:"spread",totals:"total",team_totals:"team_total"} as Record<string,string>)[input.market_key],
        input.market_key,adjusted?selection.replace(String(input.line_point),String(quote!.point)):selection,
        player?.name??null,player?.team??null,player?(player.team===game.home?game.away:game.home):null,game.id,event?.id??null,
        side,quote?.point??input.line_point??null,input.units,input.odds_taken,input.book,quote?.odds??null,quote?.book??null,quoteTime??null,
        state,quote?"found":"not_found",reason??null,flags,quote?.point??null])).rows[0];
    await c.query("UPDATE creators SET verified_submitter=true WHERE id=$1",[creatorId]);
    await audit(c,record.id,"created",null,{selection,units:input.units,odds_taken:input.odds_taken,verified_odds:quote?.odds??null,posted_at:posted,release_at:input.release_at},
      "Self-submitted live; server timestamp, stake and selection locked.",actor);
    return record.id as number;
  });
}
