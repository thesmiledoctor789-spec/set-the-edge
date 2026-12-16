// Sleeper connect + league import flow for Live Draft Mode.
import { useState } from "react";
import { Loader2, PlugZap, RefreshCw, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  LiveDraftProvider,
  LiveLeagueImport,
  LiveLeagueSummary,
} from "@/lib/live/liveDraftModels";
import { SleeperProvider } from "@/lib/live/liveDraftProvider";
import { createDemoProvider, DEMO_LEAGUE_IMPORT } from "@/lib/live/mockScript";
import { defaultLeague, leagueFormSchema, type League } from "@/lib/league";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";

export interface LiveImportResult {
  provider: LiveDraftProvider;
  imported: LiveLeagueImport;
  league: League;
}

/** Build a local League from a provider import (schema-validated). */
export function leagueFromImport(imported: LiveLeagueImport): League {
  return leagueFormSchema.parse({
    ...defaultLeague,
    name: imported.name,
    size: imported.size,
    scoring: imported.scoring,
    ...imported.rosterSlots,
    ...imported.scoringSettings,
  });
}

interface SleeperConnectPanelProps {
  onImported: (result: LiveImportResult) => void;
}

export function SleeperConnectPanel({ onImported }: SleeperConnectPanelProps) {
  const [username, setUsername] = useState("");
  const [provider, setProvider] = useState<LiveDraftProvider | null>(null);
  const [leagues, setLeagues] = useState<LiveLeagueSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const connect = async () => {
    if (!username.trim()) return;
    // Live league sync is a persistence/premium boundary. Guests must create
    // an account first (soft gate); signed-in non-premium users get upgrade.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "redraft",
        feature: "sleeper-sync",
      });
      requireAccount("sleeper-sync");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    setBusy("connect");
    setError(null);
    try {
      const p = new SleeperProvider();
      await p.connect(username);
      const found = await p.fetchLeagues();
      setProvider(p);
      setLeagues(found);
      if (found.length === 0)
        setError("No leagues found for this Sleeper account this season.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach Sleeper.");
    } finally {
      setBusy(null);
    }
  };

  const importLeague = async (summary: LiveLeagueSummary) => {
    if (!provider) return;
    if (!summary.draftId) {
      setError(`"${summary.name}" has no draft to connect to yet.`);
      return;
    }
    setBusy(summary.leagueId);
    setError(null);
    try {
      const imported = await provider.fetchLeague(summary.leagueId);
      onImported({ provider, imported, league: leagueFromImport(imported) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(null);
    }
  };

  const startDemo = () => {
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "redraft",
        feature: "sleeper-demo",
      });
      requireAccount("sleeper-sync");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    const league = leagueFromImport(DEMO_LEAGUE_IMPORT);
    onImported({
      provider: createDemoProvider(league),
      imported: DEMO_LEAGUE_IMPORT,
      league,
    });
  };

  return (
    <div
      className="w-full max-w-3xl rounded-xl border border-[#00ceb8]/30 bg-card p-6 space-y-4"
      data-testid="sleeper-connect"
    >
      <div className="flex items-center gap-2">
        <PlugZap className="h-5 w-5 text-[#00ceb8]" />
        <h3 className="font-display text-lg font-bold">Sleeper — Live Sync</h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Connect your Sleeper league to automatically sync picks as the draft
        happens. Set the Edge will track player availability and update
        recommendations in real time.
      </p>

      <div className="flex gap-2">
        <input
          className="flex-1 h-11 rounded-md border border-border bg-background px-3 text-sm"
          placeholder="Sleeper username"
          data-testid="sleeper-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && connect()}
        />
        <Button
          onClick={connect}
          disabled={!username.trim() || busy === "connect"}
          data-testid="sleeper-connect-btn"
          className="h-11"
        >
          {busy === "connect" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : leagues ? (
            <RefreshCw className="h-4 w-4" />
          ) : null}
          <span className="ml-1.5">{leagues ? "Refresh" : "Connect"}</span>
        </Button>
      </div>

      {error && (
        <p className="text-sm text-destructive" data-testid="sleeper-error">
          {error}
        </p>
      )}

      {leagues && leagues.length > 0 && (
        <div className="space-y-2" data-testid="sleeper-leagues">
          <p className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
            Your leagues
          </p>
          {leagues.map((l) => (
            <div
              key={l.leagueId}
              className="flex items-center gap-3 rounded-lg border border-border/50 bg-secondary/30 px-4 py-3"
            >
              <div className="flex-1 min-w-0">
                <p className="font-bold truncate">{l.name}</p>
                <p className="text-xs text-muted-foreground">
                  {l.totalRosters} teams · {l.season}
                  {l.draftStatus ? ` · draft ${l.draftStatus.replace("_", " ")}` : ""}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                data-testid={`sleeper-import-${l.leagueId}`}
                disabled={busy === l.leagueId || !l.draftId}
                onClick={() => importLeague(l)}
              >
                {busy === l.leagueId ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Import"
                )}
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="pt-2 border-t border-border/40 flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-muted-foreground">
          No live draft right now? Try the demo. It's a simulated Sleeper
          draft with live picks, a dropped connection, and messy events.
        </p>
        <Button
          size="sm"
          variant="secondary"
          data-testid="sleeper-demo-btn"
          onClick={startDemo}
        >
          <Zap className="h-3.5 w-3.5 mr-1.5" /> Try demo draft
        </Button>
      </div>

      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Live league sync"
      />
      {gateModal}
    </div>
  );
}
