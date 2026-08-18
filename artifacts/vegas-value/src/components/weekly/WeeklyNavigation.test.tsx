// Spec item 23: clicking a discrepancy navigates to the correct game/market.
// Renders the full WeeklyView (board + collapsible discrepancy panel) and mocks
// fetch by URL: /discrepancies returns a fixture whose keys line up with the
// board + props fixtures; /events/:id/props returns the props fixture.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { WeeklyView } from "./WeeklyView";
import { LIVE_BOARD, EVENT_PROPS } from "@/lib/weekly/weeklyFixture";
import type { DiscrepancyResponse } from "@/lib/weekly/discrepancyModels";

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

// Discrepancy items whose eventId/marketKey line up with LIVE_BOARD +
// EVENT_PROPS so navigation can find the corresponding game/market on the board.
const NAV_RESPONSE: DiscrepancyResponse = {
  season: 2026,
  week: 1,
  weekLabel: "Week 1",
  status: "live",
  statusNote: null,
  lastSuccessfulUpdate: new Date().toISOString(),
  freshnessThresholdHours: 6,
  items: [
    {
      id: "nav-spread",
      eventId: "evt-cin-kc",
      eventLabel: "CIN @ KC",
      startsAt: "2026-09-10T23:20:00.000Z",
      marketKey: "spread",
      marketLabel: "Spread",
      marketClass: "game",
      category: "game",
      playerName: null,
      providerPlayerId: null,
      selection: "home",
      selectionLabel: "KC -3.5",
      consensusLine: -3.5,
      lineRange: { low: -4.5, high: -3.0, spread: 1.5 },
      highestLineBook: "BetMGM",
      lowestLineBook: "DraftKings",
      bestPrice: { book: "FanDuel", line: -3.0, odds: -108 },
      worstPrice: { book: "DraftKings", line: -4.5, odds: -112 },
      books: [
        { book: "draftkings", line: -4.5, odds: -112 },
        { book: "betmgm", line: -3.0, odds: -110 },
      ],
      bookCount: 2,
      lineDiscrepancy: 60,
      priceDiscrepancy: 30,
      normalizedScore: 70,
      discrepancyType: "line",
      staleWarning: false,
      lastUpdated: new Date().toISOString(),
    },
    {
      id: "nav-recyds",
      eventId: "evt-cin-kc",
      eventLabel: "CIN @ KC",
      startsAt: "2026-09-10T23:20:00.000Z",
      marketKey: "recYds", // matches EVENT_PROPS market key
      marketLabel: "Receiving Yards",
      marketClass: "player_prop",
      category: "receiving",
      playerName: "Ja'Marr Chase", // matches EVENT_PROPS player
      providerPlayerId: "p-chase",
      selection: "over",
      selectionLabel: "OVER",
      consensusLine: 78.5,
      lineRange: { low: 77.5, high: 80.5, spread: 3.0 },
      highestLineBook: "FanDuel",
      lowestLineBook: "DraftKings",
      bestPrice: { book: "FanDuel", line: 80.5, odds: -110 },
      worstPrice: { book: "DraftKings", line: 77.5, odds: -115 },
      books: [
        { book: "draftkings", line: 77.5, odds: -115 },
        { book: "fanduel", line: 80.5, odds: -110 },
      ],
      bookCount: 2,
      lineDiscrepancy: 88,
      priceDiscrepancy: 55,
      normalizedScore: 90,
      discrepancyType: "both",
      staleWarning: false,
      lastUpdated: new Date().toISOString(),
    },
  ],
};

function mockRoutedFetch() {
  return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
    const url = String(input);
    if (url.includes("/discrepancies")) return Promise.resolve(json(NAV_RESPONSE));
    if (url.includes("/props")) return Promise.resolve(json(EVENT_PROPS));
    return Promise.resolve(json({}));
  });
}

// jsdom has no scrollIntoView.
beforeAll(() => {
  // @ts-expect-error jsdom stub
  Element.prototype.scrollIntoView = () => {};
  // Make rAF synchronous so navigation scroll runs within the test tick.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("WeeklyView — discrepancy click navigation (spec item 23)", () => {
  it("clicking a game-market discrepancy expands + highlights the right market", async () => {
    mockRoutedFetch();
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);

    // Expand the discrepancy panel and wait for cards.
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );

    // Click the spread discrepancy.
    fireEvent.click(screen.getByTestId("discrepancy-card-nav-spread"));

    // Game row is now expanded (props section rendered) and highlighted.
    await waitFor(() =>
      expect(screen.getByTestId("game-props-evt-cin-kc")).toBeTruthy(),
    );
    const row = screen.getByTestId("game-row-evt-cin-kc");
    expect(row.className).toMatch(/ring-primary/);

    // Spread market column is highlighted; moneyline is not.
    expect(
      screen.getByTestId("market-spread-evt-cin-kc").getAttribute("data-highlighted"),
    ).toBe("true");
    expect(
      screen
        .getByTestId("market-moneyline-evt-cin-kc")
        .getAttribute("data-highlighted"),
    ).toBeNull();
  });

  it("clicking a player-prop discrepancy opens props + highlights the player's market", async () => {
    mockRoutedFetch();
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);

    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );

    fireEvent.click(screen.getByTestId("discrepancy-card-nav-recyds"));

    // Props panel loads with the focused player + highlighted market.
    await waitFor(() =>
      expect(screen.getByTestId("props-panel")).toBeTruthy(),
    );
    const chase = await screen.findByTestId("prop-player-Ja'Marr Chase");
    expect(chase).toBeTruthy();
    const market = within(chase).getByTestId("prop-market-recYds");
    expect(market.getAttribute("data-highlighted")).toBe("true");
  });
});
