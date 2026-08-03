// Recommendation Panel — the first user-facing surface of the Decision
// Engine. PRESENTATION ONLY: it renders existing engine outputs and never
// calculates a recommendation, explanation, or forecast of its own.
import { useMemo, useState } from "react";
import type { Draft } from "@/lib/draft/models";
import type {
  DecisionEvaluation,
  DecisionFactor,
} from "@/lib/decision/decisionModels";
import type { Forecast, PlayerForecast } from "@/lib/forecast/forecastModels";
import type { RecommendationData } from "./useRecommendations";
import { Button } from "@/components/ui/button";
import { useDraftProfile } from "@/lib/profile/draftProfileStore";
import type {
  PlayerPreference,
  UserDraftProfile,
} from "@/lib/profile/draftProfileModels";
import { Progress } from "@/components/ui/progress";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  ChevronDown,
  Eye,
  Hourglass,
  Settings2,
  SkipForward,
  Sparkles,
} from "lucide-react";

// ── Presentation settings (display toggles only) ───────────────────────────────

interface PanelSettings {
  showEngineScores: boolean;
  showConfidence: boolean;
  showExplanations: boolean;
}

// ── Fixed factor labels ────────────────────────────────────────────────────────
// A static lookup from structured engine factors to display strings — the
// panel does NOT generate explanations; direction + component come straight
// from the Decision Engine's explanation object.

const FACTOR_LABELS: Record<string, { positive: string; negative: string }> = {
  value: {
    positive: "Elite remaining player value",
    negative: "Similar value likely available later",
  },
  forecast: {
    positive: "Very unlikely to survive until your next pick",
    negative: "Likely still available at your next pick",
  },
  rosterFit: {
    positive: "Excellent fit with current roster",
    negative: "Position already well covered",
  },
  marketPressure: {
    positive: "Heavy market demand right now",
    negative: "Little market pressure on this player",
  },
  userPreference: {
    positive: "You rate this player highly",
    negative: "Your rankings are lower on this player",
  },
};

function factorLabel(factor: DecisionFactor): string {
  const entry = FACTOR_LABELS[factor.component];
  if (!entry) return factor.component;
  return factor.direction === "positive" ? entry.positive : entry.negative;
}

// ── Confidence (presentation-layer normalization of engine scores) ─────────────
// How clearly the top evaluation separates from the rest of the pool:
// the score margin over the runner-up, normalized by the pool's score
// spread. Pure display math over existing overallScores.

function confidenceFrom(evaluations: DecisionEvaluation[]): number {
  if (evaluations.length < 2) return 1;
  const scores = evaluations.map((e) => e.overallScore);
  const spread = scores[0] - scores[scores.length - 1];
  if (spread <= 0) return 0.5;
  const margin = scores[0] - scores[1];
  return Math.min(1, Math.max(0.05, (margin / spread) * 6));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

// ── User preference surfacing (presentation only) ──────────────────────────────
// Badges rendered straight from the User Draft Profile; consensus rank is
// the market ADP order over the remaining pool.

function PreferenceBadges({
  pref,
  consensusRank,
  className = "",
}: {
  pref: PlayerPreference | undefined;
  consensusRank: number | undefined;
  className?: string;
}) {
  if (!pref) return null;
  const badges: { key: string; text: string; tone: string }[] = [];
  if (pref.favorite)
    badges.push({
      key: "favorite",
      text: "⭐ One of your favorites",
      tone: "text-primary border-primary/40 bg-primary/10",
    });
  if (pref.fade)
    badges.push({
      key: "fade",
      text: "▼ You have faded this player",
      tone: "text-destructive border-destructive/40 bg-destructive/10",
    });
  if (
    pref.rankOverride !== undefined &&
    consensusRank !== undefined &&
    pref.rankOverride !== consensusRank
  ) {
    const delta = consensusRank - pref.rankOverride;
    badges.push(
      delta > 0
        ? {
            key: "rank",
            text: `▲ Ranked ${delta} spot${delta === 1 ? "" : "s"} above consensus`,
            tone: "text-success border-success/40 bg-success/10",
          }
        : {
            key: "rank",
            text: `▼ Ranked ${-delta} spot${delta === -1 ? "" : "s"} below consensus`,
            tone: "text-muted-foreground border-border bg-secondary/40",
          },
    );
  }
  if (pref.tier !== undefined)
    badges.push({
      key: "tier",
      text: `Tier ${pref.tier}`,
      tone: "text-foreground border-border bg-secondary/40",
    });
  if (badges.length === 0) return null;
  return (
    <div
      className={`flex flex-wrap gap-1.5 ${className}`}
      data-testid="rec-preference-badges"
    >
      {badges.map((b) => (
        <span
          key={b.key}
          className={`text-[11px] font-bold rounded-full border px-2 py-0.5 ${b.tone}`}
        >
          {b.text}
        </span>
      ))}
    </div>
  );
}

/** The user's own top-ranked available player, when their profile ranks
 *  disagree with the engine's recommendation. */
function userTopChoice(
  profile: UserDraftProfile,
  draft: Draft,
): { playerId: string; name: string } | null {
  let best: { playerId: string; name: string; rank: number } | null = null;
  for (const p of draft.availablePlayers) {
    const rank = profile.players[p.playerId]?.rankOverride;
    if (rank !== undefined && (!best || rank < best.rank)) {
      best = { playerId: p.playerId, name: p.name, rank };
    }
  }
  return best;
}

// ── Panel ──────────────────────────────────────────────────────────────────────

interface RecommendationPanelProps {
  draft: Draft;
  data: RecommendationData;
  isUserTurn: boolean;
  waitingTeamName: string;
  onDraftPlayer: (playerId: string) => void;
  onSimulateUntilMyPick: () => void;
}

export function RecommendationPanel({
  draft,
  data,
  isUserTurn,
  waitingTeamName,
  onDraftPlayer,
  onSimulateUntilMyPick,
}: RecommendationPanelProps) {
  const [settings, setSettings] = useState<PanelSettings>({
    showEngineScores: true,
    showConfidence: true,
    showExplanations: true,
  });
  const [previewId, setPreviewId] = useState<string | null>(null);
  const profile = useDraftProfile();
  const preferencesActive = profile.preferenceStrength !== "off";

  // Consensus rank = ADP order over the FULL pool (drafted included) so
  // badge deltas stay stable as the draft progresses and match the ranks
  // the user set on the profile page.
  const consensusRankById = useMemo(() => {
    const m = new Map<string, number>();
    [...draft.availablePlayers, ...draft.draftedPlayers]
      .sort((a, b) => a.adp - b.adp)
      .forEach((p, i) => m.set(p.playerId, i + 1));
    return m;
  }, [draft.availablePlayers, draft.draftedPlayers]);

  const nflTeamById = useMemo(
    () =>
      new Map(draft.availablePlayers.map((p) => [p.playerId, p.nflTeam])),
    [draft.availablePlayers],
  );
  const forecastById = useMemo(
    () =>
      new Map(
        (data.forecast?.players ?? []).map((p) => [p.playerId, p]),
      ),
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
        <Sparkles className="w-5 h-5 text-primary animate-pulse" />
        <span className="text-muted-foreground font-medium">
          Forecasting the market and evaluating your options...
        </span>
      </div>
    );
  }

  const [top, ...rest] = data.evaluations;
  const alternatives = rest.slice(0, 4);
  const topFive = data.evaluations.slice(0, 5);
  const confidence = confidenceFrom(data.evaluations);
  const adpDiff = draft.currentOverallPick - top.adp;

  return (
    <div
      className="w-full bg-background border border-primary/40 rounded-xl glass-panel shadow-md overflow-hidden"
      data-testid="recommendation-panel"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 pt-3 pb-2 border-b border-border/50">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-primary" />
          <span className="text-xs uppercase tracking-wider font-bold text-primary">
            DraftIQu Recommends
          </span>
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2"
              data-testid="rec-settings"
            >
              <Settings2 className="w-4 h-4" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Display Settings
            </p>
            {(
              [
                ["showEngineScores", "Show engine scores"],
                ["showConfidence", "Show confidence"],
                ["showExplanations", "Show explanations"],
              ] as const
            ).map(([key, label]) => (
              <div key={key} className="flex items-center justify-between">
                <Label htmlFor={`rec-${key}`} className="text-sm">
                  {label}
                </Label>
                <Switch
                  id={`rec-${key}`}
                  checked={settings[key]}
                  onCheckedChange={(checked) =>
                    setSettings((s) => ({ ...s, [key]: checked }))
                  }
                />
              </div>
            ))}
          </PopoverContent>
        </Popover>
      </div>

      <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Primary recommendation */}
        <div className="xl:col-span-5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  className="text-2xl font-display font-extrabold text-foreground"
                  data-testid="rec-primary-name"
                >
                  {top.name}
                </span>
                <span
                  className={`text-sm font-bold uppercase text-pos-${top.position.toLowerCase()}`}
                >
                  {top.position}
                </span>
                <span className="text-sm text-muted-foreground font-medium">
                  {nflTeamById.get(top.playerId) ?? ""}
                </span>
              </div>
              <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground flex-wrap">
                <span>
                  <span className="font-mono font-bold text-foreground">
                    {top.inputs.fantasyPoints.toFixed(1)}
                  </span>{" "}
                  proj pts
                </span>
                <span>
                  <span className="font-mono font-bold text-foreground">
                    {pct(top.inputs.chanceAvailable)}
                  </span>{" "}
                  available at your next pick
                </span>
              </div>
              <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground flex-wrap">
                <span>
                  ADP{" "}
                  <span className="font-mono font-bold text-foreground">
                    {top.adp}
                  </span>
                </span>
                <span data-testid="rec-adp-diff">
                  {adpDiff >= 0 ? (
                    <>
                      <span className="font-mono font-bold text-success">
                        +{adpDiff}
                      </span>{" "}
                      picks past ADP
                    </>
                  ) : (
                    <>
                      <span className="font-mono font-bold text-foreground">
                        {adpDiff}
                      </span>{" "}
                      picks before ADP
                    </>
                  )}
                </span>
              </div>
              {preferencesActive && (
                <PreferenceBadges
                  pref={profile.players[top.playerId]}
                  consensusRank={consensusRankById.get(top.playerId)}
                  className="mt-2"
                />
              )}
            </div>
            <Button
              className="font-bold shrink-0"
              data-testid="rec-draft-primary"
              onClick={() => onDraftPlayer(top.playerId)}
            >
              Draft
            </Button>
          </div>

          {settings.showConfidence && (
            <div className="space-y-1" data-testid="rec-confidence">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="uppercase tracking-wider font-bold">
                  Confidence
                </span>
                <span className="font-mono">{pct(confidence)}</span>
              </div>
              <Progress value={confidence * 100} className="h-2" />
            </div>
          )}

          {preferencesActive &&
            (() => {
              const yours = userTopChoice(profile, draft);
              if (!yours || yours.playerId === top.playerId) return null;
              const yoursFc = forecastById.get(yours.playerId);
              const topFc = forecastById.get(top.playerId);
              return (
                <div
                  className="rounded-lg border border-border/50 bg-secondary/30 px-3 py-2 text-sm"
                  data-testid="rec-rankings-disagreement"
                >
                  <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
                    Your rankings say
                  </span>
                  <p className="mt-0.5">
                    <span className="font-bold">{yours.name}</span> is your
                    top-ranked player available.
                    {topFc && yoursFc && (
                      <span className="text-muted-foreground">
                        {" "}
                        DraftIQu leans {top.name.split(" ").slice(-1)[0]}:
                        only {pct(topFc.chanceAvailable)} chance he reaches
                        your next pick, vs {pct(yoursFc.chanceAvailable)} for{" "}
                        {yours.name.split(" ").slice(-1)[0]}.
                      </span>
                    )}
                  </p>
                </div>
              );
            })()}

          {settings.showExplanations && (
            <div className="space-y-1" data-testid="rec-explanations">
              <span className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
                Why {top.name.split(" ").slice(-1)[0]}?
              </span>
              <ul className="space-y-0.5 text-sm">
                {top.explanation.topPositiveFactors.map((f) => (
                  <li key={`p-${f.component}`} className="flex gap-2">
                    <span className="text-success">✓</span>
                    <span>{factorLabel(f)}</span>
                  </li>
                ))}
                {top.explanation.topNegativeFactors.map((f) => (
                  <li
                    key={`n-${f.component}`}
                    className="flex gap-2 text-muted-foreground"
                  >
                    <span>⚠</span>
                    <span>{factorLabel(f)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {settings.showEngineScores && (
            <Collapsible>
              <CollapsibleTrigger asChild>
                <button
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  data-testid="rec-transparency-toggle"
                >
                  <ChevronDown className="w-3 h-3" />
                  Why did DraftIQu recommend this?
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <div
                  className="mt-2 space-y-1.5"
                  data-testid="rec-transparency"
                >
                  {top.components
                    .filter((c) => c.weight !== 0)
                    .map((c) => (
                      <div key={c.key} className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground w-32 shrink-0">
                          {c.label}
                        </span>
                        <Progress
                          value={c.score * 100}
                          className="h-1.5 flex-1"
                        />
                        <span className="text-xs font-mono text-muted-foreground w-9 text-right">
                          {c.score.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  <div className="flex items-center gap-2 pt-1 border-t border-border/50">
                    <span className="text-xs font-bold w-32 shrink-0">
                      Overall Score
                    </span>
                    <span className="text-xs font-mono font-bold">
                      {top.overallScore.toFixed(2)}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground pt-1">
                    Recommendations combine player value, availability
                    forecasts, roster fit, and market pressure.
                  </p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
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
                pref={preferencesActive ? profile.players[e.playerId] : undefined}
                consensusRank={consensusRankById.get(e.playerId)}
                showScore={settings.showEngineScores}
                previewOpen={previewId === e.playerId}
                onTogglePreview={() =>
                  setPreviewId((id) =>
                    id === e.playerId ? null : e.playerId,
                  )
                }
                forecast={forecastById.get(e.playerId)}
                fullForecast={data.forecast}
                onDraft={() => onDraftPlayer(e.playerId)}
              />
            ))}
          </div>
          {/* Preview also available on the primary recommendation */}
          {topFive[0] && (
            <div className="mt-2">
              <button
                className="text-xs text-muted-foreground hover:text-foreground transition-colors flex items-center gap-1"
                data-testid="rec-preview-primary"
                onClick={() =>
                  setPreviewId((id) =>
                    id === top.playerId ? null : top.playerId,
                  )
                }
              >
                <Eye className="w-3 h-3" /> Preview {top.name}
              </button>
              {previewId === top.playerId && (
                <PreviewDetails
                  evaluation={top}
                  forecast={forecastById.get(top.playerId)}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Alternative row ────────────────────────────────────────────────────────────

function AlternativeRow({
  evaluation: e,
  pref,
  consensusRank,
  showScore,
  previewOpen,
  onTogglePreview,
  forecast,
  onDraft,
}: {
  evaluation: DecisionEvaluation;
  pref: PlayerPreference | undefined;
  consensusRank: number | undefined;
  showScore: boolean;
  previewOpen: boolean;
  onTogglePreview: () => void;
  forecast: PlayerForecast | undefined;
  fullForecast: Forecast | null;
  onDraft: () => void;
}) {
  return (
    <div className="rounded-lg border border-border/50 bg-secondary/30">
      <div className="flex items-center gap-3 px-3 py-2">
        <div className="flex-1 min-w-0">
          <span className="font-bold text-sm truncate">{e.name}</span>
          <span
            className={`ml-2 text-xs font-bold uppercase text-pos-${e.position.toLowerCase()}`}
          >
            {e.position}
          </span>
          {pref?.favorite && <span className="ml-1.5 text-xs">⭐</span>}
          {pref?.fade && (
            <span className="ml-1.5 text-xs text-destructive">▼ fade</span>
          )}
          {pref?.rankOverride !== undefined &&
            consensusRank !== undefined &&
            pref.rankOverride !== consensusRank && (
              <span className="ml-1.5 text-[11px] text-muted-foreground font-mono">
                {consensusRank - pref.rankOverride > 0 ? "▲" : "▼"}
                {Math.abs(consensusRank - pref.rankOverride)}
              </span>
            )}
        </div>
        {showScore && (
          <div className="flex items-center gap-2 w-28 shrink-0">
            <Progress
              value={Math.min(100, e.overallScore * 35)}
              className="h-1.5 flex-1"
            />
            <span className="text-xs font-mono text-muted-foreground">
              {e.overallScore.toFixed(2)}
            </span>
          </div>
        )}
        <span className="text-xs font-mono text-muted-foreground w-16 text-right shrink-0">
          {pct(e.inputs.chanceAvailable)} avail
        </span>
        <span className="text-xs font-mono text-muted-foreground w-14 text-right shrink-0">
          {e.inputs.fantasyPoints.toFixed(0)} pts
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          data-testid={`rec-preview-${e.playerId}`}
          onClick={onTogglePreview}
        >
          <Eye className="w-3 h-3 mr-1" />
          Preview
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="h-7 px-3 text-xs font-bold"
          data-testid={`rec-draft-${e.playerId}`}
          onClick={onDraft}
        >
          Draft
        </Button>
      </div>
      {previewOpen && (
        <PreviewDetails evaluation={e} forecast={forecast} />
      )}
    </div>
  );
}

// ── What-if preview (existing forecast data only) ──────────────────────────────

function PreviewDetails({
  evaluation: e,
  forecast,
}: {
  evaluation: DecisionEvaluation;
  forecast: PlayerForecast | undefined;
}) {
  const urgency = e.components.find((c) => c.key === "forecast")?.score ?? 0;
  const pressure =
    e.components.find((c) => c.key === "marketPressure")?.score ?? 0;
  const survives = forecast?.chanceAvailable ?? e.inputs.chanceAvailable;
  return (
    <div
      className="px-3 pb-3 pt-1 grid grid-cols-3 gap-3 border-t border-border/50"
      data-testid={`rec-preview-details-${e.playerId}`}
    >
      {(
        [
          ["Chance Survives", survives],
          ["Forecast Urgency", urgency],
          ["Market Pressure", pressure],
        ] as const
      ).map(([label, value]) => (
        <div key={label} className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
            <span className="uppercase tracking-wider font-bold">
              {label}
            </span>
            <span className="font-mono">{pct(value)}</span>
          </div>
          <Progress value={value * 100} className="h-1.5" />
        </div>
      ))}
    </div>
  );
}
