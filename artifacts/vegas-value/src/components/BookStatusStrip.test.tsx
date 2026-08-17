import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { BookStatusStrip } from "@/components/BookStatusStrip";
import type { PropsStatusResponse } from "@/lib/props/statusModels";

afterEach(cleanup);

const HOUR = 60 * 60 * 1000;

describe("BookStatusStrip — sportsbook availability", () => {
  it("renders live books with player counts, timestamps, and source", () => {
    const status: PropsStatusResponse = {
      lastUpdated: new Date().toISOString(),
      providerAvailable: true,
      providerName: "SportsGameOdds",
      registeredBooks: ["betmgm", "draftkings", "bet365", "fanduel"],
      books: [
        {
          key: "betmgm",
          title: "BetMGM",
          available: true,
          livePlayerCount: 210,
          lastUpdated: new Date(Date.now() - 2 * HOUR).toISOString(),
        },
        {
          key: "draftkings",
          title: "DraftKings",
          available: true,
          livePlayerCount: 198,
          lastUpdated: new Date(Date.now() - 1 * HOUR).toISOString(),
        },
        {
          key: "bet365",
          title: "bet365",
          available: true,
          livePlayerCount: 175,
          lastUpdated: new Date(Date.now() - 3 * HOUR).toISOString(),
        },
        {
          key: "fanduel",
          title: "FanDuel",
          available: true,
          livePlayerCount: 220,
          lastUpdated: new Date().toISOString(),
        },
      ],
    };
    render(<BookStatusStrip status={status} />);

    // All four books present.
    for (const key of ["betmgm", "draftkings", "bet365", "fanduel"]) {
      expect(screen.getByTestId(`book-status-${key}`)).toBeTruthy();
    }
    // Count + relative time on BetMGM.
    const mgm = screen.getByTestId("book-status-betmgm");
    expect(within(mgm).getByText(/210 players/)).toBeTruthy();
    expect(within(mgm).getByText(/2h ago/)).toBeTruthy();
    // Source line shows the provider name from the API, no workbook notice.
    expect(screen.getByText(/live sportsbook season props/i)).toBeTruthy();
    expect(screen.getByText(/SportsGameOdds/)).toBeTruthy();
    expect(screen.queryByTestId("workbook-fallback-notice")).toBeNull();
  });

  it("falls back to a generic provider label when providerName is omitted", () => {
    const status: PropsStatusResponse = {
      providerAvailable: true,
      books: [
        {
          key: "betmgm",
          title: "BetMGM",
          available: true,
          livePlayerCount: 100,
          lastUpdated: new Date().toISOString(),
        },
      ],
    };
    render(<BookStatusStrip status={status} />);
    expect(screen.getByText(/via Live sportsbook feed/i)).toBeTruthy();
  });

  it("renders an unavailable FanDuel row with a dash + note", () => {
    const status: PropsStatusResponse = {
      providerAvailable: true,
      books: [
        {
          key: "betmgm",
          title: "BetMGM",
          available: true,
          livePlayerCount: 210,
          lastUpdated: new Date().toISOString(),
        },
        {
          key: "fanduel",
          title: "FanDuel",
          available: false,
          note: "No season props available",
        },
      ],
    };
    render(<BookStatusStrip status={status} />);

    const fd = screen.getByTestId("book-status-fanduel");
    expect(within(fd).getByText(/No season props available/i)).toBeTruthy();
    // No player count for an unavailable book.
    expect(within(fd).queryByText(/players/)).toBeNull();
    // At least one book is live → no workbook fallback notice.
    expect(screen.queryByTestId("workbook-fallback-notice")).toBeNull();
  });

  it("shows the prominent workbook-fallback notice when nothing is live", () => {
    const status: PropsStatusResponse = {
      providerAvailable: false,
      providerNote: "odds provider returned no season markets",
      books: [
        { key: "betmgm", title: "BetMGM", available: false },
        { key: "draftkings", title: "DraftKings", available: false },
        { key: "bet365", title: "bet365", available: false },
        { key: "fanduel", title: "FanDuel", available: false },
      ],
    };
    render(<BookStatusStrip status={status} />);

    const notice = screen.getByTestId("workbook-fallback-notice");
    expect(
      within(notice).getByText(/Workbook data — live sportsbook season props unavailable/i),
    ).toBeTruthy();
    expect(within(notice).getByText(/no season markets/i)).toBeTruthy();
    // Never claim a live source when in fallback.
    expect(screen.queryByText(/Source: live sportsbook/i)).toBeNull();
  });

  it("treats a null status as workbook fallback (feed unreachable)", () => {
    render(<BookStatusStrip status={null} />);
    expect(screen.getByTestId("workbook-fallback-notice")).toBeTruthy();
    // All four books still render, as Unavailable.
    for (const key of ["betmgm", "draftkings", "bet365", "fanduel"]) {
      expect(screen.getByTestId(`book-status-${key}`)).toBeTruthy();
    }
  });

  it("defensively omits the count when livePlayerCount is missing", () => {
    const status: PropsStatusResponse = {
      providerAvailable: true,
      books: [
        {
          key: "betmgm",
          title: "BetMGM",
          available: true,
          lastUpdated: new Date().toISOString(),
          // livePlayerCount intentionally undefined (backend not yet emitting).
        },
      ],
    };
    render(<BookStatusStrip status={status} />);
    const mgm = screen.getByTestId("book-status-betmgm");
    // Shows "live" instead of "N players", never "undefined players".
    expect(within(mgm).getByText(/^live$/)).toBeTruthy();
    expect(within(mgm).queryByText(/undefined/)).toBeNull();
  });
});
