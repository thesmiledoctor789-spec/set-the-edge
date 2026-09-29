import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { LeagueOverview, LeagueTradeEvaluation } from "@workspace/api-client-react";
import { TradeCalculator } from "./LeagueTradesTab";

const api = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
}));
vi.mock("@workspace/api-client-react", async () => ({
  ...(await vi.importActual<typeof import("@workspace/api-client-react")>("@workspace/api-client-react")),
  useEvaluateLeagueTrade: () => ({ mutateAsync: api.mutateAsync }),
}));

const player = (id: string, name: string) => ({
  id, canonicalPlayerId: id, displayName: name, position: "WR",
  rosterStatus: "BENCH", draftIquMarketValue: 70,
});
const overview = {
  league: { id: "league", settings: {}, sync: {} },
  teams: [{ id: "a", name: "Alpha" }, { id: "b", name: "Beta" }],
  rosters: [
    { teamId: "a", snapshotId: "sa", capturedAt: "2026-01-01T00:00:00Z",
      players: [player("a1", "Alpha One"), player("a2", "Alpha Two")] },
    { teamId: "b", snapshotId: "sb", capturedAt: "2026-01-01T00:00:00Z",
      players: [player("b1", "Beta One"), player("b2", "Beta Two")] },
  ],
} as unknown as LeagueOverview;

const result = (gets: string): LeagueTradeEvaluation => ({
  teamA: {
    teamId: "a", gives: [], gets: [{ id: gets, name: gets, value: 70,
      position: "WR", overallRank: 4, positionRank: 2, tier: null }],
    valueSent: 60, valueReceived: 70, raw: 10, rosterFit: 2, overall: 8,
    impact: "Positive", starterDelta: 10, benchDelta: 0, explanations: ["WR starting upgrade"],
  },
  teamB: {
    teamId: "b", gives: [], gets: [], valueSent: 70, valueReceived: 60,
    raw: -10, rosterFit: -2, overall: -8, impact: "Negative", starterDelta: -10,
    benchDelta: 0, explanations: [],
  },
  weights: { raw: 0.75, fit: 0.25 }, warnings: [],
  source: { provider: "Stats Guy Fantasy", snapshotId: "snapshot", providerValueAsOf: null,
    isStale: false, scoringFormat: "PPR", pprValue: 1, teamCount: 10,
    benchSpots: 4, tePremium: 0 },
});
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const select = (side: "A" | "B", team: string, playerId: string) => {
  fireEvent.change(screen.getByLabelText(`Select Team ${side}`), { target: { value: team } });
  fireEvent.change(screen.getByLabelText(`Add Team ${side} outgoing player`),
    { target: { value: playerId } });
};

describe("TradeCalculator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.mutateAsync.mockReset();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("updates both selections dynamically with one debounced evaluation and renders the server response", async () => {
    api.mutateAsync.mockResolvedValue(result("b1"));
    render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    expect(api.mutateAsync).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(1);
    expect(api.mutateAsync).toHaveBeenCalledWith({
      leagueId: "league",
      data: { teamAId: "a", teamBId: "b", teamAGives: ["a1"], teamBGives: ["b1"] },
    });
    expect(screen.getByText(/b1 · WR/)).toBeTruthy();
    expect(screen.getByText("WR starting upgrade")).toBeTruthy();
    const alpha = within(screen.getByRole("heading", { level: 4, name: "Alpha" }).closest("section")!);
    const beta = within(screen.getByRole("heading", { level: 4, name: "Beta" }).closest("section")!);
    expect(alpha.getByText("Value sent").closest("p")?.textContent).toBe("Value sent$60");
    expect(alpha.getByText("Value received").closest("p")?.textContent).toBe("Value received$70");
    expect(alpha.getByText("Raw net value").closest("p")?.textContent).toBe("Raw net value+10");
    expect(beta.getByText("Value sent").closest("p")?.textContent).toBe("Value sent$70");
    expect(beta.getByText("Value received").closest("p")?.textContent).toBe("Value received$60");
    expect(beta.getByText("Raw net value").closest("p")?.textContent).toBe("Raw net value-10");
  });

  it("does not display partial totals when an asset lacks market value; a real zero remains zero", async () => {
    const missing = result("b1");
    missing.teamA.gives = [{ id: "a1", name: "Alpha One", position: "WR",
      value: null, overallRank: null, positionRank: null, tier: null }];
    missing.teamA.gets[0]!.value = 0;
    missing.teamA.valueSent = null;
    missing.teamA.valueReceived = 0;
    missing.teamA.raw = null;
    api.mutateAsync.mockResolvedValue(missing);
    render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const alpha = within(screen.getByRole("heading", { level: 4, name: "Alpha" }).closest("section")!);
    expect(alpha.getByText("Value sent").closest("p")?.textContent).toBe("Value sentUnavailable");
    expect(alpha.getByText("Value received").closest("p")?.textContent).toBe("Value received$0");
    expect(alpha.getByText("Raw net value").closest("p")?.textContent).toBe("Raw net valueUnavailable");
  });

  it("never renders a previous in-flight response after changing selections or removing assets", async () => {
    const first = deferred<LeagueTradeEvaluation>();
    const second = deferred<LeagueTradeEvaluation>();
    api.mutateAsync.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta One" }));
    expect(screen.queryByText(/b1 · WR/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Add Team B outgoing player"), { target: { value: "b2" } });
    await act(async () => { first.resolve(result("STALE")); await Promise.resolve(); });
    expect(screen.queryByText(/STALE · WR/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    await act(async () => { second.resolve(result("FRESH")); await Promise.resolve(); });
    expect(screen.getByText(/FRESH · WR/)).toBeTruthy();
    expect(screen.queryByText(/STALE · WR/)).toBeNull();
  });

  it("coalesces rapid selection changes into a single request and hides late failures", async () => {
    const stale = deferred<LeagueTradeEvaluation>();
    api.mutateAsync.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(result("CURRENT"));
    render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta One" }));
    fireEvent.change(screen.getByLabelText("Add Team B outgoing player"), { target: { value: "b1" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta One" }));
    fireEvent.change(screen.getByLabelText("Add Team B outgoing player"), { target: { value: "b2" } });
    await act(async () => { stale.reject(new Error("Old trade failed")); await Promise.resolve(); });
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/CURRENT · WR/)).toBeTruthy();
  });

  it("shows errors, retries once, and invalidates the error on a new selection", async () => {
    api.mutateAsync.mockRejectedValueOnce(new Error("Market snapshot unavailable"))
      .mockResolvedValueOnce(result("RECOVERED"));
    render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByRole("alert").textContent).toContain("Market snapshot unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => { await Promise.resolve(); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/RECOVERED · WR/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove Alpha One" }));
    expect(screen.queryByText(/RECOVERED · WR/)).toBeNull();
  });

  it("invalidates the calculation when roster provenance changes mid-request", async () => {
    const first = deferred<LeagueTradeEvaluation>();
    api.mutateAsync.mockReturnValueOnce(first.promise).mockResolvedValueOnce(result("NEW SNAPSHOT"));
    const view = render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const refreshed = {
      ...overview,
      rosters: overview.rosters.map((r, index) => index === 0 ?
        { ...r, snapshotId: "sa-new" } : r),
    } as LeagueOverview;
    view.rerender(<TradeCalculator overview={refreshed} />);
    await act(async () => { first.resolve(result("OLD SNAPSHOT")); await Promise.resolve(); });
    expect(screen.queryByText(/OLD SNAPSHOT · WR/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/NEW SNAPSHOT · WR/)).toBeTruthy();
  });
});