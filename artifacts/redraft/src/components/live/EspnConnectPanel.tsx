// ESPN connect + league import flow for Live Draft Mode (public leagues).
import { useState } from "react";
import { Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  LiveDraftProvider,
  LiveLeagueSummary,
} from "@/lib/live/liveDraftModels";
import { EspnProvider } from "@/lib/live/espnDraftProvider";
import {
  leagueFromImport,
  type LiveImportResult,
} from "@/components/live/SleeperConnectPanel";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";

interface EspnConnectPanelProps {
  onImported: (result: LiveImportResult) => void;
}

export function EspnConnectPanel({ onImported }: EspnConnectPanelProps) {
  const [leagueInput, setLeagueInput] = useState("");
  const [provider, setProvider] = useState<LiveDraftProvider | null>(null);
  const [leagues, setLeagues] = useState<LiveLeagueSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const connect = async () => {
    if (!leagueInput.trim()) return;
    // Live league sync is a persistence/premium boundary. Guests must create
    // an account first (soft gate); signed-in non-premium users get upgrade.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "redraft",
        feature: "espn-sync",
      });
      requireAccount("espn-sync");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    setBusy("connect");
    setError(null);
    try {
      const p = new EspnProvider();
      await p.connect(leagueInput);
      setProvider(p);
      setLeagues(await p.fetchLeagues());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach ESPN.");
    } finally {
      setBusy(null);
    }
  };

  const importLeague = async (summary: LiveLeagueSummary) => {
    if (!provider) return;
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

  return (
    <div
      className="w-full max-w-3xl rounded-xl border border-[#dd0000]/30 bg-card p-6 space-y-4"
      data-testid="espn-connect"
    >
      <div className="flex items-center gap-2">
        <PlugZap className="h-5 w-5 text-[#dd0000]" />
        <h3 className="font-display text-lg font-bold">ESPN — Draft Sync</h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Connect your ESPN league to import league settings, teams, draft order,
        and completed draft results. ESPN does not provide live pick-by-pick
        data for in-progress mock drafts through its public API. The league must
        be set to Public. Private ESPN leagues can&apos;t be linked.
      </p>
      <p
        className="text-xs text-muted-foreground rounded-md bg-muted/40 px-3 py-2 leading-relaxed"
        data-testid="espn-delay-note"
      >
        Live pick updates are unavailable during ESPN drafts. Use{" "}
        <span className="text-foreground font-medium">Quick Pick</span> in the
        draft room to record opponent picks and keep Set the Edge synchronized. If
        ESPN later reports picks, Set the Edge reconciles any differences
        automatically.
      </p>

      <div className="flex gap-2">
        <input
          className="flex-1 h-11 rounded-md border border-border bg-background px-3 text-sm"
          placeholder="ESPN league ID or league URL"
          data-testid="espn-league-input"
          value={leagueInput}
          onChange={(e) => setLeagueInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && connect()}
        />
        <Button
          onClick={connect}
          disabled={busy !== null || !leagueInput.trim()}
          data-testid="espn-connect-button"
        >
          {busy === "connect" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            "Find League"
          )}
        </Button>
      </div>

      {error && (
        <p className="text-sm text-destructive" data-testid="espn-error">
          {error}
        </p>
      )}

      {leagues && leagues.length > 0 && (
        <div className="space-y-2">
          {leagues.map((l) => (
            <div
              key={l.leagueId}
              className="flex items-center justify-between rounded-lg border border-border/50 bg-background px-4 py-3"
              data-testid={`espn-league-${l.leagueId}`}
            >
              <div>
                <div className="font-medium text-sm">{l.name}</div>
                <div className="text-xs text-muted-foreground">
                  {l.season} · {l.totalRosters} teams · draft{" "}
                  {l.draftStatus ?? "unknown"}
                </div>
              </div>
              <Button
                size="sm"
                onClick={() => importLeague(l)}
                disabled={busy !== null}
                data-testid={`espn-import-${l.leagueId}`}
              >
                {busy === l.leagueId ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Import league"
                )}
              </Button>
            </div>
          ))}
        </div>
      )}

      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Live league sync"
      />
      {gateModal}
    </div>
  );
}
