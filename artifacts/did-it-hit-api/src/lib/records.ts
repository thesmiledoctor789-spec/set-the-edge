import { pool, type StoredBet } from "@workspace/dih-db";
import { InputError, type LeagueConfig, validateSeason } from "./season";
import { isPriced, metrics, profit, trend } from "./math";

export type BetRow = StoredBet & { creator_name: string; creator_slug: string };
export const joinBets = "SELECT b.*, c.name AS creator_name, c.slug AS creator_slug FROM bets b JOIN creators c ON c.id=b.creator_id";
export const visiblePick = "(b.release_at IS NULL OR b.release_at<=now() OR b.commence_time<=now())";
export async function leagueConfigs() {
  return (await pool.query<LeagueConfig>("SELECT * FROM leagues ORDER BY CASE code WHEN 'NFL' THEN 1 WHEN 'NBA' THEN 2 WHEN 'MLB' THEN 3 WHEN 'NHL' THEN 4 ELSE 5 END")).rows;
}
export function publicBet(row: BetRow) {
  return { ...row, locked: row.locked || Boolean(row.commence_time && +row.commence_time <= Date.now()), profit: isPriced(row) ? profit(row.result, row.verified_odds) : null };
}
export async function betDetail(id: number, privateAccess=false) {
  const found = (await pool.query<BetRow>(`${joinBets} WHERE b.id=$1 ${privateAccess?"":`AND ${visiblePick}`}`,[id])).rows[0];
  if (!found) throw new InputError("Pick record not found.",404);
  const legs = (await pool.query<BetRow>(`${joinBets} WHERE b.parent_bet_id=$1 ${privateAccess?"":`AND ${visiblePick}`} ORDER BY b.id`,[id])).rows;
  const audit = (await pool.query(`SELECT a.* FROM bet_audit_log a JOIN bets b ON b.id=a.bet_id
    WHERE (b.id=$1 OR b.parent_bet_id=$1) ${privateAccess?"":`AND ${visiblePick}`} ORDER BY a.changed_at DESC,a.id DESC`,[id])).rows;
  return { bet: publicBet(found), legs: legs.map(publicBet), audit };
}
export async function filteredBets(q: Record<string, unknown>) {
  const params: unknown[] = [];
  const clauses: string[] = ["b.parent_bet_id IS NULL", "b.deleted_at IS NULL", visiblePick];
  if(q.history==="live"||q.history==="imported"){
    params.push(q.history);clauses.push(`b.entry_origin=$${params.length}`);
  }
  const legClauses: string[] = [];
  const allowed = { league:["NFL","NBA","MLB","NHL","WNBA"], season_type:["regular","postseason"], bet_type:["moneyline","spread","total","team_total","player_prop","period","future","parlay"] };
  for (const field of ["league","season","season_type","bet_type"] as const) {
    const value = q[field];
    if (value === undefined || value === "" || value === "all") continue;
    if (typeof value !== "string") throw new InputError(`Invalid ${field} filter.`);
    if (field !== "season" && !allowed[field].includes(value)) throw new InputError(`Unsupported ${field} filter.`);
    if (field === "season" && !/^\d{4}(-\d{2})?$/.test(value)) throw new InputError("Invalid season filter.");
    params.push(value);
    legClauses.push(`l.${field}=$${params.length}`);
  }
  if (q.week !== undefined && q.week !== "") {
    const week = Number(q.week);
    if (!Number.isSafeInteger(week) || week < 1 || week > 60) throw new InputError("Week must be a whole number from 1 to 60.");
    params.push(week);
    legClauses.push(`l.week=$${params.length}`);
  }
  // Match all league/season/type conditions against the SAME leg, then count
  // a qualifying parlay once. A parent uses its first leg only for storage.
  if (legClauses.length) clauses.push(`((${legClauses.join(" AND ").replaceAll("l.","b.")}) OR (b.is_parlay AND EXISTS (SELECT 1 FROM bets l WHERE l.parent_bet_id=b.id AND ${legClauses.join(" AND ")})))`);
  if (q.creator_id !== undefined && q.creator_id !== "") {
    const id = Number(q.creator_id);
    if (!Number.isSafeInteger(id) || id<1) throw new InputError("Invalid creator.");
    params.push(id); clauses.push(`b.creator_id=$${params.length}`);
  }
  if (q.result && q.result !== "all") {
    if (!["pending","win","loss","push","void"].includes(String(q.result))) throw new InputError("Invalid result filter.");
    params.push(q.result); clauses.push(`b.result=$${params.length}`);
  }
  const windows: Record<string,number> = {"7d":7,"30d":30,"90d":90};
  if (q.timeframe && q.timeframe !== "all") {
    const days = windows[String(q.timeframe)];
    if (!days) throw new InputError("Invalid timeframe.");
    params.push(new Date(Date.now()-days*86400_000)); clauses.push(`b.posted_at >= $${params.length}`);
  }
  return (await pool.query<BetRow>(`${joinBets} WHERE ${clauses.join(" AND ")} ORDER BY b.posted_at DESC,b.id DESC`,params)).rows;
}
export function summary(bets: BetRow[]) { return { metrics: metrics(bets), trend: trend(bets) }; }
export function breakdown(bets: BetRow[], field: "league"|"bet_type"|"month") {
  const groups = new Map<string,BetRow[]>();
  for (const bet of bets) {
    const key = field === "month" ? new Date(bet.posted_at).toISOString().slice(0,7) : bet[field];
    groups.set(key,[...(groups.get(key)||[]),bet]);
  }
  return [...groups.entries()].map(([label,rows])=>({label,metrics:metrics(rows)}));
}
export async function checkEligible(league: string, input: Parameters<typeof validateSeason>[0]) {
  const config = (await leagueConfigs()).find(c=>c.code===league);
  if (!config) throw new InputError("Choose one of NFL, NBA, MLB, NHL or WNBA.");
  return validateSeason(input, config);
}
