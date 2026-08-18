import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useEffect } from "react";
import { ParlaySlip } from "./ParlaySlip";
import { ParlayProvider, useParlay } from "@/hooks/useParlay";
import type { ParlayLegInput } from "@/lib/weekly/parlay/parlayModels";

// Seed the slip with legs on mount.
function Seed({ legs }: { legs: ParlayLegInput[] }) {
  const { addLeg } = useParlay();
  useEffect(() => {
    legs.forEach(addLeg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

function renderSlip(legs: ParlayLegInput[]) {
  return render(
    <ParlayProvider>
      <Seed legs={legs} />
      <ParlaySlip board={null} />
    </ParlayProvider>,
  );
}

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
  window.matchMedia = ((query: string) => ({
    matches: width < 768,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

const CROSS_GAME: ParlayLegInput[] = [
  {
    eventId: "g1",
    eventLabel: "CIN @ KC",
    marketKey: "moneyline",
    marketLabel: "Moneyline",
    isPlayerProp: false,
    providerPlayerId: null,
    playerName: null,
    selection: "home",
    selectionLabel: "KC ML",
    line: null,
    odds: 150,
    book: "draftkings",
    lastUpdated: null,
  },
  {
    eventId: "g2",
    eventLabel: "LV @ HOU",
    marketKey: "total",
    marketLabel: "Game Total",
    isPlayerProp: false,
    providerPlayerId: null,
    playerName: null,
    selection: "over",
    selectionLabel: "Over",
    line: 44.5,
    odds: -110,
    book: "draftkings",
    lastUpdated: null,
  },
];

const SAME_GAME: ParlayLegInput[] = [
  { ...CROSS_GAME[0], eventId: "g1" },
  { ...CROSS_GAME[1], eventId: "g1", eventLabel: "CIN @ KC" },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ParlaySlip — visibility + indicator", () => {
  it("renders nothing when the slip is empty", () => {
    render(
      <ParlayProvider>
        <ParlaySlip board={null} />
      </ParlayProvider>,
    );
    expect(screen.queryByTestId("parlay-indicator")).toBeNull();
    expect(screen.queryByTestId("parlay-slip")).toBeNull();
  });

  it("shows a compact 'Parlay (N)' indicator after the first add", () => {
    setViewport(1200);
    renderSlip(CROSS_GAME);
    const ind = screen.getByTestId("parlay-indicator");
    expect(ind.textContent).toMatch(/Parlay \(2\)/);
    // Slip body only appears after expanding.
    expect(screen.queryByTestId("parlay-slip")).toBeNull();
    fireEvent.click(ind);
    expect(screen.getByTestId("parlay-slip")).toBeTruthy();
  });
});

describe("ParlaySlip — desktop layout (spec item 28)", () => {
  it("uses the desktop docked layout at >=768px", () => {
    setViewport(1200);
    renderSlip(CROSS_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    expect(screen.getByTestId("parlay-slip").getAttribute("data-layout")).toBe("desktop");
  });
});

describe("ParlaySlip — mobile layout (spec item 27)", () => {
  it("uses the bottom-drawer layout at <768px", () => {
    setViewport(500);
    renderSlip(CROSS_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    expect(screen.getByTestId("parlay-slip").getAttribute("data-layout")).toBe("mobile");
  });
});

describe("ParlaySlip — pricing + comparison + wager", () => {
  it("shows the calculated combined price, best book, and wager output", () => {
    setViewport(1200);
    renderSlip(CROSS_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));

    // DK offers both legs → priced; other books missing.
    const dk = screen.getByTestId("parlay-quote-draftkings");
    expect(dk.textContent).toMatch(/\+|-\d/); // an American price
    const fd = screen.getByTestId("parlay-quote-fanduel");
    expect(fd.textContent?.toLowerCase()).toMatch(/missing/);

    // Best available price callout names DraftKings.
    expect(
      within(screen.getByTestId("parlay-best-price")).getByText(/DraftKings/),
    ).toBeTruthy();

    // Default wager 10 → non-null profit + payout.
    expect(screen.getByTestId("parlay-profit").textContent).toMatch(/\$/);
    expect(screen.getByTestId("parlay-payout").textContent).toMatch(/\$/);

    // Changing the wager updates the payout.
    const input = screen.getByTestId("parlay-wager-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "100" } });
    expect(screen.getByTestId("parlay-payout").textContent).not.toBe("—");
  });

  it("labels a cross-game parlay 'Calculated' (not Estimated)", () => {
    setViewport(1200);
    renderSlip(CROSS_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    expect(screen.queryByTestId("parlay-sgp-banner")).toBeNull();
    expect(screen.getByText(/Calculated parlay price/i)).toBeTruthy();
  });
});

describe("ParlaySlip — SGP disclaimer (spec item 17)", () => {
  it("shows the SGP banner + exact disclaimer for same-game legs", () => {
    setViewport(1200);
    renderSlip(SAME_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    expect(screen.getByTestId("parlay-sgp-banner")).toBeTruthy();
    expect(screen.getByTestId("parlay-sgp-disclaimer").textContent).toBe(
      "Estimated from individual market prices. Actual sportsbook SGP pricing may differ because sportsbooks account for correlation.",
    );
  });
});

describe("ParlaySlip — remove + clear (spec items 1, 3)", () => {
  it("removes a leg and clears all", () => {
    setViewport(1200);
    renderSlip(CROSS_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    const legsBefore = within(screen.getByTestId("parlay-legs")).getAllByRole("button", { name: /remove leg/i });
    expect(legsBefore.length).toBe(2);
    fireEvent.click(legsBefore[0]);
    expect(
      within(screen.getByTestId("parlay-legs")).getAllByRole("button", { name: /remove leg/i }).length,
    ).toBe(1);
    fireEvent.click(screen.getByTestId("parlay-clear"));
    // Slip disappears when empty.
    expect(screen.queryByTestId("parlay-slip")).toBeNull();
    expect(screen.queryByTestId("parlay-indicator")).toBeNull();
  });
});

describe("ParlaySlip — no prohibited betting language (spec item 30)", () => {
  it("does not use guaranteed/lock/free money/best bet/sure thing/will win", () => {
    setViewport(1200);
    renderSlip(SAME_GAME);
    fireEvent.click(screen.getByTestId("parlay-indicator"));
    const text = (screen.getByTestId("parlay-slip").textContent ?? "").toLowerCase();
    for (const banned of [
      "guaranteed",
      "lock",
      "free money",
      "best bet",
      "sure thing",
      "will win",
    ]) {
      expect(text).not.toContain(banned);
    }
    // Allowed neutral language is present.
    expect(text).toContain("best available price");
  });
});

describe("ParlaySlip — one leg is a single selection, not a parlay (fix #4)", () => {
  it("labels a single-leg slip 'Selection' and avoids the word 'parlay'", () => {
    setViewport(1200);
    renderSlip([CROSS_GAME[0]]); // one leg only
    const ind = screen.getByTestId("parlay-indicator");
    expect(ind.textContent).toMatch(/Selection \(1\)/);
    fireEvent.click(ind);
    const slip = screen.getByTestId("parlay-slip");
    // No SGP banner and no "parlay price" language for a single selection.
    expect(screen.queryByTestId("parlay-sgp-banner")).toBeNull();
    expect((slip.textContent ?? "").toLowerCase()).not.toContain("parlay price");
    // Per-book comparison for the single selection is still shown + useful.
    expect(screen.getByTestId("parlay-book-comparison")).toBeTruthy();
    expect(screen.getByTestId("parlay-quote-draftkings").textContent).toMatch(/\+|-\d/);
  });
});
