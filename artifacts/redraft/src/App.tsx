import { useMemo, useState } from "react";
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

function App() {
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
  const [simLog, setSimLog] = useState<SimulatedPickDebug[]>([]);

  // Platform of a linked league — none can link yet ("coming soon"), but
  // the resolver already honors it (market resolution rule 1).
  const linkedPlatform =
    provider && provider !== "manual" ? provider : null;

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
  }, [savedLeague, linkedPlatform, marketSelection]);

  const handleProviderSelect = (selected: Provider) => {
    setProvider(selected);
    if (savedLeague) {
      setSavedLeague(null);
    }
  };

  const handleCreateLeague = (league: League) => {
    // Persist to the league library and make it active (its Draft Profile
    // is keyed by this league id).
    saveLeague(league);
    setSavedLeague(league);
    setDraftSetup(defaultDraftSetup(league));
    // User can manually start draft from the summary
  };

  const handleOpenSavedLeague = (saved: SavedLeague) => {
    setActiveLeagueId(saved.id);
    setProvider("manual");
    setSavedLeague(saved.league);
    setDraftSetup(defaultDraftSetup(saved.league));
  };

  const handleReset = () => {
    // Back to the league list — the league itself stays saved.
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
  };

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
            </div>
            <Button
              variant="ghost"
              size="sm"
              data-testid="exit-draft"
              onClick={() => {
                if(confirm("Are you sure you want to exit the draft? All progress will be lost.")) {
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
          <a href="/" className="flex items-center gap-2.5">
            <BrandLogo className="h-9 w-9 shrink-0" />
            <BrandWordmark className="font-display font-extrabold text-xl tracking-tight text-foreground" />
          </a>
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

          {/* Saved League Summary Underneath */}
          {savedLeague && draftSetup && (
            <div className="w-full max-w-3xl mt-8 flex flex-col gap-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
              <LeagueSummary league={savedLeague} onReset={handleReset} />

              <MarketSourcePanel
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
