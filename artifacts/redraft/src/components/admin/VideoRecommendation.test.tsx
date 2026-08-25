import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { RecommendationData } from "@/components/draft/useRecommendations";
import { VideoRecommendation } from "./VideoRecommendation";

afterEach(() => cleanup());

describe("Video recommendation action", () => {
  it("keeps its full label inside a responsive wrapping button", () => {
    const onTake = vi.fn();
    const data: RecommendationData = {
      status: "ready",
      revision: "test",
      forecast: null,
      evaluations: [
        {
          playerId: "player-1",
          name: "Recommended Player",
          position: "WR",
          adp: 5,
          overallScore: 1,
          components: [],
          explanation: {
            topPositiveFactors: [],
            topNegativeFactors: [],
          },
          inputs: {
            fantasyPoints: 250,
            overallRank: 1,
            positionalRank: 1,
            chanceAvailable: 0.25,
            chanceDraftedBeforeUserPick: 0.75,
            avgSimulatedPick: 6,
            opponentDemand: 0.8,
            rosterFitKind: "starter",
            lineupRole: "starter",
          },
        },
      ],
    };

    render(<VideoRecommendation data={data} onTake={onTake} />);
    const button = screen.getByTestId("video-take-recommended");

    expect(button.textContent).toBe("Take Recommended Player");
    expect(button.className).toContain("whitespace-normal");
    expect(button.className).toContain("break-words");
    expect(button.className).toContain("h-auto");
    expect(button.className).toContain("min-h-12");
    expect(screen.getByText("Yahoo ADP")).toBeTruthy();
    expect(screen.getByText("DraftIQu Rank")).toBeTruthy();
    expect(screen.getByText("DraftIQu Value")).toBeTruthy();

    fireEvent.click(button);
    expect(onTake).toHaveBeenCalledWith("player-1");
  });
});