import { useMemo } from "react";
import { Draft, DraftDirection } from "@/lib/draft/models";
import { computePlayerValues } from "@/lib/values/playerValueService";
import { AvailablePlayers } from "./AvailablePlayers";
import { DraftHistory } from "./DraftHistory";
import { TeamRosters } from "./TeamRosters";
import { SimulatedPickDebug } from "@/lib/simulation/simulationEngine";
import { SimulationDebugPanel } from "./SimulationDebugPanel";
import { RecommendationPanel } from "./RecommendationPanel";
import { useRecommendations } from "./useRecommendations";
import { Button } from "@/components/ui/button";
import { Undo2, Trophy, Clock, Play, FastForward, SkipForward } from "lucide-react";

interface DraftBoardProps {
  draft: Draft;
  onDraftPlayer: (playerId: string) => void;
  onUndoPick: () => void;
  onSimulateNextPick: () => void;
  onSimulateUntilMyPick: () => void;
  onSimulateEntireDraft: () => void;
  simLog: SimulatedPickDebug[];
}

export function DraftBoard({
  draft,
  onDraftPlayer,
  onUndoPick,
  onSimulateNextPick,
  onSimulateUntilMyPick,
  onSimulateEntireDraft,
  simLog,
}: DraftBoardProps) {
  const currentTeam = draft.teams.find(t => t.id === draft.currentTeamOnClock);
  const isUserTurn = currentTeam?.isUserTeam ?? false;

  // Recommendation data (Forecast → Decision engines) — only computed when
  // the user is on the clock; presentation layer never calculates anything.
  const recommendations = useRecommendations(draft, isUserTurn && !draft.draftComplete);

  // Player values (fantasy points + ranks) over the FULL pool — drafted
  // players keep their ranks — recomputed whenever league scoring changes.
  const playerValues = useMemo(
    () =>
      computePlayerValues(
        [...draft.availablePlayers, ...draft.draftedPlayers],
        draft.leagueSettings,
      ),
    [draft.availablePlayers, draft.draftedPlayers, draft.leagueSettings],
  );

  return (
    <div className="w-full h-full p-4 flex flex-col gap-4 animate-in fade-in zoom-in-95 duration-500">
      
      {/* Header / Status Bar */}
      <div className="w-full bg-background border border-border/50 rounded-xl p-4 glass-panel flex flex-col md:flex-row items-center justify-between gap-4 shadow-sm relative overflow-hidden">
        {isUserTurn && !draft.draftComplete && (
          <div className="absolute inset-0 bg-primary/5 animate-pulse pointer-events-none" />
        )}
        
        <div className="flex items-center gap-6 z-10">
          <div className="flex flex-col">
            <span className="text-xs text-muted-foreground uppercase tracking-wider font-bold">Status</span>
            <div className="flex items-center gap-2">
              {draft.draftComplete ? (
                <Badge variant="success" className="text-sm px-2 py-0.5"><Trophy className="w-3 h-3 mr-1"/> Draft Complete</Badge>
              ) : (
                <span className="text-xl font-display font-extrabold text-foreground flex items-center gap-2">
                  <Clock className={`w-5 h-5 ${isUserTurn ? "text-primary animate-pulse" : "text-muted-foreground"}`} />
                  Round {draft.currentRound} • Pick {draft.currentPick}
                </span>
              )}
            </div>
          </div>
          
          {!draft.draftComplete && (
            <>
              <div className="h-10 w-px bg-border/50" />
              <div className="flex flex-col">
                <span className="text-xs text-muted-foreground uppercase tracking-wider font-bold">Overall</span>
                <span className="text-xl font-mono font-bold text-foreground">
                  {draft.currentOverallPick.toString().padStart(3, '0')}
                </span>
              </div>
              
              <div className="h-10 w-px bg-border/50" />
              <div className="flex flex-col">
                <span className="text-xs text-muted-foreground uppercase tracking-wider font-bold">On The Clock</span>
                <span className={`text-xl font-display font-bold ${isUserTurn ? 'text-primary' : 'text-foreground'}`}>
                  {currentTeam?.name ?? "—"}
                  {isUserTurn && <span className="ml-2 text-sm bg-primary/20 text-primary px-2 py-0.5 rounded-full uppercase tracking-wider">Your Turn</span>}
                </span>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 z-10 flex-wrap justify-center">
          <Button
            variant="secondary"
            size="sm"
            data-testid="simulate-next-pick"
            onClick={onSimulateNextPick}
            disabled={draft.draftComplete}
            className="font-bold"
          >
            <Play className="w-4 h-4 mr-2" />
            Simulate Next Pick
          </Button>
          <Button
            variant="secondary"
            size="sm"
            data-testid="simulate-until-my-pick"
            onClick={onSimulateUntilMyPick}
            disabled={draft.draftComplete || isUserTurn}
            className="font-bold"
          >
            <SkipForward className="w-4 h-4 mr-2" />
            Simulate Until My Pick
          </Button>
          <Button
            variant="secondary"
            size="sm"
            data-testid="simulate-entire-draft"
            onClick={onSimulateEntireDraft}
            disabled={draft.draftComplete}
            className="font-bold"
          >
            <FastForward className="w-4 h-4 mr-2" />
            Simulate Entire Draft
          </Button>
          <Button 
            variant="outline" 
            size="sm" 
            data-testid="undo-last-pick"
            onClick={onUndoPick} 
            disabled={draft.draftHistory.length === 0}
            className="font-bold border-border/50 hover:bg-secondary"
          >
            <Undo2 className="w-4 h-4 mr-2" />
            Undo Last Pick
          </Button>
        </div>
      </div>

      {/* Recommendation Panel (above Available Players) */}
      {!draft.draftComplete && (
        <RecommendationPanel
          draft={draft}
          data={recommendations}
          isUserTurn={isUserTurn}
          waitingTeamName={currentTeam?.name ?? "the next team"}
          onDraftPlayer={onDraftPlayer}
          onSimulateUntilMyPick={onSimulateUntilMyPick}
        />
      )}

      {/* Main Board Area */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4">
        
        {/* Left Column: Available Players */}
        <div className="lg:col-span-5 h-full min-h-[400px]">
          <AvailablePlayers 
            players={draft.availablePlayers} 
            values={playerValues}
            onDraft={onDraftPlayer} 
            disabled={draft.draftComplete}
          />
        </div>
        
        {/* Middle Column: Draft History */}
        <div className="lg:col-span-3 h-full min-h-[300px]">
          <DraftHistory
            history={draft.draftHistory}
            teamNames={Object.fromEntries(draft.teams.map(t => [t.id, t.name]))}
          />
        </div>
        
        {/* Right Column: Team Rosters */}
        <div className="lg:col-span-4 h-full min-h-[300px]">
          <TeamRosters 
            teams={draft.teams} 
            leagueSettings={draft.leagueSettings} 
            currentTeamOnClock={draft.currentTeamOnClock}
          />
        </div>
        
      </div>

      {/* Developer Debug (simulation tuning only) */}
      <SimulationDebugPanel log={simLog} />
    </div>
  );
}

// Temporary inline Badge component since it wasn't imported initially.
function Badge({ children, variant = "default", className = "" }: { children: React.ReactNode; variant?: "default" | "success"; className?: string }) {
  const base = "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2";
  const variants = {
    default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
    success: "border-transparent bg-success/20 text-success hover:bg-success/30",
  };
  return <div className={`${base} ${variants[variant]} ${className}`}>{children}</div>;
}
