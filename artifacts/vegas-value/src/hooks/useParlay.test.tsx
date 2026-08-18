import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ParlayProvider, useParlay } from "./useParlay";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <ParlayProvider>{children}</ParlayProvider>
);

function makeLeg(over: Partial<ParlayLegInput> = {}): ParlayLegInput {
  return {
    eventId: "evt-1",
    eventLabel: "CIN @ KC",
    marketKey: "moneyline",
    marketLabel: "Moneyline",
    isPlayerProp: false,
    providerPlayerId: null,
    playerName: null,
    selection: "home",
    selectionLabel: "KC ML",
    line: null,
    odds: -145,
    book: "draftkings",
    lastUpdated: null,
    ...over,
  };
}

describe("useParlay (spec items 1, 2, 3)", () => {
  it("adds a leg and reflects has()", () => {
    const { result } = renderHook(() => useParlay(), { wrapper });
    act(() => result.current.addLeg(makeLeg()));
    expect(result.current.legs.length).toBe(1);
    expect(result.current.has(makeLeg())).toBe(true);
  });

  it("prevents duplicate identical legs", () => {
    const { result } = renderHook(() => useParlay(), { wrapper });
    act(() => {
      result.current.addLeg(makeLeg());
      result.current.addLeg(makeLeg());
    });
    expect(result.current.legs.length).toBe(1);
  });

  it("allows the same player at a different line (different identity)", () => {
    const { result } = renderHook(() => useParlay(), { wrapper });
    act(() => {
      result.current.addLeg(makeLeg({ marketKey: "recYds", isPlayerProp: true, providerPlayerId: "p", selection: "over", line: 78.5 }));
      result.current.addLeg(makeLeg({ marketKey: "recYds", isPlayerProp: true, providerPlayerId: "p", selection: "over", line: 80.5 }));
    });
    expect(result.current.legs.length).toBe(2);
  });

  it("toggleLeg removes an existing leg", () => {
    const { result } = renderHook(() => useParlay(), { wrapper });
    act(() => result.current.toggleLeg(makeLeg()));
    expect(result.current.legs.length).toBe(1);
    act(() => result.current.toggleLeg(makeLeg()));
    expect(result.current.legs.length).toBe(0);
  });

  it("removeLeg by id and clear() empties the slip", () => {
    const { result } = renderHook(() => useParlay(), { wrapper });
    act(() => {
      result.current.addLeg(makeLeg());
      result.current.addLeg(makeLeg({ selection: "away", selectionLabel: "CIN ML", odds: 120 }));
    });
    expect(result.current.legs.length).toBe(2);
    const id = result.current.legs[0].id;
    act(() => result.current.removeLeg(id));
    expect(result.current.legs.length).toBe(1);
    act(() => result.current.clear());
    expect(result.current.legs.length).toBe(0);
  });
});
