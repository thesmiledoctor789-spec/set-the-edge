import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type {
  Draft,
  PickDecisionSnapshot,
} from "@/lib/draft/models";
import { computePlayerValues } from "@/lib/values/playerValueService";
import { AvailablePlayers } from "./AvailablePlayers";
import { DraftHistory } from "./DraftHistory";
import { DraftBoardGrid } from "./DraftBoardGrid";
import { TeamRosters } from "./TeamRosters";
import { SimulatedPickDebug } from "@/lib/simulation/simulationEngine";
import { SimulationDebugPanel } from "./SimulationDebugPanel";
import { RecommendationPanel } from "./RecommendationPanel";
import { PlayerDetailPanel } from "./PlayerDetailPanel";
import { ComparePlayersDialog } from "./ComparePlayersDialog";
import { DraftQueue } from "./DraftQueue";
import { DraftGradeCard } from "./DraftGradeCard";
import { HistoricalRosterLab } from "./HistoricalRosterLab";
import { RoomSettingsMenu } from "./RoomSettingsMenu";
import { QuickPickPanel } from "./QuickPickPanel";
import {
  decisionSnapshotForRecommendation,
  useRecommendations,
} from "./useRecommendations";
import { useRoomSettings } from "@/lib/room/roomSettings";
import { useDraftProfile } from "@/lib/profile/draftProfileStore";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Undo2,
  Trophy,
  Clock,
  Play,
  FastForward,
  SkipForward,
  ChevronDown,
} from "lucide-react";
import {
  Maximize2,
  Minimize2,
  ExternalLink,
  PanelRightOpen,
  LayoutGrid,
  X,
} from "lucide-react";
import { useBoardBroadcast, openBoardPopout } from "@/lib/draft/boardChannel";
import { AnalyticsEvents, track } from "@workspace/access";

interface DraftBoardProps {
  draft: Draft;
  onDraftPlayer: (
    playerId: string,
    decisionSnapshot?: PickDecisionSnapshot,
  ) => void;
  onUndoPick: () => void;
  onSimulateNextPick: () => void;
  onSimulateUntilMyPick: () => void;
  onSimulateEntireDraft: () => void;
  simLog: SimulatedPickDebug[];
  /** Connected live-sync provider id (styles Quick Pick prominence). */
  liveProviderId?: string | null;
}

export function DraftBoard({
  draft,
  onDraftPlayer,
  onUndoPick,
  onSimulateNextPick,
  onSimulateUntilMyPick,
  onSimulateEntireDraft,
  simLog,
  liveProviderId,
}: DraftBoardProps) {
  const currentTeam = draft.teams.find(t => t.id === draft.currentTeamOnClock);
  const isUserTurn = currentTeam?.isUserTeam ?? false;
  const settings = useRoomSettings();
  const profile = useDraftProfile();

  // ── Room UI state (display only) ──
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareId, setCompareId] = useState<string | null>(null);
  const [queueIds, setQueueIds] = useState<string[]>([]);
  const [draftTab, setDraftTab] = useState<"board" | "history">("board");
  // The board starts hidden so the player list and
  // recommendations get the full viewport; reopening is lossless because the
  // grid is a pure render of `draft` and the room UI state lives up here.
  const [boardOpen, setBoardOpen] = useState(false);
  const [boardFullscreen, setBoardFullscreen] = useState(false);
  const [rostersCollapsed, setRostersCollapsed] = useState(false);

  // Stream draft state to any pop-out board windows.
  useBoardBroadcast(draft);

  // Escape exits the fullscreen board.
  useEffect(() => {
    if (!boardFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Defer to higher-priority overlays: if a Radix dialog/popover/select is
      // open above the fullscreen board, let Escape close that one instead.
      const higherOverlay = document.querySelector(
        '[role="dialog"][data-state="open"]:not([data-testid="board-fullscreen-overlay"]), [data-radix-popper-content-wrapper]',
      );
      if (higherOverlay) return;
      setBoardFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [boardFullscreen]);

  // Recommendation data (Forecast → Decision engines) — only computed when
  // the user is on the clock; presentation layer never calculates anything.
  const recommendations = useRecommendations(draft, isUserTurn && !draft.draftComplete);
  const draftWithCurrentDecision = (playerId: string) => {
    const decisionSnapshot: PickDecisionSnapshot | undefined =
      decisionSnapshotForRecommendation(
        draft,
        profile,
        recommendations,
        playerId,
      );
    onDraftPlayer(playerId, decisionSnapshot);
  };

  // Analytics: fire recommendation_viewed once per draft-room session, the
  // first time the panel renders with real recommendations.
  const recoViewedRef = useRef(false);
  useEffect(() => {
    if (recoViewedRef.current) return;
    if (!draft.draftComplete && recommendations.evaluations.length > 0) {
      recoViewedRef.current = true;
      track(AnalyticsEvents.recommendationViewed, { tool: "redraft" });
    }
  }, [draft.draftComplete, recommendations.evaluations.length]);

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

  const evaluationById = useMemo(
    () => new Map(recommendations.evaluations.map((e) => [e.playerId, e])),
    [recommendations.evaluations],
  );
  const topEvaluation = recommendations.evaluations[0];
  const forecastById = useMemo(
    () =>
      new Map(
        (recommendations.forecast?.players ?? []).map((p) => [p.playerId, p]),
      ),
    [recommendations.forecast],
  );
  const availableById = useMemo(
    () => new Map(draft.availablePlayers.map((p) => [p.playerId, p])),
    [draft.availablePlayers],
  );

  // Queue auto-updates: drafted players drop out.
  useEffect(() => {
    setQueueIds((ids) => {
      const next = ids.filter((id) => availableById.has(id));
      return next.length === ids.length ? ids : next;
    });
  }, [availableById]);

  const queueEntries = useMemo(
    () =>
      queueIds
        .map((id) => availableById.get(id))
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map((player) => ({
          player,
          pref: profile.players[player.playerId],
          isRecommendation: topEvaluation?.playerId === player.playerId,
        })),
    [queueIds, availableById, profile, topEvaluation],
  );

  const toggleQueue = (playerId: string) =>
    setQueueIds((ids) =>
      ids.includes(playerId)
        ? ids.filter((id) => id !== playerId)
        : [...ids, playerId],
    );

  const selectedPlayer = selectedId
    ? (availableById.get(selectedId) ?? null)
    : null;

  const gap = settings.compactMode ? "gap-2.5" : "gap-4";

  return (
    <div
      // min-h-full (not h-full): when the recommendation panel expands on the
      // user's pick, the room grows past the viewport and the page scrolls
      // instead of crushing the player list / board columns.
      className={`w-full min-h-full p-4 flex flex-col ${gap} animate-in fade-in zoom-in-95 duration-500 ${
        settings.largeText ? "text-[1.08rem]" : ""
      }`}
      data-testid="draft-room"
    >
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
                <>
                  <Badge variant="success" className="text-sm px-2 py-0.5"><Trophy className="w-3 h-3 mr-1"/> Draft Complete</Badge>
                  {draft.source?.kind === "historical-import" && (
                    <Badge
                      className="border border-primary/30 bg-primary/10 text-[10px] uppercase tracking-wider text-primary"
                      data-testid="historical-draft-badge"
                    >
                      {draft.source.label}
                    </Badge>
                  )}
                </>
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
                  {currentTeam?.name ?? "-"}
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
            Until My Pick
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
            Entire Draft
          </Button>
          {!boardOpen && (
            <Button
              variant="outline"
              size="sm"
              data-testid="board-show"
              onClick={() => setBoardOpen(true)}
              className="font-bold border-border/50 hover:bg-secondary"
            >
              <LayoutGrid className="w-4 h-4 mr-2" />
              Show Draft Board
            </Button>
          )}
          <QuickPickPanel
            draft={draft}
            onDraftPlayer={draftWithCurrentDecision}
            liveProviderId={liveProviderId}
          />
          <Button
            variant="outline"
            size="sm"
            data-testid="undo-last-pick"
            onClick={onUndoPick}
            disabled={
              draft.draftHistory.length === 0 ||
              draft.source?.kind === "historical-import"
            }
            className="font-bold border-border/50 hover:bg-secondary"
          >
            <Undo2 className="w-4 h-4 mr-2" />
            Undo
          </Button>
          <RoomSettingsMenu />
        </div>
      </div>

      {/* Post-draft report card */}
      {draft.draftComplete && <DraftGradeCard draft={draft} />}
      {draft.source?.kind === "historical-import" && (
        <HistoricalRosterLab draft={draft} />
      )}

      {/* Recommendation Panel (above Available Players) */}
      {!draft.draftComplete && (
        <RecommendationPanel
          draft={draft}
          data={recommendations}
          isUserTurn={isUserTurn}
          waitingTeamName={currentTeam?.name ?? "the next team"}
          onDraftPlayer={draftWithCurrentDecision}
          onSimulateUntilMyPick={onSimulateUntilMyPick}
          onSelectPlayer={setSelectedId}
        />
      )}

      {/* Main Board Area.
          Desktop: a viewport-based height keeps each column internally
          scrollable (players list, board, rosters keep their own scroll
          wheels) while the page itself can still scroll when the
          recommendation panel expands on the user's pick — best of both.
          Mobile: columns stack and size to content; the page scrolls. */}
      <div
        className={`flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 lg:h-[calc(100dvh-16rem)] lg:min-h-[520px] lg:flex-none ${gap}`}
      >

        {/* Left Column: Draft Board (hidden by default — its rows/columns free
            up for the player list; grows when rosters collapse) */}
        {boardOpen && (
        <div
          className={`${
            rostersCollapsed ? "lg:col-span-7" : "lg:col-span-5"
          } h-full min-h-[400px] flex flex-col`}
        >
          <div className="flex-1 min-h-[200px] flex flex-col">
            {/* Board | History tab switcher — Board is the primary view. */}
            <div className="flex items-center gap-1 mb-2 shrink-0">
              <button
                type="button"
                data-testid="board-tab"
                onClick={() => setDraftTab("board")}
                className={`px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors border border-border/50 ${
                  draftTab === "board"
                    ? "bg-primary/15 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                Board
              </button>
              <button
                type="button"
                data-testid="history-tab"
                onClick={() => setDraftTab("history")}
                className={`px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors border border-border/50 ${
                  draftTab === "history"
                    ? "bg-primary/15 text-primary"
                    : "bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                History
              </button>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  data-testid="board-fullscreen"
                  title="Fullscreen board"
                  onClick={() => setBoardFullscreen(true)}
                  className="p-1.5 rounded-lg border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="board-popout"
                  title="Pop out board into a new window"
                  onClick={openBoardPopout}
                  className="p-1.5 rounded-lg border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="board-hide"
                  title="Hide board"
                  onClick={() => setBoardOpen(false)}
                  className="p-1.5 rounded-lg border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0">
              {draftTab === "board" ? (
                <DraftBoardGrid draft={draft} />
              ) : (
                <DraftHistory
                  history={draft.draftHistory}
                  teamNames={Object.fromEntries(
                    draft.teams.map((t) => [t.id, t.name]),
                  )}
                />
              )}
            </div>
          </div>
        </div>
        )}

        {/* Middle Column: Players + Queue (fills the board's space when hidden) */}
        <div
          className={`${
            boardOpen
              ? "lg:col-span-4"
              : rostersCollapsed
                ? "lg:col-span-11"
                : "lg:col-span-9"
          } h-full min-h-[400px] flex flex-col ${gap}`}
        >
          <DraftQueue
            entries={queueEntries}
            onReorder={setQueueIds}
            onRemove={(id) => setQueueIds((ids) => ids.filter((x) => x !== id))}
            onDraft={draftWithCurrentDecision}
            onSelectPlayer={setSelectedId}
            canDraft={!draft.draftComplete}
            compact={settings.compactMode}
          />
          <div className="flex-1 min-h-[250px]">
            <AvailablePlayers
              players={draft.availablePlayers}
              values={playerValues}
              evaluations={evaluationById}
              profile={profile}
              showDecisionScore={settings.showDecisionScore}
              compact={settings.compactMode}
              queuedIds={new Set(queueIds)}
              onToggleQueue={toggleQueue}
              onSelectPlayer={setSelectedId}
              onDraft={draftWithCurrentDecision}
              disabled={draft.draftComplete}
            />
          </div>
        </div>

        {/* Right Column: Team Rosters (collapsible to free room for the board) */}
        {rostersCollapsed ? (
          <div className="lg:col-span-1 h-full min-h-0">
            <button
              type="button"
              data-testid="rosters-expand"
              onClick={() => setRostersCollapsed(false)}
              title="Show teams"
              className="w-full lg:h-full flex lg:flex-col items-center justify-center gap-2 rounded-xl border border-border/50 bg-background/60 py-2 lg:py-4 text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors glass-panel"
            >
              <PanelRightOpen className="w-4 h-4 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider lg:[writing-mode:vertical-rl]">
                Teams
              </span>
            </button>
          </div>
        ) : (
          <div className="lg:col-span-3 h-full min-h-[300px]">
            <TeamRosters
              teams={draft.teams}
              leagueSettings={draft.leagueSettings}
              currentTeamOnClock={draft.currentTeamOnClock}
              onCollapse={() => setRostersCollapsed(true)}
            />
          </div>
        )}

      </div>

      {/* Fullscreen board overlay */}
      {boardFullscreen && (
        <div
          className="fixed inset-0 z-[90] bg-background flex flex-col p-4 gap-3"
          data-testid="board-fullscreen-overlay"
          // role=dialog + data-state=open makes the existing global-hotkey
          // overlay gate (AvailablePlayers) treat this like any Radix overlay,
          // so Enter/arrows can't draft players behind the fullscreen board.
          role="dialog"
          data-state="open"
          aria-label="Fullscreen draft board"
        >
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs text-muted-foreground uppercase tracking-wider font-bold">
              Draft Board
            </span>
            <span className="text-sm text-muted-foreground">
              {draft.draftComplete
                ? "Draft complete"
                : `Round ${draft.currentRound} • Pick ${draft.currentPick}`}
            </span>
            <button
              type="button"
              data-testid="board-fullscreen-close"
              onClick={() => setBoardFullscreen(false)}
              className="ml-auto flex items-center gap-1.5 rounded-lg border border-border/50 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground hover:bg-secondary/40 transition-colors"
            >
              <Minimize2 className="w-3.5 h-3.5" /> Exit fullscreen
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <DraftBoardGrid draft={draft} fill />
          </div>
        </div>
      )}

      {/* Developer Debug (advanced, collapsed) */}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <button
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
            data-testid="dev-diagnostics-toggle"
          >
            <ChevronDown className="w-3 h-3" />
            Developer diagnostics
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SimulationDebugPanel log={simLog} />
        </CollapsibleContent>
      </Collapsible>

      {/* Player detail side panel */}
      <PlayerDetailPanel
        draft={draft}
        player={selectedPlayer}
        value={selectedId ? playerValues.get(selectedId) : undefined}
        evaluation={selectedId ? evaluationById.get(selectedId) : undefined}
        topEvaluation={topEvaluation}
        forecast={selectedId ? forecastById.get(selectedId) : undefined}
        profile={profile}
        showEngineScores={settings.showEngineScores}
        onClose={() => setSelectedId(null)}
        onCompare={(id) => setCompareId(id)}
        onDraft={(id) => {
          draftWithCurrentDecision(id);
          setSelectedId(null);
        }}
        canDraft={!draft.draftComplete}
      />

      {/* Comparison dialog */}
      {compareId && (
        <ComparePlayersDialog
          draft={draft}
          playerAId={compareId}
          values={playerValues}
          evaluations={evaluationById}
          topEvaluation={topEvaluation}
          forecast={recommendations.forecast}
          profile={profile}
          onClose={() => setCompareId(null)}
        />
      )}
    </div>
  );
}

// Small local badge. Classes go through cn() so a caller's colors replace the
// variant's instead of fighting them, and extra props (data-testid) reach the element.
function Badge({ children, variant = "default", className = "", ...props }: { children: React.ReactNode; variant?: "default" | "success"; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  const base = "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2";
  const variants = {
    default: "border-transparent bg-primary text-primary-foreground hover:bg-primary/80",
    success: "border-transparent bg-success/20 text-success hover:bg-success/30",
  };
  return <div className={cn(base, variants[variant], className)} {...props}>{children}</div>;
}
