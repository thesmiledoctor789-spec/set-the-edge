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
import { BrandHeader, BrandIdentity } from "@workspace/brand";
import { BetaBadge } from "@workspace/access";
import {
  FLOCK_FIXED_DECISION_CONFIG,
  FLOCK_FIXED_RECOMMENDATION_POLICY,
} from "@/lib/historical/flockFixedRosterPolicy";

export function VideoDraftRoom({
  draft,
  onExit,
}: {
  draft: Draft;
  onExit: () => void;
}) {
  const profile = useDraftProfileForLeague(FLOCK_FIXED_LEAGUE_ID);
  const recommendationData = useRecommendations(draft, true, profile, {
    policy: FLOCK_FIXED_RECOMMENDATION_POLICY,
    decisionConfig: FLOCK_FIXED_DECISION_CONFIG,
  });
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
    const snapshot = decisionSnapshotForRecommendation(
      draft,
      profile,
      recommendationData,
      playerId,
      FLOCK_FIXED_RECOMMENDATION_POLICY,
    );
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
    <div className="flex min-h-[100dvh] flex-col gap-3 overflow-auto bg-background p-2 sm:gap-4 sm:p-4 xl:h-[100dvh] xl:overflow-hidden">
      {/* TOP BAR */}
      <BrandHeader
        variant="compact"
        className="static shrink-0 rounded-xl border border-border/50 bg-background/50 shadow-sm glass-panel"
        innerClassName="flex-col items-stretch gap-3 p-3 sm:p-4 xl:flex-row xl:items-center xl:justify-between xl:gap-5"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5 2xl:gap-8">
          <BrandIdentity
            variant="compact"
            wordmark="responsive"
            badge={<BetaBadge />}
          />
          <Button variant="ghost" size="sm" onClick={onExit} data-testid="video-exit-fixed">
            <ArrowLeft className="mr-2 h-4 w-4" /> Video
          </Button>
          <div className="rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-center text-sm font-black uppercase tracking-widest text-primary animate-pulse drop-shadow-[0_0_15px_rgba(var(--primary),0.3)] sm:px-5 sm:py-3 sm:text-lg 2xl:px-6 2xl:text-xl">
            Jynxzi Is On The Clock
          </div>
          <div className="flex flex-wrap items-center justify-between gap-4 sm:justify-start 2xl:gap-6">
            <div className="flex flex-col">
              <span className="text-muted-foreground text-[10px] font-bold uppercase tracking-widest mb-0.5">Current Pick</span>
              <span className="text-3xl font-mono text-foreground font-black leading-none" data-testid="video-current-pick">{pickLabel}</span>
            </div>
            <div className="w-px h-8 bg-border/50" />
            <div className="flex flex-col">
              <span className="text-muted-foreground text-[10px] font-bold uppercase tracking-widest mb-0.5">Round</span>
              <span className="text-3xl font-mono text-foreground font-black leading-none">{draft.currentRound}</span>
            </div>
            <div className="min-w-40 flex-1 sm:w-44 sm:flex-none">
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
        
        <div className="flex items-center justify-end gap-2 sm:gap-3">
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
      </BrandHeader>

      {/* MAIN SPLIT */}
      <div className="flex min-h-0 flex-col gap-4 xl:flex-1 xl:flex-row">
        {/* LEFT: Recommendation & Roster */}
        <div className="flex h-auto min-h-0 w-full shrink-0 flex-col gap-4 xl:h-full xl:w-[400px] 2xl:w-[460px]">
          <VideoRecommendation data={recommendationData} onTake={handleDraft} />
          <VideoRoster draft={draft} />
        </div>

        {/* MIDDLE: Available Players */}
        <div className="flex h-[640px] min-h-0 w-full shrink-0 flex-col xl:h-full xl:w-[460px] 2xl:w-[560px]">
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
             rankLabel="DraftIQu Overall Rank"
             rankSource="draftiqu"
             showDraftiquValue={true}
             showTier={false}
          />
        </div>

        {/* RIGHT: Board Grid */}
        <div className="flex h-[640px] min-h-0 min-w-0 w-full flex-col xl:h-full xl:flex-1">
           <DraftBoardGrid draft={materialized} fill={true} />
        </div>
      </div>
    </div>
  );
}
