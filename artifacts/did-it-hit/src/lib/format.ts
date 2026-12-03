import type { League } from "@workspace/dih-api-client-react";

export const LEAGUES = ["NFL", "NBA", "MLB", "NHL", "WNBA"] as const;
export const BET_TYPES = [
  "moneyline",
  "spread",
  "total",
  "team_total",
  "player_prop",
  "period",
  "future",
  "parlay",
] as const;
export const RESULTS = ["pending", "win", "loss", "push", "void"] as const;

export const BET_TYPE_LABEL: Record<string, string> = {
  moneyline: "Moneyline",
  spread: "Spread",
  total: "Total",
  team_total: "Team total",
  player_prop: "Player prop",
  period: "Period",
  future: "Future",
  parlay: "Parlay",
};

export function errMsg(e: unknown): string {
  const d = (e as { data?: { error?: unknown } } | null)?.data;
  if (d && typeof d.error === "string") return d.error;
  const dd = d as { message?: unknown; detail?: unknown; error?: { message?: unknown } } | undefined;
  if (dd && typeof dd.message === "string") return dd.message;
  if (dd && typeof dd.detail === "string") return dd.detail;
  if (dd && dd.error && typeof dd.error === "object" && typeof dd.error.message === "string") return dd.error.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong.";
}

export function signed(n: number, digits = 2) {
  const v = Number.isFinite(n) ? n : 0;
  const s = Math.abs(v).toFixed(digits);
  if (v > 0) return `+${s}`;
  if (v < 0) return `\u2212${s}`;
  return s;
}

export function units(n: number) {
  return `${signed(n)}u`;
}

/** API returns percentage points (4.7 = 4.7%). */
export function pct(n: number, digits = 1, withSign = false) {
  const v = Number.isFinite(n) ? n : 0;
  return withSign ? `${signed(v, digits)}%` : `${v.toFixed(digits)}%`;
}

export function odds(n: number | null | undefined) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "\u2014";
  return n > 0 ? `+${Math.round(n)}` : `${Math.round(n)}`.replace("-", "\u2212");
}

export const AWAITING_LINE = "Awaiting line";

export function plClass(n: number | null | undefined) {
  if (n === null || n === undefined) return "text-muted-foreground";
  if (n > 0.0001) return "text-win";
  if (n < -0.0001) return "text-loss";
  return "text-muted-foreground";
}

export function fmtDate(iso: string | null | undefined, tz: string, withTime = true) {
  if (!iso) return "\u2014";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
      ...(withTime ? { hour: "numeric", minute: "2-digit", timeZoneName: "short" } : {}),
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function dayKey(iso: string, tz: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** datetime-local value (interpreted as UTC) -> ISO string */
export function utcInputToIso(v: string): string | null {
  if (!v) return null;
  const d = new Date(`${v.length === 16 ? v + ":00" : v}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function isoToUtcInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16);
}

export function nowUtcInput() {
  return new Date().toISOString().slice(0, 16);
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

/** Season derivation from an event start (UTC) and league config. */
export function deriveSeason(league: League | undefined, iso: string | null): string | null {
  if (!league || !iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const wraps = league.season_start_month > league.season_end_month;
  let startYear = y;
  if (wraps && m < league.season_start_month) startYear = m <= league.season_end_month ? y - 1 : y;
  const twoYear = league.earliest_season.includes("-");
  return twoYear ? `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}` : `${startYear}`;
}

export function seasonStartYear(season: string) {
  const n = parseInt(season.slice(0, 4), 10);
  return Number.isFinite(n) ? n : NaN;
}

export function seasonFloorOk(league: League | undefined, season: string) {
  if (!league) return true;
  return seasonStartYear(season) >= seasonStartYear(league.earliest_season);
}

export function seasonOptions(leagues: League[] | undefined) {
  const set = new Set<string>();
  const thisYear = new Date().getUTCFullYear();
  for (const l of leagues ?? []) {
    const start = seasonStartYear(l.earliest_season);
    for (let y = start; y <= Math.max(start, thisYear + 1); y++) {
      set.add(l.earliest_season.includes("-") ? `${y}-${String((y + 1) % 100).padStart(2, "0")}` : `${y}`);
    }
  }
  return [...set].sort();
}

export const MARKET_SUGGESTIONS: Record<string, string[]> = {
  moneyline: ["h2h"],
  spread: ["spreads"],
  total: ["totals"],
  team_total: ["team_totals"],
  player_prop: ["player_points", "player_rebounds", "player_assists", "player_pass_yds", "player_rush_yds", "player_strikeouts", "player_shots_on_goal"],
  period: ["h2h_q1", "spreads_h1", "totals_p1", "h2h_1st_5_innings"],
  future: ["outrights"],
  parlay: ["parlay"],
};
