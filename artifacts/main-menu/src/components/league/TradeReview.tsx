import { useEffect, useMemo, useState } from "react";
import { customFetch } from "@workspace/api-client-react";

/** Mirrors TradeReview in artifacts/api-server/src/lib/valuation/tradeReview.ts. */
export interface TradeReviewPlayer {
  providerPlayerId: string; displayName: string | null; position: string | null;
  weeksRostered: number; weeksStarted: number; startedPoints: number; overReplacement: number;
}
export interface TradeReviewTeam {
  teamId: string; teamName: string | null; startedPoints: number; overReplacement: number;
  players: TradeReviewPlayer[]; picksReceived: number;
}
export interface TradeReviewResult {
  tradeId: string; fromWeek: number | null; weeksCounted: number;
  status: "GRADED" | "TOO_EARLY" | "NOT_GRADED"; winnerTeamId: string | null; margin: number;
  teams: TradeReviewTeam[]; note: string | null;
}

/** Reviews for every trade in the league, keyed by trade id. Empty while loading or if unavailable. */
export function useTradeReviews(leagueId: string): Map<string, TradeReviewResult> {
  const [reviews, setReviews] = useState<TradeReviewResult[]>([]);
  useEffect(() => {
    let current = true;
    setReviews([]);
    void (async () => {
      try {
        const body = await customFetch<{ reviews?: TradeReviewResult[] }>(`/api/leagues/${encodeURIComponent(leagueId)}/trade-reviews`, { method: "GET" });
        if (current && Array.isArray(body?.reviews)) setReviews(body.reviews);
      } catch {
        // The trade list is still useful without the grades.
      }
    })();
    return () => { current = false; };
  }, [leagueId]);
  return useMemo(() => new Map(reviews.map((review) => [review.tradeId, review])), [reviews]);
}

const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;

/** "Who won so far" under a completed trade. */
export function TradeReviewSummary({ review, nameOf }: { review: TradeReviewResult | undefined; nameOf: (teamId: string, fallback: string | null) => string }) {
  if (!review || review.status === "NOT_GRADED") return null;
  if (review.status === "TOO_EARLY") {
    return <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground" data-testid={`trade-review-${review.tradeId}`}>Too early to grade: no completed weeks since this trade.</p>;
  }
  const winner = review.teams.find((team) => team.teamId === review.winnerTeamId);
  const weeks = `${review.weeksCounted} week${review.weeksCounted === 1 ? "" : "s"}`;
  return (
    <div className="mt-4 border-t border-border pt-3" data-testid={`trade-review-${review.tradeId}`}>
      <p className="text-sm font-semibold text-foreground">
        {winner
          ? <>{nameOf(winner.teamId, winner.teamName)} is ahead by <span className="tabular-nums text-primary">{review.margin.toFixed(1)}</span> points over replacement</>
          : <>Even so far</>}
        <span className="font-normal text-muted-foreground"> · {weeks} since the trade</span>
      </p>
      <div className="mt-2 grid gap-3 md:grid-cols-2">
        {review.teams.map((team) => (
          <div key={team.teamId} className="min-w-0 text-xs">
            <p className="flex items-baseline justify-between gap-2 font-semibold text-foreground">
              <span className="truncate">{nameOf(team.teamId, team.teamName)}</span>
              <span className="shrink-0 tabular-nums">{signed(team.overReplacement)}</span>
            </p>
            <ul className="mt-1 space-y-0.5 text-muted-foreground">
              {team.players.length === 0 && <li>No players received</li>}
              {team.players.map((player) => (
                <li key={player.providerPlayerId} className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate">{player.displayName ?? "Unknown player"}{player.position ? ` ${player.position}` : ""} · started {player.weeksStarted} of {player.weeksRostered}</span>
                  <span className="shrink-0 tabular-nums">{player.startedPoints.toFixed(1)} pts · {signed(player.overReplacement)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">
        Counts only weeks a player started for his new team. The signed number is his points above the best player at his position who would not start in this league.
        {review.note ? ` ${review.note}` : ""}
      </p>
    </div>
  );
}
