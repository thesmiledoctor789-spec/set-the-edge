// Collapsed-row game-level markets: Moneyline, Spread, Total. Each renders its
// two sides via MarketSideTable. Missing markets show a clear "Not posted"
// message rather than an empty table.
import type {
  BoardEvent,
  BookPrice,
  MarketSide,
} from "@/lib/weekly/weeklyModels";
import { classifySide } from "@/lib/weekly/bestLine";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";
import { cn } from "@/lib/utils";
import { MarketSideTable } from "./MarketSideTable";

/** Build the "AWAY @ HOME" label used on parlay legs. */
function eventLabelOf(event: BoardEvent): string {
  return `${event.awayTeam} @ ${event.homeTeam}`;
}

/**
 * Factory that turns a single book's price on a game-market side into a parlay
 * leg input carrying the EXACT book+line shown. Game markets have no player.
 */
function gameLegFactory(
  event: BoardEvent,
  responseUpdated: string | null | undefined,
  marketKey: string,
  marketLabel: string,
  selection: string,
  selectionLabel: string,
): (price: BookPrice) => ParlayLegInput {
  return (price) => ({
    eventId: event.eventId,
    eventLabel: eventLabelOf(event),
    marketKey,
    marketLabel,
    isPlayerProp: false,
    providerPlayerId: null,
    playerName: null,
    selection,
    selectionLabel,
    line: price.line ?? null,
    odds: price.odds,
    book: String(price.book),
    lastUpdated: price.lastUpdated ?? responseUpdated ?? null,
  });
}

/** Find a side by its `side` key within a market. */
function pickSide(sides: MarketSide[] | undefined, key: string) {
  return (sides ?? []).find((s) => s.side === key);
}

function MarketColumn({
  title,
  children,
  testId,
  highlighted = false,
}: {
  title: string;
  children: React.ReactNode;
  testId: string;
  /** Emphasize this column when navigated to from a discrepancy card. */
  highlighted?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border bg-background/30 p-2 transition-colors",
        highlighted
          ? "border-primary/60 ring-1 ring-primary/40"
          : "border-border/40",
      )}
      data-testid={testId}
      data-highlighted={highlighted ? "true" : undefined}
    >
      <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
        {title}
      </div>
      {children}
    </div>
  );
}

function NotPosted() {
  return (
    <div className="py-2 text-center text-xs italic text-muted-foreground/60">
      Not posted
    </div>
  );
}

export function GameMarkets({
  event,
  highlightMarket = null,
  responseUpdated = null,
}: {
  event: BoardEvent;
  /** 'moneyline' | 'spread' | 'total' to emphasize (from a discrepancy click). */
  highlightMarket?: string | null;
  /** Board-level lastSuccessfulUpdate — fallback timestamp for parlay legs. */
  responseUpdated?: string | null;
}) {
  const away = event.awayTeam;
  const home = event.homeTeam;
  const ml = event.markets?.moneyline ?? null;
  const spread = event.markets?.spread ?? null;
  const total = event.markets?.total ?? null;

  const mlAway = pickSide(ml?.sides, "away");
  const mlHome = pickSide(ml?.sides, "home");
  const spAway = pickSide(spread?.sides, "away");
  const spHome = pickSide(spread?.sides, "home");
  const tOver = pickSide(total?.sides, "over");
  const tUnder = pickSide(total?.sides, "under");

  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-3" data-testid={`game-markets-${event.eventId}`}>
      <MarketColumn title="Moneyline" testId={`market-moneyline-${event.eventId}`} highlighted={highlightMarket === "moneyline"}>
        {ml && (mlAway || mlHome) ? (
          <div className="flex flex-col gap-2">
            {mlAway && (
              <MarketSideTable
                side={mlAway}
                kind={classifySide("moneyline", "away")}
                showLine={false}
                label={away}
                legFactory={gameLegFactory(event, responseUpdated, "moneyline", "Moneyline", "away", `${away} ML`)}
              />
            )}
            {mlHome && (
              <MarketSideTable
                side={mlHome}
                kind={classifySide("moneyline", "home")}
                showLine={false}
                label={home}
                legFactory={gameLegFactory(event, responseUpdated, "moneyline", "Moneyline", "home", `${home} ML`)}
              />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>

      <MarketColumn title="Spread" testId={`market-spread-${event.eventId}`} highlighted={highlightMarket === "spread"}>
        {spread && (spAway || spHome) ? (
          <div className="flex flex-col gap-2">
            {spAway && (
              <MarketSideTable
                side={spAway}
                kind={classifySide("spread", "away")}
                signedLine
                label={away}
                legFactory={gameLegFactory(event, responseUpdated, "spread", "Spread", "away", `${away} spread`)}
              />
            )}
            {spHome && (
              <MarketSideTable
                side={spHome}
                kind={classifySide("spread", "home")}
                signedLine
                label={home}
                legFactory={gameLegFactory(event, responseUpdated, "spread", "Spread", "home", `${home} spread`)}
              />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>

      <MarketColumn title="Total O/U" testId={`market-total-${event.eventId}`} highlighted={highlightMarket === "total"}>
        {total && (tOver || tUnder) ? (
          <div className="flex flex-col gap-2">
            {tOver && (
              <MarketSideTable
                side={tOver}
                kind={classifySide("total", "over")}
                label="Over"
                legFactory={gameLegFactory(event, responseUpdated, "total", "Game Total", "over", "Over")}
              />
            )}
            {tUnder && (
              <MarketSideTable
                side={tUnder}
                kind={classifySide("total", "under")}
                label="Under"
                legFactory={gameLegFactory(event, responseUpdated, "total", "Game Total", "under", "Under")}
              />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>
    </div>
  );
}
