// Recommendation Panel — the first user-facing surface of the Decision
// Engine. PRESENTATION ONLY: it renders existing engine outputs and never
// calculates a recommendation, explanation, or forecast of its own.
//
// Launch-readiness philosophy: answer "Who should I draft next?" at a
// glance. Advanced data (engine scores, component weights, forecast
// detail) lives behind "See Full Analysis".
import { useMemo, useState } from "react";
import type { Draft } from "@/lib/draft/models";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { PlayerForecast } from "@/lib/forecast/forecastModels";
import type { RecommendationData } from "./useRecommendations";
import { Button } from "@/components/ui/button";
import { useDraftProfile } from "@/lib/profile/draftProfileStore";
import type { PlayerPreference } from "@/lib/profile/draftProfileModels";
import { Progress } from "@/components/ui/progress";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { useRoomSettings } from "@/lib/room/roomSettings";
import {
  confidenceCategory,
  confidenceMargin,
  CONFIDENCE_TONES,
  factorLabel,
  lineupRoleLabel,
  topReasons,
} from "@/lib/room/presentation";
import { ChevronDown, Hourglass, SkipForward, Lightbulb } from "lucide-react";

const pct = (x: number) => `${Math.round(x * 100)}%`;

interface RecommendationPanelProps {
  draft: Draft;
  data: RecommendationData;
  isUserTurn: boolean;
  waitingTeamName: string;
  onDraftPlayer: (playerId: string) => void;
  onSimulateUntilMyPick: () => void;
  onSelectPlayer: (playerId: string) => void;
}

export function RecommendationPanel({
  draft,
  data,
  isUserTurn,
  waitingTeamName,
  onDraftPlayer,
  onSimulateUntilMyPick,
  onSelectPlayer,
}: RecommendationPanelProps) {
  const settings = useRoomSettings();
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const profile = useDraftProfile();
  const preferencesActive = profile.preferenceStrength !== "off";

  const nflTeamById = useMemo(
    () => new Map(draft.availablePlayers.map((p) => [p.playerId, p.nflTeam])),
    [draft.availablePlayers],
  );
  const forecastById = useMemo(
    () => new Map((data.forecast?.players ?? []).map((p) => [p.playerId, p])),
    [data.forecast],
  );

  if (draft.draftComplete) return null;

  // ── Waiting state ──
  if (!isUserTurn) {
    return (
      <div
        className="w-full bg-background border border-border/50 rounded-xl glass-panel shadow-sm p-4 flex items-center justify-between gap-4"
        data-testid="recommendation-waiting"
      >
        <div className="flex items-center gap-3 text-muted-foreground">
          <Hourglass className="w-4 h-4" />
          <span className="font-medium">
            Waiting for {waitingTeamName} to pick...
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          className="font-bold"
          data-testid="rec-simulate-until-my-pick"
          onClick={onSimulateUntilMyPick}
        >
          <SkipForward className="w-4 h-4 mr-2" />
          Simulate Until My Pick
        </Button>
      </div>
    );
  }

  // ── Loading state ──
  if (data.status !== "ready" || data.evaluations.length === 0) {
    return (
      <div
        className="w-full bg-background border border-border/50 rounded-xl glass-panel shadow-sm p-6 flex items-center gap-3"
        data-testid="recommendation-loading"
      >
        <Lightbulb className="w-5 h-5 text-primary animate-pulse" />
        <span className="text-muted-foreground font-medium">
          Forecasting the market and evaluating your options...
        </span>
      </div>
    );
  }

  const [top, ...rest] = data.evaluations;
  const alternatives = rest.slice(0, 4);
  const margin = confidenceMargin(data.evaluations);
  const category = confidenceCategory(margin);
  const reasons = topReasons(top);
  const topForecast = forecastById.get(top.playerId);
  const pad = settings.compactMode ? "p-3" : "p-4";

  return (
    <div
      className="w-full bg-background border border-primary/40 rounded-xl glass-panel shadow-md overflow-hidden"
      data-testid="recommendation-panel"
    >
      <div className={`${pad} grid grid-cols-1 xl:grid-cols-12 gap-4`}>
        {/* Primary recommendation */}
        <div className="xl:col-span-5 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Lightbulb className="w-4 h-4 text-primary" />
            <span className="text-xs uppercase tracking-wider font-bold text-primary">
              Set the Edge Recommends
            </span>
            {settings.showConfidence && (
              <span
                className={`ml-auto text-[11px] font-bold rounded-full border px-2 py-0.5 ${CONFIDENCE_TONES[category]}`}
                data-testid="rec-confidence"
              >
                {category}
              </span>
            )}
          </div>
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <button
                  className="text-3xl font-display font-extrabold text-foreground hover:text-primary transition-colors text-left"
                  data-testid="rec-primary-name"
                  onClick={() => onSelectPlayer(top.playerId)}
                >
                  {top.name}
                </button>
                <span
                  className={`text-sm font-bold uppercase text-pos-${top.position.toLowerCase()}`}
                >
                  {top.position}
                </span>
                <span className="text-sm text-muted-foreground font-medium">
                  {nflTeamById.get(top.playerId) ?? ""}
                </span>
              </div>
              <div className="mt-1 text-sm text-muted-foreground">
                <span className="font-mono font-bold text-foreground">
                  {pct(top.inputs.chanceAvailable)}
                </span>{" "}
                chance available at your next pick
              </div>
              <div
                className="mt-1 text-xs font-medium text-foreground/80"
                data-testid="rec-lineup-role"
              >
                {lineupRoleLabel(
                  top.inputs.lineupRole,
                  top.inputs.displacedPlayerName,
                )}
              </div>
            </div>
            <Button
              size="lg"
              className="font-bold shrink-0 min-h-11 px-6 text-base"
              data-testid="rec-draft-primary"
              onClick={() => onDraftPlayer(top.playerId)}
            >
              Draft
            </Button>
          </div>

          {category === "Close Decision" && (
            <p
              className="text-sm text-primary/90 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2"
              data-testid="rec-close-decision-note"
            >
              This one's close. Several players score nearly the same, so
              trust your own rankings if you prefer someone else.
            </p>
          )}

          {settings.showReasons && (
            <ul className="space-y-1 text-sm" data-testid="rec-explanations">
              {reasons.map((f, i) => (
                <li key={`${f.component}-${i}`} className="flex gap-2">
                  <span
                    className={
                      f.direction === "positive"
                        ? "text-success"
                        : "text-muted-foreground"
                    }
                  >
                    {f.direction === "positive" ? "✓" : "⚠"}
                  </span>
                  <span
                    className={
                      f.direction === "positive" ? "" : "text-muted-foreground"
                    }
                  >
                    {factorLabel(f)}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* Everything deeper lives behind Full Analysis */}
          <Collapsible open={analysisOpen} onOpenChange={setAnalysisOpen}>
            <CollapsibleTrigger asChild>
              <button
                className="flex items-center gap-1 text-xs font-bold text-muted-foreground hover:text-foreground transition-colors py-1"
                data-testid="rec-full-analysis-toggle"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${analysisOpen ? "rotate-180" : ""}`}
                />
                See Full Analysis
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <FullAnalysis
                draft={draft}
                evaluation={top}
                forecast={topForecast}
                showEngineScores={settings.showEngineScores}
              />
            </CollapsibleContent>
          </Collapsible>
        </div>

        {/* Top alternatives */}
        <div className="xl:col-span-7">
          <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
            Top Alternatives
          </span>
          <div className="mt-2 space-y-1" data-testid="rec-alternatives">
            {alternatives.map((e) => (
              <AlternativeRow
                key={e.playerId}
                evaluation={e}
                pref={
                  preferencesActive ? profile.players[e.playerId] : undefined
                }
                compact={settings.compactMode}
                onDetails={() => onSelectPlayer(e.playerId)}
                onDraft={() => onDraftPlayer(e.playerId)}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Full Analysis (collapsed by default) ───────────────────────────────────────

function FullAnalysis({
  draft,
  evaluation: e,
  forecast,
  showEngineScores,
}: {
  draft: Draft;
  evaluation: DecisionEvaluation;
  forecast: PlayerForecast | undefined;
  showEngineScores: boolean;
}) {
  const adpDiff = draft.currentOverallPick - e.adp;
  return (
    <div className="mt-2 space-y-3" data-testid="rec-full-analysis">
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <Stat label="Projected points" value={e.inputs.fantasyPoints.toFixed(1)} />
        <Stat label="Market ADP" value={e.adp.toFixed(1)} />
        <Stat
          label="vs current pick"
          value={
            adpDiff >= 0 ? `+${adpDiff} past ADP` : `${adpDiff} before ADP`
          }
        />
        <Stat
          label="Avg simulated pick"
          value={
            forecast?.avgPick != null ? forecast.avgPick.toFixed(1) : "-"
          }
        />
        <Stat label="Overall rank" value={`#${e.inputs.overallRank}`} />
        <Stat
          label="Position rank"
          value={`${e.position}${e.inputs.positionalRank}`}
        />
        <Stat
          label="Lineup role"
          value={lineupRoleLabel(
            e.inputs.lineupRole,
            e.inputs.displacedPlayerName,
          )}
        />
        <Stat
          label="Marginal lineup value"
          value={`${(e.inputs.marginalValue ?? 0).toFixed(1)} pts`}
        />
      </div>
      {showEngineScores && (
        <div className="space-y-1.5" data-testid="rec-transparency">
          <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
            Engine Scores
          </span>
          {e.components
            .filter((c) => c.weight !== 0)
            .map((c) => (
              <div key={c.key} className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground w-32 shrink-0">
                  {c.label}
                </span>
                <Progress value={c.score * 100} className="h-1.5 flex-1" />
                <span className="text-xs font-mono text-muted-foreground w-9 text-right">
                  {c.score.toFixed(2)}
                </span>
                <span className="text-[10px] font-mono text-muted-foreground/70 w-10 text-right">
                  ×{c.weight.toFixed(2)}
                </span>
              </div>
            ))}
          <div className="flex items-center gap-2 pt-1 border-t border-border/50">
            <span className="text-xs font-bold w-32 shrink-0">
              Overall Score
            </span>
            <span className="text-xs font-mono font-bold">
              {e.overallScore.toFixed(2)}
            </span>
          </div>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        Recommendations combine player value, availability forecasts, roster
        fit, market pressure, and your personal rankings.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono font-bold text-foreground text-sm">
        {value}
      </span>
    </div>
  );
}

// ── Alternative row ────────────────────────────────────────────────────────────

function AlternativeRow({
  evaluation: e,
  pref,
  compact,
  onDetails,
  onDraft,
}: {
  evaluation: DecisionEvaluation;
  pref: PlayerPreference | undefined;
  compact: boolean;
  onDetails: () => void;
  onDraft: () => void;
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-secondary/30">
      <div
        className={`flex items-center gap-3 px-3 ${compact ? "py-1.5" : "py-2.5"}`}
      >
        <button
          className="flex-1 min-w-0 text-left group"
          data-testid={`rec-preview-${e.playerId}`}
          onClick={onDetails}
        >
          <span className="font-bold text-sm truncate group-hover:text-primary transition-colors">
            {e.name}
          </span>
          <span
            className={`ml-2 text-xs font-bold uppercase text-pos-${e.position.toLowerCase()}`}
          >
            {e.position}
          </span>
          {pref?.favorite && <span className="ml-1.5 text-xs">⭐</span>}
          {pref?.fade && (
            <span className="ml-1.5 text-xs text-destructive">▼ fade</span>
          )}
          <span className="block text-[11px] text-muted-foreground truncate">
            {lineupRoleLabel(
              e.inputs.lineupRole,
              e.inputs.displacedPlayerName,
            )}
          </span>
        </button>
        <span className="text-xs font-mono text-muted-foreground w-16 text-right shrink-0">
          {pct(e.inputs.chanceAvailable)} avail
        </span>
        <span className="hidden sm:inline text-xs font-mono text-muted-foreground w-14 text-right shrink-0">
          {e.inputs.fantasyPoints.toFixed(0)} pts
        </span>
        <Button
          variant="secondary"
          size="sm"
          className="h-9 px-4 text-xs font-bold"
          data-testid={`rec-draft-${e.playerId}`}
          onClick={onDraft}
        >
          Draft
        </Button>
      </div>
    </div>
  );
}
