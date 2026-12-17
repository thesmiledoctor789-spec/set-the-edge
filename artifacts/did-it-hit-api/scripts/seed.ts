import { pool } from "@workspace/dih-db";
import { createPick } from "../src/lib/bet-service";
import { logger } from "../src/lib/logger";
import type { BetInput, LegInput } from "@workspace/dih-api-zod";

// Only this development seed owns initial league configuration. Runtime reads
// the config table, so new leagues do not require scattered allowlist edits.
const config = [
  ["NFL","americanfootball_nfl","2026","2026-09-09",9,2],
  ["NBA","basketball_nba","2026-27","2026-10-20",10,6],
  ["MLB","baseball_mlb","2026","2026-03-25",3,11],
  ["NHL","icehockey_nhl","2026-27","2026-09-29",9,6],
  ["WNBA","basketball_wnba","2026","2026-05-08",5,11],
];
try {
  for (const league of config) await pool.query(
    "INSERT INTO leagues(code,sport_key,earliest_season,earliest_season_start_date,season_start_month,season_end_month) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(code) DO NOTHING",league);
  await pool.query("INSERT INTO settings(key,value) VALUES('preferred_books',$1::jsonb) ON CONFLICT(key) DO NOTHING",[
    JSON.stringify(["draftkings","fanduel","betmgm","williamhill_us","espnbet"])]);
  const initialized=(await pool.query("SELECT 1 FROM settings WHERE key IN ('demo_seeded','demo_cleared')")).rowCount;
  if (!initialized) {
    // Recover an interrupted first seed, never touch non-demo rows.
    await pool.query("DELETE FROM bet_audit_log WHERE bet_id IN (SELECT id FROM bets WHERE is_demo)");
    await pool.query("DELETE FROM bets WHERE is_demo");
    await pool.query("DELETE FROM creators c WHERE is_demo AND NOT EXISTS(SELECT 1 FROM bets WHERE creator_id=c.id)");
    const people=[
      {name:"Alex Morgan",slug:"alex-morgan",handle:"@alexfindstheline",bio:"Fictional demo creator. A patient, numbers-first approach across football, basketball and baseball. All picks shown are sample data."},
      {name:"Jordan Ellis",slug:"jordan-ellis",handle:"@jordanontheboard",bio:"Fictional demo creator. Watching the board across all five leagues, one documented pick at a time. These are illustrative records, not real recommendations."},
    ];
    const events: LegInput[] = [
      {league:"MLB",season:"2026",season_type:"regular",event_name:"New York vs. San Francisco",commence_time:"2026-07-14T23:10:00Z",bet_type:"moneyline",market_key:"h2h",selection:"New York moneyline",verified_odds:-125},
      {league:"WNBA",season:"2026",season_type:"regular",event_name:"Las Vegas vs. New York",commence_time:"2026-08-08T23:00:00Z",bet_type:"player_prop",market_key:"player_points",selection:"A. Wilson over 24.5 points",player_name:"A. Wilson",side:"over",line_point:24.5,verified_odds:-110},
      {league:"MLB",season:"2026",season_type:"regular",event_name:"Los Angeles vs. San Diego",commence_time:"2026-08-19T23:00:00Z",bet_type:"spread",market_key:"spreads",selection:"Los Angeles -1.5",line_point:-1.5,verified_odds:135},
      {league:"WNBA",season:"2026",season_type:"postseason",event_name:"Indiana vs. Minnesota",commence_time:"2026-09-20T19:00:00Z",bet_type:"total",market_key:"totals",selection:"Over 163.5",side:"over",line_point:163.5,verified_odds:-110},
      {league:"NFL",season:"2026",season_type:"regular",event_name:"Kansas City vs. Buffalo",commence_time:"2026-09-27T20:25:00Z",bet_type:"spread",market_key:"spreads",selection:"Kansas City -3.5",line_point:-3.5,verified_odds:-110},
      {league:"NFL",season:"2026",season_type:"regular",event_name:"Baltimore vs. Cincinnati",commence_time:"2026-10-04T17:00:00Z",bet_type:"player_prop",market_key:"player_pass_yds",selection:"L. Jackson over 225.5 passing yards",player_name:"L. Jackson",side:"over",line_point:225.5,verified_odds:105},
      {league:"MLB",season:"2026",season_type:"postseason",event_name:"Philadelphia vs. Los Angeles",commence_time:"2026-10-12T23:00:00Z",bet_type:"total",market_key:"totals",selection:"Under 8.5",side:"under",line_point:8.5,verified_odds:-115},
      {league:"NHL",season:"2026-27",season_type:"regular",event_name:"Edmonton vs. Vancouver",commence_time:"2026-10-17T23:00:00Z",bet_type:"player_prop",market_key:"player_shots_on_goal",selection:"C. McDavid over 3.5 shots",player_name:"C. McDavid",side:"over",line_point:3.5,verified_odds:120},
      {league:"NHL",season:"2026-27",season_type:"regular",event_name:"Toronto vs. Montreal",commence_time:"2026-10-19T23:00:00Z",bet_type:"moneyline",market_key:"h2h",selection:"Toronto moneyline",verified_odds:-140},
      {league:"NBA",season:"2026-27",season_type:"regular",event_name:"Boston vs. New York",commence_time:"2026-10-21T23:30:00Z",bet_type:"total",market_key:"totals",selection:"Over 221.5",line_point:221.5,side:"over",verified_odds:-110},
      {league:"NBA",season:"2026-27",season_type:"regular",event_name:"Denver vs. Oklahoma City",commence_time:"2026-10-23T01:00:00Z",bet_type:"player_prop",market_key:"player_rebounds",selection:"N. Jokic over 11.5 rebounds",line_point:11.5,side:"over",verified_odds:110},
      {league:"NFL",season:"2026",season_type:"regular",event_name:"Green Bay vs. Chicago",commence_time:"2026-10-25T20:25:00Z",bet_type:"moneyline",market_key:"h2h",selection:"Chicago moneyline",verified_odds:145},
    ];
    for (let p=0;p<people.length;p++) {
      const person=people[p]!;
      const creator=(await pool.query("INSERT INTO creators(name,slug,handle,bio,is_demo) VALUES($1,$2,$3,$4,true) RETURNING id",
        [person.name,person.slug,person.handle,person.bio])).rows[0];
      for (let i=0;i<events.length;i++) {
        const event=events[i]!;
        const result = p===0
          ? (["win","win","loss","win","win","loss","push","win","loss","win","win","win"] as const)[i]!
          : (["win","loss","win","loss","loss","win","void","loss","win","win","loss","win"] as const)[i]!;
        const id=await createPick({...event,creator_id:creator.id,result,
          posted_at:new Date(+new Date(event.commence_time)-4*3600_000).toISOString(),
          reason:"Fictional sample result for demonstrating the manual ledger.",
          notes:"DEMO - fictional pick, matchup/date and result. Manually recorded prices; not API-verified."},true);
        await pool.query("UPDATE bets SET settled_at=commence_time+interval '3 hours' WHERE id=$1",[id]);
      }
      // An open 2026 postseason pick in January 2027 proves that season is
      // not simply commence_time's calendar year.
      await createPick({creator_id:creator.id,league:"NFL",season:"2026",season_type:"postseason",
        event_name:"NFL postseason - sample matchup",commence_time:"2027-01-17T21:30:00Z",
        posted_at:"2026-10-26T12:00:00Z",bet_type:"future",market_key:"outrights",
        selection:p===0?"Kansas City to advance":"Buffalo to advance",verified_odds:p===0?160:185,
        notes:"DEMO - fictional open postseason pick, not a real scheduled matchup."},true);
      const today="2026-10-26";
      await createPick({creator_id:creator.id,league:"NBA",season:"2026-27",season_type:"regular",
        event_name:"Boston vs. Miami",commence_time:`${today}T23:30:00Z`,posted_at:`${today}T12:00:00Z`,
        bet_type:"spread",market_key:"spreads",selection:"Boston -4.5",line_point:-4.5,verified_odds:-110,
        notes:"DEMO - fictional open pick illustrating overlapping selections."},true);
      if (p===0) {
        const legs=[events[9]!,events[8]!].map(l=>({...l,result:"win" as const}));
        const first=legs[1]!;
        const parlay:BetInput={...first,creator_id:creator.id,posted_at:"2026-10-19T12:00:00Z",
          bet_type:"parlay",market_key:"parlay",selection:"Two-leg cross-league parlay",verified_odds:227.27,
          legs,reason:"Fictional manual sample parlay.",notes:"DEMO - fictional parlay. Manual leg prices, no API verification."};
        const id=await createPick(parlay,true);
        await pool.query("UPDATE bets SET settled_at=commence_time+interval '3 hours' WHERE id=$1 OR parent_bet_id=$1",[id]);
      }
    }
    await pool.query("INSERT INTO settings(key,value) VALUES('demo_seeded','true'::jsonb)");
  }
  logger.info("Development league configuration and fictional demo data are ready.");
} finally { await pool.end(); }
