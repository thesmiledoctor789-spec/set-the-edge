import type { LeagueOverviewRosterPlayer } from "@workspace/api-client-react";

type ValueFields = Pick<LeagueOverviewRosterPlayer, "marketValueStatus" | "providerMarketValue" | "draftIquMarketValue" | "marketValue">;

export function money(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? "-" : Math.round(value).toLocaleString();
}

/** A player's trade value in this league, or null when there isn't one. */
/**
 * League-specific values (re-priced for the league's settings, or the user's own rankings), keyed by
 * canonical player id. The league page sets this while it is open; without it the synced market value shows.
 */
let leagueValues: ReadonlyMap<string, number> | null = null;
export function setLeagueValues(values: ReadonlyMap<string, number> | null): void { leagueValues = values; }

export function playerValue(player: ValueFields & { canonicalPlayerId?: string | null }): number | null {
  const id = player.canonicalPlayerId;
  if (leagueValues && id && leagueValues.has(id)) return leagueValues.get(id)!;
  if (player.marketValueStatus === "VALUE") return player.draftIquMarketValue ?? player.marketValue ?? null;
  if (player.marketValueStatus === "NON_FACTOR") return 0;
  return null;
}

export function LeaguePlayerValue({ player }: { player: ValueFields }) {
  const value = playerValue(player);
  if (value == null) return <span className="text-muted-foreground">-</span>;
  return <span className="tabular-nums">{money(value)}</span>;
}
