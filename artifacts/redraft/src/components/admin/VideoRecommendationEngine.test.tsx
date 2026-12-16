import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  FLOCK_FIXED_LEAGUE_ID,
  createFlockFixedDraft,
  draftFlockFixedPlayer,
} from "@/lib/historical/fixedFlockLeague";
import { useDraftProfileForLeague } from "@/lib/profile/draftProfileStore";
import { useRecommendations } from "@/components/draft/useRecommendations";
import type { Draft } from "@/lib/draft/models";
import {
  FLOCK_FIXED_DECISION_CONFIG,
  FLOCK_FIXED_RECOMMENDATION_POLICY,
} from "@/lib/historical/flockFixedRosterPolicy";

afterEach(() => cleanup());

function FixedRecommendationHarness({
  draft,
  fixedPolicy = true,
}: {
  draft: Draft;
  fixedPolicy?: boolean;
}) {
  const profile = useDraftProfileForLeague(FLOCK_FIXED_LEAGUE_ID);
  const data = useRecommendations(
    draft,
    true,
    profile,
    fixedPolicy
      ? {
          policy: FLOCK_FIXED_RECOMMENDATION_POLICY,
          decisionConfig: FLOCK_FIXED_DECISION_CONFIG,
        }
      : undefined,
  );
  if (data.status !== "ready") {
    return <div data-testid="recommendation-status">{data.status}</div>;
  }
  return (
    <div>
      <span data-testid="recommendation-status">ready</span>
      <span data-testid="recommendation-count">{data.evaluations.length}</span>
      <span data-testid="recommendation-top">{data.evaluations[0]?.name}</span>
      <span data-testid="recommendation-qb-count">
        {
          data.evaluations.filter(
            (evaluation) => evaluation.position === "QB",
          ).length
        }
      </span>
      <span data-testid="recommendation-top-five">
        {JSON.stringify(
          data.evaluations.slice(0, 5).map((evaluation) => ({
            id: evaluation.playerId,
            name: evaluation.name,
            position: evaluation.position,
            score: evaluation.overallScore,
          })),
        )}
      </span>
    </div>
  );
}

describe("Fixed Set the Edge recommendations", () => {
  it("runs the real forecast and decision engine on Jynxzi's reopened first pick", async () => {
    render(<FixedRecommendationHarness draft={createFlockFixedDraft()} />);
    await waitFor(
      () =>
        expect(screen.getByTestId("recommendation-status").textContent).toBe(
          "ready",
        ),
      { timeout: 20_000 },
    );
    expect(
      Number(screen.getByTestId("recommendation-count").textContent),
    ).toBeGreaterThan(0);
    expect(screen.getByTestId("recommendation-top").textContent).toBeTruthy();
    const topFive = JSON.parse(
      screen.getByTestId("recommendation-top-five").textContent ?? "[]",
    ) as Array<{ id: string; score: number }>;
    expect(topFive).toHaveLength(5);
    expect(new Set(topFive.map((evaluation) => evaluation.id)).size).toBe(5);
    expect(topFive.map((evaluation) => evaluation.score)).toEqual(
      [...topFive]
        .map((evaluation) => evaluation.score)
        .sort((left, right) => right - left),
    );
  });

  it("recomputes after a Fixed pick and removes every backup QB", async () => {
    const initial = createFlockFixedDraft();
    const qb = [...initial.availablePlayers]
      .filter((player) => player.position === "QB")
      .sort((left, right) => left.adp - right.adp)[0];
    const progressed = draftFlockFixedPlayer(initial, qb.playerId);

    render(<FixedRecommendationHarness draft={progressed} />);
    await waitFor(
      () =>
        expect(screen.getByTestId("recommendation-status").textContent).toBe(
          "ready",
        ),
      { timeout: 20_000 },
    );
    const topFive = JSON.parse(
      screen.getByTestId("recommendation-top-five").textContent ?? "[]",
    ) as Array<{ position: string }>;
    expect(topFive).toHaveLength(5);
    expect(topFive.every((evaluation) => evaluation.position !== "QB")).toBe(
      true,
    );
    expect(screen.getByTestId("recommendation-qb-count").textContent).toBe("0");
  });

  it("does not apply Fixed caps to the ordinary shared advisor", async () => {
    const initial = createFlockFixedDraft();
    const qb = [...initial.availablePlayers]
      .filter((player) => player.position === "QB")
      .sort((left, right) => left.adp - right.adp)[0];
    const progressed = draftFlockFixedPlayer(initial, qb.playerId);

    render(
      <FixedRecommendationHarness draft={progressed} fixedPolicy={false} />,
    );
    await waitFor(
      () =>
        expect(screen.getByTestId("recommendation-status").textContent).toBe(
          "ready",
        ),
      { timeout: 20_000 },
    );
    expect(
      Number(screen.getByTestId("recommendation-qb-count").textContent),
    ).toBeGreaterThan(0);
  });
});