import { pool, type StoredBet } from "@workspace/dih-db";
import { cachedRequest, parsePrices, preferredPrice, type CreditContext, type OddsEvent, type Snapshot, type Price } from "./historical-odds";
import { audit, transaction } from "./bet-service";
import { decimalOdds } from "./math";
import { providerDate } from "./game-matching";
import { normalizePlayer, NFL_TEAMS } from "./nfl-adapter";
import { InputError } from "./season";

export const recentPost=(post:Date,now=Date.now())=>now-+post>=0&&now-+post<=600000;
export const liveEventsPath=(sport:string)=>`/v4/sports/${encodeURIComponent(sport)}/events?dateFormat=iso`;
export function eventOddsPath(sport:string,event:string,markets:string[],date?:string) {
  return `/v4/${date?"historical/":""}sports/${encodeURIComponent(sport)}/events/${encodeURIComponent(event)}/odds?${date?`date=${encodeURIComponent(providerDate(date))}&`:""}regions=us&markets=${[...new Set(markets)].sort().map(encodeURIComponent).join(",")}&oddsFormat=american`;
}
export const preferredBooks=async():Promise<string[]> =>
  (await pool.query("SELECT value FROM settings WHERE key='preferred_books'")).rows[0]?.value||["draftkings","fanduel","betmgm","caesars"];

export function selectPrice(event:OddsEvent,b:StoredBet,preferred:string[],allowAdjustment=false) {
  if(b.market_key==="player_anytime_td"){
    const parsed=parsePrices(event,b.matched_player||b.player_name||b.selection);
    const price=preferredPrice(parsed.prices,preferred);
    return parsed.ambiguous||price?.fuzzy||!price?undefined:{...price,point:b.line_point};
  }
  const prices:(Price & {point:number|null})[]=[];
  const alternate = b.market_key === "spreads" ? "alternate_spreads" :
    b.market_key === "totals" ? "alternate_totals" : `${b.market_key}_alternate`;
  for(const book of event.bookmakers||[])for(const market of book.markets.filter(m=>m.key===b.market_key||(allowAdjustment&&m.key===alternate)))
    for(const out of market.outcomes){
      const teamTotal=b.market_key==="team_totals";
      const wanted=teamTotal?b.side?.split("_")[1]:b.side==="home"?event.home_team:b.side==="away"?event.away_team:b.side;
      const nameMatch=normalizePlayer(out.name)===normalizePlayer(wanted||b.selection);
      const playerMatch=teamTotal?out.description===(b.side?.startsWith("home_")?event.home_team:event.away_team):!b.player_name||normalizePlayer(out.description||"")===normalizePlayer(b.matched_player||b.player_name);
      const pointMatches = b.line_point == null || out.point === b.line_point ||
        (allowAdjustment && out.point != null && Number.isFinite(out.point));
      if(nameMatch&&playerMatch&&pointMatches&&Number.isFinite(out.price)&&Math.abs(out.price)>=100)
        prices.push({book:book.key,title:book.title,player:out.description||out.name,odds:out.price,fuzzy:false,point:out.point??null});
    }
  // Prefer an exact offered point, then the nearest available alternate.
  // Book priority breaks ties; closing comparisons never adjust the point.
  const distance = (p:typeof prices[number]) => b.line_point == null ? 0 : Math.abs((p.point ?? Infinity)-b.line_point);
  const nearest = prices.length ? Math.min(...prices.map(distance)) : Infinity;
  const eligible = allowAdjustment ? prices.filter(p=>distance(p)===nearest) : prices;
  const chosen = preferredPrice(eligible,preferred);
  return eligible.find(p=>p===chosen);
}
export async function resolveLiveEvent(b:StoredBet,ctx:CreditContext) {
  const events=await cachedRequest<OddsEvent[]>(liveEventsPath(b.sport_key),1,ctx);
  if(!Array.isArray(events))throw new InputError("Invalid live events response.",502);
  const [away,home]=(b.event_name||"").split(" @ ");
  const matches=events.filter(e=> b.event_id?e.id===b.event_id:
    (e.away_team===(NFL_TEAMS[away]||away)&&e.home_team===(NFL_TEAMS[home]||home)&&
      b.commence_time&&Math.abs(+new Date(e.commence_time)-+b.commence_time)<21600000));
  if(matches.length!==1)throw new InputError("Game could not be resolved uniquely; review required.");
  if(+new Date(matches[0].commence_time)<=+b.posted_at)throw new InputError("Game started before post.");
  return matches[0];
}
export async function liveOpening(b:StoredBet,ctx:CreditContext,preferred:string[]) {
  const event=await resolveLiveEvent(b,ctx);
  const data=await cachedRequest<OddsEvent>(eventOddsPath(b.sport_key,event.id,[b.market_key]),1,ctx);
  const timestamp=ctx.capturedAt||new Date().toISOString();
  if(data.id!==event.id||+new Date(data.commence_time)<=Date.now())throw new InputError("Live odds event has started or does not match; no price applied.");
  const price=selectPrice(data,b,preferred,true);
  if(!price)throw new InputError("Player/selection not offered in live market; review required.");
  await transaction(async c=>{
    const current=(await c.query<StoredBet>("SELECT * FROM bets WHERE id=$1 FOR UPDATE",[b.id])).rows[0];
    if(!current||current.deleted_at||current.record_excluded)return;
    const adjusted = b.line_point != null && price.point != null && price.point !== b.line_point;
    const point = adjusted ? price.point : b.line_point;
    const oldPoint = String(b.line_point).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pointPattern = new RegExp(`(?<![\\d.])${b.line_point! >= 0 ? "\\+?" : ""}${oldPoint}(?![\\d.])`);
    const selection = adjusted
      ? (pointPattern.test(b.selection)
        ? b.selection.replace(pointPattern, old=>`${point! > 0 && old.startsWith("+") ? "+" : ""}${point}`)
        : `${b.selection} (market line ${point})`)
      : b.selection;
    await c.query(`UPDATE bets SET event_id=$2,verified_odds=$3,verified_book=$4,verified_snapshot_time=$5,
      line_status='found',line_reason=NULL,line_point=$6,selection=$7,
      matching_flags=CASE WHEN $8 AND NOT ('line adjusted to market'=ANY(matching_flags))
        THEN array_append(matching_flags,'line adjusted to market') ELSE matching_flags END
      WHERE id=$1`,[b.id,event.id,price.odds,price.book,timestamp,point,selection,adjusted]);
    if (adjusted) {
      await audit(c,b.id,"line_point",current.line_point,point,"line adjusted to market: matched the offered point or nearest available alternate.","scheduler");
      if (selection!==current.selection) await audit(c,b.id,"selection",current.selection,selection,"line adjusted to market.","scheduler");
    }
    await audit(c,b.id,"verified_line",null,{...price,snapshot:timestamp,event:event.id},"Automatic live odds on entry; snapshot is capture time, not a historical price at post.","scheduler");
  });
}
export async function captureSnapshot(b:StoredBet,markets:string[],ctx:CreditContext,historical:boolean,books?:string[]):Promise<Snapshot<OddsEvent>> {
  if(!b.event_id||!b.commence_time)throw new InputError("Matched provider event required.");
  const date=new Date(+b.commence_time-300000).toISOString();
  const selected=[...new Set((books||[b.verified_book!]).filter(Boolean))];
  const path=eventOddsPath(b.sport_key,b.event_id,markets,historical?date:undefined).replace("regions=us",selected.length?`bookmakers=${selected.map(encodeURIComponent).join(",")}`:"regions=us");
  const cost=markets.length*Math.max(1,Math.ceil(selected.length/10));
  const snap=historical?await cachedRequest<Snapshot<OddsEvent>>(path,10*cost,ctx):
    {data:await cachedRequest<OddsEvent>(path,cost,ctx),timestamp:ctx.capturedAt||new Date().toISOString()};
  if(snap.data?.id!==b.event_id||!Number.isFinite(+new Date(snap.timestamp))||
    +new Date(snap.timestamp)>=+b.commence_time||(historical&&+new Date(snap.timestamp)>+new Date(date)))
    throw new InputError("Invalid closing snapshot; no prices were applied.");
  return snap;
}
export async function applyClosing(b:StoredBet,snap:Snapshot<OddsEvent>,preferred:string[]) {
  const price=selectPrice(snap.data,b,[b.verified_book!,...preferred]);
  if(!price){
    await pool.query(`UPDATE bets SET matching_flags=array_append(matching_flags,'closing price unavailable')
      WHERE id=$1 AND NOT ('closing price unavailable'=ANY(matching_flags))`,[b.id]);
    return;
  }
  const clv=(decimalOdds(b.verified_odds!)/decimalOdds(price.odds)-1)*100;
  await transaction(async c=>{
    const updated=await c.query(`UPDATE bets SET closing_odds=$2,clv_pct=$3,
      matching_flags=CASE WHEN $4<>verified_book AND NOT ($5=ANY(matching_flags)) THEN array_append(matching_flags,$5) ELSE matching_flags END
      WHERE id=$1 AND closing_odds IS NULL AND NOT record_excluded AND deleted_at IS NULL RETURNING id`,
      [b.id,price.odds,clv,price.book,`closing comparison book: ${price.book}`]);
    if(updated.rowCount)await audit(c,b.id,"closing_line",null,{...price,snapshot:snap.timestamp,clv_pct:clv},
      "Automatic shared game closing snapshot; missed kickoffs use historical kickoff minus five minutes.","scheduler");
  });
}
