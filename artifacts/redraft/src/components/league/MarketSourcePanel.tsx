// Market Source Panel — manual, INDEPENDENT selection of ADP source and
// projection source (rule 2 of market resolution). When a linked league
// exists its platform wins automatically; when nothing is selected the
// resolver falls back to Set the Edge Default.
import { useMemo } from "react";
import { Database } from "lucide-react";
import type { League } from "@/lib/league";
import {
  LEAGUE_FORMATS,
  type LeagueFormat,
  type MarketProviderId,
  type MarketSelection,
} from "@/lib/market/marketModels";
import {
  MARKET_PROVIDERS,
  hasDataset,
  providerLabel,
} from "@/lib/market/marketRegistry";
import {
  formatFromLeague,
  resolveMarketData,
} from "@/lib/market/marketDataProvider";
import {
  setMarketSelection,
  useMarketSelection,
} from "@/lib/profile/draftProfileStore";

interface MarketSourcePanelProps {
  league: League;
  linkedPlatform: MarketProviderId | null;
  /** Bumped when linked-platform datasets are (re)synced, so the resolved
   *  summary re-reads the registry. */
  marketVersion?: number;
  /** Persist the complete next selection synchronously when a saved league is
   * active, so navigating away cannot cancel a debounced snapshot write. */
  onSelectionChange?: (selection: MarketSelection) => void;
}

const selectClass =
  "w-full h-9 rounded-md border border-border bg-background px-2 text-sm";

export function MarketSourcePanel({
  league,
  linkedPlatform,
  marketVersion = 0,
  onSelectionChange,
}: MarketSourcePanelProps) {
  const selection = useMarketSelection();
  const leagueFormat = formatFromLeague(league);
  const format: LeagueFormat = selection.format ?? leagueFormat;

  const resolved = useMemo(
    () =>
      resolveMarketData({
        linkedPlatform,
        selection,
        format: leagueFormat,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [linkedPlatform, selection, leagueFormat, marketVersion],
  );

  const optionsFor = (kind: "adp" | "projections") =>
    MARKET_PROVIDERS.filter((p) => hasDataset(kind, p.id, format));

  const applySelection = (patch: Partial<MarketSelection>) => {
    const next = { ...selection, ...patch };
    setMarketSelection(patch);
    onSelectionChange?.(next);
  };

  return (
    <div
      className="rounded-xl border border-border/50 bg-card p-5 space-y-4"
      data-testid="market-source-panel"
    >
      <div className="flex items-center gap-2">
        <Database className="h-4 w-4 text-primary" />
        <h3 className="font-display font-bold text-foreground">
          Market Data Sources
        </h3>
      </div>
      {linkedPlatform ? (
        <p className="text-sm text-muted-foreground">
          Using {providerLabel(linkedPlatform)} market data from your linked
          league.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            ADP and projections are independent, so mix sources however you
            like. Unavailable sources fall back to Set the Edge Default.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-sm">
              <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
                League Format
              </span>
              <select
                className={selectClass}
                data-testid="market-format-select"
                value={format}
                onChange={(e) =>
                  applySelection({
                    format:
                      e.target.value === leagueFormat
                        ? null
                        : (e.target.value as LeagueFormat),
                  })
                }
              >
                {LEAGUE_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                    {f === leagueFormat ? " (from league settings)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
                ADP Source
              </span>
              <select
                className={selectClass}
                data-testid="market-adp-select"
                value={selection.adpProviderId ?? "draftiqu"}
                onChange={(e) =>
                  applySelection({
                    adpProviderId:
                      e.target.value === "draftiqu"
                        ? null
                        : (e.target.value as MarketProviderId),
                  })
                }
              >
                {optionsFor("adp").map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
                Projection Source
              </span>
              <select
                className={selectClass}
                data-testid="market-projection-select"
                value={selection.projectionProviderId ?? "draftiqu"}
                onChange={(e) =>
                  applySelection({
                    projectionProviderId:
                      e.target.value === "draftiqu"
                        ? null
                        : (e.target.value as MarketProviderId),
                  })
                }
              >
                {optionsFor("projections").map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      <p
        className="text-xs text-muted-foreground font-mono"
        data-testid="market-resolved-summary"
      >
        Resolved: ADP {resolved.adpSource.providerLabel} (
        {resolved.adpSource.format}, {resolved.adpSource.playerCount} players)
        · Projections {resolved.projectionSource.providerLabel} (
        {resolved.projectionSource.format},{" "}
        {resolved.projectionSource.playerCount} players)
      </p>
    </div>
  );
}
