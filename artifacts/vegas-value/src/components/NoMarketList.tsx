// Segregated list of pool players with NO sportsbook markets. These are
// EXCLUDED from Vegas rankings entirely — they have no Vegas rank, no Vegas
// fantasy points, and no value badge. We surface them only so the browser is
// complete and honest about coverage; their platform ADP is shown for
// reference (never compared to a fabricated Vegas projection).
import { PositionPill } from "@/components/ValueBadge";
import { fmtNumber } from "@/lib/format";
import { platformMeta, type PlatformId } from "@/lib/market/marketModels";
import type { NoMarketPlayer } from "@/lib/vegas/board";

export function NoMarketList({
  rows,
  focusPlatform,
}: {
  rows: NoMarketPlayer[];
  focusPlatform: PlatformId;
}) {
  if (rows.length === 0) return null;
  const label = platformMeta(focusPlatform).label;

  return (
    <details className="mt-4 rounded-lg border border-border/50" data-testid="no-market-list">
      <summary className="cursor-pointer select-none px-4 py-3 text-sm font-bold">
        No Vegas markets{" "}
        <span className="font-normal text-muted-foreground">
          ({rows.length}) — excluded from Vegas rankings
        </span>
      </summary>
      <div className="border-t border-border/50 px-4 py-2">
        <p className="mb-2 text-xs text-muted-foreground">
          These players have no sportsbook prop lines, so no Vegas projection or
          value comparison is produced. {label} ADP shown for reference only.
        </p>
        <ul className="divide-y divide-border/40">
          {rows.map((p) => (
            <li
              key={p.playerKey}
              className="flex items-center justify-between py-1.5 text-sm"
              data-testid={`no-market-${p.playerKey}`}
            >
              <span className="flex items-center gap-2">
                <PositionPill position={p.position} />
                <span className="font-semibold">{p.name}</span>
                <span className="text-xs text-muted-foreground">
                  {p.nflTeam || "FA"}
                </span>
              </span>
              <span className="flex items-center gap-3 text-xs">
                <span className="rounded bg-secondary/60 px-1.5 py-0.5 font-bold uppercase tracking-wide text-muted-foreground">
                  No Vegas markets
                </span>
                <span className="font-mono text-muted-foreground">
                  {p.platformAdp[focusPlatform] != null
                    ? `${label} ADP ${fmtNumber(p.platformAdp[focusPlatform]!)}`
                    : "no ADP"}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
