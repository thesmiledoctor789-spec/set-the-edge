// Player props for an expanded game, grouped by player then market. Includes
// category filter chips (only for categories that exist) and a player search
// input when props are numerous. Props are fetched lazily per event.
import { useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  CATEGORY_LABELS,
  type EventProps,
  type MarketSide,
  type PropPlayer,
} from "@/lib/weekly/weeklyModels";
import { classifySide } from "@/lib/weekly/bestLine";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";
import { cn } from "@/lib/utils";
import { MarketSideTable } from "./MarketSideTable";

/** Navigation focus from a discrepancy card: highlight a player's market. */
export interface PropFocus {
  playerName: string | null;
  marketKey: string;
}

const CATEGORY_ORDER = ["passing", "rushing", "receiving", "other"] as const;
const SEARCH_THRESHOLD = 6; // show the search box when players exceed this

/** Label an over/under prop side; fall back to the raw side string. */
function sideLabel(side: MarketSide): string {
  if (side.side === "over") return "Over";
  if (side.side === "under") return "Under";
  return side.side.charAt(0).toUpperCase() + side.side.slice(1);
}

export function PlayerPropsPanel({
  data,
  loading,
  error,
  focus,
}: {
  data: EventProps | null;
  loading: boolean;
  error: string | null;
  focus?: PropFocus | null;
}) {
  const [category, setCategory] = useState<string>("all");
  const [search, setSearch] = useState("");

  // When navigated from a discrepancy card, reset filters to "all" and
  // pre-fill the search with the player's name so their market is visible.
  useEffect(() => {
    if (focus?.playerName) {
      setCategory("all");
      setSearch(focus.playerName);
    }
  }, [focus?.playerName]);

  const players = data?.players ?? [];
  const eventId = data?.eventId ?? "";
  const eventLabel = data ? `${data.awayTeam} @ ${data.homeTeam}` : "";
  const responseUpdated = data?.lastSuccessfulUpdate ?? null;

  // Which categories actually exist (for filter chips).
  const categories = useMemo(() => {
    const present = new Set(players.map((p) => String(p.category)));
    return CATEGORY_ORDER.filter((c) => present.has(c));
  }, [players]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter((p) => {
      if (category !== "all" && String(p.category) !== category) return false;
      if (q && !p.playerName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [players, category, search]);

  if (loading) {
    return (
      <div className="py-4 text-center text-xs text-muted-foreground" data-testid="props-loading">
        Loading player props…
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-4 text-center text-xs italic text-muted-foreground/70" data-testid="props-error">
        Player props are unavailable right now.
      </div>
    );
  }

  if (players.length === 0) {
    return (
      <div
        className="rounded-md border border-border/50 bg-background/40 px-4 py-6 text-center"
        data-testid="props-empty"
      >
        <div className="text-xs font-bold text-foreground">
          No player props posted yet
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Sportsbooks haven't posted player props for this game. Check back
          closer to kickoff.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3" data-testid="props-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1" data-testid="props-filters">
          <Button
            size="sm"
            variant={category === "all" ? "default" : "outline"}
            className="h-7 text-xs font-bold"
            onClick={() => setCategory("all")}
            data-testid="props-filter-all"
          >
            All
          </Button>
          {categories.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={category === c ? "default" : "outline"}
              className="h-7 text-xs font-bold"
              onClick={() => setCategory(c)}
              data-testid={`props-filter-${c}`}
            >
              {CATEGORY_LABELS[c] ?? c}
            </Button>
          ))}
        </div>
        {players.length > SEARCH_THRESHOLD && (
          <Input
            placeholder="Search player…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 max-w-[200px] text-xs"
            data-testid="props-search"
          />
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="py-3 text-center text-xs italic text-muted-foreground/70" data-testid="props-no-match">
          No players match this filter.
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {filtered.map((player) => (
            <PlayerBlock
              key={`${player.playerName}-${player.playerId ?? ""}`}
              player={player}
              eventId={eventId}
              eventLabel={eventLabel}
              responseUpdated={responseUpdated}
              highlightMarketKey={
                focus && focus.playerName === player.playerName
                  ? focus.marketKey
                  : null
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PlayerBlock({
  player,
  eventId,
  eventLabel,
  responseUpdated,
  highlightMarketKey = null,
}: {
  player: PropPlayer;
  eventId: string;
  eventLabel: string;
  responseUpdated: string | null;
  highlightMarketKey?: string | null;
}) {
  return (
    <div data-testid={`prop-player-${player.playerName}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-sm font-bold text-foreground">{player.playerName}</span>
        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {CATEGORY_LABELS[String(player.category)] ?? player.category}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {player.markets.map((market) => (
          <div
            key={market.marketKey}
            className={cn(
              "rounded-md border bg-background/30 p-2 transition-colors",
              market.marketKey === highlightMarketKey
                ? "border-primary/60 ring-1 ring-primary/40"
                : "border-border/40",
            )}
            data-testid={`prop-market-${market.marketKey}`}
            data-highlighted={
              market.marketKey === highlightMarketKey ? "true" : undefined
            }
          >
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              {market.label}
            </div>
            <div className="flex flex-col gap-2">
              {market.sides.map((s) => (
                <MarketSideTable
                  key={s.side}
                  side={s}
                  kind={classifySide("total", s.side)}
                  label={sideLabel(s)}
                  legFactory={(price): ParlayLegInput => ({
                    eventId,
                    eventLabel,
                    marketKey: market.marketKey,
                    marketLabel: market.label,
                    isPlayerProp: true,
                    providerPlayerId: player.playerId,
                    playerName: player.playerName,
                    selection: s.side,
                    selectionLabel: `${sideLabel(s)} ${market.label}`,
                    line: price.line ?? null,
                    odds: price.odds,
                    book: String(price.book),
                    lastUpdated: price.lastUpdated ?? responseUpdated ?? null,
                  })}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
