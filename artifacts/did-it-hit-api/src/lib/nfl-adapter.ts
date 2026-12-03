import { readFile } from "node:fs/promises";
import { cachedSource } from "./settlement-source";
export { SourceNotPublishedError } from "./settlement-source";
import { InputError } from "./season";
import type { Candidate } from "./verification-types";

export const NFL_TEAMS:Record<string,string> = {
  ARI:"Arizona Cardinals",ATL:"Atlanta Falcons",BAL:"Baltimore Ravens",BUF:"Buffalo Bills",
  CAR:"Carolina Panthers",CHI:"Chicago Bears",CIN:"Cincinnati Bengals",CLE:"Cleveland Browns",
  DAL:"Dallas Cowboys",DEN:"Denver Broncos",DET:"Detroit Lions",GB:"Green Bay Packers",
  HOU:"Houston Texans",IND:"Indianapolis Colts",JAX:"Jacksonville Jaguars",KC:"Kansas City Chiefs",
  LA:"Los Angeles Rams",LAC:"Los Angeles Chargers",LV:"Las Vegas Raiders",MIA:"Miami Dolphins",
  MIN:"Minnesota Vikings",NE:"New England Patriots",NO:"New Orleans Saints",NYG:"New York Giants",
  NYJ:"New York Jets",PHI:"Philadelphia Eagles",PIT:"Pittsburgh Steelers",SEA:"Seattle Seahawks",
  SF:"San Francisco 49ers",TB:"Tampa Bay Buccaneers",TEN:"Tennessee Titans",WAS:"Washington Commanders",
};
const aliases:Record<string,string>={LAR:"LA",OAK:"LV",SD:"LAC",STL:"LA",JAC:"JAX",WSH:"WAS"};
export const teamCode=(s:string)=>aliases[s]||s;
export function normalizePlayer(s:string) {
  return s.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase()
    .replace(/[.'’\-]/g,"").replace(/\b(jr|sr|ii|iii|iv)\b/g,"").replace(/\s+/g," ").trim();
}
export function similarity(a:string,b:string) {
  a=normalizePlayer(a);b=normalizePlayer(b);
  const d=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    let diagonal=d[0];d[0]=i;
    for(let j=1;j<=b.length;j++){const old=d[j];d[j]=Math.min(d[j]+1,d[j-1]+1,diagonal+(a[i-1]===b[j-1]?0:1));diagonal=old;}
  }
  return 1-d[b.length]/Math.max(a.length,b.length,1);
}
export function csvObjects(text:string):Record<string,string>[] {
  const rows:string[][]=[];let row:string[]=[],v="",q=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){if(c==='"'&&text[i+1]==='"'){v+='"';i++;}else if(c==='"')q=false;else v+=c;}
    else if(c==='"')q=true;
    else if(c===","||c==="\n"||c==="\r"){row.push(v);v="";if(c!==","){if(c==="\r"&&text[i+1]==="\n")i++;if(row.some(Boolean))rows.push(row);row=[];}}
    else v+=c;
  }
  if(q)throw new InputError("Malformed nflverse CSV.",502);
  if(v||row.length){row.push(v);rows.push(row);}
  const headers=rows.shift()?.map(x=>x.replace(/^\uFEFF/,""))||[];
  return rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]||""])));
}
export async function dailyFile(name:string,url:string,maxAge=86400000) {
  const file=await cachedSource(name,url,maxAge);
  return {text:await readFile(file.path,"utf8"),at:file.at};
}
export interface Game { id:string; season:string; week:number; type:string; away:string; home:string; kickoff:string|null }
export interface LeagueAdapter {
  code:string; sportKey:string; teams:Record<string,string>;
  load(season:string,minimumSeason?:number):Promise<{roster:Record<string,string>[];games:Game[];sources:{roster:string;schedule:string}}>;
  candidates(player:string,season:string,week:number,roster:Record<string,string>[],seasonType?:string):Candidate[];
}
export function candidates(player:string,season:string,week:number,roster:Record<string,string>[],seasonType="regular"):Candidate[] {
  const rows=roster.filter(r=>r.season===season&&Number(r.week)===week && (!r.game_type||r.game_type===(seasonType==="postseason"?"POST":"REG")));
  const unique=new Map<string,Candidate>();
  for(const r of rows){
    const score=similarity(player,r.full_name);if(score<.85)continue;
    const c={player:r.full_name,team:teamCode(r.team),position:r.position,score};
    unique.set(c.player+"|"+c.team,c);
  }
  const all=[...unique.values()];
  const exact=all.filter(c=>c.score===1);
  return (exact.length?exact:all).sort((a,b)=>b.score-a.score || Number(["QB","RB","WR","TE"].includes(b.position))-Number(["QB","RB","WR","TE"].includes(a.position)));
}
// NFL schedule gametime is America/New_York wall time, including international games.
export function easternKickoff(day:string,time:string):string|null {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}/.test(time))return null;
  const wall=Date.parse(`${day}T${time.slice(0,5)}:00Z`);let instant=wall;
  const fmt=new Intl.DateTimeFormat("en-GB",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
  for(let i=0;i<3;i++){
    const p=Object.fromEntries(fmt.formatToParts(instant).map(x=>[x.type,x.value]));
    instant+=wall-Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  }
  return new Date(instant).toISOString();
}
export const nflAdapter:LeagueAdapter={
  code:"NFL",sportKey:"americanfootball_nfl",teams:NFL_TEAMS,candidates,
  async load(season,minimumSeason=2026){
    if(!/^\d{4}$/.test(season)||Number(season)<Math.max(2024,minimumSeason))throw new InputError(`NFL seasons must start in ${Math.max(2024,minimumSeason)} or later.`);
    const [r,s]=await Promise.all([
      dailyFile(`roster_weekly_${season}.csv`,`https://github.com/nflverse/nflverse-data/releases/download/weekly_rosters/roster_weekly_${season}.csv`),
      dailyFile("games.csv","https://github.com/nflverse/nfldata/raw/master/data/games.csv"),
    ]);
    const roster=csvObjects(r.text);
    const games=csvObjects(s.text).filter(g=>g.season===season&&["REG","POST"].includes(g.game_type)).map(g=>({
      id:g.game_id,season:g.season,week:Number(g.week),type:g.game_type==="REG"?"regular":"postseason",
      away:teamCode(g.away_team),home:teamCode(g.home_team),kickoff:easternKickoff(g.gameday,g.gametime),
    }));
    return {roster,games,sources:{roster:r.at,schedule:s.at}};
  },
};
// Future leagues register their own weekly roster/schedule implementation here.
export const leagueAdapters:Record<string,LeagueAdapter>={NFL:nflAdapter};
export function matchGame(team:string,week:number,type:string,posted:string,games:Game[]) {
  const choices=games.filter(g=>g.week===week&&g.type===type&&(g.home===team||g.away===team));
  const flags:string[]=[];
  if(choices.length!==1)flags.push(choices.length?"ambiguous game":"no game this week");
  const game=choices.length===1?choices[0]:null;
  if(game&&!game.kickoff)flags.push("kickoff unavailable");
  const excluded=Boolean(game?.kickoff&&+new Date(game.kickoff)<=+new Date(posted));
  if(excluded)flags.push("game started before post");
  return {game,flags,excluded};
}
