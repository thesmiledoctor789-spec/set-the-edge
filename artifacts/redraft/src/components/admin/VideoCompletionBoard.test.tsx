import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { VideoCompletionBoard } from "./VideoCompletionBoard";
import {
  createFlockFixedDraft,
  draftFlockFixedPlayer,
} from "@/lib/historical/fixedFlockLeague";

afterEach(() => cleanup());

describe("Video completion comparison", () => {
  it("renders equal summary cards and explicit Yahoo coverage", () => {
    let draft = createFlockFixedDraft();
    while (!draft.draftComplete) {
      draft = draftFlockFixedPlayer(draft, draft.availablePlayers[0].playerId);
    }

    render(<VideoCompletionBoard draft={draft} onExit={() => {}} />);

    const original = screen.getByTestId("video-grade-summary-original");
    const fixed = screen.getByTestId("video-grade-summary-fixed");
    expect(original.className).toContain("min-h-[310px]");
    expect(fixed.className).toContain("min-h-[310px]");
    expect(screen.getAllByText(/Yahoo market coverage/i)).toHaveLength(2);
    expect(screen.getAllByText("Yahoo Market Timing Audit")).toHaveLength(2);
    expect(screen.getAllByText("Actual Pick")).toHaveLength(2);
    expect(screen.getAllByText("Contribution")).toHaveLength(2);
    expect(screen.getByTestId("video-market-audit-original")).toBeTruthy();
    expect(screen.getByTestId("video-market-audit-fixed")).toBeTruthy();
    expect(screen.getByTestId("video-roster-comparison").className).toContain(
      "overflow-x-auto",
    );
  });
});