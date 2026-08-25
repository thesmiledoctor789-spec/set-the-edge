import { useMemo } from "react";
import { Draft } from "@/lib/draft/models";
import { 
  materializeFlockFixedDraft, 
  draftFlockFixedPlayer, 
  undoFlockFixedPick, 
  FLOCK_FIXED_LEAGUE_ID,
  fixedPickCount,
  createFlockFixedDraft,
} from "@/lib/historical/fixedFlockLeague";
import { patchSavedLeague } from "@/lib/league/leagueStore";
import { serializeDraft } from "@/lib/draft/serialization";
import { useRecommendations, decisionSnapshotForRecommendation } from "@/components/draft/useRecommendations";
import { useDraftProfileForLeague } from "@/lib/profile/draftProfileStore";
import { AvailablePlayers } from "@/components/draft/AvailablePlayers";
import { DraftBoardGrid } from "@/components/draft/DraftBoardGrid";
import { VideoRecommendation } from "./VideoRecommendation";
import { VideoRoster } from "./VideoRoster";
import { Button } from "@/components/ui/button";
import { 
  AlertDialog, 
  AlertDialogAction, 
  AlertDialogCancel, 
  AlertDialogContent, 
  AlertDialogDescription, 
  AlertDialogFooter, 
  AlertDialogHeader, 
  AlertDialogTitle, 
  AlertDialogTrigger 
} from "@/components/ui/alert-dialog";
import { Undo2, RotateCcw } from "lucide-react";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { PlayerValue } from "@/lib/values/playerValueService";
import { computePlayerValues } from "@/lib/values/playerValueService";
import { ArrowLeft } from "lucide-react";

export function VideoDraftRoom({
  draft,
  onExit,
}: {
  draft: Draft;
  onExit: () => void;
}) {
  const profile = useDraftProfileForLeague(FLOCK_FIXED_LEAGUE_ID);
  const recommendationData = useRecommendations(draft, true, profile);
  const pointOverrides = useMemo(() => {
    const overrides = new Map<string, number>();
    for (const [playerId, preference] of Object.entries(profile.players)) {
      if (preference.projectionPoints !== undefined) {
        overrides.set(playerId, preference.projectionPoints);
      }
    }
    return overrides;
  }, [profile.players]);
  
  const evaluations = useMemo(() => {
    const map = new Map<string, DecisionEvaluation>();
    if (recommendationData.status === "ready") {
      recommendationData.evaluations.forEach(e => map.set(e.playerId, e));
    }
    return map;
  }, [recommendationData]);

  const values = useMemo(
    () =>
      computePlayerValues(
        draft.availablePlayers,
        draft.leagueSettings,
        pointOverrides,
      ),
    [draft.availablePlayers, draft.leagueSettings, pointOverrides],
  );
  const queuedIds = useMemo(() => new Set<string>(), []);
  
  const materialized = useMemo(() => materializeFlockFixedDraft(draft), [draft]);
  const pickCount = fixedPickCount(draft);

  const handleDraft = (playerId: string) => {
    const snapshot = decisionSnapshotForRecommendation(draft, profile, recommendationData, playerId);
    const nextDraft = draftFlockFixedPlayer(draft, playerId, snapshot);
    patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, { draft: serializeDraft(nextDraft) });
  };

  const handleUndo = () => {
    const nextDraft = undoFlockFixedPick(draft);
    patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, { draft: serializeDraft(nextDraft) });
  };

  const handleReset = () => {
    const fresh = createFlockFixedDraft();
    patchSavedLeague(FLOCK_FIXED_LEAGUE_ID, { draft: serializeDraft(fresh) });
  };

  const pickLabel = `${draft.currentRound}.${String(draft.currentPick).padStart(2, "0")}`;
  const progress = (pickCount / 15) * 100;

  return (
    <div className="flex flex-col h-[100dvh] overflow-hidden p-4 gap-4 bg-background">
      {/* TOP BAR */}
      <header className="flex items-center justify-between gap-5 shrink-0 border border-border/50 rounded-xl bg-background/50 p-4 shadow-sm glass-panel">
        <div className="flex items-center gap-8">
          <Button variant="ghost" size="sm" onClick={onExit} data-testid="video-exit-fixed">
            <ArrowLeft className="mr-2 h-4 w-4" /> Video
          </Button>
          <div className="bg-primary/10 text-primary font-black tracking-widest px-6 py-3 rounded-lg uppercase text-xl border border-primary/30 animate-pulse drop-shadow-[0_0_15px_rgba(var(--primary),0.3)]">
            Jynxzi Is On The Clock
          </div>
          <div className="flex items-center gap-6">
            <div className="flex flex-col">
              <span className="text-muted-foreground text-[10px] font-bold uppercase tracking-widest mb-0.5">Current Pick</span>
              <span className="text-3xl font-mono text-foreground font-black leading-none" data-testid="video-current-pick">{pickLabel}</span>
            </div>
            <div className="w-px h-8 bg-border/50" />
            <div className="flex flex-col">
              <span className="text-muted-foreground text-[10px] font-bold uppercase tracking-widest mb-0.5">Round</span>
              <span className="text-3xl font-mono text-foreground font-black leading-none">{draft.currentRound}</span>
            </div>
            <div className="w-44">
              <div className="mb-1 flex justify-between text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                <span>Jynxzi</span>
                <span data-testid="video-pick-progress">{pickCount} / 15</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-border/50">
                <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          </div>
        </div>
        
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={handleUndo} disabled={pickCount === 0} className="font-bold uppercase tracking-wider text-xs h-10 px-4" data-testid="video-undo-pick">
            <Undo2 className="w-4 h-4 mr-2" /> Undo Last Pick
          </Button>
          
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive" size="sm" className="font-bold uppercase tracking-wider text-xs h-10 px-4" data-testid="video-reset-fixed">
                <RotateCcw className="w-4 h-4 mr-2" /> Reset
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                 <AlertDialogTitle>Reset Fixed Scenario?</AlertDialogTitle>
                 <AlertDialogDescription>This will wipe all of Jynxzi's picks and restart from Pick 1.05. This cannot be undone.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                 <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={handleReset} className="bg-destructive text-destructive-foreground hover:bg-destructive/90" data-testid="video-confirm-reset">Reset Draft</AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      {/* MAIN SPLIT */}
      <div className="flex flex-1 min-h-0 gap-4">
        {/* LEFT: Recommendation & Roster */}
        <div className="w-[340px] flex flex-col gap-4 shrink-0 h-full min-h-0">
          <VideoRecommendation data={recommendationData} onTake={handleDraft} />
          <VideoRoster draft={draft} />
        </div>

        {/* MIDDLE: Available Players */}
        <div className="w-[560px] flex flex-col shrink-0 h-full min-h-0">
          <AvailablePlayers 
            players={draft.availablePlayers}
            values={values as Map<string, PlayerValue>}
            evaluations={evaluations}
            profile={profile}
            showDecisionScore={true}
            compact={true}
            queuedIds={queuedIds}
            onToggleQueue={() => {}}
            onSelectPlayer={() => {}}
            onDraft={handleDraft}
            disabled={false}
             marketLabel="Yahoo ADP"
             rankLabel="DraftIQu Rank"
             rankSource="draftiqu"
             showDraftiquValue={true}
             showTier={false}
          />
        </div>

        {/* RIGHT: Board Grid */}
        <div className="flex-1 flex flex-col min-w-0 h-full min-h-0">
           <DraftBoardGrid draft={materialized} fill={true} />
        </div>
      </div>
    </div>
  );
}
