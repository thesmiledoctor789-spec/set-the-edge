// Player detail drawer. Identity → Vegas FP + overall/pos rank → per-platform
// ADP + Vegas-vs-ADP → per-market breakdown (each book's line/odds/timestamp,
// consensus, and source tag VEGAS vs "<Platform> fallback"). Uses "market
// disagreement" language — never claims Vegas is objectively correct.
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PositionPill, ValueBadge } from "@/components/ValueBadge";
import { fmtNumber, timeAgo } from "@/lib/format";
import {
  PLATFORMS,
  platformMeta,
  type PlatformId,
} from "@/lib/market/marketModels";
import {
  MARKET_KEYS,
  MARKET_LABELS,
  type MarketKey,
  type PropsPlayer,
} from "@/lib/props/propsModels";
import type { BoardPlayer } from "@/lib/vegas/board";
import { MARKET_TO_STAT, type StatSource } from "@/lib/vegas/projectionEngine";
import {
  scoringStatsForPosition,
  type ProjectionStats,
} from "@/lib/scoring/types";

/** Human labels for every projected stat field. */
const STAT_LABELS: Record<keyof ProjectionStats, string> = {
  passingYards: "Passing Yards",
  passingTds: "Passing TDs",
  interceptions: "Interceptions",
  passingAttempts: "Passing Attempts",
  completions: "Completions",
  rushingAttempts: "Rushing Attempts",
  rushingYards: "Rushing Yards",
  rushingTds: "Rushing TDs",
  receptions: "Receptions",
  receivingTargets: "Targets",
  receivingYards: "Receiving Yards",
  receivingTds: "Receiving TDs",
  fumblesLost: "Fumbles Lost",
};

/** Human labels for a book's stored source field. */
const SOURCE_LABELS: Record<string, string> = {
  sportsgameodds: "SportsGameOdds",
  odds_api: "Odds API",
  seed: "Seed",
  admin_upload: "Admin upload",
};

function fmtOdds(odds: number | null): string {
  if (odds == null) return "—";
  return odds > 0 ? `+${odds}` : `${odds}`;
}

export function PlayerDetail({
  player,
  propsPlayer,
  focusPlatform,
  onClose,
}: {
  player: BoardPlayer | null;
  propsPlayer: PropsPlayer | undefined;
  focusPlatform: PlatformId;
  onClose: () => void;
}) {
  if (!player) return null;
  const fallbackLabel = platformMeta(focusPlatform).label;

  return (
    <Sheet open={!!player} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        aria-describedby={undefined}
        className="w-full overflow-y-auto sm:max-w-md"
        data-testid="player-detail"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="flex items-baseline gap-2 text-left">
            <span className="font-display text-2xl font-extrabold">
              {player.name}
            </span>
            <PositionPill position={player.position} />
            <span className="text-sm font-medium text-muted-foreground">
              {player.nflTeam || "FA"}
            </span>
          </SheetTitle>
        </SheetHeader>

        <div className="space-y-5 px-4 pb-8">
          {/* Vegas summary */}
          <Section title="Vegas Projection">
            <div className="grid grid-cols-3 gap-2">
              <Stat label="Vegas FP" value={fmtNumber(player.fantasyPoints)} />
              <Stat label="Overall" value={`#${player.overallRank}`} />
              <Stat
                label="Positional"
                value={`${player.position}${player.positionRank}`}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Coverage:{" "}
              <span className="font-bold text-foreground">
                {player.coverage.vegasStatCount +
                  player.coverage.fallbackStatCount}
                /{player.coverage.scoringStatCount} stats
              </span>{" "}
              available ({player.coverage.vegasStatCount} Vegas ·{" "}
              {player.coverage.fallbackStatCount} {fallbackLabel} ·{" "}
              {player.coverage.unavailableStatCount} unavailable). Fantasy
              points are computed over available stats only.
            </p>
          </Section>

          {/* Complete final projected stat table for the position */}
          <Section title="Projected Stats (final)">
            <div className="divide-y divide-border/40 rounded-md border border-border/50">
              {scoringStatsForPosition(player.position).map((field) => {
                const source: StatSource = player.statSources[field];
                const value = player.stats[field];
                return (
                  <div
                    key={field}
                    className="flex items-center justify-between px-2.5 py-1.5 text-sm"
                    data-testid={`stat-row-${field}`}
                  >
                    <span className="font-medium">{STAT_LABELS[field]}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono">
                        {source === "unavailable" || value === undefined
                          ? "—"
                          : fmtNumber(value)}
                      </span>
                      <SourceTag source={source} fallbackLabel={fallbackLabel} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] italic text-muted-foreground">
              Unavailable stats are not invented as zero — they simply have no
              Vegas market and no {fallbackLabel} projection.
            </p>
          </Section>

          {/* Vegas vs ADP by platform */}
          <Section title="Vegas vs ADP by Platform">
            <div className="space-y-1.5">
              {PLATFORMS.map((meta) => {
                const cmp = player.comparisons[meta.id];
                if (!meta.available) {
                  return (
                    <div
                      key={meta.id}
                      className="flex items-center justify-between text-sm"
                    >
                      <span className="font-medium">{meta.label}</span>
                      <span className="text-xs italic text-muted-foreground">
                        {meta.unavailableNote ?? "Unavailable"}
                      </span>
                    </div>
                  );
                }
                return (
                  <div
                    key={meta.id}
                    className="flex items-center justify-between text-sm"
                  >
                    <span className="font-medium">{meta.label}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-muted-foreground">
                        {cmp?.platformPositionRank != null
                          ? `${player.position}${cmp.platformPositionRank}`
                          : "no ADP"}
                      </span>
                      <ValueBadge comparison={cmp} />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="text-[11px] italic text-muted-foreground">
              Values reflect market disagreement, not a claim that Vegas is
              correct.
            </p>
          </Section>

          {/* Per-market breakdown */}
          <Section title="Betting Markets">
            {!propsPlayer || Object.keys(propsPlayer.markets).length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No sportsbook markets for this player — every stat uses{" "}
                {fallbackLabel} projections.
              </p>
            ) : (
              <div className="space-y-3">
                {MARKET_KEYS.filter((k) => propsPlayer.markets[k]).map((k) => {
                  const m = propsPlayer.markets[k]!;
                  const statField = MARKET_TO_STAT[k];
                  const source: StatSource = player.statSources[statField];
                  return (
                    <div
                      key={k}
                      className="rounded-md border border-border/50 p-2.5"
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span className="text-sm font-bold">
                          {MARKET_LABELS[k]}
                        </span>
                        <SourceTag source={source} fallbackLabel={fallbackLabel} />
                      </div>
                      <div className="space-y-0.5">
                        {m.books.map((b, i) => (
                          <div
                            key={`${b.sportsbook}-${i}`}
                            className="flex items-center justify-between text-xs text-muted-foreground"
                          >
                            <span className="flex items-center gap-1.5">
                              {b.sportsbook}
                              <span
                                className="rounded bg-secondary/60 px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide"
                                title={`Line source: ${SOURCE_LABELS[b.source] ?? b.source}`}
                              >
                                {SOURCE_LABELS[b.source] ?? b.source}
                              </span>
                            </span>
                            <span className="font-mono">
                              {fmtNumber(b.line)}{" "}
                              <span className="opacity-70">
                                ({fmtOdds(b.overOdds)}/{fmtOdds(b.underOdds)})
                              </span>{" "}
                              · {timeAgo(b.lastUpdated)}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-1 flex items-center justify-between border-t border-border/40 pt-1 text-xs">
                        <span className="font-bold">
                          Consensus ({m.bookCount} book
                          {m.bookCount === 1 ? "" : "s"})
                        </span>
                        <span className="font-mono font-bold">
                          {fmtNumber(m.consensus)}
                          <span className="ml-1 font-normal text-muted-foreground">
                            [{fmtNumber(m.worst)}–{fmtNumber(m.best)}]
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function SourceTag({
  source,
  fallbackLabel,
}: {
  source: StatSource;
  fallbackLabel: string;
}) {
  if (source === "vegas") {
    return (
      <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary">
        Vegas
      </span>
    );
  }
  if (source === "unavailable") {
    return (
      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-destructive">
        Unavailable
      </span>
    );
  }
  return (
    <span className="rounded bg-secondary/60 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
      {fallbackLabel} fallback
    </span>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {title}
      </h4>
      {children}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border/50 p-2 text-center">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div className="font-mono text-lg font-bold">{value}</div>
    </div>
  );
}
