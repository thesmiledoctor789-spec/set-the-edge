import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { LeagueOverview, LeagueTradeEvaluation } from "@workspace/api-client-react";
import { TradeCalculator } from "./LeagueTradesTab";

const api = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  snapshotId: "market-v1",
}));
vi.mock("@clerk/react", () => ({
  useAuth: () => ({ isLoaded: true, userId: "account-a" }),
}));
vi.mock("@workspace/api-client-react", async () => ({
  ...(await vi.importActual<typeof import("@workspace/api-client-react")>("@workspace/api-client-react")),
  useEvaluateLeagueTrade: () => ({ mutateAsync: api.mutateAsync }),
  useGetBackgroundLeagueSync: () => ({ data: { market: { snapshotId: api.snapshotId } } }),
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
    api.snapshotId = "market-v1";
  });

  it("reevaluates the selected trade when the global snapshot changes without clearing either side", async () => {
    api.mutateAsync.mockResolvedValue(result("b1"));
    const view = render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    api.snapshotId = "market-v2";
    view.rerender(<TradeCalculator overview={overview} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    expect(api.mutateAsync).toHaveBeenLastCalledWith({
      leagueId: "league",
      data: { teamAId: "a", teamBId: "b", teamAGives: ["a1"], teamBGives: ["b1"] },
    });
    expect(screen.getByText(/Alpha One · WR/)).toBeTruthy();
    expect(screen.getByText(/Beta One · WR/)).toBeTruthy();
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
    expect(alpha.getByText("Adapted value sent").closest("p")?.textContent).toBe("Adapted value sent$60");
    expect(alpha.getByText("Adapted value received").closest("p")?.textContent).toBe("Adapted value received$70");
    expect(alpha.getByText("Raw net (value units)").closest("p")?.textContent).toBe("Raw net (value units)+10");
    expect(alpha.getByText("League IQ roster-fit adjustment (value units)").closest("p")?.textContent).toBe("League IQ roster-fit adjustment (value units)+2");
    expect(alpha.getByText("Weighted impact (value units)").closest("p")?.textContent).toBe("Weighted impact (value units)+8");
    expect(beta.getByText("Adapted value sent").closest("p")?.textContent).toBe("Adapted value sent$70");
    expect(beta.getByText("Adapted value received").closest("p")?.textContent).toBe("Adapted value received$60");
    expect(beta.getByText("Raw net (value units)").closest("p")?.textContent).toBe("Raw net (value units)-10");
    expect(screen.getByText(/Stats Guy Fantasy as the sole market-value source/)).toBeTruthy();
    expect(screen.getByText(/estimated replacement values.*not confirmed free-agent availability/)).toBeTruthy();
    expect(screen.getByText(/Tiers are unavailable without tiers linked/)).toBeTruthy();
  });

  it("searches each actual roster by name or position without changing selected assets", () => {
    const view = render(<TradeCalculator overview={overview} />);
    fireEvent.change(screen.getByLabelText("Select Team A"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("Select Team B"), { target: { value: "b" } });
    const a = screen.getByLabelText("Add Team A outgoing player") as HTMLSelectElement;
    const b = screen.getByLabelText("Add Team B outgoing player") as HTMLSelectElement;
    fireEvent.change(screen.getByLabelText("Search Team A players"), { target: { value: "aLpHa oNe" } });
    expect(within(a).getByRole("option", { name: "Alpha One · WR · BENCH" })).toBeTruthy();
    expect(within(a).queryByRole("option", { name: /Alpha Two/ })).toBeNull();
    expect(within(b).getByRole("option", { name: /Beta Two/ })).toBeTruthy();
    fireEvent.change(a, { target: { value: "a1" } });
    expect(within(a).queryByRole("option", { name: /Alpha One/ })).toBeNull();
    expect(screen.getByText(/Alpha One · WR · BENCH · League IQ adapted value/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search Team A players"), { target: { value: "wR" } });
    expect(within(a).getByRole("option", { name: /Alpha Two · WR · BENCH/ })).toBeTruthy();
    expect(screen.getByText(/Alpha One · WR · BENCH · League IQ adapted value/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Select Team A"), { target: { value: "" } });
    expect((screen.getByLabelText("Search Team A players") as HTMLInputElement).value).toBe("");
    view.unmount();
  });

  it("treats exact position queries as positions, not matching substrings in names", () => {
    const withKicker = {
      ...overview,
      rosters: overview.rosters.map(r => r.teamId === "a" ? {
        ...r, players: [
          ...r.players,
          { ...player("a3", "Ka'imi Fairbairn"), position: "K" },
          { ...player("a4", "Actual Running Back"), position: "RB", rosterStatus: "STARTER" },
        ],
      } : r),
    } as LeagueOverview;
    render(<TradeCalculator overview={withKicker} />);
    fireEvent.change(screen.getByLabelText("Select Team A"), { target: { value: "a" } });
    const options = () => within(screen.getByLabelText("Add Team A outgoing player"));
    fireEvent.change(screen.getByLabelText("Search Team A players"), { target: { value: "rB" } });
    expect(options().getByRole("option", { name: "Actual Running Back · RB · STARTER" })).toBeTruthy();
    expect(options().queryByRole("option", { name: /Fairbairn/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Search Team A players"), { target: { value: "fairbairn" } });
    expect(options().getByRole("option", { name: "Ka'imi Fairbairn · K · BENCH" })).toBeTruthy();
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
    expect(alpha.getByText("Adapted value sent").closest("p")?.textContent).toBe("Adapted value sentUnavailable");
    expect(alpha.getByText("Adapted value received").closest("p")?.textContent).toBe("Adapted value received$0");
    expect(alpha.getByText("Raw net (value units)").closest("p")?.textContent).toBe("Raw net (value units)Unavailable");
  });

  it("identifies an adapted non-factor without inventing a Stats Guy zero and keeps stale cached results visible", async () => {
    const withNonFactor = { ...overview, rosters: overview.rosters.map(r =>
      r.teamId === "a" ? { ...r, players: r.players.map(p => p.id === "a1" ?
        { ...p, providerMarketValue: null, draftIquMarketValue: 0, marketValueStatus: "NON_FACTOR" } : p) } : r) } as LeagueOverview;
    const cached = result("b1");
    cached.source.isStale = true;
    api.mutateAsync.mockResolvedValue(cached);
    render(<TradeCalculator overview={withNonFactor} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    expect(screen.getByText(/Alpha One.*Non-factor · \$0 \(not a provider quote\)/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(screen.getByText(/Snapshot is stale/)).toBeTruthy();
    expect(screen.getByText(/b1 · WR · League IQ adapted value \$70/)).toBeTruthy();
    expect(screen.getAllByText(/Tier unavailable/).length).toBeGreaterThan(0);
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

  it("keeps selected players and recalculates when settings or market metadata changes", async () => {
    api.mutateAsync.mockResolvedValueOnce(result("OLD")).mockResolvedValueOnce(result("NEW"));
    const view = render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const updated = { ...overview, league: { ...overview.league, settings: { ...overview.league.settings, scoringFormat: "HALF_PPR" } },
      rosters: overview.rosters.map((r, i) => i === 0 ? { ...r,
        players: r.players.map(p => p.id === "a1" ? { ...p, marketValueStatus: "STALE" } : p) } : r) } as LeagueOverview;
    view.rerender(<TradeCalculator overview={updated} />);
    expect((screen.getByLabelText("Select Team A") as HTMLSelectElement).value).toBe("a");
    expect(screen.getByText(/Alpha One · WR · BENCH · League IQ adapted value/)).toBeTruthy();
    expect(screen.queryByText(/OLD · WR/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/NEW · WR/)).toBeTruthy();
  });

  it("warns and preserves removed selections without evaluating an invalid trade", async () => {
    api.mutateAsync.mockResolvedValue(result("OLD"));
    const view = render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const updated = { ...overview, rosters: overview.rosters.map((r, i) =>
      i === 0 ? { ...r, players: r.players.filter(p => p.id !== "a1") } : r) } as LeagueOverview;
    view.rerender(<TradeCalculator overview={updated} />);
    expect(screen.getByTestId("warning-trade-removed-assets").textContent).toContain("no longer");
    expect(screen.getByRole("button", { name: "Remove a1" })).toBeTruthy();
    expect(screen.queryByText(/OLD · WR/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("displays unresolved roster members as disabled options with a reason, without suppressing them", () => {
    const unresolved = { ...player("unmapped", "Unmapped Rookie"), canonicalPlayerId: null,
      providerPlayerId: "sleeper-123", draftIquMarketValue: null };
    const partial = { ...overview, rosters: overview.rosters.map(r =>
      r.teamId === "a" ? { ...r, players: [...r.players, unresolved] } : r) } as LeagueOverview;
    render(<TradeCalculator overview={partial} />);
    fireEvent.change(screen.getByLabelText("Select Team A"), { target: { value: "a" } });
    const option = within(screen.getByLabelText("Add Team A outgoing player"))
      .getByRole("option", { name: /Unmapped Rookie.*Identity unavailable.*no canonical player association/ }) as HTMLOptionElement;
    expect(option.disabled).toBe(true);
    expect(api.mutateAsync).not.toHaveBeenCalled();
  });

  it("preserves an invalid selection when a refresh removes its canonical identity", async () => {
    api.mutateAsync.mockResolvedValue(result("BEFORE REFRESH"));
    const view = render(<TradeCalculator overview={overview} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const refreshed = { ...overview, rosters: overview.rosters.map(r =>
      r.teamId === "a" ? { ...r, players: r.players.map(p =>
        p.id === "a1" ? { ...p, canonicalPlayerId: null } : p) } : r) } as LeagueOverview;
    view.rerender(<TradeCalculator overview={refreshed} />);
    expect(screen.getByTestId("warning-trade-removed-assets")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove a1" })).toBeTruthy();
    expect(within(screen.getByLabelText("Add Team A outgoing player"))
      .getByRole("option", { name: /Alpha One.*Identity unavailable/ })).toBeTruthy();
    expect(screen.queryByText(/BEFORE REFRESH · WR/)).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it("keeps a selected identity with missing value selectable and shows server's named gap", async () => {
    const partial = { ...overview, rosters: overview.rosters.map(r =>
      r.teamId === "a" ? { ...r, players: r.players.map(p =>
        p.id === "a1" ? { ...p, draftIquMarketValue: null, marketValueStatus: "UNAVAILABLE" } : p) } : r) } as LeagueOverview;
    const response = result("b1");
    response.warnings = ["Alpha One: value unavailable — canonical identity a1 is known, but no selected-format market quote is available."];
    response.teamA.raw = null;
    response.teamA.overall = null;
    api.mutateAsync.mockResolvedValue(response);
    render(<TradeCalculator overview={partial} />);
    select("A", "a", "a1");
    select("B", "b", "b1");
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(api.mutateAsync).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Alpha One · WR · BENCH · League IQ adapted value.*Unavailable/)).toBeTruthy();
    expect(screen.getByText(/Alpha One: value unavailable — canonical identity a1/)).toBeTruthy();
  });
});