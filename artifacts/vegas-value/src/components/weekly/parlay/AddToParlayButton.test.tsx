import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { AddToParlayButton } from "./AddToParlayButton";
import { ParlayProvider, useParlay } from "@/hooks/useParlay";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";

const LEG: ParlayLegInput = {
  eventId: "evt-cin-kc",
  eventLabel: "CIN @ KC",
  marketKey: "recYds",
  marketLabel: "Receiving Yards",
  isPlayerProp: true,
  providerPlayerId: "p-chase",
  playerName: "Ja'Marr Chase",
  selection: "over",
  selectionLabel: "Over Receiving Yards",
  line: 80.5, // the EXACT best-price line, NOT the 78.5 consensus
  odds: -105,
  book: "fanduel",
  lastUpdated: null,
};

function Probe() {
  const { legs } = useParlay();
  return <div data-testid="probe">{JSON.stringify(legs)}</div>;
}

afterEach(cleanup);

describe("AddToParlayButton (spec items 1, 14, 26)", () => {
  it("adds the EXACT leg (line/book/odds) and toggles to Added", () => {
    render(
      <ParlayProvider>
        <AddToParlayButton leg={LEG} size="label" testId="btn" />
        <Probe />
      </ParlayProvider>,
    );
    const btn = screen.getByTestId("btn");
    expect(btn.getAttribute("data-added")).toBe("false");
    fireEvent.click(btn);
    expect(btn.getAttribute("data-added")).toBe("true");

    const legs = JSON.parse(screen.getByTestId("probe").textContent || "[]");
    expect(legs.length).toBe(1);
    // The exact selection was added — not a consensus line.
    expect(legs[0].line).toBe(80.5);
    expect(legs[0].book).toBe("fanduel");
    expect(legs[0].odds).toBe(-105);
  });

  it("clicking again removes the leg (toggle)", () => {
    render(
      <ParlayProvider>
        <AddToParlayButton leg={LEG} testId="btn" />
        <Probe />
      </ParlayProvider>,
    );
    const btn = screen.getByTestId("btn");
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(btn.getAttribute("data-added")).toBe("false");
    expect(JSON.parse(screen.getByTestId("probe").textContent || "[]").length).toBe(0);
  });
});
