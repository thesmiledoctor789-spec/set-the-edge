// Collapsed-row game-level markets: Moneyline, Spread, Total. Each renders its
// two sides via MarketSideTable. Missing markets show a clear "Not posted"
// message rather than an empty table.
import type { BoardEvent, MarketSide } from "@/lib/weekly/weeklyModels";
import { classifySide } from "@/lib/weekly/bestLine";
import { MarketSideTable } from "./MarketSideTable";

/** Find a side by its `side` key within a market. */
function pickSide(sides: MarketSide[] | undefined, key: string) {
  return (sides ?? []).find((s) => s.side === key);
}

function MarketColumn({
  title,
  children,
  testId,
}: {
  title: string;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <div className="min-w-0 rounded-md border border-border/40 bg-background/30 p-2" data-testid={testId}>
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

export function GameMarkets({ event }: { event: BoardEvent }) {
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
      <MarketColumn title="Moneyline" testId={`market-moneyline-${event.eventId}`}>
        {ml && (mlAway || mlHome) ? (
          <div className="flex flex-col gap-2">
            {mlAway && (
              <MarketSideTable side={mlAway} kind={classifySide("moneyline", "away")} showLine={false} label={away} />
            )}
            {mlHome && (
              <MarketSideTable side={mlHome} kind={classifySide("moneyline", "home")} showLine={false} label={home} />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>

      <MarketColumn title="Spread" testId={`market-spread-${event.eventId}`}>
        {spread && (spAway || spHome) ? (
          <div className="flex flex-col gap-2">
            {spAway && (
              <MarketSideTable side={spAway} kind={classifySide("spread", "away")} signedLine label={away} />
            )}
            {spHome && (
              <MarketSideTable side={spHome} kind={classifySide("spread", "home")} signedLine label={home} />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>

      <MarketColumn title="Total O/U" testId={`market-total-${event.eventId}`}>
        {total && (tOver || tUnder) ? (
          <div className="flex flex-col gap-2">
            {tOver && (
              <MarketSideTable side={tOver} kind={classifySide("total", "over")} label="Over" />
            )}
            {tUnder && (
              <MarketSideTable side={tUnder} kind={classifySide("total", "under")} label="Under" />
            )}
          </div>
        ) : (
          <NotPosted />
        )}
      </MarketColumn>
    </div>
  );
}
