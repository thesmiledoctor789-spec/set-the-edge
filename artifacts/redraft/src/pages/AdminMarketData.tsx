// Admin Market Data — developer/admin-only interface for refreshing market
// datasets every few days. NOT linked from any user-facing navigation.
// ADP and projections are imported as SEPARATE datasets per provider and
// league format; imports REPLACE the existing dataset after preview.
import { useMemo, useState } from "react";
import { Database, Upload } from "lucide-react";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import {
  LEAGUE_FORMATS,
  type AdpEntry,
  type LeagueFormat,
  type MarketDataset,
  type MarketDatasetKind,
  type MarketProviderId,
  type ProjectionEntry,
} from "@/lib/market/marketModels";
import {
  MARKET_PROVIDERS,
  deleteDataset,
  listDatasets,
  saveDataset,
} from "@/lib/market/marketRegistry";
import {
  EMPTY_PROJECTION_STATS,
  type ProjectionStats,
} from "@/lib/projections/types";
import { Button } from "@/components/ui/button";
import { BetaBadge, UpgradeModal, useEntitlements } from "@workspace/access";
import { BrandHeader, BrandIdentity } from "@workspace/brand";

const STAT_COLUMNS = Object.keys(EMPTY_PROJECTION_STATS) as (keyof ProjectionStats)[];

interface ParseResult {
  entries: (AdpEntry | ProjectionEntry)[];
  errors: string[];
  unmatched: string[];
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z]/g, "");
}

function parseCsv(
  kind: MarketDatasetKind,
  text: string,
): ParseResult {
  const errors: string[] = [];
  const unmatched: string[] = [];
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { entries: [], errors: ["CSV needs a header row and at least one data row."], unmatched };
  }
  const header = lines[0].split(",").map((h) => h.trim());
  const col = (name: string) => header.findIndex((h) => h.toLowerCase() === name.toLowerCase());
  const idCol = col("playerId");
  const nameCol = col("name");
  if (idCol < 0 && nameCol < 0) {
    return { entries: [], errors: ["CSV must include a 'playerId' or 'name' column."], unmatched };
  }
  const adpCol = col("adp");
  if (kind === "adp" && adpCol < 0) {
    return { entries: [], errors: ["ADP CSV must include an 'adp' column."], unmatched };
  }
  const statCols = STAT_COLUMNS.map((s) => [s, col(s)] as const).filter(([, i]) => i >= 0);
  if (kind === "projections" && statCols.length === 0) {
    return {
      entries: [],
      errors: [`Projection CSV must include at least one stat column (${STAT_COLUMNS.join(", ")}).`],
      unmatched,
    };
  }

  const byId = new Map(MOCK_PLAYERS.map((p) => [p.playerId, p]));
  const byName = new Map(MOCK_PLAYERS.map((p) => [normalizeName(p.name), p]));
  const entries: (AdpEntry | ProjectionEntry)[] = [];
  const seen = new Set<string>();

  lines.slice(1).forEach((line, i) => {
    const cells = line.split(",").map((c) => c.trim());
    const player =
      (idCol >= 0 && byId.get(cells[idCol])) ||
      (nameCol >= 0 && byName.get(normalizeName(cells[nameCol] ?? ""))) ||
      null;
    if (!player) {
      unmatched.push(cells[nameCol >= 0 ? nameCol : idCol] ?? `row ${i + 2}`);
      return;
    }
    if (seen.has(player.playerId)) {
      errors.push(`Duplicate player at row ${i + 2}: ${player.name}`);
      return;
    }
    seen.add(player.playerId);
    if (kind === "adp") {
      const adp = Number(cells[adpCol]);
      if (!Number.isFinite(adp) || adp <= 0) {
        errors.push(`Invalid ADP at row ${i + 2} (${player.name}): "${cells[adpCol]}"`);
        return;
      }
      entries.push({ playerId: player.playerId, name: player.name, adp });
    } else {
      const stats: ProjectionStats = { ...EMPTY_PROJECTION_STATS };
      for (const [stat, ci] of statCols) {
        const v = Number(cells[ci] || 0);
        if (!Number.isFinite(v) || v < 0) {
          errors.push(`Invalid ${stat} at row ${i + 2} (${player.name}): "${cells[ci]}"`);
          return;
        }
        stats[stat] = v;
      }
      entries.push({ playerId: player.playerId, name: player.name, stats });
    }
  });

  return { entries, errors, unmatched };
}

export default function AdminMarketData() {
  const [kind, setKind] = useState<MarketDatasetKind>("adp");
  const [providerId, setProviderId] = useState<MarketProviderId>("sleeper");
  const [format, setFormat] = useState<LeagueFormat>("Half PPR");
  const [csv, setCsv] = useState("");
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const { isPremium } = useEntitlements();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const datasets = useMemo(() => listDatasets(), [refresh, savedAt]);
  const parsed = useMemo(
    () => (csv.trim() ? parseCsv(kind, csv) : null),
    [kind, csv],
  );
  const canImport =
    parsed !== null && parsed.errors.length === 0 && parsed.entries.length > 0;

  const handleImport = () => {
    if (!parsed || !canImport) return;
    // Projection editing/import is a Premium feature — intercept the action.
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    const dataset = {
      kind,
      providerId,
      format,
      lastUpdated: new Date().toISOString(),
      entries: parsed.entries,
    } as MarketDataset;
    saveDataset(dataset);
    setSavedAt(new Date().toISOString());
    setCsv("");
  };

  const selectClass =
    "h-9 rounded-md border border-border bg-background px-2 text-sm";

  return (
    <div className="min-h-screen bg-background text-foreground selection:bg-primary/30">
      <BrandHeader variant="application">
        <a href={import.meta.env.BASE_URL} className="min-w-0">
          <BrandIdentity
            variant="application"
            wordmark="responsive"
            badge={<BetaBadge />}
          />
        </a>
        <nav className="brand-nav justify-end" aria-label="Admin navigation">
          <a href={import.meta.env.BASE_URL} className="brand-nav__link">
            <span>Back to Redraft</span>
          </a>
        </nav>
      </BrandHeader>
      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-primary" />
          <h1 className="font-display text-2xl font-extrabold">
            Admin · Market Data
          </h1>
          <span className="text-xs uppercase font-bold text-destructive border border-destructive/50 rounded px-1.5 py-0.5 ml-2">
            developer only
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          ADP and projections are stored as independent datasets per provider
          and league format. Importing REPLACES the matching dataset.
        </p>

        {/* Existing datasets */}
        <div className="rounded-xl border border-border/50 overflow-x-auto">
          <table className="w-full text-sm" data-testid="admin-dataset-table">
            <thead>
              <tr className="border-b border-border/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Provider</th>
                <th className="px-3 py-2">League Format</th>
                <th className="px-3 py-2 text-right">Players</th>
                <th className="px-3 py-2">Last Updated</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {datasets.map((d) => (
                <tr
                  key={`${d.kind}:${d.providerId}:${d.format}`}
                  className="border-b border-border/30 last:border-0"
                >
                  <td className="px-3 py-2 font-bold uppercase text-xs">
                    {d.kind === "adp" ? "ADP" : "Projections"}
                  </td>
                  <td className="px-3 py-2">{d.providerLabel}</td>
                  <td className="px-3 py-2">{d.format}</td>
                  <td className="px-3 py-2 text-right font-mono">{d.playerCount}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {d.lastUpdated === "built-in"
                      ? "built-in"
                      : new Date(d.lastUpdated).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!d.builtIn && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-xs text-destructive"
                        onClick={() => {
                          deleteDataset(d.kind, d.providerId, d.format);
                          setRefresh((r) => r + 1);
                        }}
                      >
                        Delete
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Import */}
        <div className="rounded-xl border border-border/50 bg-card p-5 space-y-4">
          <h2 className="font-display font-bold flex items-center gap-2">
            <Upload className="h-4 w-4" /> Import CSV
          </h2>
          <div className="flex flex-wrap gap-3">
            <select className={selectClass} value={kind} data-testid="admin-kind"
              onChange={(e) => setKind(e.target.value as MarketDatasetKind)}>
              <option value="adp">ADP</option>
              <option value="projections">Projections</option>
            </select>
            <select className={selectClass} value={providerId} data-testid="admin-provider"
              onChange={(e) => setProviderId(e.target.value as MarketProviderId)}>
              {MARKET_PROVIDERS.filter((p) => !p.builtIn).map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
            <select className={selectClass} value={format} data-testid="admin-format"
              onChange={(e) => setFormat(e.target.value as LeagueFormat)}>
              {LEAGUE_FORMATS.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground font-mono">
            {kind === "adp"
              ? "Columns: playerId or name, adp"
              : `Columns: playerId or name, plus any of: ${STAT_COLUMNS.join(", ")}`}
          </p>
          <textarea
            data-testid="admin-csv"
            className="w-full h-40 rounded-md border border-border bg-background p-3 text-xs font-mono"
            placeholder={
              kind === "adp"
                ? "name,adp\nJa'Marr Chase,1.8\nBijan Robinson,2.4"
                : "name,rushingYards,rushingTds,receptions,receivingYards,receivingTds\nBijan Robinson,1350,11,58,470,3"
            }
            value={csv}
            onChange={(e) => setCsv(e.target.value)}
          />

          {/* Preview + validation */}
          {parsed && (
            <div className="space-y-2 text-sm" data-testid="admin-preview">
              <p className="font-bold">
                Preview: {parsed.entries.length} matched player
                {parsed.entries.length === 1 ? "" : "s"}
                {parsed.unmatched.length > 0 &&
                  ` · ${parsed.unmatched.length} unmatched (skipped)`}
              </p>
              {parsed.errors.length > 0 && (
                <ul className="text-destructive text-xs space-y-0.5">
                  {parsed.errors.slice(0, 8).map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              )}
              {parsed.unmatched.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Unmatched: {parsed.unmatched.slice(0, 10).join(", ")}
                  {parsed.unmatched.length > 10 ? ", …" : ""}
                </p>
              )}
              {parsed.entries.length > 0 && (
                <div className="text-xs font-mono text-muted-foreground">
                  {parsed.entries.slice(0, 5).map((e) => (
                    <div key={e.playerId}>
                      {e.name}:{" "}
                      {"adp" in e
                        ? `ADP ${e.adp}`
                        : STAT_COLUMNS.filter((s) => e.stats[s] > 0)
                            .map((s) => `${s} ${e.stats[s]}`)
                            .join(", ")}
                    </div>
                  ))}
                  {parsed.entries.length > 5 && <div>…</div>}
                </div>
              )}
            </div>
          )}
          <Button
            data-testid="admin-import"
            disabled={!canImport}
            onClick={handleImport}
            className="font-bold"
          >
            Replace {providerId} {format} {kind === "adp" ? "ADP" : "projections"} (
            {parsed?.entries.length ?? 0} players)
          </Button>
          {savedAt && (
            <p className="text-xs text-success" data-testid="admin-saved">
              Dataset replaced at {new Date(savedAt).toLocaleTimeString()}.
            </p>
          )}
        </div>
      </main>
      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Projection editing"
      />
    </div>
  );
}
