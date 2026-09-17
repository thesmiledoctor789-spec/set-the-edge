import React from "react";
import { MarketValueCoverage, LeagueOverview } from "@workspace/api-client-react";

export function MarketValueCoverageInfo({ coverage, overview }: { coverage?: MarketValueCoverage, overview: LeagueOverview }) {
  if (!coverage) return null;
  
  const missingNames: string[] = [];
  if (coverage.missingCanonicalPlayerIds?.length) {
    const canonIdMap = new Map<string, string>();
    for (const roster of overview.rosters) {
      for (const player of roster.players) {
        if (player.canonicalPlayerId && player.displayName) {
          canonIdMap.set(player.canonicalPlayerId, player.displayName);
        }
      }
    }
    for (const id of coverage.missingCanonicalPlayerIds) {
      const name = canonIdMap.get(id);
      if (name && !missingNames.includes(name)) {
        missingNames.push(name);
      }
    }
  }

  return (
    <div className="space-y-4 mt-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
        <div className="bg-background rounded p-3 border shadow-sm">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider font-semibold mb-1">Market-Valued Positions</div>
          <div className="font-mono text-lg font-bold">{coverage.activeRosterPlayers ?? 0}</div>
        </div>
        <div className="bg-background rounded p-3 border shadow-sm">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider font-semibold mb-1">Calculation-ready</div>
          <div className="font-mono text-lg text-green-600 dark:text-green-500 font-bold">{coverage.valuedActiveCanonicalPlayers ?? 0}</div>
        </div>
        <div className="bg-background rounded p-3 border shadow-sm">
          <div className="text-muted-foreground text-[10px] uppercase tracking-wider font-semibold mb-1">Unavailable / invalid</div>
          <div className="font-mono text-lg text-destructive font-bold">{coverage.missingActiveCanonicalPlayers ?? 0}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="bg-background rounded p-2 border shadow-sm">
            <div className="text-muted-foreground text-[9px] uppercase tracking-wider font-semibold mb-1">Unresolved</div>
            <div className="font-mono text-sm text-warning font-bold">{coverage.unresolvedActivePlayers ?? 0}</div>
          </div>
          <div className="bg-background rounded p-2 border shadow-sm">
            <div className="text-muted-foreground text-[9px] uppercase tracking-wider font-semibold mb-1">Ambiguous</div>
            <div className="font-mono text-sm text-warning font-bold">{coverage.ambiguousActivePlayers ?? 0}</div>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Explicit zero values are valid. Players absent from the selected Stats Guy
        format are treated as $0/non-factor by DraftIQu, not as a provider-reported
        zero. Raw provider data is unchanged. K and DEF are excluded from
        market-value valuation; IR and taxi players are also excluded.
      </p>
      
      {missingNames.length > 0 && (
        <div className="text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">Unavailable / invalid players:</span> {missingNames.join(", ")}
          {coverage.missingCanonicalPlayerIds.length > missingNames.length && (
            <span> and {coverage.missingCanonicalPlayerIds.length - missingNames.length} more.</span>
          )}
        </div>
      )}
    </div>
  );
}