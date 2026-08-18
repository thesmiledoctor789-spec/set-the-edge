import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DiscrepancyPanel } from "./DiscrepancyPanel";
import {
  DISCREPANCY_RESPONSE,
  EMPTY_DISCREPANCY_RESPONSE,
  UNAVAILABLE_DISCREPANCY_RESPONSE,
} from "@/lib/weekly/discrepancyFixture";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** Mock fetch to return `body` for any discrepancies request. */
function mockFetch(body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(jsonResponse(body)));
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DiscrepancyPanel — collapsed default + lazy fetch", () => {
  it("is collapsed by default and does NOT fetch until expanded", async () => {
    const fetchMock = mockFetch(DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    // Panel present, body hidden.
    expect(screen.getByTestId("discrepancy-panel")).toBeTruthy();
    expect(screen.queryByTestId("discrepancy-body")).toBeNull();
    await new Promise((r) => setTimeout(r, 10));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches on first expand and renders one card per ranked item", async () => {
    mockFetch(DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );
    expect(screen.getByTestId("discrepancy-card-disc-chase-recyds-over")).toBeTruthy();
    expect(screen.getByTestId("discrepancy-card-disc-kc-ml-home")).toBeTruthy();
    expect(screen.getByTestId("discrepancy-card-disc-cinkc-total-over")).toBeTruthy();
  });
});

describe("DiscrepancyPanel — card content (neutral language, no zeros)", () => {
  it("renders consensus/range/best-price/book-count/score/stale badge", async () => {
    mockFetch(DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );

    const chase = screen.getByTestId("discrepancy-card-disc-chase-recyds-over");
    expect(within(chase).getByText("Ja'Marr Chase")).toBeTruthy();
    // Range with delta.
    expect(within(chase).getByText(/77\.5–80\.5 · Δ3/)).toBeTruthy();
    // Best available price references FanDuel + line + odds.
    expect(
      within(chase).getByTestId("discrepancy-bestprice-disc-chase-recyds-over")
        .textContent,
    ).toMatch(/FanDuel 80\.5 -110/);
    expect(
      within(chase).getByTestId("discrepancy-bookcount-disc-chase-recyds-over")
        .textContent,
    ).toMatch(/4 books/);
    expect(
      within(chase).getByTestId("discrepancy-score-disc-chase-recyds-over")
        .textContent,
    ).toBe("92");

    // Neutral language only — no forbidden marketing terms anywhere.
    expect(chase.textContent?.toLowerCase()).not.toMatch(
      /lock|best bet|free money|guaranteed|sharp play|expected winner/,
    );

    // Stale badge only on the flagged item.
    expect(screen.getByTestId("discrepancy-stale-disc-cinkc-total-over")).toBeTruthy();
    expect(
      screen.queryByTestId("discrepancy-stale-disc-chase-recyds-over"),
    ).toBeNull();
    // Panel-level stale note shown when any item is stale.
    expect(screen.getByTestId("discrepancy-stale-note")).toBeTruthy();
  });

  it("moneyline card shows no line consensus but a best price", async () => {
    mockFetch(DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );
    const ml = screen.getByTestId("discrepancy-card-disc-kc-ml-home");
    expect(
      within(ml).getByTestId("discrepancy-bestprice-disc-kc-ml-home").textContent,
    ).toMatch(/FanDuel -130/);
    // No fabricated "0" anywhere in the card body.
    expect(ml.textContent).not.toMatch(/\b0\.0\b/);
  });
});

describe("DiscrepancyPanel — filters (spec item 22)", () => {
  it("changing category/type/book re-requests server-side with new params", async () => {
    const fetchMock = mockFetch(DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );
    const before = fetchMock.mock.calls.length;

    fireEvent.click(screen.getByTestId("discrepancy-filter-category-receiving"));
    await waitFor(() =>
      expect(fetchMock.mock.calls.length).toBeGreaterThan(before),
    );
    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain(
      "category=receiving",
    );

    fireEvent.click(screen.getByTestId("discrepancy-filter-type-price"));
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("type=price"),
    );

    fireEvent.click(screen.getByTestId("discrepancy-filter-book-bet365"));
    await waitFor(() =>
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain("book=bet365"),
    );
  });
});

describe("DiscrepancyPanel — honest empty/status states", () => {
  it("shows an empty state when no items are ranked (min two-book rule)", async () => {
    mockFetch(EMPTY_DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-empty")).toBeTruthy(),
    );
    expect(screen.queryByTestId("discrepancy-list")).toBeNull();
  });

  it("shows a status state for a non-live board with a note", async () => {
    mockFetch(UNAVAILABLE_DISCREPANCY_RESPONSE);
    render(<DiscrepancyPanel onNavigate={() => {}} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-status")).toBeTruthy(),
    );
    expect(
      screen.getByText(/temporarily unavailable/i),
    ).toBeTruthy();
  });
});

describe("DiscrepancyPanel — click navigates (spec item 23)", () => {
  it("emits the correct nav target for a clicked player-prop card", async () => {
    mockFetch(DISCREPANCY_RESPONSE);
    const onNavigate = vi.fn();
    render(<DiscrepancyPanel onNavigate={onNavigate} />);
    fireEvent.click(screen.getByTestId("discrepancy-toggle"));
    await waitFor(() =>
      expect(screen.getByTestId("discrepancy-list")).toBeTruthy(),
    );
    fireEvent.click(
      screen.getByTestId("discrepancy-card-disc-chase-recyds-over"),
    );
    expect(onNavigate).toHaveBeenCalledTimes(1);
    const item = onNavigate.mock.calls[0][0];
    expect(item.eventId).toBe("evt-cin-kc");
    expect(item.marketClass).toBe("player_prop");
    expect(item.marketKey).toBe("player_receiving_yards");
    expect(item.playerName).toBe("Ja'Marr Chase");
  });
});
