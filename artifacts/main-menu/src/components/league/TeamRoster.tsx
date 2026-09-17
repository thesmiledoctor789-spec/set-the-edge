import type { LeagueOverviewRoster, LeagueOverviewRosterPlayer, LeagueTeam } from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";
import { LeaguePlayerValue, money, StatsGuyCredit } from "./LeaguePlayerValue";

interface TeamRosterProps {
  roster: LeagueOverviewRoster;
  team?: LeagueTeam | null;
  compact?: boolean;
  onViewFull?: () => void;
}

function timestamp(value: string | null | undefined) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Unavailable";
}

function PlayerRow({ player, slot, compact }: { player: LeagueOverviewRosterPlayer; slot: string; compact?: boolean }) {
  return (
    <details className="group border-b border-border/40 last:border-0" data-testid={`player-${player.id}`}>
      <summary className="list-none cursor-pointer px-3 py-3 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary">
        <div className="flex items-start gap-3">
          <span className="w-12 shrink-0 rounded bg-muted/60 px-1 py-1 text-center text-[10px] font-bold uppercase">{slot}</span>
          <div className="min-w-0 flex-1">
            <span className="font-semibold text-sm break-words">{player.displayName || `Unresolved player · ${player.providerPlayerId || player.id}`}</span>
            <div className="text-xs text-muted-foreground mt-0.5">{player.position || "Position unknown"}{player.nflTeam ? ` · ${player.nflTeam}` : ""}</div>
            {!compact && <div className="mt-1 text-xs"><LeaguePlayerValue player={player} /></div>}
          </div>
          {!compact && <div className="text-right shrink-0"><div className="font-mono tabular-nums text-sm">{player.points == null || !Number.isFinite(player.points) ? "—" : player.points.toFixed(2)}</div><div className="text-[10px] uppercase text-muted-foreground">Points</div></div>}
        </div>
      </summary>
      <div className="px-4 pb-3 text-xs text-muted-foreground space-y-1">
        <p>Roster state: {player.rosterStatus || "Unknown"} · Lineup state: {player.lineupStatus || "Unknown"}</p>
        <p>Identity: {player.resolutionStatus || "Unknown"}</p>
        <p className="break-all">Provider player ID: {player.providerPlayerId || "Unavailable"}</p>
        {!compact && player.points == null && <p>Player points were not available in the persisted scoring-period data.</p>}
        {!compact && player.marketValueStatus === "NON_FACTOR" && <p>No value was returned for the selected Stats Guy format. This is a non-factor / $0 in DraftIQu calculations, not a literal Stats Guy $0 quote.</p>}
      </div>
    </details>
  );
}

export function TeamRoster({ roster, team, compact, onViewFull }: TeamRosterProps) {
  const matched = new Set<string>();
  const slots = roster.slots.map(slot => {
    const exact = roster.players.filter(p => slot.playerId ? p.id === slot.playerId : !!slot.providerPlayerId && p.providerPlayerId === slot.providerPlayerId);
    const player = exact.length === 1 && !matched.has(exact[0]!.id) ? exact[0] : undefined;
    if (player) matched.add(player.id);
    return { slot, player };
  });
  const remaining = roster.players.filter(p => !matched.has(p.id));
  const additionalStarters = remaining.filter(p => p.lineupStatus === "STARTER" && !["IR", "TAXI"].includes(p.rosterStatus));
  const other = remaining.filter(p => !additionalStarters.includes(p));
  const bench = other.filter(p => p.rosterStatus === "BENCH" || p.lineupStatus === "BENCH" && !["IR", "TAXI"].includes(p.rosterStatus));
  const ir = other.filter(p => p.rosterStatus === "IR");
  const taxi = other.filter(p => p.rosterStatus === "TAXI");
  const unassigned = other.filter(p => !bench.includes(p) && !ir.includes(p) && !taxi.includes(p));
  const section = (label: string, players: LeagueOverviewRosterPlayer[], slot: string) => (
    <section key={label}>
      <h4 className="bg-muted/30 px-3 py-2 text-xs font-semibold border-y border-border/50">{label} <span className="text-muted-foreground">({players.length})</span></h4>
      {players.map(player => <PlayerRow key={player.id} player={player} slot={slot} compact={compact} />)}
      {players.length === 0 && <p className="p-3 text-sm text-muted-foreground">No {label.toLowerCase()} players</p>}
    </section>
  );
  const freshness = roster.marketValueSnapshotFreshness;

  return (
    <div className="rounded-xl border border-border/60 bg-card overflow-hidden">
      <header className="p-4 border-b border-border/50 flex justify-between items-start gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-lg break-words">{team?.name || "Unknown Team"}</h3>
          {team?.managerName && <p className="text-sm text-muted-foreground break-words">Managed by {team.managerName}</p>}
          {!compact && <p className="text-xs text-muted-foreground mt-1">Latest persisted roster · {roster.scoringPeriod == null ? "Scoring period unavailable" : `Week ${roster.scoringPeriod} points`} · Captured {timestamp(roster.capturedAt)}</p>}
        </div>
        <div className="shrink-0 text-right">
          <Badge variant="outline">{roster.players.length} Players</Badge>
          {compact && onViewFull && <button data-testid="button-full-roster" onClick={onViewFull} className="block mt-2 text-xs text-primary underline">View Full Roster</button>}
        </div>
      </header>

      {!compact && <div className="p-4 space-y-3 border-b border-border/50">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[["Optimized Starting Market Value", roster.startingMarketValue], ["Optimized Bench Market Value", roster.benchMarketValue], ["Total Roster Market Value", roster.totalMarketValue]].map(([label, value]) => (
            <div key={String(label)} className="rounded-lg bg-muted/20 border border-border/40 p-3">
              <p className="text-[11px] text-muted-foreground">{label}</p>
              <p className="mt-1 font-mono text-xl tabular-nums text-primary">{money(value as number | null | undefined)}</p>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Totals use the same optimized legal lineup as Power Rankings, not necessarily the saved starters below. Optimized bench excludes optimized starters. Total is informational and excludes inactive IR/taxi players and K/DEF market valuation.</p>
        {roster.marketValueCalculationStatus && roster.marketValueCalculationStatus !== "READY" && <p role="status" className="text-xs text-warning">Market-value calculation {roster.marketValueCalculationStatus.toLowerCase().replaceAll("_", " ")}. Missing values are not fabricated.</p>}
        <StatsGuyCredit />
        <p className="text-xs text-muted-foreground">Provider values as of {timestamp(freshness?.providerValueAsOf)} · Retrieved {timestamp(freshness?.retrievedAt)}. These are the retained market values, not historical weekly valuations.</p>
        <p className="text-xs text-muted-foreground">Non-factor means no selected-format provider quote, interpreted as $0 only in DraftIQu calculations. K/DEF remain legal roster players but have no market valuation.</p>
      </div>}

      <div className={`grid grid-cols-1 ${compact ? "" : "lg:grid-cols-2"} divide-y divide-border/50 lg:divide-y-0 lg:divide-x`}>
        <section>
          <h4 className="bg-muted/30 px-3 py-2 text-xs font-semibold border-b border-border/50">Starters · Saved lineup</h4>
          {slots.map(({ slot, player }) => player ? <PlayerRow key={slot.slotIndex} player={player} slot={slot.slotName || "START"} compact={compact} /> : <div key={slot.slotIndex} className="p-3 text-sm text-muted-foreground border-b border-border/40 break-words">{slot.slotName || "Starter"} · {slot.providerPlayerId || slot.playerId ? `Player identity unavailable · ${slot.providerPlayerId || slot.playerId}` : "Empty"}</div>)}
          {additionalStarters.map(player => <PlayerRow key={player.id} player={player} slot="START" compact={compact} />)}
          {!slots.length && !additionalStarters.length && <p className="p-3 text-sm text-muted-foreground">No saved starter slots available</p>}
        </section>
        <div>
          {section("Bench", bench, "BN")}
          {ir.length > 0 && section("Injured Reserve", ir, "IR")}
          {taxi.length > 0 && section("Taxi Squad", taxi, "TAXI")}
          {unassigned.length > 0 && section("Other / Unassigned", unassigned, "OTHER")}
        </div>
      </div>
    </div>
  );
}