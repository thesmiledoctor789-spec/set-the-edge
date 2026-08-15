// Sleeper mock-draft link connect flow — paste a mock lobby link, preview
// the draft, and import it as a live-linked draft (no username/league).
import { useState } from "react";
import { Link2, Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  looksLikeEspnInput,
  SleeperMockDraftProvider,
  type SleeperMockDraftInfo,
} from "@/lib/live/liveDraftProvider";
import { leagueFromImport, type LiveImportResult } from "./SleeperConnectPanel";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";

interface SleeperMockConnectPanelProps {
  onImported: (result: LiveImportResult) => void;
}

export function SleeperMockConnectPanel({ onImported }: SleeperMockConnectPanelProps) {
  const [link, setLink] = useState("");
  const [provider, setProvider] = useState<SleeperMockDraftProvider | null>(null);
  const [info, setInfo] = useState<SleeperMockDraftInfo | null>(null);
  const [busy, setBusy] = useState<"connect" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);

  const connect = async () => {
    if (!link.trim()) return;
    if (looksLikeEspnInput(link)) {
      setError(
        "ESPN doesn't expose mock or live draft feeds publicly, so ESPN links can't be synced here. " +
          "For fully-automatic sync practice, start a Sleeper mock draft and paste its link (sleeper.com/draft/nfl/…).",
      );
      return;
    }
    // Live draft sync is a persistence/premium boundary. Guests must create
    // an account first (soft gate); signed-in non-premium users get upgrade.
    if (!isSignedIn) {
      track(AnalyticsEvents.premiumFeatureClicked, {
        tool: "redraft",
        feature: "sleeper-mock-sync",
      });
      requireAccount("mock-sync");
      return;
    }
    if (!isPremium) {
      setShowUpgrade(true);
      return;
    }
    setBusy("connect");
    setError(null);
    try {
      const p = new SleeperMockDraftProvider();
      await p.connect(link);
      setProvider(p);
      setInfo(p.info());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't reach Sleeper.");
    } finally {
      setBusy(null);
    }
  };

  const importDraft = async () => {
    if (!provider || !info) return;
    setBusy("import");
    setError(null);
    try {
      const imported = await provider.fetchLeague("");
      onImported({ provider, imported, league: leagueFromImport(imported) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="w-full max-w-3xl rounded-xl border border-[#00ceb8]/30 bg-card p-6 space-y-4"
      data-testid="sleeper-mock-connect"
    >
      <div className="flex items-center gap-2">
        <PlugZap className="h-5 w-5 text-[#00ceb8]" />
        <h3 className="font-display text-lg font-bold">Link a Sleeper Mock Draft</h3>
      </div>
      <p className="text-sm text-muted-foreground">
        Paste a Sleeper mock draft link (e.g.{" "}
        <span className="font-mono text-xs">sleeper.com/draft/nfl/…</span>) to
        sync the lobby's picks here live. No Sleeper username needed.
      </p>

      <div className="flex flex-col sm:flex-row gap-2">
        <Input
          className="flex-1 h-11"
          placeholder="https://sleeper.com/draft/nfl/1234567890…"
          value={link}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && connect()}
          data-testid="sleeper-mock-link-input"
        />
        <Button
          onClick={connect}
          disabled={busy !== null || !link.trim()}
          data-testid="sleeper-mock-connect-button"
          className="h-11"
        >
          {busy === "connect" ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <>
              <Link2 className="h-4 w-4 mr-1.5" /> Load Draft
            </>
          )}
        </Button>
      </div>

      {error && (
        <p className="text-sm text-destructive" data-testid="sleeper-mock-error">
          {error}
        </p>
      )}

      {info && (
        <div
          className="rounded-lg border border-border/60 bg-background/60 p-4 space-y-3"
          data-testid="sleeper-mock-summary"
        >
          <div>
            <p className="font-bold">{info.name}</p>
            <p className="text-xs text-muted-foreground">
              {info.teams} teams · {info.rounds} rounds · status: {info.status}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            Mock lobbies are anonymous, so we can't detect which slot is
            yours — pick your draft slot on the setup screen (it defaults to
            slot 1).
          </p>
          {info.kDefSlots > 0 && (
            <p className="text-xs text-muted-foreground">
              This lobby drafts K/DST. Those picks sync as placeholders on the
              board and are never recommended.
            </p>
          )}
          <Button
            onClick={importDraft}
            disabled={busy !== null}
            className="w-full font-display font-bold"
            data-testid="sleeper-mock-import"
          >
            {busy === "import" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              "Import & Set Up Draft"
            )}
          </Button>
        </div>
      )}

      <UpgradeModal
        open={showUpgrade}
        onClose={() => setShowUpgrade(false)}
        feature="Live draft sync"
      />
      {gateModal}
    </div>
  );
}
