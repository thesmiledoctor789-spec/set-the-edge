import type { QueryClient } from "@tanstack/react-query";
import {
  getGetAdminSessionQueryKey,
  getGetBetQueryKey,
  getGetConfigQueryKey,
  getGetLeaderboardQueryKey,
  getListBetsQueryKey,
  getListCreatorsQueryKey,
  type AppConfig,
  type Bet,
  type BetUpdate,
  type LegInput,
} from "@workspace/dih-api-client-react";
import { deriveSeason, isoToUtcInput, seasonFloorOk, utcInputToIso } from "@/lib/format";

export type LegDraft = {
  league: string;
  season: string;
  season_type: string;
  event_name: string;
  commence_time: string; // UTC datetime-local
  bet_type: string;
  market_key: string;
  selection: string;
  player_name: string;
  line_point: string;
  side: string;
  verified_odds: string;
  result: string;
};

export const emptyLeg = (): LegDraft => ({
  league: "NFL",
  season: "",
  season_type: "regular",
  event_name: "",
  commence_time: "",
  bet_type: "moneyline",
  market_key: "h2h",
  selection: "",
  player_name: "",
  line_point: "",
  side: "",
  verified_odds: "",
  result: "pending",
});

export function betToDraft(b: Bet): LegDraft {
  return {
    league: b.league,
    season: b.season,
    season_type: b.season_type,
    event_name: b.event_name ?? "",
    commence_time: isoToUtcInput(b.commence_time),
    bet_type: b.bet_type,
    market_key: b.market_key,
    selection: b.selection,
    player_name: b.player_name ?? "",
    line_point: b.line_point == null ? "" : String(b.line_point),
    side: b.side ?? "",
    verified_odds: b.verified_odds == null ? "" : String(b.verified_odds),
    result: b.result ?? "pending",
  };
}

const numOrNull = (s: string) => (s.trim() === "" ? null : Number(s));

export function validOdds(s: string) {
  const n = Number(s);
  return s.trim() !== "" && Number.isFinite(n) && Math.abs(n) >= 100;
}

export function seasonHint(config: AppConfig | undefined, d: LegDraft) {
  const lg = config?.leagues.find((l) => l.code === d.league);
  const derived = deriveSeason(lg, utcInputToIso(d.commence_time));
  return { lg, derived };
}

export function validateLeg(d: LegDraft, config: AppConfig | undefined): string | null {
  if (!d.event_name.trim()) return "Event name is required.";
  if (!utcInputToIso(d.commence_time)) return "Event start time (UTC) is required.";
  if (!d.season.trim()) return "Season is required.";
  const { lg, derived } = seasonHint(config, d);
  if (!seasonFloorOk(lg, d.season)) return `${d.league} tracking starts with the ${lg?.earliest_season} season. ${d.season} is too early.`;
  if (lg && derived && derived !== d.season) return `This game belongs to ${derived}, not ${d.season}.`;
  const commence = utcInputToIso(d.commence_time);
  if (lg && commence && commence.slice(0,10) < lg.earliest_season_start_date) return `${d.league} games before ${lg.earliest_season_start_date} are outside the allowed season floor.`;
  if (!d.market_key.trim()) return "Market key is required.";
  if (!d.selection.trim()) return "Selection is required.";
  if (d.verified_odds.trim() && !validOdds(d.verified_odds)) return "Manual price must be American odds like -110 or +145, or left blank.";
  if (d.line_point.trim() && !Number.isFinite(Number(d.line_point))) return "Line must be a number.";
  return null;
}

export function draftToLeg(d: LegDraft): LegInput {
  return {
    league: d.league as LegInput["league"],
    season: d.season.trim(),
    season_type: d.season_type as LegInput["season_type"],
    event_name: d.event_name.trim(),
    commence_time: utcInputToIso(d.commence_time) ?? "",
    bet_type: d.bet_type as LegInput["bet_type"],
    market_key: d.market_key.trim(),
    selection: d.selection.trim(),
    player_name: d.player_name.trim() || null,
    line_point: numOrNull(d.line_point),
    side: d.side.trim() || null,
    verified_odds: numOrNull(d.verified_odds),
    result: d.result as LegInput["result"],
  };
}

/** Fields that differ between original bet and draft, as a BetUpdate. */
/** API-managed prices (not manual/demo) are never sent: the backend rejects overrides. */
export function isManualPrice(b: Pick<Bet, "line_status" | "is_demo">) {
  return b.line_status === "manual" || Boolean(b.is_demo);
}

export function diffLeg(b: Bet, d: LegDraft): BetUpdate {
  const next = draftToLeg(d);
  const out: Record<string, unknown> = {};
  const keys = Object.keys(next) as (keyof LegInput)[];
  for (const k of keys) {
    const before = (b as unknown as Record<string, unknown>)[k] ?? null;
    const after = (next as unknown as Record<string, unknown>)[k] ?? null;
    if (k === "verified_odds" && !isManualPrice(b)) continue;
    if (k === "commence_time") {
      if (new Date(String(before)).getTime() !== new Date(String(after)).getTime()) out[k] = after;
      continue;
    }
    if (before !== after) out[k] = after;
  }
  return out as BetUpdate;
}

export function parlayAmerican(legs: LegDraft[]) {
  let dec = 1;
  for (const l of legs) {
    const o = Number(l.verified_odds);
    if (!validOdds(l.verified_odds)) return null;
    dec *= o > 0 ? 1 + o / 100 : 1 + 100 / Math.abs(o);
  }
  if (dec <= 1) return null;
  return dec >= 2 ? Math.round((dec - 1) * 100) : Math.round(-100 / (dec - 1));
}

export function invalidateAll(qc: QueryClient, betId?: number) {
  qc.invalidateQueries({predicate:q=>typeof q.queryKey[0]==="string"&&(/^\/api\/dih\/admin\/bets/.test(q.queryKey[0])||q.queryKey[0].startsWith("/api/dih/creator/"))});
  qc.invalidateQueries({ queryKey: ["admin", "social-cards"] });
  qc.invalidateQueries({ queryKey: getListBetsQueryKey() });
  qc.invalidateQueries({ queryKey: getGetLeaderboardQueryKey() });
  qc.invalidateQueries({ queryKey: getListCreatorsQueryKey() });
  qc.invalidateQueries({ queryKey: getGetConfigQueryKey() });
  qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith("/api/dih/creators/") });
  if (betId) qc.invalidateQueries({ queryKey: getGetBetQueryKey(betId) });
  qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && /^\/api\/dih\/bets\/\d+$/.test(q.queryKey[0] as string) });
}

export function invalidateSession(qc: QueryClient) {
  qc.removeQueries({predicate:q=>typeof q.queryKey[0]==="string"&&(
    q.queryKey[0].startsWith("/api/dih/creator/")||q.queryKey[0].startsWith("/api/dih/admin/bets")||/^\/api\/dih\/admin\/creators\/.*\/access/.test(q.queryKey[0]))});
  qc.removeQueries({ queryKey: ["admin", "social-cards"] });
  qc.invalidateQueries({ queryKey: getGetAdminSessionQueryKey() });
}

export function hasStarted(iso: string | undefined | null) {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) && t <= Date.now();
}
