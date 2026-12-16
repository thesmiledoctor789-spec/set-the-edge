import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { RecommendationData } from "@/components/draft/useRecommendations";
import { VideoRecommendation } from "./VideoRecommendation";
import type { DecisionEvaluation } from "@/lib/decision/decisionModels";

afterEach(() => cleanup());

describe("Video recommendation action", () => {
  it("renders the shared Top 5 with transparent metrics and takes #1", () => {
    const onTake = vi.fn();
    const baseEvaluation: DecisionEvaluation = {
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
    };
    const data: RecommendationData = {
      status: "ready",
      revision: "test",
      forecast: null,
      evaluations: Array.from({ length: 6 }, (_, index) => ({
        ...baseEvaluation,
        playerId: `player-${index + 1}`,
        name: index === 0 ? "Recommended Player" : `Alternative ${index}`,
        position: index === 1 ? "QB" : "WR",
        adp: index === 4 ? 999 : 5 + index,
        overallScore: 1 - index * 0.1,
        inputs: {
          ...baseEvaluation.inputs,
          overallRank: index + 1,
          positionalRank: index + 1,
          lineupRole: index === 1 ? "starter" : "flex",
        },
      })),
    };

    render(<VideoRecommendation data={data} onTake={onTake} />);
    const button = screen.getByTestId("video-take-recommended");

    expect(button.textContent).toBe("Take Recommended Player");
    expect(button.className).toContain("whitespace-normal");
    expect(button.className).toContain("break-words");
    expect(button.className).toContain("h-auto");
    expect(button.className).toContain("min-h-12");
    expect(screen.getAllByText("Yahoo ADP")).toHaveLength(5);
    expect(screen.getAllByText("Overall Rank")).toHaveLength(5);
    expect(screen.getAllByText("Set the Edge Value")).toHaveLength(5);
    expect(screen.getAllByText("Rec Score")).toHaveLength(5);
    expect(screen.getByText("N/A")).toBeTruthy();
    for (let rank = 1; rank <= 5; rank += 1) {
      expect(screen.getByTestId(`video-rec-option-${rank}`)).toBeTruthy();
      expect(screen.getByTestId(`video-rec-why-${rank}`).textContent).toContain(
        "Why:",
      );
    }
    expect(screen.queryByTestId("video-rec-option-6")).toBeNull();

    fireEvent.click(button);
    expect(onTake).toHaveBeenCalledWith("player-1");
  });
});