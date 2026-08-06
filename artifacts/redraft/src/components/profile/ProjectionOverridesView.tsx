// Projection Overrides view — the Projection Editor tab of the Draft Profile.
//
// Resolution chain (spec): market projection → user override → resolved
// projection → player value engine. Here the user sets a per-player fantasy
// POINT override. The market projection is the provider's stat-based points
// (calculated with the active league scoring); when the user sets a value it
// SHORT-CIRCUITS that calculation everywhere via the value engine seam. We
// never mutate provider datasets.
import { useMemo, useState } from "react";
import { RotateCcw, Search } from "lucide-react";
import type { PlayerSeed } from "@/lib/draft/models";
import type { League } from "@/lib/league";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { getActiveProjection } from "@/lib/projections/projectionResolver";
import { calculateFantasyPoints } from "@/lib/scoring/fantasyPoints";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const POSITIONS = ["ALL", "QB", "RB", "WR", "TE"] as const;
type PositionFilter = (typeof POSITIONS)[number];
type SortKey = "projection" | "name";

interface ProjectionOverridesViewProps {
  players: readonly PlayerSeed[];
  league: League;
  profile: UserDraftProfile;
  onSetOverride: (playerId: string, points: number | undefined) => void;
  onResetAll: () => void;
}

export function ProjectionOverridesView({
  players,
  league,
  profile,
  onSetOverride,
  onResetAll,
}: ProjectionOverridesViewProps) {
  const [query, setQuery] = useState("");
  const [posFilter, setPosFilter] = useState<PositionFilter>("ALL");
  const [sortKey, setSortKey] = useState<SortKey>("projection");
  // Local edit buffer so typing doesn't fight the store on every keystroke.
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const rows = useMemo(() => {
    return players.map((p) => {
      // Market projection = provider stats scored under the active league.
      const market = calculateFantasyPoints(
        getActiveProjection({
          defaultProjection: p.defaultProjection,
          customProjection: null,
        }).stats,
        league,
        p.position,
      );
      const override = profile.players[p.playerId]?.projectionPoints;
      const resolved = override ?? market;
      return { player: p, market, override, resolved };
    });
  }, [players, league, profile.players]);

  const overrideCount = useMemo(
    () =>
      Object.values(profile.players).filter(
        (p) => p.projectionPoints !== undefined,
      ).length,
    [profile.players],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = rows;
    if (posFilter !== "ALL")
      out = out.filter((r) => r.player.position.toUpperCase() === posFilter);
    if (q)
      out = out.filter((r) =>
        `${r.player.name} ${r.player.position} ${r.player.nflTeam}`
          .toLowerCase()
          .includes(q),
      );
    const sorted = [...out];
    if (sortKey === "name")
      sorted.sort((a, b) => a.player.name.localeCompare(b.player.name));
    else sorted.sort((a, b) => b.resolved - a.resolved);
    return sorted;
  }, [rows, query, posFilter, sortKey]);

  const commit = (playerId: string, raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onSetOverride(playerId, undefined);
    } else {
      const n = Number(trimmed);
      if (Number.isFinite(n) && n >= 0)
        onSetOverride(playerId, Math.round(n * 10) / 10);
    }
    setDrafts((d) => {
      const next = { ...d };
      delete next[playerId];
      return next;
    });
  };

  return (
    <div
      className="rounded-xl border border-border/50 bg-card"
      data-testid="projection-overrides-view"
    >
      <div className="flex items-center gap-3 p-4 border-b border-border/50 flex-wrap">
        <div className="relative flex-1 min-w-56">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <input
            data-testid="projection-search"
            className="w-full h-9 rounded-md border border-border bg-background pl-8 pr-3 text-sm"
            placeholder="Search players..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <select
          data-testid="projection-position-filter"
          className="h-9 rounded-md border border-border bg-background px-2 text-sm"
          value={posFilter}
          onChange={(e) => setPosFilter(e.target.value as PositionFilter)}
        >
          {POSITIONS.map((p) => (
            <option key={p} value={p}>
              {p === "ALL" ? "All positions" : p}
            </option>
          ))}
        </select>
        <select
          data-testid="projection-sort"
          className="h-9 rounded-md border border-border bg-background px-2 text-sm"
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
        >
          <option value="projection">Sort by projection</option>
          <option value="name">Sort by name</option>
        </select>
        <span className="text-xs text-muted-foreground">
          {overrideCount} override{overrideCount === 1 ? "" : "s"}
        </span>
        <Button
          variant="ghost"
          size="sm"
          data-testid="projection-reset-all"
          disabled={overrideCount === 0}
          onClick={() => {
            if (confirm("Reset ALL projection overrides to market values?"))
              onResetAll();
          }}
        >
          <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Reset all
        </Button>
      </div>

      {/* Header row */}
      <div className="hidden md:flex items-center gap-2 px-3 py-2 text-[11px] uppercase tracking-wider font-bold text-muted-foreground border-b border-border/40">
        <span className="flex-1 min-w-0">Player</span>
        <span className="w-24 text-right">Market</span>
        <span className="w-28 text-right">Custom</span>
        <span className="w-24 text-center">Source</span>
        <span className="w-16" />
      </div>

      <div className="divide-y divide-border/40" data-testid="projection-list">
        {filtered.slice(0, 300).map(({ player: p, market, override, resolved }) => {
          const isOverridden = override !== undefined;
          const draftVal = drafts[p.playerId];
          const inputValue =
            draftVal !== undefined
              ? draftVal
              : override !== undefined
                ? String(override)
                : "";
          return (
            <div
              key={p.playerId}
              data-testid={`projection-row-${p.playerId}`}
              className={cn(
                "flex items-center gap-2 px-3 py-2 text-sm",
                isOverridden && "bg-primary/5",
              )}
            >
              <div className="flex-1 min-w-0 flex items-baseline gap-2">
                <span className="font-bold truncate">{p.name}</span>
                <span
                  className={`text-xs font-bold uppercase shrink-0 text-pos-${p.position.toLowerCase()}`}
                >
                  {p.position}
                </span>
                <span className="text-xs text-muted-foreground shrink-0">
                  {p.nflTeam} · ADP {p.adp}
                </span>
              </div>
              <span className="w-24 shrink-0 text-right font-mono text-muted-foreground">
                {market.toFixed(1)}
              </span>
              <input
                data-testid={`projection-input-${p.playerId}`}
                type="number"
                min={0}
                step={0.1}
                inputMode="decimal"
                className={cn(
                  "w-28 shrink-0 h-8 rounded-md border bg-background px-2 text-sm text-right font-mono",
                  isOverridden
                    ? "border-primary text-primary font-bold"
                    : "border-border",
                )}
                placeholder={market.toFixed(1)}
                value={inputValue}
                onChange={(e) =>
                  setDrafts((d) => ({ ...d, [p.playerId]: e.target.value }))
                }
                onBlur={(e) => commit(p.playerId, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
              />
              <span className="w-24 shrink-0 text-center">
                {isOverridden ? (
                  <span className="text-xs font-bold text-primary">Custom</span>
                ) : (
                  <span className="text-xs text-muted-foreground">Market</span>
                )}
              </span>
              <span className="w-16 shrink-0 text-right">
                <button
                  data-testid={`projection-reset-${p.playerId}`}
                  title="Reset to market"
                  disabled={!isOverridden}
                  onClick={() => {
                    onSetOverride(p.playerId, undefined);
                    setDrafts((d) => {
                      const next = { ...d };
                      delete next[p.playerId];
                      return next;
                    });
                  }}
                  className={cn(
                    "p-1.5 rounded-md transition-colors",
                    isOverridden
                      ? "text-muted-foreground hover:text-foreground hover:bg-secondary/50"
                      : "opacity-30 cursor-default",
                  )}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </span>
              {/* Resolved value indicator on mobile-hidden layouts */}
              <span className="sr-only">Resolved {resolved.toFixed(1)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
