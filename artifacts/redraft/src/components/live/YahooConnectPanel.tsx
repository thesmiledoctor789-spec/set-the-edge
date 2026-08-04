// Yahoo connect + league import flow for Live Draft Mode (OAuth via the
// api-server — the user signs in with Yahoo, so private leagues work too).
import { useEffect, useState } from "react";
import { Loader2, LogOut, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LiveLeagueSummary } from "@/lib/live/liveDraftModels";
import { YahooProvider } from "@/lib/live/yahooDraftProvider";
import {
  yahooLoginUrl,
  yahooLogout,
  yahooStatus,
  type YahooStatus,
} from "@/lib/live/yahooApi";
import {
  leagueFromImport,
  type LiveImportResult,
} from "@/components/live/SleeperConnectPanel";

interface YahooConnectPanelProps {
  onImported: (result: LiveImportResult) => void;
}

/** Human message for the yahooError query param set by the OAuth callback. */
function callbackErrorMessage(code: string): string {
  if (code === "denied") {
    return "Yahoo sign-in was cancelled — authorize DraftIQu to link your league.";
  }
  return "Yahoo sign-in failed. Please try again.";
}

export function YahooConnectPanel({ onImported }: YahooConnectPanelProps) {
  const [status, setStatus] = useState<YahooStatus | null>(null);
  const [provider, setProvider] = useState<YahooProvider | null>(null);
  const [leagues, setLeagues] = useState<LiveLeagueSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(() => {
    const code = new URLSearchParams(window.location.search).get("yahooError");
    return code ? callbackErrorMessage(code) : null;
  });

  // Check the OAuth session; when signed in, load leagues right away.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await yahooStatus();
        if (cancelled) return;
        setStatus(s);
        if (s.configured && s.authorized) {
          setBusy("leagues");
          const p = new YahooProvider();
          const found = await p.fetchLeagues();
          if (cancelled) return;
          setProvider(p);
          setLeagues(found);
          if (found.length === 0) {
            setError("No Yahoo football leagues found for this account this season.");
          }
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not reach Yahoo");
        }
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = () => {
    const returnTo = `${window.location.pathname}?provider=yahoo`;
    window.location.href = yahooLoginUrl(returnTo);
  };

  const signOut = async () => {
    setBusy("logout");
    try {
      await yahooLogout();
      setStatus((s) => (s ? { ...s, authorized: false } : s));
      setProvider(null);
      setLeagues(null);
      setError(null);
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
      className="w-full max-w-3xl rounded-xl border border-[#400090]/30 bg-card p-6 space-y-4"
      data-testid="yahoo-connect"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PlugZap className="h-5 w-5 text-[#9070f0]" />
          <h3 className="font-display text-lg font-bold">Connect Yahoo</h3>
        </div>
        {status?.authorized && (
          <Button
            size="sm"
            variant="ghost"
            onClick={signOut}
            disabled={busy !== null}
            data-testid="yahoo-signout"
            className="text-muted-foreground"
          >
            <LogOut className="h-3.5 w-3.5 mr-1.5" /> Sign out
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        Sign in with your Yahoo account to import a league and sync your
        draft live. Private leagues work too — you authenticate as yourself.
      </p>

      {status === null && busy === null && !error && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Checking Yahoo
          connection…
        </div>
      )}

      {status && !status.configured && (
        <p className="text-sm text-destructive" data-testid="yahoo-error">
          Yahoo isn&apos;t configured on this server yet (missing Yahoo app
          credentials).
        </p>
      )}

      {status?.configured && !status.authorized && (
        <Button onClick={signIn} data-testid="yahoo-signin" className="h-11">
          Sign in with Yahoo
        </Button>
      )}

      {/* Suppress callback errors when the real problem is missing config. */}
      {error && (!status || status.configured) && (
        <p className="text-sm text-destructive" data-testid="yahoo-error">
          {error}
        </p>
      )}

      {busy === "leagues" && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your leagues…
        </div>
      )}

      {leagues && leagues.length > 0 && (
        <div className="space-y-2" data-testid="yahoo-leagues">
          <p className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
            Your leagues
          </p>
          {leagues.map((l) => (
            <div
              key={l.leagueId}
              className="flex items-center gap-3 rounded-lg border border-border/50 bg-secondary/30 px-4 py-3"
              data-testid={`yahoo-league-${l.leagueId}`}
            >
              <div className="flex-1 min-w-0">
                <p className="font-bold truncate">{l.name}</p>
                <p className="text-xs text-muted-foreground">
                  {l.totalRosters} teams · {l.season}
                  {l.draftStatus
                    ? ` · draft ${l.draftStatus.replace("_", " ")}`
                    : ""}
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                data-testid={`yahoo-import-${l.leagueId}`}
                disabled={busy !== null}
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
    </div>
  );
}
