import type { StoredBet } from "@workspace/dih-db";
import { InputError } from "./season";

const paths:Record<string,string>={NBA:"basketball/nba",MLB:"baseball/mlb",NHL:"hockey/nhl",WNBA:"basketball/wnba"};
const cache=new Map<string,{at:number;data:EspnEvent[]}>();
interface EspnEvent {
  id:string;date:string;season:{year:number;type:number};
  competitions:{competitors:{homeAway:string;team:{abbreviation:string;displayName:string;shortDisplayName:string}}[]}[];
}
export function espnSeason(league:string,year:number) {
  return ["NBA","NHL"].includes(league)?`${year-1}-${String(year).slice(-2)}`:String(year);
}
/** The provider season metadata, not calendar year, determines the game's allowed season. */
export async function matchLeagueSchedule(b:StoredBet) {
  if(!paths[b.league]||!b.commence_time||!b.event_name)throw new InputError("Game and start time required for schedule matching.");
  const [away,home]=b.event_name.split(" @ ");
  if(!away||!home)throw new InputError("Use Away @ Home (team abbreviations or full names) for automatic game matching.");
  const dates=[-1,0,1].map(delta=>new Date(+b.commence_time!+delta*86400000).toISOString().slice(0,10).replaceAll("-",""));
  const events:EspnEvent[]=[];
  for(const date of dates){
    const key=`${b.league}:${date}`,existing=cache.get(key);
    if(existing&&Date.now()-existing.at<300000){events.push(...existing.data);continue;}
    const res=await fetch(`https://site.api.espn.com/apis/site/v2/sports/${paths[b.league]}/scoreboard?dates=${date}&limit=1000`,
      {signal:AbortSignal.timeout(20000)});
    if(!res.ok)throw new InputError(`Schedule feed unavailable (HTTP ${res.status}); no game season inferred.`,502);
    const body=await res.json() as {events?:EspnEvent[]};
    if(!Array.isArray(body.events))throw new InputError("Invalid schedule feed; no game season inferred.");
    cache.set(key,{at:Date.now(),data:body.events});events.push(...body.events);
  }
  const same=(name:string,t:{abbreviation:string;displayName:string;shortDisplayName:string})=>
    [t.abbreviation,t.displayName,t.shortDisplayName].some(v=>v.toLowerCase()===name.toLowerCase());
  const matches=[...new Map(events.filter(e=>{
    const c=e.competitions?.[0]?.competitors||[],a=c.find(x=>x.homeAway==="away"),h=c.find(x=>x.homeAway==="home");
    return a&&h&&same(away,a.team)&&same(home,h.team)&&Math.abs(+new Date(e.date)-+b.commence_time!)<21600000;
  }).map(e=>[e.id,e])).values()];
  if(matches.length!==1)throw new InputError("Schedule game match is missing or ambiguous; review required.");
  const e=matches[0],season=espnSeason(b.league,e.season.year),type=e.season.type===2?"regular":e.season.type===3?"postseason":null;
  if(season!==b.season||!type||type!==b.season_type||Number(season.slice(0,4))<2026)
    throw new InputError(`Game belongs to ${season} (${type||"preseason"}), not the allowed selected season ${b.season}.`);
  const c=e.competitions[0].competitors,a=c.find(x=>x.homeAway==="away")!,h=c.find(x=>x.homeAway==="home")!;
  return {name:`${a.team.displayName} @ ${h.team.displayName}`,kickoff:e.date,id:`espn:${b.league}:${e.id}`};
}
