import type { StoredBet } from "@workspace/dih-db";
import { normalizePlayer, teamCode } from "./nfl-adapter";
import { sourceRequest, type SourceOptions } from "./settlement-source";

interface AthleteRow { athlete:{id:string;displayName:string}; stats:string[] }
interface EspnBox {
  header?:{id?:string;competitions?:{status?:{type?:{completed?:boolean}};competitors?:{homeAway:string;score:string;team:{abbreviation:string}}[]}[]};
  boxscore?:{players?:{team:{abbreviation:string};statistics:{name:string;labels:string[];athletes:AthleteRow[]}[]}[]};
  scoringPlays?:{text:string;scoringType?:{name:string};awayScore:number;homeScore:number}[];
}
export function espnAnytime(b:StoredBet,game:Record<string,string>,data:EspnBox) {
  const competition=data.header?.competitions?.[0];
  if(!competition?.status?.type?.completed)return null;
  if(!["home","away"].every(side=>competition.competitors?.some(c=>c.homeAway===side&&
    teamCode(c.team.abbreviation)===teamCode(game[side+"_team"])&&Number(c.score)===Number(game[side+"_score"]))))return null;
  const name=normalizePlayer(b.matched_player||b.player_name||"");
  const team=data.boxscore?.players?.find(t=>teamCode(t.team.abbreviation)===b.matched_team);
  if(!team||!name)return null;
  const appearances=team.statistics.flatMap(category=>category.athletes.filter(a=>normalizePlayer(a.athlete.displayName)===name).map(a=>({category,a})));
  if(!appearances.length)return null; // Absence from a box score never proves DNP.
  if(b.market_key!=="player_anytime_td"){
    if(b.line_point==null||!["over","under"].includes(b.side||""))return null;
    const stat=(categoryName:string,label:string,split?:number)=>{
      const category=team.statistics.find(c=>c.name===categoryName);
      if(!category)return null;
      const row=category.athletes.find(a=>normalizePlayer(a.athlete.displayName)===name),index=category.labels.indexOf(label);
      if(index<0)return null;
      if(!row)return 0;
      const raw=split===undefined?row.stats[index]:row.stats[index]?.split("/")[split];
      return raw?.trim()!==""&&Number.isFinite(Number(raw))?Number(raw):null;
    };
    const map:Record<string,()=>number|null>={
      player_pass_yds:()=>stat("passing","YDS"),player_pass_tds:()=>stat("passing","TD"),
      player_pass_attempts:()=>stat("passing","C/ATT",1),player_pass_completions:()=>stat("passing","C/ATT",0),
      player_pass_interceptions:()=>stat("passing","INT"),player_rush_yds:()=>stat("rushing","YDS"),
      player_reception_yds:()=>stat("receiving","YDS"),player_receptions:()=>stat("receiving","REC"),
      player_reception_longest:()=>stat("receiving","LONG"),
      player_rush_reception_yds:()=>{const r=stat("rushing","YDS"),s=stat("receiving","YDS");return r==null||s==null?null:r+s;},
    };
    const value=map[b.market_key]?.();
    if(value==null)return null;
    const margin=(value-b.line_point)*(b.side==="over"?1:-1);
    return {result:margin===0?"push":margin>0?"win":"loss",evidence:{source:"ESPN public final box score",event:game.espn,market:b.market_key,stat:value,participation_confirmed:true}};
  }
  for(const {category,a} of appearances){
    if(category.name==="passing")continue;
    const index=category.labels.indexOf("TD");
    if(index>=0&&Number(a.stats[index])>0)return {result:"win",evidence:{source:"ESPN public final box score",event:game.espn,athlete:a.athlete.id,category:category.name,tds:a.stats[index]}};
  }
  const plays=data.scoringPlays, last=plays?.at(-1);
  if(!last||last.homeScore!==Number(game.home_score)||last.awayScore!==Number(game.away_score))return null;
  // ESPN touchdown descriptions begin with the scorer, not the passer.
  // Refuse unknown descriptions rather than fabricate a no-TD grade.
  const tds=plays!.filter(p=>p.scoringType?.name==="touchdown");
  const scorers=tds.map(p=>p.text.match(/^(.+?) \d+ Yd (?:Rush|pass from|Pass From|.*Return|.*Recovery)/i)?.[1]);
  if(scorers.some(s=>!s))return null;
  return {result:scorers.some(s=>normalizePlayer(s!)===name)?"win":"loss",evidence:{source:"ESPN public final box score",event:game.espn,scoring_plays:tds.map(p=>p.text),participation_confirmed:true}};
}
export function espnLoader(options:SourceOptions) {
  const games=new Map<string,Promise<EspnBox>>();
  return async(b:StoredBet,game:Record<string,string>)=>{
    if(!/^\d+$/.test(game.espn||""))return null;
    if(!games.has(game.espn))games.set(game.espn,sourceRequest(
      `https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${game.espn}`,
      async r=>r.json() as Promise<EspnBox>,options));
    return espnAnytime(b,game,await games.get(game.espn)!);
  };
}
