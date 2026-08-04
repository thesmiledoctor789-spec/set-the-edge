import { useEffect, useMemo, useRef, useState } from "react";
import {
  getSavedLeague,
  saveLeague,
  setActiveLeagueId,
  useActiveLeagueId,
  type SavedLeague,
} from "@/lib/league/leagueStore";
import { SavedLeaguesList } from "@/components/league/SavedLeaguesList";
import { ArrowLeft } from "lucide-react";
import { BrandLogo, BrandWordmark } from "@workspace/brand";
import { LeagueProviderGrid, Provider } from "@/components/league/LeagueProviderGrid";
import { LeagueSetupForm } from "@/components/league/LeagueSetupForm";
import { LeagueSummary } from "@/components/league/LeagueSummary";
import { League } from "@/lib/league";
import { createDraft, draftPlayer, undoLastPick } from "@/lib/draft/engine";
import {
  SimulatedPickDebug,
  simulateNextPick,
} from "@/lib/simulation/simulationEngine";
import {
  buildPlayerPool,
  formatFromLeague,
  resolveMarketData,
} from "@/lib/market/marketDataProvider";
import { syncSleeperMarketData } from "@/lib/live/sleeperMarketData";
import { syncEspnMarketData } from "@/lib/live/espnMarketData";
import { EspnConnectPanel } from "@/components/live/EspnConnectPanel";
import { MarketSourcePanel } from "@/components/league/MarketSourcePanel";
import { useMarketSelection } from "@/lib/profile/draftProfileStore";
import { UserRound } from "lucide-react";
import { Draft } from "@/lib/draft/models";
import { DraftBoard } from "@/components/draft/DraftBoard";
import {
  DraftSetup,
  DraftSetupPanel,
  defaultDraftSetup,
  validateDraftSetup,
} from "@/components/draft/DraftSetupPanel";
import { Button } from "@/components/ui/button";
import {
  SleeperConnectPanel,
  type LiveImportResult,
} from "@/components/live/SleeperConnectPanel";
import { LiveDraftBanner } from "@/components/live/LiveDraftBanner";
import { LiveDraftSession } from "@/lib/live/liveDraftSync";
import { buildPlayerMatcher } from "@/lib/live/liveDraftEngine";
import { BetaBadge, track } from "@workspace/access";

function App() {
  // Fire once when the tool mounts.
  useEffect(() => {
    track("tool_opened", { tool: "redraft" });
  }, []);

  const activeLeagueId = useActiveLeagueId();
  const [provider, setProvider] = useState<Provider | null>(() =>
    activeLeagueId ? "manual" : null,
  );
  const marketSelection = useMarketSelection();
  // Resume the active saved league across visits.
  const [savedLeague, setSavedLeague] = useState<League | null>(
    () => (activeLeagueId ? getSavedLeague(activeLeagueId)?.league : null) ?? null,
  );
  const [draftSetup, setDraftSetup] = useState<DraftSetup | null>(() =>
    activeLeagueId && getSavedLeague(activeLeagueId)
      ? defaultDraftSetup(getSavedLeague(activeLeagueId)!.league)
      : null,
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  const [simLog, setSimLog] = useState<SimulatedPickDebug[]>([]);
  // Live Draft Mode: provider + import from a connected platform draft.
  const [liveImport, setLiveImport] = useState<LiveImportResult | null>(null);
  const [liveSession, setLiveSession] = useState<LiveDraftSession | null>(null);
  const liveSessionRef = useRef<LiveDraftSession | null>(null);

  // Platform of the linked league — set once a Sleeper league is imported.
  // The market resolver then prefers Sleeper ADP/projections IF such
  // datasets exist, falling back per-source otherwise.
  const linkedPlatform = liveImport
    ? liveImport.provider.id === "espn"
      ? "espn"
      : "sleeper"
    : provider && provider !== "manual"
      ? provider
      : null;

  // Bumped after a linked-platform market sync so the pool memo re-reads
  // the freshly saved datasets from the registry.
  const [marketVersion, setMarketVersion] = useState(0);
  // Generation counter guarding in-flight Sleeper market syncs: bumped on
  // every import/reset/provider change so a stale response never saves
  // datasets or bumps marketVersion for a no-longer-active import.
  const marketSyncGenRef = useRef(0);

  // Resolve market data (ADP and projections INDEPENDENTLY) and build the
  // draft player pool. Simulation keeps using market ADP only — user
  // preferences never enter here.
  const playerPool = useMemo(() => {
    if (!savedLeague) return null;
    return buildPlayerPool(
      resolveMarketData({
        linkedPlatform,
        selection: marketSelection,
        format: formatFromLeague(savedLeague),
      }),
    );
    // marketVersion re-resolves after a linked-platform data sync.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedLeague, linkedPlatform, marketSelection, marketVersion]);

  const handleProviderSelect = (selected: Provider) => {
    marketSyncGenRef.current++;
    setProvider(selected);
    if (savedLeague) {
      setSavedLeague(null);
    }
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
  };

  const handleLiveImported = (result: LiveImportResult) => {
    // Import league settings, save it to the library, and prefill the draft
    // setup with the provider's draft order / team names / user slot.
    setLiveImport(result);
    saveLeague(result.league);
    setSavedLeague(result.league);
    const setup = defaultDraftSetup(result.league);
    setup.teamNames = result.imported.teamNames.slice(0, result.league.size);
    if (result.imported.userDraftSlot)
      setup.userSlot = result.imported.userDraftSlot;
    setDraftSetup(setup);
    // Pull live Sleeper ADP + projections for this league's format. The
    // resolver prefers them (linkedPlatform) once saved; failures simply
    // leave the existing fallback chain in place.
    const gen = ++marketSyncGenRef.current;
    const isActive = () => marketSyncGenRef.current === gen;
    const format = formatFromLeague(result.league);
    const sync =
      result.provider.id === "espn"
        ? syncEspnMarketData(format, { isActive })
        : syncSleeperMarketData(format, { isActive });
    sync
      .then(() => {
        if (isActive()) setMarketVersion((v) => v + 1);
      })
      .catch((err) =>
        console.warn(`${result.provider.label} market data sync failed:`, err),
      );
  };

  const handleCreateLeague = (league: League) => {
    marketSyncGenRef.current++;
    // Persist to the league library and make it active (its Draft Profile
    // is keyed by this league id).
    saveLeague(league);
    setSavedLeague(league);
    setDraftSetup(defaultDraftSetup(league));
    // User can manually start draft from the summary
  };

  const handleOpenSavedLeague = (saved: SavedLeague) => {
    marketSyncGenRef.current++;
    setActiveLeagueId(saved.id);
    setProvider("manual");
    setSavedLeague(saved.league);
    setDraftSetup(defaultDraftSetup(saved.league));
  };

  const handleReset = () => {
    // Back to the league list — the league itself stays saved.
    marketSyncGenRef.current++;
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    setLiveSession(null);
    if (liveImport) {
      liveImport.provider.disconnect();
      setLiveImport(null);
    }
    setActiveLeagueId(null);
    setSavedLeague(null);
    setDraftSetup(null);
    setProvider(null);
    setDraft(null);
  };

  const handleStartDraft = () => {
    if (!savedLeague || !draftSetup) return;
    if (validateDraftSetup(draftSetup, savedLeague).length > 0) return;
    const teamNames: Partial<Record<number, string>> = {};
    draftSetup.teamNames.forEach((name, i) => {
      if (name.trim()) teamNames[i + 1] = name.trim();
    });
    if (!playerPool) return;
    const newDraft = createDraft(savedLeague, playerPool, {
      userDraftSlot: draftSetup.userSlot,
      teamNames,
      keepers: draftSetup.keepers
        .filter((k) => k.playerId !== null)
        .map((k) => ({
          draftSlot: k.slot,
          playerId: k.playerId as string,
          round: k.round,
        })),
    });
    setDraft(newDraft);
    setSimLog([]);
    track("draft_started", { tool: "redraft" });

    // Live Draft Mode: start synchronizing provider picks with the draft.
    liveSessionRef.current?.stop();
    liveSessionRef.current = null;
    setLiveSession(null);
    if (liveImport) {
      draftRef.current = newDraft;
      const session = new LiveDraftSession({
        provider: liveImport.provider,
        draftId: liveImport.imported.draftId,
        pool: playerPool,
        host: {
          getDraft: () => draftRef.current,
          setDraft: (next) => {
            draftRef.current = next;
            setDraft(next);
          },
        },
      });
      session.start();
      liveSessionRef.current = session;
      setLiveSession(session);
    }
  };

  // Map imported keepers onto the local pool once both are available.
  useEffect(() => {
    if (!liveImport || !playerPool || liveImport.imported.keepers.length === 0)
      return;
    const matcher = buildPlayerMatcher(playerPool);
    setDraftSetup((prev) => {
      if (!prev || prev.keepers.length > 0) return prev;
      const keepers = liveImport.imported.keepers.flatMap((k) => {
        const playerId = matcher.match(k);
        return playerId
          ? [{ slot: k.draftSlot, playerId, round: k.round }]
          : [];
      });
      return keepers.length > 0 ? { ...prev, keepers } : prev;
    });
  }, [liveImport, playerPool]);

  // Fire draft_completed once when the draft finishes.
  const draftCompleteReportedRef = useRef(false);
  useEffect(() => {
    if (draft?.draftComplete && !draftCompleteReportedRef.current) {
      draftCompleteReportedRef.current = true;
      track("draft_completed", { tool: "redraft" });
    }
    if (!draft) draftCompleteReportedRef.current = false;
  }, [draft]);

  // Stop live sync when leaving the app.
  useEffect(() => () => liveSessionRef.current?.stop(), []);

  /**
   * Runs simulated picks through the Simulation Engine, applying each via
   * the Draft Engine. `shouldContinue` decides when to stop.
   */
  const runSimulation = (shouldContinue: (d: Draft) => boolean) => {
    setDraft((prev) => {
      if (!prev) return prev;
      let current = prev;
      const entries: SimulatedPickDebug[] = [];
      try {
        while (
          !current.draftComplete &&
          current.availablePlayers.length > 0 &&
          shouldContinue(current)
        ) {
          const { playerId, debug } = simulateNextPick(current);
          current = draftPlayer(current, playerId);
          entries.push(debug);
        }
      } catch (e) {
        console.error(e);
      }
      if (entries.length > 0) {
        setSimLog((log) => [...log, ...entries]);
      }
      return current;
    });
  };

  const isUserOnClock = (d: Draft) =>
    d.teams.find((t) => t.id === d.currentTeamOnClock)?.isUserTeam ?? false;

  const handleSimulateNextPick = () => {
    let simulatedOne = false;
    runSimulation(() => {
      if (simulatedOne) return false;
      simulatedOne = true;
      return true;
    });
  };

  const handleSimulateUntilMyPick = () =>
    runSimulation((d) => !isUserOnClock(d));

  const handleSimulateEntireDraft = () => runSimulation(() => true);

  const handleDraftPlayer = (playerId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      try {
        return draftPlayer(prev, playerId);
      } catch (e) {
        console.error(e);
        return prev;
      }
    });
  };

  const handleUndoPick = () => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = undoLastPick(prev);
      // Drop debug entries for picks that no longer exist.
      setSimLog((log) =>
        log.filter((e) => e.overallPick < next.currentOverallPick),
      );
      return next;
    });
  };

  // If drafting, render Draft Room
  if (draft) {
    return (
      <div className="h-[100dvh] bg-background flex flex-col selection:bg-primary/30 overflow-hidden">
        <header className="shrink-0 sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
          <div className="flex h-14 items-center justify-between px-4 sm:px-6">
            <div className="flex items-center gap-2.5">
              <BrandLogo className="h-7 w-7 shrink-0" />
              <BrandWordmark className="font-display font-extrabold text-lg tracking-tight text-foreground" />
              <BetaBadge />
            </div>
            <Button
              variant="ghost"
              size="sm"
              data-testid="exit-draft"
              onClick={() => {
                if(confirm("Are you sure you want to exit the draft? All progress will be lost.")) {
                  liveSessionRef.current?.stop();
                  liveSessionRef.current = null;
                  setLiveSession(null);
                  setDraft(null);
                  setSimLog([]);
                }
              }}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4 mr-2" />
              <span className="hidden sm:inline">Exit Draft</span>
            </Button>
          </div>
        </header>
        {liveSession && <LiveDraftBanner session={liveSession} />}
        <main className="flex-1 min-h-0 w-full max-w-[1600px] mx-auto overflow-y-auto custom-scrollbar">
          <DraftBoard 
            draft={draft} 
            onDraftPlayer={handleDraftPlayer} 
            onUndoPick={handleUndoPick} 
            onSimulateNextPick={handleSimulateNextPick}
            onSimulateUntilMyPick={handleSimulateUntilMyPick}
            onSimulateEntireDraft={handleSimulateEntireDraft}
            simLog={simLog}
          />
        </main>
      </div>
    );
  }

  // Otherwise render Setup UI
  return (
    <div className="min-h-screen bg-background flex flex-col selection:bg-primary/30">
      <header className="sticky top-0 z-50 w-full border-b border-border/50 bg-background/90 backdrop-blur-xl">
        <div className="flex h-16 items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <a href="/" className="flex items-center gap-2.5">
              <BrandLogo className="h-9 w-9 shrink-0" />
              <BrandWordmark className="font-display font-extrabold text-xl tracking-tight text-foreground" />
            </a>
            <BetaBadge />
          </div>
          <div className="flex items-center gap-1">
            <a
              href={`${import.meta.env.BASE_URL}profile`}
              data-testid="nav-profile"
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
            >
              <UserRound className="h-4 w-4" />
              <span className="hidden sm:inline">Draft Profile</span>
            </a>
            <a
              href="/"
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">All tools</span>
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-12 flex flex-col items-center">
        
        {/* Header Section */}
        <div className="text-center mb-12 max-w-2xl">
          <h1 className="font-display text-4xl font-extrabold tracking-tight text-foreground sm:text-5xl mb-4 text-glow">
            Redraft Draft Assistant
          </h1>
          <p className="text-lg text-muted-foreground">
            Analyze your draft in real time based on your league settings, roster construction, player projections, and available players.
          </p>
        </div>

        <div className="w-full space-y-12 flex flex-col items-center pb-20">
          
          <div className="w-full space-y-6">
            <div className="flex flex-col items-center space-y-2">
              <h2 className="text-2xl font-bold font-display">League Setup</h2>
              <p className="text-muted-foreground">Select your platform to sync settings, or set up manually.</p>
            </div>
            
            <LeagueProviderGrid 
              selectedProvider={provider} 
              onSelectProvider={handleProviderSelect} 
            />
          </div>

          {!savedLeague && (
            <SavedLeaguesList onOpen={handleOpenSavedLeague} />
          )}

          {provider === "manual" && !savedLeague && (
            <div className="w-full max-w-3xl">
              <LeagueSetupForm onSubmit={handleCreateLeague} />
            </div>
          )}

          {provider === "sleeper" && !savedLeague && (
            <SleeperConnectPanel onImported={handleLiveImported} />
          )}

          {provider === "espn" && !savedLeague && (
            <EspnConnectPanel onImported={handleLiveImported} />
          )}

          {/* Saved League Summary Underneath */}
          {savedLeague && draftSetup && (
            <div className="w-full max-w-3xl mt-8 flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
              <LeagueSummary league={savedLeague} onReset={handleReset} />

              <MarketSourcePanel
                marketVersion={marketVersion}
                league={savedLeague}
                linkedPlatform={linkedPlatform}
              />

              <DraftSetupPanel
                league={savedLeague}
                players={playerPool ?? []}
                setup={draftSetup}
                onChange={setDraftSetup}
              />

              <Button 
                size="lg" 
                onClick={handleStartDraft}
                disabled={validateDraftSetup(draftSetup, savedLeague).length > 0}
                className="w-full h-16 text-xl font-display font-bold shadow-[0_0_20px_rgba(var(--primary),0.3)] hover:shadow-[0_0_30px_rgba(var(--primary),0.5)] transition-all"
              >
                Enter Draft Room
              </Button>
            </div>
          )}
          
        </div>
      </main>
    </div>
  );
}

export default App;
