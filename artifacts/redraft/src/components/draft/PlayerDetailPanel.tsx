// Player Detail side panel — deep information one click away from the
// table. Renders EXISTING engine outputs (Decision evaluation, Forecast,
// Player Value, market ADP) plus the user's own profile preferences.
import { useEffect, useMemo, useState } from "react";
import type { Draft, Player } from "@/lib/draft/models";
import type { PlayerValue } from "@/lib/values/playerValueService";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";
import type { PlayerForecast } from "@/lib/forecast/forecastModels";
import type { UserDraftProfile } from "@/lib/profile/draftProfileModels";
import { setPlayerPreference } from "@/lib/profile/draftProfileStore";
import { MOCK_PLAYERS } from "@/lib/draft/mockPlayers";
import { completeRankMap } from "@/lib/profile/rankings";
import {
  factorLabel,
  lineupRoleLabel,
  whyNotRecommended,
} from "@/lib/room/presentation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GitCompareArrows, Lightbulb, Star, TrendingDown } from "lucide-react";
import {
  AnalyticsEvents,
  UpgradeModal,
  track,
  useAccountGate,
  useEntitlements,
} from "@workspace/access";

const pct = (x: number) => `${Math.round(x * 100)}%`;

interface PlayerDetailPanelProps {
  draft: Draft;
  player: Player | null;
  value: PlayerValue | undefined;
  evaluation: DecisionEvaluation | undefined;
  topEvaluation: DecisionEvaluation | undefined;
  forecast: PlayerForecast | undefined;
  profile: UserDraftProfile;
  showEngineScores: boolean;
  onClose: () => void;
  onCompare: (playerId: string) => void;
  onDraft: (playerId: string) => void;
  canDraft: boolean;
}

export function PlayerDetailPanel({
  draft,
  player,
  value,
  evaluation,
  topEvaluation,
  forecast,
  profile,
  showEngineScores,
  onClose,
  onCompare,
  onDraft,
  canDraft,
}: PlayerDetailPanelProps) {
  const { isPremium, isSignedIn } = useEntitlements();
  const { requireAccount, gateModal } = useAccountGate();
  const [showUpgrade, setShowUpgrade] = useState(false);
  const pref = player ? profile.players[player.playerId] : undefined;
  // Complete user rank reconciled against the full pool — every player has one.
  const rankMap = useMemo(
    () => completeRankMap(profile.rankings, MOCK_PLAYERS),
    [profile.rankings],
  );
  const userRank = player ? rankMap.get(player.playerId) : undefined;
  const [note, setNote] = useState(pref?.note ?? "");
  useEffect(() => {
    setNote(pref?.note ?? "");
    // Reload note when a different player opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player?.playerId]);

  if (!player) return null;
  const isRecommendation = topEvaluation?.playerId === player.playerId;
  const whyNot =
    evaluation && topEvaluation && !isRecommendation
      ? whyNotRecommended(evaluation, topEvaluation)
      : [];

  return (
    <>
    <Sheet open={!!player} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        aria-describedby={undefined}
        side="right"
        className="w-full sm:max-w-md overflow-y-auto custom-scrollbar"
        data-testid="player-detail-panel"
      >
        <SheetHeader className="pb-0">
          <SheetTitle className="flex items-baseline gap-2 flex-wrap text-left">
            <span className="text-2xl font-display font-extrabold">
              {player.name}
            </span>
            <span
              className={`text-sm font-bold uppercase text-pos-${player.position.toLowerCase()}`}
            >
              {player.position}
            </span>
            <span className="text-sm text-muted-foreground font-medium">
              {player.nflTeam} · Bye {player.byeWeek}
            </span>
          </SheetTitle>
        </SheetHeader>

        <div className="px-4 pb-6 space-y-5">
          {/* Actions */}
          <div className="flex gap-2">
            <Button
              className="font-bold flex-1 min-h-11"
              data-testid="detail-draft"
              onClick={() => onDraft(player.playerId)}
              disabled={!canDraft}
            >
              Draft {player.name.split(" ").slice(-1)[0]}
            </Button>
            <Button
              variant="secondary"
              className="font-bold min-h-11"
              data-testid="detail-compare"
              onClick={() => {
                // Player Compare is a Premium feature — intercept the trigger.
                if (!isSignedIn) {
                  track(AnalyticsEvents.premiumFeatureClicked, {
                    tool: "redraft",
                    feature: "player-compare",
                  });
                  requireAccount("player-compare");
                  return;
                }
                if (!isPremium) {
                  setShowUpgrade(true);
                  return;
                }
                onCompare(player.playerId);
              }}
            >
              <GitCompareArrows className="w-4 h-4 mr-2" />
              Compare
            </Button>
          </div>

          {/* Recommendation status + explanation */}
          {isRecommendation && topEvaluation && (
            <Section title="Set the Edge's Pick" testid="detail-recommended">
              <p className="text-sm flex items-center gap-2 text-primary font-bold">
                <Lightbulb className="w-4 h-4" /> Current recommendation
              </p>
              <ReasonList evaluation={topEvaluation} />
            </Section>
          )}
          {!isRecommendation && evaluation && (
            <Section
              title="Why isn't this the recommendation?"
              testid="detail-why-not"
            >
              <ul className="space-y-1 text-sm">
                {whyNot.map((r) => (
                  <li key={r.key} className="flex gap-2">
                    <span className="text-muted-foreground">•</span>
                    <span>{r.text}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {!evaluation && (
            <p className="text-xs text-muted-foreground">
              Recommendation analysis appears when you're on the clock.
            </p>
          )}
          {evaluation && !isRecommendation && (
            <Section title="Recommendation Factors">
              <ReasonList evaluation={evaluation} />
            </Section>
          )}

          {evaluation && (
            <Section title="Lineup Opportunity" testid="detail-lineup-value">
              <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                <Stat
                  label="Role"
                  value={lineupRoleLabel(
                    evaluation.inputs.lineupRole,
                    evaluation.inputs.displacedPlayerName,
                  )}
                />
                <Stat
                  label="Value added"
                  value={`${(evaluation.inputs.marginalValue ?? 0).toFixed(1)} pts`}
                />
                <Stat
                  label="Replacement"
                  value={`${(evaluation.inputs.replacementBaseline ?? 0).toFixed(1)} pts`}
                />
              </div>
            </Section>
          )}

          {/* Forecast */}
          <Section title="Forecast" testid="detail-forecast">
            {forecast ? (
              <div className="space-y-2">
                <Bar
                  label="Available at your next pick"
                  value={forecast.chanceAvailable}
                />
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <Stat
                    label="Avg simulated pick"
                    value={forecast.avgPick?.toFixed(1) ?? "-"}
                  />
                  <Stat
                    label="Range"
                    value={
                      forecast.earliestPick != null &&
                      forecast.latestPick != null
                        ? `${forecast.earliestPick}–${forecast.latestPick}`
                        : "-"
                    }
                  />
                  <Stat
                    label="vs market ADP"
                    value={
                      forecast.diffFromAdp != null
                        ? `${forecast.diffFromAdp > 0 ? "+" : ""}${forecast.diffFromAdp.toFixed(1)}`
                        : "-"
                    }
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Forecast data appears when you're on the clock.
              </p>
            )}
          </Section>

          {/* Market data */}
          <Section title="Market" testid="detail-market">
            <div className="grid grid-cols-2 gap-x-4 gap-y-1">
              <Stat label="Market ADP" value={player.adp.toFixed(1)} />
              <Stat
                label="Current pick"
                value={String(draft.currentOverallPick)}
              />
              <Stat
                label="Projected points"
                value={value ? value.fantasyPoints.toFixed(1) : "-"}
              />
              <Stat
                label="Overall rank"
                value={value ? `#${value.overallRank}` : "-"}
              />
              <Stat
                label="Position rank"
                value={
                  value ? `${player.position}${value.positionalRank}` : "-"
                }
              />
            </div>
          </Section>

          {/* Engine scores (advanced, setting-gated) */}
          {showEngineScores && evaluation && (
            <Section title="Engine Scores" testid="detail-engine-scores">
              <div className="space-y-1.5">
                {evaluation.components
                  .filter((c) => c.weight !== 0)
                  .map((c) => (
                    <div key={c.key} className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground w-28 shrink-0">
                        {c.label}
                      </span>
                      <Progress value={c.score * 100} className="h-1.5 flex-1" />
                      <span className="text-xs font-mono text-muted-foreground w-9 text-right">
                        {c.score.toFixed(2)}
                      </span>
                    </div>
                  ))}
                <div className="flex items-center justify-between pt-1 border-t border-border/50 text-xs font-bold">
                  <span>Overall Score</span>
                  <span className="font-mono">
                    {evaluation.overallScore.toFixed(2)}
                  </span>
                </div>
              </div>
            </Section>
          )}

          {/* Your take */}
          <Section title="Your Take" testid="detail-your-take">
            <div className="flex gap-2">
              <Button
                variant={pref?.favorite ? "default" : "outline"}
                size="sm"
                className="font-bold flex-1"
                data-testid="detail-favorite"
                onClick={() =>
                  setPlayerPreference(player.playerId, {
                    favorite: pref?.favorite ? undefined : true,
                    fade: undefined,
                  })
                }
              >
                <Star className="w-4 h-4 mr-1.5" />
                {pref?.favorite ? "Favorited" : "Favorite"}
              </Button>
              <Button
                variant={pref?.fade ? "destructive" : "outline"}
                size="sm"
                className="font-bold flex-1"
                data-testid="detail-fade"
                onClick={() =>
                  setPlayerPreference(player.playerId, {
                    fade: pref?.fade ? undefined : true,
                    favorite: undefined,
                  })
                }
              >
                <TrendingDown className="w-4 h-4 mr-1.5" />
                {pref?.fade ? "Faded" : "Fade"}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="text-xs text-muted-foreground font-bold">
                  Your Rank
                </span>
                <p className="font-mono font-bold" data-testid="detail-rank">
                  {userRank ?? "-"}
                </p>
              </div>
              <div>
                <span className="text-xs text-muted-foreground font-bold">
                  Tier
                </span>
                <Select
                  value={pref?.tier !== undefined ? String(pref.tier) : "none"}
                  onValueChange={(v) =>
                    setPlayerPreference(player.playerId, {
                      tier: v === "none" ? undefined : Number(v),
                    })
                  }
                >
                  <SelectTrigger className="h-9 mt-0.5" data-testid="detail-tier">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No tier</SelectItem>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((t) => (
                      <SelectItem key={t} value={String(t)}>
                        Tier {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <span className="text-xs text-muted-foreground font-bold">
                Notes
              </span>
              <Textarea
                className="mt-1 min-h-[72px] text-sm"
                placeholder="Your notes on this player..."
                value={note}
                data-testid="detail-note"
                onChange={(e) => setNote(e.target.value)}
                onBlur={() =>
                  setPlayerPreference(player.playerId, {
                    note: note.trim() === "" ? undefined : note,
                  })
                }
              />
            </div>
          </Section>
        </div>
      </SheetContent>
    </Sheet>
    <UpgradeModal
      open={showUpgrade}
      onClose={() => setShowUpgrade(false)}
      feature="Player Compare"
    />
    {gateModal}
    </>
  );
}

function Section({
  title,
  children,
  testid,
}: {
  title: string;
  children: React.ReactNode;
  testid?: string;
}) {
  return (
    <div className="space-y-2" data-testid={testid}>
      <h4 className="text-xs uppercase tracking-wider font-bold text-muted-foreground">
        {title}
      </h4>
      {children}
    </div>
  );
}

function ReasonList({ evaluation }: { evaluation: DecisionEvaluation }) {
  return (
    <ul className="space-y-1 text-sm">
      {evaluation.explanation.topPositiveFactors.map((f) => (
        <li key={`p-${f.component}`} className="flex gap-2">
          <span className="text-success">✓</span>
          <span>{factorLabel(f)}</span>
        </li>
      ))}
      {evaluation.explanation.topNegativeFactors.map((f) => (
        <li key={`n-${f.component}`} className="flex gap-2 text-muted-foreground">
          <span>⚠</span>
          <span>{factorLabel(f)}</span>
        </li>
      ))}
    </ul>
  );
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="font-bold">{label}</span>
        <span className="font-mono">{pct(value)}</span>
      </div>
      <Progress value={value * 100} className="h-1.5" />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-mono font-bold text-sm">{value}</span>
    </div>
  );
}
