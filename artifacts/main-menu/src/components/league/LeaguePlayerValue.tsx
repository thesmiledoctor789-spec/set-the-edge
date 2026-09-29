import type { LeagueOverviewRosterPlayer } from "@workspace/api-client-react";

type ValueFields = Pick<LeagueOverviewRosterPlayer, "marketValueStatus" | "providerMarketValue" | "draftIquMarketValue" | "marketValue">;

export function money(value: number | null | undefined) {
  return value == null || !Number.isFinite(value) ? "Unavailable" : `$${value.toLocaleString()}`;
}

export function LeaguePlayerValue({ player }: { player: ValueFields }) {
  if (player.marketValueStatus === "NON_FACTOR") {
    return <span className="text-muted-foreground" title="No selected-format provider value. Non-factor / $0 in DraftIQu market-value calculations.">Non-factor · $0<span className="sr-only"> in DraftIQu calculations, not a provider quote</span></span>;
  }
  if (player.marketValueStatus === "EXCLUDED_POSITION") return <span className="text-muted-foreground">Excluded (K/DEF)</span>;
  if (player.marketValueStatus === "VALUE") return <span className="font-mono tabular-nums">{money(player.draftIquMarketValue ?? player.marketValue)}</span>;
  if (player.marketValueStatus === "AMBIGUOUS" || player.marketValueStatus === "UNRESOLVED") return <span className="text-warning">Identity unresolved</span>;
  if (player.marketValueStatus === "INVALID") return <span className="text-warning">Invalid value</span>;
  return <span className="text-muted-foreground">Unavailable</span>;
}

export function StatsGuyCredit() {
  return <p className="text-xs text-muted-foreground">Market-value source: <a data-testid="link-stats-guy" href="https://statsguyfantasy.com" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">Stats Guy Fantasy</a>, derived from trade data. League IQ adapts these values for league settings and calculates team totals; it is not a separate market feed.</p>;
}