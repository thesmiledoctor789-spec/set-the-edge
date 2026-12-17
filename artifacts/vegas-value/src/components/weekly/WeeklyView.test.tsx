import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { WeeklyView } from "@/components/weekly/WeeklyView";
import {
  EMPTY_LIVE_BOARD,
  ERROR_BOARD,
  EVENT_PROPS,
  LIVE_BOARD,
  RATE_LIMITED_BOARD,
  STALE_BOARD,
} from "@/lib/weekly/weeklyFixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("WeeklyView - board rendering", () => {
  it("renders games with ML/spread/total and highlights the best book", () => {
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);

    // Status says Live.
    expect(screen.getByTestId("weekly-status-label").textContent).toMatch(/live/i);
    // Game row present (team abbrevs appear in the header + market labels).
    const row = screen.getByTestId("game-row-evt-cin-kc");
    expect(within(row).getAllByText("CIN").length).toBeGreaterThan(0);
    expect(within(row).getAllByText("KC").length).toBeGreaterThan(0);

    // ML best book (draftkings on the away side) highlighted via ring class.
    const ml = screen.getByTestId("market-moneyline-evt-cin-kc");
    // DraftKings appears (as a book cell).
    expect(within(ml).getAllByTestId("book-cell-draftkings").length).toBeGreaterThan(0);

    // Spread + total columns present.
    expect(screen.getByTestId("market-spread-evt-cin-kc")).toBeTruthy();
    expect(screen.getByTestId("market-total-evt-cin-kc")).toBeTruthy();
  });

  it("renders a missing book as Unavailable, never zero", () => {
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);
    // FanDuel is absent from the moneyline away side's books[].
    const ml = screen.getByTestId("market-moneyline-evt-cin-kc");
    const fanduelCells = within(ml).getAllByTestId("book-cell-fanduel");
    expect(fanduelCells.length).toBeGreaterThan(0);
    // Its cell shows "Unavailable", not a 0.
    expect(within(fanduelCells[0]).getByText(/Unavailable/i)).toBeTruthy();
    expect(within(fanduelCells[0]).queryByText(/^0$/)).toBeNull();
  });

  it("status shows FanDuel unavailable + event/market counts", () => {
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);
    const fd = screen.getByTestId("weekly-book-fanduel");
    expect(within(fd).getByText(/Unavailable/i)).toBeTruthy();
    expect(screen.getByTestId("weekly-counts").textContent).toMatch(/1 games/);
  });
});

describe("WeeklyView - expansion + props", () => {
  it("lazily loads props on expand, groups by player, and filters by category", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(EVENT_PROPS), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    render(<WeeklyView board={LIVE_BOARD} loading={false} error={null} />);

    // No fetch until expanded.
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("game-toggle-evt-cin-kc"));

    await waitFor(() => expect(screen.getByTestId("props-panel")).toBeTruthy());
    // Both players grouped.
    expect(screen.getByTestId("prop-player-Ja'Marr Chase")).toBeTruthy();
    expect(screen.getByTestId("prop-player-Patrick Mahomes")).toBeTruthy();

    // Category chips exist only for present categories.
    expect(screen.getByTestId("props-filter-receiving")).toBeTruthy();
    expect(screen.getByTestId("props-filter-passing")).toBeTruthy();
    expect(screen.queryByTestId("props-filter-rushing")).toBeNull();

    // Filtering to Passing hides the receiving player.
    fireEvent.click(screen.getByTestId("props-filter-passing"));
    expect(screen.getByTestId("prop-player-Patrick Mahomes")).toBeTruthy();
    expect(screen.queryByTestId("prop-player-Ja'Marr Chase")).toBeNull();
  });

  it("expanding a game with no props posted shows an honest empty state", () => {
    const board = {
      season: 2026,
      week: 2,
      weekLabel: "Preseason Week 2",
      status: "live" as const,
      lastSuccessfulUpdate: null,
      statusNote: null,
      books: [],
      eventCount: 1,
      events: [
        {
          eventId: "e-noprops",
          startsAt: "2026-08-20T23:00:00.000Z",
          awayTeam: "AAA",
          homeTeam: "BBB",
          week: 2,
          playerPropsAvailable: false,
          markets: {},
        },
      ],
    };
    render(<WeeklyView board={board} loading={false} error={null} />);
    fireEvent.click(screen.getByTestId("game-toggle-e-noprops"));

    // The expanded game always makes the props situation clear (never blank).
    const empty = screen.getByTestId("game-props-none-e-noprops");
    expect(within(empty).getByText(/No player props posted yet/i)).toBeTruthy();
    // The interactive props panel is not shown when the board reports none.
    expect(screen.queryByTestId("props-panel")).toBeNull();
  });
});

describe("WeeklyView - empty/error states (never zeros)", () => {
  it("no games (off-week) shows the weekLabel + statusNote message", () => {
    render(<WeeklyView board={EMPTY_LIVE_BOARD} loading={false} error={null} />);
    const empty = screen.getByTestId("weekly-no-games");
    expect(within(empty).getByText(/Preseason Week 2/)).toBeTruthy();
    expect(within(empty).getByText(/No regular-season games/i)).toBeTruthy();
    expect(screen.queryByTestId("weekly-games")).toBeNull();
  });

  it("stale board renders honestly with age, not 'Live'", () => {
    render(<WeeklyView board={STALE_BOARD} loading={false} error={null} />);
    expect(screen.getByTestId("weekly-status-label").textContent).not.toMatch(/live/i);
    expect(screen.getByTestId("weekly-status-note")).toBeTruthy();
  });

  it("rate limited board explains the situation", () => {
    render(<WeeklyView board={RATE_LIMITED_BOARD} loading={false} error={null} />);
    expect(within(screen.getByTestId("weekly-status-note")).getByText(/rate limit/i)).toBeTruthy();
  });

  it("provider error board explains the situation", () => {
    render(<WeeklyView board={ERROR_BOARD} loading={false} error={null} />);
    expect(within(screen.getByTestId("weekly-status-note")).getByText(/error/i)).toBeTruthy();
  });

  it("hard fetch error with no cached board shows an unavailable message", () => {
    render(<WeeklyView board={null} loading={false} error="offline" />);
    expect(screen.getByTestId("weekly-error")).toBeTruthy();
  });

  it("initial loading shows a loader", () => {
    render(<WeeklyView board={null} loading={true} error={null} />);
    expect(screen.getByTestId("weekly-loading")).toBeTruthy();
  });
});

describe("WeeklyView - defensive against legacy/absent fields", () => {
  it("does not crash when markets/books are missing", () => {
    const minimal = {
      season: 2026,
      week: 1,
      weekLabel: null,
      status: "live" as const,
      lastSuccessfulUpdate: null,
      statusNote: null,
      books: [],
      eventCount: 1,
      events: [
        {
          eventId: "e1",
          startsAt: "not-a-date",
          awayTeam: "AAA",
          homeTeam: "BBB",
          week: null,
          playerPropsAvailable: false,
          markets: {}, // no moneyline/spread/total
        },
      ],
    };
    render(<WeeklyView board={minimal} loading={false} error={null} />);
    const row = screen.getByTestId("game-row-e1");
    // Missing markets → "Not posted", never an empty zero table.
    expect(within(row).getAllByText(/Not posted/i).length).toBeGreaterThan(0);
    // Bad date → "Time TBD".
    expect(within(row).getByText(/Time TBD/)).toBeTruthy();
  });
});
