import type { LeagueOverviewRosterPlayer } from "@workspace/api-client-react";

type ValueFields = Pick<LeagueOverviewRosterPlayer, "marketValueStatus" | "providerMarketValue" | "draftIquMarketValue" | "marketValue">;

export function money(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? "-" : Math.round(value).toLocaleString();
}

/** A player's trade value in this league, or null when there isn't one. */
export function playerValue(player: ValueFields): number | null {
  if (player.marketValueStatus === "VALUE") return player.draftIquMarketValue ?? player.marketValue ?? null;
  if (player.marketValueStatus === "NON_FACTOR") return 0;
  return null;
}

export function LeaguePlayerValue({ player }: { player: ValueFields }) {
  const value = playerValue(player);
  if (value == null) return <span className="text-muted-foreground">-</span>;
  return <span className="tabular-nums">{money(value)}</span>;
}
