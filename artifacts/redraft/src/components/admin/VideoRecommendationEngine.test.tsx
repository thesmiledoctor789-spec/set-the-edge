import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  FLOCK_FIXED_LEAGUE_ID,
  createFlockFixedDraft,
} from "@/lib/historical/fixedFlockLeague";
import { useDraftProfileForLeague } from "@/lib/profile/draftProfileStore";
import { useRecommendations } from "@/components/draft/useRecommendations";

afterEach(() => cleanup());

function FixedRecommendationHarness() {
  const draft = createFlockFixedDraft();
  const profile = useDraftProfileForLeague(FLOCK_FIXED_LEAGUE_ID);
  const data = useRecommendations(draft, true, profile);
  if (data.status !== "ready") {
    return <div data-testid="recommendation-status">{data.status}</div>;
  }
  return (
    <div>
      <span data-testid="recommendation-status">ready</span>
      <span data-testid="recommendation-count">{data.evaluations.length}</span>
      <span data-testid="recommendation-top">{data.evaluations[0]?.name}</span>
    </div>
  );
}

describe("Fixed DraftIQu recommendations", () => {
  it("runs the real forecast and decision engine on Jynxzi's reopened first pick", async () => {
    render(<FixedRecommendationHarness />);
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
  });
});